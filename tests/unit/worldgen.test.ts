import { describe, expect, it } from 'vitest';
import {
  BEDROCK_MAX_Y,
  BEDROCK_MIN_Y,
  CHUNK_DEPTH,
  CHUNK_WIDTH,
  MAX_Y,
  MIN_Y,
  SEA_LEVEL_Y,
  SURFACE_Y,
  columnCoordsToIndex,
  localCoordsToIndex,
  worldYToLocalY,
  worldYToSubChunkIndex,
} from '../../src/sim/math/coords';
import { BIOME_LIST, getBiomeDef, type BiomeId } from '../../src/sim/registry/biomes';
import {
  BLOCK_IDS,
  decodeBlockState,
  isLeavesBlock,
} from '../../src/sim/registry/blocks';
import {
  getChunkBlock,
  unpackBlockLight,
  unpackSkyLight,
} from '../../src/sim/world/chunk';
import { generateOverworldChunk } from '../../src/sim/worldgen/chunkGenerator';
import {
  findSafeSpawnPoint,
  getNoisePipeline,
  sampleColumnNoise,
} from '../../src/sim/worldgen/noisePipeline';

function getLightAt(
  chunk: ReturnType<typeof generateOverworldChunk>,
  lx: number,
  y: number,
  lz: number,
): { sky: number; block: number } {
  const sy = worldYToSubChunkIndex(y);
  const sub = chunk.subChunks[sy];
  if (!sub) {
    const topY = chunk.heightmap[columnCoordsToIndex(lx, lz)] ?? MIN_Y - 1;
    return { sky: y > topY ? 15 : 0, block: 0 };
  }
  const ly = worldYToLocalY(y);
  const packed = sub.light[localCoordsToIndex(lx, ly, lz)] ?? 0;
  return { sky: unpackSkyLight(packed), block: unpackBlockLight(packed) };
}

describe('M2 Overworld Worldgen Pipeline', () => {
  it('is strictly deterministic for identical seeds and differs for distinct seeds', () => {
    const a = generateOverworldChunk(1337, 2, -3);
    const b = generateOverworldChunk('1337', 2, -3);
    const c = generateOverworldChunk(99999, 2, -3);

    expect(a.biomes).toEqual(b.biomes);
    expect(a.heightmap).toEqual(b.heightmap);
    expect(a.subChunks.length).toBe(b.subChunks.length);

    for (let sy = 0; sy < a.subChunks.length; sy += 1) {
      const sa = a.subChunks[sy];
      const sb = b.subChunks[sy];
      if (!sa || !sb) {
        expect(sa).toBe(sb);
      } else {
        expect(sa.nonAirCount).toBe(sb.nonAirCount);
        expect(sa.blocks).toEqual(sb.blocks);
        expect(sa.light).toEqual(sb.light);
      }
    }

    let anyDiff = false;
    for (let i = 0; i < a.heightmap.length; i += 1) {
      if (a.heightmap[i] !== c.heightmap[i] || a.biomes[i] !== c.biomes[i]) {
        anyDiff = true;
        break;
      }
    }
    if (!anyDiff) {
      for (let sy = 0; sy < a.subChunks.length && !anyDiff; sy += 1) {
        const sa = a.subChunks[sy];
        const sc = c.subChunks[sy];
        if (!sa || !sc) {
          if (sa !== sc) anyDiff = true;
          continue;
        }
        for (let i = 0; i < sa.blocks.length; i += 1) {
          if (sa.blocks[i] !== sc.blocks[i]) {
            anyDiff = true;
            break;
          }
        }
      }
    }
    expect(anyDiff).toBe(true);
  });

  it('guarantees safe flat plains spawn at (0, 0) for seed 1337 and valid findSafeSpawnPoint', () => {
    const spawn = findSafeSpawnPoint(1337);
    expect(spawn).toEqual({ x: 0.5, y: 64, z: 0.5 });

    const originChunk = generateOverworldChunk(1337, 0, 0);
    expect(getChunkBlock(originChunk, 0, SURFACE_Y, 0)).toBe(BLOCK_IDS.grass_block);
    expect(getChunkBlock(originChunk, 0, SURFACE_Y + 1, 0)).toBe(BLOCK_IDS.air);
    expect(originChunk.biomes[columnCoordsToIndex(0, 0)]).toBe(getBiomeDef('plains').numericId);

    const altSpawn = findSafeSpawnPoint('custom-seed-42');
    const scx = Math.floor(altSpawn.x / 16);
    const scz = Math.floor(altSpawn.z / 16);
    const slx = ((Math.floor(altSpawn.x) % 16) + 16) % 16;
    const slz = ((Math.floor(altSpawn.z) % 16) + 16) % 16;
    const altChunk = generateOverworldChunk('custom-seed-42', scx, scz);
    expect(getChunkBlock(altChunk, slx, Math.floor(altSpawn.y) - 1, slz)).not.toBe(BLOCK_IDS.air);
    expect(getChunkBlock(altChunk, slx, Math.floor(altSpawn.y), slz)).toBe(BLOCK_IDS.air);
  });

  it('reaches all 10 Overworld biomes across sampled world coordinates', () => {
    const pipeline = getNoisePipeline(1337);
    const seen = new Set<BiomeId>();

    for (let wz = -2400; wz <= 2400; wz += 64) {
      for (let wx = -2400; wx <= 2400; wx += 64) {
        const col = sampleColumnNoise(pipeline, wx, wz);
        seen.add(col.biome);
        if (seen.size === BIOME_LIST.length) {
          break;
        }
      }
      if (seen.size === BIOME_LIST.length) {
        break;
      }
    }

    for (const biome of BIOME_LIST) {
      expect(seen.has(biome.id), `Expected biome ${biome.id} to be reachable`).toBe(true);
    }
  });

  it('generates bedrock in -64..-60, deepslate <= 0, and stone > 8', () => {
    const chunk = generateOverworldChunk(1337, 3, 4);

    for (let lz = 0; lz < CHUNK_DEPTH; lz += 1) {
      for (let lx = 0; lx < CHUNK_WIDTH; lx += 1) {
        expect(getChunkBlock(chunk, lx, BEDROCK_MIN_Y, lz)).toBe(BLOCK_IDS.bedrock);
        for (let y = BEDROCK_MAX_Y + 1; y <= MAX_Y; y += 1) {
          expect(getChunkBlock(chunk, lx, y, lz)).not.toBe(BLOCK_IDS.bedrock);
        }

        // At Y=-10, solid rock must be deepslate (or ore/lava/air)
        const bNeg10 = getChunkBlock(chunk, lx, -10, lz);
        expect(bNeg10).not.toBe(BLOCK_IDS.stone);

        // At Y=20, solid base rock must not be deepslate
        const bPos20 = getChunkBlock(chunk, lx, 20, lz);
        expect(bPos20).not.toBe(BLOCK_IDS.deepslate);
      }
    }
  });

  it('generates biome-specific surface/subsurface blocks and ocean water up to SEA_LEVEL_Y', () => {
    const pipeline = getNoisePipeline(1337);
    const biomeSampleChunk = new Map<BiomeId, { cx: number; cz: number }>();

    for (let cz = -150; cz <= 150 && biomeSampleChunk.size < BIOME_LIST.length; cz += 4) {
      for (let cx = -150; cx <= 150 && biomeSampleChunk.size < BIOME_LIST.length; cx += 4) {
        const col = sampleColumnNoise(pipeline, cx * 16 + 8, cz * 16 + 8);
        if (!biomeSampleChunk.has(col.biome)) {
          biomeSampleChunk.set(col.biome, { cx, cz });
        }
      }
    }

    // Ocean water fill up to SEA_LEVEL_Y
    const oceanCoords = biomeSampleChunk.get('ocean')!;
    const oceanChunk = generateOverworldChunk(1337, oceanCoords.cx, oceanCoords.cz);
    let foundWaterAtSeaLevel = false;
    for (let lz = 0; lz < CHUNK_DEPTH; lz += 1) {
      for (let lx = 0; lx < CHUNK_WIDTH; lx += 1) {
        if (getChunkBlock(oceanChunk, lx, SEA_LEVEL_Y, lz) === BLOCK_IDS.water) {
          foundWaterAtSeaLevel = true;
          break;
        }
      }
    }
    expect(foundWaterAtSeaLevel).toBe(true);

    // Desert sand & sandstone
    const desertCoords = biomeSampleChunk.get('desert')!;
    const desertChunk = generateOverworldChunk(1337, desertCoords.cx, desertCoords.cz);
    let foundSand = false;
    let foundSandstone = false;
    for (let lz = 0; lz < CHUNK_DEPTH; lz += 1) {
      for (let lx = 0; lx < CHUNK_WIDTH; lx += 1) {
        for (let y = 50; y <= 100; y += 1) {
          const b = getChunkBlock(desertChunk, lx, y, lz);
          if (b === BLOCK_IDS.sand) foundSand = true;
          if (b === BLOCK_IDS.sandstone) foundSandstone = true;
        }
      }
    }
    expect(foundSand).toBe(true);
    expect(foundSandstone).toBe(true);

    // Mushroom island mycelium
    const mushCoords = biomeSampleChunk.get('mushroom_island')!;
    const mushChunk = generateOverworldChunk(1337, mushCoords.cx, mushCoords.cz);
    let foundMycelium = false;
    for (let lz = 0; lz < CHUNK_DEPTH; lz += 1) {
      for (let lx = 0; lx < CHUNK_WIDTH; lx += 1) {
        for (let y = SEA_LEVEL_Y; y <= 100; y += 1) {
          if (getChunkBlock(mushChunk, lx, y, lz) === BLOCK_IDS.mycelium) {
            foundMycelium = true;
          }
        }
      }
    }
    expect(foundMycelium).toBe(true);

    // Deep dark sculk
    const ddCoords = biomeSampleChunk.get('deep_dark')!;
    const ddChunk = generateOverworldChunk(1337, ddCoords.cx, ddCoords.cz);
    let foundSculk = false;
    for (let lz = 0; lz < CHUNK_DEPTH; lz += 1) {
      for (let lx = 0; lx < CHUNK_WIDTH; lx += 1) {
        for (let y = 40; y <= 85; y += 1) {
          if (getChunkBlock(ddChunk, lx, y, lz) === BLOCK_IDS.sculk) {
            foundSculk = true;
          }
        }
      }
    }
    expect(foundSculk).toBe(true);
  });

  it('carves 3D caves and places underground lava below Y=-54', () => {
    let foundUndergroundAir = false;
    let foundDeepLava = false;

    for (let cz = -3; cz <= 3 && (!foundUndergroundAir || !foundDeepLava); cz += 1) {
      for (let cx = -3; cx <= 3 && (!foundUndergroundAir || !foundDeepLava); cx += 1) {
        const chunk = generateOverworldChunk(1337, cx, cz);
        for (let lz = 0; lz < CHUNK_DEPTH; lz += 1) {
          for (let lx = 0; lx < CHUNK_WIDTH; lx += 1) {
            for (let y = -59; y <= 40; y += 1) {
              const b = getChunkBlock(chunk, lx, y, lz);
              if (b === BLOCK_IDS.air) {
                foundUndergroundAir = true;
              }
              if (y <= -54 && b === BLOCK_IDS.lava) {
                foundDeepLava = true;
              }
            }
          }
        }
      }
    }

    expect(foundUndergroundAir).toBe(true);
    expect(foundDeepLava).toBe(true);
  });

  it('generates all 8 Overworld ores with emerald_ore strictly in mountains', () => {
    const pipeline = getNoisePipeline(1337);
    const foundOres = new Set<number>();
    const targetOres = [
      BLOCK_IDS.coal_ore,
      BLOCK_IDS.iron_ore,
      BLOCK_IDS.copper_ore,
      BLOCK_IDS.gold_ore,
      BLOCK_IDS.redstone_ore,
      BLOCK_IDS.lapis_ore,
      BLOCK_IDS.diamond_ore,
      BLOCK_IDS.emerald_ore,
    ];

    const mountainId = getBiomeDef('mountains').numericId;

    // Sample a mix of origin chunks and mountain chunks
    const coordsToCheck: { cx: number; cz: number }[] = [
      { cx: 0, cz: 0 },
      { cx: 1, cz: 0 },
      { cx: 0, cz: 1 },
      { cx: -1, cz: -1 },
    ];
    for (let cz = -120; cz <= 120 && coordsToCheck.length < 16; cz += 5) {
      for (let cx = -120; cx <= 120 && coordsToCheck.length < 16; cx += 5) {
        if (sampleColumnNoise(pipeline, cx * 16 + 8, cz * 16 + 8).biome === 'mountains') {
          coordsToCheck.push({ cx, cz });
        }
      }
    }

    for (const { cx, cz } of coordsToCheck) {
      const chunk = generateOverworldChunk(1337, cx, cz);
      for (let sy = 0; sy < chunk.subChunks.length; sy += 1) {
        const sub = chunk.subChunks[sy];
        if (!sub || sub.nonAirCount === 0) continue;
        for (let i = 0; i < sub.blocks.length; i += 1) {
          const b = sub.blocks[i]!;
          if (targetOres.includes(b)) {
            foundOres.add(b);
            if (b === BLOCK_IDS.emerald_ore) {
              const lx = i & 0xf;
              const lz = (i >> 4) & 0xf;
              expect(chunk.biomes[columnCoordsToIndex(lx, lz)]).toBe(mountainId);
            }
          }
        }
      }
    }

    for (const ore of targetOres) {
      expect(foundOres.has(ore), `Expected ore ${ore} to be generated`).toBe(true);
    }
  });

  it('decorates biomes with non-persistent leaves, trees, flora, and snow layers', () => {
    const pipeline = getNoisePipeline(1337);
    let foundOak = false;
    let foundSpruce = false;
    let foundJungle = false;
    let foundVines = false;
    let foundSnowLayer = false;
    let foundFlora = false;

    const findBiomeChunk = (target: BiomeId) => {
      for (let cz = -150; cz <= 150; cz += 3) {
        for (let cx = -150; cx <= 150; cx += 3) {
          if (sampleColumnNoise(pipeline, cx * 16 + 8, cz * 16 + 8).biome === target) {
            return { cx, cz };
          }
        }
      }
      throw new Error(`Could not find ${target}`);
    };

    const forest = findBiomeChunk('forest');
    const taiga = findBiomeChunk('taiga');
    const jungle = findBiomeChunk('jungle');

    for (const { cx, cz } of [forest, taiga, jungle]) {
      const chunk = generateOverworldChunk(1337, cx, cz);
      for (let sy = 7; sy < chunk.subChunks.length; sy += 1) {
        const sub = chunk.subChunks[sy];
        if (!sub || sub.nonAirCount === 0) continue;
        for (let i = 0; i < sub.blocks.length; i += 1) {
          const b = sub.blocks[i]!;
          if (b === BLOCK_IDS.oak_log) foundOak = true;
          if (b === BLOCK_IDS.spruce_log) foundSpruce = true;
          if (b === BLOCK_IDS.jungle_log) foundJungle = true;
          if (b === BLOCK_IDS.vines) foundVines = true;
          if (b === BLOCK_IDS.snow) foundSnowLayer = true;
          if (b === BLOCK_IDS.tall_grass || b === BLOCK_IDS.poppy) foundFlora = true;
          if (isLeavesBlock(b)) {
            expect(decodeBlockState(b).properties.persistent).toBeFalsy();
          }
        }
      }
    }

    expect(foundOak).toBe(true);
    expect(foundSpruce).toBe(true);
    expect(foundJungle).toBe(true);
    expect(foundVines).toBe(true);
    expect(foundSnowLayer).toBe(true);
    expect(foundFlora).toBe(true);
  });

  it('computes initial vertical skylight attenuation and blocklight BFS for lava and brown_mushroom', () => {
    const chunk = generateOverworldChunk(1337, 0, 0);
    // Above origin surface (Y=64), skylight must be 15
    expect(getLightAt(chunk, 0, SURFACE_Y + 1, 0).sky).toBe(15);
    // Underground below solid grass/dirt/stone, skylight must be 0
    expect(getLightAt(chunk, 0, 30, 0).sky).toBe(0);

    // Verify lava (15) and brown_mushroom (1) emit blocklight in generated chunks
    let verifiedLavaLight = false;
    let verifiedMushroomLight = false;
    const pipeline = getNoisePipeline(1337);

    for (let cz = -150; cz <= 150 && (!verifiedLavaLight || !verifiedMushroomLight); cz += 5) {
      for (let cx = -150; cx <= 150 && (!verifiedLavaLight || !verifiedMushroomLight); cx += 5) {
        const col = sampleColumnNoise(pipeline, cx * 16 + 8, cz * 16 + 8);
        if (verifiedLavaLight && col.biome !== 'mushroom_island') continue;
        const c = generateOverworldChunk(1337, cx, cz);
        for (let sy = 0; sy < c.subChunks.length; sy += 1) {
          const sub = c.subChunks[sy];
          if (!sub || sub.nonAirCount === 0) continue;
          const baseY = MIN_Y + sy * 16;
          for (let i = 0; i < sub.blocks.length; i += 1) {
            const b = sub.blocks[i]!;
            if (b === BLOCK_IDS.lava && !verifiedLavaLight) {
              const lx = i & 0xf;
              const lz = (i >> 4) & 0xf;
              const ly = (i >> 8) & 0xf;
              expect(getLightAt(c, lx, baseY + ly, lz).block).toBe(15);
              verifiedLavaLight = true;
            }
            if (b === BLOCK_IDS.brown_mushroom && !verifiedMushroomLight) {
              const lx = i & 0xf;
              const lz = (i >> 4) & 0xf;
              const ly = (i >> 8) & 0xf;
              expect(getLightAt(c, lx, baseY + ly, lz).block).toBe(1);
              verifiedMushroomLight = true;
            }
          }
        }
      }
    }

    expect(verifiedLavaLight).toBe(true);
    expect(verifiedMushroomLight).toBe(true);
  });

  it('provides clean fallback chunks for nether and the_end dimensions', () => {
    const nether = generateOverworldChunk(1337, 0, 0, 'nether');
    const theEnd = generateOverworldChunk(1337, 0, 0, 'the_end');

    expect(nether.dimension).toBe('nether');
    expect(getChunkBlock(nether, 0, MIN_Y, 0)).toBe(BLOCK_IDS.bedrock);
    expect(theEnd.dimension).toBe('the_end');
    expect(getChunkBlock(theEnd, 0, MIN_Y, 0)).toBe(BLOCK_IDS.bedrock);
  });
});
