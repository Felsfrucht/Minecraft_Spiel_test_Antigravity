import { meshPaddedSubChunk } from '../render/meshing/greedyMesher';
import { generateOverworldChunk } from '../sim/worldgen/chunkGenerator';
import {
  collectTransferables,
  serializeChunkColumn,
  type WorkerRequest,
  type WorkerResponse,
} from './protocol';

const workerScope = self as unknown as DedicatedWorkerGlobalScope;

function postWorkerResponse(response: WorkerResponse): void {
  const transferables = collectTransferables(response);
  workerScope.postMessage(response, transferables);
}

workerScope.onmessage = (event: MessageEvent<WorkerRequest>): void => {
  const req = event.data;
  if (!req || typeof req.id !== 'number') {
    return;
  }

  try {
    switch (req.type) {
      case 'generateChunk': {
        const chunk = generateOverworldChunk(req.seed, req.cx, req.cz, req.dimension);
        postWorkerResponse(serializeChunkColumn(req.id, chunk));
        break;
      }

      case 'meshSubChunk': {
        const buffers = meshPaddedSubChunk(req.padded);
        postWorkerResponse({
          id: req.id,
          type: 'subChunkMeshed',
          buffers,
        });
        break;
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    postWorkerResponse({
      id: req.id,
      type: 'error',
      message,
    });
  }
};
