import type { TranslationKey } from '../../i18n/types';
import { BLOCK_IDS, type BlockStateId } from './blocks';

export type BiomeId =
  | 'plains'
  | 'forest'
  | 'desert'
  | 'taiga'
  | 'jungle'
  | 'swamp'
  | 'mountains'
  | 'ocean'
  | 'mushroom_island'
  | 'deep_dark';

export interface BiomeDef {
  readonly numericId: number;
  readonly id: BiomeId;
  readonly i18nKey: TranslationKey;
  readonly temperature: number;
  readonly humidity: number;
  readonly grassTint: readonly [number, number, number];
  readonly foliageTint: readonly [number, number, number];
  readonly waterTint: readonly [number, number, number];
  readonly skyTint: readonly [number, number, number];
  readonly surfaceBlock: BlockStateId;
  readonly subSurfaceBlock: BlockStateId;
}

export const BIOME_LIST: readonly BiomeDef[] = Object.freeze([
  {
    numericId: 0,
    id: 'plains',
    i18nKey: 'biome.plains',
    temperature: 0.8,
    humidity: 0.4,
    grassTint: [145, 189, 89],
    foliageTint: [119, 171, 47],
    waterTint: [63, 118, 228],
    skyTint: [120, 167, 255],
    surfaceBlock: BLOCK_IDS.grass_block,
    subSurfaceBlock: BLOCK_IDS.dirt,
  },
  {
    numericId: 1,
    id: 'forest',
    i18nKey: 'biome.forest',
    temperature: 0.7,
    humidity: 0.8,
    grassTint: [121, 192, 90],
    foliageTint: [89, 174, 48],
    waterTint: [63, 118, 228],
    skyTint: [121, 166, 255],
    surfaceBlock: BLOCK_IDS.grass_block,
    subSurfaceBlock: BLOCK_IDS.dirt,
  },
  {
    numericId: 2,
    id: 'desert',
    i18nKey: 'biome.desert',
    temperature: 2.0,
    humidity: 0.0,
    grassTint: [191, 183, 85],
    foliageTint: [174, 164, 42],
    waterTint: [50, 165, 152],
    skyTint: [110, 162, 255],
    surfaceBlock: BLOCK_IDS.sand,
    subSurfaceBlock: BLOCK_IDS.sand,
  },
  {
    numericId: 3,
    id: 'taiga',
    i18nKey: 'biome.taiga',
    temperature: 0.25,
    humidity: 0.8,
    grassTint: [134, 183, 131],
    foliageTint: [104, 164, 100],
    waterTint: [40, 112, 208],
    skyTint: [125, 168, 255],
    surfaceBlock: BLOCK_IDS.grass_block,
    subSurfaceBlock: BLOCK_IDS.dirt,
  },
  {
    numericId: 4,
    id: 'jungle',
    i18nKey: 'biome.jungle',
    temperature: 0.95,
    humidity: 0.9,
    grassTint: [89, 201, 60],
    foliageTint: [48, 187, 11],
    waterTint: [20, 162, 197],
    skyTint: [119, 168, 255],
    surfaceBlock: BLOCK_IDS.grass_block,
    subSurfaceBlock: BLOCK_IDS.dirt,
  },
  {
    numericId: 5,
    id: 'swamp',
    i18nKey: 'biome.swamp',
    temperature: 0.8,
    humidity: 0.9,
    grassTint: [106, 112, 57],
    foliageTint: [106, 112, 57],
    waterTint: [97, 123, 100],
    skyTint: [120, 167, 255],
    surfaceBlock: BLOCK_IDS.grass_block,
    subSurfaceBlock: BLOCK_IDS.dirt,
  },
  {
    numericId: 6,
    id: 'mountains',
    i18nKey: 'biome.mountains',
    temperature: 0.2,
    humidity: 0.3,
    grassTint: [138, 182, 137],
    foliageTint: [109, 163, 107],
    waterTint: [57, 120, 215],
    skyTint: [129, 171, 255],
    surfaceBlock: BLOCK_IDS.grass_block,
    subSurfaceBlock: BLOCK_IDS.stone,
  },
  {
    numericId: 7,
    id: 'ocean',
    i18nKey: 'biome.ocean',
    temperature: 0.5,
    humidity: 0.5,
    grassTint: [142, 185, 113],
    foliageTint: [113, 167, 77],
    waterTint: [63, 118, 228],
    skyTint: [123, 168, 255],
    surfaceBlock: BLOCK_IDS.sand,
    subSurfaceBlock: BLOCK_IDS.gravel,
  },
  {
    numericId: 8,
    id: 'mushroom_island',
    i18nKey: 'biome.mushroom_island',
    temperature: 0.9,
    humidity: 1.0,
    grassTint: [85, 201, 63],
    foliageTint: [43, 187, 15],
    waterTint: [138, 137, 151],
    skyTint: [119, 168, 255],
    surfaceBlock: BLOCK_IDS.mycelium,
    subSurfaceBlock: BLOCK_IDS.dirt,
  },
  {
    numericId: 9,
    id: 'deep_dark',
    i18nKey: 'biome.deep_dark',
    temperature: 0.8,
    humidity: 0.4,
    grassTint: [145, 189, 89],
    foliageTint: [119, 171, 47],
    waterTint: [63, 118, 228],
    skyTint: [120, 167, 255],
    surfaceBlock: BLOCK_IDS.sculk,
    subSurfaceBlock: BLOCK_IDS.deepslate,
  },
]);

const BIOME_BY_ID = new Map<BiomeId, BiomeDef>();
const BIOME_BY_NUMERIC: BiomeDef[] = [];
for (const biome of BIOME_LIST) {
  BIOME_BY_ID.set(biome.id, biome);
  BIOME_BY_NUMERIC[biome.numericId] = biome;
}

export function getBiomeDef(id: BiomeId): BiomeDef {
  return BIOME_BY_ID.get(id) ?? BIOME_LIST[0]!;
}

export function getBiomeByNumericId(numericId: number): BiomeDef {
  return BIOME_BY_NUMERIC[numericId] ?? BIOME_LIST[0]!;
}
