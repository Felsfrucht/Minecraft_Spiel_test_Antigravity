import { describe, expect, it } from 'vitest';
import {
  boxesOverlap,
  createBoxFromBottomCenter,
  moveBoxWithStepUp,
  rayIntersectsAABB,
  resolveAxisMove,
  type AABB,
} from '../../src/sim/math/aabb';
import {
  CHUNK_COLUMN_AREA,
  MIN_Y,
  PITCH_LIMIT_RAD,
  SUB_CHUNK_COUNT,
  SUB_CHUNK_VOLUME,
  WORLD_BORDER,
  chunkKey,
  clampHorizontalToWorldBorder,
  clampPitchRad,
  columnCoordsToIndex,
  degToRad,
  getCardinalDirection,
  getHorizontalForward,
  getHorizontalRight,
  getLookDirection,
  indexToLocalCoords,
  isValidBlockY,
  isWithinWorldBorder,
  localCoordsToIndex,
  parseChunkKey,
  radToDeg,
  worldToChunkCoord,
  worldToLocalCoord,
  worldYToLocalY,
  worldYToSubChunkIndex,
  wrapYawRad,
} from '../../src/sim/math/coords';
import { SeededRng, createMulberry32, hashCoords3D, hashSeed } from '../../src/sim/math/prng';
import { raycastEntities, raycastVoxels } from '../../src/sim/math/raycast';

describe('math/prng', () => {
  it('hashes numeric and string seeds deterministically with integer string parity', () => {
    expect(hashSeed(1337)).toBe(1337);
    expect(hashSeed('1337')).toBe(1337);
    expect(hashSeed('-42')).toBe(-42);
    expect(hashSeed(-42)).toBe(-42);
    expect(hashSeed('')).toBe(0);
    expect(hashSeed(undefined)).toBe(0);
    expect(hashSeed('alpha-world')).toBe(hashSeed('alpha-world'));
    expect(hashSeed('alpha-world')).not.toBe(hashSeed('beta-world'));
  });

  it('produces identical Mulberry32 sequences in [0, 1) including seed 0', () => {
    const a = createMulberry32(0);
    const b = createMulberry32(0);
    const c = createMulberry32(42);
    const seqA = Array.from({ length: 16 }, () => a());
    const seqB = Array.from({ length: 16 }, () => b());
    const seqC = Array.from({ length: 16 }, () => c());

    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
    for (const v of seqA) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('provides SeededRng utility methods and deterministic 3D coordinate hashes', () => {
    const rng = new SeededRng('seed-test');
    for (let i = 0; i < 20; i += 1) {
      const n = rng.nextInt(3, 8);
      expect(n).toBeGreaterThanOrEqual(3);
      expect(n).toBeLessThan(8);
      const r = rng.nextRange(-2, 5);
      expect(r).toBeGreaterThanOrEqual(-2);
      expect(r).toBeLessThan(5);
    }
    expect(['a', 'b', 'c']).toContain(rng.pick(['a', 'b', 'c']));
    expect(hashCoords3D(1337, -5, 63, 12)).toBe(hashCoords3D(1337, -5, 63, 12));
    expect(hashCoords3D(1337, -5, 63, 12)).not.toBe(hashCoords3D(1337, -4, 63, 12));
  });
});

describe('math/coords', () => {
  it('maps positive and negative world coordinates to chunks, sub-chunks, and local indices', () => {
    expect(SUB_CHUNK_COUNT).toBe(24);
    expect(SUB_CHUNK_VOLUME).toBe(4096);
    expect(CHUNK_COLUMN_AREA).toBe(256);

    expect(worldToChunkCoord(0)).toBe(0);
    expect(worldToChunkCoord(15)).toBe(0);
    expect(worldToChunkCoord(16)).toBe(1);
    expect(worldToChunkCoord(-1)).toBe(-1);
    expect(worldToChunkCoord(-16)).toBe(-1);
    expect(worldToChunkCoord(-17)).toBe(-2);

    expect(worldToLocalCoord(-1)).toBe(15);
    expect(worldToLocalCoord(-16)).toBe(0);
    expect(worldToLocalCoord(17)).toBe(1);

    expect(worldYToSubChunkIndex(MIN_Y)).toBe(0);
    expect(worldYToSubChunkIndex(-49)).toBe(0);
    expect(worldYToSubChunkIndex(-48)).toBe(1);
    expect(worldYToSubChunkIndex(0)).toBe(4);
    expect(worldYToSubChunkIndex(319)).toBe(23);

    expect(worldYToLocalY(-64)).toBe(0);
    expect(worldYToLocalY(-1)).toBe(15);
    expect(worldYToLocalY(319)).toBe(15);

    const idx = localCoordsToIndex(5, 11, 9);
    expect(idx).toBe((11 << 8) | (9 << 4) | 5);
    expect(indexToLocalCoords(idx)).toEqual({ lx: 5, ly: 11, lz: 9 });
    expect(columnCoordsToIndex(7, 13)).toBe((13 << 4) | 7);

    const key = chunkKey(-3, 12, 'overworld');
    expect(key).toBe('overworld:-3,12');
    expect(parseChunkKey(key)).toEqual({ dimension: 'overworld', cx: -3, cz: 12 });
  });

  it('enforces build height bounds (-64..319) and world border (±30,000,000)', () => {
    expect(isValidBlockY(-64)).toBe(true);
    expect(isValidBlockY(319)).toBe(true);
    expect(isValidBlockY(-65)).toBe(false);
    expect(isValidBlockY(320)).toBe(false);
    expect(isValidBlockY(12.5)).toBe(false);

    expect(isWithinWorldBorder(WORLD_BORDER, -WORLD_BORDER)).toBe(true);
    expect(isWithinWorldBorder(WORLD_BORDER + 1, 0)).toBe(false);
    expect(clampHorizontalToWorldBorder(WORLD_BORDER + 50, -WORLD_BORDER - 50, 0.3)).toEqual({
      x: WORLD_BORDER - 0.3,
      z: -(WORLD_BORDER - 0.3),
    });
  });

  it("aligns look vectors and cardinal directions with Three.js Euler('YXZ') convention", () => {
    // yaw=0 -> North (-Z)
    const north = getLookDirection(0, 0);
    expect(north.x).toBeCloseTo(0, 6);
    expect(north.y).toBeCloseTo(0, 6);
    expect(north.z).toBeCloseTo(-1, 6);
    expect(getCardinalDirection(0)).toBe('north');

    // yaw=-PI/2 -> East (+X)
    const eastYaw = degToRad(-90);
    const east = getLookDirection(eastYaw, 0);
    expect(east.x).toBeCloseTo(1, 6);
    expect(east.z).toBeCloseTo(0, 6);
    expect(getCardinalDirection(eastYaw)).toBe('east');

    // yaw=PI -> South (+Z)
    const southYaw = degToRad(180);
    const south = getLookDirection(southYaw, 0);
    expect(south.x).toBeCloseTo(0, 6);
    expect(south.z).toBeCloseTo(1, 6);
    expect(getCardinalDirection(southYaw)).toBe('south');

    // yaw=+PI/2 -> West (-X)
    const westYaw = degToRad(90);
    const west = getLookDirection(westYaw, 0);
    expect(west.x).toBeCloseTo(-1, 6);
    expect(west.z).toBeCloseTo(0, 6);
    expect(getCardinalDirection(westYaw)).toBe('west');

    // pitch > 0 looks UP (+Y), clamped to ±89.9°
    const up = getLookDirection(0, degToRad(45));
    expect(up.y).toBeCloseTo(Math.SQRT1_2, 6);
    expect(clampPitchRad(Math.PI)).toBeCloseTo(PITCH_LIMIT_RAD, 6);
    expect(clampPitchRad(-Math.PI)).toBeCloseTo(-PITCH_LIMIT_RAD, 6);
    expect(radToDeg(wrapYawRad(degToRad(270)))).toBeCloseTo(-90, 5);

    // Forward & right orthogonality
    const f = getHorizontalForward(eastYaw);
    const r = getHorizontalRight(eastYaw);
    expect(f.x * r.x + f.z * r.z).toBeCloseTo(0, 6);
    expect(r.z).toBeCloseTo(1, 6);
  });
});

describe('math/aabb & raycast', () => {
  it('treats face-touching boxes as non-overlapping and clips single-axis moves', () => {
    const a = createBoxFromBottomCenter(0.5, 64, 0.5, 0.6, 1.8);
    const floor: AABB = { minX: 0, minY: 63, minZ: 0, maxX: 1, maxY: 64, maxZ: 1 };
    const wall: AABB = { minX: 1, minY: 64, minZ: 0, maxX: 2, maxY: 66, maxZ: 1 };

    expect(boxesOverlap(a, floor)).toBe(false);
    const xMove = resolveAxisMove(a, [floor, wall], 0.5, 'x');
    expect(xMove.collided).toBe(true);
    expect(xMove.resolvedDelta).toBeCloseTo(0.2, 10);
    expect(resolveAxisMove(a, [floor, wall], -0.5, 'y')).toEqual({
      resolvedDelta: 0,
      collided: true,
    });
  });

  it('auto-climbs 0.5-block slabs with step-height while blocking 1.0-block walls', () => {
    const slab: AABB = { minX: 1, minY: 64, minZ: 0, maxX: 2, maxY: 64.5, maxZ: 1 };
    const floor: AABB = { minX: 0, minY: 63, minZ: 0, maxX: 3, maxY: 64, maxZ: 1 };
    const playerBox = createBoxFromBottomCenter(0.5, 64, 0.5, 0.6, 1.8);

    const stepResult = moveBoxWithStepUp(playerBox, 0.4, -0.08, 0, true, 0.5, () => [floor, slab]);
    expect(stepResult.steppedUp).toBe(true);
    expect(stepResult.dx).toBeCloseTo(0.4, 5);
    expect(stepResult.dy).toBeCloseTo(0.5, 5);

    const fullBlock: AABB = { minX: 1, minY: 64, minZ: 0, maxX: 2, maxY: 65, maxZ: 1 };
    const blocked = moveBoxWithStepUp(playerBox, 0.4, -0.08, 0, true, 0.5, () => [floor, fullBlock]);
    expect(blocked.steppedUp).toBe(false);
    expect(blocked.dx).toBeCloseTo(0.2, 5);
    expect(blocked.hitX).toBe(true);
  });

  it('traverses voxels via 3D DDA returning exact hit coordinates, normals, and partial-box misses', () => {
    const solidBlocks = new Map<string, { id: number; boxes: AABB[] }>([
      ['3,64,0', { id: 1, boxes: [{ minX: 0, minY: 0, minZ: 0, maxX: 1, maxY: 1, maxZ: 1 }] }],
      ['2,64,0', { id: 12, boxes: [{ minX: 0, minY: 0, minZ: 0, maxX: 1, maxY: 0.5, maxZ: 1 }] }],
    ]);

    const query = (bx: number, by: number, bz: number) => {
      const entry = solidBlocks.get(`${bx},${by},${bz}`);
      return entry ? { blockId: entry.id, boxes: entry.boxes } : null;
    };

    // Aiming at y=64.75 passes ABOVE the 0.5-tall slab at x=2 and hits full stone at x=3
    const hitFull = raycastVoxels({ x: 0.5, y: 64.75, z: 0.5 }, { x: 1, y: 0, z: 0 }, 5.0, query);
    expect(hitFull).not.toBeNull();
    expect(hitFull!.blockX).toBe(3);
    expect(hitFull!.blockY).toBe(64);
    expect(hitFull!.faceNormal).toEqual([-1, 0, 0]);
    expect(hitFull!.distance).toBeCloseTo(2.5, 5);

    // Aiming at y=64.25 hits the 0.5-tall slab at x=2
    const hitSlab = raycastVoxels({ x: 0.5, y: 64.25, z: 0.5 }, { x: 1, y: 0, z: 0 }, 5.0, query);
    expect(hitSlab).not.toBeNull();
    expect(hitSlab!.blockX).toBe(2);
    expect(hitSlab!.blockId).toBe(12);

    // Out of reach returns null
    expect(raycastVoxels({ x: 0.5, y: 64.75, z: 0.5 }, { x: 1, y: 0, z: 0 }, 2.0, query)).toBeNull();
  });

  it('intersects entity AABBs within 3.0 reach and rejects targets past reach', () => {
    const nearBox = createBoxFromBottomCenter(2.5, 64, 0.5, 0.6, 1.8);
    const farBox = createBoxFromBottomCenter(4.2, 64, 0.5, 0.6, 1.8);
    expect(rayIntersectsAABB({ x: 0.5, y: 65, z: 0.5 }, { x: 1, y: 0, z: 0 }, 3.0, nearBox)?.distance).toBeCloseTo(1.7, 5);
    expect(
      raycastEntities(
        { x: 0.5, y: 65, z: 0.5 },
        { x: 1, y: 0, z: 0 },
        3.0,
        [
          { entityId: 'far', box: farBox },
          { entityId: 'near', box: nearBox },
        ],
      )?.entityId,
    ).toBe('near');
    expect(
      raycastEntities({ x: 0.5, y: 65, z: 0.5 }, { x: 1, y: 0, z: 0 }, 3.0, [
        { entityId: 'far', box: farBox },
      ]),
    ).toBeNull();
  });
});
