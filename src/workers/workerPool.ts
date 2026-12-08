import { meshPaddedSubChunk } from '../render/meshing/greedyMesher';
import type { PaddedSubChunkData, SubChunkMeshBuffers } from '../render/meshing/types';
import type { DimensionId } from '../sim/math/coords';
import { hashSeed } from '../sim/math/prng';
import type { ChunkColumnData } from '../sim/world/chunk';
import { generateOverworldChunk } from '../sim/worldgen/chunkGenerator';
import {
  collectTransferables,
  deserializeChunkColumn,
  type WorkerRequest,
  type WorkerResponse,
} from './protocol';

export interface ChunkWorkerPoolOptions {
  /** Number of Web Workers to spawn in worker mode. Defaults to `min(4, hardwareConcurrency || 2)`. */
  poolSize?: number;
  /** Force synchronous in-process execution even when `Worker` is available. */
  forceSync?: boolean;
  /** Optional custom Worker factory (primarily for unit testing). */
  workerFactory?: () => Worker;
}

export interface WorkerTaskOptions {
  signal?: AbortSignal;
}

interface PendingTask {
  readonly workerIndex: number;
  readonly kind: 'generateChunk' | 'meshSubChunk';
  readonly resolveChunk?: (chunk: ChunkColumnData) => void;
  readonly resolveMesh?: (buffers: SubChunkMeshBuffers) => void;
  readonly reject: (reason: Error) => void;
  readonly cleanupAbort?: () => void;
}

interface WorkerSlot {
  readonly worker: Worker;
  inFlight: number;
}

function getDefaultPoolSize(): number {
  if (typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number') {
    return Math.max(1, Math.min(4, navigator.hardwareConcurrency));
  }
  return 2;
}

function createAbortError(): Error {
  const err = new Error('Worker task aborted');
  err.name = 'AbortError';
  return err;
}

export class ChunkWorkerPool {
  public readonly isSyncMode: boolean;
  public readonly poolSize: number;

  private readonly slots: WorkerSlot[] = [];
  private readonly pending = new Map<number, PendingTask>();
  private nextRequestId = 1;
  private roundRobinCursor = 0;
  private disposed = false;

  public constructor(options: ChunkWorkerPoolOptions = {}) {
    const hasWorkerGlobal = typeof Worker !== 'undefined' || typeof options.workerFactory === 'function';
    this.isSyncMode = Boolean(options.forceSync) || !hasWorkerGlobal;
    this.poolSize = Math.max(1, Math.floor(options.poolSize ?? getDefaultPoolSize()));

    if (!this.isSyncMode) {
      const factory =
        options.workerFactory ??
        (() =>
          new Worker(new URL('./chunkWorker.ts', import.meta.url), {
            type: 'module',
          }));

      for (let i = 0; i < this.poolSize; i += 1) {
        const worker = factory();
        const slotIndex = i;
        worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
          this.handleWorkerMessage(slotIndex, event.data);
        };
        worker.onerror = (event: ErrorEvent) => {
          const message = event.message || 'Chunk worker encountered an unhandled error';
          this.handleWorkerError(slotIndex, new Error(message));
        };
        this.slots.push({ worker, inFlight: 0 });
      }
    }
  }

  public get isDisposed(): boolean {
    return this.disposed;
  }

  public getPendingCount(): number {
    return this.pending.size;
  }

  public generateChunk(
    seed: number | string,
    cx: number,
    cz: number,
    dimension: DimensionId = 'overworld',
    options?: WorkerTaskOptions,
  ): Promise<ChunkColumnData> {
    if (this.disposed) {
      return Promise.reject(new Error('ChunkWorkerPool has been disposed'));
    }
    if (options?.signal?.aborted) {
      return Promise.reject(createAbortError());
    }

    if (this.isSyncMode) {
      try {
        const chunk = generateOverworldChunk(seed, cx, cz, dimension);
        return Promise.resolve(chunk);
      } catch (err) {
        return Promise.reject(err instanceof Error ? err : new Error(String(err)));
      }
    }

    const requestId = this.nextRequestId;
    this.nextRequestId += 1;

    const req: WorkerRequest = {
      id: requestId,
      type: 'generateChunk',
      seed: hashSeed(seed),
      cx,
      cz,
      dimension,
    };

    return this.dispatchToWorker<ChunkColumnData>(req, 'generateChunk', options?.signal);
  }

  public meshSubChunk(
    padded: PaddedSubChunkData,
    options?: WorkerTaskOptions,
  ): Promise<SubChunkMeshBuffers> {
    if (this.disposed) {
      return Promise.reject(new Error('ChunkWorkerPool has been disposed'));
    }
    if (options?.signal?.aborted) {
      return Promise.reject(createAbortError());
    }

    if (this.isSyncMode) {
      try {
        const buffers = meshPaddedSubChunk(padded);
        return Promise.resolve(buffers);
      } catch (err) {
        return Promise.reject(err instanceof Error ? err : new Error(String(err)));
      }
    }

    const requestId = this.nextRequestId;
    this.nextRequestId += 1;

    const req: WorkerRequest = {
      id: requestId,
      type: 'meshSubChunk',
      padded,
    };

    return this.dispatchToWorker<SubChunkMeshBuffers>(req, 'meshSubChunk', options?.signal);
  }

  public cancelAll(): void {
    for (const [id, task] of this.pending) {
      task.cleanupAbort?.();
      const slot = this.slots[task.workerIndex];
      if (slot && slot.inFlight > 0) {
        slot.inFlight -= 1;
      }
      this.pending.delete(id);
      task.reject(createAbortError());
    }
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;

    for (const [id, task] of this.pending) {
      task.cleanupAbort?.();
      this.pending.delete(id);
      task.reject(new Error('ChunkWorkerPool disposed'));
    }

    for (const slot of this.slots) {
      slot.inFlight = 0;
      slot.worker.terminate();
    }
    this.slots.length = 0;
  }

  private pickLeastBusyWorkerIndex(): number {
    let bestIdx = this.roundRobinCursor % this.slots.length;
    let bestInFlight = this.slots[bestIdx]!.inFlight;

    for (let offset = 1; offset < this.slots.length; offset += 1) {
      const idx = (this.roundRobinCursor + offset) % this.slots.length;
      const count = this.slots[idx]!.inFlight;
      if (count < bestInFlight) {
        bestInFlight = count;
        bestIdx = idx;
      }
    }

    this.roundRobinCursor = (bestIdx + 1) % this.slots.length;
    return bestIdx;
  }

  private dispatchToWorker<T>(
    req: WorkerRequest,
    kind: 'generateChunk' | 'meshSubChunk',
    signal?: AbortSignal,
  ): Promise<T> {
    const workerIndex = this.pickLeastBusyWorkerIndex();
    const slot = this.slots[workerIndex];
    if (!slot) {
      return Promise.reject(new Error('No worker available in ChunkWorkerPool'));
    }

    return new Promise<T>((resolve, reject) => {
      let cleanupAbort: (() => void) | undefined;

      if (signal) {
        const onAbort = (): void => {
          const existing = this.pending.get(req.id);
          if (!existing) {
            return;
          }
          this.pending.delete(req.id);
          if (slot.inFlight > 0) {
            slot.inFlight -= 1;
          }
          cleanupAbort?.();
          reject(createAbortError());
        };
        signal.addEventListener('abort', onAbort, { once: true });
        cleanupAbort = () => signal.removeEventListener('abort', onAbort);
      }

      const task: PendingTask = {
        workerIndex,
        kind,
        resolveChunk:
          kind === 'generateChunk'
            ? (resolve as unknown as (chunk: ChunkColumnData) => void)
            : undefined,
        resolveMesh:
          kind === 'meshSubChunk'
            ? (resolve as unknown as (buffers: SubChunkMeshBuffers) => void)
            : undefined,
        reject,
        cleanupAbort,
      };

      this.pending.set(req.id, task);
      slot.inFlight += 1;

      try {
        const transferables = collectTransferables(req);
        slot.worker.postMessage(req, transferables);
      } catch (err) {
        this.pending.delete(req.id);
        if (slot.inFlight > 0) {
          slot.inFlight -= 1;
        }
        cleanupAbort?.();
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private handleWorkerMessage(slotIndex: number, response: WorkerResponse): void {
    const task = this.pending.get(response.id);
    if (!task) {
      return;
    }

    this.pending.delete(response.id);
    task.cleanupAbort?.();
    const slot = this.slots[slotIndex];
    if (slot && slot.inFlight > 0) {
      slot.inFlight -= 1;
    }

    if (response.type === 'error') {
      task.reject(new Error(response.message));
      return;
    }

    if (response.type === 'chunkGenerated' && task.kind === 'generateChunk') {
      task.resolveChunk?.(deserializeChunkColumn(response));
      return;
    }

    if (response.type === 'subChunkMeshed' && task.kind === 'meshSubChunk') {
      task.resolveMesh?.(response.buffers);
      return;
    }

    task.reject(new Error(`Unexpected worker response type "${response.type}" for ${task.kind}`));
  }

  private handleWorkerError(slotIndex: number, error: Error): void {
    for (const [id, task] of this.pending) {
      if (task.workerIndex === slotIndex) {
        this.pending.delete(id);
        task.cleanupAbort?.();
        const slot = this.slots[slotIndex];
        if (slot && slot.inFlight > 0) {
          slot.inFlight -= 1;
        }
        task.reject(error);
      }
    }
  }
}
