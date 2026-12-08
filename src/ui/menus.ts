import { getLocale, isLocale, onLocaleChange, setLocale, t, type Locale } from '../i18n';
import type { GameMode } from '../sim/player/playerState';
import { MAX_RENDER_DISTANCE, MIN_RENDER_DISTANCE } from '../sim/simulationWorld';

export interface StartWorldConfig {
  seed: string;
  gameMode: GameMode;
  renderDistance: number;
}

export interface MenuCallbacks {
  onStartWorld(config: StartWorldConfig): void;
  onResumeGame(): void;
  onSaveQuit(): void;
  onExportWorld(): void;
  onImportWorld(file: File): void;
  onRenderDistanceChanged(rd: number): void;
}

const GAME_MODES: readonly GameMode[] = [
  'survival',
  'hardcore',
  'creative',
  'adventure',
  'spectator',
];

export class GameMenus {
  public readonly startScreen: HTMLElement;
  public readonly pauseMenu: HTMLElement;

  private readonly startTitle: HTMLElement;
  private readonly startSubtitle: HTMLElement;
  private readonly btnNewWorld: HTMLButtonElement;
  private readonly newWorldPanel: HTMLElement;
  private readonly seedLabel: HTMLLabelElement;
  private readonly seedInput: HTMLInputElement;
  private readonly gamemodeLabel: HTMLLabelElement;
  private readonly gamemodeSelect: HTMLSelectElement;
  private readonly rdLabel: HTMLLabelElement;
  private readonly rdValueText: HTMLElement;
  private readonly rdSlider: HTMLInputElement;
  private readonly btnStartWorld: HTMLButtonElement;
  private readonly controlsHint: HTMLElement;

  private readonly pauseTitle: HTMLElement;
  private readonly btnResume: HTMLButtonElement;
  private readonly btnSaveQuit: HTMLButtonElement;
  private readonly btnExportWorld: HTMLButtonElement;
  private readonly importLabel: HTMLLabelElement;
  private readonly importInput: HTMLInputElement;
  private readonly importErrorText: HTMLElement;

  // Single shared language control moved between start-screen and pause-menu so
  // `[data-testid="select-language"]` never duplicates in the DOM.
  private readonly langRow: HTMLElement;
  private readonly langLabel: HTMLLabelElement;
  private readonly langSelect: HTMLSelectElement;
  private readonly startLangSlot: HTMLElement;
  private readonly pauseLangSlot: HTMLElement;

  private readonly unsubscribeLocale: () => void;

  public constructor(
    root: HTMLElement,
    initialConfig: { seed?: string; rd: number },
    callbacks: MenuCallbacks,
  ) {
    // 1. Start Screen
    this.startScreen = document.createElement('section');
    this.startScreen.dataset.testid = 'start-screen';
    this.startScreen.className = 'mc-overlay mc-start-screen';

    const startCard = document.createElement('div');
    startCard.className = 'mc-panel mc-start-panel';

    this.startTitle = document.createElement('h1');
    this.startTitle.className = 'mc-title';
    this.startSubtitle = document.createElement('p');
    this.startSubtitle.className = 'mc-subtitle';

    this.btnNewWorld = document.createElement('button');
    this.btnNewWorld.type = 'button';
    this.btnNewWorld.dataset.testid = 'btn-new-world';
    this.btnNewWorld.className = 'mc-btn mc-btn-secondary';

    this.newWorldPanel = document.createElement('div');
    this.newWorldPanel.className = 'mc-form-grid';

    // Seed row
    const seedRow = document.createElement('div');
    seedRow.className = 'mc-field';
    this.seedLabel = document.createElement('label');
    this.seedLabel.htmlFor = 'mc-input-seed';
    this.seedInput = document.createElement('input');
    this.seedInput.id = 'mc-input-seed';
    this.seedInput.type = 'text';
    this.seedInput.dataset.testid = 'input-world-seed';
    this.seedInput.value = initialConfig.seed ?? '';
    seedRow.append(this.seedLabel, this.seedInput);

    // Gamemode row
    const modeRow = document.createElement('div');
    modeRow.className = 'mc-field';
    this.gamemodeLabel = document.createElement('label');
    this.gamemodeLabel.htmlFor = 'mc-select-gamemode';
    this.gamemodeSelect = document.createElement('select');
    this.gamemodeSelect.id = 'mc-select-gamemode';
    this.gamemodeSelect.dataset.testid = 'select-gamemode';
    for (const mode of GAME_MODES) {
      const opt = document.createElement('option');
      opt.value = mode;
      this.gamemodeSelect.append(opt);
    }
    this.gamemodeSelect.value = 'survival';
    modeRow.append(this.gamemodeLabel, this.gamemodeSelect);

    // Render distance row
    const rdRow = document.createElement('div');
    rdRow.className = 'mc-field';
    const rdHeader = document.createElement('div');
    rdHeader.className = 'mc-field-header';
    this.rdLabel = document.createElement('label');
    this.rdLabel.htmlFor = 'mc-slider-rd';
    this.rdValueText = document.createElement('span');
    rdHeader.append(this.rdLabel, this.rdValueText);

    this.rdSlider = document.createElement('input');
    this.rdSlider.id = 'mc-slider-rd';
    this.rdSlider.type = 'range';
    this.rdSlider.min = String(MIN_RENDER_DISTANCE);
    this.rdSlider.max = String(MAX_RENDER_DISTANCE);
    this.rdSlider.step = '1';
    this.rdSlider.dataset.testid = 'slider-render-distance';
    this.rdSlider.value = String(
      Math.max(MIN_RENDER_DISTANCE, Math.min(MAX_RENDER_DISTANCE, Math.round(initialConfig.rd))),
    );
    this.rdSlider.addEventListener('input', () => {
      const val = Number(this.rdSlider.value);
      this.rdValueText.textContent = t('menu.renderDistanceValue', { chunks: val });
      callbacks.onRenderDistanceChanged(val);
    });
    rdRow.append(rdHeader, this.rdSlider);

    this.startLangSlot = document.createElement('div');

    this.btnStartWorld = document.createElement('button');
    this.btnStartWorld.type = 'button';
    this.btnStartWorld.dataset.testid = 'btn-start-world';
    this.btnStartWorld.className = 'mc-btn mc-btn-primary';

    this.controlsHint = document.createElement('p');
    this.controlsHint.className = 'mc-controls-hint';

    this.btnNewWorld.addEventListener('click', () => {
      this.newWorldPanel.hidden = false;
      this.seedInput.focus();
    });

    this.btnStartWorld.addEventListener('click', () => {
      const rd = Math.max(
        MIN_RENDER_DISTANCE,
        Math.min(MAX_RENDER_DISTANCE, Math.round(Number(this.rdSlider.value) || 6)),
      );
      const gm = (this.gamemodeSelect.value as GameMode) || 'survival';
      callbacks.onStartWorld({
        seed: this.seedInput.value,
        gameMode: gm,
        renderDistance: rd,
      });
    });

    this.newWorldPanel.append(seedRow, modeRow, rdRow, this.startLangSlot, this.btnStartWorld);
    startCard.append(
      this.startTitle,
      this.startSubtitle,
      this.btnNewWorld,
      this.newWorldPanel,
      this.controlsHint,
    );
    this.startScreen.append(startCard);

    // 2. Pause Menu
    this.pauseMenu = document.createElement('section');
    this.pauseMenu.dataset.testid = 'pause-menu';
    this.pauseMenu.className = 'mc-overlay mc-pause-menu';
    this.pauseMenu.hidden = true;

    const pauseCard = document.createElement('div');
    pauseCard.className = 'mc-panel mc-pause-panel';

    this.pauseTitle = document.createElement('h2');
    this.pauseTitle.className = 'mc-pause-title';

    this.btnResume = document.createElement('button');
    this.btnResume.type = 'button';
    this.btnResume.dataset.testid = 'btn-resume';
    this.btnResume.className = 'mc-btn mc-btn-primary';
    this.btnResume.addEventListener('click', () => callbacks.onResumeGame());

    this.pauseLangSlot = document.createElement('div');

    this.btnExportWorld = document.createElement('button');
    this.btnExportWorld.type = 'button';
    this.btnExportWorld.dataset.testid = 'btn-export-world';
    this.btnExportWorld.className = 'mc-btn mc-btn-secondary';
    this.btnExportWorld.addEventListener('click', () => callbacks.onExportWorld());

    this.importLabel = document.createElement('label');
    this.importLabel.className = 'mc-btn mc-btn-secondary mc-file-label';
    this.importInput = document.createElement('input');
    this.importInput.type = 'file';
    this.importInput.accept = '.json,application/json';
    this.importInput.dataset.testid = 'input-import-world';
    this.importInput.className = 'mc-file-input';
    this.importInput.addEventListener('change', () => {
      const file = this.importInput.files?.[0];
      if (file) {
        callbacks.onImportWorld(file);
        this.importInput.value = '';
      }
    });
    const importTextSpan = document.createElement('span');
    importTextSpan.className = 'mc-import-text';
    this.importLabel.append(importTextSpan, this.importInput);

    this.importErrorText = document.createElement('p');
    this.importErrorText.className = 'mc-error-text';
    this.importErrorText.hidden = true;

    this.btnSaveQuit = document.createElement('button');
    this.btnSaveQuit.type = 'button';
    this.btnSaveQuit.dataset.testid = 'btn-save-quit';
    this.btnSaveQuit.className = 'mc-btn mc-btn-danger';
    this.btnSaveQuit.addEventListener('click', () => callbacks.onSaveQuit());

    pauseCard.append(
      this.pauseTitle,
      this.btnResume,
      this.pauseLangSlot,
      this.btnExportWorld,
      this.importLabel,
      this.importErrorText,
      this.btnSaveQuit,
    );
    this.pauseMenu.append(pauseCard);

    // 3. Single shared Language Selector
    this.langRow = document.createElement('div');
    this.langRow.className = 'mc-field';
    this.langLabel = document.createElement('label');
    this.langLabel.htmlFor = 'mc-select-language';
    this.langSelect = document.createElement('select');
    this.langSelect.id = 'mc-select-language';
    this.langSelect.dataset.testid = 'select-language';

    const optDe = document.createElement('option');
    optDe.value = 'de';
    const optEn = document.createElement('option');
    optEn.value = 'en';
    this.langSelect.append(optDe, optEn);
    this.langSelect.value = getLocale();

    this.langSelect.addEventListener('change', () => {
      const val = this.langSelect.value.trim().toLowerCase();
      if (isLocale(val)) {
        setLocale(val);
      } else {
        this.langSelect.value = getLocale();
      }
    });
    this.langRow.append(this.langLabel, this.langSelect);
    this.startLangSlot.append(this.langRow);

    root.append(this.startScreen, this.pauseMenu);

    this.unsubscribeLocale = onLocaleChange((locale) => {
      this.applyLocalization(locale);
    });
    this.applyLocalization(getLocale());
  }

  public showStartScreen(): void {
    this.startScreen.hidden = false;
    this.pauseMenu.hidden = true;
    this.importErrorText.hidden = true;
    this.startLangSlot.append(this.langRow);
  }

  public hideStartScreen(): void {
    this.startScreen.hidden = true;
    this.pauseLangSlot.append(this.langRow);
  }

  public showPauseMenu(): void {
    this.importErrorText.hidden = true;
    this.pauseLangSlot.append(this.langRow);
    this.pauseMenu.hidden = false;
  }

  public hidePauseMenu(): void {
    this.pauseMenu.hidden = true;
  }

  public showImportError(): void {
    this.importErrorText.textContent = t('menu.exportImportError');
    this.importErrorText.hidden = false;
  }

  public getRenderDistance(): number {
    return Math.max(
      MIN_RENDER_DISTANCE,
      Math.min(MAX_RENDER_DISTANCE, Math.round(Number(this.rdSlider.value) || 6)),
    );
  }

  public setRenderDistance(rd: number): void {
    const clamped = Math.max(MIN_RENDER_DISTANCE, Math.min(MAX_RENDER_DISTANCE, Math.round(rd)));
    this.rdSlider.value = String(clamped);
    this.rdValueText.textContent = t('menu.renderDistanceValue', { chunks: clamped });
  }

  public applyLocalization(locale: Locale = getLocale()): void {
    document.documentElement.lang = locale;
    document.title = t('menu.title');

    this.startTitle.textContent = t('menu.title');
    this.startSubtitle.textContent = t('menu.subtitle');
    this.btnNewWorld.textContent = t('menu.newWorld');
    this.seedLabel.textContent = t('menu.worldSeed');
    this.seedInput.placeholder = t('menu.worldSeedPlaceholder');
    this.gamemodeLabel.textContent = t('menu.gamemode');
    for (const opt of Array.from(this.gamemodeSelect.options)) {
      const mode = opt.value as GameMode;
      opt.textContent = t(`gamemode.${mode}`);
    }
    this.rdLabel.textContent = t('menu.renderDistance');
    this.rdValueText.textContent = t('menu.renderDistanceValue', {
      chunks: Number(this.rdSlider.value) || 6,
    });
    this.btnStartWorld.textContent = t('menu.startWorld');
    this.controlsHint.textContent = t('menu.controlsHint');

    this.pauseTitle.textContent = t('menu.pauseTitle');
    this.btnResume.textContent = t('menu.resume');
    this.btnExportWorld.textContent = t('menu.exportWorld');
    const importSpan = this.importLabel.querySelector('.mc-import-text');
    if (importSpan) {
      importSpan.textContent = t('menu.importWorld');
    }
    this.btnSaveQuit.textContent = t('menu.saveQuit');
    if (!this.importErrorText.hidden) {
      this.importErrorText.textContent = t('menu.exportImportError');
    }

    this.langLabel.textContent = t('menu.language');
    const optDe = this.langSelect.querySelector('option[value="de"]');
    const optEn = this.langSelect.querySelector('option[value="en"]');
    if (optDe) optDe.textContent = t('menu.languageDe');
    if (optEn) optEn.textContent = t('menu.languageEn');
    this.langSelect.value = locale;
  }

  public dispose(): void {
    this.unsubscribeLocale();
    this.startScreen.remove();
    this.pauseMenu.remove();
  }
}
