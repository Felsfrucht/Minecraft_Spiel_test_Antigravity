import { rayIntersectsAABB, type AABB } from './aabb';
import type { Vec3 } from './coords';

export interface VoxelRaycastHit {
  blockX: number;
  blockY: number;
  blockZ: number;
  faceNormal: [number, number, number];
  distance: number;
  blockId: number;
  hitPoint: Vec3;
}

export interface RaycastVoxelQuery {
  blockId: number;
  /** Local `[0..1]` selection bounding boxes within the voxel, or world-space boxes if `isWorldSpace` is true. */
  boxes: readonly AABB[];
}

export interface EntityTargetBox {
  entityId: string;
  box: AABB;
}

export interface EntityRaycastHit {
  entityId: string;
  distance: number;
  faceNormal: [number, number, number];
  hitPoint: Vec3;
}

/**
 * 3D Amanatides-Woo DDA voxel traversal from `origin` along unit vector `dir`.
 * Supports full-cube blocks and partial selection AABBs (slabs, stairs, torches, doors, fences).
 */
export function raycastVoxels(
  origin: Vec3,
  dir: Vec3,
  maxDistance: number,
  queryVoxel: (bx: number, by: number, bz: number) => RaycastVoxelQuery | null,
): VoxelRaycastHit | null {
  const dirLen = Math.hypot(dir.x, dir.y, dir.z);
  if (dirLen < 1e-9 || maxDistance <= 0) {
    return null;
  }

  const dx = dir.x / dirLen;
  const dy = dir.y / dirLen;
  const dz = dir.z / dirLen;
  const normDir: Vec3 = { x: dx, y: dy, z: dz };

  let vx = Math.floor(origin.x);
  let vy = Math.floor(origin.y);
  let vz = Math.floor(origin.z);

  const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
  const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
  const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;

  const tDeltaX = stepX !== 0 ? Math.abs(1 / dx) : Number.POSITIVE_INFINITY;
  const tDeltaY = stepY !== 0 ? Math.abs(1 / dy) : Number.POSITIVE_INFINITY;
  const tDeltaZ = stepZ !== 0 ? Math.abs(1 / dz) : Number.POSITIVE_INFINITY;

  const fracX = origin.x - vx;
  const fracY = origin.y - vy;
  const fracZ = origin.z - vz;

  let tMaxX =
    stepX > 0
      ? (1 - fracX) * tDeltaX
      : stepX < 0
        ? fracX * tDeltaX
        : Number.POSITIVE_INFINITY;
  let tMaxY =
    stepY > 0
      ? (1 - fracY) * tDeltaY
      : stepY < 0
        ? fracY * tDeltaY
        : Number.POSITIVE_INFINITY;
  let tMaxZ =
    stepZ > 0
      ? (1 - fracZ) * tDeltaZ
      : stepZ < 0
        ? fracZ * tDeltaZ
        : Number.POSITIVE_INFINITY;

  let entryNormal: [number, number, number] = [0, 0, 0];
  const maxIterations = Math.ceil(maxDistance * 3) + 16;

  for (let iter = 0; iter < maxIterations; iter += 1) {
    const cell = queryVoxel(vx, vy, vz);
    if (cell !== null && cell.blockId !== 0 && cell.boxes.length > 0) {
      let bestHit: VoxelRaycastHit | null = null;
      for (let i = 0; i < cell.boxes.length; i += 1) {
        const localBox = cell.boxes[i]!;
        const worldBox: AABB = {
          minX: vx + localBox.minX,
          minY: vy + localBox.minY,
          minZ: vz + localBox.minZ,
          maxX: vx + localBox.maxX,
          maxY: vy + localBox.maxY,
          maxZ: vz + localBox.maxZ,
        };
        const boxHit = rayIntersectsAABB(origin, normDir, maxDistance, worldBox);
        if (boxHit !== null) {
          const hitNormal =
            boxHit.distance === 0 && (entryNormal[0] !== 0 || entryNormal[1] !== 0 || entryNormal[2] !== 0)
              ? entryNormal
              : boxHit.faceNormal;
          if (bestHit === null || boxHit.distance < bestHit.distance) {
            bestHit = {
              blockX: vx,
              blockY: vy,
              blockZ: vz,
              faceNormal: hitNormal,
              distance: boxHit.distance,
              blockId: cell.blockId,
              hitPoint: {
                x: origin.x + dx * boxHit.distance,
                y: origin.y + dy * boxHit.distance,
                z: origin.z + dz * boxHit.distance,
              },
            };
          }
        }
      }
      if (bestHit !== null) {
        return bestHit;
      }
    }

    if (tMaxX <= tMaxY && tMaxX <= tMaxZ) {
      if (tMaxX > maxDistance) {
        break;
      }
      vx += stepX;
      tMaxX += tDeltaX;
      entryNormal = [-stepX, 0, 0];
    } else if (tMaxY <= tMaxZ) {
      if (tMaxY > maxDistance) {
        break;
      }
      vy += stepY;
      tMaxY += tDeltaY;
      entryNormal = [0, -stepY, 0];
    } else {
      if (tMaxZ > maxDistance) {
        break;
      }
      vz += stepZ;
      tMaxZ += tDeltaZ;
      entryNormal = [0, 0, -stepZ];
    }
  }

  return null;
}

/**
 * Ray-vs-AABB intersection across candidate entities within `maxDistance` (default 3.0 reach).
 */
export function raycastEntities(
  origin: Vec3,
  dir: Vec3,
  maxDistance: number,
  entities: readonly EntityTargetBox[],
): EntityRaycastHit | null {
  const dirLen = Math.hypot(dir.x, dir.y, dir.z);
  if (dirLen < 1e-9 || maxDistance <= 0) {
    return null;
  }

  const normDir: Vec3 = {
    x: dir.x / dirLen,
    y: dir.y / dirLen,
    z: dir.z / dirLen,
  };

  let best: EntityRaycastHit | null = null;
  for (let i = 0; i < entities.length; i += 1) {
    const entity = entities[i]!;
    const hit = rayIntersectsAABB(origin, normDir, maxDistance, entity.box);
    if (hit !== null && (best === null || hit.distance < best.distance)) {
      best = {
        entityId: entity.entityId,
        distance: hit.distance,
        faceNormal: hit.faceNormal,
        hitPoint: {
          x: origin.x + normDir.x * hit.distance,
          y: origin.y + normDir.y * hit.distance,
          z: origin.z + normDir.z * hit.distance,
        },
      };
    }
  }

  return best;
}
