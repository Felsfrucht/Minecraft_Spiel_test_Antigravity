import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SUPPORTED_LOCALES,
  de,
  en,
  formatTemplate,
  getLocale,
  isLocale,
  onLocaleChange,
  setLocale,
  t,
  type TranslationKey,
} from '../../src/i18n';

const INITIAL_LOCALE = getLocale();

describe('i18n module', () => {
  beforeEach(() => {
    setLocale('de');
  });

  afterEach(() => {
    setLocale('de');
  });

  it('defaults to German (de) on initial module load', () => {
    expect(INITIAL_LOCALE).toBe('de');
    expect(getLocale()).toBe('de');
    expect(SUPPORTED_LOCALES).toEqual(['de', 'en']);
    expect(isLocale('de')).toBe(true);
    expect(isLocale('en')).toBe(true);
    expect(isLocale('fr')).toBe(false);
  });

  it('has exact key parity and non-empty trimmed strings between de and en', () => {
    const deKeys = Object.keys(de).sort();
    const enKeys = Object.keys(en).sort();

    expect(deKeys).toEqual(enKeys);
    expect(deKeys.length).toBeGreaterThanOrEqual(210);

    for (const key of deKeys as TranslationKey[]) {
      expect(typeof de[key]).toBe('string');
      expect(de[key].trim().length).toBeGreaterThan(0);
      expect(typeof en[key]).toBe('string');
      expect(en[key].trim().length).toBeGreaterThan(0);
    }
  });

  it('maintains identical placeholder sets between de and en for every key', () => {
    const extractPlaceholders = (text: string): string[] => {
      const matches = text.matchAll(/\{([a-zA-Z0-9_]+)\}/g);
      return [...new Set(Array.from(matches, (m) => m[1]))].sort();
    };

    for (const key of Object.keys(de) as TranslationKey[]) {
      expect(extractPlaceholders(de[key]), `Placeholder mismatch on key "${key}"`).toEqual(
        extractPlaceholders(en[key]),
      );
    }
  });

  it('includes all required domain keys (39 M1 block keys, 10 biomes, 5 gamemodes, weather, dimensions, HUD, F3, commands)', () => {
    const requiredBlocks: TranslationKey[] = [
      'block.air',
      'block.stone',
      'block.smooth_stone',
      'block.cobblestone',
      'block.dirt',
      'block.grass_block',
      'block.bedrock',
      'block.sand',
      'block.gravel',
      'block.oak_log',
      'block.oak_planks',
      'block.oak_leaves',
      'block.oak_slab',
      'block.oak_stairs',
      'block.stone_slab',
      'block.stone_stairs',
      'block.oak_fence',
      'block.cobblestone_wall',
      'block.oak_door',
      'block.glass',
      'block.torch',
      'block.water',
      'block.coal_ore',
      'block.coal_block',
      'block.iron_ore',
      'block.iron_block',
      'block.gold_ore',
      'block.diamond_ore',
      'block.obsidian',
      'block.ladder',
      'block.ice',
      'block.soul_sand',
      'block.gold_block',
      'block.wool_white',
      'block.tall_grass',
      'block.poppy',
      'block.crafting_table',
      'block.chest',
      'block.hay_block',
    ];
    const requiredBiomes: TranslationKey[] = [
      'biome.plains',
      'biome.forest',
      'biome.desert',
      'biome.taiga',
      'biome.jungle',
      'biome.swamp',
      'biome.mountains',
      'biome.ocean',
      'biome.mushroom_island',
      'biome.deep_dark',
    ];
    const requiredGamemodes: TranslationKey[] = [
      'gamemode.survival',
      'gamemode.hardcore',
      'gamemode.creative',
      'gamemode.adventure',
      'gamemode.spectator',
    ];
    const requiredCoreKeys: TranslationKey[] = [
      'weather.clear',
      'weather.rain',
      'weather.thunder',
      'dimension.overworld',
      'dimension.nether',
      'dimension.the_end',
      'menu.title',
      'menu.startWorld',
      'menu.pauseTitle',
      'hud.hotbar',
      'f3.coords',
      'f3.biome',
      'cmd.gamemode.success',
      'cmd.tp.success',
      'cmd.give.success',
      'cmd.time.set',
      'cmd.weather.success',
      'cmd.seed.result',
      'cmd.help.header',
      'cmd.error.unknownCommand',
    ];

    const allRequired = [
      ...requiredBlocks,
      ...requiredBiomes,
      ...requiredGamemodes,
      ...requiredCoreKeys,
    ];
    for (const key of allRequired) {
      expect(Object.prototype.hasOwnProperty.call(de, key)).toBe(true);
      expect(Object.prototype.hasOwnProperty.call(en, key)).toBe(true);
    }

    expect(t('gamemode.survival')).toBe('Überleben');
    expect(t('gamemode.creative')).toBe('Kreativ');
    expect(t('gamemode.adventure')).toBe('Abenteuer');
    expect(t('gamemode.spectator')).toBe('Zuschauer');
    expect(t('dimension.overworld')).toBe('Oberwelt');
    expect(t('dimension.the_end')).toBe('Das Ende');
    expect(t('block.cobblestone')).toBe('Bruchstein');
    expect(t('block.smooth_stone')).toBe('Glatter Stein');
    expect(t('block.bedrock')).toBe('Grundgestein');
    expect(t('biome.deep_dark')).toBe('Tiefes Dunkel');
    expect(t('biome.mushroom_island')).toBe('Pilzinsel');

    setLocale('en');
    expect(t('gamemode.survival')).toBe('Survival');
    expect(t('gamemode.creative')).toBe('Creative');
    expect(t('dimension.overworld')).toBe('Overworld');
    expect(t('dimension.the_end')).toBe('The End');
    expect(t('block.cobblestone')).toBe('Cobblestone');
    expect(t('block.smooth_stone')).toBe('Smooth Stone');
    expect(t('biome.deep_dark')).toBe('Deep Dark');
  });

  it('interpolates parameters accurately including zero, repeated keys, $ tokens, and missing params', () => {
    expect(t('cmd.seed.result', { seed: 42 })).toBe('Welt-Seed: 42');
    expect(t('f3.coords', { x: 12.5, y: 64, z: -8 })).toBe('XYZ: 12.5 / 64 / -8');
    expect(t('f3.chunks', { loaded: 49, meshed: 24 })).toBe('Chunks: 49 geladen (24 gerendert)');

    // Numeric 0 must never be treated as falsy
    expect(t('hud.xpLevel', { level: 0 })).toBe('Stufe 0');
    expect(t('f3.light', { sky: 0, block: 0 })).toBe('Licht: Himmel 0 / Block 0');
    expect(t('cmd.time.set', { time: 0 })).toBe('Weltzeit auf 0 Ticks gesetzt');

    // Repeated placeholders in a template
    expect(formatTemplate('{x} / {x} / {y}', { x: 0, y: 5 })).toBe('0 / 0 / 5');

    // Dollar-sign patterns in user values must not trigger String.replace backreferences
    expect(t('cmd.seed.result', { seed: '$&$1$$100' })).toBe('Welt-Seed: $&$1$$100');

    // Missing or undefined parameters leave placeholders intact
    expect(t('cmd.seed.result')).toBe('Welt-Seed: {seed}');
    expect(formatTemplate('{a}-{b}', { a: 1, b: undefined as unknown as string })).toBe('1-{b}');

    // Prototype properties must not be interpolated
    expect(formatTemplate('{toString}-{constructor}', {})).toBe('{toString}-{constructor}');
  });

  it('switches locales live, avoids no-op notifications, and manages listener subscriptions safely', () => {
    const listener = vi.fn();
    const unsubscribe = onLocaleChange(listener);

    // No-op when setting the active locale
    setLocale('de');
    expect(listener).not.toHaveBeenCalled();

    // Switch to 'en'
    setLocale('en');
    expect(getLocale()).toBe('en');
    expect(t('menu.startWorld')).toBe('Start World');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenLastCalledWith('en');

    // No-op when already 'en'
    setLocale('en');
    expect(listener).toHaveBeenCalledTimes(1);

    // Switch back to 'de'
    setLocale('de');
    expect(getLocale()).toBe('de');
    expect(t('menu.startWorld')).toBe('Welt starten');
    expect(listener).toHaveBeenCalledTimes(2);
    expect(listener).toHaveBeenLastCalledWith('de');

    // Idempotent unsubscribe + re-subscribe
    unsubscribe();
    unsubscribe();
    setLocale('en');
    expect(listener).toHaveBeenCalledTimes(2);

    const resubUnsubscribe = onLocaleChange(listener);
    setLocale('de');
    expect(listener).toHaveBeenCalledTimes(3);
    resubUnsubscribe();
  });

  it('skips listeners unsubscribed mid-notification without throwing', () => {
    const listenerB = vi.fn();
    let unsubB = () => {};
    let unsubA = () => {};

    const listenerA = vi.fn(() => {
      unsubB();
      unsubA();
    });

    unsubA = onLocaleChange(listenerA);
    unsubB = onLocaleChange(listenerB);

    setLocale('en');
    expect(listenerA).toHaveBeenCalledTimes(1);
    expect(listenerB).not.toHaveBeenCalled();

    // Subsequent changes should invoke neither
    setLocale('de');
    expect(listenerA).toHaveBeenCalledTimes(1);
    expect(listenerB).not.toHaveBeenCalled();
  });
});
