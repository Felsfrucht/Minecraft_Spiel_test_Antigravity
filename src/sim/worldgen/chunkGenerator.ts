import {
  CHUNK_COLUMN_AREA,
  CHUNK_DEPTH,
  CHUNK_WIDTH,
  MAX_Y,
  MIN_Y,
  columnCoordsToIndex,
  localCoordsToIndex,
  worldYToLocalY,
  worldYToSubChunkIndex,
  type DimensionId,
} from '../math/coords';
import { hashCoords3D, hashSeed } from '../math/prng';
import { BLOCK_IDS, getBlockEmission, getBlockOpacity } from '../registry/blocks';
import {
  createChunkColumn,
  createSubChunk,
  getChunkBlock,
  getOrCreateSubChunk,
  packLight,
  unpackBlockLight,
  unpackSkyLight,
  type ChunkColumnData,
} from '../world/chunk';
import { decorateChunk } from './decoration';
import { applyChunkLayers } from './layering';
import {
  getNoisePipeline,
  sampleColumnNoise,
  type ColumnNoiseSample,
} from './noisePipeline';
import { generateChunkOres } from './ores';

interface LightEmitter {
  readonly lx: number;
  readonly y: number;
  readonly lz: number;
  readonly level: number;
}

const CARDINAL_DIRS: readonly [number, number, number][] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

function computeHeightmapAndLighting(chunk: ChunkColumnData): void {
  let highestAllocatedSy = -1;
  for (let sy = chunk.subChunks.length - 1; sy >= 0; sy -= 1) {
    if (chunk.subChunks[sy] !== null) {
      highestAllocatedSy = sy;
      break;
    }
  }

  const lightEmitters: LightEmitter[] = [];

  for (let lz = 0; lz < CHUNK_DEPTH; lz += 1) {
    for (let lx = 0; lx < CHUNK_WIDTH; lx += 1) {
      const colIdx = columnCoordsToIndex(lx, lz);
      let sky = 15;
      let recordedHeight = MIN_Y - 1;

      for (let sy = highestAllocatedSy; sy >= 0; sy -= 1) {
        const sub = chunk.subChunks[sy];
        if (!sub) {
          continue;
        }
        const baseY = MIN_Y + sy * 16;
        for (let ly = 15; ly >= 0; ly -= 1) {
          const idx = localCoordsToIndex(lx, ly, lz);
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
            const emission = getBlockEmission(stateId);
            if (emission > 0) {
              lightEmitters.push({ lx, y: baseY + ly, lz, level: emission });
            }
          }
          sub.light[idx] = sky << 4;
        }
      }

      chunk.heightmap[colIdx] = recordedHeight;
    }
  }

  if (lightEmitters.length === 0) {
    return;
  }

  const queue: { lx: number; y: number; lz: number; level: number }[] = [];
  for (const emitter of lightEmitters) {
    const sub = getOrCreateSubChunk(chunk, worldYToSubChunkIndex(emitter.y));
    const idx = localCoordsToIndex(emitter.lx, worldYToLocalY(emitter.y), emitter.lz);
    const packed = sub.light[idx] ?? 0;
    if (emitter.level > unpackBlockLight(packed)) {
      sub.light[idx] = packLight(unpackSkyLight(packed), emitter.level);
      queue.push({ lx: emitter.lx, y: emitter.y, lz: emitter.lz, level: emitter.level });
    }
  }

  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++]!;
    if (cur.level <= 1) {
      continue;
    }
    for (const [ox, oy, oz] of CARDINAL_DIRS) {
      const nlx = cur.lx + ox;
      const ny = cur.y + oy;
      const nlz = cur.lz + oz;
      if (
        nlx < 0 ||
        nlx >= CHUNK_WIDTH ||
        nlz < 0 ||
        nlz >= CHUNK_DEPTH ||
        ny < MIN_Y ||
        ny > MAX_Y
      ) {
        continue;
      }

      const nBlock = getChunkBlock(chunk, nlx, ny, nlz);
      const stepCost = Math.max(1, nBlock === 0 ? 0 : getBlockOpacity(nBlock));
      const nextLevel = cur.level - stepCost;
      if (nextLevel <= 0) {
        continue;
      }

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

function generateFallbackDimensionChunk(
  seedInput: number | string,
  cx: number,
  cz: number,
  dimension: DimensionId,
): ChunkColumnData {
  const seed = hashSeed(seedInput);
  const chunk = createChunkColumn(cx, cz, dimension);
  const topY = dimension === 'nether' ? 32 : 63;

  for (let lz = 0; lz < CHUNK_DEPTH; lz += 1) {
    const wz = cz * CHUNK_DEPTH + lz;
    for (let lx = 0; lx < CHUNK_WIDTH; lx += 1) {
      const wx = cx * CHUNK_WIDTH + lx;
      const bedrockTop = MIN_Y + (hashCoords3D(seed ^ 0xfa11, wx, 0, wz) % 3);
      for (let y = MIN_Y; y <= topY; y += 1) {
        const sy = (y + 64) >> 4;
        let sub = chunk.subChunks[sy];
        if (!sub) {
          sub = createSubChunk(sy, 15);
          chunk.subChunks[sy] = sub;
        }
        const ly = (y + 64) & 15;
        const idx = localCoordsToIndex(lx, ly, lz);
        sub.blocks[idx] = y <= bedrockTop ? BLOCK_IDS.bedrock : BLOCK_IDS.stone;
        sub.nonAirCount += 1;
      }
    }
  }

  computeHeightmapAndLighting(chunk);
  return chunk;
}

/**
 * Deterministically generates a `16×16×384` chunk column for the Overworld
 * (or a minimal bedrock/stone fallback for Nether / The End before M6).
 */
export function generateOverworldChunk(
  seed: number | string,
  cx: number,
  cz: number,
  dimension: DimensionId = 'overworld',
): ChunkColumnData {
  if (dimension !== 'overworld') {
    return generateFallbackDimensionChunk(seed, cx, cz, dimension);
  }

  const pipeline = getNoisePipeline(seed);
  const chunk = createChunkColumn(cx, cz, 'overworld');

  const columns = new Array<ColumnNoiseSample>(CHUNK_COLUMN_AREA);
  const worldOffsetX = cx * CHUNK_WIDTH;
  const worldOffsetZ = cz * CHUNK_DEPTH;

  for (let lz = 0; lz < CHUNK_DEPTH; lz += 1) {
    const wz = worldOffsetZ + lz;
    for (let lx = 0; lx < CHUNK_WIDTH; lx += 1) {
      const wx = worldOffsetX + lx;
      columns[columnCoordsToIndex(lx, lz)] = sampleColumnNoise(pipeline, wx, wz);
    }
  }

  const { terrainTopY } = applyChunkLayers(chunk, pipeline, columns);
  generateChunkOres(chunk, pipeline.seed, columns);
  decorateChunk(chunk, pipeline.seed, columns, terrainTopY);
  computeHeightmapAndLighting(chunk);

  return chunk;
}
