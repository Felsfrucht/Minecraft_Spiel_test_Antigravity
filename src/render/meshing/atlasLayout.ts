/**
 * Deterministic 32×32 tile layout (16×16 px tiles in a 512×512 procedural atlas).
 * Pure TypeScript — zero DOM or Three.js dependencies.
 */

export const ATLAS_GRID_SIZE = 32;
export const TILE_SIZE_PX = 16;
export const ATLAS_SIZE_PX = ATLAS_GRID_SIZE * TILE_SIZE_PX; // 512

export interface AtlasTileCoord {
  readonly id: string;
  readonly col: number;
  readonly row: number;
  readonly u0: number;
  readonly v0: number;
  readonly u1: number;
  readonly v1: number;
}

const TILE_LIST: readonly string[] = [
  'missing',
  'stone',
  'smooth_stone',
  'cobblestone',
  'dirt',
  'grass_top',
  'grass_side',
  'bedrock',
  'sand',
  'gravel',
  'oak_log_top',
  'oak_log_side',
  'oak_planks',
  'oak_leaves',
  'oak_door_bottom',
  'oak_door_top',
  'glass',
  'torch',
  'water',
  'ice',
  'soul_sand',
  'coal_ore',
  'coal_block',
  'iron_ore',
  'iron_block',
  'gold_ore',
  'gold_block',
  'diamond_ore',
  'obsidian',
  'white_wool',
  'tall_grass',
  'poppy',
  'crafting_table_top',
  'crafting_table_front',
  'crafting_table_side',
  'chest_top',
  'chest_front',
  'chest_side',
  'ladder',
  'hay_block_top',
  'hay_block_side',
  'destroy_stage_0',
  'destroy_stage_1',
  'destroy_stage_2',
  'destroy_stage_3',
  'destroy_stage_4',
  'destroy_stage_5',
  'destroy_stage_6',
  'destroy_stage_7',
  'destroy_stage_8',
  'destroy_stage_9',
  'water_bucket',
  'wooden_pickaxe',
  'stone_pickaxe',
  'iron_pickaxe',
  'diamond_pickaxe',
  'wooden_axe',
  'wooden_shovel',
  'wooden_sword',
  'deepslate',
  'sandstone',
  'snow',
  'spruce_log_top',
  'spruce_log_side',
  'spruce_planks',
  'spruce_leaves',
  'jungle_log_top',
  'jungle_log_side',
  'jungle_planks',
  'jungle_leaves',
  'mycelium_top',
  'mycelium_side',
  'sculk',
  'lava',
  'glowstone',
  'lantern',
  'soul_torch',
  'redstone_torch',
  'magma_block',
  'copper_ore',
  'redstone_ore',
  'lapis_ore',
  'emerald_ore',
  'copper_block',
  'exposed_copper',
  'weathered_copper',
  'oxidized_copper',
  'farmland_dry',
  'farmland_wet',
  'wheat_0',
  'wheat_7',
  'fire',
  'anvil',
  'concrete_powder',
  'vines',
  'brown_mushroom',
  'red_mushroom',
  'golden_pickaxe',
  'netherite_pickaxe',
  'stone_axe',
  'iron_axe',
  'golden_axe',
  'diamond_axe',
  'netherite_axe',
  'stone_shovel',
  'iron_shovel',
  'golden_shovel',
  'diamond_shovel',
  'netherite_shovel',
  'wooden_hoe',
  'stone_hoe',
  'iron_hoe',
  'golden_hoe',
  'diamond_hoe',
  'netherite_hoe',
  'stone_sword',
  'iron_sword',
  'golden_sword',
  'diamond_sword',
  'netherite_sword',
  'shears',
  'bucket',
  'lava_bucket',
  'coal',
  'raw_iron',
  'raw_copper',
  'raw_gold',
  'diamond',
  'emerald',
  'lapis_lazuli',
  'redstone',
  'wheat_seeds',
  'wheat_item',
  'flint',
  'glowstone_dust',
];

const ATLAS_MAP = new Map<string, AtlasTileCoord>();
const ATLAS_LIST: AtlasTileCoord[] = [];

for (let idx = 0; idx < TILE_LIST.length; idx += 1) {
  const id = TILE_LIST[idx]!;
  const col = idx % ATLAS_GRID_SIZE;
  const row = Math.floor(idx / ATLAS_GRID_SIZE);
  // With WebGL Texture flipY=true (default), canvas row=0 sits at top (v = 1.0) and row=31 at bottom (v = 0.0).
  const u0 = col / ATLAS_GRID_SIZE;
  const u1 = (col + 1) / ATLAS_GRID_SIZE;
  const v1 = 1 - row / ATLAS_GRID_SIZE;
  const v0 = 1 - (row + 1) / ATLAS_GRID_SIZE;

  const entry: AtlasTileCoord = Object.freeze({ id, col, row, u0, v0, u1, v1 });
  ATLAS_MAP.set(id, entry);
  ATLAS_LIST.push(entry);
}

export const ATLAS_TILES: readonly AtlasTileCoord[] = Object.freeze(ATLAS_LIST);

export function hasAtlasTile(tileId: string): boolean {
  return ATLAS_MAP.has(tileId);
}

export function getAtlasTileCoord(tileId: string): AtlasTileCoord {
  return ATLAS_MAP.get(tileId) ?? ATLAS_MAP.get('missing')!;
}

export function getBreakStageTileId(stage: number): string {
  const clamped = Math.max(0, Math.min(9, Math.floor(stage)));
  return `destroy_stage_${clamped}`;
}
