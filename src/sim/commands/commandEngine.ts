import { de, en, formatTemplate, type Locale, type TranslationKey, type TranslationParams } from '../../i18n';
import {
  DAY_LENGTH_TICKS,
  MAX_Y,
  MIN_Y,
  WORLD_BORDER,
  isWithinWorldBorder,
} from '../math/coords';
import { BACKPACK_SIZE, HOTBAR_SIZE, type GameMode, type PlayerState } from '../player/playerState';
import { getItemDef, getItemDisplayName, resolveItemId, type ItemStack } from '../registry/items';

export type WeatherKind = 'clear' | 'rain' | 'thunder';

export interface CommandExecutionContext {
  player: PlayerState;
  locale: Locale;
  worldSeed: number;
  dayTime: number;
  totalTime: number;
  weather: WeatherKind;
  setGameMode: (mode: GameMode) => void;
  setDayTime: (ticks: number) => void;
  addDayTime: (delta: number) => number;
  setWeather: (weather: WeatherKind, durationTicks?: number) => void;
}

export interface CommandResult {
  ok: boolean;
  isError: boolean;
  messages: string[];
}

function translate(locale: Locale, key: TranslationKey, params?: TranslationParams): string {
  const dict = locale === 'en' ? en : de;
  return formatTemplate(dict[key], params);
}

const GAMEMODE_ALIASES: Readonly<Record<string, GameMode>> = {
  survival: 'survival',
  überleben: 'survival',
  ueberleben: 'survival',
  s: 'survival',
  '0': 'survival',
  hardcore: 'hardcore',
  hc: 'hardcore',
  creative: 'creative',
  kreativ: 'creative',
  c: 'creative',
  '1': 'creative',
  adventure: 'adventure',
  abenteuer: 'adventure',
  a: 'adventure',
  '2': 'adventure',
  spectator: 'spectator',
  zuschauer: 'spectator',
  sp: 'spectator',
  '3': 'spectator',
};

const TIME_KEYWORDS: Readonly<Record<string, number>> = {
  day: 1000,
  tag: 1000,
  noon: 6000,
  mittag: 6000,
  sunset: 12000,
  sonnenuntergang: 12000,
  night: 13000,
  nacht: 13000,
  midnight: 18000,
  mitternacht: 18000,
  sunrise: 23000,
  sonnenaufgang: 23000,
};

const WEATHER_ALIASES: Readonly<Record<string, WeatherKind>> = {
  clear: 'clear',
  klar: 'clear',
  sonnig: 'clear',
  rain: 'rain',
  regen: 'rain',
  thunder: 'thunder',
  gewitter: 'thunder',
  storm: 'thunder',
};

function parseCoordToken(token: string, currentValue: number): number | null {
  const trimmed = token.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed === '~') {
    return currentValue;
  }
  if (trimmed.startsWith('~')) {
    const rest = trimmed.slice(1);
    const delta = Number(rest);
    if (!Number.isFinite(delta)) {
      return null;
    }
    return currentValue + delta;
  }
  const absolute = Number(trimmed);
  if (!Number.isFinite(absolute)) {
    return null;
  }
  return absolute;
}

function addItemToPlayer(player: PlayerState, itemId: string, count: number): number {
  const def = getItemDef(itemId);
  if (!def) {
    return 0;
  }
  let remaining = count;
  const maxStack = def.maxStack;

  const fillList = (slots: (ItemStack | null)[]): void => {
    for (let i = 0; i < slots.length && remaining > 0; i += 1) {
      const slot = slots[i];
      if (slot && slot.itemId === def.id && slot.count < maxStack) {
        const space = maxStack - slot.count;
        const add = Math.min(space, remaining);
        slot.count += add;
        remaining -= add;
      }
    }
    for (let i = 0; i < slots.length && remaining > 0; i += 1) {
      if (slots[i] === null) {
        const add = Math.min(maxStack, remaining);
        slots[i] = {
          itemId: def.id,
          count: add,
          ...(def.maxDurability !== undefined ? { durability: def.maxDurability } : {}),
        };
        remaining -= add;
      }
    }
  };

  if (player.hotbar.length === HOTBAR_SIZE) {
    fillList(player.hotbar);
  }
  if (remaining > 0 && player.inventory.length === BACKPACK_SIZE) {
    fillList(player.inventory);
  }
  return count - remaining;
}

function formatCoord(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, '');
}

export function executeSlashCommand(
  rawInput: string,
  ctx: CommandExecutionContext,
): CommandResult {
  const trimmed = rawInput.trim();
  const locale = ctx.locale;

  if (trimmed.length === 0) {
    return { ok: true, isError: false, messages: [] };
  }

  if (!trimmed.startsWith('/')) {
    return { ok: true, isError: false, messages: [trimmed] };
  }

  const tokens = trimmed.slice(1).trim().split(/\s+/).filter((s) => s.length > 0);
  if (tokens.length === 0) {
    return {
      ok: false,
      isError: true,
      messages: [translate(locale, 'cmd.error.unknownCommand', { command: '' })],
    };
  }

  const cmd = tokens[0]!.toLowerCase();
  const args = tokens.slice(1);

  switch (cmd) {
    case 'gamemode': {
      if (args.length !== 1) {
        return {
          ok: false,
          isError: true,
          messages: [
            translate(locale, 'cmd.error.invalidSyntax', {
              usage: '/gamemode <survival|hardcore|creative|adventure|spectator>',
            }),
          ],
        };
      }
      const modeArg = args[0]!.toLowerCase();
      const mode = GAMEMODE_ALIASES[modeArg];
      if (!mode) {
        return {
          ok: false,
          isError: true,
          messages: [translate(locale, 'cmd.error.invalidGamemode', { mode: args[0]! })],
        };
      }
      ctx.setGameMode(mode);
      const modeLabel = translate(locale, `gamemode.${mode}`);
      return {
        ok: true,
        isError: false,
        messages: [translate(locale, 'cmd.gamemode.success', { mode: modeLabel })],
      };
    }

    case 'tp': {
      if (args.length !== 3) {
        return {
          ok: false,
          isError: true,
          messages: [
            translate(locale, 'cmd.error.invalidSyntax', {
              usage: '/tp <x> <y> <z>',
            }),
          ],
        };
      }
      const nx = parseCoordToken(args[0]!, ctx.player.pos.x);
      const ny = parseCoordToken(args[1]!, ctx.player.pos.y);
      const nz = parseCoordToken(args[2]!, ctx.player.pos.z);
      if (nx === null || ny === null || nz === null) {
        return {
          ok: false,
          isError: true,
          messages: [translate(locale, 'cmd.error.invalidCoordinates')],
        };
      }
      if (!isWithinWorldBorder(nx, nz) || Math.abs(nx) > WORLD_BORDER || Math.abs(nz) > WORLD_BORDER) {
        return {
          ok: false,
          isError: true,
          messages: [translate(locale, 'cmd.error.outOfWorldBorder')],
        };
      }
      if (ny < MIN_Y || ny > MAX_Y) {
        return {
          ok: false,
          isError: true,
          messages: [translate(locale, 'cmd.error.outOfHeightBounds')],
        };
      }
      ctx.player.pos.x = nx;
      ctx.player.pos.y = ny;
      ctx.player.pos.z = nz;
      ctx.player.vel.x = 0;
      ctx.player.vel.y = 0;
      ctx.player.vel.z = 0;
      ctx.player.fallDistance = 0;
      ctx.player.onGround = false;
      ctx.player.breakTarget = null;
      ctx.player.breakProgress = 0;
      return {
        ok: true,
        isError: false,
        messages: [
          translate(locale, 'cmd.tp.success', {
            x: formatCoord(nx),
            y: formatCoord(ny),
            z: formatCoord(nz),
          }),
        ],
      };
    }

    case 'give': {
      if (args.length < 1 || args.length > 2) {
        return {
          ok: false,
          isError: true,
          messages: [
            translate(locale, 'cmd.error.invalidSyntax', {
              usage: '/give <item> [count]',
            }),
          ],
        };
      }
      const resolvedItem = resolveItemId(args[0]!);
      if (!resolvedItem) {
        return {
          ok: false,
          isError: true,
          messages: [translate(locale, 'cmd.error.unknownItem', { item: args[0]! })],
        };
      }
      let count = 1;
      if (args.length === 2) {
        const rawCount = Number(args[1]);
        if (!Number.isInteger(rawCount) || rawCount < 1 || rawCount > 2304) {
          return {
            ok: false,
            isError: true,
            messages: [translate(locale, 'cmd.error.invalidCount', { count: args[1]! })],
          };
        }
        count = rawCount;
      }
      const given = addItemToPlayer(ctx.player, resolvedItem, count);
      const itemLabel = getItemDisplayName(resolvedItem, locale);
      return {
        ok: true,
        isError: false,
        messages: [translate(locale, 'cmd.give.success', { count: given, item: itemLabel })],
      };
    }

    case 'time': {
      if (args.length === 0) {
        return {
          ok: false,
          isError: true,
          messages: [
            translate(locale, 'cmd.error.invalidSyntax', {
              usage: '/time <set|add|query> [value]',
            }),
          ],
        };
      }
      const sub = args[0]!.toLowerCase();
      if (sub === 'query') {
        const day = Math.floor(ctx.totalTime / DAY_LENGTH_TICKS);
        return {
          ok: true,
          isError: false,
          messages: [translate(locale, 'cmd.time.query', { time: ctx.dayTime, day })],
        };
      }
      if (args.length !== 2) {
        return {
          ok: false,
          isError: true,
          messages: [
            translate(locale, 'cmd.error.invalidSyntax', {
              usage: '/time <set|add|query> [value]',
            }),
          ],
        };
      }
      const rawVal = args[1]!.toLowerCase();
      if (sub === 'set') {
        const kw = TIME_KEYWORDS[rawVal];
        let ticks: number;
        if (kw !== undefined) {
          ticks = kw;
        } else {
          const parsed = Number(rawVal);
          if (!Number.isInteger(parsed) || parsed < 0) {
            return {
              ok: false,
              isError: true,
              messages: [translate(locale, 'cmd.error.invalidTime', { value: args[1]! })],
            };
          }
          ticks = parsed % DAY_LENGTH_TICKS;
        }
        ctx.setDayTime(ticks);
        return {
          ok: true,
          isError: false,
          messages: [translate(locale, 'cmd.time.set', { time: ticks })],
        };
      }
      if (sub === 'add') {
        const amount = Number(rawVal);
        if (!Number.isInteger(amount) || amount < 0) {
          return {
            ok: false,
            isError: true,
            messages: [translate(locale, 'cmd.error.invalidTime', { value: args[1]! })],
          };
        }
        const nextDayTime = ctx.addDayTime(amount);
        return {
          ok: true,
          isError: false,
          messages: [translate(locale, 'cmd.time.add', { amount, time: nextDayTime })],
        };
      }
      return {
        ok: false,
        isError: true,
        messages: [
          translate(locale, 'cmd.error.invalidSyntax', {
            usage: '/time <set|add|query> [value]',
          }),
        ],
      };
    }

    case 'weather': {
      if (args.length < 1 || args.length > 2) {
        return {
          ok: false,
          isError: true,
          messages: [
            translate(locale, 'cmd.error.invalidSyntax', {
              usage: '/weather <clear|rain|thunder> [duration]',
            }),
          ],
        };
      }
      const weather = WEATHER_ALIASES[args[0]!.toLowerCase()];
      if (!weather) {
        return {
          ok: false,
          isError: true,
          messages: [translate(locale, 'cmd.error.invalidWeather', { weather: args[0]! })],
        };
      }
      let durationTicks = 6000;
      if (args.length === 2) {
        const secs = Number(args[1]);
        if (!Number.isInteger(secs) || secs < 1 || secs > 1_000_000) {
          return {
            ok: false,
            isError: true,
            messages: [translate(locale, 'cmd.error.invalidCount', { count: args[1]! })],
          };
        }
        durationTicks = secs * 20;
      }
      ctx.setWeather(weather, durationTicks);
      const weatherLabel = translate(locale, `weather.${weather}`);
      return {
        ok: true,
        isError: false,
        messages: [translate(locale, 'cmd.weather.success', { weather: weatherLabel })],
      };
    }

    case 'seed': {
      if (args.length > 0) {
        return {
          ok: false,
          isError: true,
          messages: [translate(locale, 'cmd.error.invalidSyntax', { usage: '/seed' })],
        };
      }
      return {
        ok: true,
        isError: false,
        messages: [translate(locale, 'cmd.seed.result', { seed: String(ctx.worldSeed) })],
      };
    }

    case 'help': {
      return {
        ok: true,
        isError: false,
        messages: [
          translate(locale, 'cmd.help.header'),
          translate(locale, 'cmd.help.gamemode'),
          translate(locale, 'cmd.help.tp'),
          translate(locale, 'cmd.help.give'),
          translate(locale, 'cmd.help.time'),
          translate(locale, 'cmd.help.weather'),
          translate(locale, 'cmd.help.seed'),
          translate(locale, 'cmd.help.help'),
        ],
      };
    }

    default:
      return {
        ok: false,
        isError: true,
        messages: [translate(locale, 'cmd.error.unknownCommand', { command: cmd })],
      };
  }
}
