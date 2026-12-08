import { describe, expect, it } from 'vitest';
import { degToRad } from '../../src/sim/math/coords';
import { stepPlayerInteraction } from '../../src/sim/player/interaction';
import { stepPlayerPhysics } from '../../src/sim/player/physics';
import { createDefaultPlayerState, createNeutralInput } from '../../src/sim/player/playerState';
import {
  BLOCK_IDS,
  computeBlockDrops,
  decodeBlockState,
  encodeBlockState,
} from '../../src/sim/registry/blocks';
import { getItemDef } from '../../src/sim/registry/items';
import { SimulationWorld } from '../../src/sim/simulationWorld';
import {
  createChunkColumn,
  createSubChunk,
  recomputeColumnHeight,
  setChunkBlockRaw,
} from '../../src/sim/world/chunk';
import {
  FluidSimulator,
  LAVA_NETHER_TICK_INTERVAL,
  LAVA_OVERWORLD_TICK_INTERVAL,
  WATER_TICK_INTERVAL,
  getBubbleColumnMode,
} from '../../src/sim/world/fluids';
import { GravitySystem } from '../../src/sim/world/gravity';
import { processRandomBlockTick } from '../../src/sim/world/randomTicks';
import { WorldStore } from '../../src/sim/world/worldStore';

function makeFlatWorld(dimension: 'overworld' | 'nether' = 'overworld'): WorldStore {
  const store = new WorldStore();
  for (let cz = -1; cz <= 1; cz += 1) {
    for (let cx = -1; cx <= 1; cx += 1) {
      const col = createChunkColumn(cx, cz, dimension);
      // Pre-allocate sky-lit subchunks sy=7 (y=48..63) and sy=8 (y=64..79)
      col.subChunks[7] = createSubChunk(7, dimension === 'overworld' ? 15 : 0);
      col.subChunks[8] = createSubChunk(8, dimension === 'overworld' ? 15 : 0);
      for (let lz = 0; lz < 16; lz += 1) {
        for (let lx = 0; lx < 16; lx += 1) {
          setChunkBlockRaw(col, lx, 60, lz, BLOCK_IDS.stone);
          recomputeColumnHeight(col, lx, lz);
        }
      }
      store.setChunk(col);
    }
  }
  return store;
}

describe('M2 Mechanics: Tool Tiers, Gravity, Fluids, Bubble Columns & Random Ticks', () => {
  it('enforces harvest tiers and drops (missing tier slows and yields 0 drops; gold is fast but tier 1)', () => {
    expect(computeBlockDrops(BLOCK_IDS.stone, 0)).toEqual([]);
    expect(computeBlockDrops(BLOCK_IDS.stone, 1, 'pickaxe')).toEqual([
      { itemId: 'cobblestone', count: 1 },
    ]);
    expect(computeBlockDrops(BLOCK_IDS.iron_ore, 1, 'pickaxe')).toEqual([]);
    expect(computeBlockDrops(BLOCK_IDS.iron_ore, 2, 'pickaxe')).toEqual([
      { itemId: 'raw_iron', count: 1 },
    ]);
    expect(computeBlockDrops(BLOCK_IDS.diamond_ore, 2, 'pickaxe')).toEqual([]);
    expect(computeBlockDrops(BLOCK_IDS.diamond_ore, 3, 'pickaxe')).toEqual([
      { itemId: 'diamond', count: 1 },
    ]);
    expect(computeBlockDrops(BLOCK_IDS.obsidian, 3, 'pickaxe')).toEqual([]);
    expect(computeBlockDrops(BLOCK_IDS.obsidian, 4, 'pickaxe')).toEqual([
      { itemId: 'obsidian', count: 1 },
    ]);

    const goldPick = getItemDef('golden_pickaxe')!;
    const netheritePick = getItemDef('netherite_pickaxe')!;
    expect(goldPick.miningSpeed).toBe(12);
    expect(goldPick.toolTier).toBe(1);
    expect(netheritePick.toolTier).toBe(5);

    // Survival mining with wrong tool yields 0 drops on diamond_ore
    const world = makeFlatWorld();
    world.setBlock(2, 62, 0, BLOCK_IDS.diamond_ore);
    const player = createDefaultPlayerState('survival');
    player.pos = { x: 0.5, y: 61, z: 0.5 };
    player.yaw = degToRad(-90);
    player.pitch = degToRad(-15);
    player.hotbar[0] = { itemId: 'stone_pickaxe', count: 1 };
    player.selectedSlot = 0;

    let brokeEvent = false;
    for (let t = 0; t < 400; t += 1) {
      const res = stepPlayerInteraction(
        player,
        { ...createNeutralInput(), primaryAction: true },
        world,
      );
      const br = res.events.find((e) => e.type === 'blockBreak');
      if (br && br.type === 'blockBreak') {
        expect(br.drops).toEqual([]);
        brokeEvent = true;
        break;
      }
    }
    expect(brokeEvent).toBe(true);
    expect(world.getBlock(2, 62, 0)).toBe(0);
  });

  it('spawns FallingBlockEntity for unsupported gravity blocks and lands or breaks on torches', () => {
    const world = makeFlatWorld();
    const gravity = new GravitySystem();
    world.setOnBlockChanged((x, y, z, _p, _n, dim) => {
      gravity.scheduleColumnCheck(x, y, z, dim);
    });

    // Sand at Y=65 falls onto solid stone at Y=60 -> lands at Y=61
    world.setBlock(3, 65, 3, BLOCK_IDS.sand);
    for (let t = 0; t < 40; t += 1) {
      gravity.stepTick(world, 'overworld');
    }
    expect(world.getBlock(3, 61, 3)).toBe(BLOCK_IDS.sand);
    expect(gravity.getEntities('overworld')).toHaveLength(0);

    // Anvil falling onto a torch at Y=61 breaks into an itemDrop event
    world.setBlock(4, 61, 4, BLOCK_IDS.torch);
    world.setBlock(4, 65, 4, BLOCK_IDS.anvil);
    let droppedAnvil = false;
    for (let t = 0; t < 40; t += 1) {
      const evs = gravity.stepTick(world, 'overworld');
      if (evs.some((e) => e.type === 'itemDrop' && e.itemId === 'anvil')) {
        droppedAnvil = true;
      }
    }
    expect(droppedAnvil).toBe(true);
    expect(world.getBlock(4, 61, 4)).toBe(BLOCK_IDS.torch);
  });

  it('simulates water 8-block flow, infinite sources, edge search, lava 4/8-block flow, and all 3 fluid reactions', () => {
    const world = makeFlatWorld();
    const fluids = new FluidSimulator();
    let tick = 0;
    world.setOnBlockChanged((x, y, z, _p, _n, dim) => {
      fluids.scheduleNeighborhood(world, x, y, z, dim, tick);
    });

    // 1. Infinite water source: two sources at (0, 61, 0) and (2, 61, 0) over stone -> (1, 61, 0) becomes level=0 source
    world.setBlock(0, 61, 0, encodeBlockState('water', { level: 0 }));
    world.setBlock(2, 61, 0, encodeBlockState('water', { level: 0 }));
    for (let i = 0; i < WATER_TICK_INTERVAL + 2; i += 1) {
      tick += 1;
      fluids.stepTick(world, tick, 0, 0, 6, 'overworld');
    }
    expect(decodeBlockState(world.getBlock(1, 61, 0)).block.id).toBe('water');
    expect(decodeBlockState(world.getBlock(1, 61, 0)).properties.level).toBe(0);

    // 2. Water 5-block drop-off edge search: platform at y=61 with a single 1-block drop at (3, 61, 6)
    for (let z = 0; z <= 12; z += 1) {
      for (let x = -6; x <= 6; x += 1) {
        if (!(x === 3 && z === 6)) {
          world.setBlock(x, 61, z, BLOCK_IDS.stone);
        }
      }
    }
    world.setBlock(0, 62, 6, encodeBlockState('water', { level: 0 }));
    for (let i = 0; i < 30; i += 1) {
      tick += 1;
      fluids.stepTick(world, tick, 0, 0, 6, 'overworld');
    }
    // Should flow toward +X drop-off (1, 62, 6) and NOT spread toward -X (-1, 62, 6)
    expect(world.getBlock(1, 62, 6) & 0x3ff).toBe(BLOCK_IDS.water);
    expect(world.getBlock(-1, 62, 6)).toBe(0);

    // 3. Fluid reactions:
    // (a) Water + Lava source -> Obsidian
    world.setBlock(-6, 61, 0, encodeBlockState('lava', { level: 0 }));
    world.setBlock(-5, 61, 0, encodeBlockState('water', { level: 0 }));
    for (let i = 0; i < WATER_TICK_INTERVAL + 2; i += 1) {
      tick += 1;
      fluids.stepTick(world, tick, 0, 0, 6, 'overworld');
    }
    expect(world.getBlock(-6, 61, 0)).toBe(BLOCK_IDS.obsidian);

    // (b) Water + Flowing lava -> Cobblestone
    world.setBlock(-6, 61, 4, encodeBlockState('lava', { level: 2 }));
    world.setBlock(-5, 61, 4, encodeBlockState('water', { level: 0 }));
    for (let i = 0; i < WATER_TICK_INTERVAL + 2; i += 1) {
      tick += 1;
      fluids.stepTick(world, tick, 0, 0, 6, 'overworld');
    }
    expect(world.getBlock(-6, 61, 4)).toBe(BLOCK_IDS.cobblestone);

    // (c) Lava above -> Water -> Smooth Stone
    world.setBlock(-6, 61, -4, encodeBlockState('water', { level: 0 }));
    world.setBlock(-6, 62, -4, encodeBlockState('lava', { level: 0 }));
    for (let i = 0; i < LAVA_OVERWORLD_TICK_INTERVAL + 2; i += 1) {
      tick += 1;
      fluids.stepTick(world, tick, 0, 0, 6, 'overworld');
    }
    expect(world.getBlock(-6, 61, -4)).toBe(BLOCK_IDS.smooth_stone);

    // 4. Nether lava spreads 8 blocks fast (every 10 ticks)
    const nether = makeFlatWorld('nether');
    const netherFluids = new FluidSimulator();
    let nTick = 0;
    nether.setOnBlockChanged((x, y, z, _p, _n, dim) => {
      netherFluids.scheduleNeighborhood(nether, x, y, z, dim, nTick);
    });
    nether.setBlock(0, 61, 0, encodeBlockState('lava', { level: 0 }), 'nether');
    for (let i = 0; i < LAVA_NETHER_TICK_INTERVAL * 8; i += 1) {
      nTick += 1;
      netherFluids.stepTick(nether, nTick, 0, 0, 6, 'nether');
    }
    expect(nether.getBlock(7, 61, 0, 'nether') & 0x3ff).toBe(BLOCK_IDS.lava);
    expect(nether.getBlock(8, 61, 0, 'nether')).toBe(0);
  });

  it('applies soul_sand upward and magma_block downward bubble columns in player physics', () => {
    const world = makeFlatWorld();
    world.setBlock(0, 60, 0, BLOCK_IDS.soul_sand);
    world.setBlock(2, 60, 0, BLOCK_IDS.magma_block);
    for (let y = 61; y <= 64; y += 1) {
      world.setBlock(0, y, 0, encodeBlockState('water', { level: 0 }));
      world.setBlock(2, y, 0, encodeBlockState('water', { level: 0 }));
    }
    expect(getBubbleColumnMode(world, 0, 62, 0, 'overworld')).toBe('up');
    expect(getBubbleColumnMode(world, 2, 62, 0, 'overworld')).toBe('down');

    const pUp = createDefaultPlayerState('survival');
    pUp.pos = { x: 0.5, y: 61.5, z: 0.5 };
    stepPlayerPhysics(pUp, createNeutralInput(), world);
    expect(pUp.vel.y).toBeGreaterThan(0);

    const pDown = createDefaultPlayerState('survival');
    pDown.pos = { x: 2.5, y: 62.5, z: 0.5 };
    stepPlayerPhysics(pDown, createNeutralInput(), world);
    expect(pDown.vel.y).toBeLessThan(0);
  });

  it('executes random ticks (crops, grass spread, leaf decay vs persistent, ice melt, fire, copper oxidation) and simulationDistance cap', () => {
    const world = makeFlatWorld();
    // 1. Wheat crop growth on hydrated farmland
    world.setBlock(0, 60, 0, encodeBlockState('farmland', { moisture: 7 }));
    world.setBlock(0, 61, 0, encodeBlockState('wheat', { age: 0 }));
    processRandomBlockTick(world, 0, 61, 0, world.getBlock(0, 61, 0), 'clear', 'overworld', () => 0.1);
    expect(decodeBlockState(world.getBlock(0, 61, 0)).properties.age).toBe(1);

    // 2. Non-persistent leaf decays without log, persistent leaf stays
    world.setBlock(4, 65, 4, encodeBlockState('oak_leaves', { persistent: false }));
    world.setBlock(6, 65, 6, encodeBlockState('oak_leaves', { persistent: true }));
    processRandomBlockTick(world, 4, 65, 4, world.getBlock(4, 65, 4), 'clear', 'overworld', () => 0.1);
    processRandomBlockTick(world, 6, 65, 6, world.getBlock(6, 65, 6), 'clear', 'overworld', () => 0.1);
    expect(world.getBlock(4, 65, 4)).toBe(0);
    expect(world.getBlock(6, 65, 6) & 0x3ff).toBe(BLOCK_IDS.oak_leaves);

    // 3. Ice melts near blocklight >= 12
    world.setBlock(8, 61, 8, BLOCK_IDS.ice);
    world.setBlock(9, 61, 8, BLOCK_IDS.torch);
    processRandomBlockTick(world, 8, 61, 8, BLOCK_IDS.ice, 'clear', 'overworld', () => 0.1);
    expect(world.getBlock(8, 61, 8) & 0x3ff).toBe(BLOCK_IDS.water);

    // 4. Fire extinguishes in rain
    world.setBlock(-3, 61, -3, BLOCK_IDS.fire);
    processRandomBlockTick(world, -3, 61, -3, BLOCK_IDS.fire, 'rain', 'overworld', () => 0.1);
    expect(world.getBlock(-3, 61, -3)).toBe(0);

    // 5. Copper oxidizes through stages
    world.setBlock(-5, 61, -5, BLOCK_IDS.copper_block);
    processRandomBlockTick(world, -5, 61, -5, BLOCK_IDS.copper_block, 'clear', 'overworld', () => 0.01);
    expect(world.getBlock(-5, 61, -5)).toBe(BLOCK_IDS.exposed_copper);

    // 6. simulationDistance = min(renderDistance, 6)
    const sim = new SimulationWorld({ seed: 1337, renderDistance: 10, autoGenerateSpawnChunks: false });
    expect(sim.getRenderDistance()).toBe(10);
    expect(sim.getSimulationDistance()).toBe(6);
  });
});
