import type { TranslationKey } from '../../i18n/types';
import type { AABB } from '../math/aabb';
import type { CardinalDirection, DimensionId } from '../math/coords';

export type { DimensionId };

/**
 * Packed 16-bit block state identifier (`0 = air`).
 * - Lower 10 bits (`stateId & 0x3ff`): base block ID (`0..1023`).
 * - Upper 6 bits (`(stateId >>> 10) & 0x3f`): shape/orientation/open/fluid state variant (`0..63`).
 */
export type BlockStateId = number;

export const BLOCK_BASE_ID_MASK = 0x3ff;
export const BLOCK_VARIANT_SHIFT = 10;
export const BLOCK_VARIANT_MASK = 0x3f;

export type SoundGroup =
  | 'stone'
  | 'wood'
  | 'grass'
  | 'sand'
  | 'glass'
  | 'metal'
  | 'wool'
  | 'netherrack'
  | 'snow'
  | 'water'
  | 'lava';

export type BlockShapeKind =
  | 'empty'
  | 'full'
  | 'slab'
  | 'stairs'
  | 'fence'
  | 'wall'
  | 'cross'
  | 'torch'
  | 'fluid'
  | 'ladder'
  | 'door'
  | 'snow';

export type BlockRenderLayer = 'none' | 'opaque' | 'cutout' | 'translucent';
export type BlockTintType = 'none' | 'grass' | 'foliage' | 'water';
export type ToolCategory = 'pickaxe' | 'axe' | 'shovel' | 'hoe' | 'shears';

export interface BlockFaceTiles {
  readonly top: string;
  readonly bottom: string;
  readonly north: string;
  readonly south: string;
  readonly east: string;
  readonly west: string;
}

export interface BlockProperties {
  facing?: CardinalDirection;
  open?: boolean;
  half?: 'bottom' | 'top' | 'double';
  doorHalf?: 'lower' | 'upper';
  level?: number;
  waterlogged?: boolean;
  persistent?: boolean;
  age?: number;
  moisture?: number;
}

export type BlockName =
  | 'air'
  | 'stone'
  | 'smooth_stone'
  | 'cobblestone'
  | 'dirt'
  | 'grass_block'
  | 'bedrock'
  | 'sand'
  | 'gravel'
  | 'oak_log'
  | 'oak_planks'
  | 'oak_leaves'
  | 'oak_slab'
  | 'stone_slab'
  | 'oak_stairs'
  | 'stone_stairs'
  | 'oak_fence'
  | 'cobblestone_wall'
  | 'oak_door'
  | 'glass'
  | 'torch'
  | 'water'
  | 'ice'
  | 'soul_sand'
  | 'coal_ore'
  | 'coal_block'
  | 'iron_ore'
  | 'iron_block'
  | 'gold_ore'
  | 'gold_block'
  | 'diamond_ore'
  | 'obsidian'
  | 'white_wool'
  | 'tall_grass'
  | 'poppy'
  | 'crafting_table'
  | 'chest'
  | 'ladder'
  | 'hay_block'
  | 'deepslate'
  | 'sandstone'
  | 'snow'
  | 'snow_block'
  | 'spruce_log'
  | 'spruce_planks'
  | 'spruce_leaves'
  | 'jungle_log'
  | 'jungle_planks'
  | 'jungle_leaves'
  | 'mycelium'
  | 'sculk'
  | 'lava'
  | 'glowstone'
  | 'lantern'
  | 'soul_torch'
  | 'redstone_torch'
  | 'magma_block'
  | 'copper_ore'
  | 'redstone_ore'
  | 'lapis_ore'
  | 'emerald_ore'
  | 'copper_block'
  | 'exposed_copper'
  | 'weathered_copper'
  | 'oxidized_copper'
  | 'farmland'
  | 'wheat'
  | 'fire'
  | 'anvil'
  | 'concrete_powder'
  | 'vines'
  | 'brown_mushroom'
  | 'red_mushroom';

export interface BlockDropRule {
  readonly itemId: string;
  readonly minCount: number;
  readonly maxCount: number;
}

export interface BlockDef {
  readonly baseId: number;
  readonly id: BlockName;
  readonly i18nKey: TranslationKey;
  readonly shape: BlockShapeKind;
  readonly renderLayer: BlockRenderLayer;
  readonly solid: boolean;
  readonly fullCube: boolean;
  readonly lightTransparent: boolean;
  readonly opacity: number;
  readonly emission: number;
  readonly hardness: number;
  readonly blastResistance: number;
  readonly slipperiness: number;
  readonly speedMultiplier: number;
  readonly fallDamageMultiplier: number;
  readonly interactive: boolean;
  readonly containerKind?: 'crafting' | 'chest';
  readonly replaceable: boolean;
  readonly climbable: boolean;
  readonly isFluid: boolean;
  readonly gravity: boolean;
  readonly flammable: boolean;
  readonly preferredTool?: ToolCategory;
  readonly minToolTier: number;
  readonly dropItem?: BlockDropRule;
  readonly soundGroup: SoundGroup;
  readonly tintType: BlockTintType;
  readonly atlasTiles: BlockFaceTiles;
}

const FULL_BOX: readonly AABB[] = Object.freeze([
  { minX: 0, minY: 0, minZ: 0, maxX: 1, maxY: 1, maxZ: 1 },
]);
const SOUL_SAND_BOX: readonly AABB[] = Object.freeze([
  { minX: 0, minY: 0, minZ: 0, maxX: 1, maxY: 0.875, maxZ: 1 },
]);
const CHEST_BOX: readonly AABB[] = Object.freeze([
  { minX: 0.0625, minY: 0, minZ: 0.0625, maxX: 0.9375, maxY: 0.875, maxZ: 0.9375 },
]);
const FENCE_BOX: readonly AABB[] = Object.freeze([
  { minX: 0.375, minY: 0, minZ: 0.375, maxX: 0.625, maxY: 1.5, maxZ: 0.625 },
]);
const WALL_BOX: readonly AABB[] = Object.freeze([
  { minX: 0.25, minY: 0, minZ: 0.25, maxX: 0.75, maxY: 1.5, maxZ: 0.75 },
]);
const FENCE_SEL_BOX: readonly AABB[] = Object.freeze([
  { minX: 0.25, minY: 0, minZ: 0.25, maxX: 0.75, maxY: 1.0, maxZ: 0.75 },
]);
const TORCH_SEL_BOX: readonly AABB[] = Object.freeze([
  { minX: 0.3, minY: 0, minZ: 0.3, maxX: 0.7, maxY: 0.7, maxZ: 0.7 },
]);
const CROSS_SEL_BOX: readonly AABB[] = Object.freeze([
  { minX: 0.2, minY: 0, minZ: 0.2, maxX: 0.8, maxY: 0.8, maxZ: 0.8 },
]);
const SLAB_BOTTOM_BOX: readonly AABB[] = Object.freeze([
  { minX: 0, minY: 0, minZ: 0, maxX: 1, maxY: 0.5, maxZ: 1 },
]);
const SLAB_TOP_BOX: readonly AABB[] = Object.freeze([
  { minX: 0, minY: 0.5, minZ: 0, maxX: 1, maxY: 1, maxZ: 1 },
]);
const EMPTY_BOXES: readonly AABB[] = Object.freeze([]);

function uniformTiles(tile: string): BlockFaceTiles {
  return { top: tile, bottom: tile, north: tile, south: tile, east: tile, west: tile };
}

function pillarTiles(topBottom: string, side: string): BlockFaceTiles {
  return { top: topBottom, bottom: topBottom, north: side, south: side, east: side, west: side };
}

function topSideBottomTiles(top: string, side: string, bottom: string): BlockFaceTiles {
  return { top, bottom, north: side, south: side, east: side, west: side };
}

interface BlockDefInput {
  baseId: number;
  id: BlockName;
  i18nKey: TranslationKey;
  shape?: BlockShapeKind;
  renderLayer?: BlockRenderLayer;
  solid?: boolean;
  fullCube?: boolean;
  lightTransparent?: boolean;
  opacity?: number;
  emission?: number;
  hardness?: number;
  blastResistance?: number;
  slipperiness?: number;
  speedMultiplier?: number;
  fallDamageMultiplier?: number;
  interactive?: boolean;
  containerKind?: 'crafting' | 'chest';
  replaceable?: boolean;
  climbable?: boolean;
  isFluid?: boolean;
  gravity?: boolean;
  flammable?: boolean;
  preferredTool?: ToolCategory;
  minToolTier?: number;
  dropItem?: BlockDropRule;
  soundGroup?: SoundGroup;
  tintType?: BlockTintType;
  atlasTiles: BlockFaceTiles;
}

function makeBlock(input: BlockDefInput): BlockDef {
  const shape = input.shape ?? 'full';
  const solid =
    input.solid ??
    (shape !== 'empty' &&
      shape !== 'cross' &&
      shape !== 'torch' &&
      shape !== 'fluid' &&
      shape !== 'ladder' &&
      shape !== 'snow');
  const fullCube = input.fullCube ?? shape === 'full';
  const lightTransparent = input.lightTransparent ?? !fullCube;
  return {
    baseId: input.baseId,
    id: input.id,
    i18nKey: input.i18nKey,
    shape,
    renderLayer: input.renderLayer ?? (shape === 'empty' ? 'none' : 'opaque'),
    solid,
    fullCube,
    lightTransparent,
    opacity: input.opacity ?? (lightTransparent ? 0 : 15),
    emission: input.emission ?? 0,
    hardness: input.hardness ?? 1.5,
    blastResistance: input.blastResistance ?? (input.hardness ?? 1.5) * 2,
    slipperiness: input.slipperiness ?? 0.6,
    speedMultiplier: input.speedMultiplier ?? 1.0,
    fallDamageMultiplier: input.fallDamageMultiplier ?? 1.0,
    interactive: input.interactive ?? false,
    containerKind: input.containerKind,
    replaceable: input.replaceable ?? false,
    climbable: input.climbable ?? false,
    isFluid: input.isFluid ?? false,
    gravity: input.gravity ?? false,
    flammable: input.flammable ?? false,
    preferredTool: input.preferredTool,
    minToolTier: input.minToolTier ?? 0,
    dropItem: input.dropItem,
    soundGroup: input.soundGroup ?? 'stone',
    tintType: input.tintType ?? 'none',
    atlasTiles: input.atlasTiles,
  };
}

export const BLOCK_LIST: readonly BlockDef[] = Object.freeze([
  makeBlock({
    baseId: 0,
    id: 'air',
    i18nKey: 'block.air',
    shape: 'empty',
    renderLayer: 'none',
    solid: false,
    fullCube: false,
    lightTransparent: true,
    opacity: 0,
    hardness: 0,
    replaceable: true,
    soundGroup: 'stone',
    atlasTiles: uniformTiles('air'),
  }),
  makeBlock({
    baseId: 1,
    id: 'stone',
    i18nKey: 'block.stone',
    hardness: 1.5,
    blastResistance: 6.0,
    preferredTool: 'pickaxe',
    minToolTier: 1,
    soundGroup: 'stone',
    atlasTiles: uniformTiles('stone'),
  }),
  makeBlock({
    baseId: 2,
    id: 'smooth_stone',
    i18nKey: 'block.smooth_stone',
    hardness: 2.0,
    blastResistance: 6.0,
    preferredTool: 'pickaxe',
    minToolTier: 1,
    soundGroup: 'stone',
    atlasTiles: uniformTiles('smooth_stone'),
  }),
  makeBlock({
    baseId: 3,
    id: 'cobblestone',
    i18nKey: 'block.cobblestone',
    hardness: 2.0,
    blastResistance: 6.0,
    preferredTool: 'pickaxe',
    minToolTier: 1,
    soundGroup: 'stone',
    atlasTiles: uniformTiles('cobblestone'),
  }),
  makeBlock({
    baseId: 4,
    id: 'dirt',
    i18nKey: 'block.dirt',
    hardness: 0.5,
    preferredTool: 'shovel',
    soundGroup: 'grass',
    atlasTiles: uniformTiles('dirt'),
  }),
  makeBlock({
    baseId: 5,
    id: 'grass_block',
    i18nKey: 'block.grass_block',
    hardness: 0.6,
    preferredTool: 'shovel',
    soundGroup: 'grass',
    tintType: 'grass',
    atlasTiles: topSideBottomTiles('grass_top', 'grass_side', 'dirt'),
  }),
  makeBlock({
    baseId: 6,
    id: 'bedrock',
    i18nKey: 'block.bedrock',
    hardness: -1,
    blastResistance: 3_600_000,
    soundGroup: 'stone',
    atlasTiles: uniformTiles('bedrock'),
  }),
  makeBlock({
    baseId: 7,
    id: 'sand',
    i18nKey: 'block.sand',
    hardness: 0.5,
    preferredTool: 'shovel',
    soundGroup: 'sand',
    atlasTiles: uniformTiles('sand'),
  }),
  makeBlock({
    baseId: 8,
    id: 'gravel',
    i18nKey: 'block.gravel',
    hardness: 0.6,
    preferredTool: 'shovel',
    soundGroup: 'sand',
    atlasTiles: uniformTiles('gravel'),
  }),
  makeBlock({
    baseId: 9,
    id: 'oak_log',
    i18nKey: 'block.oak_log',
    hardness: 2.0,
    preferredTool: 'axe',
    soundGroup: 'wood',
    atlasTiles: pillarTiles('oak_log_top', 'oak_log_side'),
  }),
  makeBlock({
    baseId: 10,
    id: 'oak_planks',
    i18nKey: 'block.oak_planks',
    hardness: 2.0,
    blastResistance: 3.0,
    preferredTool: 'axe',
    soundGroup: 'wood',
    atlasTiles: uniformTiles('oak_planks'),
  }),
  makeBlock({
    baseId: 11,
    id: 'oak_leaves',
    i18nKey: 'block.oak_leaves',
    renderLayer: 'cutout',
    solid: true,
    fullCube: true,
    lightTransparent: true,
    opacity: 1,
    hardness: 0.2,
    preferredTool: 'hoe',
    soundGroup: 'grass',
    tintType: 'foliage',
    atlasTiles: uniformTiles('oak_leaves'),
  }),
  makeBlock({
    baseId: 12,
    id: 'oak_slab',
    i18nKey: 'block.oak_slab',
    shape: 'slab',
    renderLayer: 'opaque',
    solid: true,
    fullCube: false,
    lightTransparent: true,
    opacity: 0,
    hardness: 2.0,
    preferredTool: 'axe',
    soundGroup: 'wood',
    atlasTiles: uniformTiles('oak_planks'),
  }),
  makeBlock({
    baseId: 13,
    id: 'stone_slab',
    i18nKey: 'block.stone_slab',
    shape: 'slab',
    renderLayer: 'opaque',
    solid: true,
    fullCube: false,
    lightTransparent: true,
    opacity: 0,
    hardness: 2.0,
    preferredTool: 'pickaxe',
    minToolTier: 1,
    soundGroup: 'stone',
    atlasTiles: uniformTiles('smooth_stone'),
  }),
  makeBlock({
    baseId: 14,
    id: 'oak_stairs',
    i18nKey: 'block.oak_stairs',
    shape: 'stairs',
    renderLayer: 'opaque',
    solid: true,
    fullCube: false,
    lightTransparent: true,
    opacity: 0,
    hardness: 2.0,
    preferredTool: 'axe',
    soundGroup: 'wood',
    atlasTiles: uniformTiles('oak_planks'),
  }),
  makeBlock({
    baseId: 15,
    id: 'stone_stairs',
    i18nKey: 'block.stone_stairs',
    shape: 'stairs',
    renderLayer: 'opaque',
    solid: true,
    fullCube: false,
    lightTransparent: true,
    opacity: 0,
    hardness: 2.0,
    preferredTool: 'pickaxe',
    minToolTier: 1,
    soundGroup: 'stone',
    atlasTiles: uniformTiles('cobblestone'),
  }),
  makeBlock({
    baseId: 16,
    id: 'oak_fence',
    i18nKey: 'block.oak_fence',
    shape: 'fence',
    renderLayer: 'cutout',
    solid: true,
    fullCube: false,
    lightTransparent: true,
    opacity: 0,
    hardness: 2.0,
    preferredTool: 'axe',
    soundGroup: 'wood',
    atlasTiles: uniformTiles('oak_planks'),
  }),
  makeBlock({
    baseId: 17,
    id: 'cobblestone_wall',
    i18nKey: 'block.cobblestone_wall',
    shape: 'wall',
    renderLayer: 'cutout',
    solid: true,
    fullCube: false,
    lightTransparent: true,
    opacity: 0,
    hardness: 2.0,
    preferredTool: 'pickaxe',
    minToolTier: 1,
    soundGroup: 'stone',
    atlasTiles: uniformTiles('cobblestone'),
  }),
  makeBlock({
    baseId: 18,
    id: 'oak_door',
    i18nKey: 'block.oak_door',
    shape: 'door',
    renderLayer: 'cutout',
    solid: true,
    fullCube: false,
    lightTransparent: true,
    opacity: 0,
    hardness: 3.0,
    interactive: true,
    preferredTool: 'axe',
    soundGroup: 'wood',
    atlasTiles: uniformTiles('oak_door_bottom'),
  }),
  makeBlock({
    baseId: 19,
    id: 'glass',
    i18nKey: 'block.glass',
    shape: 'full',
    renderLayer: 'translucent',
    solid: true,
    fullCube: true,
    lightTransparent: true,
    opacity: 0,
    hardness: 0.3,
    soundGroup: 'glass',
    atlasTiles: uniformTiles('glass'),
  }),
  makeBlock({
    baseId: 20,
    id: 'torch',
    i18nKey: 'block.torch',
    shape: 'torch',
    renderLayer: 'cutout',
    solid: false,
    fullCube: false,
    lightTransparent: true,
    opacity: 0,
    emission: 14,
    hardness: 0.0,
    soundGroup: 'wood',
    atlasTiles: uniformTiles('torch'),
  }),
  makeBlock({
    baseId: 21,
    id: 'water',
    i18nKey: 'block.water',
    shape: 'fluid',
    renderLayer: 'translucent',
    solid: false,
    fullCube: false,
    lightTransparent: true,
    opacity: 2,
    hardness: -1,
    fallDamageMultiplier: 0,
    replaceable: true,
    isFluid: true,
    soundGroup: 'water',
    tintType: 'water',
    atlasTiles: uniformTiles('water'),
  }),
  makeBlock({
    baseId: 22,
    id: 'ice',
    i18nKey: 'block.ice',
    shape: 'full',
    renderLayer: 'translucent',
    solid: true,
    fullCube: true,
    lightTransparent: true,
    opacity: 2,
    hardness: 0.5,
    slipperiness: 0.98,
    preferredTool: 'pickaxe',
    soundGroup: 'glass',
    atlasTiles: uniformTiles('ice'),
  }),
  makeBlock({
    baseId: 23,
    id: 'soul_sand',
    i18nKey: 'block.soul_sand',
    shape: 'full',
    renderLayer: 'opaque',
    solid: true,
    fullCube: true,
    lightTransparent: false,
    opacity: 15,
    hardness: 0.5,
    speedMultiplier: 0.4,
    preferredTool: 'shovel',
    soundGroup: 'sand',
    atlasTiles: uniformTiles('soul_sand'),
  }),
  makeBlock({
    baseId: 24,
    id: 'coal_ore',
    i18nKey: 'block.coal_ore',
    hardness: 3.0,
    preferredTool: 'pickaxe',
    minToolTier: 1,
    soundGroup: 'stone',
    atlasTiles: uniformTiles('coal_ore'),
  }),
  makeBlock({
    baseId: 25,
    id: 'coal_block',
    i18nKey: 'block.coal_block',
    hardness: 5.0,
    preferredTool: 'pickaxe',
    minToolTier: 1,
    soundGroup: 'stone',
    atlasTiles: uniformTiles('coal_block'),
  }),
  makeBlock({
    baseId: 26,
    id: 'iron_ore',
    i18nKey: 'block.iron_ore',
    hardness: 3.0,
    preferredTool: 'pickaxe',
    minToolTier: 2,
    soundGroup: 'stone',
    atlasTiles: uniformTiles('iron_ore'),
  }),
  makeBlock({
    baseId: 27,
    id: 'iron_block',
    i18nKey: 'block.iron_block',
    hardness: 5.0,
    preferredTool: 'pickaxe',
    minToolTier: 2,
    soundGroup: 'metal',
    atlasTiles: uniformTiles('iron_block'),
  }),
  makeBlock({
    baseId: 28,
    id: 'gold_ore',
    i18nKey: 'block.gold_ore',
    hardness: 3.0,
    preferredTool: 'pickaxe',
    minToolTier: 3,
    soundGroup: 'stone',
    atlasTiles: uniformTiles('gold_ore'),
  }),
  makeBlock({
    baseId: 29,
    id: 'gold_block',
    i18nKey: 'block.gold_block',
    hardness: 3.0,
    preferredTool: 'pickaxe',
    minToolTier: 3,
    soundGroup: 'metal',
    atlasTiles: uniformTiles('gold_block'),
  }),
  makeBlock({
    baseId: 30,
    id: 'diamond_ore',
    i18nKey: 'block.diamond_ore',
    hardness: 3.0,
    preferredTool: 'pickaxe',
    minToolTier: 3,
    soundGroup: 'stone',
    atlasTiles: uniformTiles('diamond_ore'),
  }),
  makeBlock({
    baseId: 31,
    id: 'obsidian',
    i18nKey: 'block.obsidian',
    hardness: 50.0,
    blastResistance: 1200,
    preferredTool: 'pickaxe',
    minToolTier: 4,
    soundGroup: 'stone',
    atlasTiles: uniformTiles('obsidian'),
  }),
  makeBlock({
    baseId: 32,
    id: 'white_wool',
    i18nKey: 'block.wool_white',
    hardness: 0.8,
    preferredTool: 'shears',
    soundGroup: 'wool',
    atlasTiles: uniformTiles('white_wool'),
  }),
  makeBlock({
    baseId: 33,
    id: 'tall_grass',
    i18nKey: 'block.tall_grass',
    shape: 'cross',
    renderLayer: 'cutout',
    solid: false,
    fullCube: false,
    lightTransparent: true,
    opacity: 0,
    hardness: 0.0,
    replaceable: true,
    soundGroup: 'grass',
    tintType: 'grass',
    atlasTiles: uniformTiles('tall_grass'),
  }),
  makeBlock({
    baseId: 34,
    id: 'poppy',
    i18nKey: 'block.poppy',
    shape: 'cross',
    renderLayer: 'cutout',
    solid: false,
    fullCube: false,
    lightTransparent: true,
    opacity: 0,
    hardness: 0.0,
    replaceable: false,
    soundGroup: 'grass',
    atlasTiles: uniformTiles('poppy'),
  }),
  makeBlock({
    baseId: 35,
    id: 'crafting_table',
    i18nKey: 'block.crafting_table',
    hardness: 2.5,
    interactive: true,
    containerKind: 'crafting',
    preferredTool: 'axe',
    soundGroup: 'wood',
    atlasTiles: {
      top: 'crafting_table_top',
      bottom: 'oak_planks',
      north: 'crafting_table_front',
      south: 'crafting_table_side',
      east: 'crafting_table_side',
      west: 'crafting_table_front',
    },
  }),
  makeBlock({
    baseId: 36,
    id: 'chest',
    i18nKey: 'block.chest',
    shape: 'full',
    renderLayer: 'opaque',
    solid: true,
    fullCube: false,
    lightTransparent: true,
    opacity: 0,
    hardness: 2.5,
    interactive: true,
    containerKind: 'chest',
    preferredTool: 'axe',
    soundGroup: 'wood',
    atlasTiles: {
      top: 'chest_top',
      bottom: 'chest_top',
      north: 'chest_front',
      south: 'chest_side',
      east: 'chest_side',
      west: 'chest_side',
    },
  }),
  makeBlock({
    baseId: 37,
    id: 'ladder',
    i18nKey: 'block.ladder',
    shape: 'ladder',
    renderLayer: 'cutout',
    solid: false,
    fullCube: false,
    lightTransparent: true,
    opacity: 0,
    hardness: 0.4,
    climbable: true,
    preferredTool: 'axe',
    soundGroup: 'wood',
    atlasTiles: uniformTiles('ladder'),
  }),
  makeBlock({
    baseId: 38,
    id: 'hay_block',
    i18nKey: 'block.hay_block',
    hardness: 0.5,
    fallDamageMultiplier: 0.2,
    flammable: true,
    preferredTool: 'hoe',
    soundGroup: 'grass',
    atlasTiles: pillarTiles('hay_block_top', 'hay_block_side'),
  }),
  makeBlock({
    baseId: 39,
    id: 'deepslate',
    i18nKey: 'block.deepslate',
    hardness: 3.0,
    blastResistance: 6.0,
    preferredTool: 'pickaxe',
    minToolTier: 1,
    soundGroup: 'stone',
    atlasTiles: uniformTiles('deepslate'),
  }),
  makeBlock({
    baseId: 40,
    id: 'sandstone',
    i18nKey: 'block.sandstone',
    hardness: 0.8,
    blastResistance: 0.8,
    preferredTool: 'pickaxe',
    minToolTier: 1,
    soundGroup: 'stone',
    atlasTiles: uniformTiles('sandstone'),
  }),
  makeBlock({
    baseId: 41,
    id: 'snow',
    i18nKey: 'block.snow',
    shape: 'snow',
    renderLayer: 'cutout',
    solid: false,
    fullCube: false,
    lightTransparent: true,
    opacity: 0,
    hardness: 0.1,
    replaceable: true,
    preferredTool: 'shovel',
    minToolTier: 1,
    soundGroup: 'snow',
    atlasTiles: uniformTiles('snow'),
  }),
  makeBlock({
    baseId: 42,
    id: 'snow_block',
    i18nKey: 'block.snow_block',
    hardness: 0.2,
    preferredTool: 'shovel',
    minToolTier: 1,
    soundGroup: 'snow',
    atlasTiles: uniformTiles('snow'),
  }),
  makeBlock({
    baseId: 43,
    id: 'spruce_log',
    i18nKey: 'block.spruce_log',
    hardness: 2.0,
    flammable: true,
    preferredTool: 'axe',
    soundGroup: 'wood',
    atlasTiles: pillarTiles('spruce_log_top', 'spruce_log_side'),
  }),
  makeBlock({
    baseId: 44,
    id: 'spruce_planks',
    i18nKey: 'block.spruce_planks',
    hardness: 2.0,
    blastResistance: 3.0,
    flammable: true,
    preferredTool: 'axe',
    soundGroup: 'wood',
    atlasTiles: uniformTiles('spruce_planks'),
  }),
  makeBlock({
    baseId: 45,
    id: 'spruce_leaves',
    i18nKey: 'block.spruce_leaves',
    renderLayer: 'cutout',
    solid: true,
    fullCube: true,
    lightTransparent: true,
    opacity: 1,
    hardness: 0.2,
    flammable: true,
    preferredTool: 'hoe',
    soundGroup: 'grass',
    tintType: 'foliage',
    atlasTiles: uniformTiles('spruce_leaves'),
  }),
  makeBlock({
    baseId: 46,
    id: 'jungle_log',
    i18nKey: 'block.jungle_log',
    hardness: 2.0,
    flammable: true,
    preferredTool: 'axe',
    soundGroup: 'wood',
    atlasTiles: pillarTiles('jungle_log_top', 'jungle_log_side'),
  }),
  makeBlock({
    baseId: 47,
    id: 'jungle_planks',
    i18nKey: 'block.jungle_planks',
    hardness: 2.0,
    blastResistance: 3.0,
    flammable: true,
    preferredTool: 'axe',
    soundGroup: 'wood',
    atlasTiles: uniformTiles('jungle_planks'),
  }),
  makeBlock({
    baseId: 48,
    id: 'jungle_leaves',
    i18nKey: 'block.jungle_leaves',
    renderLayer: 'cutout',
    solid: true,
    fullCube: true,
    lightTransparent: true,
    opacity: 1,
    hardness: 0.2,
    flammable: true,
    preferredTool: 'hoe',
    soundGroup: 'grass',
    tintType: 'foliage',
    atlasTiles: uniformTiles('jungle_leaves'),
  }),
  makeBlock({
    baseId: 49,
    id: 'mycelium',
    i18nKey: 'block.mycelium',
    hardness: 0.6,
    preferredTool: 'shovel',
    dropItem: { itemId: 'dirt', minCount: 1, maxCount: 1 },
    soundGroup: 'grass',
    atlasTiles: topSideBottomTiles('mycelium_top', 'mycelium_side', 'dirt'),
  }),
  makeBlock({
    baseId: 50,
    id: 'sculk',
    i18nKey: 'block.sculk',
    hardness: 0.2,
    preferredTool: 'hoe',
    soundGroup: 'grass',
    atlasTiles: uniformTiles('sculk'),
  }),
  makeBlock({
    baseId: 51,
    id: 'lava',
    i18nKey: 'block.lava',
    shape: 'fluid',
    renderLayer: 'translucent',
    solid: false,
    fullCube: false,
    lightTransparent: true,
    opacity: 2,
    emission: 15,
    hardness: -1,
    replaceable: true,
    isFluid: true,
    soundGroup: 'lava',
    atlasTiles: uniformTiles('lava'),
  }),
  makeBlock({
    baseId: 52,
    id: 'glowstone',
    i18nKey: 'block.glowstone',
    emission: 15,
    hardness: 0.3,
    dropItem: { itemId: 'glowstone_dust', minCount: 2, maxCount: 4 },
    soundGroup: 'glass',
    atlasTiles: uniformTiles('glowstone'),
  }),
  makeBlock({
    baseId: 53,
    id: 'lantern',
    i18nKey: 'block.lantern',
    shape: 'torch',
    renderLayer: 'cutout',
    solid: false,
    fullCube: false,
    lightTransparent: true,
    opacity: 0,
    emission: 15,
    hardness: 3.5,
    preferredTool: 'pickaxe',
    minToolTier: 1,
    soundGroup: 'metal',
    atlasTiles: uniformTiles('lantern'),
  }),
  makeBlock({
    baseId: 54,
    id: 'soul_torch',
    i18nKey: 'block.soul_torch',
    shape: 'torch',
    renderLayer: 'cutout',
    solid: false,
    fullCube: false,
    lightTransparent: true,
    opacity: 0,
    emission: 10,
    hardness: 0.0,
    soundGroup: 'wood',
    atlasTiles: uniformTiles('soul_torch'),
  }),
  makeBlock({
    baseId: 55,
    id: 'redstone_torch',
    i18nKey: 'block.redstone_torch',
    shape: 'torch',
    renderLayer: 'cutout',
    solid: false,
    fullCube: false,
    lightTransparent: true,
    opacity: 0,
    emission: 7,
    hardness: 0.0,
    soundGroup: 'wood',
    atlasTiles: uniformTiles('redstone_torch'),
  }),
  makeBlock({
    baseId: 56,
    id: 'magma_block',
    i18nKey: 'block.magma_block',
    emission: 3,
    hardness: 0.5,
    preferredTool: 'pickaxe',
    minToolTier: 1,
    soundGroup: 'stone',
    atlasTiles: uniformTiles('magma_block'),
  }),
  makeBlock({
    baseId: 57,
    id: 'copper_ore',
    i18nKey: 'block.copper_ore',
    hardness: 3.0,
    preferredTool: 'pickaxe',
    minToolTier: 2,
    dropItem: { itemId: 'raw_copper', minCount: 2, maxCount: 5 },
    soundGroup: 'stone',
    atlasTiles: uniformTiles('copper_ore'),
  }),
  makeBlock({
    baseId: 58,
    id: 'redstone_ore',
    i18nKey: 'block.redstone_ore',
    hardness: 3.0,
    preferredTool: 'pickaxe',
    minToolTier: 3,
    dropItem: { itemId: 'redstone', minCount: 4, maxCount: 5 },
    soundGroup: 'stone',
    atlasTiles: uniformTiles('redstone_ore'),
  }),
  makeBlock({
    baseId: 59,
    id: 'lapis_ore',
    i18nKey: 'block.lapis_ore',
    hardness: 3.0,
    preferredTool: 'pickaxe',
    minToolTier: 2,
    dropItem: { itemId: 'lapis_lazuli', minCount: 4, maxCount: 9 },
    soundGroup: 'stone',
    atlasTiles: uniformTiles('lapis_ore'),
  }),
  makeBlock({
    baseId: 60,
    id: 'emerald_ore',
    i18nKey: 'block.emerald_ore',
    hardness: 3.0,
    preferredTool: 'pickaxe',
    minToolTier: 3,
    dropItem: { itemId: 'emerald', minCount: 1, maxCount: 1 },
    soundGroup: 'stone',
    atlasTiles: uniformTiles('emerald_ore'),
  }),
  makeBlock({
    baseId: 61,
    id: 'copper_block',
    i18nKey: 'block.copper_block',
    hardness: 3.0,
    blastResistance: 6.0,
    preferredTool: 'pickaxe',
    minToolTier: 2,
    soundGroup: 'metal',
    atlasTiles: uniformTiles('copper_block'),
  }),
  makeBlock({
    baseId: 62,
    id: 'exposed_copper',
    i18nKey: 'block.exposed_copper',
    hardness: 3.0,
    blastResistance: 6.0,
    preferredTool: 'pickaxe',
    minToolTier: 2,
    soundGroup: 'metal',
    atlasTiles: uniformTiles('exposed_copper'),
  }),
  makeBlock({
    baseId: 63,
    id: 'weathered_copper',
    i18nKey: 'block.weathered_copper',
    hardness: 3.0,
    blastResistance: 6.0,
    preferredTool: 'pickaxe',
    minToolTier: 2,
    soundGroup: 'metal',
    atlasTiles: uniformTiles('weathered_copper'),
  }),
  makeBlock({
    baseId: 64,
    id: 'oxidized_copper',
    i18nKey: 'block.oxidized_copper',
    hardness: 3.0,
    blastResistance: 6.0,
    preferredTool: 'pickaxe',
    minToolTier: 2,
    soundGroup: 'metal',
    atlasTiles: uniformTiles('oxidized_copper'),
  }),
  makeBlock({
    baseId: 65,
    id: 'farmland',
    i18nKey: 'block.farmland',
    hardness: 0.6,
    preferredTool: 'shovel',
    dropItem: { itemId: 'dirt', minCount: 1, maxCount: 1 },
    soundGroup: 'grass',
    atlasTiles: topSideBottomTiles('farmland_dry', 'dirt', 'dirt'),
  }),
  makeBlock({
    baseId: 66,
    id: 'wheat',
    i18nKey: 'block.wheat',
    shape: 'cross',
    renderLayer: 'cutout',
    solid: false,
    fullCube: false,
    lightTransparent: true,
    opacity: 0,
    hardness: 0.0,
    dropItem: { itemId: 'wheat_seeds', minCount: 1, maxCount: 1 },
    soundGroup: 'grass',
    atlasTiles: uniformTiles('wheat_7'),
  }),
  makeBlock({
    baseId: 67,
    id: 'fire',
    i18nKey: 'block.fire',
    shape: 'cross',
    renderLayer: 'cutout',
    solid: false,
    fullCube: false,
    lightTransparent: true,
    opacity: 0,
    emission: 15,
    hardness: 0.0,
    replaceable: true,
    soundGroup: 'wool',
    atlasTiles: uniformTiles('fire'),
  }),
  makeBlock({
    baseId: 68,
    id: 'anvil',
    i18nKey: 'block.anvil',
    hardness: 5.0,
    blastResistance: 1200,
    gravity: true,
    preferredTool: 'pickaxe',
    minToolTier: 1,
    soundGroup: 'metal',
    atlasTiles: uniformTiles('anvil'),
  }),
  makeBlock({
    baseId: 69,
    id: 'concrete_powder',
    i18nKey: 'block.concrete_powder',
    hardness: 0.5,
    gravity: true,
    preferredTool: 'shovel',
    soundGroup: 'sand',
    atlasTiles: uniformTiles('concrete_powder'),
  }),
  makeBlock({
    baseId: 70,
    id: 'vines',
    i18nKey: 'block.vines',
    shape: 'cross',
    renderLayer: 'cutout',
    solid: false,
    fullCube: false,
    lightTransparent: true,
    opacity: 0,
    hardness: 0.2,
    replaceable: true,
    climbable: true,
    flammable: true,
    preferredTool: 'axe',
    soundGroup: 'grass',
    tintType: 'foliage',
    atlasTiles: uniformTiles('vines'),
  }),
  makeBlock({
    baseId: 71,
    id: 'brown_mushroom',
    i18nKey: 'block.brown_mushroom',
    shape: 'cross',
    renderLayer: 'cutout',
    solid: false,
    fullCube: false,
    lightTransparent: true,
    opacity: 0,
    emission: 1,
    hardness: 0.0,
    soundGroup: 'grass',
    atlasTiles: uniformTiles('brown_mushroom'),
  }),
  makeBlock({
    baseId: 72,
    id: 'red_mushroom',
    i18nKey: 'block.red_mushroom',
    shape: 'cross',
    renderLayer: 'cutout',
    solid: false,
    fullCube: false,
    lightTransparent: true,
    opacity: 0,
    hardness: 0.0,
    soundGroup: 'grass',
    atlasTiles: uniformTiles('red_mushroom'),
  }),
]);

export const BLOCK_BY_BASE_ID: readonly (BlockDef | undefined)[] = (() => {
  const arr: (BlockDef | undefined)[] = [];
  for (const def of BLOCK_LIST) {
    arr[def.baseId] = def;
  }
  return arr;
})();

const BLOCK_BY_NAME_MAP = new Map<string, BlockDef>();
for (const def of BLOCK_LIST) {
  BLOCK_BY_NAME_MAP.set(def.id, def);
}
// Alias aligned with src/i18n/types.ts `block.wool_white`
BLOCK_BY_NAME_MAP.set('wool_white', BLOCK_BY_NAME_MAP.get('white_wool')!);

export const BLOCK_IDS: Readonly<Record<BlockName, BlockStateId>> = {
  air: 0,
  stone: 1,
  smooth_stone: 2,
  cobblestone: 3,
  dirt: 4,
  grass_block: 5,
  bedrock: 6,
  sand: 7,
  gravel: 8,
  oak_log: 9,
  oak_planks: 10,
  oak_leaves: 11,
  oak_slab: 12,
  stone_slab: 13,
  oak_stairs: 14,
  stone_stairs: 15,
  oak_fence: 16,
  cobblestone_wall: 17,
  oak_door: 18,
  glass: 19,
  torch: 20,
  water: 21,
  ice: 22,
  soul_sand: 23,
  coal_ore: 24,
  coal_block: 25,
  iron_ore: 26,
  iron_block: 27,
  gold_ore: 28,
  gold_block: 29,
  diamond_ore: 30,
  obsidian: 31,
  white_wool: 32,
  tall_grass: 33,
  poppy: 34,
  crafting_table: 35,
  chest: 36,
  ladder: 37,
  hay_block: 38,
  deepslate: 39,
  sandstone: 40,
  snow: 41,
  snow_block: 42,
  spruce_log: 43,
  spruce_planks: 44,
  spruce_leaves: 45,
  jungle_log: 46,
  jungle_planks: 47,
  jungle_leaves: 48,
  mycelium: 49,
  sculk: 50,
  lava: 51,
  glowstone: 52,
  lantern: 53,
  soul_torch: 54,
  redstone_torch: 55,
  magma_block: 56,
  copper_ore: 57,
  redstone_ore: 58,
  lapis_ore: 59,
  emerald_ore: 60,
  copper_block: 61,
  exposed_copper: 62,
  weathered_copper: 63,
  oxidized_copper: 64,
  farmland: 65,
  wheat: 66,
  fire: 67,
  anvil: 68,
  concrete_powder: 69,
  vines: 70,
  brown_mushroom: 71,
  red_mushroom: 72,
};

const CARDINALS: readonly CardinalDirection[] = ['north', 'east', 'south', 'west'];

function cardinalToBits(facing: CardinalDirection | undefined): number {
  switch (facing) {
    case 'east':
      return 1;
    case 'south':
      return 2;
    case 'west':
      return 3;
    case 'north':
    default:
      return 0;
  }
}

function bitsToCardinal(bits: number): CardinalDirection {
  return CARDINALS[bits & 0x3] ?? 'north';
}

export function getBaseBlockId(stateId: BlockStateId): number {
  return stateId & BLOCK_BASE_ID_MASK;
}

export function getStateVariant(stateId: BlockStateId): number {
  return (stateId >>> BLOCK_VARIANT_SHIFT) & BLOCK_VARIANT_MASK;
}

export function getBlockDef(stateId: BlockStateId): BlockDef {
  const baseId = stateId & BLOCK_BASE_ID_MASK;
  return BLOCK_BY_BASE_ID[baseId] ?? BLOCK_LIST[0]!;
}

export function getBlockByName(name: string): BlockDef | undefined {
  const normalized = name.trim().toLowerCase().replace(/^minecraft:/, '');
  return BLOCK_BY_NAME_MAP.get(normalized);
}

export function isLeavesBlock(stateId: BlockStateId): boolean {
  const base = stateId & BLOCK_BASE_ID_MASK;
  return (
    base === BLOCK_IDS.oak_leaves ||
    base === BLOCK_IDS.spruce_leaves ||
    base === BLOCK_IDS.jungle_leaves
  );
}

export function isLogBlock(stateId: BlockStateId): boolean {
  const base = stateId & BLOCK_BASE_ID_MASK;
  return (
    base === BLOCK_IDS.oak_log ||
    base === BLOCK_IDS.spruce_log ||
    base === BLOCK_IDS.jungle_log
  );
}

export function isGravityBlock(stateId: BlockStateId): boolean {
  const base = stateId & BLOCK_BASE_ID_MASK;
  return (
    base === BLOCK_IDS.sand ||
    base === BLOCK_IDS.gravel ||
    base === BLOCK_IDS.anvil ||
    base === BLOCK_IDS.concrete_powder ||
    getBlockDef(stateId).gravity
  );
}

export function isFlammableBlock(stateId: BlockStateId): boolean {
  const base = stateId & BLOCK_BASE_ID_MASK;
  return (
    base === BLOCK_IDS.oak_log ||
    base === BLOCK_IDS.oak_planks ||
    base === BLOCK_IDS.oak_leaves ||
    base === BLOCK_IDS.oak_slab ||
    base === BLOCK_IDS.oak_stairs ||
    base === BLOCK_IDS.oak_fence ||
    base === BLOCK_IDS.white_wool ||
    base === BLOCK_IDS.tall_grass ||
    getBlockDef(stateId).flammable
  );
}

export function encodeBlockState(
  blockOrName: BlockStateId | string,
  props: BlockProperties = {},
): BlockStateId {
  const def = typeof blockOrName === 'string' ? getBlockByName(blockOrName) : getBlockDef(blockOrName);
  if (!def || def.baseId === 0) {
    return 0;
  }

  let variant = 0;
  switch (def.shape) {
    case 'slab': {
      const halfBits = props.half === 'top' ? 1 : props.half === 'double' ? 2 : 0;
      const waterBit = props.waterlogged ? 4 : 0;
      variant = halfBits | waterBit;
      break;
    }
    case 'stairs': {
      const facingBits = cardinalToBits(props.facing);
      const topBit = props.half === 'top' ? 4 : 0;
      const waterBit = props.waterlogged ? 8 : 0;
      variant = facingBits | topBit | waterBit;
      break;
    }
    case 'door': {
      const facingBits = cardinalToBits(props.facing);
      const openBit = props.open ? 4 : 0;
      const upperBit = props.doorHalf === 'upper' ? 8 : 0;
      variant = facingBits | openBit | upperBit;
      break;
    }
    case 'fluid': {
      variant = Math.max(0, Math.min(15, Math.floor(props.level ?? 0)));
      break;
    }
    case 'ladder':
    case 'torch': {
      if (props.facing !== undefined) {
        variant = cardinalToBits(props.facing);
      }
      break;
    }
    case 'cross': {
      if (def.id === 'wheat' && props.age !== undefined) {
        variant = Math.max(0, Math.min(7, Math.floor(props.age)));
      }
      break;
    }
    case 'full': {
      if (isLeavesBlock(def.baseId)) {
        variant = props.persistent ? 1 : 0;
      } else if (def.id === 'farmland' && props.moisture !== undefined) {
        variant = Math.max(0, Math.min(7, Math.floor(props.moisture)));
      } else if (props.facing !== undefined) {
        variant = cardinalToBits(props.facing);
      }
      break;
    }
    default:
      variant = 0;
      break;
  }

  return ((variant & BLOCK_VARIANT_MASK) << BLOCK_VARIANT_SHIFT) | def.baseId;
}

export function decodeBlockState(stateId: BlockStateId): { block: BlockDef; properties: BlockProperties } {
  const block = getBlockDef(stateId);
  const variant = getStateVariant(stateId);
  const properties: BlockProperties = {};

  switch (block.shape) {
    case 'slab': {
      const halfBits = variant & 0x3;
      properties.half = halfBits === 1 ? 'top' : halfBits === 2 ? 'double' : 'bottom';
      if ((variant & 4) !== 0) {
        properties.waterlogged = true;
      }
      break;
    }
    case 'stairs': {
      properties.facing = bitsToCardinal(variant & 0x3);
      properties.half = (variant & 4) !== 0 ? 'top' : 'bottom';
      if ((variant & 8) !== 0) {
        properties.waterlogged = true;
      }
      break;
    }
    case 'door': {
      properties.facing = bitsToCardinal(variant & 0x3);
      properties.open = (variant & 4) !== 0;
      properties.doorHalf = (variant & 8) !== 0 ? 'upper' : 'lower';
      break;
    }
    case 'fluid': {
      properties.level = variant & 0xf;
      break;
    }
    case 'ladder':
    case 'torch': {
      properties.facing = bitsToCardinal(variant & 0x3);
      break;
    }
    case 'cross': {
      if (block.id === 'wheat') {
        properties.age = variant & 0x7;
      }
      break;
    }
    default:
      if (isLeavesBlock(block.baseId)) {
        if ((variant & 1) !== 0) {
          properties.persistent = true;
        }
      } else if (block.id === 'farmland') {
        properties.moisture = variant & 0x7;
      } else if (block.id === 'chest' && variant !== 0) {
        properties.facing = bitsToCardinal(variant & 0x3);
      }
      break;
  }

  return { block, properties };
}

export function withBlockProperties(
  stateId: BlockStateId,
  patch: Partial<BlockProperties>,
): BlockStateId {
  const { block, properties } = decodeBlockState(stateId);
  if (block.baseId === 0) {
    return 0;
  }
  return encodeBlockState(block.baseId, { ...properties, ...patch });
}

export function isBlockSolid(stateId: BlockStateId): boolean {
  return getBlockDef(stateId).solid;
}

export function isBlockOpaqueForCulling(stateId: BlockStateId): boolean {
  const def = getBlockDef(stateId);
  if (def.shape === 'slab') {
    return (getStateVariant(stateId) & 0x3) === 2;
  }
  return def.fullCube && !def.lightTransparent;
}

export function isBlockLightTransparent(stateId: BlockStateId): boolean {
  const def = getBlockDef(stateId);
  if (def.shape === 'slab' && (getStateVariant(stateId) & 0x3) === 2) {
    return false;
  }
  return def.lightTransparent;
}

export function getBlockOpacity(stateId: BlockStateId): number {
  const def = getBlockDef(stateId);
  if (def.shape === 'slab' && (getStateVariant(stateId) & 0x3) === 2) {
    return 15;
  }
  return def.opacity;
}

export function getBlockEmission(stateId: BlockStateId): number {
  return getBlockDef(stateId).emission;
}

export function computeBlockDrops(
  stateId: BlockStateId,
  toolTier: number,
  toolCategory?: ToolCategory,
): { itemId: string; count: number }[] {
  const { block, properties } = decodeBlockState(stateId);
  if (block.baseId === 0 || block.hardness < 0 || block.isFluid || block.id === 'fire') {
    return [];
  }

  // Enforce required harvest tier when minToolTier > 0
  if (block.minToolTier > 0) {
    const validTool = block.preferredTool === undefined || toolCategory === block.preferredTool;
    if (!validTool || toolTier < block.minToolTier) {
      return [];
    }
  }

  if (block.id === 'glass' || block.id === 'ice' || block.id === 'tall_grass') {
    return [];
  }
  if (isLeavesBlock(block.baseId)) {
    return toolCategory === 'shears' ? [{ itemId: block.id, count: 1 }] : [];
  }
  if (block.id === 'wheat') {
    return (properties.age ?? 0) >= 7
      ? [
          { itemId: 'wheat_item', count: 1 },
          { itemId: 'wheat_seeds', count: 2 },
        ]
      : [{ itemId: 'wheat_seeds', count: 1 }];
  }
  if (block.id === 'stone') {
    return [{ itemId: 'cobblestone', count: 1 }];
  }
  if (block.id === 'grass_block') {
    return [{ itemId: 'dirt', count: 1 }];
  }
  if (block.id === 'coal_ore') {
    return [{ itemId: 'coal', count: 1 }];
  }
  if (block.id === 'iron_ore') {
    return [{ itemId: 'raw_iron', count: 1 }];
  }
  if (block.id === 'gold_ore') {
    return [{ itemId: 'raw_gold', count: 1 }];
  }
  if (block.id === 'diamond_ore') {
    return [{ itemId: 'diamond', count: 1 }];
  }
  if (block.dropItem) {
    return [{ itemId: block.dropItem.itemId, count: block.dropItem.minCount }];
  }
  if (block.shape === 'slab' && properties.half === 'double') {
    return [{ itemId: block.id, count: 2 }];
  }
  return [{ itemId: block.id, count: 1 }];
}

const SNOW_SEL_BOX: readonly AABB[] = Object.freeze([
  { minX: 0, minY: 0, minZ: 0, maxX: 1, maxY: 0.125, maxZ: 1 },
]);

/**
 * Returns local `[0..1]` collision boxes for physics resolution.
 */
export function getBlockCollisionBoxes(stateId: BlockStateId): readonly AABB[] {
  const def = getBlockDef(stateId);
  if (!def.solid) {
    return EMPTY_BOXES;
  }

  const variant = getStateVariant(stateId);
  switch (def.shape) {
    case 'full':
      if (def.id === 'soul_sand') {
        return SOUL_SAND_BOX;
      }
      if (def.id === 'chest') {
        return CHEST_BOX;
      }
      return FULL_BOX;
    case 'slab': {
      const half = variant & 0x3;
      if (half === 1) {
        return SLAB_TOP_BOX;
      }
      if (half === 2) {
        return FULL_BOX;
      }
      return SLAB_BOTTOM_BOX;
    }
    case 'stairs': {
      const facing = bitsToCardinal(variant & 0x3);
      const isTop = (variant & 4) !== 0;
      const baseSlab: AABB = isTop
        ? { minX: 0, minY: 0.5, minZ: 0, maxX: 1, maxY: 1, maxZ: 1 }
        : { minX: 0, minY: 0, minZ: 0, maxX: 1, maxY: 0.5, maxZ: 1 };
      const stepMinY = isTop ? 0 : 0.5;
      const stepMaxY = isTop ? 0.5 : 1;
      let stepBox: AABB;
      if (facing === 'north') {
        stepBox = { minX: 0, minY: stepMinY, minZ: 0, maxX: 1, maxY: stepMaxY, maxZ: 0.5 };
      } else if (facing === 'south') {
        stepBox = { minX: 0, minY: stepMinY, minZ: 0.5, maxX: 1, maxY: stepMaxY, maxZ: 1 };
      } else if (facing === 'east') {
        stepBox = { minX: 0.5, minY: stepMinY, minZ: 0, maxX: 1, maxY: stepMaxY, maxZ: 1 };
      } else {
        stepBox = { minX: 0, minY: stepMinY, minZ: 0, maxX: 0.5, maxY: stepMaxY, maxZ: 1 };
      }
      return [baseSlab, stepBox];
    }
    case 'fence':
      return FENCE_BOX;
    case 'wall':
      return WALL_BOX;
    case 'door': {
      const facing = bitsToCardinal(variant & 0x3);
      const open = (variant & 4) !== 0;
      const closedAcrossX = facing === 'east' || facing === 'west';
      if (!open) {
        return closedAcrossX
          ? [{ minX: 0.375, minY: 0, minZ: 0, maxX: 0.625, maxY: 1, maxZ: 1 }]
          : [{ minX: 0, minY: 0, minZ: 0.375, maxX: 1, maxY: 1, maxZ: 0.625 }];
      }
      // Open doorway swings leaf to side edge (`<= 0.1875`), leaving center `[0.2..0.8]` passable.
      return closedAcrossX
        ? [{ minX: 0, minY: 0, minZ: 0, maxX: 1, maxY: 1, maxZ: 0.1875 }]
        : [{ minX: 0, minY: 0, minZ: 0, maxX: 0.1875, maxY: 1, maxZ: 1 }];
    }
    default:
      return EMPTY_BOXES;
  }
}

/**
 * Returns local `[0..1]` selection/outline boxes for DDA raycasting.
 */
export function getBlockSelectionBoxes(stateId: BlockStateId): readonly AABB[] {
  const def = getBlockDef(stateId);
  if (def.baseId === 0 || def.isFluid) {
    return EMPTY_BOXES;
  }
  switch (def.shape) {
    case 'torch':
      return TORCH_SEL_BOX;
    case 'cross':
      return CROSS_SEL_BOX;
    case 'fence':
    case 'wall':
      return FENCE_SEL_BOX;
    case 'ladder':
      return FULL_BOX;
    case 'snow':
      return SNOW_SEL_BOX;
    case 'full':
      return def.id === 'chest' ? CHEST_BOX : FULL_BOX;
    default:
      return getBlockCollisionBoxes(stateId);
  }
}
