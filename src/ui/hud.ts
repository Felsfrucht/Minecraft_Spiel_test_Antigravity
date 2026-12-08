import { getLocale, onLocaleChange, t } from '../i18n';
import { getCardinalDirection, radToDeg } from '../sim/math/coords';
import { getBiomeDef } from '../sim/registry/biomes';
import { getBlockDef } from '../sim/registry/blocks';
import { getItemDef, getItemDisplayName } from '../sim/registry/items';
import type { SimulationSnapshot } from '../sim/simulationWorld';
import type { ProceduralAtlas } from '../render/textures/atlasGenerator';

interface SlotDom {
  root: HTMLButtonElement;
  hotkey: HTMLSpanElement;
  iconCanvas: HTMLCanvasElement;
  countSpan: HTMLSpanElement;
  lastSig: string;
  lastActive: boolean | null;
}

function setTextCached(el: HTMLElement, text: string, cache: Map<HTMLElement, string>): void {
  if (cache.get(el) !== text) {
    cache.set(el, text);
    el.textContent = text;
  }
}

export class GameHud {
  private readonly root: HTMLElement;
  private readonly crosshair: HTMLElement;
  private readonly hudBottom: HTMLElement;
  private readonly barsRow: HTMLElement;

  private readonly bossBar: HTMLElement;
  private readonly bossBarLabel: HTMLElement;
  private readonly bossBarFill: HTMLElement;

  private readonly healthBar: HTMLElement;
  private readonly armorBar: HTMLElement;
  private readonly hungerBar: HTMLElement;
  private readonly airBar: HTMLElement;
  private readonly xpLevelBar: HTMLElement;

  private readonly hotbar: HTMLElement;
  private readonly slots: SlotDom[] = [];

  private readonly f3Overlay: HTMLElement;
  private readonly f3Title: HTMLElement;
  private readonly f3Fps: HTMLElement;
  private readonly f3Tps: HTMLElement;
  private readonly f3Coords: HTMLElement;
  private readonly f3Facing: HTMLElement;
  private readonly f3Biome: HTMLElement;
  private readonly f3Light: HTMLElement;
  private readonly f3Chunks: HTMLElement;
  private readonly f3Dimension: HTMLElement;
  private readonly f3Gamemode: HTMLElement;

  private readonly textCache = new Map<HTMLElement, string>();
  private lastTickAttr = '';
  private lastVitalsSig = '';

  private atlas: ProceduralAtlas | null = null;
  private lastSnapshot: SimulationSnapshot | null = null;
  private lastFps = 60;
  private lastTps = 20;
  private lastMeshedChunks = 0;
  private readonly unsubscribeLocale: () => void;

  public constructor(container: HTMLElement, onSelectSlot: (slot: number) => void) {
    this.root = document.createElement('div');
    this.root.className = 'mc-hud-root';
    this.root.hidden = true;

    this.crosshair = document.createElement('div');
    this.crosshair.className = 'mc-crosshair';
    this.crosshair.textContent = '+';

    this.bossBar = document.createElement('div');
    this.bossBar.dataset.testid = 'hud-bossbar';
    this.bossBar.className = 'mc-bossbar';
    this.bossBar.hidden = true;
    this.bossBarLabel = document.createElement('span');
    this.bossBarFill = document.createElement('div');
    this.bossBarFill.className = 'mc-bossbar-fill';
    this.bossBar.append(this.bossBarLabel, this.bossBarFill);

    this.hudBottom = document.createElement('div');
    this.hudBottom.className = 'mc-hud-bottom';

    this.barsRow = document.createElement('div');
    this.barsRow.className = 'mc-vitals-row';

    const leftBars = document.createElement('div');
    leftBars.className = 'mc-vitals-col';
    this.armorBar = document.createElement('div');
    this.armorBar.dataset.testid = 'hud-armor';
    this.armorBar.className = 'mc-vital-bar mc-armor-bar';
    this.armorBar.hidden = true;

    this.healthBar = document.createElement('div');
    this.healthBar.dataset.testid = 'hud-health';
    this.healthBar.className = 'mc-vital-bar mc-health-bar';
    leftBars.append(this.armorBar, this.healthBar);

    const rightBars = document.createElement('div');
    rightBars.className = 'mc-vitals-col mc-vitals-right';
    this.airBar = document.createElement('div');
    this.airBar.dataset.testid = 'hud-air';
    this.airBar.className = 'mc-vital-bar mc-air-bar';
    this.airBar.hidden = true;

    this.hungerBar = document.createElement('div');
    this.hungerBar.dataset.testid = 'hud-hunger';
    this.hungerBar.className = 'mc-vital-bar mc-hunger-bar';
    rightBars.append(this.airBar, this.hungerBar);

    this.barsRow.append(leftBars, rightBars);

    this.xpLevelBar = document.createElement('div');
    this.xpLevelBar.dataset.testid = 'hud-xp-level';
    this.xpLevelBar.className = 'mc-xp-bar';

    this.hotbar = document.createElement('div');
    this.hotbar.dataset.testid = 'hud-hotbar';
    this.hotbar.className = 'mc-hotbar';
    this.hotbar.setAttribute('role', 'tablist');

    for (let i = 0; i < 9; i += 1) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.testid = `hud-slot-${i}`;
      btn.className = 'mc-hotbar-slot';
      btn.setAttribute('role', 'tab');

      const hotkey = document.createElement('span');
      hotkey.className = 'slot-hotkey';
      hotkey.textContent = String(i + 1);

      const iconCanvas = document.createElement('canvas');
      iconCanvas.width = 32;
      iconCanvas.height = 32;
      iconCanvas.className = 'mc-slot-icon';

      const countSpan = document.createElement('span');
      countSpan.className = 'slot-count';
      countSpan.dataset.testid = `hud-slot-count-${i}`;

      btn.append(hotkey, iconCanvas, countSpan);
      btn.addEventListener('click', () => {
        onSelectSlot(i);
      });

      this.slots.push({
        root: btn,
        hotkey,
        iconCanvas,
        countSpan,
        lastSig: '',
        lastActive: null,
      });
      this.hotbar.append(btn);
    }

    this.hudBottom.append(this.barsRow, this.xpLevelBar, this.hotbar);

    // F3 Debug Overlay
    this.f3Overlay = document.createElement('aside');
    this.f3Overlay.dataset.testid = 'f3-overlay';
    this.f3Overlay.className = 'mc-f3-overlay';
    this.f3Overlay.hidden = true;

    const makeF3Row = (testId?: string): HTMLElement => {
      const div = document.createElement('div');
      div.className = 'mc-f3-row';
      if (testId) {
        div.dataset.testid = testId;
      }
      this.f3Overlay.append(div);
      return div;
    };

    this.f3Title = makeF3Row();
    this.f3Title.className = 'mc-f3-title';
    this.f3Fps = makeF3Row('f3-fps');
    this.f3Tps = makeF3Row('f3-tps');
    this.f3Coords = makeF3Row('f3-coords');
    this.f3Facing = makeF3Row('f3-facing');
    this.f3Biome = makeF3Row('f3-biome');
    this.f3Light = makeF3Row('f3-light');
    this.f3Chunks = makeF3Row('f3-chunks');
    this.f3Dimension = makeF3Row('f3-dimension');
    this.f3Gamemode = makeF3Row('f3-gamemode');

    this.root.append(this.crosshair, this.bossBar, this.hudBottom, this.f3Overlay);
    container.append(this.root);

    this.unsubscribeLocale = onLocaleChange(() => {
      this.lastVitalsSig = '';
      this.textCache.clear();
      if (this.lastSnapshot) {
        for (const s of this.slots) s.lastSig = '';
        this.update(this.lastSnapshot, this.lastFps, this.lastTps, this.lastMeshedChunks);
      }
    });
  }

  public setAtlas(atlas: ProceduralAtlas | null): void {
    this.atlas = atlas;
    for (const s of this.slots) {
      s.lastSig = '';
    }
  }

  public setVisible(visible: boolean): void {
    this.root.hidden = !visible;
  }

  public setCrosshairVisible(visible: boolean): void {
    this.crosshair.hidden = !visible;
  }

  public isF3Visible(): boolean {
    return !this.f3Overlay.hidden;
  }

  public toggleF3(force?: boolean): boolean {
    const next = force !== undefined ? force : this.f3Overlay.hidden;
    this.f3Overlay.hidden = !next;
    if (next && this.lastSnapshot) {
      this.updateF3(this.lastSnapshot, this.lastFps, this.lastTps, this.lastMeshedChunks);
    }
    return next;
  }

  public update(
    snapshot: SimulationSnapshot,
    fps: number,
    tps: number,
    meshedChunksCount: number,
  ): void {
    this.lastSnapshot = snapshot;
    this.lastFps = fps;
    this.lastTps = tps;
    this.lastMeshedChunks = meshedChunksCount;

    const p = snapshot.player;
    const isSurvivalLike =
      p.gameMode === 'survival' || p.gameMode === 'hardcore' || p.gameMode === 'adventure';
    const locale = getLocale();

    const vitalsSig = `${p.gameMode}:${p.health}:${p.maxHealth}:${p.hunger}:${p.armor}:${p.oxygen}:${p.inWater}:${p.xpLevel}:${locale}`;
    if (vitalsSig !== this.lastVitalsSig) {
      this.lastVitalsSig = vitalsSig;
      this.healthBar.hidden = !isSurvivalLike;
      this.hungerBar.hidden = !isSurvivalLike;
      this.xpLevelBar.hidden = !isSurvivalLike;
      this.armorBar.hidden = !isSurvivalLike || p.armor <= 0;
      this.airBar.hidden = !isSurvivalLike || (!p.inWater && p.oxygen >= p.maxOxygen);

      if (isSurvivalLike) {
        const hpVal = Math.round(p.health * 10) / 10;
        this.healthBar.setAttribute('aria-valuenow', String(hpVal));
        this.healthBar.dataset.health = String(hpVal);
        this.healthBar.title = `${t('hud.health')}: ${hpVal}/${p.maxHealth}`;
        const fullHearts = Math.floor(p.health / 2);
        const halfHeart = p.health % 2 >= 1 ? 1 : 0;
        const emptyHearts = Math.max(0, 10 - fullHearts - halfHeart);
        this.healthBar.textContent =
          '♥'.repeat(Math.min(10, fullHearts)) +
          (halfHeart ? '♡' : '') +
          '·'.repeat(emptyHearts);

        const foodVal = Math.round(p.hunger * 10) / 10;
        this.hungerBar.setAttribute('aria-valuenow', String(foodVal));
        this.hungerBar.dataset.hunger = String(foodVal);
        this.hungerBar.title = `${t('hud.hunger')}: ${foodVal}/20`;
        const fullShanks = Math.floor(p.hunger / 2);
        this.hungerBar.textContent =
          '🍖'.repeat(Math.min(10, fullShanks)) + '·'.repeat(Math.max(0, 10 - fullShanks));

        if (!this.armorBar.hidden) {
          this.armorBar.setAttribute('aria-valuenow', String(p.armor));
          this.armorBar.dataset.armor = String(p.armor);
          this.armorBar.title = `${t('hud.armor')}: ${p.armor}/20`;
          this.armorBar.textContent = '🛡'.repeat(Math.max(1, Math.ceil(p.armor / 2)));
        }

        if (!this.airBar.hidden) {
          this.airBar.setAttribute('aria-valuenow', String(p.oxygen));
          this.airBar.dataset.air = String(p.oxygen);
          this.airBar.title = `${t('hud.air')}: ${p.oxygen}/${p.maxOxygen}`;
          const bubbles = Math.max(0, Math.ceil((p.oxygen / p.maxOxygen) * 10));
          this.airBar.textContent = '○'.repeat(bubbles);
        }

        this.xpLevelBar.setAttribute('aria-valuenow', String(p.xpLevel));
        this.xpLevelBar.dataset.level = String(p.xpLevel);
        this.xpLevelBar.textContent = t('hud.xpLevel', { level: p.xpLevel });
      }
    }

    // BossBar (hidden in M1 when bossBar is null)
    const hideBoss = snapshot.bossBar === null;
    if (this.bossBar.hidden !== hideBoss) {
      this.bossBar.hidden = hideBoss;
    }

    // Hotbar 9 slots
    for (let i = 0; i < 9; i += 1) {
      const slotDom = this.slots[i]!;
      const stack = p.hotbar[i] ?? null;
      const isSelected = p.selectedSlot === i;

      if (slotDom.lastActive !== isSelected) {
        slotDom.lastActive = isSelected;
        slotDom.root.setAttribute('aria-selected', isSelected ? 'true' : 'false');
        slotDom.root.dataset.active = isSelected ? 'true' : 'false';
        slotDom.root.classList.toggle('active', isSelected);
      }

      const sig = `${stack?.itemId ?? ''}:${stack?.count ?? 0}:${locale}`;
      if (sig !== slotDom.lastSig) {
        slotDom.lastSig = sig;
        if (stack && stack.count > 0) {
          const displayName = getItemDisplayName(stack.itemId, locale);
          slotDom.root.dataset.itemId = stack.itemId;
          slotDom.root.dataset.item = stack.itemId;
          slotDom.root.dataset.count = String(stack.count);
          slotDom.root.setAttribute('aria-label', displayName);
          slotDom.root.title = displayName;
          slotDom.countSpan.textContent = stack.count > 1 ? String(stack.count) : '';
          this.drawItemTile(stack.itemId, slotDom.iconCanvas);
          slotDom.iconCanvas.hidden = false;
        } else {
          delete slotDom.root.dataset.itemId;
          delete slotDom.root.dataset.item;
          delete slotDom.root.dataset.count;
          slotDom.root.removeAttribute('aria-label');
          slotDom.root.removeAttribute('title');
          slotDom.countSpan.textContent = '';
          const ctx = slotDom.iconCanvas.getContext('2d');
          ctx?.clearRect(0, 0, slotDom.iconCanvas.width, slotDom.iconCanvas.height);
          slotDom.iconCanvas.hidden = true;
        }
      }
    }

    if (!this.f3Overlay.hidden) {
      this.updateF3(snapshot, fps, tps, meshedChunksCount);
    }
  }

  private drawItemTile(itemId: string, canvas: HTMLCanvasElement): void {
    if (!this.atlas) return;
    const itemDef = getItemDef(itemId);
    if (!itemDef) return;
    let tileId = itemDef.id;
    if (itemDef.placesBlock !== undefined && itemDef.id !== 'water_bucket') {
      const blockDef = getBlockDef(itemDef.placesBlock);
      tileId =
        blockDef.id === 'grass_block'
          ? 'grass_side'
          : blockDef.atlasTiles.north || blockDef.atlasTiles.top;
    }
    this.atlas.drawTileToCanvas(tileId, canvas);
  }

  private updateF3(
    snapshot: SimulationSnapshot,
    fps: number,
    tps: number,
    meshedChunksCount: number,
  ): void {
    const p = snapshot.player;
    const cardinal = getCardinalDirection(p.yaw);
    const yawDeg = radToDeg(p.yaw).toFixed(1);
    const pitchDeg = radToDeg(p.pitch).toFixed(1);
    const biomeDef = getBiomeDef(snapshot.biome);

    setTextCached(this.f3Title, t('f3.title'), this.textCache);
    setTextCached(
      this.f3Fps,
      t('f3.fps', { fps: Math.max(1, Math.round(fps)) }),
      this.textCache,
    );

    const tickStr = String(snapshot.tick);
    if (this.lastTickAttr !== tickStr) {
      this.lastTickAttr = tickStr;
      this.f3Tps.dataset.tick = tickStr;
    }
    setTextCached(
      this.f3Tps,
      t('f3.tps', { tps: tps.toFixed(1), tick: snapshot.tick }),
      this.textCache,
    );
    setTextCached(
      this.f3Coords,
      t('f3.coords', {
        x: p.pos.x.toFixed(2),
        y: p.pos.y.toFixed(2),
        z: p.pos.z.toFixed(2),
      }),
      this.textCache,
    );
    setTextCached(
      this.f3Facing,
      t('f3.facing', {
        direction: t(`direction.${cardinal}`),
        yaw: yawDeg,
        pitch: pitchDeg,
      }),
      this.textCache,
    );
    setTextCached(
      this.f3Biome,
      t('f3.biome', { biome: t(biomeDef.i18nKey) }),
      this.textCache,
    );
    setTextCached(
      this.f3Light,
      t('f3.light', { sky: snapshot.light.sky, block: snapshot.light.block }),
      this.textCache,
    );
    setTextCached(
      this.f3Chunks,
      t('f3.chunks', { loaded: snapshot.loadedChunksCount, meshed: meshedChunksCount }),
      this.textCache,
    );
    setTextCached(
      this.f3Dimension,
      t('f3.dimension', { dimension: t(`dimension.${snapshot.dimension}`) }),
      this.textCache,
    );
    setTextCached(
      this.f3Gamemode,
      t('f3.gamemode', { gamemode: t(`gamemode.${p.gameMode}`) }),
      this.textCache,
    );
  }

  public dispose(): void {
    this.unsubscribeLocale();
    this.root.remove();
  }
}
