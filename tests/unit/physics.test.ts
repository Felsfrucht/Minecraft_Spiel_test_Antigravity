import { describe, expect, it } from 'vitest';
import { TICK_DURATION_SEC, WORLD_BORDER, degToRad } from '../../src/sim/math/coords';
import { stepPlayerPhysics } from '../../src/sim/player/physics';
import {
  createDefaultPlayerState,
  createNeutralInput,
  type PlayerInputTick,
} from '../../src/sim/player/playerState';
import { BLOCK_IDS } from '../../src/sim/registry/blocks';
import { generateSandboxChunk } from '../../src/sim/world/sandboxGen';
import { WorldStore } from '../../src/sim/world/worldStore';

function createFlatWorld(): WorldStore {
  const store = new WorldStore();
  for (let cz = -2; cz <= 2; cz += 1) {
    for (let cx = -2; cx <= 2; cx += 1) {
      store.setChunk(generateSandboxChunk(1337, cx, cz));
    }
  }
  return store;
}

function stepTicks(
  player: ReturnType<typeof createDefaultPlayerState>,
  world: WorldStore,
  ticks: number,
  input: Partial<PlayerInputTick> = {},
): void {
  const fullInput: PlayerInputTick = { ...createNeutralInput(), ...input };
  for (let i = 0; i < ticks; i += 1) {
    stepPlayerPhysics(player, fullInput, world);
  }
}

describe('player/physics', () => {
  it('maintains standing, sneaking, swimming, and flying hitbox dimensions and eye heights', () => {
    const world = createFlatWorld();
    const player = createDefaultPlayerState('creative');
    player.pos = { x: 0.5, y: 64, z: 0.5 };

    stepPlayerPhysics(player, createNeutralInput(), world);
    expect(player.posture).toBe('standing');
    expect(player.hitboxHeight).toBe(1.8);
    expect(player.eyeHeight).toBe(1.62);

    stepPlayerPhysics(player, { ...createNeutralInput(), sneak: true }, world);
    expect(player.posture).toBe('sneaking');
    expect(player.hitboxHeight).toBe(1.5);
    expect(player.eyeHeight).toBe(1.27);

    // Flying posture
    stepPlayerPhysics(player, { ...createNeutralInput(), toggleFly: true }, world);
    expect(player.posture).toBe('flying');
    expect(player.flying).toBe(true);
    expect(player.eyeHeight).toBe(1.62);

    // Swimming in water basin
    player.flying = false;
    player.pos = { x: 16.5, y: 61, z: 0.5 };
    stepPlayerPhysics(player, { ...createNeutralInput(), forward: true, sprint: true }, world);
    expect(player.inWater).toBe(true);
    expect(player.posture).toBe('swimming');
    expect(player.hitboxHeight).toBe(0.6);
    expect(player.eyeHeight).toBe(0.4);
  });

  it('achieves target walking (~4.32), sprinting (~5.61), sneaking (~1.30), and flying (~10.89) speeds', () => {
    const world = createFlatWorld();

    const measureSpeed = (
      mode: 'survival' | 'creative',
      input: Partial<PlayerInputTick>,
      flying = false,
      hunger = 20,
    ): number => {
      const p = createDefaultPlayerState(mode);
      p.pos = { x: 0.5, y: flying ? 70 : 64, z: 0.5 };
      p.yaw = degToRad(-90); // East (+X)
      p.flying = flying;
      p.hunger = hunger;
      stepTicks(p, world, 15, input); // reach steady state
      const xStart = p.pos.x;
      stepTicks(p, world, 20, input); // 1 second
      return p.pos.x - xStart;
    };

    const walk = measureSpeed('survival', { forward: true });
    const sprint = measureSpeed('survival', { forward: true, sprint: true });
    const lowHungerSprint = measureSpeed('survival', { forward: true, sprint: true }, false, 6);
    const sneak = measureSpeed('survival', { forward: true, sneak: true });
    const fly = measureSpeed('creative', { forward: true }, true);

    expect(walk).toBeCloseTo(4.32, 1);
    expect(sprint).toBeCloseTo(5.61, 1);
    expect(lowHungerSprint).toBeCloseTo(4.32, 1);
    expect(sneak).toBeCloseTo(1.3, 1);
    expect(fly).toBeCloseTo(10.89, 1);
  });

  it('jumps ~1.25 blocks high and auto-climbs 0.5-block slabs without jumping', () => {
    const world = createFlatWorld();
    const player = createDefaultPlayerState('survival');
    player.pos = { x: 0.5, y: 64, z: 0.5 };

    // Jump apex check
    let maxY = player.pos.y;
    stepPlayerPhysics(player, { ...createNeutralInput(), jump: true }, world);
    maxY = Math.max(maxY, player.pos.y);
    for (let i = 0; i < 15; i += 1) {
      stepPlayerPhysics(player, createNeutralInput(), world);
      maxY = Math.max(maxY, player.pos.y);
    }
    expect(maxY - 64).toBeGreaterThan(1.2);
    expect(maxY - 64).toBeLessThan(1.3);

    // Step-up onto oak_slab runway at (3..4, 64, 0)
    world.setBlock(3, 64, 0, BLOCK_IDS.oak_slab);
    world.setBlock(4, 64, 0, BLOCK_IDS.oak_slab);
    player.pos = { x: 1.5, y: 64, z: 0.5 };
    player.yaw = degToRad(-90);
    player.onGround = true;
    stepTicks(player, world, 14, { forward: true });
    expect(player.pos.x).toBeGreaterThan(3.0);
    expect(player.pos.y).toBeCloseTo(64.5, 4);
  });

  it('prevents falling off block ledges when sneaking and allows falling on release', () => {
    const world = createFlatWorld();
    // Build a 3-block elevated platform at Y=70: x=0,1,2
    for (let x = 0; x <= 2; x += 1) {
      world.setBlock(x, 69, 0, BLOCK_IDS.stone);
    }
    const player = createDefaultPlayerState('survival');
    player.pos = { x: 1.5, y: 70, z: 0.5 };
    player.yaw = degToRad(-90); // East (+X)
    player.onGround = true;

    // Sneak forward past edge for 40 ticks -> clamped cleanly on ledge
    stepTicks(player, world, 40, { forward: true, sneak: true });
    expect(player.pos.y).toBeCloseTo(70, 3);
    expect(player.pos.x).toBeLessThan(3.4);

    // Release sneak and move forward -> drops off ledge
    stepTicks(player, world, 20, { forward: true, sneak: false });
    expect(player.pos.y).toBeLessThan(69);
  });

  it('slides farther on ice after release and slows down on soul_sand', () => {
    const world = createFlatWorld();

    // Ice track at z = -16, x in -8..8, Y = 63
    const pIce = createDefaultPlayerState('survival');
    pIce.pos = { x: -7.5, y: 64, z: -16.5 };
    pIce.yaw = degToRad(-90);
    stepTicks(pIce, world, 15, { forward: true });
    const xReleaseIce = pIce.pos.x;
    stepTicks(pIce, world, 15, {});
    const iceGlide = pIce.pos.x - xReleaseIce;

    // Stone baseline at z = 0
    const pStone = createDefaultPlayerState('survival');
    pStone.pos = { x: -7.5, y: 64, z: 0.5 };
    pStone.yaw = degToRad(-90);
    stepTicks(pStone, world, 15, { forward: true });
    const xReleaseStone = pStone.pos.x;
    stepTicks(pStone, world, 15, {});
    const stoneGlide = pStone.pos.x - xReleaseStone;

    expect(iceGlide).toBeGreaterThan(stoneGlide + 0.3);

    // Soul sand strip at z = -19
    const pSoul = createDefaultPlayerState('survival');
    pSoul.pos = { x: -7.5, y: 63.875, z: -19.5 };
    pSoul.yaw = degToRad(-90);
    pSoul.onGround = true;
    stepTicks(pSoul, world, 15, { forward: true });
    const xStartSoul = pSoul.pos.x;
    stepTicks(pSoul, world, 20, { forward: true });
    const soulSpeed = (pSoul.pos.x - xStartSoul) / (20 * TICK_DURATION_SEC);

    expect(soulSpeed).toBeLessThan(2.5);
  });

  it('traverses 1-block crawl gaps at 0.6x0.6x0.6, toggles creative flight, and enables spectator no-clip', () => {
    const world = createFlatWorld();
    // Build 1-block-tall ceiling tunnel at Y=65 from x=2..6, z=0
    for (let x = 2; x <= 6; x += 1) {
      world.setBlock(x, 65, 0, BLOCK_IDS.stone);
    }
    const crawler = createDefaultPlayerState('survival');
    crawler.pos = { x: 2.5, y: 64, z: 0.5 };
    crawler.yaw = degToRad(-90);
    stepTicks(crawler, world, 25, { forward: true });
    expect(crawler.posture).toBe('swimming');
    expect(crawler.hitboxHeight).toBe(0.6);
    expect(crawler.pos.x).toBeGreaterThan(5.0);

    // Creative double-tap Space fly toggle
    const cre = createDefaultPlayerState('creative');
    cre.pos = { x: 0.5, y: 64, z: 0.5 };
    stepPlayerPhysics(cre, { ...createNeutralInput(), jump: true }, world);
    stepPlayerPhysics(cre, createNeutralInput(), world);
    stepPlayerPhysics(cre, { ...createNeutralInput(), jump: true }, world);
    expect(cre.flying).toBe(true);

    // Spectator no-clip through solid stone wall
    world.setBlock(1, 64, 0, BLOCK_IDS.stone);
    world.setBlock(1, 65, 0, BLOCK_IDS.stone);
    const spec = createDefaultPlayerState('spectator');
    spec.pos = { x: 0.5, y: 64, z: 0.5 };
    spec.yaw = degToRad(-90);
    stepTicks(spec, world, 10, { forward: true });
    expect(spec.pos.x).toBeGreaterThan(2.0);

    // World border clamp
    spec.pos = { x: WORLD_BORDER - 0.5, y: 70, z: 0.5 };
    spec.yaw = degToRad(-90);
    stepTicks(spec, world, 10, { forward: true });
    expect(spec.pos.x).toBeLessThanOrEqual(WORLD_BORDER);
  });
});
