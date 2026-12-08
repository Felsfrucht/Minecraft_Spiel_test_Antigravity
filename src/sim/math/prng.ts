/**
 * Deterministic Seeded PRNG utilities (Mulberry32 + FNV-1a string/number seed hashing).
 * Pure TypeScript — zero browser/DOM/Three.js dependencies.
 */

const FNV1A_OFFSET_BASIS = 0x811c9dc5;
const FNV1A_PRIME = 0x01000193;

/**
 * Normalizes a numeric or string world seed into a deterministic 32-bit signed integer.
 * Numeric strings such as `"1337"` or `"-42"` match the exact integer `1337` or `-42`.
 */
export function hashSeed(input: number | string | undefined | null): number {
  if (input === undefined || input === null) {
    return 0;
  }

  if (typeof input === 'number') {
    if (!Number.isFinite(input)) {
      return 0;
    }
    if (Number.isInteger(input) && input >= -2147483648 && input <= 2147483647) {
      return input | 0;
    }
    return hashString(String(input));
  }

  const trimmed = input.trim();
  if (trimmed.length === 0) {
    return 0;
  }

  if (/^-?\d+$/.test(trimmed)) {
    const parsed = Number(trimmed);
    if (Number.isSafeInteger(parsed) && parsed >= -2147483648 && parsed <= 2147483647) {
      return parsed | 0;
    }
  }

  return hashString(trimmed);
}

function hashString(value: string): number {
  let hash = FNV1A_OFFSET_BASIS;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, FNV1A_PRIME);
  }
  return hash | 0;
}

/**
 * Creates a deterministic Mulberry32 generator yielding floats in `[0, 1)`.
 */
export function createMulberry32(seed: number | string): () => number {
  let state = (typeof seed === 'string' ? hashSeed(seed) : seed) | 0;
  // Decorrelate seed=0 from constant low bits while keeping exact determinism.
  state = (state + 0x9e3779b9) | 0;

  return (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic spatial 32-bit hash for `(seed, x, y, z)` coordinates.
 */
export function hashCoords3D(seed: number, x: number, y: number, z: number): number {
  let h = (seed | 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ (x | 0), 0x85ebca6b);
  h = Math.imul(h ^ (y | 0), 0xc2b2ae35);
  h = Math.imul(h ^ (z | 0), 0x27d4eb2f);
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  return h >>> 0;
}

/**
 * Convenience wrapper around Mulberry32 for simulation and worldgen.
 */
export class SeededRng {
  private readonly nextRaw: () => number;

  public constructor(seed: number | string) {
    this.nextRaw = createMulberry32(seed);
  }

  public nextFloat(): number {
    return this.nextRaw();
  }

  public nextInt(minInclusive: number, maxExclusive: number): number {
    if (maxExclusive <= minInclusive) {
      return minInclusive;
    }
    return minInclusive + Math.floor(this.nextRaw() * (maxExclusive - minInclusive));
  }

  public nextRange(min: number, max: number): number {
    return min + this.nextRaw() * (max - min);
  }

  public nextBool(probability = 0.5): boolean {
    return this.nextRaw() < probability;
  }

  public pick<T>(items: readonly T[]): T {
    if (items.length === 0) {
      throw new Error('Cannot pick from an empty array');
    }
    const idx = Math.floor(this.nextRaw() * items.length);
    return items[idx] as T;
  }
}
