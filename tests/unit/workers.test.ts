import { describe, expect, it, vi } from 'vitest';
import {
  createEmptyMeshBuffers,
  extractPaddedSubChunkFromReader,
  meshPaddedSubChunk,
} from '../../src/render/meshing/greedyMesher';
import type { PaddedSubChunkData, VoxelNeighborReader } from '../../src/render/meshing/types';
import { MIN_Y, SUB_CHUNK_COUNT, worldYToSubChunkIndex } from '../../src/sim/math/coords';
import { BLOCK_IDS } from '../../src/sim/registry/blocks';
import {
  blockEntityKey,
  createChunkColumn,
  setChunkBlockRaw,
} from '../../src/sim/world/chunk';
import {
  collectTransferables,
  deserializeChunkColumn,
  serializeChunkColumn,
  type ChunkGeneratedResponse,
  type WorkerRequest,
  type WorkerResponse,
} from '../../src/workers/protocol';
import { ChunkWorkerPool } from '../../src/workers/workerPool';

class SimpleMapReader implements VoxelNeighborReader {
  private readonly blocks = new Map<string, number>();

  public setBlock(x: number, y: number, z: number, id: number): void {
    this.blocks.set(`${x},${y},${z}`, id);
  }

  public getBlock(wx: number, wy: number, wz: number): number {
    return this.blocks.get(`${wx},${wy},${wz}`) ?? 0;
  }

  public getSkyLight(): number {
    return 15;
  }

  public getBlockLight(): number {
    return 0;
  }

  public getBiomeNumericId(): number {
    return 0;
  }
}

function createSamplePaddedSubChunk(cx = 0, sy = worldYToSubChunkIndex(64), cz = 0): PaddedSubChunkData {
  const reader = new SimpleMapReader();
  const baseY = MIN_Y + sy * 16;
  reader.setBlock(cx * 16 + 2, baseY + 2, cz * 16 + 2, BLOCK_IDS.stone);
  reader.setBlock(cx * 16 + 3, baseY + 2, cz * 16 + 2, BLOCK_IDS.grass_block);
  return extractPaddedSubChunkFromReader(reader, cx, sy, cz);
}

class MockWorker {
  public onmessage: ((event: MessageEvent<WorkerResponse>) => void) | null = null;
  public onerror: ((event: ErrorEvent) => void) | null = null;
  public readonly posted: { msg: WorkerRequest; transfer: Transferable[] }[] = [];
  public terminated = false;

  public postMessage(msg: WorkerRequest, transfer: Transferable[] = []): void {
    this.posted.push({ msg, transfer });
  }

  public emitResponse(response: WorkerResponse): void {
    this.onmessage?.({ data: response } as MessageEvent<WorkerResponse>);
  }

  public terminate(): void {
    this.terminated = true;
  }
}

describe('workers/protocol', () => {
  it('collects unique transferable buffers for chunkGenerated and deduplicates shared buffers', () => {
    const chunk = createChunkColumn(2, -3, 'overworld');
    setChunkBlockRaw(chunk, 1, 64, 1, BLOCK_IDS.stone);
    setChunkBlockRaw(chunk, 2, 10, 2, BLOCK_IDS.deepslate);
    chunk.blockEntities.set(blockEntityKey(1, 64, 1), {
      kind: 'chest',
      x: 33,
      y: 64,
      z: -47,
      slots: [null],
    });

    const response = serializeChunkColumn(7, chunk);
    const transferables = collectTransferables(response);

    // biomes + heightmap + 2 non-null subChunks * (blocks + light) = 6 unique ArrayBuffers
    expect(transferables).toHaveLength(6);
    expect(new Set(transferables).size).toBe(6);

    // Duplicate buffer reference should still be deduplicated
    const sharedBuf = response.subChunks[0]!.blocks;
    const dupResponse: ChunkGeneratedResponse = {
      ...response,
      subChunks: [
        response.subChunks[0]!,
        {
          sy: 5,
          blocks: sharedBuf,
          light: response.subChunks[0]!.light,
          nonAirCount: 1,
        },
      ],
    };
    const dedupTransferables = collectTransferables(dupResponse);
    expect(dedupTransferables).toHaveLength(4);

    // Round-trip deserialize
    const restored = deserializeChunkColumn(response);
    expect(restored.cx).toBe(2);
    expect(restored.cz).toBe(-3);
    expect(restored.dimension).toBe('overworld');
    expect(restored.subChunks).toHaveLength(SUB_CHUNK_COUNT);
    expect(restored.blockEntities.get(blockEntityKey(1, 64, 1))?.kind).toBe('chest');
  });

  it('collects all 21 unique transferable buffers for subChunkMeshed and deduplicates', () => {
    const buffers = createEmptyMeshBuffers(0, 4, 0);
    const transferables = collectTransferables({
      id: 1,
      type: 'subChunkMeshed',
      buffers,
    });
    expect(transferables).toHaveLength(21);
    expect(new Set(transferables).size).toBe(21);

    // Shared buffer across passes is deduplicated
    const sharedBuffers = {
      ...buffers,
      cutout: buffers.opaque,
    };
    expect(
      collectTransferables({
        id: 2,
        type: 'subChunkMeshed',
        buffers: sharedBuffers,
      }),
    ).toHaveLength(14);
  });

  it('collects transferable buffers for meshSubChunk requests and none for generateChunk/error', () => {
    const padded = createSamplePaddedSubChunk();
    expect(
      collectTransferables({
        id: 1,
        type: 'meshSubChunk',
        padded,
      }),
    ).toHaveLength(3);

    expect(
      collectTransferables({
        id: 2,
        type: 'generateChunk',
        seed: 1337,
        cx: 0,
        cz: 0,
        dimension: 'overworld',
      }),
    ).toHaveLength(0);

    expect(
      collectTransferables({
        id: 3,
        type: 'error',
        message: 'boom',
      }),
    ).toHaveLength(0);
  });
});

describe('workers/ChunkWorkerPool (sync fallback)', () => {
  it('defaults to sync mode in Node and meshes padded sub-chunks identically to direct greedyMesher', async () => {
    const pool = new ChunkWorkerPool({ poolSize: 2 });
    expect(pool.isSyncMode).toBe(true);
    expect(pool.poolSize).toBe(2);

    const padded = createSamplePaddedSubChunk();
    const pooledBuffers = await pool.meshSubChunk(padded);
    const directBuffers = meshPaddedSubChunk(padded);

    expect(pooledBuffers.opaque.positions).toEqual(directBuffers.opaque.positions);
    expect(pooledBuffers.opaque.indices).toEqual(directBuffers.opaque.indices);
    expect(pooledBuffers.opaque.indices.length).toBeGreaterThan(0);

    pool.dispose();
    expect(pool.isDisposed).toBe(true);
  });

  it('generates Overworld chunks in sync mode with deterministic output', async () => {
    const pool = new ChunkWorkerPool({ forceSync: true });
    const chunkA = await pool.generateChunk(1337, 0, 0, 'overworld');
    const chunkB = await pool.generateChunk(1337, 0, 0, 'overworld');

    expect(chunkA.cx).toBe(0);
    expect(chunkA.cz).toBe(0);
    expect(chunkA.dimension).toBe('overworld');
    expect(chunkA.biomes).toEqual(chunkB.biomes);
    expect(chunkA.heightmap).toEqual(chunkB.heightmap);
    pool.dispose();
  });

  it('rejects pre-aborted tasks and calls after dispose()', async () => {
    const pool = new ChunkWorkerPool({ forceSync: true });
    const controller = new AbortController();
    controller.abort();

    const padded = createSamplePaddedSubChunk();
    await expect(pool.meshSubChunk(padded, { signal: controller.signal })).rejects.toThrow(/aborted/i);
    await expect(
      pool.generateChunk(1337, 0, 0, 'overworld', { signal: controller.signal }),
    ).rejects.toThrow(/aborted/i);

    pool.dispose();
    await expect(pool.meshSubChunk(padded)).rejects.toThrow(/disposed/i);
    await expect(pool.generateChunk(1337, 0, 0, 'overworld')).rejects.toThrow(/disposed/i);
  });
});

describe('workers/ChunkWorkerPool (worker mode with mock workers)', () => {
  it('dispatches round-robin/least-busy, resolves responses, handles errors, abort, and dispose', async () => {
    const workers: MockWorker[] = [];
    const pool = new ChunkWorkerPool({
      poolSize: 2,
      workerFactory: () => {
        const w = new MockWorker();
        workers.push(w);
        return w as unknown as Worker;
      },
    });

    expect(pool.isSyncMode).toBe(false);
    expect(workers).toHaveLength(2);

    const padded1 = createSamplePaddedSubChunk(0, 4, 0);
    const padded2 = createSamplePaddedSubChunk(1, 4, 0);

    const p1 = pool.meshSubChunk(padded1);
    const p2 = pool.meshSubChunk(padded2);
    expect(pool.getPendingCount()).toBe(2);

    // Distributed across both workers
    expect(workers[0]!.posted).toHaveLength(1);
    expect(workers[1]!.posted).toHaveLength(1);
    expect(workers[0]!.posted[0]!.transfer).toHaveLength(3);

    const expected1 = meshPaddedSubChunk(padded1);
    workers[0]!.emitResponse({
      id: workers[0]!.posted[0]!.msg.id,
      type: 'subChunkMeshed',
      buffers: expected1,
    });
    await expect(p1).resolves.toBe(expected1);

    // Worker error response rejects matching task
    workers[1]!.emitResponse({
      id: workers[1]!.posted[0]!.msg.id,
      type: 'error',
      message: 'meshing failed',
    });
    await expect(p2).rejects.toThrow('meshing failed');
    expect(pool.getPendingCount()).toBe(0);

    // AbortSignal cancels in-flight task
    const ac = new AbortController();
    const p3 = pool.generateChunk(1337, 2, 3, 'overworld', { signal: ac.signal });
    expect(pool.getPendingCount()).toBe(1);
    ac.abort();
    await expect(p3).rejects.toThrow(/aborted/i);
    expect(pool.getPendingCount()).toBe(0);

    // Dispose rejects pending tasks and terminates all workers
    const p4 = pool.generateChunk(1337, 4, 5, 'overworld');
    expect(pool.getPendingCount()).toBe(1);
    const terminateSpy0 = vi.spyOn(workers[0]!, 'terminate');
    const terminateSpy1 = vi.spyOn(workers[1]!, 'terminate');

    pool.dispose();
    await expect(p4).rejects.toThrow(/disposed/i);
    expect(pool.getPendingCount()).toBe(0);
    expect(terminateSpy0).toHaveBeenCalledTimes(1);
    expect(terminateSpy1).toHaveBeenCalledTimes(1);
  });
});
