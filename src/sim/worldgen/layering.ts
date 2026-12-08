import {
  BEDROCK_MAX_Y,
  BEDROCK_MIN_Y,
  CHUNK_COLUMN_AREA,
  CHUNK_DEPTH,
  CHUNK_WIDTH,
  MAX_Y,
  MIN_Y,
  SEA_LEVEL_Y,
  columnCoordsToIndex,
} from '../math/coords';
import { hashCoords3D } from '../math/prng';
import { getBiomeDef, type BiomeId } from '../registry/biomes';
import { BLOCK_IDS, type BlockStateId } from '../registry/blocks';
import { createSubChunk, type ChunkColumnData } from '../world/chunk';
import {
  sampleCaveAndOverhang,
  type ColumnNoiseSample,
  type NoisePipeline,
} from './noisePipeline';

export const DEEPSLATE_BLEND_TOP_Y = 8;

export interface ChunkLayerResult {
  readonly columns: ColumnNoiseSample[];
  /** Highest solid terrain Y before decoration (`MIN_Y - 1` if none). */
  readonly terrainTopY: Int16Array;
}

function setBlockFast(
  chunk: ChunkColumnData,
  lx: number,
  y: number,
  lz: number,
  blockId: BlockStateId,
): void {
  if (y < MIN_Y || y > MAX_Y || blockId === 0) {
    return;
  }
  const sy = (y + 64) >> 4;
  let sub = chunk.subChunks[sy];
  if (!sub) {
    sub = createSubChunk(sy, 15);
    chunk.subChunks[sy] = sub;
  }
  const ly = (y + 64) & 15;
  const idx = (ly << 8) | (lz << 4) | lx;
  const prev = sub.blocks[idx] ?? 0;
  if (prev === blockId) {
    return;
  }
  if (prev === 0) {
    sub.nonAirCount += 1;
  }
  sub.blocks[idx] = blockId;
}

/**
 * Resolves base stone/deepslate block at `(wx, y, wz)` with `0..8` deepslate transition.
 */
export function resolveBaseRock(seed: number, wx: number, y: number, wz: number): BlockStateId {
  if (y <= 0) {
    return BLOCK_IDS.deepslate;
  }
  if (y <= DEEPSLATE_BLEND_TOP_Y) {
    const threshold = DEEPSLATE_BLEND_TOP_Y + 1 - y; // 8 at y=1, 1 at y=8
    const roll = hashCoords3D(seed ^ 0xdeeb51a7, wx, y, wz) % 9;
    if (roll < threshold) {
      return BLOCK_IDS.deepslate;
    }
  }
  return BLOCK_IDS.stone;
}

function resolveSurfaceBlock(
  seed: number,
  wx: number,
  y: number,
  wz: number,
  depthFromTop: number,
  col: ColumnNoiseSample,
): BlockStateId {
  const biome: BiomeId = col.biome;
  const isTop = depthFromTop === 0;

  switch (biome) {
    case 'desert': {
      if (depthFromTop <= 3) {
        return BLOCK_IDS.sand;
      }
      if (depthFromTop <= 6) {
        return BLOCK_IDS.sandstone;
      }
      return resolveBaseRock(seed, wx, y, wz);
    }
    case 'ocean': {
      if (depthFromTop <= 2) {
        return col.surfaceY < SEA_LEVEL_Y - 14 && (hashCoords3D(seed ^ 0x0cea, wx, y, wz) & 3) === 0
          ? BLOCK_IDS.gravel
          : BLOCK_IDS.sand;
      }
      if (depthFromTop <= 4) {
        return BLOCK_IDS.gravel;
      }
      return resolveBaseRock(seed, wx, y, wz);
    }
    case 'mushroom_island': {
      if (isTop && y >= SEA_LEVEL_Y) {
        return BLOCK_IDS.mycelium;
      }
      if (depthFromTop <= 3) {
        return BLOCK_IDS.dirt;
      }
      return resolveBaseRock(seed, wx, y, wz);
    }
    case 'deep_dark': {
      if (isTop) {
        return BLOCK_IDS.sculk;
      }
      if (depthFromTop <= 3) {
        return BLOCK_IDS.deepslate;
      }
      return resolveBaseRock(seed, wx, y, wz);
    }
    case 'mountains': {
      const highPeak = y >= 102 || (y >= 88 && col.temperature < -0.1);
      if (highPeak) {
        const iceHash = hashCoords3D(seed ^ 0x1ce0, wx, y, wz) & 7;
        if (y >= 114 && iceHash === 0) {
          return BLOCK_IDS.ice;
        }
        if (depthFromTop <= 2) {
          return depthFromTop === 2 && iceHash <= 2 ? BLOCK_IDS.ice : BLOCK_IDS.snow_block;
        }
        return resolveBaseRock(seed, wx, y, wz);
      }
      if (y >= 86 && (hashCoords3D(seed ^ 0x570e, wx, 0, wz) & 3) === 0) {
        return resolveBaseRock(seed, wx, y, wz);
      }
      if (isTop && y >= SEA_LEVEL_Y) {
        return BLOCK_IDS.grass_block;
      }
      if (depthFromTop <= 2) {
        return BLOCK_IDS.dirt;
      }
      return resolveBaseRock(seed, wx, y, wz);
    }
    case 'plains':
    case 'forest':
    case 'taiga':
    case 'jungle':
    case 'swamp':
    default: {
      if (y < SEA_LEVEL_Y) {
        if (depthFromTop <= 2) {
          return biome === 'swamp' ? BLOCK_IDS.dirt : BLOCK_IDS.sand;
        }
        return resolveBaseRock(seed, wx, y, wz);
      }
      if (isTop) {
        return BLOCK_IDS.grass_block;
      }
      if (depthFromTop <= 3) {
        return BLOCK_IDS.dirt;
      }
      return resolveBaseRock(seed, wx, y, wz);
    }
  }
}

/**
 * Fills bedrock, deepslate/stone, 3D caves/aquifers, biome surface/subsurface layers,
 * and ocean/lowland water up to `SEA_LEVEL_Y = 62`.
 */
export function applyChunkLayers(
  chunk: ChunkColumnData,
  pipeline: NoisePipeline,
  columns: ColumnNoiseSample[],
): ChunkLayerResult {
  const seed = pipeline.seed;
  const worldOffsetX = chunk.cx * CHUNK_WIDTH;
  const worldOffsetZ = chunk.cz * CHUNK_DEPTH;
  const terrainTopY = new Int16Array(CHUNK_COLUMN_AREA);
  terrainTopY.fill(MIN_Y - 1);

  for (let lz = 0; lz < CHUNK_DEPTH; lz += 1) {
    const wz = worldOffsetZ + lz;
    for (let lx = 0; lx < CHUNK_WIDTH; lx += 1) {
      const wx = worldOffsetX + lx;
      const colIdx = columnCoordsToIndex(lx, lz);
      const col = columns[colIdx]!;

      chunk.biomes[colIdx] = getBiomeDef(col.biome).numericId;

      const bedrockTop =
        BEDROCK_MIN_Y + (hashCoords3D(seed ^ 0xbed7, wx, 0, wz) % (BEDROCK_MAX_Y - BEDROCK_MIN_Y + 1));

      const maxCheckY = Math.min(MAX_Y - 16, col.surfaceY + 10);
      let depthFromTop = 0;
      let columnTopY = MIN_Y - 1;

      // Scan downward from maxCheckY so depthFromTop accurately tracks exposed surfaces & overhangs
      for (let y = maxCheckY; y >= MIN_Y; y -= 1) {
        if (y <= bedrockTop) {
          setBlockFast(chunk, lx, y, lz, BLOCK_IDS.bedrock);
          if (columnTopY === MIN_Y - 1) {
            columnTopY = y;
          }
          continue;
        }

        const sample = sampleCaveAndOverhang(pipeline, wx, y, wz, col, bedrockTop);
        if (sample === 'solid') {
          if (columnTopY === MIN_Y - 1) {
            columnTopY = y;
          }
          const blockId =
            depthFromTop <= 6
              ? resolveSurfaceBlock(seed, wx, y, wz, depthFromTop, col)
              : resolveBaseRock(seed, wx, y, wz);
          setBlockFast(chunk, lx, y, lz, blockId);
          depthFromTop += 1;
        } else {
          // Reset depthFromTop when hitting an air/fluid gap (overhang or cave roof)
          depthFromTop = 0;
          if (sample === 'lava') {
            setBlockFast(chunk, lx, y, lz, BLOCK_IDS.lava);
          } else if (sample === 'water') {
            setBlockFast(chunk, lx, y, lz, BLOCK_IDS.water);
          } else if (y > columnTopY && y <= SEA_LEVEL_Y && y > col.surfaceY) {
            // Surface ocean / swamp / lowland water fill up to SEA_LEVEL_Y
            setBlockFast(chunk, lx, y, lz, BLOCK_IDS.water);
          }
        }
      }

      // Ensure ocean water fills above columnTopY up to SEA_LEVEL_Y if surface dipped below sea level
      if (columnTopY < SEA_LEVEL_Y) {
        for (let y = Math.max(MIN_Y, columnTopY + 1); y <= SEA_LEVEL_Y; y += 1) {
          setBlockFast(chunk, lx, y, lz, BLOCK_IDS.water);
        }
      }

      terrainTopY[colIdx] = columnTopY;
    }
  }

  return { columns, terrainTopY };
}
