import {
  CHUNK_COLUMN_AREA,
  MIN_Y,
  SUB_CHUNK_COUNT,
  SUB_CHUNK_VOLUME,
  columnCoordsToIndex,
  localCoordsToIndex,
  worldYToLocalY,
  worldYToSubChunkIndex,
} from '../math/coords';
import { getBlockOpacity, type BlockStateId, type DimensionId } from '../registry/blocks';
import type { ItemStack } from '../registry/items';

export interface SubChunkData {
  readonly sy: number;
  readonly blocks: Uint16Array;
  /** Packed lighting nibbles: upper 4 bits `(v >> 4) & 0xf` = skylight `0..15`, lower 4 bits `v & 0xf` = blocklight `0..15`. */
  readonly light: Uint8Array;
  nonAirCount: number;
}

export interface BlockEntityData {
  kind: 'chest' | 'crafting_table' | 'generic';
  x: number;
  y: number;
  z: number;
  slots?: (ItemStack | null)[];
}

export interface ChunkColumnData {
  readonly dimension: DimensionId;
  readonly cx: number;
  readonly cz: number;
  readonly biomes: Uint8Array;
  readonly heightmap: Int16Array;
  readonly subChunks: (SubChunkData | null)[];
  readonly blockEntities: Map<number, BlockEntityData>;
  dirtyMeshMask: number;
  dirtyPersist: boolean;
}

export function packLight(sky: number, block: number): number {
  return ((sky & 0xf) << 4) | (block & 0xf);
}

export function unpackSkyLight(packed: number): number {
  return (packed >> 4) & 0xf;
}

export function unpackBlockLight(packed: number): number {
  return packed & 0xf;
}

export function createSubChunk(sy: number, initialSky = 0): SubChunkData {
  const light = new Uint8Array(SUB_CHUNK_VOLUME);
  if (initialSky > 0) {
    light.fill((initialSky & 0xf) << 4);
  }
  return {
    sy,
    blocks: new Uint16Array(SUB_CHUNK_VOLUME),
    light,
    nonAirCount: 0,
  };
}

export function createChunkColumn(
  cx: number,
  cz: number,
  dimension: DimensionId = 'overworld',
): ChunkColumnData {
  const heightmap = new Int16Array(CHUNK_COLUMN_AREA);
  heightmap.fill(MIN_Y - 1);
  return {
    dimension,
    cx,
    cz,
    biomes: new Uint8Array(CHUNK_COLUMN_AREA),
    heightmap,
    subChunks: new Array<SubChunkData | null>(SUB_CHUNK_COUNT).fill(null),
    blockEntities: new Map<number, BlockEntityData>(),
    dirtyMeshMask: (1 << SUB_CHUNK_COUNT) - 1,
    dirtyPersist: false,
  };
}

export function blockEntityKey(lx: number, y: number, lz: number): number {
  return ((y - MIN_Y) << 8) | (lz << 4) | lx;
}

export function getOrCreateSubChunk(chunk: ChunkColumnData, sy: number): SubChunkData {
  const existing = chunk.subChunks[sy];
  if (existing) {
    return existing;
  }
  const sub = createSubChunk(sy, 0);
  // Seed skylight from column heightmap so newly materialized air sub-chunks above terrain have sky=15.
  const baseY = MIN_Y + sy * 16;
  for (let lz = 0; lz < 16; lz += 1) {
    for (let lx = 0; lx < 16; lx += 1) {
      const topOpaqueY = chunk.heightmap[columnCoordsToIndex(lx, lz)]!;
      for (let ly = 0; ly < 16; ly += 1) {
        if (baseY + ly > topOpaqueY) {
          sub.light[localCoordsToIndex(lx, ly, lz)] = 15 << 4;
        }
      }
    }
  }
  chunk.subChunks[sy] = sub;
  return sub;
}

export function getChunkBlock(
  chunk: ChunkColumnData,
  lx: number,
  y: number,
  lz: number,
): BlockStateId {
  const sy = worldYToSubChunkIndex(y);
  const sub = chunk.subChunks[sy];
  if (!sub) {
    return 0;
  }
  const ly = worldYToLocalY(y);
  return sub.blocks[localCoordsToIndex(lx, ly, lz)] ?? 0;
}

export function setChunkBlockRaw(
  chunk: ChunkColumnData,
  lx: number,
  y: number,
  lz: number,
  stateId: BlockStateId,
): BlockStateId {
  const sy = worldYToSubChunkIndex(y);
  const ly = worldYToLocalY(y);
  const idx = localCoordsToIndex(lx, ly, lz);

  let sub = chunk.subChunks[sy];
  if (!sub) {
    if (stateId === 0) {
      return 0;
    }
    sub = getOrCreateSubChunk(chunk, sy);
  }

  const prev = sub.blocks[idx] ?? 0;
  if (prev === stateId) {
    return prev;
  }

  if (prev === 0 && stateId !== 0) {
    sub.nonAirCount += 1;
  } else if (prev !== 0 && stateId === 0) {
    sub.nonAirCount = Math.max(0, sub.nonAirCount - 1);
  }
  sub.blocks[idx] = stateId;
  chunk.dirtyMeshMask |= 1 << sy;
  return prev;
}

/**
 * Recomputes vertical light-blocking heightmap for column `(lx, lz)` inside `chunk`.
 */
export function recomputeColumnHeight(chunk: ChunkColumnData, lx: number, lz: number): number {
  const colIdx = columnCoordsToIndex(lx, lz);
  for (let sy = SUB_CHUNK_COUNT - 1; sy >= 0; sy -= 1) {
    const sub = chunk.subChunks[sy];
    if (!sub || sub.nonAirCount === 0) {
      continue;
    }
    const baseY = MIN_Y + sy * 16;
    for (let ly = 15; ly >= 0; ly -= 1) {
      const stateId = sub.blocks[localCoordsToIndex(lx, ly, lz)] ?? 0;
      if (stateId !== 0 && getBlockOpacity(stateId) > 0) {
        const topY = baseY + ly;
        chunk.heightmap[colIdx] = topY;
        return topY;
      }
    }
  }
  chunk.heightmap[colIdx] = MIN_Y - 1;
  return MIN_Y - 1;
}
