import type { AABB } from '../math/aabb';
import {
  MAX_Y,
  MIN_Y,
  SUB_CHUNK_COUNT,
  chunkKey,
  columnCoordsToIndex,
  isValidBlockY,
  isWithinWorldBorder,
  localCoordsToIndex,
  worldToChunkCoord,
  worldToLocalCoord,
  worldYToLocalY,
  worldYToSubChunkIndex,
  type DimensionId,
} from '../math/coords';
import { getBiomeByNumericId, type BiomeId } from '../registry/biomes';
import {
  getBlockCollisionBoxes,
  getBlockEmission,
  getBlockOpacity,
  getBlockSelectionBoxes,
  type BlockStateId,
} from '../registry/blocks';
import {
  blockEntityKey,
  getChunkBlock,
  getOrCreateSubChunk,
  packLight,
  recomputeColumnHeight,
  setChunkBlockRaw,
  unpackBlockLight,
  unpackSkyLight,
  type BlockEntityData,
  type ChunkColumnData,
} from './chunk';

const CARDINAL_OFFSETS: readonly (readonly [number, number, number])[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

export type BlockChangedListener = (
  x: number,
  y: number,
  z: number,
  prevState: BlockStateId,
  nextState: BlockStateId,
  dimension: DimensionId,
) => void;

export class WorldStore {
  private readonly chunks = new Map<string, ChunkColumnData>();
  private onBlockChanged: BlockChangedListener | null = null;

  public setOnBlockChanged(listener: BlockChangedListener | null): void {
    this.onBlockChanged = listener;
  }

  public getChunk(
    cx: number,
    cz: number,
    dimension: DimensionId = 'overworld',
  ): ChunkColumnData | undefined {
    return this.chunks.get(chunkKey(cx, cz, dimension));
  }

  public setChunk(chunk: ChunkColumnData): void {
    this.chunks.set(chunkKey(chunk.cx, chunk.cz, chunk.dimension), chunk);
    this.markAdjacentChunkBordersDirty(chunk.cx, chunk.cz, chunk.dimension);
  }

  public unloadChunk(
    cx: number,
    cz: number,
    dimension: DimensionId = 'overworld',
  ): boolean {
    return this.chunks.delete(chunkKey(cx, cz, dimension));
  }

  public hasChunk(
    cx: number,
    cz: number,
    dimension: DimensionId = 'overworld',
  ): boolean {
    return this.chunks.has(chunkKey(cx, cz, dimension));
  }

  public getLoadedChunkKeys(dimension?: DimensionId): string[] {
    if (!dimension) {
      return [...this.chunks.keys()];
    }
    const keys: string[] = [];
    for (const [key, chunk] of this.chunks.entries()) {
      if (chunk.dimension === dimension) {
        keys.push(key);
      }
    }
    return keys;
  }

  public getLoadedChunks(dimension?: DimensionId): ChunkColumnData[] {
    if (!dimension) {
      return [...this.chunks.values()];
    }
    const list: ChunkColumnData[] = [];
    for (const chunk of this.chunks.values()) {
      if (chunk.dimension === dimension) {
        list.push(chunk);
      }
    }
    return list;
  }

  public getBlock(
    x: number,
    y: number,
    z: number,
    dimension: DimensionId = 'overworld',
  ): BlockStateId {
    const bx = Math.floor(x);
    const by = Math.floor(y);
    const bz = Math.floor(z);
    if (!isValidBlockY(by) || !isWithinWorldBorder(bx, bz)) {
      return 0;
    }
    const chunk = this.getChunk(worldToChunkCoord(bx), worldToChunkCoord(bz), dimension);
    if (!chunk) {
      return 0;
    }
    return getChunkBlock(chunk, worldToLocalCoord(bx), by, worldToLocalCoord(bz));
  }

  public setBlock(
    x: number,
    y: number,
    z: number,
    stateId: BlockStateId,
    dimension: DimensionId = 'overworld',
    markPersist = true,
  ): boolean {
    const bx = Math.floor(x);
    const by = Math.floor(y);
    const bz = Math.floor(z);
    if (!isValidBlockY(by) || !isWithinWorldBorder(bx, bz)) {
      return false;
    }

    const cx = worldToChunkCoord(bx);
    const cz = worldToChunkCoord(bz);
    const chunk = this.getChunk(cx, cz, dimension);
    if (!chunk) {
      return false;
    }

    const lx = worldToLocalCoord(bx);
    const lz = worldToLocalCoord(bz);
    const prevState = setChunkBlockRaw(chunk, lx, by, lz, stateId);
    if (prevState === stateId) {
      return false;
    }

    if (markPersist) {
      chunk.dirtyPersist = true;
    }

    this.markVoxelAndNeighborsDirty(bx, by, bz, dimension);
    const colIdx = columnCoordsToIndex(lx, lz);
    const prevHeight = chunk.heightmap[colIdx] ?? MIN_Y - 1;
    recomputeColumnHeight(chunk, lx, lz);

    if (prevState !== stateId) {
      this.updateLightingForBlockChange(bx, by, bz, prevState, stateId, dimension, prevHeight);
    }

    // Remove stale block entity if replaced with a different base block
    const beKey = blockEntityKey(lx, by, lz);
    if (chunk.blockEntities.has(beKey) && (prevState & 0x3ff) !== (stateId & 0x3ff)) {
      chunk.blockEntities.delete(beKey);
    }

    if (this.onBlockChanged) {
      this.onBlockChanged(bx, by, bz, prevState, stateId, dimension);
    }

    return true;
  }

  public getBlockEntity(
    x: number,
    y: number,
    z: number,
    dimension: DimensionId = 'overworld',
  ): BlockEntityData | undefined {
    const bx = Math.floor(x);
    const by = Math.floor(y);
    const bz = Math.floor(z);
    if (!isValidBlockY(by) || !isWithinWorldBorder(bx, bz)) {
      return undefined;
    }
    const chunk = this.getChunk(worldToChunkCoord(bx), worldToChunkCoord(bz), dimension);
    if (!chunk) {
      return undefined;
    }
    return chunk.blockEntities.get(
      blockEntityKey(worldToLocalCoord(bx), by, worldToLocalCoord(bz)),
    );
  }

  public setBlockEntity(
    entity: BlockEntityData,
    dimension: DimensionId = 'overworld',
  ): void {
    const bx = Math.floor(entity.x);
    const by = Math.floor(entity.y);
    const bz = Math.floor(entity.z);
    if (!isValidBlockY(by) || !isWithinWorldBorder(bx, bz)) {
      return;
    }
    const chunk = this.getChunk(worldToChunkCoord(bx), worldToChunkCoord(bz), dimension);
    if (!chunk) {
      return;
    }
    chunk.blockEntities.set(
      blockEntityKey(worldToLocalCoord(bx), by, worldToLocalCoord(bz)),
      entity,
    );
    chunk.dirtyPersist = true;
  }

  public getBiome(
    x: number,
    z: number,
    dimension: DimensionId = 'overworld',
  ): BiomeId {
    const bx = Math.floor(x);
    const bz = Math.floor(z);
    if (!isWithinWorldBorder(bx, bz)) {
      return 'plains';
    }
    const chunk = this.getChunk(worldToChunkCoord(bx), worldToChunkCoord(bz), dimension);
    if (!chunk) {
      return 'plains';
    }
    const numeric = chunk.biomes[columnCoordsToIndex(worldToLocalCoord(bx), worldToLocalCoord(bz))] ?? 0;
    return getBiomeByNumericId(numeric).id;
  }

  public getSkyLight(
    x: number,
    y: number,
    z: number,
    dimension: DimensionId = 'overworld',
  ): number {
    const bx = Math.floor(x);
    const by = Math.floor(y);
    const bz = Math.floor(z);
    if (by > MAX_Y) {
      return dimension === 'overworld' ? 15 : 0;
    }
    if (by < MIN_Y || !isWithinWorldBorder(bx, bz)) {
      return 0;
    }
    const chunk = this.getChunk(worldToChunkCoord(bx), worldToChunkCoord(bz), dimension);
    if (!chunk) {
      return dimension === 'overworld' ? 15 : 0;
    }
    const lx = worldToLocalCoord(bx);
    const lz = worldToLocalCoord(bz);
    const sy = worldYToSubChunkIndex(by);
    const sub = chunk.subChunks[sy];
    if (!sub) {
      if (dimension !== 'overworld') {
        return 0;
      }
      return by > (chunk.heightmap[columnCoordsToIndex(lx, lz)] ?? MIN_Y - 1) ? 15 : 0;
    }
    const ly = worldYToLocalY(by);
    return unpackSkyLight(sub.light[localCoordsToIndex(lx, ly, lz)] ?? 0);
  }

  public getBlockLight(
    x: number,
    y: number,
    z: number,
    dimension: DimensionId = 'overworld',
  ): number {
    const bx = Math.floor(x);
    const by = Math.floor(y);
    const bz = Math.floor(z);
    if (!isValidBlockY(by) || !isWithinWorldBorder(bx, bz)) {
      return 0;
    }
    const chunk = this.getChunk(worldToChunkCoord(bx), worldToChunkCoord(bz), dimension);
    if (!chunk) {
      return 0;
    }
    const sy = worldYToSubChunkIndex(by);
    const sub = chunk.subChunks[sy];
    if (!sub) {
      return 0;
    }
    const lx = worldToLocalCoord(bx);
    const lz = worldToLocalCoord(bz);
    const ly = worldYToLocalY(by);
    return unpackBlockLight(sub.light[localCoordsToIndex(lx, ly, lz)] ?? 0);
  }

  public setSkyLight(
    x: number,
    y: number,
    z: number,
    level: number,
    dimension: DimensionId = 'overworld',
  ): void {
    const bx = Math.floor(x);
    const by = Math.floor(y);
    const bz = Math.floor(z);
    if (!isValidBlockY(by) || !isWithinWorldBorder(bx, bz)) {
      return;
    }
    const chunk = this.getChunk(worldToChunkCoord(bx), worldToChunkCoord(bz), dimension);
    if (!chunk) {
      return;
    }
    const clamped = Math.max(0, Math.min(15, level | 0));
    const sy = worldYToSubChunkIndex(by);
    const lx = worldToLocalCoord(bx);
    const lz = worldToLocalCoord(bz);
    const sub =
      chunk.subChunks[sy] ??
      (clamped > 0 && by <= (chunk.heightmap[columnCoordsToIndex(lx, lz)] ?? MIN_Y - 1)
        ? getOrCreateSubChunk(chunk, sy)
        : null);
    if (!sub) {
      return;
    }
    const idx = localCoordsToIndex(lx, worldYToLocalY(by), lz);
    const prev = sub.light[idx] ?? 0;
    const next = packLight(clamped, unpackBlockLight(prev));
    if (prev !== next) {
      sub.light[idx] = next;
      chunk.dirtyMeshMask |= 1 << sy;
    }
  }

  public setBlockLight(
    x: number,
    y: number,
    z: number,
    level: number,
    dimension: DimensionId = 'overworld',
  ): void {
    const bx = Math.floor(x);
    const by = Math.floor(y);
    const bz = Math.floor(z);
    if (!isValidBlockY(by) || !isWithinWorldBorder(bx, bz)) {
      return;
    }
    const chunk = this.getChunk(worldToChunkCoord(bx), worldToChunkCoord(bz), dimension);
    if (!chunk) {
      return;
    }
    const clamped = Math.max(0, Math.min(15, level | 0));
    const sy = worldYToSubChunkIndex(by);
    const sub = chunk.subChunks[sy] ?? (clamped > 0 ? getOrCreateSubChunk(chunk, sy) : null);
    if (!sub) {
      return;
    }
    const lx = worldToLocalCoord(bx);
    const lz = worldToLocalCoord(bz);
    const idx = localCoordsToIndex(lx, worldYToLocalY(by), lz);
    const prev = sub.light[idx] ?? 0;
    const next = packLight(unpackSkyLight(prev), clamped);
    if (prev !== next) {
      sub.light[idx] = next;
      chunk.dirtyMeshMask |= 1 << sy;
    }
  }

  public getBlockCollisionBoxes(
    x: number,
    y: number,
    z: number,
    dimension: DimensionId = 'overworld',
  ): AABB[] {
    const bx = Math.floor(x);
    const by = Math.floor(y);
    const bz = Math.floor(z);
    const stateId = this.getBlock(bx, by, bz, dimension);
    if (stateId === 0) {
      return [];
    }
    const localBoxes = getBlockCollisionBoxes(stateId);
    if (localBoxes.length === 0) {
      return [];
    }
    const out: AABB[] = [];
    for (let i = 0; i < localBoxes.length; i += 1) {
      const b = localBoxes[i]!;
      out.push({
        minX: bx + b.minX,
        minY: by + b.minY,
        minZ: bz + b.minZ,
        maxX: bx + b.maxX,
        maxY: by + b.maxY,
        maxZ: bz + b.maxZ,
      });
    }
    return out;
  }

  public getBlockSelectionBoxes(
    x: number,
    y: number,
    z: number,
    dimension: DimensionId = 'overworld',
  ): readonly AABB[] {
    const stateId = this.getBlock(x, y, z, dimension);
    if (stateId === 0) {
      return [];
    }
    return getBlockSelectionBoxes(stateId);
  }

  public collectCollisionBoxesInRegion(
    region: AABB,
    dimension: DimensionId = 'overworld',
  ): AABB[] {
    const minX = Math.floor(region.minX) - 1;
    const maxX = Math.floor(region.maxX) + 1;
    // Subtract 1 below minY to capture tall collision boxes like 1.5-block fences/walls.
    const minY = Math.max(MIN_Y, Math.floor(region.minY) - 1);
    const maxY = Math.min(MAX_Y, Math.floor(region.maxY) + 1);
    const minZ = Math.floor(region.minZ) - 1;
    const maxZ = Math.floor(region.maxZ) + 1;

    const boxes: AABB[] = [];
    for (let y = minY; y <= maxY; y += 1) {
      for (let z = minZ; z <= maxZ; z += 1) {
        for (let x = minX; x <= maxX; x += 1) {
          const stateId = this.getBlock(x, y, z, dimension);
          if (stateId === 0) {
            continue;
          }
          const localBoxes = getBlockCollisionBoxes(stateId);
          for (let i = 0; i < localBoxes.length; i += 1) {
            const b = localBoxes[i]!;
            boxes.push({
              minX: x + b.minX,
              minY: y + b.minY,
              minZ: z + b.minZ,
              maxX: x + b.maxX,
              maxY: y + b.maxY,
              maxZ: z + b.maxZ,
            });
          }
        }
      }
    }
    return boxes;
  }

  private markAdjacentChunkBordersDirty(cx: number, cz: number, dimension: DimensionId): void {
    const neighbors: readonly [number, number][] = [
      [cx - 1, cz],
      [cx + 1, cz],
      [cx, cz - 1],
      [cx, cz + 1],
    ];
    const allSubMask = (1 << SUB_CHUNK_COUNT) - 1;
    for (const [nx, nz] of neighbors) {
      const nChunk = this.getChunk(nx, nz, dimension);
      if (nChunk) {
        nChunk.dirtyMeshMask |= allSubMask;
      }
    }
  }

  private markVoxelAndNeighborsDirty(
    bx: number,
    by: number,
    bz: number,
    dimension: DimensionId,
  ): void {
    const sy = worldYToSubChunkIndex(by);
    const lx = worldToLocalCoord(bx);
    const ly = worldYToLocalY(by);
    const lz = worldToLocalCoord(bz);
    const cx = worldToChunkCoord(bx);
    const cz = worldToChunkCoord(bz);

    const mark = (tcx: number, tcz: number, tsy: number): void => {
      if (tsy < 0 || tsy >= SUB_CHUNK_COUNT) {
        return;
      }
      const chunk = this.getChunk(tcx, tcz, dimension);
      if (chunk) {
        chunk.dirtyMeshMask |= 1 << tsy;
      }
    };

    mark(cx, cz, sy);
    if (ly === 0) mark(cx, cz, sy - 1);
    if (ly === 15) mark(cx, cz, sy + 1);
    if (lx === 0) mark(cx - 1, cz, sy);
    if (lx === 15) mark(cx + 1, cz, sy);
    if (lz === 0) mark(cx, cz - 1, sy);
    if (lz === 15) mark(cx, cz + 1, sy);
  }

  private updateLightingForBlockChange(
    bx: number,
    by: number,
    bz: number,
    prevState: BlockStateId,
    nextState: BlockStateId,
    dimension: DimensionId,
    prevHeight = MIN_Y - 1,
  ): void {
    // 1. Blocklight update
    const prevEmission = getBlockEmission(prevState);
    const nextEmission = getBlockEmission(nextState);
    const prevOpacity = getBlockOpacity(prevState);
    const nextOpacity = getBlockOpacity(nextState);

    const oldBlockLight = this.getBlockLight(bx, by, bz, dimension);
    if (nextEmission > 0 || prevEmission > 0 || prevOpacity !== nextOpacity) {
      const relightQueue: number[] = [];
      const darkQueue: number[] = [];

      if (oldBlockLight > 0 && (nextEmission < oldBlockLight || nextOpacity > prevOpacity)) {
        this.setBlockLight(bx, by, bz, 0, dimension);
        darkQueue.push(bx, by, bz, oldBlockLight);
      }
      if (nextEmission > 0) {
        this.setBlockLight(bx, by, bz, nextEmission, dimension);
        relightQueue.push(bx, by, bz, nextEmission);
      }
      if (nextOpacity < prevOpacity && oldBlockLight === 0) {
        for (const [ox, oy, oz] of CARDINAL_OFFSETS) {
          const nx = bx + ox;
          const ny = by + oy;
          const nz = bz + oz;
          if (!isValidBlockY(ny) || !isWithinWorldBorder(nx, nz)) continue;
          const nLight = this.getBlockLight(nx, ny, nz, dimension);
          if (nLight > 1) {
            relightQueue.push(nx, ny, nz, nLight);
          }
        }
      }

      this.runDarkBfs(darkQueue, relightQueue, false, dimension);
      this.runLightBfs(relightQueue, false, dimension);
    }

    // 2. Skylight update (Overworld)
    if (dimension === 'overworld' && prevOpacity !== nextOpacity) {
      this.recomputeSkyColumnWithBfs(bx, bz, dimension, prevHeight);
    }
  }

  private recomputeSkyColumnWithBfs(
    bx: number,
    bz: number,
    dimension: DimensionId,
    prevHeight = MIN_Y - 1,
  ): void {
    const chunk = this.getChunk(worldToChunkCoord(bx), worldToChunkCoord(bz), dimension);
    if (!chunk) {
      return;
    }
    const lx = worldToLocalCoord(bx);
    const lz = worldToLocalCoord(bz);
    const colIdx = columnCoordsToIndex(lx, lz);
    const newHeight = chunk.heightmap[colIdx] ?? MIN_Y - 1;
    const startY = Math.min(MAX_Y, Math.max(prevHeight, newHeight) + 1);

    const skyAddQueue: number[] = [];
    const skyDarkQueue: number[] = [];

    let sky = 15;
    let minChangedY = MAX_Y;
    for (let y = startY; y >= MIN_Y; y -= 1) {
      const sy = worldYToSubChunkIndex(y);
      const sub = chunk.subChunks[sy];
      if (!sub && sky === 15 && y > prevHeight) {
        continue;
      }
      const ly = worldYToLocalY(y);
      const idx = localCoordsToIndex(lx, ly, lz);
      const stateId = sub ? (sub.blocks[idx] ?? 0) : 0;
      const opacity = stateId === 0 ? 0 : getBlockOpacity(stateId);
      if (opacity > 0) {
        sky = Math.max(0, sky - opacity);
      }

      const prevSky = sub ? unpackSkyLight(sub.light[idx] ?? 0) : y > prevHeight ? 15 : 0;
      if (sky > prevSky) {
        this.setSkyLight(bx, y, bz, sky, dimension);
        skyAddQueue.push(bx, y, bz, sky);
        if (y < minChangedY) minChangedY = y;
      } else if (sky < prevSky) {
        this.setSkyLight(bx, y, bz, 0, dimension);
        skyDarkQueue.push(bx, y, bz, prevSky);
        if (sky > 0) {
          this.setSkyLight(bx, y, bz, sky, dimension);
          skyAddQueue.push(bx, y, bz, sky);
        }
        if (y < minChangedY) minChangedY = y;
      }
    }

    const touchedCols = new Map<string, number>();
    this.runDarkBfs(skyDarkQueue, skyAddQueue, true, dimension, touchedCols);

    // Re-seed direct vertical skylight for neighbor columns darkened below translucent blocks (e.g. leaves, ice)
    for (const [colKey, lowestY] of touchedCols.entries()) {
      const comma = colKey.indexOf(',');
      const tx = Number(colKey.slice(0, comma));
      const tz = Number(colKey.slice(comma + 1));
      const tChunk = this.getChunk(worldToChunkCoord(tx), worldToChunkCoord(tz), dimension);
      if (!tChunk) continue;
      const tlx = worldToLocalCoord(tx);
      const tlz = worldToLocalCoord(tz);
      const tHeight = tChunk.heightmap[columnCoordsToIndex(tlx, tlz)] ?? MIN_Y - 1;
      if (tHeight < lowestY) continue;

      let directSky = 15;
      for (let y = tHeight; y >= lowestY; y -= 1) {
        const sub = tChunk.subChunks[worldYToSubChunkIndex(y)];
        const stateId = sub ? (sub.blocks[localCoordsToIndex(tlx, worldYToLocalY(y), tlz)] ?? 0) : 0;
        if (stateId !== 0) {
          const op = getBlockOpacity(stateId);
          if (op > 0) {
            directSky = Math.max(0, directSky - op);
            if (directSky === 0) break;
          }
        }
        const curSky = this.getSkyLight(tx, y, tz, dimension);
        if (directSky > curSky) {
          this.setSkyLight(tx, y, tz, directSky, dimension);
          skyAddQueue.push(tx, y, tz, directSky);
        }
      }
    }

    // Pull lateral skylight from neighboring columns for darkened/opened air or translucent voxels
    for (let y = startY; y >= MIN_Y; y -= 1) {
      const sy = worldYToSubChunkIndex(y);
      const sub = chunk.subChunks[sy];
      if (!sub && y > newHeight) continue;
      const curSky = sub
        ? unpackSkyLight(sub.light[localCoordsToIndex(lx, worldYToLocalY(y), lz)] ?? 0)
        : y > newHeight
          ? 15
          : 0;
      if (curSky >= 14) continue;
      const stateId = sub ? (sub.blocks[localCoordsToIndex(lx, worldYToLocalY(y), lz)] ?? 0) : 0;
      if (stateId !== 0 && getBlockOpacity(stateId) >= 15) continue;

      for (const [ox, , oz] of CARDINAL_OFFSETS) {
        if (ox === 0 && oz === 0) continue;
        const nx = bx + ox;
        const nz = bz + oz;
        if (!isWithinWorldBorder(nx, nz)) continue;
        const nSky = this.getSkyLight(nx, y, nz, dimension);
        if (nSky > curSky + 1) {
          skyAddQueue.push(nx, y, nz, nSky);
        }
      }
    }

    this.runLightBfs(skyAddQueue, true, dimension);
  }

  private runDarkBfs(
    darkQueue: number[],
    relightQueue: number[],
    isSky: boolean,
    dimension: DimensionId,
    touchedSkyCols?: Map<string, number>,
  ): void {
    let cachedCx = Number.NaN;
    let cachedCz = Number.NaN;
    let cachedChunk: ChunkColumnData | undefined;

    const getChunkCached = (cx: number, cz: number): ChunkColumnData | undefined => {
      if (cx === cachedCx && cz === cachedCz) {
        return cachedChunk;
      }
      cachedCx = cx;
      cachedCz = cz;
      cachedChunk = this.getChunk(cx, cz, dimension);
      return cachedChunk;
    };

    let head = 0;
    while (head < darkQueue.length) {
      const cx0 = darkQueue[head++]!;
      const cy0 = darkQueue[head++]!;
      const cz0 = darkQueue[head++]!;
      const curLevel = darkQueue[head++]!;

      for (let dir = 0; dir < 6; dir += 1) {
        const off = CARDINAL_OFFSETS[dir]!;
        const nx = cx0 + off[0];
        const ny = cy0 + off[1];
        const nz = cz0 + off[2];
        if (!isValidBlockY(ny) || !isWithinWorldBorder(nx, nz)) continue;

        const ncx = worldToChunkCoord(nx);
        const ncz = worldToChunkCoord(nz);
        const nChunk = getChunkCached(ncx, ncz);
        if (!nChunk) continue;

        const nlx = worldToLocalCoord(nx);
        const nlz = worldToLocalCoord(nz);
        const nsy = worldYToSubChunkIndex(ny);
        const nSub = nChunk.subChunks[nsy];

        let nLevel: number;
        if (isSky) {
          if (!nSub) {
            const h = nChunk.heightmap[columnCoordsToIndex(nlx, nlz)] ?? MIN_Y - 1;
            nLevel = ny > h ? 15 : 0;
          } else {
            nLevel = unpackSkyLight(nSub.light[localCoordsToIndex(nlx, worldYToLocalY(ny), nlz)] ?? 0);
          }
        } else {
          nLevel = nSub
            ? unpackBlockLight(nSub.light[localCoordsToIndex(nlx, worldYToLocalY(ny), nlz)] ?? 0)
            : 0;
        }

        if (nLevel === 0) continue;

        if (nLevel < curLevel) {
          if (isSky) {
            if (nSub) {
              const idx = localCoordsToIndex(nlx, worldYToLocalY(ny), nlz);
              const prev = nSub.light[idx] ?? 0;
              const next = packLight(0, unpackBlockLight(prev));
              if (prev !== next) {
                nSub.light[idx] = next;
                nChunk.dirtyMeshMask |= 1 << nsy;
              }
            }
            if (touchedSkyCols) {
              const colH = nChunk.heightmap[columnCoordsToIndex(nlx, nlz)] ?? MIN_Y - 1;
              if (ny <= colH) {
                const key = `${nx},${nz}`;
                const prevLow = touchedSkyCols.get(key);
                if (prevLow === undefined || ny < prevLow) {
                  touchedSkyCols.set(key, ny);
                }
              }
            }
          } else if (nSub) {
            const idx = localCoordsToIndex(nlx, worldYToLocalY(ny), nlz);
            const prev = nSub.light[idx] ?? 0;
            const next = packLight(unpackSkyLight(prev), 0);
            if (prev !== next) {
              nSub.light[idx] = next;
              nChunk.dirtyMeshMask |= 1 << nsy;
            }
          }
          darkQueue.push(nx, ny, nz, nLevel);
        } else {
          relightQueue.push(nx, ny, nz, nLevel);
        }

        if (!isSky && nSub) {
          const blockId = nSub.blocks[localCoordsToIndex(nlx, worldYToLocalY(ny), nlz)] ?? 0;
          if (blockId !== 0) {
            const nEmit = getBlockEmission(blockId);
            if (nEmit > 0) {
              relightQueue.push(nx, ny, nz, nEmit);
            }
          }
        }
      }
    }
  }

  private runLightBfs(
    queue: number[],
    isSky: boolean,
    dimension: DimensionId,
  ): void {
    let cachedCx = Number.NaN;
    let cachedCz = Number.NaN;
    let cachedChunk: ChunkColumnData | undefined;

    const getChunkCached = (cx: number, cz: number): ChunkColumnData | undefined => {
      if (cx === cachedCx && cz === cachedCz) {
        return cachedChunk;
      }
      cachedCx = cx;
      cachedCz = cz;
      cachedChunk = this.getChunk(cx, cz, dimension);
      return cachedChunk;
    };

    let head = 0;
    while (head < queue.length) {
      const cx0 = queue[head++]!;
      const cy0 = queue[head++]!;
      const cz0 = queue[head++]!;
      const curLevel = queue[head++]!;
      if (curLevel <= 1) continue;

      for (let dir = 0; dir < 6; dir += 1) {
        const off = CARDINAL_OFFSETS[dir]!;
        const nx = cx0 + off[0];
        const ny = cy0 + off[1];
        const nz = cz0 + off[2];
        if (!isValidBlockY(ny) || !isWithinWorldBorder(nx, nz)) continue;

        const ncx = worldToChunkCoord(nx);
        const ncz = worldToChunkCoord(nz);
        const nChunk = getChunkCached(ncx, ncz);
        if (!nChunk) continue;

        const nlx = worldToLocalCoord(nx);
        const nlz = worldToLocalCoord(nz);
        const nly = worldYToLocalY(ny);
        const nsy = worldYToSubChunkIndex(ny);
        const nIdx = localCoordsToIndex(nlx, nly, nlz);
        let nSub = nChunk.subChunks[nsy];

        const targetBlock = nSub ? (nSub.blocks[nIdx] ?? 0) : 0;
        const opacity = targetBlock === 0 ? 0 : getBlockOpacity(targetBlock);
        const stepCost = Math.max(1, opacity);
        const nextLevel = curLevel - stepCost;
        if (nextLevel <= 0) continue;

        let currentLevel: number;
        if (isSky) {
          if (!nSub) {
            const h = nChunk.heightmap[columnCoordsToIndex(nlx, nlz)] ?? MIN_Y - 1;
            currentLevel = ny > h ? 15 : 0;
          } else {
            currentLevel = unpackSkyLight(nSub.light[nIdx] ?? 0);
          }
        } else {
          currentLevel = nSub ? unpackBlockLight(nSub.light[nIdx] ?? 0) : 0;
        }

        if (nextLevel > currentLevel) {
          if (!nSub) {
            if (isSky && ny > (nChunk.heightmap[columnCoordsToIndex(nlx, nlz)] ?? MIN_Y - 1)) {
              continue;
            }
            nSub = getOrCreateSubChunk(nChunk, nsy);
          }
          const prev = nSub.light[nIdx] ?? 0;
          const next = isSky
            ? packLight(nextLevel, unpackBlockLight(prev))
            : packLight(unpackSkyLight(prev), nextLevel);
          if (prev !== next) {
            nSub.light[nIdx] = next;
            nChunk.dirtyMeshMask |= 1 << nsy;
          }
          queue.push(nx, ny, nz, nextLevel);
        }
      }
    }
  }
}
