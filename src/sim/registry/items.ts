import { de, en, formatTemplate, t, type Locale, type TranslationKey } from '../../i18n';
import { BLOCK_IDS, BLOCK_LIST, type BlockName, type BlockStateId, type ToolCategory } from './blocks';

export type ItemId = string;

export interface ItemDef {
  readonly id: ItemId;
  readonly i18nKey: TranslationKey;
  readonly maxStack: 64 | 16 | 1;
  readonly placesBlock?: BlockStateId;
  readonly toolCategory?: ToolCategory;
  readonly toolTier?: number;
  readonly miningSpeed?: number;
  readonly maxDurability?: number;
}

export interface ItemStack {
  itemId: ItemId;
  count: number;
  durability?: number;
}

const ITEM_MAP = new Map<string, ItemDef>();
const ITEM_ALIASES = new Map<string, string>();

// Register all placeable blocks (excluding air)
for (const block of BLOCK_LIST) {
  if (block.baseId === 0 || block.id === 'water') {
    continue;
  }
  ITEM_MAP.set(block.id, {
    id: block.id,
    i18nKey: block.i18nKey,
    maxStack: 64,
    placesBlock: block.baseId,
  });
}

ITEM_ALIASES.set('wool_white', 'white_wool');

const BASIC_M2_ITEMS: readonly ItemDef[] = [
  { id: 'bucket', i18nKey: 'item.bucket', maxStack: 16 },
  { id: 'water_bucket', i18nKey: 'item.water_bucket', maxStack: 1, placesBlock: BLOCK_IDS.water },
  { id: 'lava_bucket', i18nKey: 'item.lava_bucket', maxStack: 1, placesBlock: BLOCK_IDS.lava },
  { id: 'shears', i18nKey: 'item.shears', maxStack: 1, toolCategory: 'shears', toolTier: 1, miningSpeed: 5, maxDurability: 238 },
  // Pickaxes
  { id: 'wooden_pickaxe', i18nKey: 'item.wooden_pickaxe', maxStack: 1, toolCategory: 'pickaxe', toolTier: 1, miningSpeed: 2, maxDurability: 59 },
  { id: 'stone_pickaxe', i18nKey: 'item.stone_pickaxe', maxStack: 1, toolCategory: 'pickaxe', toolTier: 2, miningSpeed: 4, maxDurability: 131 },
  { id: 'iron_pickaxe', i18nKey: 'item.iron_pickaxe', maxStack: 1, toolCategory: 'pickaxe', toolTier: 3, miningSpeed: 6, maxDurability: 250 },
  { id: 'golden_pickaxe', i18nKey: 'item.golden_pickaxe', maxStack: 1, toolCategory: 'pickaxe', toolTier: 1, miningSpeed: 12, maxDurability: 32 },
  { id: 'diamond_pickaxe', i18nKey: 'item.diamond_pickaxe', maxStack: 1, toolCategory: 'pickaxe', toolTier: 4, miningSpeed: 8, maxDurability: 1561 },
  { id: 'netherite_pickaxe', i18nKey: 'item.netherite_pickaxe', maxStack: 1, toolCategory: 'pickaxe', toolTier: 5, miningSpeed: 9, maxDurability: 2031 },
  // Axes
  { id: 'wooden_axe', i18nKey: 'item.wooden_axe', maxStack: 1, toolCategory: 'axe', toolTier: 1, miningSpeed: 2, maxDurability: 59 },
  { id: 'stone_axe', i18nKey: 'item.stone_axe', maxStack: 1, toolCategory: 'axe', toolTier: 2, miningSpeed: 4, maxDurability: 131 },
  { id: 'iron_axe', i18nKey: 'item.iron_axe', maxStack: 1, toolCategory: 'axe', toolTier: 3, miningSpeed: 6, maxDurability: 250 },
  { id: 'golden_axe', i18nKey: 'item.golden_axe', maxStack: 1, toolCategory: 'axe', toolTier: 1, miningSpeed: 12, maxDurability: 32 },
  { id: 'diamond_axe', i18nKey: 'item.diamond_axe', maxStack: 1, toolCategory: 'axe', toolTier: 4, miningSpeed: 8, maxDurability: 1561 },
  { id: 'netherite_axe', i18nKey: 'item.netherite_axe', maxStack: 1, toolCategory: 'axe', toolTier: 5, miningSpeed: 9, maxDurability: 2031 },
  // Shovels
  { id: 'wooden_shovel', i18nKey: 'item.wooden_shovel', maxStack: 1, toolCategory: 'shovel', toolTier: 1, miningSpeed: 2, maxDurability: 59 },
  { id: 'stone_shovel', i18nKey: 'item.stone_shovel', maxStack: 1, toolCategory: 'shovel', toolTier: 2, miningSpeed: 4, maxDurability: 131 },
  { id: 'iron_shovel', i18nKey: 'item.iron_shovel', maxStack: 1, toolCategory: 'shovel', toolTier: 3, miningSpeed: 6, maxDurability: 250 },
  { id: 'golden_shovel', i18nKey: 'item.golden_shovel', maxStack: 1, toolCategory: 'shovel', toolTier: 1, miningSpeed: 12, maxDurability: 32 },
  { id: 'diamond_shovel', i18nKey: 'item.diamond_shovel', maxStack: 1, toolCategory: 'shovel', toolTier: 4, miningSpeed: 8, maxDurability: 1561 },
  { id: 'netherite_shovel', i18nKey: 'item.netherite_shovel', maxStack: 1, toolCategory: 'shovel', toolTier: 5, miningSpeed: 9, maxDurability: 2031 },
  // Hoes
  { id: 'wooden_hoe', i18nKey: 'item.wooden_hoe', maxStack: 1, toolCategory: 'hoe', toolTier: 1, miningSpeed: 2, maxDurability: 59 },
  { id: 'stone_hoe', i18nKey: 'item.stone_hoe', maxStack: 1, toolCategory: 'hoe', toolTier: 2, miningSpeed: 4, maxDurability: 131 },
  { id: 'iron_hoe', i18nKey: 'item.iron_hoe', maxStack: 1, toolCategory: 'hoe', toolTier: 3, miningSpeed: 6, maxDurability: 250 },
  { id: 'golden_hoe', i18nKey: 'item.golden_hoe', maxStack: 1, toolCategory: 'hoe', toolTier: 1, miningSpeed: 12, maxDurability: 32 },
  { id: 'diamond_hoe', i18nKey: 'item.diamond_hoe', maxStack: 1, toolCategory: 'hoe', toolTier: 4, miningSpeed: 8, maxDurability: 1561 },
  { id: 'netherite_hoe', i18nKey: 'item.netherite_hoe', maxStack: 1, toolCategory: 'hoe', toolTier: 5, miningSpeed: 9, maxDurability: 2031 },
  // Swords
  { id: 'wooden_sword', i18nKey: 'item.wooden_sword', maxStack: 1, toolCategory: 'hoe', toolTier: 1, miningSpeed: 1.5, maxDurability: 59 },
  { id: 'stone_sword', i18nKey: 'item.stone_sword', maxStack: 1, toolCategory: 'hoe', toolTier: 2, miningSpeed: 1.5, maxDurability: 131 },
  { id: 'iron_sword', i18nKey: 'item.iron_sword', maxStack: 1, toolCategory: 'hoe', toolTier: 3, miningSpeed: 1.5, maxDurability: 250 },
  { id: 'golden_sword', i18nKey: 'item.golden_sword', maxStack: 1, toolCategory: 'hoe', toolTier: 1, miningSpeed: 1.5, maxDurability: 32 },
  { id: 'diamond_sword', i18nKey: 'item.diamond_sword', maxStack: 1, toolCategory: 'hoe', toolTier: 4, miningSpeed: 1.5, maxDurability: 1561 },
  { id: 'netherite_sword', i18nKey: 'item.netherite_sword', maxStack: 1, toolCategory: 'hoe', toolTier: 5, miningSpeed: 1.5, maxDurability: 2031 },
  // Resources & drops
  { id: 'coal', i18nKey: 'item.coal', maxStack: 64 },
  { id: 'raw_iron', i18nKey: 'item.raw_iron', maxStack: 64 },
  { id: 'raw_copper', i18nKey: 'item.raw_copper', maxStack: 64 },
  { id: 'raw_gold', i18nKey: 'item.raw_gold', maxStack: 64 },
  { id: 'diamond', i18nKey: 'item.diamond', maxStack: 64 },
  { id: 'emerald', i18nKey: 'item.emerald', maxStack: 64 },
  { id: 'lapis_lazuli', i18nKey: 'item.lapis_lazuli', maxStack: 64 },
  { id: 'redstone', i18nKey: 'item.redstone', maxStack: 64 },
  { id: 'wheat_seeds', i18nKey: 'item.wheat_seeds', maxStack: 64, placesBlock: BLOCK_IDS.wheat },
  { id: 'wheat_item', i18nKey: 'item.wheat_item', maxStack: 64 },
  { id: 'flint', i18nKey: 'item.flint', maxStack: 64 },
  { id: 'glowstone_dust', i18nKey: 'item.glowstone_dust', maxStack: 64 },
];

for (const item of BASIC_M2_ITEMS) {
  ITEM_MAP.set(item.id, item);
}

export const ITEM_LIST: readonly ItemDef[] = Object.freeze([...ITEM_MAP.values()]);

export function resolveItemId(raw: string): ItemId | null {
  const normalized = raw.trim().toLowerCase().replace(/^minecraft:/, '');
  if (ITEM_MAP.has(normalized)) {
    return normalized;
  }
  const aliased = ITEM_ALIASES.get(normalized);
  if (aliased && ITEM_MAP.has(aliased)) {
    return aliased;
  }
  return null;
}

export function getItemDef(itemId: string): ItemDef | undefined {
  const resolved = resolveItemId(itemId);
  return resolved ? ITEM_MAP.get(resolved) : undefined;
}

export function getItemDisplayName(itemId: string, locale?: Locale): string {
  const def = getItemDef(itemId);
  if (!def) {
    return itemId;
  }
  if (locale === 'en') {
    return formatTemplate(en[def.i18nKey]);
  }
  if (locale === 'de') {
    return formatTemplate(de[def.i18nKey]);
  }
  return t(def.i18nKey);
}

export function createItemStack(itemId: BlockName | ItemId, count = 1): ItemStack | null {
  const def = getItemDef(itemId);
  if (!def) {
    return null;
  }
  const clampedCount = Math.max(1, Math.min(def.maxStack, Math.floor(count)));
  return {
    itemId: def.id,
    count: clampedCount,
    ...(def.maxDurability !== undefined ? { durability: def.maxDurability } : {}),
  };
}
