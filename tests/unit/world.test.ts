import { describe, expect, it } from 'vitest';
import { MIN_Y, SUB_CHUNK_COUNT, SUB_CHUNK_VOLUME, WORLD_BORDER } from '../../src/sim/math/coords';
import { BLOCK_IDS } from '../../src/sim/registry/blocks';
import {
  createChunkColumn,
  createSubChunk,
  packLight,
  unpackBlockLight,
  unpackSkyLight,
} from '../../src/sim/world/chunk';
import { generateSandboxChunk } from '../../src/sim/world/sandboxGen';
import { WorldStore } from '../../src/sim/world/worldStore';

describe('world/chunk & worldStore', () => {
  it('packs sky and block light nibbles cleanly inside Uint8Array', () => {
    const sub = createSubChunk(4, 15);
    expect(sub.blocks.length).toBe(SUB_CHUNK_VOLUME);
    expect(sub.light.length).toBe(SUB_CHUNK_VOLUME);
    expect(unpackSkyLight(sub.light[0]!)).toBe(15);
    expect(unpackBlockLight(sub.light[0]!)).toBe(0);

    const packed = packLight(11, 14);
    expect(unpackSkyLight(packed)).toBe(11);
    expect(unpackBlockLight(packed)).toBe(14);
  });

  it('stores and retrieves blocks across negative coordinates and rejects out-of-bounds edits', () => {
    const store = new WorldStore();
    const chunk = createChunkColumn(-1, -1, 'overworld');
    expect(chunk.subChunks.length).toBe(SUB_CHUNK_COUNT);
    store.setChunk(chunk);

    expect(store.setBlock(-1, 64, -1, BLOCK_IDS.stone, 'overworld')).toBe(true);
    expect(store.getBlock(-1, 64, -1, 'overworld')).toBe(BLOCK_IDS.stone);
    expect(chunk.dirtyPersist).toBe(true);

    // Out-of-bounds vertical and horizontal rejections
    expect(store.setBlock(-1, MIN_Y - 1, -1, BLOCK_IDS.stone, 'overworld')).toBe(false);
    expect(store.setBlock(-1, 320, -1, BLOCK_IDS.stone, 'overworld')).toBe(false);
    expect(store.setBlock(WORLD_BORDER + 1, 64, 0, BLOCK_IDS.stone, 'overworld')).toBe(false);
  });

  it('updates skylight dynamically for glass vs opaque stone and runs blocklight BFS for torches', () => {
    const store = new WorldStore();
    store.setChunk(generateSandboxChunk(1337, 0, 0));

    // Above open spawn pad: sky=15
    expect(store.getSkyLight(4, 65, 4)).toBe(15);

    // Placing glass overhead at Y=67 keeps sky=15 beneath it
    store.setBlock(4, 67, 4, BLOCK_IDS.glass);
    expect(store.getSkyLight(4, 65, 4)).toBe(15);

    // Replacing with opaque stone drops skylight beneath it (< 15)
    store.setBlock(4, 67, 4, BLOCK_IDS.stone);
    expect(store.getSkyLight(4, 65, 4)).toBeLessThan(15);

    // Removing stone restores sky=15
    store.setBlock(4, 67, 4, BLOCK_IDS.air);
    expect(store.getSkyLight(4, 65, 4)).toBe(15);

    // Torch emits blocklight=14 decaying by 1 per Manhattan block, cleared on break
    store.setBlock(5, 64, 5, BLOCK_IDS.torch);
    expect(store.getBlockLight(5, 64, 5)).toBe(14);
    expect(store.getBlockLight(6, 64, 5)).toBe(13);
    expect(store.getBlockLight(5, 65, 5)).toBe(13);
    expect(store.getBlockLight(8, 64, 5)).toBe(11);

    store.setBlock(5, 64, 5, BLOCK_IDS.air);
    expect(store.getBlockLight(5, 64, 5)).toBe(0);
    expect(store.getBlockLight(6, 64, 5)).toBe(0);

    // Opaque roof placed in upper subchunk (Y=90) above unallocated sy=8 air subchunk (Y=64..79)
    // still pulls lateral skylight=14 into Y=64 and restores sky=15 when removed
    store.setBlock(6, 90, 6, BLOCK_IDS.stone);
    expect(store.getSkyLight(6, 64, 6)).toBe(14);
    store.setBlock(6, 90, 6, BLOCK_IDS.air);
    expect(store.getSkyLight(6, 64, 6)).toBe(15);
  });

  it('handles ±30M world-border edits without OOM, preserves leaves/ice canopy skylight, and keeps Y=250 roof BFS fast', () => {
    const store = new WorldStore();
    const posChunkX = Math.floor(WORLD_BORDER / 16);
    const negChunkX = Math.floor(-WORLD_BORDER / 16);
    store.setChunk(generateSandboxChunk(1337, posChunkX, 0));
    store.setChunk(generateSandboxChunk(1337, negChunkX, 0));

    expect(store.setBlock(WORLD_BORDER, 80, 0, BLOCK_IDS.stone)).toBe(true);
    expect(store.setBlock(WORLD_BORDER, 81, 0, BLOCK_IDS.torch)).toBe(true);
    expect(store.getBlockLight(WORLD_BORDER, 81, 0)).toBe(14);
    expect(store.setBlock(-WORLD_BORDER, 80, 0, BLOCK_IDS.stone)).toBe(true);
    expect(store.setBlock(WORLD_BORDER + 1, 80, 0, BLOCK_IDS.stone)).toBe(false);

    // 7x7 oak_leaves and ice canopies retain exact vertical attenuation (14 and 13) all the way down
    const canopyStore = new WorldStore();
    for (let cz = 0; cz <= 2; cz += 1) {
      for (let cx = 0; cx <= 2; cx += 1) {
        canopyStore.setChunk(generateSandboxChunk(1337, cx, cz));
      }
    }
    for (let x = 18; x <= 24; x += 1) {
      for (let z = 4; z <= 10; z += 1) {
        canopyStore.setBlock(x, 90, z, BLOCK_IDS.oak_leaves);
      }
    }
    for (let x = 4; x <= 10; x += 1) {
      for (let z = 4; z <= 10; z += 1) {
        canopyStore.setBlock(x, 90, z, BLOCK_IDS.ice);
      }
    }
    for (let y = 64; y <= 89; y += 1) {
      expect(canopyStore.getSkyLight(21, y, 7)).toBe(14);
      expect(canopyStore.getSkyLight(7, y, 7)).toBe(13);
    }

    // 10x10 opaque roof at Y=250 stays well under the 50ms tick budget per block
    const t0 = performance.now();
    for (let x = 15; x <= 24; x += 1) {
      for (let z = 15; z <= 24; z += 1) {
        canopyStore.setBlock(x, 250, z, BLOCK_IDS.stone);
      }
    }
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(1000);
  });
});

describe('world/sandboxGen', () => {
  it('generates deterministic terrain with bedrock, flat spawn pad, showcase features, and initial lighting', () => {
    const c1 = generateSandboxChunk(1337, 0, 0);
    const c2 = generateSandboxChunk('1337', 0, 0);
    const cDiff = generateSandboxChunk(9999, 2, 2);
    const cSameFar = generateSandboxChunk(1337, 2, 2);

    expect(c1.heightmap).toEqual(c2.heightmap);
    expect(c1.subChunks[4]?.blocks).toEqual(c2.subChunks[4]?.blocks);
    expect(cSameFar.heightmap).not.toEqual(cDiff.heightmap);

    const store = new WorldStore();
    for (let cz = -2; cz <= 2; cz += 1) {
      for (let cx = -2; cx <= 2; cx += 1) {
        store.setChunk(generateSandboxChunk(1337, cx, cz));
      }
    }

    // Bedrock floor & flat grass spawn pad at (0, 63, 0) with clear sky above
    expect(store.getBlock(0, -64, 0)).toBe(BLOCK_IDS.bedrock);
    expect(store.getBlock(0, 63, 0)).toBe(BLOCK_IDS.grass_block);
    expect(store.getBlock(0, 64, 0)).toBe(BLOCK_IDS.air);
    expect(store.getSkyLight(0, 64, 0)).toBe(15);
    expect(store.getSkyLight(0, 40, 0)).toBe(0);
    expect(store.getBiome(0, 0)).toBe('plains');

    // Showcase features: water basin, ice, soul_sand, crafting_table, chest + torch
    expect(store.getBlock(16, 62, 0)).toBe(BLOCK_IDS.water);
    expect(store.getBlock(0, 63, -16)).toBe(BLOCK_IDS.ice);
    expect(store.getBlock(0, 63, -19)).toBe(BLOCK_IDS.soul_sand);
    expect(store.getBlock(0, 64, 17)).toBe(BLOCK_IDS.crafting_table);
    expect((store.getBlock(1, 64, 17) & 0x3ff)).toBe(BLOCK_IDS.chest);
    expect(store.getBlockEntity(1, 64, 17)?.kind).toBe('chest');
    expect(store.getBlock(2, 66, 17)).toBe(BLOCK_IDS.torch);
    expect(store.getBlockLight(2, 66, 17)).toBe(14);
  });
});
