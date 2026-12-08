import {
  CHUNK_DEPTH,
  CHUNK_WIDTH,
  MAX_Y,
  MIN_Y,
  SEA_LEVEL_Y,
  columnCoordsToIndex,
} from '../math/coords';
import { SeededRng, hashCoords3D } from '../math/prng';
import type { BiomeId } from '../registry/biomes';
import {
  BLOCK_IDS,
  encodeBlockState,
  isLeavesBlock,
  type BlockStateId,
} from '../registry/blocks';
import { getChunkBlock, setChunkBlockRaw, type ChunkColumnData } from '../world/chunk';
import { SPAWN_FLATTEN_RADIUS, type ColumnNoiseSample } from './noisePipeline';

const OAK_LEAVES_NON_PERSISTENT = encodeBlockState(BLOCK_IDS.oak_leaves, { persistent: false });
const SPRUCE_LEAVES_NON_PERSISTENT = encodeBlockState(BLOCK_IDS.spruce_leaves, {
  persistent: false,
});
const JUNGLE_LEAVES_NON_PERSISTENT = encodeBlockState(BLOCK_IDS.jungle_leaves, {
  persistent: false,
});

function setIfAir(
  chunk: ChunkColumnData,
  lx: number,
  y: number,
  lz: number,
  stateId: BlockStateId,
): void {
  if (lx < 0 || lx >= CHUNK_WIDTH || lz < 0 || lz >= CHUNK_DEPTH || y < MIN_Y || y > MAX_Y) {
    return;
  }
  if (getChunkBlock(chunk, lx, y, lz) === BLOCK_IDS.air) {
    setChunkBlockRaw(chunk, lx, y, lz, stateId);
  }
}

function placeOakTree(
  chunk: ChunkColumnData,
  lx: number,
  baseY: number,
  lz: number,
  rng: SeededRng,
  withVines = false,
): void {
  const height = rng.nextInt(4, 7);
  if (baseY + height + 2 > MAX_Y) return;

  for (let dy = 0; dy < height; dy += 1) {
    setChunkBlockRaw(chunk, lx, baseY + dy, lz, BLOCK_IDS.oak_log);
  }

  const topY = baseY + height;
  for (let dy = -2; dy <= 1; dy += 1) {
    const radius = dy >= 0 ? 1 : 2;
    for (let dx = -radius; dx <= radius; dx += 1) {
      for (let dz = -radius; dz <= radius; dz += 1) {
        if (dx === 0 && dz === 0 && dy < 0) continue;
        if (Math.abs(dx) === radius && Math.abs(dz) === radius && (dy === 1 || rng.nextBool(0.45))) {
          continue;
        }
        setIfAir(chunk, lx + dx, topY + dy, lz + dz, OAK_LEAVES_NON_PERSISTENT);
      }
    }
  }
  setIfAir(chunk, lx, topY + 1, lz, OAK_LEAVES_NON_PERSISTENT);

  if (withVines) {
    const vineDirs: readonly [number, number][] = [
      [2, 0],
      [-2, 0],
      [0, 2],
      [0, -2],
    ];
    for (const [vx, vz] of vineDirs) {
      if (rng.nextBool(0.45)) {
        const vineLen = rng.nextInt(1, 3);
        for (let vy = 0; vy < vineLen; vy += 1) {
          setIfAir(chunk, lx + vx, topY - 2 - vy, lz + vz, BLOCK_IDS.vines);
        }
      }
    }
  }
}

function placeSpruceTree(
  chunk: ChunkColumnData,
  lx: number,
  baseY: number,
  lz: number,
  rng: SeededRng,
): void {
  const height = rng.nextInt(6, 10);
  if (baseY + height + 2 > MAX_Y) return;

  for (let dy = 0; dy < height; dy += 1) {
    setChunkBlockRaw(chunk, lx, baseY + dy, lz, BLOCK_IDS.spruce_log);
  }

  const topY = baseY + height;
  setIfAir(chunk, lx, topY + 1, lz, SPRUCE_LEAVES_NON_PERSISTENT);
  setIfAir(chunk, lx, topY, lz, SPRUCE_LEAVES_NON_PERSISTENT);

  for (let dy = -1; dy >= -(height - 2); dy -= 1) {
    const layerFromTop = -dy;
    const radius = layerFromTop % 2 === 1 ? 1 : 2;
    for (let dx = -radius; dx <= radius; dx += 1) {
      for (let dz = -radius; dz <= radius; dz += 1) {
        if (dx === 0 && dz === 0) continue;
        if (Math.abs(dx) === radius && Math.abs(dz) === radius) continue;
        setIfAir(chunk, lx + dx, topY + dy, lz + dz, SPRUCE_LEAVES_NON_PERSISTENT);
      }
    }
  }
}

function placeJungleTree(
  chunk: ChunkColumnData,
  lx: number,
  baseY: number,
  lz: number,
  rng: SeededRng,
): void {
  const height = rng.nextInt(7, 13);
  if (baseY + height + 2 > MAX_Y) return;

  for (let dy = 0; dy < height; dy += 1) {
    setChunkBlockRaw(chunk, lx, baseY + dy, lz, BLOCK_IDS.jungle_log);
  }

  const topY = baseY + height;
  for (let dy = -2; dy <= 1; dy += 1) {
    const radius = dy === 1 ? 1 : 2;
    for (let dx = -radius; dx <= radius; dx += 1) {
      for (let dz = -radius; dz <= radius; dz += 1) {
        if (dx === 0 && dz === 0 && dy < 0) continue;
        if (Math.abs(dx) === radius && Math.abs(dz) === radius && (dy >= 0 || rng.nextBool(0.35))) {
          continue;
        }
        setIfAir(chunk, lx + dx, topY + dy, lz + dz, JUNGLE_LEAVES_NON_PERSISTENT);
      }
    }
  }
  setIfAir(chunk, lx, topY + 1, lz, JUNGLE_LEAVES_NON_PERSISTENT);

  // Hanging jungle vines on trunk & canopy edges
  const offsets: readonly [number, number][] = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [2, 0],
    [-2, 0],
    [0, 2],
    [0, -2],
  ];
  for (const [ox, oz] of offsets) {
    if (rng.nextBool(0.5)) {
      const startY = Math.abs(ox) === 2 || Math.abs(oz) === 2 ? topY - 2 : topY - 3;
      const len = rng.nextInt(2, 5);
      for (let vy = 0; vy < len; vy += 1) {
        const y = startY - vy;
        if (y <= baseY) break;
        setIfAir(chunk, lx + ox, y, lz + oz, BLOCK_IDS.vines);
      }
    }
  }
}

function getTreeAttemptsForBiome(biome: BiomeId): number {
  switch (biome) {
    case 'forest':
      return 5;
    case 'jungle':
      return 4;
    case 'taiga':
      return 3;
    case 'swamp':
      return 2;
    case 'plains':
      return 1;
    default:
      return 0;
  }
}

/**
 * Applies deterministic per-chunk trees, flora, mushrooms, water/lava springs, and snow layers.
 */
export function decorateChunk(
  chunk: ChunkColumnData,
  seed: number,
  columns: readonly ColumnNoiseSample[],
  terrainTopY: Int16Array,
): void {
  const rng = new SeededRng(hashCoords3D(seed ^ 0xdec07a7e, chunk.cx, 0, chunk.cz));
  const worldOffsetX = chunk.cx * CHUNK_WIDTH;
  const worldOffsetZ = chunk.cz * CHUNK_DEPTH;

  // 1. Trees (keep trunks inside [2..13] so canopies stay cleanly within chunk bounds)
  const centerCol = columns[columnCoordsToIndex(8, 8)]!;
  const maxTreeAttempts = getTreeAttemptsForBiome(centerCol.biome);
  for (let i = 0; i < maxTreeAttempts; i += 1) {
    const lx = rng.nextInt(2, CHUNK_WIDTH - 2);
    const lz = rng.nextInt(2, CHUNK_DEPTH - 2);
    const wx = worldOffsetX + lx;
    const wz = worldOffsetZ + lz;
    if (Math.hypot(wx, wz) <= SPAWN_FLATTEN_RADIUS + 2) {
      continue;
    }

    const colIdx = columnCoordsToIndex(lx, lz);
    const col = columns[colIdx]!;
    const topY = terrainTopY[colIdx]!;
    if (topY < SEA_LEVEL_Y + 1 || topY >= MAX_Y - 16) {
      continue;
    }

    const groundBlock = getChunkBlock(chunk, lx, topY, lz);
    if (groundBlock !== BLOCK_IDS.grass_block && groundBlock !== BLOCK_IDS.dirt) {
      continue;
    }
    if (getChunkBlock(chunk, lx, topY + 1, lz) !== BLOCK_IDS.air) {
      continue;
    }

    if (col.biome === 'plains' && !rng.nextBool(0.35)) {
      continue;
    }

    if (col.biome === 'taiga') {
      placeSpruceTree(chunk, lx, topY + 1, lz, rng);
    } else if (col.biome === 'jungle') {
      placeJungleTree(chunk, lx, topY + 1, lz, rng);
    } else if (col.biome === 'plains' || col.biome === 'forest' || col.biome === 'swamp') {
      placeOakTree(chunk, lx, topY + 1, lz, rng, col.biome === 'swamp');
    }
  }

  // 2. Water & lava springs in stone/deepslate
  for (let s = 0; s < 2; s += 1) {
    const lx = rng.nextInt(1, CHUNK_WIDTH - 1);
    const lz = rng.nextInt(1, CHUNK_DEPTH - 1);
    const wx = worldOffsetX + lx;
    const wz = worldOffsetZ + lz;
    if (Math.hypot(wx, wz) <= SPAWN_FLATTEN_RADIUS + 2) {
      continue;
    }
    const isLava = rng.nextBool(0.35);
    const y = isLava ? rng.nextInt(-52, 8) : rng.nextInt(8, 60);
    const cur = getChunkBlock(chunk, lx, y, lz);
    if (cur === BLOCK_IDS.stone || cur === BLOCK_IDS.deepslate) {
      // Only place spring if adjacent to an air cave/cliff face so it's visible/meaningful
      const hasAirNeighbor =
        getChunkBlock(chunk, lx + 1, y, lz) === BLOCK_IDS.air ||
        getChunkBlock(chunk, lx - 1, y, lz) === BLOCK_IDS.air ||
        getChunkBlock(chunk, lx, y, lz + 1) === BLOCK_IDS.air ||
        getChunkBlock(chunk, lx, y, lz - 1) === BLOCK_IDS.air;
      if (hasAirNeighbor) {
        setChunkBlockRaw(chunk, lx, y, lz, isLava ? BLOCK_IDS.lava : BLOCK_IDS.water);
      }
    }
  }

  // 3. Flora, mushrooms, and snow layers per column
  for (let lz = 0; lz < CHUNK_DEPTH; lz += 1) {
    const wz = worldOffsetZ + lz;
    for (let lx = 0; lx < CHUNK_WIDTH; lx += 1) {
      const wx = worldOffsetX + lx;
      if (Math.hypot(wx, wz) <= SPAWN_FLATTEN_RADIUS) {
        continue;
      }

      const colIdx = columnCoordsToIndex(lx, lz);
      const col = columns[colIdx]!;
      const topY = terrainTopY[colIdx]!;
      if (topY < SEA_LEVEL_Y + 1 || topY >= MAX_Y - 1) {
        continue;
      }

      const surfaceBlock = getChunkBlock(chunk, lx, topY, lz);
      const aboveBlock = getChunkBlock(chunk, lx, topY + 1, lz);

      // Snow layer in taiga and cold/high mountains
      const isSnowyColumn =
        col.biome === 'taiga' ||
        (col.biome === 'mountains' && (topY >= 90 || col.temperature < -0.1));

      if (isSnowyColumn) {
        // Place snow on highest non-air solid/leaf block in column (e.g. canopy or ground)
        let snowY = topY;
        for (let scanY = Math.min(MAX_Y - 1, topY + 16); scanY >= topY; scanY -= 1) {
          const b = getChunkBlock(chunk, lx, scanY, lz);
          if (b !== BLOCK_IDS.air) {
            snowY = scanY;
            break;
          }
        }
        const support = getChunkBlock(chunk, lx, snowY, lz);
        if (
          snowY < MAX_Y &&
          getChunkBlock(chunk, lx, snowY + 1, lz) === BLOCK_IDS.air &&
          (support === BLOCK_IDS.grass_block ||
            support === BLOCK_IDS.snow_block ||
            support === BLOCK_IDS.stone ||
            support === BLOCK_IDS.dirt ||
            isLeavesBlock(support))
        ) {
          setChunkBlockRaw(chunk, lx, snowY + 1, lz, BLOCK_IDS.snow);
          continue;
        }
      }

      if (aboveBlock !== BLOCK_IDS.air) {
        continue;
      }

      const roll = hashCoords3D(seed ^ 0xf105a, wx, topY, wz) % 100;

      if (surfaceBlock === BLOCK_IDS.mycelium) {
        if (roll < 6) {
          setChunkBlockRaw(
            chunk,
            lx,
            topY + 1,
            lz,
            roll < 3 ? BLOCK_IDS.brown_mushroom : BLOCK_IDS.red_mushroom,
          );
        }
      } else if (surfaceBlock === BLOCK_IDS.sculk) {
        if (roll < 3) {
          setChunkBlockRaw(chunk, lx, topY + 1, lz, BLOCK_IDS.brown_mushroom);
        }
      } else if (surfaceBlock === BLOCK_IDS.grass_block) {
        if (col.biome === 'swamp') {
          if (roll < 4) {
            setChunkBlockRaw(
              chunk,
              lx,
              topY + 1,
              lz,
              roll < 2 ? BLOCK_IDS.brown_mushroom : BLOCK_IDS.red_mushroom,
            );
          } else if (roll < 14) {
            setChunkBlockRaw(chunk, lx, topY + 1, lz, BLOCK_IDS.tall_grass);
          }
        } else if (
          col.biome === 'plains' ||
          col.biome === 'forest' ||
          col.biome === 'jungle'
        ) {
          if (roll === 0 || roll === 1) {
            setChunkBlockRaw(chunk, lx, topY + 1, lz, BLOCK_IDS.poppy);
          } else if (roll < 12) {
            setChunkBlockRaw(chunk, lx, topY + 1, lz, BLOCK_IDS.tall_grass);
          }
        }
      }
    }
  }
}
