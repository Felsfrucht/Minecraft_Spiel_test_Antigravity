import { createNoise2D, createNoise3D, type NoiseFunction2D, type NoiseFunction3D } from 'simplex-noise';
import { MAX_Y, MIN_Y, SEA_LEVEL_Y, SURFACE_Y, type Vec3 } from '../math/coords';
import { createMulberry32, hashSeed } from '../math/prng';
import type { BiomeId } from '../registry/biomes';

export const SPAWN_FLATTEN_RADIUS = 10;
export const SPAWN_BLEND_RADIUS = 26;

export interface ColumnNoiseSample {
  readonly continentalness: number;
  readonly erosion: number;
  readonly peaksValleys: number;
  readonly temperature: number;
  readonly humidity: number;
  readonly depth: number;
  readonly surfaceY: number;
  readonly biome: BiomeId;
}

export interface NoisePipeline {
  readonly seed: number;
  readonly continentalness2D: NoiseFunction2D;
  readonly erosion2D: NoiseFunction2D;
  readonly weirdness2D: NoiseFunction2D;
  readonly temperature2D: NoiseFunction2D;
  readonly humidity2D: NoiseFunction2D;
  readonly detail2D: NoiseFunction2D;
  readonly overhang3D: NoiseFunction3D;
  readonly cheeseCave3D: NoiseFunction3D;
  readonly spaghettiA3D: NoiseFunction3D;
  readonly spaghettiB3D: NoiseFunction3D;
  readonly noodleA3D: NoiseFunction3D;
  readonly noodleB3D: NoiseFunction3D;
  readonly aquifer3D: NoiseFunction3D;
}

const PIPELINE_CACHE = new Map<number, NoisePipeline>();

export function getNoisePipeline(seedInput: number | string): NoisePipeline {
  const seed = hashSeed(seedInput);
  const cached = PIPELINE_CACHE.get(seed);
  if (cached) {
    return cached;
  }

  const pipeline: NoisePipeline = {
    seed,
    continentalness2D: createNoise2D(createMulberry32(seed ^ 0x1a2b3c4d)),
    erosion2D: createNoise2D(createMulberry32(seed ^ 0x2b3c4d5e)),
    weirdness2D: createNoise2D(createMulberry32(seed ^ 0x3c4d5e6f)),
    temperature2D: createNoise2D(createMulberry32(seed ^ 0x4d5e6f70)),
    humidity2D: createNoise2D(createMulberry32(seed ^ 0x5e6f7081)),
    detail2D: createNoise2D(createMulberry32(seed ^ 0x6f708192)),
    overhang3D: createNoise3D(createMulberry32(seed ^ 0x708192a3)),
    cheeseCave3D: createNoise3D(createMulberry32(seed ^ 0x13572468)),
    spaghettiA3D: createNoise3D(createMulberry32(seed ^ 0x24681357)),
    spaghettiB3D: createNoise3D(createMulberry32(seed ^ 0x35792468)),
    noodleA3D: createNoise3D(createMulberry32(seed ^ 0x46803579)),
    noodleB3D: createNoise3D(createMulberry32(seed ^ 0x57914680)),
    aquifer3D: createNoise3D(createMulberry32(seed ^ 0x68a25791)),
  };

  if (PIPELINE_CACHE.size >= 16) {
    const firstKey = PIPELINE_CACHE.keys().next().value;
    if (firstKey !== undefined) {
      PIPELINE_CACHE.delete(firstKey);
    }
  }
  PIPELINE_CACHE.set(seed, pipeline);
  return pipeline;
}

function fbm2D(
  noise: NoiseFunction2D,
  x: number,
  z: number,
  baseFreq: number,
  octaves: number,
): number {
  let sum = 0;
  let amp = 1;
  let freq = baseFreq;
  let norm = 0;
  for (let i = 0; i < octaves; i += 1) {
    sum += noise(x * freq, z * freq) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.02;
  }
  return sum / norm;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Selects one of the 10 Overworld biomes from multi-noise climate & terrain parameters.
 */
export function selectOverworldBiome(
  continentalness: number,
  erosion: number,
  peaksValleys: number,
  temperature: number,
  humidity: number,
  weirdness: number,
): BiomeId {
  // Rare mushroom islands in oceanic / coastal regions
  if (continentalness < -0.12 && weirdness > 0.42 && humidity > 0.15) {
    return 'mushroom_island';
  }

  // Deep ocean & ocean
  if (continentalness < -0.18) {
    return 'ocean';
  }

  // Deep dark: high-continentalness low-erosion sunken/ridge basins
  if (continentalness > 0.15 && erosion < -0.28 && weirdness < -0.15) {
    return 'deep_dark';
  }

  // Mountains: strong peaks/valleys or low-erosion inland uplifts
  if (peaksValleys > 0.34 || (continentalness > 0.22 && erosion < -0.18 && peaksValleys > 0.05)) {
    return 'mountains';
  }

  // Swamp: low-lying humid flatlands
  if (continentalness < 0.16 && erosion > 0.18 && humidity > 0.12 && temperature > -0.2) {
    return 'swamp';
  }

  // Cold taiga
  if (temperature < -0.2) {
    return 'taiga';
  }

  // Hot & dry desert
  if (temperature > 0.24 && humidity < -0.05) {
    return 'desert';
  }

  // Warm & wet jungle
  if (temperature > 0.12 && humidity > 0.25) {
    return 'jungle';
  }

  // Temperate forest
  if (humidity > 0.04) {
    return 'forest';
  }

  return 'plains';
}

export function sampleColumnNoise(
  pipeline: NoisePipeline,
  wx: number,
  wz: number,
): ColumnNoiseSample {
  const continentalness = fbm2D(pipeline.continentalness2D, wx, wz, 0.0024, 3);
  const erosion = fbm2D(pipeline.erosion2D, wx + 512.3, wz - 317.9, 0.0036, 3);
  const weirdness = fbm2D(pipeline.weirdness2D, wx - 841.7, wz + 623.1, 0.0048, 3);
  // Folded ridge function in [-1, 1]
  const peaksValleys = clamp(1 - Math.abs(3 * Math.abs(weirdness) - 2), -1, 1);
  const temperature = fbm2D(pipeline.temperature2D, wx + 1203.4, wz + 411.2, 0.0022, 2);
  const humidity = fbm2D(pipeline.humidity2D, wx - 921.8, wz - 1105.6, 0.0025, 2);
  const detail = pipeline.detail2D(wx * 0.035, wz * 0.035);

  let biome = selectOverworldBiome(
    continentalness,
    erosion,
    peaksValleys,
    temperature,
    humidity,
    weirdness,
  );

  // Base terrain height spline
  let targetHeight = SURFACE_Y + 3 + continentalness * 22 + detail * 2.5;

  if (biome === 'ocean') {
    const oceanDepth = smoothstep(-0.18, -0.75, continentalness);
    targetHeight = SEA_LEVEL_Y - 5 - oceanDepth * 22 + detail * 2;
  } else if (biome === 'swamp') {
    targetHeight = SEA_LEVEL_Y + 0.5 + detail * 1.8;
  } else if (biome === 'mushroom_island') {
    targetHeight = SEA_LEVEL_Y + 5 + Math.max(0, weirdness) * 10 + detail * 2;
  } else if (biome === 'mountains') {
    const ridgeLift = Math.max(0, peaksValleys) * 44 + Math.max(0, -erosion) * 24;
    targetHeight = SURFACE_Y + 18 + ridgeLift + detail * 3.5;
  } else if (biome === 'deep_dark') {
    targetHeight = SURFACE_Y - 8 + detail * 3;
  } else {
    // Plains, forest, desert, taiga, jungle
    const hillFactor = Math.max(0, peaksValleys) * (1 - clamp(erosion * 0.5 + 0.5, 0, 1)) * 18;
    targetHeight += hillFactor;
    if (biome === 'plains' || biome === 'desert') {
      targetHeight = SURFACE_Y + 2 + (targetHeight - SURFACE_Y) * 0.45;
    }
  }

  // Smoothly guarantee a safe gentle Plains spawn pad around (0, 0)
  const distFromOrigin = Math.hypot(wx, wz);
  if (distFromOrigin <= SPAWN_FLATTEN_RADIUS) {
    biome = 'plains';
    targetHeight = SURFACE_Y;
  } else if (distFromOrigin < SPAWN_BLEND_RADIUS) {
    const blend = smoothstep(SPAWN_FLATTEN_RADIUS, SPAWN_BLEND_RADIUS, distFromOrigin);
    targetHeight = SURFACE_Y + (targetHeight - SURFACE_Y) * blend;
    if (distFromOrigin <= 14) {
      biome = 'plains';
    }
  }

  const surfaceY = clamp(Math.round(targetHeight), MIN_Y + 12, MAX_Y - 24);
  const depth = clamp((surfaceY - SEA_LEVEL_Y) / 64, -1, 2);

  return {
    continentalness,
    erosion,
    peaksValleys,
    temperature,
    humidity,
    depth,
    surfaceY,
    biome,
  };
}

export type CaveCarveResult = 'solid' | 'air' | 'water' | 'lava';

/**
 * Evaluates 3D density overhangs, Cheese/Spaghetti/Noodle caves, and underground aquifers.
 */
export function sampleCaveAndOverhang(
  pipeline: NoisePipeline,
  wx: number,
  y: number,
  wz: number,
  col: ColumnNoiseSample,
  bedrockTop: number,
): CaveCarveResult {
  if (y <= bedrockTop) {
    return 'solid';
  }

  // Keep spawn area solid & dry underneath so (0.5, 64, 0.5) is always safe
  const distFromOrigin = Math.hypot(wx, wz);
  if (distFromOrigin <= 12 && y >= 48) {
    return y <= col.surfaceY ? 'solid' : 'air';
  }

  // 3D overhang density near surface in hilly/mountain/jungle biomes
  const nearSurface = y > col.surfaceY - 6 && y <= col.surfaceY + 10;
  if (nearSurface) {
    const overhangStrength =
      col.biome === 'mountains' ? 7.5 : col.biome === 'jungle' ? 3.5 : 1.2;
    const overhangNoise = pipeline.overhang3D(wx * 0.028, y * 0.042, wz * 0.028);
    const density = col.surfaceY - y + overhangNoise * overhangStrength;
    if (density <= 0) {
      return 'air';
    }
  } else if (y > col.surfaceY) {
    return 'air';
  }

  // Underground caves (Cheese, Spaghetti, Noodle) below surface
  const belowRoof = y <= col.surfaceY - 5 && y > bedrockTop + 1;
  if (!belowRoof) {
    return 'solid';
  }

  // Don't flood ocean floor surface crust
  if (col.biome === 'ocean' && y >= col.surfaceY - 4) {
    return 'solid';
  }

  // 1. Cheese caves (large open caverns)
  const cheese = pipeline.cheeseCave3D(wx * 0.021, y * 0.032, wz * 0.021);
  let carved = cheese > 0.56;

  // 2. Spaghetti caves (winding medium tunnels)
  if (!carved) {
    const s1 = pipeline.spaghettiA3D(wx * 0.034, y * 0.044, wz * 0.034);
    const s2 = pipeline.spaghettiB3D(wx * 0.034 + 31.7, y * 0.044 - 19.3, wz * 0.034 + 47.1);
    if (s1 * s1 + s2 * s2 < 0.022) {
      carved = true;
    }
  }

  // 3. Noodle caves (narrower twisting tunnels)
  if (!carved) {
    const n1 = pipeline.noodleA3D(wx * 0.058, y * 0.068, wz * 0.058);
    const n2 = pipeline.noodleB3D(wx * 0.058 - 71.2, y * 0.068 + 53.9, wz * 0.058 - 29.4);
    if (n1 * n1 + n2 * n2 < 0.011) {
      carved = true;
    }
  }

  if (!carved) {
    return 'solid';
  }

  // Underground lava aquifers below Y=-54
  if (y <= -54) {
    return 'lava';
  }

  // Underground water aquifers below Y=62 (SEA_LEVEL_Y) in high-aquifer regions
  if (y < SEA_LEVEL_Y) {
    const aq = pipeline.aquifer3D(wx * 0.012, y * 0.015, wz * 0.012);
    if (aq > 0.36 && y <= 24) {
      return 'water';
    }
  }

  return 'air';
}

/**
 * Finds a safe, dry spawn point on solid ground near `(0, 0)` for the given seed.
 */
export function findSafeSpawnPoint(seedInput: number | string): Vec3 {
  const pipeline = getNoisePipeline(seedInput);

  // Check origin first (guaranteed safe plains at Y=63 by spawn flattening)
  const originCol = sampleColumnNoise(pipeline, 0, 0);
  if (originCol.biome !== 'ocean' && originCol.surfaceY >= SEA_LEVEL_Y + 1) {
    return { x: 0.5, y: originCol.surfaceY + 1, z: 0.5 };
  }

  // Spiral outward if origin was ever non-dry
  for (let radius = 4; radius <= 256; radius += 4) {
    for (let angleIdx = 0; angleIdx < 16; angleIdx += 1) {
      const angle = (angleIdx / 16) * Math.PI * 2;
      const wx = Math.round(Math.cos(angle) * radius);
      const wz = Math.round(Math.sin(angle) * radius);
      const col = sampleColumnNoise(pipeline, wx, wz);
      if (col.biome !== 'ocean' && col.surfaceY >= SEA_LEVEL_Y + 1) {
        return { x: wx + 0.5, y: col.surfaceY + 1, z: wz + 0.5 };
      }
    }
  }

  return { x: 0.5, y: SURFACE_Y + 1, z: 0.5 };
}
