/**
 * Voxel Grid, Chunk/Sub-Chunk Indexing & Look-Vector Math.
 *
 * YAW & PITCH SIGN CONVENTION (Three.js `Euler(pitch, yaw, 0, 'YXZ')` in radians):
 * - Camera default (yaw = 0, pitch = 0) looks down -Z (North).
 * - `yaw` rotates around +Y (right-hand rule):
 *   - yaw = 0          -> North (-Z), forward = ( 0, 0, -1)
 *   - yaw = -PI / 2    -> East  (+X), forward = (+1, 0,  0)  (turning right decreases yaw)
 *   - yaw = +/-PI      -> South (+Z), forward = ( 0, 0, +1)
 *   - yaw = +PI / 2    -> West  (-X), forward = (-1, 0,  0)  (turning left increases yaw)
 * - `pitch` rotates around local X, clamped to [-89.9°, +89.9°]:
 *   - pitch > 0 looks UP (+Y)
 *   - pitch < 0 looks DOWN (-Y)
 * - Look vector:
 *   - fx = -sin(yaw) * cos(pitch)
 *   - fy =  sin(pitch)
 *   - fz = -cos(yaw) * cos(pitch)
 * - Horizontal strafe right (`forward × (0, 1, 0)`):
 *   - rx =  cos(yaw), rz = -sin(yaw)
 */

export type DimensionId = 'overworld' | 'nether' | 'the_end';

export type CardinalDirection = 'north' | 'south' | 'east' | 'west';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export const CHUNK_WIDTH = 16;
export const CHUNK_DEPTH = 16;
export const SUB_CHUNK_SIZE = 16;
export const SUB_CHUNK_VOLUME = 4096;
export const CHUNK_COLUMN_AREA = 256;

export const MIN_Y = -64;
export const MAX_Y = 319;
export const WORLD_HEIGHT = 384;
export const SUB_CHUNK_COUNT = 24;

export const SEA_LEVEL_Y = 62;
export const SURFACE_Y = 63;
export const BEDROCK_MIN_Y = -64;
export const BEDROCK_MAX_Y = -60;

export const WORLD_BORDER = 30_000_000;

export const PITCH_LIMIT_DEG = 89.9;
export const PITCH_LIMIT_RAD = (PITCH_LIMIT_DEG * Math.PI) / 180;

export const TICKS_PER_SECOND = 20;
export const TICK_DURATION_MS = 50;
export const TICK_DURATION_SEC = 0.05;
export const DAY_LENGTH_TICKS = 24_000;

function normalizeZero(n: number): number {
  return n === 0 ? 0 : n;
}

export function worldToChunkCoord(coord: number): number {
  return normalizeZero(Math.floor(coord / CHUNK_WIDTH));
}

export function worldToLocalCoord(coord: number): number {
  const floored = Math.floor(coord);
  return normalizeZero(((floored % CHUNK_WIDTH) + CHUNK_WIDTH) % CHUNK_WIDTH);
}

export function worldYToSubChunkIndex(y: number): number {
  return normalizeZero(Math.floor((Math.floor(y) + 64) / SUB_CHUNK_SIZE));
}

export function worldYToLocalY(y: number): number {
  const shifted = Math.floor(y) - MIN_Y;
  return normalizeZero(((shifted % SUB_CHUNK_SIZE) + SUB_CHUNK_SIZE) % SUB_CHUNK_SIZE);
}

export function localCoordsToIndex(lx: number, ly: number, lz: number): number {
  return (ly << 8) | (lz << 4) | lx;
}

export function indexToLocalCoords(index: number): { lx: number; ly: number; lz: number } {
  return {
    lx: index & 0xf,
    lz: (index >> 4) & 0xf,
    ly: (index >> 8) & 0xf,
  };
}

export function columnCoordsToIndex(lx: number, lz: number): number {
  return (lz << 4) | lx;
}

export function chunkKey(cx: number, cz: number, dimension: DimensionId = 'overworld'): string {
  return `${dimension}:${normalizeZero(cx)},${normalizeZero(cz)}`;
}

export function parseChunkKey(key: string): { dimension: DimensionId; cx: number; cz: number } | null {
  const colonIdx = key.indexOf(':');
  if (colonIdx === -1) {
    return null;
  }
  const dimension = key.slice(0, colonIdx) as DimensionId;
  if (dimension !== 'overworld' && dimension !== 'nether' && dimension !== 'the_end') {
    return null;
  }
  const coords = key.slice(colonIdx + 1).split(',');
  if (coords.length !== 2) {
    return null;
  }
  const cx = Number(coords[0]);
  const cz = Number(coords[1]);
  if (!Number.isInteger(cx) || !Number.isInteger(cz)) {
    return null;
  }
  return { dimension, cx, cz };
}

export function isValidBlockY(y: number): boolean {
  return Number.isInteger(y) && y >= MIN_Y && y <= MAX_Y;
}

export function isWithinBuildHeight(y: number): boolean {
  return Number.isFinite(y) && y >= MIN_Y && y <= MAX_Y;
}

export function isWithinWorldBorder(x: number, z: number): boolean {
  return Number.isFinite(x) && Number.isFinite(z) && Math.abs(x) <= WORLD_BORDER && Math.abs(z) <= WORLD_BORDER;
}

export function clampHorizontalToWorldBorder(
  x: number,
  z: number,
  margin = 0,
): { x: number; z: number } {
  const limit = Math.max(0, WORLD_BORDER - margin);
  return {
    x: Math.max(-limit, Math.min(limit, x)),
    z: Math.max(-limit, Math.min(limit, z)),
  };
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

/**
 * Wraps yaw in radians to `[-PI, PI)`.
 */
export function wrapYawRad(yawRad: number): number {
  if (!Number.isFinite(yawRad)) {
    return 0;
  }
  const twoPi = Math.PI * 2;
  let wrapped = ((yawRad + Math.PI) % twoPi + twoPi) % twoPi - Math.PI;
  if (wrapped >= Math.PI) {
    wrapped -= twoPi;
  }
  return normalizeZero(wrapped);
}

/**
 * Clamps pitch in radians to `[-PITCH_LIMIT_RAD, PITCH_LIMIT_RAD]` (`±89.9°`).
 */
export function clampPitchRad(pitchRad: number): number {
  if (!Number.isFinite(pitchRad)) {
    return 0;
  }
  return normalizeZero(Math.max(-PITCH_LIMIT_RAD, Math.min(PITCH_LIMIT_RAD, pitchRad)));
}

/**
 * Computes unit 3D look direction matching Three.js `Euler(pitchRad, yawRad, 0, 'YXZ')`.
 */
export function getLookDirection(yawRad: number, pitchRad: number): Vec3 {
  const cosPitch = Math.cos(pitchRad);
  return {
    x: normalizeZero(-Math.sin(yawRad) * cosPitch),
    y: normalizeZero(Math.sin(pitchRad)),
    z: normalizeZero(-Math.cos(yawRad) * cosPitch),
  };
}

/**
 * Computes normalized XZ forward vector from yaw.
 */
export function getHorizontalForward(yawRad: number): { x: number; z: number } {
  return {
    x: normalizeZero(-Math.sin(yawRad)),
    z: normalizeZero(-Math.cos(yawRad)),
  };
}

/**
 * Computes normalized XZ right-strafe vector (`forward × (0, 1, 0)`).
 */
export function getHorizontalRight(yawRad: number): { x: number; z: number } {
  return {
    x: normalizeZero(Math.cos(yawRad)),
    z: normalizeZero(-Math.sin(yawRad)),
  };
}

/**
 * Derives Minecraft cardinal facing directly from the horizontal look direction.
 */
export function getCardinalDirection(yawRad: number): CardinalDirection {
  const fx = -Math.sin(yawRad);
  const fz = -Math.cos(yawRad);
  if (Math.abs(fx) >= Math.abs(fz)) {
    return fx >= 0 ? 'east' : 'west';
  }
  return fz >= 0 ? 'south' : 'north';
}
