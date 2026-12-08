import { ProceduralSoundEngine } from '../audio/soundEngine';
import { getLocale, isLocale, onLocaleChange, setLocale } from '../i18n';
import { InputController } from '../input/inputController';
import { GameRenderer } from '../render/gameRenderer';
import { TICK_DURATION_MS } from '../sim/math/coords';
import {
  DEFAULT_RENDER_DISTANCE,
  MAX_RENDER_DISTANCE,
  MIN_RENDER_DISTANCE,
  SimulationWorld,
  isValidWorldDeltaSnapshot,
  type PlayerSnapshot,
  type SimulationSnapshot,
} from '../sim/simulationWorld';
import { createChunkColumn, createSubChunk } from '../sim/world/chunk';
import { ChatConsole } from '../ui/chatConsole';
import { GameHud } from '../ui/hud';
import { GameMenus, type StartWorldConfig } from '../ui/menus';
import { ContainerScreens } from '../ui/screens';
import { ChunkWorkerPool } from '../workers/workerPool';

export interface UrlLaunchParams {
  rd: number;
  dpr: number | undefined;
  seed: string;
  autostart: boolean;
}

export function parseUrlLaunchParams(search: string): UrlLaunchParams {
  const params = new URLSearchParams(search);

  const langParam = params.get('lang');
  if (langParam !== null && isLocale(langParam)) {
    setLocale(langParam);
  }

  let rd = DEFAULT_RENDER_DISTANCE;
  const rdRaw = params.get('rd');
  if (rdRaw !== null && rdRaw.trim().length > 0) {
    const parsed = Number(rdRaw);
    if (Number.isFinite(parsed)) {
      rd = Math.max(MIN_RENDER_DISTANCE, Math.min(MAX_RENDER_DISTANCE, Math.round(parsed)));
    }
  }

  let dpr: number | undefined;
  const dprRaw = params.get('dpr');
  if (dprRaw !== null && dprRaw.trim().length > 0) {
    const parsed = Number(dprRaw);
    if (Number.isFinite(parsed)) {
      dpr = Math.max(0.5, Math.min(4, parsed));
    }
  }

  const seed = params.get('seed') ?? '';
  const autostart = params.get('autostart') === '1';

  return { rd, dpr, seed, autostart };
}

const MAX_FRAME_DT_MS = 250;

export class GameApp {
  private readonly root: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: GameRenderer;
  private readonly workerPool: ChunkWorkerPool;
  private readonly soundEngine: ProceduralSoundEngine;
  private readonly menus: GameMenus;
  private readonly hud: GameHud;
  private readonly chat: ChatConsole;
  private readonly screens: ContainerScreens;
  private readonly input: InputController;
  private readonly inflightChunkGen = new Set<string>();
  private worldGenerationId = 0;

  private sim: SimulationWorld | null = null;
  private lastSnapshot: SimulationSnapshot | null = null;
  private prevPlayerSnapshot: PlayerSnapshot | null = null;

  private rafId: number | null = null;
  private lastRafMs = 0;
  private accumulatorMs = 0;
  private paused = false;
  private disposed = false;

  private fpsFrames = 0;
  private fpsWindowMs = 0;
  private currentFps = 60;

  private tpsTicks = 0;
  private tpsWindowMs = 0;
  private currentTps = 20;

  private readonly unsubscribeLocale: () => void;

  public constructor(root: HTMLElement, launchParams: UrlLaunchParams) {
    this.root = root;
    this.root.replaceChildren();

    this.canvas = document.createElement('canvas');
    this.canvas.dataset.testid = 'game-canvas';
    this.canvas.className = 'mc-canvas';
    this.canvas.setAttribute('tabindex', '-1');
    this.root.append(this.canvas);

    this.workerPool = new ChunkWorkerPool({ poolSize: 2 });
    this.renderer = new GameRenderer(this.canvas, launchParams.dpr);
    this.renderer.setWorkerPool(this.workerPool);
    this.soundEngine = new ProceduralSoundEngine();

    this.hud = new GameHud(this.root, (slot) => {
      if (!this.sim || !this.lastSnapshot) return;
      this.sim.openContainerAction({ type: 'selectSlot', slot });
      this.lastSnapshot = this.sim.getSnapshot();
      this.hud.update(
        this.lastSnapshot,
        this.currentFps,
        this.currentTps,
        this.renderer.getMeshedChunkCount(),
      );
      this.soundEngine.playUiClick();
    });
    this.hud.setAtlas(this.renderer.getAtlas());

    this.screens = new ContainerScreens(
      this.root,
      (action) => {
        if (!this.sim || !this.lastSnapshot) return;
        this.sim.openContainerAction(action);
        this.lastSnapshot = this.sim.getSnapshot();
        this.screens.update(this.lastSnapshot.player);
        this.hud.update(
          this.lastSnapshot,
          this.currentFps,
          this.currentTps,
          this.renderer.getMeshedChunkCount(),
        );
      },
      () => {
        this.updateCrosshairState();
        this.input.focusCanvas();
      },
    );
    this.screens.setAtlas(this.renderer.getAtlas());

    this.chat = new ChatConsole(this.root, {
      onSubmitInput: (raw) => this.handleChatSubmission(raw),
      onClose: () => {
        this.updateCrosshairState();
        this.input.focusCanvas();
      },
    });

    this.menus = new GameMenus(
      this.root,
      { seed: launchParams.seed, rd: launchParams.rd },
      {
        onStartWorld: (cfg) => this.startNewWorld(cfg),
        onResumeGame: () => this.resumeGame(),
        onSaveQuit: () => this.saveAndQuit(),
        onExportWorld: () => this.exportCurrentWorld(),
        onImportWorld: (file) => void this.importWorldFromFile(file),
        onRenderDistanceChanged: (rd) => {
          this.sim?.setRenderDistance(rd);
        },
      },
    );

    this.input = new InputController(this.canvas, {
      isGameplayActive: () =>
        this.sim !== null &&
        this.menus.startScreen.hidden &&
        !this.paused &&
        !this.chat.isOpen() &&
        !this.screens.isOpen(),
      isTextInputFocused: () => {
        const active = document.activeElement;
        return (
          active instanceof HTMLInputElement ||
          active instanceof HTMLTextAreaElement ||
          active instanceof HTMLSelectElement
        );
      },
      isStartScreenVisible: () => !this.menus.startScreen.hidden,
      isPauseMenuVisible: () => this.paused,
      isChatOpen: () => this.chat.isOpen(),
      isAnyScreenOpen: () => this.screens.isOpen(),
      onToggleF3: () => {
        this.hud.toggleF3();
      },
      onCyclePerspective: () => {
        this.renderer.cyclePerspective();
      },
      onOpenChat: (prefix) => {
        this.chat.open(prefix);
        this.updateCrosshairState();
      },
      onCloseChat: () => {
        this.chat.close(false);
        this.updateCrosshairState();
        this.input.focusCanvas();
      },
      onToggleInventory: () => {
        this.screens.toggleInventory();
        this.updateCrosshairState();
        if (!this.screens.isOpen()) {
          this.input.focusCanvas();
        }
      },
      onCloseActiveScreen: () => {
        this.screens.closeActive(false);
        this.updateCrosshairState();
        this.input.focusCanvas();
      },
      onOpenPauseMenu: () => this.openPauseMenu(),
      onResumeGame: () => this.resumeGame(),
      onSelectSlot: (slot) => {
        if (!this.sim || !this.lastSnapshot) return;
        this.sim.openContainerAction({ type: 'selectSlot', slot });
        this.lastSnapshot = this.sim.getSnapshot();
        this.hud.update(
          this.lastSnapshot,
          this.currentFps,
          this.currentTps,
          this.renderer.getMeshedChunkCount(),
        );
      },
      onDropItem: (entireStack) => {
        if (!this.sim || !this.lastSnapshot) return;
        this.sim.openContainerAction({ type: 'dropItem', entireStack });
        this.lastSnapshot = this.sim.getSnapshot();
        this.hud.update(
          this.lastSnapshot,
          this.currentFps,
          this.currentTps,
          this.renderer.getMeshedChunkCount(),
        );
      },
      onUserGesture: () => {
        this.soundEngine.unlock();
      },
      onPrimarySwing: () => {
        this.renderer.triggerSwing();
      },
      onSecondaryAction: () => {
        this.renderer.triggerSwing();
      },
      getCurrentSlot: () => this.lastSnapshot?.player.selectedSlot ?? 0,
    });

    this.unsubscribeLocale = onLocaleChange((locale) => {
      this.sim?.setLanguage(locale);
    });

    window.addEventListener('resize', this.handleWindowResize);

    if (launchParams.autostart) {
      this.startNewWorld({
        seed: launchParams.seed,
        gameMode: 'survival',
        renderDistance: launchParams.rd,
      });
    } else {
      this.menus.showStartScreen();
    }
  }

  private readonly handleWindowResize = (): void => {
    this.renderer.resize(
      this.canvas.clientWidth || window.innerWidth,
      this.canvas.clientHeight || window.innerHeight,
    );
  };

  private startNewWorld(cfg: StartWorldConfig): void {
    this.soundEngine.unlock();
    this.stopLoop();
    this.worldGenerationId += 1;
    this.inflightChunkGen.clear();
    this.renderer.clearWorldMeshes();
    this.renderer.resetPerspective();
    this.chat.clearLog();
    this.screens.closeActive(false);
    this.hud.toggleF3(false);

    const trimmedSeed = cfg.seed.trim();
    const effectiveSeed =
      trimmedSeed.length > 0 ? trimmedSeed : String((Date.now() & 0x7fffffff) || 1337);

    this.sim = new SimulationWorld({
      seed: effectiveSeed,
      gameMode: cfg.gameMode,
      renderDistance: cfg.renderDistance,
      locale: getLocale(),
      autoGenerateSpawnChunks: true,
      deferChunkGeneration: cfg.renderDistance > 4,
    });

    const snap = this.sim.getSnapshot();
    this.lastSnapshot = snap;
    this.prevPlayerSnapshot = snap.player;
    this.input.setOrientation(snap.player.yaw, snap.player.pitch);
    this.input.clearAllInputs();

    this.paused = false;
    this.accumulatorMs = 0;
    this.fpsFrames = 0;
    this.fpsWindowMs = 0;
    this.currentFps = 60;
    this.tpsTicks = 0;
    this.tpsWindowMs = 0;
    this.currentTps = 20;

    this.menus.hideStartScreen();
    this.menus.hidePauseMenu();
    this.hud.setVisible(true);
    this.chat.setWorldVisible(true);
    this.updateCrosshairState();

    // Prime initial terrain meshes around player immediately
    this.renderer.render(
      this.sim.getWorldStore(),
      snap.player,
      snap,
      1,
      0.016,
      this.input.getYaw(),
      this.input.getPitch(),
      this.sim.getRenderDistance(),
      true,
    );
    this.hud.update(snap, this.currentFps, this.currentTps, this.renderer.getMeshedChunkCount());

    this.input.focusCanvas();
    this.startLoop();
  }

  private openPauseMenu(): void {
    if (!this.sim || this.paused) return;
    if (document.pointerLockElement) {
      try {
        document.exitPointerLock();
      } catch {
        // Ignore
      }
    }
    this.paused = true;
    this.accumulatorMs = 0;
    this.input.clearAllInputs();
    this.soundEngine.pause();
    this.menus.showPauseMenu();
    this.updateCrosshairState();
  }

  private resumeGame(): void {
    if (!this.sim) return;
    this.paused = false;
    this.accumulatorMs = 0;
    this.lastRafMs = performance.now();
    this.menus.hidePauseMenu();
    this.soundEngine.resume();
    this.soundEngine.unlock();
    this.updateCrosshairState();
    this.input.focusCanvas();
  }

  private saveAndQuit(): void {
    this.stopLoop();
    this.paused = false;
    this.accumulatorMs = 0;
    this.input.clearAllInputs();
    this.screens.closeActive(false);
    this.chat.setWorldVisible(false);
    this.hud.toggleF3(false);
    this.hud.setVisible(false);
    this.menus.hidePauseMenu();
    this.renderer.clearWorldMeshes();
    this.renderer.resetPerspective();
    this.sim = null;
    this.lastSnapshot = null;
    this.prevPlayerSnapshot = null;
    this.menus.showStartScreen();
  }

  private updateCrosshairState(): void {
    const show =
      this.sim !== null &&
      this.menus.startScreen.hidden &&
      !this.paused &&
      !this.screens.isOpen() &&
      !this.chat.isOpen();
    this.hud.setCrosshairVisible(show);
  }

  private handleChatSubmission(raw: string): void {
    if (!this.sim) return;
    if (raw.startsWith('/')) {
      const res = this.sim.executeCommand(raw);
      for (const msg of res.messages) {
        this.chat.appendMessage(msg, res.isError);
      }
      const snap = this.sim.getSnapshot();
      this.lastSnapshot = snap;
      this.prevPlayerSnapshot = snap.player;
      this.renderer.render(
        this.sim.getWorldStore(),
        snap.player,
        snap,
        1,
        0,
        this.input.getYaw(),
        this.input.getPitch(),
        this.sim.getRenderDistance(),
        true,
      );
      this.hud.update(snap, this.currentFps, this.currentTps, this.renderer.getMeshedChunkCount());
    } else {
      this.chat.appendMessage(raw, false);
    }
    this.updateCrosshairState();
    this.input.focusCanvas();
  }

  private exportCurrentWorld(): void {
    if (!this.sim) return;
    const delta = this.sim.exportSaveDelta();
    const json = JSON.stringify(delta, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `minecraft-world-${delta.seed}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  private async importWorldFromFile(file: File): Promise<void> {
    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      if (!isValidWorldDeltaSnapshot(parsed)) {
        this.menus.showImportError();
        return;
      }

      const rd = this.menus.getRenderDistance();
      const imported = new SimulationWorld({
        seed: parsed.seed,
        gameMode: parsed.gameMode,
        renderDistance: rd,
        locale: getLocale(),
        initialDayTime: parsed.dayTime,
        initialWeather: parsed.weather,
        autoGenerateSpawnChunks: false,
      });

      for (const c of parsed.modifiedChunks) {
        const col = createChunkColumn(c.cx, c.cz, c.dimension);
        col.dirtyPersist = true;
        col.biomes.set(c.biomes);
        col.heightmap.set(c.heightmap);
        for (const sc of c.subChunks) {
          const sub = createSubChunk(sc.sy, 0);
          sub.blocks.set(sc.blocks);
          sub.light.set(sc.light);
          sub.nonAirCount = sc.nonAirCount;
          col.subChunks[sc.sy] = sub;
        }
        imported.applyGeneratedChunk(col);
      }

      const pState = imported.getPlayerState();
      pState.pos.x = parsed.player.pos.x;
      pState.pos.y = parsed.player.pos.y;
      pState.pos.z = parsed.player.pos.z;
      pState.yaw = parsed.player.yaw;
      pState.pitch = parsed.player.pitch;
      if (typeof parsed.player.flying === 'boolean') {
        pState.flying = parsed.player.flying;
      }
      if (
        typeof parsed.player.selectedSlot === 'number' &&
        Number.isInteger(parsed.player.selectedSlot) &&
        parsed.player.selectedSlot >= 0 &&
        parsed.player.selectedSlot <= 8
      ) {
        pState.selectedSlot = parsed.player.selectedSlot;
      }
      if (Array.isArray(parsed.player.hotbar)) {
        for (let i = 0; i < pState.hotbar.length && i < parsed.player.hotbar.length; i += 1) {
          const item = parsed.player.hotbar[i];
          pState.hotbar[i] =
            item && typeof item.itemId === 'string' && typeof item.count === 'number' && item.count > 0
              ? { ...item }
              : null;
        }
      }
      if (Array.isArray(parsed.player.inventory)) {
        for (let i = 0; i < pState.inventory.length && i < parsed.player.inventory.length; i += 1) {
          const item = parsed.player.inventory[i];
          pState.inventory[i] =
            item && typeof item.itemId === 'string' && typeof item.count === 'number' && item.count > 0
              ? { ...item }
              : null;
        }
      }
      pState.dimension = parsed.dimension;
      imported.ensureChunksAroundPlayer();

      this.renderer.clearWorldMeshes();
      this.sim = imported;
      const snap = imported.getSnapshot();
      this.lastSnapshot = snap;
      this.prevPlayerSnapshot = snap.player;
      this.input.setOrientation(snap.player.yaw, snap.player.pitch);
      this.resumeGame();
      this.renderer.render(
        imported.getWorldStore(),
        snap.player,
        snap,
        1,
        0,
        this.input.getYaw(),
        this.input.getPitch(),
        imported.getRenderDistance(),
        true,
      );
      this.hud.update(snap, this.currentFps, this.currentTps, this.renderer.getMeshedChunkCount());
    } catch {
      this.menus.showImportError();
    }
  }

  private startLoop(): void {
    this.stopLoop();
    this.lastRafMs = performance.now();
    const step = (now: number): void => {
      if (this.disposed || !this.sim) {
        this.rafId = null;
        return;
      }
      this.onAnimationFrame(now);
      this.rafId = window.requestAnimationFrame(step);
    };
    this.rafId = window.requestAnimationFrame(step);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private onAnimationFrame(now: number): void {
    if (!this.sim || !this.lastSnapshot || !this.prevPlayerSnapshot) {
      return;
    }

    const rawDtMs = Math.max(0, Math.min(MAX_FRAME_DT_MS, now - this.lastRafMs));
    this.lastRafMs = now;

    this.fpsFrames += 1;
    this.fpsWindowMs += rawDtMs;
    if (this.fpsWindowMs >= 250) {
      this.currentFps = (this.fpsFrames * 1000) / Math.max(1, this.fpsWindowMs);
      this.fpsFrames = 0;
      this.fpsWindowMs = 0;
    }

    if (!this.paused) {
      this.input.updateLookFrame(rawDtMs / 1000);

      // Keep simulation orientation synchronized immediately for zero-lag F3 & raycast response
      const pState = this.sim.getPlayerState();
      pState.yaw = this.input.getYaw();
      pState.pitch = this.input.getPitch();

      this.accumulatorMs += rawDtMs;
      let ranTick = false;
      while (this.accumulatorMs >= TICK_DURATION_MS) {
        this.prevPlayerSnapshot = this.lastSnapshot.player;
        const tickInput = this.input.consumeTickInput();
        const nextSnap = this.sim.stepTick(tickInput);
        this.lastSnapshot = nextSnap;
        this.soundEngine.handleSimEvents(nextSnap.events);

        for (let i = 0; i < nextSnap.events.length; i += 1) {
          const ev = nextSnap.events[i]!;
          if (ev.type === 'blockInteract' && ev.container && !this.screens.isOpen()) {
            this.screens.open(ev.container);
            this.updateCrosshairState();
          } else if (ev.type === 'blockBreak' || ev.type === 'blockPlace') {
            this.renderer.triggerSwing();
          }
        }

        this.accumulatorMs -= TICK_DURATION_MS;
        this.tpsTicks += 1;
        ranTick = true;
      }

      if (ranTick) {
        this.screens.update(this.lastSnapshot.player);
        this.pumpWorkerChunkGen();
      } else {
        // Reflect immediate orientation updates into cached snapshot for F3 between 50ms ticks
        this.lastSnapshot = {
          ...this.lastSnapshot,
          player: {
            ...this.lastSnapshot.player,
            yaw: this.input.getYaw(),
            pitch: this.input.getPitch(),
          },
        };
      }

      this.tpsWindowMs += rawDtMs;
      if (this.tpsWindowMs >= 400) {
        const measuredTps = (this.tpsTicks * 1000) / Math.max(1, this.tpsWindowMs);
        this.currentTps = Math.max(1, Math.min(20.5, measuredTps));
        this.tpsTicks = 0;
        this.tpsWindowMs = 0;
      }

      const alpha = this.accumulatorMs / TICK_DURATION_MS;
      this.renderer.render(
        this.sim.getWorldStore(),
        this.prevPlayerSnapshot,
        this.lastSnapshot,
        alpha,
        rawDtMs / 1000,
        this.input.getYaw(),
        this.input.getPitch(),
        this.sim.getRenderDistance(),
      );
      this.hud.update(
        this.lastSnapshot,
        this.currentFps,
        this.currentTps,
        this.renderer.getMeshedChunkCount(),
      );
    } else {
      this.accumulatorMs = 0;
      this.renderer.render(
        this.sim.getWorldStore(),
        this.lastSnapshot.player,
        this.lastSnapshot,
        1,
        0,
        this.input.getYaw(),
        this.input.getPitch(),
        this.sim.getRenderDistance(),
      );
      this.hud.update(
        this.lastSnapshot,
        this.currentFps,
        this.currentTps,
        this.renderer.getMeshedChunkCount(),
      );
    }
  }

  private pumpWorkerChunkGen(): void {
    if (!this.sim || this.disposed) return;
    const activeSim = this.sim;
    const pending = activeSim.getPendingChunkCoords(4);
    if (pending.length === 0) return;

    const seed = activeSim.getWorldSeed();
    const gen = this.worldGenerationId;

    for (const target of pending) {
      const key = `${target.dimension}:${target.cx},${target.cz}`;
      if (this.inflightChunkGen.has(key)) continue;
      this.inflightChunkGen.add(key);

      void this.workerPool
        .generateChunk(seed, target.cx, target.cz, target.dimension)
        .then((chunk) => {
          this.inflightChunkGen.delete(key);
          if (this.disposed || this.sim !== activeSim || this.worldGenerationId !== gen) return;
          activeSim.applyGeneratedChunk(chunk);
        })
        .catch(() => {
          this.inflightChunkGen.delete(key);
        });
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopLoop();
    this.unsubscribeLocale();
    window.removeEventListener('resize', this.handleWindowResize);
    this.workerPool.dispose();
    this.input.dispose();
    this.menus.dispose();
    this.hud.dispose();
    this.chat.dispose();
    this.screens.dispose();
    this.soundEngine.dispose();
    this.renderer.dispose();
  }
}
