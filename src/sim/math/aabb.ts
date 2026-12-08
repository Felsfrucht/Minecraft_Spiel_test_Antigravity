import type { Vec3 } from './coords';

export interface AABB {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

export const COLLISION_EPSILON = 1e-7;

export function createBoxFromBottomCenter(
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
): AABB {
  const halfW = width * 0.5;
  return {
    minX: x - halfW,
    minY: y,
    minZ: z - halfW,
    maxX: x + halfW,
    maxY: y + height,
    maxZ: z + halfW,
  };
}

export function translateBox(box: AABB, dx: number, dy: number, dz: number): AABB {
  return {
    minX: box.minX + dx,
    minY: box.minY + dy,
    minZ: box.minZ + dz,
    maxX: box.maxX + dx,
    maxY: box.maxY + dy,
    maxZ: box.maxZ + dz,
  };
}

export function expandBox(box: AABB, dx: number, dy: number, dz: number): AABB {
  return {
    minX: dx < 0 ? box.minX + dx : box.minX,
    minY: dy < 0 ? box.minY + dy : box.minY,
    minZ: dz < 0 ? box.minZ + dz : box.minZ,
    maxX: dx > 0 ? box.maxX + dx : box.maxX,
    maxY: dy > 0 ? box.maxY + dy : box.maxY,
    maxZ: dz > 0 ? box.maxZ + dz : box.maxZ,
  };
}

export function boxesOverlap(a: AABB, b: AABB, tolerance = 0): boolean {
  return (
    a.maxX > b.minX + tolerance &&
    a.minX < b.maxX - tolerance &&
    a.maxY > b.minY + tolerance &&
    a.minY < b.maxY - tolerance &&
    a.maxZ > b.minZ + tolerance &&
    a.minZ < b.maxZ - tolerance
  );
}

/**
 * Resolves single-axis swept motion of `mover` against static obstacle boxes.
 */
export function resolveAxisMove(
  mover: AABB,
  obstacles: readonly AABB[],
  delta: number,
  axis: 'x' | 'y' | 'z',
): { resolvedDelta: number; collided: boolean } {
  if (Math.abs(delta) < COLLISION_EPSILON) {
    return { resolvedDelta: 0, collided: false };
  }

  let resolved = delta;
  let collided = false;

  if (axis === 'x') {
    for (let i = 0; i < obstacles.length; i += 1) {
      const obs = obstacles[i]!;
      if (
        mover.maxY <= obs.minY + COLLISION_EPSILON ||
        mover.minY >= obs.maxY - COLLISION_EPSILON ||
        mover.maxZ <= obs.minZ + COLLISION_EPSILON ||
        mover.minZ >= obs.maxZ - COLLISION_EPSILON
      ) {
        continue;
      }
      if (resolved > 0 && mover.maxX <= obs.minX + COLLISION_EPSILON) {
        const clip = Math.max(0, obs.minX - mover.maxX);
        if (clip < resolved) {
          resolved = clip;
          collided = true;
        }
      } else if (resolved < 0 && mover.minX >= obs.maxX - COLLISION_EPSILON) {
        const clip = Math.min(0, obs.maxX - mover.minX);
        if (clip > resolved) {
          resolved = clip;
          collided = true;
        }
      }
    }
  } else if (axis === 'y') {
    for (let i = 0; i < obstacles.length; i += 1) {
      const obs = obstacles[i]!;
      if (
        mover.maxX <= obs.minX + COLLISION_EPSILON ||
        mover.minX >= obs.maxX - COLLISION_EPSILON ||
        mover.maxZ <= obs.minZ + COLLISION_EPSILON ||
        mover.minZ >= obs.maxZ - COLLISION_EPSILON
      ) {
        continue;
      }
      if (resolved > 0 && mover.maxY <= obs.minY + COLLISION_EPSILON) {
        const clip = Math.max(0, obs.minY - mover.maxY);
        if (clip < resolved) {
          resolved = clip;
          collided = true;
        }
      } else if (resolved < 0 && mover.minY >= obs.maxY - COLLISION_EPSILON) {
        const clip = Math.min(0, obs.maxY - mover.minY);
        if (clip > resolved) {
          resolved = clip;
          collided = true;
        }
      }
    }
  } else {
    for (let i = 0; i < obstacles.length; i += 1) {
      const obs = obstacles[i]!;
      if (
        mover.maxX <= obs.minX + COLLISION_EPSILON ||
        mover.minX >= obs.maxX - COLLISION_EPSILON ||
        mover.maxY <= obs.minY + COLLISION_EPSILON ||
        mover.minY >= obs.maxY - COLLISION_EPSILON
      ) {
        continue;
      }
      if (resolved > 0 && mover.maxZ <= obs.minZ + COLLISION_EPSILON) {
        const clip = Math.max(0, obs.minZ - mover.maxZ);
        if (clip < resolved) {
          resolved = clip;
          collided = true;
        }
      } else if (resolved < 0 && mover.minZ >= obs.maxZ - COLLISION_EPSILON) {
        const clip = Math.min(0, obs.maxZ - mover.minZ);
        if (clip > resolved) {
          resolved = clip;
          collided = true;
        }
      }
    }
  }

  return { resolvedDelta: resolved, collided };
}

export interface MoveResolutionResult {
  dx: number;
  dy: number;
  dz: number;
  hitX: boolean;
  hitY: boolean;
  hitZ: boolean;
  steppedUp: boolean;
}

/**
 * Axis-separated AABB collision resolution with Minecraft-style `stepHeight` (e.g. `0.5` for slabs/stairs).
 */
export function moveBoxWithStepUp(
  box: AABB,
  dx: number,
  dy: number,
  dz: number,
  onGround: boolean,
  stepHeight: number,
  collectObstacles: (region: AABB) => readonly AABB[],
): MoveResolutionResult {
  let queryRegion = expandBox(box, dx, dy, dz);
  if (stepHeight > 0) {
    queryRegion = {
      ...queryRegion,
      maxY: queryRegion.maxY + stepHeight,
    };
  }
  const obstacles = collectObstacles(queryRegion);

  const yRes = resolveAxisMove(box, obstacles, dy, 'y');
  const boxAfterY = translateBox(box, 0, yRes.resolvedDelta, 0);

  const xRes = resolveAxisMove(boxAfterY, obstacles, dx, 'x');
  const boxAfterYX = translateBox(boxAfterY, xRes.resolvedDelta, 0, 0);

  const zRes = resolveAxisMove(boxAfterYX, obstacles, dz, 'z');

  const blockedHorizontally =
    (Math.abs(xRes.resolvedDelta - dx) > COLLISION_EPSILON && Math.abs(dx) > COLLISION_EPSILON) ||
    (Math.abs(zRes.resolvedDelta - dz) > COLLISION_EPSILON && Math.abs(dz) > COLLISION_EPSILON);

  const canTryStep = (onGround || (dy < 0 && yRes.collided)) && blockedHorizontally && stepHeight > 0;

  if (canTryStep) {
    const upRes = resolveAxisMove(box, obstacles, stepHeight, 'y');
    if (upRes.resolvedDelta > COLLISION_EPSILON) {
      const steppedBox = translateBox(box, 0, upRes.resolvedDelta, 0);
      const stepXRes = resolveAxisMove(steppedBox, obstacles, dx, 'x');
      const steppedBoxX = translateBox(steppedBox, stepXRes.resolvedDelta, 0, 0);
      const stepZRes = resolveAxisMove(steppedBoxX, obstacles, dz, 'z');
      const steppedBoxXZ = translateBox(steppedBoxX, 0, 0, stepZRes.resolvedDelta);

      const downDelta = -upRes.resolvedDelta + yRes.resolvedDelta;
      const downRes = resolveAxisMove(steppedBoxXZ, obstacles, downDelta, 'y');

      const normalDistSq = xRes.resolvedDelta * xRes.resolvedDelta + zRes.resolvedDelta * zRes.resolvedDelta;
      const steppedDistSq = stepXRes.resolvedDelta * stepXRes.resolvedDelta + stepZRes.resolvedDelta * stepZRes.resolvedDelta;

      if (steppedDistSq > normalDistSq + COLLISION_EPSILON) {
        return {
          dx: stepXRes.resolvedDelta,
          dy: upRes.resolvedDelta + downRes.resolvedDelta,
          dz: stepZRes.resolvedDelta,
          hitX: stepXRes.collided,
          hitY: downRes.collided || upRes.collided,
          hitZ: stepZRes.collided,
          steppedUp: true,
        };
      }
    }
  }

  return {
    dx: xRes.resolvedDelta,
    dy: yRes.resolvedDelta,
    dz: zRes.resolvedDelta,
    hitX: xRes.collided,
    hitY: yRes.collided,
    hitZ: zRes.collided,
    steppedUp: false,
  };
}

export interface RayAABBHit {
  distance: number;
  faceNormal: [number, number, number];
}

/**
 * Slab-method ray vs AABB intersection for entities (3.0 reach) and partial voxel boxes.
 */
export function rayIntersectsAABB(
  origin: Vec3,
  dir: Vec3,
  maxDistance: number,
  box: AABB,
): RayAABBHit | null {
  let tMin = 0;
  let tMax = maxDistance;
  let hitNormal: [number, number, number] = [0, 0, 0];

  const axes: readonly {
    o: number;
    d: number;
    min: number;
    max: number;
    negNormal: [number, number, number];
    posNormal: [number, number, number];
  }[] = [
    { o: origin.x, d: dir.x, min: box.minX, max: box.maxX, negNormal: [-1, 0, 0], posNormal: [1, 0, 0] },
    { o: origin.y, d: dir.y, min: box.minY, max: box.maxY, negNormal: [0, -1, 0], posNormal: [0, 1, 0] },
    { o: origin.z, d: dir.z, min: box.minZ, max: box.maxZ, negNormal: [0, 0, -1], posNormal: [0, 0, 1] },
  ];

  for (const axis of axes) {
    if (Math.abs(axis.d) < 1e-12) {
      if (axis.o < axis.min || axis.o > axis.max) {
        return null;
      }
      continue;
    }

    const invD = 1 / axis.d;
    let t1 = (axis.min - axis.o) * invD;
    let t2 = (axis.max - axis.o) * invD;
    let normal = axis.negNormal;

    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      normal = axis.posNormal;
    }

    if (t1 > tMin) {
      tMin = t1;
      hitNormal = normal;
    }
    if (t2 < tMax) {
      tMax = t2;
    }
    if (tMin > tMax) {
      return null;
    }
  }

  if (tMin < 0 || tMin > maxDistance) {
    return null;
  }

  return {
    distance: tMin,
    faceNormal: hitNormal,
  };
}
