import { describe, expect, it } from 'vitest';
import { BIOME_LIST, getBiomeByNumericId, getBiomeDef } from '../../src/sim/registry/biomes';
import {
  BLOCK_IDS,
  BLOCK_LIST,
  decodeBlockState,
  encodeBlockState,
  getBlockByName,
  getBlockCollisionBoxes,
  getBlockDef,
  getBlockEmission,
  getBlockOpacity,
  getBlockSelectionBoxes,
  isBlockLightTransparent,
  isBlockOpaqueForCulling,
  withBlockProperties,
} from '../../src/sim/registry/blocks';
import {
  createItemStack,
  getItemDef,
  getItemDisplayName,
  resolveItemId,
} from '../../src/sim/registry/items';

describe('registry/blocks', () => {
  it('registers air=0 and all M1 blocks with unique IDs and valid i18n keys', () => {
    expect(BLOCK_IDS.air).toBe(0);
    expect(getBlockDef(0).id).toBe('air');
    expect(BLOCK_LIST.length).toBeGreaterThanOrEqual(38);

    const seenIds = new Set<number>();
    const seenNames = new Set<string>();
    for (const def of BLOCK_LIST) {
      expect(seenIds.has(def.baseId)).toBe(false);
      expect(seenNames.has(def.id)).toBe(false);
      seenIds.add(def.baseId);
      seenNames.add(def.id);
    }

    expect(getBlockByName('white_wool')?.baseId).toBe(BLOCK_IDS.white_wool);
    expect(getBlockByName('wool_white')?.baseId).toBe(BLOCK_IDS.white_wool);
    expect(getBlockByName('minecraft:stone')?.baseId).toBe(BLOCK_IDS.stone);
  });

  it('encodes and decodes block state properties cleanly within uint16', () => {
    const topSlab = encodeBlockState('oak_slab', { half: 'top' });
    const doubleSlab = encodeBlockState('oak_slab', { half: 'double' });
    expect(decodeBlockState(topSlab).properties.half).toBe('top');
    expect(decodeBlockState(doubleSlab).properties.half).toBe('double');
    expect(isBlockOpaqueForCulling(topSlab)).toBe(false);
    expect(isBlockOpaqueForCulling(doubleSlab)).toBe(true);
    expect(getBlockOpacity(doubleSlab)).toBe(15);

    const closedDoor = encodeBlockState('oak_door', { facing: 'east', open: false, doorHalf: 'lower' });
    const openDoor = withBlockProperties(closedDoor, { open: true });
    expect(decodeBlockState(openDoor).properties).toEqual({
      facing: 'east',
      open: true,
      doorHalf: 'lower',
    });

    // Closed East door blocks X across full Z=[0..1], open door swings to Z edge [0..0.1875]
    const closedBoxes = getBlockCollisionBoxes(closedDoor);
    const openBoxes = getBlockCollisionBoxes(openDoor);
    expect(closedBoxes[0]!.maxZ - closedBoxes[0]!.minZ).toBe(1);
    expect(openBoxes[0]!.maxZ).toBeLessThan(0.2);
    expect(getBlockSelectionBoxes(openDoor)).toHaveLength(1);
  });

  it('preserves physical material constants (ice, soul_sand, glass, torch, fence, hay_block)', () => {
    expect(getBlockDef(BLOCK_IDS.ice).slipperiness).toBeCloseTo(0.98, 4);
    expect(getBlockDef(BLOCK_IDS.stone).slipperiness).toBeCloseTo(0.6, 4);
    expect(getBlockDef(BLOCK_IDS.soul_sand).speedMultiplier).toBeCloseTo(0.4, 4);
    expect(getBlockDef(BLOCK_IDS.hay_block).fallDamageMultiplier).toBeCloseTo(0.2, 4);

    expect(getBlockDef(BLOCK_IDS.glass).solid).toBe(true);
    expect(isBlockLightTransparent(BLOCK_IDS.glass)).toBe(true);
    expect(getBlockOpacity(BLOCK_IDS.glass)).toBe(0);
    expect(isBlockOpaqueForCulling(BLOCK_IDS.glass)).toBe(false);

    expect(getBlockDef(BLOCK_IDS.torch).solid).toBe(false);
    expect(getBlockEmission(BLOCK_IDS.torch)).toBe(14);
    expect(getBlockCollisionBoxes(BLOCK_IDS.torch)).toHaveLength(0);
    expect(getBlockSelectionBoxes(BLOCK_IDS.torch).length).toBeGreaterThan(0);

    expect(getBlockCollisionBoxes(BLOCK_IDS.oak_fence)[0]!.maxY).toBe(1.5);
    expect(getBlockCollisionBoxes(BLOCK_IDS.cobblestone_wall)[0]!.maxY).toBe(1.5);
  });
});

describe('registry/biomes', () => {
  it('defines all 10 Overworld biomes with distinct tints and sequential numeric IDs', () => {
    expect(BIOME_LIST).toHaveLength(10);
    for (let i = 0; i < BIOME_LIST.length; i += 1) {
      const b = BIOME_LIST[i]!;
      expect(b.numericId).toBe(i);
      expect(getBiomeByNumericId(i).id).toBe(b.id);
      expect(getBiomeDef(b.id).i18nKey).toBe(`biome.${b.id}`);
      for (const ch of [...b.grassTint, ...b.foliageTint, ...b.waterTint]) {
        expect(ch).toBeGreaterThanOrEqual(0);
        expect(ch).toBeLessThanOrEqual(255);
      }
    }
    expect(getBiomeDef('desert').grassTint).not.toEqual(getBiomeDef('jungle').grassTint);
  });
});

describe('registry/items', () => {
  it('resolves aliases, enforces stack caps, and localizes DE/EN item names', () => {
    expect(resolveItemId('minecraft:stone')).toBe('stone');
    expect(resolveItemId('wool_white')).toBe('white_wool');
    expect(resolveItemId('nonexistent_item')).toBeNull();

    expect(getItemDef('stone')?.maxStack).toBe(64);
    expect(getItemDef('wooden_pickaxe')?.maxStack).toBe(1);
    expect(createItemStack('wooden_pickaxe', 5)?.count).toBe(1);
    expect(createItemStack('stone', 100)?.count).toBe(64);

    expect(getItemDisplayName('cobblestone', 'de')).toBe('Bruchstein');
    expect(getItemDisplayName('cobblestone', 'en')).toBe('Cobblestone');
    expect(getItemDisplayName('white_wool', 'de')).toBe('Weiße Wolle');
  });
});
