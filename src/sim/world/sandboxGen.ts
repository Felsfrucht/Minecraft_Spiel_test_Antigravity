import { createNoise2D } from 'simplex-noise';
import {
  BEDROCK_MAX_Y,
  BEDROCK_MIN_Y,
  MAX_Y,
  MIN_Y,
  SEA_LEVEL_Y,
  SURFACE_Y,
  columnCoordsToIndex,
  localCoordsToIndex,
  worldYToLocalY,
  worldYToSubChunkIndex,
  type DimensionId,
} from '../math/coords';
import { createMulberry32, hashCoords3D, hashSeed } from '../math/prng';
import { getBiomeDef, type BiomeId } from '../registry/biomes';
import {
  BLOCK_IDS,
  encodeBlockState,
  getBlockOpacity,
  type BlockStateId,
} from '../registry/blocks';
import {
  blockEntityKey,
  createChunkColumn,
  createSubChunk,
  getChunkBlock,
  getOrCreateSubChunk,
  packLight,
  unpackBlockLight,
  unpackSkyLight,
  type ChunkColumnData,
  type SubChunkData,
} from './chunk';

export const SPAWN_SAFE_RADIUS = 12;

export function sampleSandboxBiome(
  seed: number,
  wx: number,
  wz: number,
): BiomeId {
  // Keep central spawn and showcase pad consistently in Plains.
  if (Math.abs(wx) <= 24 && Math.abs(wz) <= 24) {
    return 'plains';
  }

  const h = (hashCoords3D(seed ^ 0x13579bdf, Math.floor(wx / 64), 0, Math.floor(wz / 64)) >>> 0) % 100;
  if (h < 18) return 'plains';
  if (h < 34) return 'forest';
  if (h < 48) return 'desert';
  if (h < 60) return 'taiga';
  if (h < 70) return 'jungle';
  if (h < 79) return 'swamp';
  if (h < 88) return 'mountains';
  if (h < 95) return 'ocean';
  if (h < 98) return 'mushroom_island';
  return 'deep_dark';
}

function setRaw(chunk: ChunkColumnData, lx: number, y: number, lz: number, blockId: BlockStateId): void {
  if (y < MIN_Y || y > MAX_Y) return;
  const sy = (y + 64) >> 4;
  let sub: SubChunkData | null | undefined = chunk.subChunks[sy];
  if (!sub) {
    if (blockId === 0) return;
    sub = createSubChunk(sy, 15);
    chunk.subChunks[sy] = sub;
  }
  const idx = ((y - (MIN_Y + sy * 16)) << 8) | (lz << 4) | lx;
  const prev = sub.blocks[idx] ?? 0;
  if (prev === blockId) return;
  if (prev === 0) sub.nonAirCount += 1;
  else if (blockId === 0) sub.nonAirCount -= 1;
  sub.blocks[idx] = blockId;
}

function placeShowcaseStructure(
  chunk: ChunkColumnData,
  lx: number,
  lz: number,
  wx: number,
  wz: number,
): void {
  // Water basin (Y <= 62, shoreline at Y=63)
  if (wx >= 14 && wx <= 20 && wz >= -4 && wz <= 4) {
    for (let y = 60; y <= 63; y += 1) {
      if (y === 60) {
        setRaw(chunk, lx, y, lz, BLOCK_IDS.sand);
      } else if (y <= SEA_LEVEL_Y) {
        setRaw(chunk, lx, y, lz, BLOCK_IDS.water);
      } else {
        setRaw(chunk, lx, y, lz, BLOCK_IDS.air);
      }
    }
    return;
  }

  // Ice track & Soul Sand strip north of spawn pad
  if (wx >= -8 && wx <= 8 && wz >= -20 && wz <= -15) {
    if (wz >= -17) {
      setRaw(chunk, lx, SURFACE_Y, lz, BLOCK_IDS.ice);
    } else {
      setRaw(chunk, lx, SURFACE_Y, lz, BLOCK_IDS.soul_sand);
    }
    return;
  }

  // South showcase blocks, partial blocks, interactive blocks, and lighting
  if (wz === 15 && wx >= -8 && wx <= 8) {
    const palette: readonly BlockStateId[] = [
      BLOCK_IDS.stone,
      BLOCK_IDS.smooth_stone,
      BLOCK_IDS.cobblestone,
      BLOCK_IDS.oak_planks,
      BLOCK_IDS.oak_log,
      BLOCK_IDS.glass,
      BLOCK_IDS.white_wool,
      BLOCK_IDS.coal_block,
      BLOCK_IDS.iron_block,
      BLOCK_IDS.gold_block,
      BLOCK_IDS.obsidian,
      BLOCK_IDS.coal_ore,
      BLOCK_IDS.iron_ore,
      BLOCK_IDS.gold_ore,
      BLOCK_IDS.diamond_ore,
      BLOCK_IDS.hay_block,
      BLOCK_IDS.oak_leaves,
    ];
    const block = palette[wx + 8];
    if (block !== undefined) {
      setRaw(chunk, lx, 64, lz, block);
    }
  }

  if (wz === 17 && wx >= -6 && wx <= 6) {
    if (wx === -6) setRaw(chunk, lx, 64, lz, BLOCK_IDS.oak_slab);
    if (wx === -5) setRaw(chunk, lx, 64, lz, BLOCK_IDS.stone_slab);
    if (wx === -4) setRaw(chunk, lx, 64, lz, encodeBlockState('oak_stairs', { facing: 'south' }));
    if (wx === -3) setRaw(chunk, lx, 64, lz, encodeBlockState('stone_stairs', { facing: 'south' }));
    if (wx === -2) setRaw(chunk, lx, 64, lz, BLOCK_IDS.oak_fence);
    if (wx === -1) setRaw(chunk, lx, 64, lz, BLOCK_IDS.cobblestone_wall);
    if (wx === 0) setRaw(chunk, lx, 64, lz, BLOCK_IDS.crafting_table);
    if (wx === 1) {
      setRaw(chunk, lx, 64, lz, encodeBlockState('chest', { facing: 'north' }));
      chunk.blockEntities.set(blockEntityKey(lx, 64, lz), {
        kind: 'chest',
        x: wx,
        y: 64,
        z: wz,
        slots: [
          { itemId: 'oak_planks', count: 16 },
          { itemId: 'torch', count: 8 },
          { itemId: 'wooden_pickaxe', count: 1, durability: 59 },
        ],
      });
    }
    if (wx === 2) {
      setRaw(chunk, lx, 64, lz, BLOCK_IDS.oak_planks);
      setRaw(chunk, lx, 65, lz, BLOCK_IDS.oak_planks);
      setRaw(chunk, lx, 66, lz, BLOCK_IDS.torch);
    }
    if (wx === 3) {
      setRaw(chunk, lx, 64, lz, BLOCK_IDS.stone);
      setRaw(chunk, lx, 65, lz, BLOCK_IDS.stone);
      setRaw(chunk, lx, 66, lz, BLOCK_IDS.stone);
    }
    if (wx === 4) {
      setRaw(chunk, lx, 64, lz, encodeBlockState('ladder', { facing: 'east' }));
      setRaw(chunk, lx, 65, lz, encodeBlockState('ladder', { facing: 'east' }));
      setRaw(chunk, lx, 66, lz, encodeBlockState('ladder', { facing: 'east' }));
    }
    if (wx === 5) setRaw(chunk, lx, 64, lz, BLOCK_IDS.poppy);
    if (wx === 6) setRaw(chunk, lx, 64, lz, BLOCK_IDS.tall_grass);
  }

  // Oak showcase tree at (-15, 64, 15)
  if (wx >= -17 && wx <= -13 && wz >= 13 && wz <= 17) {
    const dx = Math.abs(wx + 15);
    const dz = Math.abs(wz - 15);
    if (dx === 0 && dz === 0) {
      for (let y = 64; y <= 67; y += 1) {
        setRaw(chunk, lx, y, lz, BLOCK_IDS.oak_log);
      }
      setRaw(chunk, lx, 68, lz, BLOCK_IDS.oak_leaves);
    } else if (dx <= 2 && dz <= 2) {
      for (let y = 66; y <= 67; y += 1) {
        if (!(dx === 2 && dz === 2)) {
          setRaw(chunk, lx, y, lz, BLOCK_IDS.oak_leaves);
        }
      }
      if (dx <= 1 && dz <= 1) {
        setRaw(chunk, lx, 68, lz, BLOCK_IDS.oak_leaves);
      }
    }
  }
}

const NOISE_CACHE = new Map<number, (x: number, y: number) => number>();

function getNoise2DForSeed(seed: number): (x: number, y: number) => number {
  let fn = NOISE_CACHE.get(seed);
  if (!fn) {
    fn = createNoise2D(createMulberry32(seed));
    if (NOISE_CACHE.size >= 16) {
      const firstKey = NOISE_CACHE.keys().next().value;
      if (firstKey !== undefined) {
        NOISE_CACHE.delete(firstKey);
      }
    }
    NOISE_CACHE.set(seed, fn);
  }
  return fn;
}

/**
 * Deterministically generates a starter M1 sandbox chunk (`16×16×384`) from seed.
 */
export function generateSandboxChunk(
  seedInput: number | string,
  cx: number,
  cz: number,
  dimension: DimensionId = 'overworld',
): ChunkColumnData {
  const seed = hashSeed(seedInput);
  const chunk = createChunkColumn(cx, cz, dimension);
  const noise2D = getNoise2DForSeed(seed);

  const worldOffsetX = cx * 16;
  const worldOffsetZ = cz * 16;

  const lightEmitters: { lx: number; y: number; lz: number; level: number }[] = [];

  for (let lz = 0; lz < 16; lz += 1) {
    const wz = worldOffsetZ + lz;
    for (let lx = 0; lx < 16; lx += 1) {
      const wx = worldOffsetX + lx;
      const biomeId = sampleSandboxBiome(seed, wx, wz);
      const biome = getBiomeDef(biomeId);
      const colIdx = columnCoordsToIndex(lx, lz);
      chunk.biomes[colIdx] = biome.numericId;

      const inSpawnPad = Math.abs(wx) <= SPAWN_SAFE_RADIUS && Math.abs(wz) <= SPAWN_SAFE_RADIUS;
      const inShowcase = Math.abs(wx) <= 22 && Math.abs(wz) <= 22;

      let surfaceY = SURFACE_Y;
      if (!inShowcase) {
        const macro = noise2D(wx * 0.015, wz * 0.015);
        const detail = noise2D(wx * 0.06 + 101.3, wz * 0.06 - 47.7);
        const dist = Math.hypot(wx, wz);
        const blend = Math.max(0, Math.min(1, (dist - 22) / 14));
        let targetH = SURFACE_Y + macro * 6 + detail * 2;
        if (biomeId === 'mountains') {
          targetH += 14 + Math.max(0, macro) * 14;
        } else if (biomeId === 'ocean') {
          targetH = SEA_LEVEL_Y - 6 + detail * 3;
        } else if (biomeId === 'swamp') {
          targetH = SEA_LEVEL_Y + macro * 2;
        }
        surfaceY = Math.round(SURFACE_Y + (targetH - SURFACE_Y) * blend);
        surfaceY = Math.max(MIN_Y + 8, Math.min(MAX_Y - 16, surfaceY));
      }

      // Bedrock (-64..-60)
      const bedrockTop =
        BEDROCK_MIN_Y + (hashCoords3D(seed, wx, 0, wz) % (BEDROCK_MAX_Y - BEDROCK_MIN_Y + 1));

      const colXZ = (lz << 4) | lx;
      const stoneTop = surfaceY - 4;

      // Fast direct column fill for bedrock + stone + ores + subsurface + surface
      for (let y = MIN_Y; y <= surfaceY; y += 1) {
        const sy = (y + 64) >> 4;
        let sub = chunk.subChunks[sy];
        if (!sub) {
          sub = createSubChunk(sy, 15);
          chunk.subChunks[sy] = sub;
        }
        const ly = (y + 64) & 15;
        const idx = (ly << 8) | colXZ;

        let block: BlockStateId;
        if (y <= bedrockTop) {
          block = BLOCK_IDS.bedrock;
        } else if (y <= stoneTop) {
          block = BLOCK_IDS.stone;
          if (((wx ^ y ^ wz) & 1) === 0) {
            const oreHash = hashCoords3D(seed ^ 0x51a7, wx >> 1, y >> 1, wz >> 1) & 255;
            if (y <= 16 && oreHash === 1) {
              block = BLOCK_IDS.diamond_ore;
            } else if (y <= 32 && oreHash >= 2 && oreHash <= 4) {
              block = BLOCK_IDS.gold_ore;
            } else if (y <= 64 && oreHash >= 5 && oreHash <= 12) {
              block = BLOCK_IDS.iron_ore;
            } else if (oreHash >= 13 && oreHash <= 24) {
              block = BLOCK_IDS.coal_ore;
            }
          }
        } else if (y < surfaceY) {
          block = biome.subSurfaceBlock;
        } else {
          block = biome.surfaceBlock;
        }

        sub.blocks[idx] = block;
        sub.nonAirCount += 1;
      }

      // Fill ocean/lowland water up to SEA_LEVEL_Y (62)
      if (!inShowcase && surfaceY < SEA_LEVEL_Y) {
        for (let y = surfaceY + 1; y <= SEA_LEVEL_Y; y += 1) {
          setRaw(chunk, lx, y, lz, BLOCK_IDS.water);
        }
      }

      // Showcase features near spawn (outside the flat spawn pad)
      if (!inSpawnPad && inShowcase) {
        placeShowcaseStructure(chunk, lx, lz, wx, wz);
      }

      // Simple sparse surface flora outside showcase
      if (!inShowcase && surfaceY >= SEA_LEVEL_Y + 1) {
        const floraHash = hashCoords3D(seed ^ 0x99a1, wx, surfaceY, wz) % 100;
        if ((biomeId === 'plains' || biomeId === 'forest') && floraHash < 4) {
          setRaw(chunk, lx, surfaceY + 1, lz, floraHash === 0 ? BLOCK_IDS.poppy : BLOCK_IDS.tall_grass);
        }
      }

      // Single downward pass computes both heightmap and vertical skylight
      let highestAllocatedSy = -1;
      for (let sy = chunk.subChunks.length - 1; sy >= 0; sy -= 1) {
        if (chunk.subChunks[sy] !== null) {
          highestAllocatedSy = sy;
          break;
        }
      }
      let sky = 15;
      let recordedHeight = MIN_Y - 1;
      for (let sy = highestAllocatedSy; sy >= 0; sy -= 1) {
        const sub = chunk.subChunks[sy];
        if (!sub) {
          continue;
        }
        const baseY = MIN_Y + sy * 16;
        for (let ly = 15; ly >= 0; ly -= 1) {
          const idx = (ly << 8) | colXZ;
          const stateId = sub.blocks[idx] ?? 0;
          if (stateId !== 0) {
            if (sky > 0) {
              const opacity = getBlockOpacity(stateId);
              if (opacity > 0) {
                if (recordedHeight === MIN_Y - 1) {
                  recordedHeight = baseY + ly;
                }
                sky = sky > opacity ? sky - opacity : 0;
              }
            }
            if (inShowcase && stateId === BLOCK_IDS.torch) {
              lightEmitters.push({ lx, y: baseY + ly, lz, level: 14 });
            }
          }
          if (sky !== 15) {
            sub.light[idx] = sky << 4;
          }
        }
      }
      chunk.heightmap[colIdx] = recordedHeight;
    }
  }

  // Propagate blocklight from in-chunk emitters (e.g., torches)
  if (lightEmitters.length > 0) {
    const queue = [...lightEmitters];
    for (const emitter of lightEmitters) {
      const sub = getOrCreateSubChunk(chunk, worldYToSubChunkIndex(emitter.y));
      const idx = localCoordsToIndex(emitter.lx, worldYToLocalY(emitter.y), emitter.lz);
      sub.light[idx] = packLight(unpackSkyLight(sub.light[idx] ?? 0), emitter.level);
    }

    let head = 0;
    const dirs: readonly [number, number, number][] = [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1],
    ];
    while (head < queue.length) {
      const cur = queue[head++]!;
      if (cur.level <= 1) continue;
      for (const [ox, oy, oz] of dirs) {
        const nlx = cur.lx + ox;
        const ny = cur.y + oy;
        const nlz = cur.lz + oz;
        if (nlx < 0 || nlx >= 16 || nlz < 0 || nlz >= 16 || ny < MIN_Y || ny > MAX_Y) {
          continue;
        }
        const nBlock = getChunkBlock(chunk, nlx, ny, nlz);
        const stepCost = Math.max(1, nBlock === 0 ? 0 : getBlockOpacity(nBlock));
        const nextLevel = cur.level - stepCost;
        if (nextLevel <= 0) continue;

        const nSub = getOrCreateSubChunk(chunk, worldYToSubChunkIndex(ny));
        const nIdx = localCoordsToIndex(nlx, worldYToLocalY(ny), nlz);
        const packed = nSub.light[nIdx] ?? 0;
        if (nextLevel > unpackBlockLight(packed)) {
          nSub.light[nIdx] = packLight(unpackSkyLight(packed), nextLevel);
          queue.push({ lx: nlx, y: ny, lz: nlz, level: nextLevel });
        }
      }
    }
  }

  return chunk;
}
