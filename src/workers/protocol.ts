import {
  SUB_CHUNK_COUNT,
  worldToLocalCoord,
  type DimensionId,
} from '../sim/math/coords';
import {
  blockEntityKey,
  type BlockEntityData,
  type ChunkColumnData,
  type SubChunkData,
} from '../sim/world/chunk';
import type {
  MeshPassBuffers,
  PaddedSubChunkData,
  SubChunkMeshBuffers,
} from '../render/meshing/types';

export interface GenerateChunkRequest {
  readonly id: number;
  readonly type: 'generateChunk';
  readonly seed: number;
  readonly cx: number;
  readonly cz: number;
  readonly dimension: DimensionId;
}

export interface MeshSubChunkRequest {
  readonly id: number;
  readonly type: 'meshSubChunk';
  readonly padded: PaddedSubChunkData;
}

export type WorkerRequest = GenerateChunkRequest | MeshSubChunkRequest;

export interface SerializedSubChunk {
  readonly sy: number;
  readonly blocks: Uint16Array;
  readonly light: Uint8Array;
  nonAirCount: number;
}

export interface ChunkGeneratedResponse {
  readonly id: number;
  readonly type: 'chunkGenerated';
  readonly cx: number;
  readonly cz: number;
  readonly dimension: DimensionId;
  readonly biomes: Uint8Array;
  readonly heightmap: Int16Array;
  readonly subChunks: SerializedSubChunk[];
  readonly blockEntities: BlockEntityData[];
}

export interface SubChunkMeshedResponse {
  readonly id: number;
  readonly type: 'subChunkMeshed';
  readonly buffers: SubChunkMeshBuffers;
}

export interface WorkerErrorResponse {
  readonly id: number;
  readonly type: 'error';
  readonly message: string;
}

export type WorkerResponse =
  | ChunkGeneratedResponse
  | SubChunkMeshedResponse
  | WorkerErrorResponse;

function addBufferIfUnique(seen: Set<ArrayBuffer>, buffer: ArrayBufferLike): void {
  if (buffer instanceof ArrayBuffer) {
    seen.add(buffer);
  }
}

function collectMeshPassTransferables(pass: MeshPassBuffers, seen: Set<ArrayBuffer>): void {
  addBufferIfUnique(seen, pass.positions.buffer);
  addBufferIfUnique(seen, pass.normals.buffer);
  addBufferIfUnique(seen, pass.localUvs.buffer);
  addBufferIfUnique(seen, pass.tileBounds.buffer);
  addBufferIfUnique(seen, pass.colors.buffer);
  addBufferIfUnique(seen, pass.lights.buffer);
  addBufferIfUnique(seen, pass.indices.buffer);
}

/**
 * Collects all unique transferable `ArrayBuffer`s from a worker request or response
 * for zero-copy `postMessage(..., transfer)` calls.
 */
export function collectTransferables(message: WorkerRequest | WorkerResponse): Transferable[] {
  const seen = new Set<ArrayBuffer>();

  switch (message.type) {
    case 'generateChunk':
    case 'error':
      break;

    case 'meshSubChunk':
      addBufferIfUnique(seen, message.padded.blocks.buffer);
      addBufferIfUnique(seen, message.padded.light.buffer);
      addBufferIfUnique(seen, message.padded.biomes.buffer);
      break;

    case 'chunkGenerated':
      addBufferIfUnique(seen, message.biomes.buffer);
      addBufferIfUnique(seen, message.heightmap.buffer);
      for (const sub of message.subChunks) {
        addBufferIfUnique(seen, sub.blocks.buffer);
        addBufferIfUnique(seen, sub.light.buffer);
      }
      break;

    case 'subChunkMeshed':
      collectMeshPassTransferables(message.buffers.opaque, seen);
      collectMeshPassTransferables(message.buffers.cutout, seen);
      collectMeshPassTransferables(message.buffers.translucent, seen);
      break;
  }

  return Array.from(seen);
}

/**
 * Converts a generated `ChunkColumnData` into a transferable `ChunkGeneratedResponse`.
 */
export function serializeChunkColumn(id: number, chunk: ChunkColumnData): ChunkGeneratedResponse {
  const subChunks: SerializedSubChunk[] = [];
  for (const sub of chunk.subChunks) {
    if (sub) {
      subChunks.push({
        sy: sub.sy,
        blocks: sub.blocks,
        light: sub.light,
        nonAirCount: sub.nonAirCount,
      });
    }
  }

  return {
    id,
    type: 'chunkGenerated',
    cx: chunk.cx,
    cz: chunk.cz,
    dimension: chunk.dimension,
    biomes: chunk.biomes,
    heightmap: chunk.heightmap,
    subChunks,
    blockEntities: Array.from(chunk.blockEntities.values()),
  };
}

/**
 * Reconstructs a `ChunkColumnData` from a `ChunkGeneratedResponse`.
 */
export function deserializeChunkColumn(response: ChunkGeneratedResponse): ChunkColumnData {
  const subChunks = new Array<SubChunkData | null>(SUB_CHUNK_COUNT).fill(null);
  for (const sub of response.subChunks) {
    if (sub.sy >= 0 && sub.sy < SUB_CHUNK_COUNT) {
      subChunks[sub.sy] = {
        sy: sub.sy,
        blocks: sub.blocks,
        light: sub.light,
        nonAirCount: sub.nonAirCount,
      };
    }
  }

  const blockEntities = new Map<number, BlockEntityData>();
  for (const entity of response.blockEntities) {
    const key = blockEntityKey(
      worldToLocalCoord(entity.x),
      entity.y,
      worldToLocalCoord(entity.z),
    );
    blockEntities.set(key, entity);
  }

  return {
    dimension: response.dimension,
    cx: response.cx,
    cz: response.cz,
    biomes: response.biomes,
    heightmap: response.heightmap,
    subChunks,
    blockEntities,
    dirtyMeshMask: (1 << SUB_CHUNK_COUNT) - 1,
    dirtyPersist: false,
  };
}
