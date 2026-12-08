import * as THREE from 'three';
import {
  MIN_Y,
  SUB_CHUNK_COUNT,
  SUB_CHUNK_SIZE,
  chunkKey,
  type DimensionId,
} from '../sim/math/coords';
import type { WorldStore } from '../sim/world/worldStore';
import type { ChunkWorkerPool } from '../workers/workerPool';
import type { TerrainMaterials } from './materials';
import {
  extractPaddedSubChunkFromWorld,
  meshPaddedSubChunk,
  meshSubChunkFromWorld,
} from './meshing/greedyMesher';
import type { MeshPassBuffers, SubChunkMeshBuffers } from './meshing/types';

interface SubChunkMeshEntry {
  opaque?: THREE.Mesh;
  cutout?: THREE.Mesh;
  translucent?: THREE.Mesh;
}

interface ChunkMeshColumn {
  readonly key: string;
  readonly cx: number;
  readonly cz: number;
  readonly dimension: DimensionId;
  readonly group: THREE.Group;
  readonly subMeshes: (SubChunkMeshEntry | null)[];
  activeSubCount: number;
}

function buildBufferGeometry(buffers: MeshPassBuffers): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(buffers.positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(buffers.normals, 3));
  geom.setAttribute('aLocalUv', new THREE.BufferAttribute(buffers.localUvs, 2));
  geom.setAttribute('aTileBounds', new THREE.BufferAttribute(buffers.tileBounds, 4));
  geom.setAttribute('aColor', new THREE.BufferAttribute(buffers.colors, 3));
  geom.setAttribute('aLight', new THREE.BufferAttribute(buffers.lights, 3));
  geom.setIndex(new THREE.BufferAttribute(buffers.indices, 1));
  geom.computeBoundingSphere();
  return geom;
}

function disposeMesh(mesh: THREE.Mesh | undefined, parent: THREE.Group): void {
  if (!mesh) return;
  parent.remove(mesh);
  mesh.geometry.dispose();
}

function disposeSubEntry(entry: SubChunkMeshEntry | null, parent: THREE.Group): void {
  if (!entry) return;
  disposeMesh(entry.opaque, parent);
  disposeMesh(entry.cutout, parent);
  disposeMesh(entry.translucent, parent);
}

export class ChunkMeshManager {
  private readonly root = new THREE.Group();
  private readonly materials: TerrainMaterials;
  private readonly columns = new Map<string, ChunkMeshColumn>();
  private readonly inflightMeshes = new Set<string>();
  private workerPool: ChunkWorkerPool | null = null;
  private generation = 0;
  private currentDimension: DimensionId = 'overworld';
  private originX = 0;
  private originZ = 0;

  public constructor(scene: THREE.Scene, materials: TerrainMaterials) {
    this.materials = materials;
    this.root.name = 'VoxelChunksRoot';
    scene.add(this.root);
  }

  public setWorkerPool(pool: ChunkWorkerPool | null): void {
    this.workerPool = pool;
  }

  public setOrigin(originX: number, originZ: number): void {
    if (this.originX === originX && this.originZ === originZ) {
      return;
    }
    this.originX = originX;
    this.originZ = originZ;
    for (const col of this.columns.values()) {
      col.group.position.set(col.cx * SUB_CHUNK_SIZE - originX, 0, col.cz * SUB_CHUNK_SIZE - originZ);
    }
  }

  public getMeshedChunkCount(): number {
    let count = 0;
    for (const col of this.columns.values()) {
      if (col.activeSubCount > 0) {
        count += 1;
      }
    }
    return count;
  }

  public update(
    world: WorldStore,
    dimension: DimensionId,
    playerCx: number,
    playerCz: number,
    maxNearPriorityColumns = 24,
    maxBackgroundColumns = 10,
    forceSync = false,
  ): void {
    if (dimension !== this.currentDimension) {
      this.clearAll();
      this.currentDimension = dimension;
    }

    const loadedChunks = world.getLoadedChunks(dimension);
    const loadedKeys = new Set<string>();
    const dirtyNear: typeof loadedChunks = [];
    const dirtyFar: typeof loadedChunks = [];

    for (let i = 0; i < loadedChunks.length; i += 1) {
      const chunk = loadedChunks[i]!;
      const key = chunkKey(chunk.cx, chunk.cz, dimension);
      loadedKeys.add(key);

      if (chunk.dirtyMeshMask !== 0) {
        const distSq = (chunk.cx - playerCx) ** 2 + (chunk.cz - playerCz) ** 2;
        if (distSq <= 2) {
          dirtyNear.push(chunk);
        } else {
          dirtyFar.push(chunk);
        }
      }
    }

    // Dispose unloaded chunk meshes
    for (const [key, col] of this.columns.entries()) {
      if (!loadedKeys.has(key)) {
        this.disposeColumn(col);
        this.columns.delete(key);
      }
    }

    // Sort dirty columns closest-first so player's immediate field of view meshes first
    const byDist = (a: (typeof loadedChunks)[number], b: (typeof loadedChunks)[number]) => {
      const da = (a.cx - playerCx) ** 2 + (a.cz - playerCz) ** 2;
      const db = (b.cx - playerCx) ** 2 + (b.cz - playerCz) ** 2;
      return da - db;
    };
    dirtyNear.sort(byDist);
    dirtyFar.sort(byDist);

    let processedNear = 0;
    for (let i = 0; i < dirtyNear.length && processedNear < maxNearPriorityColumns; i += 1) {
      this.meshDirtySubChunks(world, dirtyNear[i]!, dimension, true);
      processedNear += 1;
    }

    let processedFar = 0;
    for (let i = 0; i < dirtyFar.length && processedFar < maxBackgroundColumns; i += 1) {
      this.meshDirtySubChunks(world, dirtyFar[i]!, dimension, forceSync || !this.workerPool);
      processedFar += 1;
    }
  }

  private getOrCreateColumn(cx: number, cz: number, dimension: DimensionId): ChunkMeshColumn {
    const key = chunkKey(cx, cz, dimension);
    let col = this.columns.get(key);
    if (!col) {
      const group = new THREE.Group();
      group.position.set(
        cx * SUB_CHUNK_SIZE - this.originX,
        0,
        cz * SUB_CHUNK_SIZE - this.originZ,
      );
      this.root.add(group);
      col = {
        key,
        cx,
        cz,
        dimension,
        group,
        subMeshes: new Array<SubChunkMeshEntry | null>(SUB_CHUNK_COUNT).fill(null),
        activeSubCount: 0,
      };
      this.columns.set(key, col);
    }
    return col;
  }

  private applySubChunkBuffers(
    col: ChunkMeshColumn,
    sy: number,
    buffers: SubChunkMeshBuffers,
  ): void {
    const prevEntry = col.subMeshes[sy] ?? null;
    if (prevEntry) {
      disposeSubEntry(prevEntry, col.group);
      col.subMeshes[sy] = null;
      col.activeSubCount = Math.max(0, col.activeSubCount - 1);
    }

    const yOffset = MIN_Y + sy * SUB_CHUNK_SIZE;
    const newEntry: SubChunkMeshEntry = {};
    let hasAny = false;

    if (buffers.opaque.indices.length > 0) {
      const mesh = new THREE.Mesh(buildBufferGeometry(buffers.opaque), this.materials.opaque);
      mesh.position.set(0, yOffset, 0);
      mesh.renderOrder = 0;
      mesh.frustumCulled = true;
      col.group.add(mesh);
      newEntry.opaque = mesh;
      hasAny = true;
    }

    if (buffers.cutout.indices.length > 0) {
      const mesh = new THREE.Mesh(buildBufferGeometry(buffers.cutout), this.materials.cutout);
      mesh.position.set(0, yOffset, 0);
      mesh.renderOrder = 0;
      mesh.frustumCulled = true;
      col.group.add(mesh);
      newEntry.cutout = mesh;
      hasAny = true;
    }

    if (buffers.translucent.indices.length > 0) {
      const mesh = new THREE.Mesh(
        buildBufferGeometry(buffers.translucent),
        this.materials.translucent,
      );
      mesh.position.set(0, yOffset, 0);
      mesh.renderOrder = 5;
      mesh.frustumCulled = true;
      col.group.add(mesh);
      newEntry.translucent = mesh;
      hasAny = true;
    }

    if (hasAny) {
      col.subMeshes[sy] = newEntry;
      col.activeSubCount += 1;
    }
  }

  private meshDirtySubChunks(
    world: WorldStore,
    chunk: ReturnType<WorldStore['getLoadedChunks']>[number],
    dimension: DimensionId,
    syncMode: boolean,
  ): void {
    const col = this.getOrCreateColumn(chunk.cx, chunk.cz, dimension);
    const mask = chunk.dirtyMeshMask;

    for (let sy = 0; sy < SUB_CHUNK_COUNT; sy += 1) {
      if ((mask & (1 << sy)) === 0) {
        continue;
      }

      const sub = chunk.subChunks[sy];
      if (!sub || sub.nonAirCount === 0) {
        const prevEntry = col.subMeshes[sy] ?? null;
        if (prevEntry) {
          disposeSubEntry(prevEntry, col.group);
          col.subMeshes[sy] = null;
          col.activeSubCount = Math.max(0, col.activeSubCount - 1);
        }
        chunk.dirtyMeshMask &= ~(1 << sy);
        continue;
      }

      if (syncMode || !this.workerPool || this.workerPool.isSyncMode) {
        const buffers = meshSubChunkFromWorld(world, chunk.cx, sy, chunk.cz, dimension);
        this.applySubChunkBuffers(col, sy, buffers);
        chunk.dirtyMeshMask &= ~(1 << sy);
      } else {
        const jobKey = `${col.key}:${sy}`;
        if (this.inflightMeshes.has(jobKey)) {
          continue;
        }
        this.inflightMeshes.add(jobKey);
        chunk.dirtyMeshMask &= ~(1 << sy);
        const padded = extractPaddedSubChunkFromWorld(world, chunk.cx, sy, chunk.cz, dimension);
        const genAtDispatch = this.generation;
        const targetCol = col;
        void this.workerPool
          .meshSubChunk(padded)
          .then((buffers) => {
            this.inflightMeshes.delete(jobKey);
            if (genAtDispatch !== this.generation) return;
            if (!this.columns.has(targetCol.key)) return;
            this.applySubChunkBuffers(targetCol, sy, buffers);
          })
          .catch(() => {
            this.inflightMeshes.delete(jobKey);
            if (genAtDispatch !== this.generation) return;
            if (!this.columns.has(targetCol.key)) return;
            const buffers = meshPaddedSubChunk(padded);
            this.applySubChunkBuffers(targetCol, sy, buffers);
          });
      }
    }
  }

  private disposeColumn(col: ChunkMeshColumn): void {
    for (let sy = 0; sy < col.subMeshes.length; sy += 1) {
      disposeSubEntry(col.subMeshes[sy] ?? null, col.group);
      col.subMeshes[sy] = null;
    }
    this.root.remove(col.group);
  }

  public clearAll(): void {
    this.generation += 1;
    this.inflightMeshes.clear();
    for (const col of this.columns.values()) {
      this.disposeColumn(col);
    }
    this.columns.clear();
  }

  public dispose(): void {
    this.clearAll();
  }
}
