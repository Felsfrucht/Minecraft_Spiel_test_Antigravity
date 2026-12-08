import { describe, expect, it } from 'vitest';
import { MAX_Y, MIN_Y, WORLD_BORDER } from '../../src/sim/math/coords';
import { SimulationWorld } from '../../src/sim/simulationWorld';

describe('commands/commandEngine', () => {
  it('executes /gamemode in DE and EN and rejects invalid modes cleanly', () => {
    const sim = new SimulationWorld({ seed: 1337, locale: 'de', renderDistance: 4 });

    const okDe = sim.executeCommand('/gamemode creative');
    expect(okDe.isError).toBe(false);
    expect(okDe.messages[0]).toContain('Kreativ');
    expect(sim.getGameMode()).toBe('creative');

    sim.setLanguage('en');
    const okEn = sim.executeCommand('/gamemode spectator');
    expect(okEn.isError).toBe(false);
    expect(okEn.messages[0]).toContain('Spectator');
    expect(sim.getGameMode()).toBe('spectator');

    const bad = sim.executeCommand('/gamemode invalid_mode');
    expect(bad.isError).toBe(true);
    expect(bad.messages[0]).toMatch(/invalid/i);
  });

  it('executes absolute and relative /tp while enforcing ±30M world border and -64..319 Y bounds', () => {
    const sim = new SimulationWorld({ seed: 1337, locale: 'de', renderDistance: 4 });

    const abs = sim.executeCommand('/tp 12.5 80 -4.5');
    expect(abs.isError).toBe(false);
    expect(sim.getSnapshot().player.pos).toEqual({ x: 12.5, y: 80, z: -4.5 });

    const rel = sim.executeCommand('/tp ~-2.5 ~5 ~4.5');
    expect(rel.isError).toBe(false);
    expect(sim.getSnapshot().player.pos).toEqual({ x: 10, y: 85, z: 0 });

    const borderOk = sim.executeCommand(`/tp ${WORLD_BORDER} 70 0`);
    expect(borderOk.isError).toBe(false);

    const borderBad = sim.executeCommand(`/tp ${WORLD_BORDER + 1} 70 0`);
    expect(borderBad.isError).toBe(true);

    const lowBad = sim.executeCommand(`/tp 0 ${MIN_Y - 1} 0`);
    expect(lowBad.isError).toBe(true);

    const highBad = sim.executeCommand(`/tp 0 ${MAX_Y + 1} 0`);
    expect(highBad.isError).toBe(true);

    const nanBad = sim.executeCommand('/tp abc 70 0');
    expect(nanBad.isError).toBe(true);
  });

  it('executes /give with count, aliases, stack caps, and DE/EN error handling', () => {
    const sim = new SimulationWorld({ seed: 1337, locale: 'de', renderDistance: 4 });

    const giveOak = sim.executeCommand('/give oak_door 4');
    expect(giveOak.isError).toBe(false);
    expect(giveOak.messages[0]).toContain('Eichenholztür');
    expect(sim.getSnapshot().player.hotbar[4]).toEqual({ itemId: 'oak_door', count: 4 });

    const giveAlias = sim.executeCommand('/give wool_white 12');
    expect(giveAlias.isError).toBe(false);
    expect(sim.getSnapshot().player.hotbar[5]).toEqual({ itemId: 'white_wool', count: 12 });

    const badItem = sim.executeCommand('/give not_a_real_block 1');
    expect(badItem.isError).toBe(true);

    const badCount = sim.executeCommand('/give stone 0');
    expect(badCount.isError).toBe(true);
  });

  it('executes /time, /weather, /seed, /help, and unknown command checks in DE/EN', () => {
    const sim = new SimulationWorld({ seed: 'sandbox-42', locale: 'de', renderDistance: 4 });

    expect(sim.executeCommand('/time set noon').isError).toBe(false);
    expect(sim.getDayTime()).toBe(6000);

    expect(sim.executeCommand('/time add 19000').isError).toBe(false);
    expect(sim.getDayTime()).toBe(1000);

    const q = sim.executeCommand('/time query');
    expect(q.isError).toBe(false);
    expect(q.messages[0]).toContain('1000');
    expect(q.messages[0]!.match(/\d+/g)?.at(-1)).toBe('1000');
    sim.setLanguage('en');
    const qEn = sim.executeCommand('/time query');
    expect(qEn.messages[0]!.match(/\d+/g)?.at(-1)).toBe('1000');
    sim.setLanguage('de');

    expect(sim.executeCommand('/time set -5').isError).toBe(true);

    const rain = sim.executeCommand('/weather thunder 30');
    expect(rain.isError).toBe(false);
    expect(sim.getWeather()).toBe('thunder');
    expect(sim.executeCommand('/weather tornado').isError).toBe(true);

    const seedRes = sim.executeCommand('/seed');
    expect(seedRes.isError).toBe(false);
    expect(seedRes.messages[0]).toContain(String(sim.getWorldSeed()));

    const helpRes = sim.executeCommand('/help');
    expect(helpRes.isError).toBe(false);
    expect(helpRes.messages.length).toBeGreaterThanOrEqual(7);

    const unknownRes = sim.executeCommand('/foobar');
    expect(unknownRes.isError).toBe(true);

    const chatRes = sim.executeCommand('Hallo Welt');
    expect(chatRes.isError).toBe(false);
    expect(chatRes.messages).toEqual(['Hallo Welt']);
  });
});
