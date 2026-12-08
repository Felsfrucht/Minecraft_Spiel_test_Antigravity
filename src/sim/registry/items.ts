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

const BASIC_M1_ITEMS: readonly ItemDef[] = [
  {
    id: 'water_bucket',
    i18nKey: 'item.water_bucket',
    maxStack: 1,
    placesBlock: BLOCK_IDS.water,
  },
  {
    id: 'wooden_pickaxe',
    i18nKey: 'item.wooden_pickaxe',
    maxStack: 1,
    toolCategory: 'pickaxe',
    toolTier: 1,
    miningSpeed: 2,
    maxDurability: 59,
  },
  {
    id: 'stone_pickaxe',
    i18nKey: 'item.stone_pickaxe',
    maxStack: 1,
    toolCategory: 'pickaxe',
    toolTier: 2,
    miningSpeed: 4,
    maxDurability: 131,
  },
  {
    id: 'iron_pickaxe',
    i18nKey: 'item.iron_pickaxe',
    maxStack: 1,
    toolCategory: 'pickaxe',
    toolTier: 3,
    miningSpeed: 6,
    maxDurability: 250,
  },
  {
    id: 'diamond_pickaxe',
    i18nKey: 'item.diamond_pickaxe',
    maxStack: 1,
    toolCategory: 'pickaxe',
    toolTier: 4,
    miningSpeed: 8,
    maxDurability: 1561,
  },
  {
    id: 'wooden_axe',
    i18nKey: 'item.wooden_axe',
    maxStack: 1,
    toolCategory: 'axe',
    toolTier: 1,
    miningSpeed: 2,
    maxDurability: 59,
  },
  {
    id: 'wooden_shovel',
    i18nKey: 'item.wooden_shovel',
    maxStack: 1,
    toolCategory: 'shovel',
    toolTier: 1,
    miningSpeed: 2,
    maxDurability: 59,
  },
  {
    id: 'wooden_sword',
    i18nKey: 'item.wooden_sword',
    maxStack: 1,
    toolCategory: 'hoe',
    toolTier: 1,
    miningSpeed: 1.5,
    maxDurability: 59,
  },
];

for (const item of BASIC_M1_ITEMS) {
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
