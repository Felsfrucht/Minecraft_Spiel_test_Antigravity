import { describe, expect, it } from 'vitest';
import { DAY_LENGTH_TICKS, degToRad } from '../../src/sim/math/coords';
import { createNeutralInput, type PlayerInputTick } from '../../src/sim/player/playerState';
import { BLOCK_IDS } from '../../src/sim/registry/blocks';
import {
  DEFAULT_RENDER_DISTANCE,
  MAX_RENDER_DISTANCE,
  MIN_RENDER_DISTANCE,
  SimulationWorld,
  isValidWorldDeltaSnapshot,
} from '../../src/sim/simulationWorld';

describe('SimulationWorld', () => {
  it('runs deterministically at 20 TPS with identical snapshots for identical seed + inputs', () => {
    const a = new SimulationWorld({ seed: 2026, gameMode: 'survival', renderDistance: 4 });
    const b = new SimulationWorld({ seed: 2026, gameMode: 'survival', renderDistance: 4 });

    const inputs: PlayerInputTick[] = [
      { ...createNeutralInput(), forward: true, yaw: degToRad(-90) },
      { ...createNeutralInput(), forward: true, sprint: true, yaw: degToRad(-90) },
      { ...createNeutralInput(), forward: true, jump: true, yaw: degToRad(-90) },
      { ...createNeutralInput(), pitch: degToRad(-40), secondaryAction: true },
      createNeutralInput(),
    ];

    for (const inp of inputs) {
      const sa = a.stepTick(inp);
      const sb = b.stepTick(inp);
      expect(sa).toEqual(sb);
    }
    expect(a.getSnapshot().tick).toBe(inputs.length);
  });

  it('wraps dayTime modulo 24000, expires weather, and streams chunks cleanly across render distances', () => {
    // Clamp check without generating 33×33 chunks (keeps the unit test fast).
    const clampProbe = new SimulationWorld({
      seed: 1337,
      renderDistance: 99,
      autoGenerateSpawnChunks: false,
    });
    expect(clampProbe.getRenderDistance()).toBe(MAX_RENDER_DISTANCE);

    const sim = new SimulationWorld({
      seed: 1337,
      initialDayTime: DAY_LENGTH_TICKS - 2,
      renderDistance: 2,
    });
    sim.setRenderDistance(2);
    expect(sim.getRenderDistance()).toBe(MIN_RENDER_DISTANCE);
    expect(sim.getLoadedChunkKeys().length).toBeGreaterThanOrEqual(81);

    sim.executeCommand('/weather rain 1');
    for (let i = 0; i < 20; i += 1) {
      sim.stepTick(createNeutralInput());
    }
    expect(sim.getWeather()).toBe('clear');
    expect(sim.getDayTime()).toBe(18);

    // Default render distance constant matches spec (6)
    expect(DEFAULT_RENDER_DISTANCE).toBe(6);

    // Teleporting far away unloads distant unmodified chunks and loads new neighborhood
    sim.executeCommand('/tp 200 80 200');
    expect(sim.getChunk(0, 0)).toBeUndefined();
    expect(sim.getChunk(12, 12)).toBeDefined();
  });

  it('emits SimEvents, executes container/hotbar actions, switches language live, and exports modified chunk deltas only', () => {
    const sim = new SimulationWorld({ seed: 1337, gameMode: 'creative', renderDistance: 4 });
    expect(sim.getPlayerBiome()).toBe('plains');

    // Walk to trigger footstep event
    let sawFootstep = false;
    for (let i = 0; i < 15; i += 1) {
      const snap = sim.stepTick({ ...createNeutralInput(), forward: true, yaw: degToRad(-90) });
      if (snap.events.some((e) => e.type === 'footstep')) {
        sawFootstep = true;
      }
    }
    expect(sawFootstep).toBe(true);

    // Place a block so chunk (0,0) becomes dirtyPersist
    sim.openContainerAction({ type: 'selectSlot', slot: 1 });
    const placeSnap = sim.stepTick({
      ...createNeutralInput(),
      yaw: degToRad(-90),
      pitch: degToRad(-40),
      secondaryAction: true,
    });
    expect(placeSnap.events.some((e) => e.type === 'blockPlace')).toBe(true);

    // Language switch preserves coordinates and world ticks
    const beforePos = sim.getSnapshot().player.pos;
    const beforeTick = sim.getSnapshot().tick;
    sim.setLanguage('en');
    const cmdEn = sim.executeCommand('/gamemode survival');
    expect(cmdEn.messages[0]).toContain('Survival');
    expect(sim.getSnapshot().player.pos).toEqual(beforePos);
    expect(sim.getSnapshot().tick).toBe(beforeTick);

    // Drop item from hotbar
    sim.openContainerAction({ type: 'selectSlot', slot: 0 });
    const count0 = sim.getSnapshot().player.hotbar[0]!.count;
    sim.openContainerAction({ type: 'dropItem', entireStack: false });
    expect(sim.getSnapshot().player.hotbar[0]!.count).toBe(count0 - 1);
    sim.openContainerAction({ type: 'dropItem', entireStack: true });
    expect(sim.getSnapshot().player.hotbar[0]).toBeNull();

    // Only modified chunks appear in exportSaveDelta
    const delta = sim.exportSaveDelta();
    expect(delta.seed).toBe(1337);
    expect(delta.modifiedChunks.length).toBeGreaterThanOrEqual(1);
    expect(delta.modifiedChunks.length).toBeLessThan(sim.getLoadedChunkKeys().length);

    // Verify chunk data integrity via WorldStore direct check
    expect(sim.getWorldStore().getBlock(0, 63, 0)).toBe(BLOCK_IDS.grass_block);
  });

  it('validates exported world deltas strictly against corrupt buffers and NaN coords, and resets breakProgress on active slot swap', () => {
    const sim = new SimulationWorld({ seed: 1337, gameMode: 'survival', renderDistance: 4 });
    sim.stepTick({ ...createNeutralInput(), yaw: degToRad(-90), pitch: degToRad(-40), primaryAction: true });
    // Even if breakProgress advanced, swapping active slot resets it
    sim.getPlayerState().breakProgress = 0.5;
    sim.getPlayerState().breakTarget = { x: 1, y: 63, z: 0 };
    sim.openContainerAction({
      type: 'swapSlots',
      fromArea: 'hotbar',
      fromIndex: 0,
      toArea: 'inventory',
      toIndex: 0,
    });
    expect(sim.getSnapshot().player.breakProgress).toBe(0);

    // Place block so modifiedChunks is non-empty
    sim.setGameMode('creative');
    sim.openContainerAction({ type: 'selectSlot', slot: 1 });
    sim.stepTick({ ...createNeutralInput(), yaw: degToRad(-90), pitch: degToRad(-40), secondaryAction: true });
    const validDelta = sim.exportSaveDelta();
    expect(isValidWorldDeltaSnapshot(validDelta)).toBe(true);

    // NaN coordinate rejection
    const nanDelta = structuredClone(validDelta);
    nanDelta.player.pos.x = Number.NaN;
    expect(isValidWorldDeltaSnapshot(nanDelta)).toBe(false);

    // Corrupt cx string / non-integer sy / wrong buffer length rejection
    const badChunk = structuredClone(validDelta);
    (badChunk.modifiedChunks[0] as unknown as { cx: unknown }).cx = 'bad';
    expect(isValidWorldDeltaSnapshot(badChunk)).toBe(false);

    const badBuf = structuredClone(validDelta);
    badBuf.modifiedChunks[0]!.subChunks[0]!.blocks = [1, 2, 3];
    expect(isValidWorldDeltaSnapshot(badBuf)).toBe(false);

    const badSy = structuredClone(validDelta);
    badSy.modifiedChunks[0]!.subChunks[0]!.sy = 1.5;
    expect(isValidWorldDeltaSnapshot(badSy)).toBe(false);
  });
});
