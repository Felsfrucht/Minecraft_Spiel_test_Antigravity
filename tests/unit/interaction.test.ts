import { describe, expect, it } from 'vitest';
import { degToRad } from '../../src/sim/math/coords';
import {
  CREATIVE_BREAK_COOLDOWN_TICKS,
  raycastPlayerTarget,
  stepPlayerInteraction,
} from '../../src/sim/player/interaction';
import { stepPlayerPhysics } from '../../src/sim/player/physics';
import { createDefaultPlayerState, createNeutralInput } from '../../src/sim/player/playerState';
import { BLOCK_IDS, decodeBlockState, encodeBlockState } from '../../src/sim/registry/blocks';
import { generateSandboxChunk } from '../../src/sim/world/sandboxGen';
import { WorldStore } from '../../src/sim/world/worldStore';

function setupWorld(): WorldStore {
  const store = new WorldStore();
  for (let cz = -1; cz <= 1; cz += 1) {
    for (let cx = -1; cx <= 1; cx += 1) {
      store.setChunk(generateSandboxChunk(1337, cx, cz));
    }
  }
  return store;
}

describe('player/interaction', () => {
  it('enforces 4.5 Survival vs 5.0 Creative block reach from posture eye height', () => {
    const world = setupWorld();
    world.setBlock(5, 65, 0, BLOCK_IDS.gold_block);

    const player = createDefaultPlayerState('survival');
    player.yaw = degToRad(-90); // East (+X)
    player.pitch = 0;

    // Front face of x=5 is at x=5.0. Eye at x=0.3 -> distance=4.7 (>4.5, <=5.0)
    player.pos = { x: 0.3, y: 64, z: 0.5 };
    stepPlayerPhysics(player, createNeutralInput(), world);
    expect(raycastPlayerTarget(player, world)).toBeNull();

    player.gameMode = 'creative';
    const hitCre = raycastPlayerTarget(player, world);
    expect(hitCre).not.toBeNull();
    expect(hitCre!.blockX).toBe(5);
    expect(hitCre!.distance).toBeCloseTo(4.7, 5);

    // Move closer to x=0.8 -> distance=4.2 <= 4.5 in Survival
    player.gameMode = 'survival';
    player.pos = { x: 0.8, y: 64, z: 0.5 };
    expect(raycastPlayerTarget(player, world)?.blockX).toBe(5);
  });

  it('originates raycast from 1.62 standing vs 1.27 sneaking eye height', () => {
    const world = setupWorld();
    // Shield at x=2, y=64..65; target gold_block behind shield at x=4, y=66
    world.setBlock(2, 64, 0, BLOCK_IDS.stone);
    world.setBlock(2, 65, 0, BLOCK_IDS.stone);
    world.setBlock(4, 66, 0, BLOCK_IDS.gold_block);

    const player = createDefaultPlayerState('creative');
    player.pos = { x: 0.5, y: 64.5, z: 0.5 }; // e.g., standing on a 0.5 slab: standing eye=66.12, sneak eye=65.77
    player.yaw = degToRad(-90);
    player.pitch = 0;

    stepPlayerPhysics(player, createNeutralInput(), world);
    expect(raycastPlayerTarget(player, world)?.blockX).toBe(4);

    // Standing eye=66.12 shoots over 65 block; sneaking eye=65.77 hits 65 shield block
    player.sneaking = true;
    player.eyeHeight = 1.27;
    expect(raycastPlayerTarget(player, world)?.blockX).toBe(2);
    expect(raycastPlayerTarget(player, world)?.blockY).toBe(65);
  });

  it('advances survival breakProgress and resets immediately on release, target change, or slot switch', () => {
    const world = setupWorld();
    world.setBlock(2, 65, 0, BLOCK_IDS.oak_planks);
    world.setBlock(2, 64, 0, BLOCK_IDS.oak_planks);

    const player = createDefaultPlayerState('survival');
    player.pos = { x: 0.5, y: 64, z: 0.5 };
    player.yaw = degToRad(-90);
    player.pitch = 0;
    player.selectedSlot = 8; // empty bare hand

    // Hold for 10 ticks -> progress > 0, not yet broken (oak_planks hand = 60 ticks)
    for (let i = 0; i < 10; i += 1) {
      stepPlayerInteraction(player, { ...createNeutralInput(), primaryAction: true }, world);
    }
    expect(player.breakProgress).toBeGreaterThan(0.1);
    expect(player.breakProgress).toBeLessThan(0.5);
    expect(world.getBlock(2, 65, 0)).toBe(BLOCK_IDS.oak_planks);

    // Release -> resets immediately to 0
    stepPlayerInteraction(player, createNeutralInput(), world);
    expect(player.breakProgress).toBe(0);
    expect(player.breakTarget).toBeNull();

    // Hold 10 ticks, then switch hotbar slot -> resets
    for (let i = 0; i < 10; i += 1) {
      stepPlayerInteraction(player, { ...createNeutralInput(), primaryAction: true }, world);
    }
    expect(player.breakProgress).toBeGreaterThan(0);
    stepPlayerInteraction(
      player,
      { ...createNeutralInput(), primaryAction: true, selectedSlot: 0 },
      world,
    );
    // Slot switch resets previous progress down to at most 1 tick of the new hold
    expect(player.breakProgress).toBeLessThan(0.05);

    // Bedrock is unbreakable in Survival
    world.setBlock(2, 65, 0, BLOCK_IDS.bedrock);
    for (let i = 0; i < 20; i += 1) {
      stepPlayerInteraction(player, { ...createNeutralInput(), primaryAction: true }, world);
    }
    expect(player.breakProgress).toBe(0);
    expect(world.getBlock(2, 65, 0)).toBe(BLOCK_IDS.bedrock);
  });

  it('breaks any block in 1 click in Creative with 5-tick repeat hold cooldown', () => {
    const world = setupWorld();
    world.setBlock(2, 65, 0, BLOCK_IDS.bedrock);
    world.setBlock(3, 65, 0, BLOCK_IDS.stone);
    world.setBlock(4, 65, 0, BLOCK_IDS.stone);

    const player = createDefaultPlayerState('creative');
    player.pos = { x: 0.5, y: 64, z: 0.5 };
    player.yaw = degToRad(-90);
    player.pitch = 0;

    // Tick 1: breaks bedrock immediately
    const res1 = stepPlayerInteraction(
      player,
      { ...createNeutralInput(), primaryAction: true },
      world,
    );
    expect(world.getBlock(2, 65, 0)).toBe(0);
    expect(res1.events.some((e) => e.type === 'blockBreak')).toBe(true);

    // Held ticks 2..5: cooldown prevents breaking x=3 prematurely
    for (let i = 0; i < CREATIVE_BREAK_COOLDOWN_TICKS - 1; i += 1) {
      stepPlayerInteraction(player, { ...createNeutralInput(), primaryAction: true }, world);
    }
    expect(world.getBlock(3, 65, 0)).toBe(BLOCK_IDS.stone);

    // Cooldown elapsed: breaks x=3
    stepPlayerInteraction(player, { ...createNeutralInput(), primaryAction: true }, world);
    expect(world.getBlock(3, 65, 0)).toBe(0);
  });

  it('places blocks face-aware, rejects player AABB overlap, and toggles vs sneak-places on oak_door', () => {
    const world = setupWorld();
    world.setBlock(3, 64, 0, BLOCK_IDS.cobblestone);

    const player = createDefaultPlayerState('survival');
    player.pos = { x: 0.5, y: 64, z: 0.5 };
    player.yaw = degToRad(-90);
    player.pitch = degToRad(-25);
    player.selectedSlot = 1; // stone (count 64)

    // Place stone against West face of (3,64,0) -> (2,64,0)
    const countBefore = player.hotbar[1]!.count;
    stepPlayerInteraction(player, { ...createNeutralInput(), secondaryAction: true }, world);
    expect(world.getBlock(2, 64, 0)).toBe(BLOCK_IDS.stone);
    expect(player.hotbar[1]!.count).toBe(countBefore - 1);

    // Release secondary, try placing against West face of (2,64,0) inside player's own hitbox (x=[1,2]) -> rejected
    stepPlayerInteraction(player, createNeutralInput(), world);
    player.pos = { x: 1.5, y: 64, z: 0.5 }; // overlaps x=[1,2]
    player.pitch = degToRad(-55); // at x=2 (dx=0.5), y = 65.62 - 0.5*tan(55°) = 64.91 -> hits West face [-1,0,0]
    stepPlayerInteraction(player, { ...createNeutralInput(), secondaryAction: true }, world);
    expect(world.getBlock(1, 64, 0)).toBe(0);

    // Test interactive oak_door toggle vs sneak-place
    world.setBlock(2, 64, 0, 0);
    world.setBlock(2, 65, 0, 0);
    player.pos = { x: 0.5, y: 64, z: 0.5 };
    player.pitch = degToRad(-35);
    player.hotbar[4] = { itemId: 'oak_door', count: 4 };
    player.selectedSlot = 4;

    stepPlayerInteraction(player, createNeutralInput(), world);
    stepPlayerInteraction(player, { ...createNeutralInput(), secondaryAction: true }, world);
    const doorLower = world.getBlock(2, 64, 0);
    expect(doorLower & 0x3ff).toBe(BLOCK_IDS.oak_door);
    expect(world.getBlock(2, 65, 0) & 0x3ff).toBe(BLOCK_IDS.oak_door);
    expect(decodeBlockState(doorLower).properties.open).toBe(false);

    // Normal right-click toggles door open
    stepPlayerInteraction(player, createNeutralInput(), world);
    player.pitch = degToRad(-15);
    stepPlayerInteraction(player, { ...createNeutralInput(), secondaryAction: true }, world);
    expect(decodeBlockState(world.getBlock(2, 64, 0)).properties.open).toBe(true);
    expect(decodeBlockState(world.getBlock(2, 65, 0)).properties.open).toBe(true);

    // Sneak right-click with stone aimed at open door leaf [0..0.1875] places stone onto door instead of toggling door closed
    stepPlayerInteraction(player, createNeutralInput(), world);
    player.yaw = degToRad(-75);
    player.selectedSlot = 1; // stone
    stepPlayerInteraction(
      player,
      { ...createNeutralInput(), sneak: true, secondaryAction: true },
      world,
    );
    expect(decodeBlockState(world.getBlock(2, 64, 0)).properties.open).toBe(true);
    expect(world.getBlock(1, 65, 0)).toBe(BLOCK_IDS.stone);

    // Standing inside open doorway (2.5, 64, 0.5) and aiming outward passes through open door leaf
    player.pos = { x: 2.5, y: 64, z: 0.5 };
    player.yaw = degToRad(-90);
    player.pitch = degToRad(-25);
    const throughDoorHit = raycastPlayerTarget(player, world);
    expect(throughDoorHit).not.toBeNull();
    expect(throughDoorHit!.blockX).toBe(3);
  });

  it('waterlogs single slabs and stairs when right-clicked with water_bucket', () => {
    const world = setupWorld();
    world.setBlock(2, 64, 0, BLOCK_IDS.oak_slab);
    world.setBlock(2, 64, 1, BLOCK_IDS.oak_stairs);

    const player = createDefaultPlayerState('creative');
    player.pos = { x: 0.5, y: 64, z: 0.5 };
    player.yaw = degToRad(-90);
    player.pitch = degToRad(-38);
    player.hotbar[6] = { itemId: 'water_bucket', count: 1 };
    player.selectedSlot = 6;

    stepPlayerInteraction(player, { ...createNeutralInput(), secondaryAction: true }, world);
    const slabDecoded = decodeBlockState(world.getBlock(2, 64, 0));
    expect(slabDecoded.block.id).toBe('oak_slab');
    expect(slabDecoded.properties.waterlogged).toBe(true);

    // Standing on top of waterlogged bottom slab (y=64.5) is above its [0..0.5] fluid volume
    player.pos = { x: 2.5, y: 64.5, z: 0.5 };
    stepPlayerPhysics(player, createNeutralInput(), world);
    expect(player.inWater).toBe(false);

    // Waterlog oak_stairs at (2, 64, 1)
    stepPlayerInteraction(player, createNeutralInput(), world);
    player.pos = { x: 0.5, y: 64, z: 1.5 };
    player.pitch = degToRad(-38);
    stepPlayerInteraction(player, { ...createNeutralInput(), secondaryAction: true }, world);
    const stairDecoded = decodeBlockState(world.getBlock(2, 64, 1));
    expect(stairDecoded.block.id).toBe('oak_stairs');
    expect(stairDecoded.properties.waterlogged).toBe(true);

    // Stepping inside a waterlogged top slab registers as inWater=true
    world.setBlock(
      3,
      64,
      0,
      encodeBlockState('oak_slab', { half: 'top', waterlogged: true }),
    );
    player.pos = { x: 3.5, y: 64.0, z: 0.5 };
    stepPlayerPhysics(player, createNeutralInput(), world);
    expect(player.inWater).toBe(true);
  });
});
