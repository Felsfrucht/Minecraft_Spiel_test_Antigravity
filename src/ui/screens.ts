import { getLocale, onLocaleChange } from '../i18n';
import { getBlockDef } from '../sim/registry/blocks';
import { getItemDef, getItemDisplayName, type ItemStack } from '../sim/registry/items';
import type { InventoryAction, PlayerSnapshot } from '../sim/simulationWorld';
import type { ProceduralAtlas } from '../render/textures/atlasGenerator';

export type ContainerScreenId =
  | 'inventory'
  | 'crafting'
  | 'furnace'
  | 'chest'
  | 'enchanting'
  | 'anvil'
  | 'brewing'
  | 'smithing'
  | 'trading'
  | 'gameover'
  | 'credits';

const ALL_SCREEN_IDS: readonly ContainerScreenId[] = [
  'inventory',
  'crafting',
  'furnace',
  'chest',
  'enchanting',
  'anvil',
  'brewing',
  'smithing',
  'trading',
  'gameover',
  'credits',
];

const SCREEN_TITLES: Readonly<Record<ContainerScreenId, { de: string; en: string }>> = {
  inventory: { de: 'Inventar', en: 'Inventory' },
  crafting: { de: 'Werkbank', en: 'Crafting Table' },
  furnace: { de: 'Ofen', en: 'Furnace' },
  chest: { de: 'Truhe', en: 'Chest' },
  enchanting: { de: 'Zaubertisch', en: 'Enchanting Table' },
  anvil: { de: 'Amboss', en: 'Anvil' },
  brewing: { de: 'Braustand', en: 'Brewing Stand' },
  smithing: { de: 'Schmiedetisch', en: 'Smithing Table' },
  trading: { de: 'Handel', en: 'Trading' },
  gameover: { de: 'Du bist gestorben!', en: 'Game Over' },
  credits: { de: 'Abspann', en: 'Credits' },
};

interface InvSlotButton {
  area: 'hotbar' | 'inventory';
  index: number;
  globalIndex: number;
  button: HTMLButtonElement;
  canvas: HTMLCanvasElement;
  countSpan: HTMLSpanElement;
}

export class ContainerScreens {
  private readonly screens = new Map<ContainerScreenId, HTMLElement>();
  private readonly invTitle: HTMLElement;
  private readonly invSlots: InvSlotButton[] = [];
  private activeScreen: ContainerScreenId | null = null;
  private selectedSource: { area: 'hotbar' | 'inventory'; index: number } | null = null;
  private atlas: ProceduralAtlas | null = null;
  private lastPlayer: PlayerSnapshot | null = null;
  private readonly onAction: (action: InventoryAction) => void;
  private readonly onClose: () => void;
  private readonly unsubscribeLocale: () => void;

  public constructor(
    container: HTMLElement,
    onAction: (action: InventoryAction) => void,
    onClose: () => void,
  ) {
    this.onAction = onAction;
    this.onClose = onClose;

    this.invTitle = document.createElement('h2');
    this.invTitle.className = 'mc-screen-title';

    for (const id of ALL_SCREEN_IDS) {
      const overlay = document.createElement('section');
      overlay.dataset.testid = `screen-${id}`;
      overlay.className = 'mc-screen-overlay';
      overlay.hidden = true;

      if (id === 'inventory') {
        const card = document.createElement('div');
        card.className = 'mc-panel mc-inventory-panel';

        const backpackGrid = document.createElement('div');
        backpackGrid.className = 'mc-inv-grid';

        const hotbarGrid = document.createElement('div');
        hotbarGrid.className = 'mc-inv-grid mc-inv-hotbar-grid';

        const createSlot = (
          area: 'hotbar' | 'inventory',
          index: number,
          globalIndex: number,
        ): InvSlotButton => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'mc-inv-slot';
          btn.dataset.slot = String(globalIndex);
          btn.dataset.slotIndex = String(globalIndex);
          if (area === 'hotbar') {
            btn.dataset.testid = `inv-hotbar-${index}`;
          } else {
            btn.dataset.testid = `inv-slot-${index}`;
          }

          const canvas = document.createElement('canvas');
          canvas.width = 32;
          canvas.height = 32;
          canvas.className = 'mc-slot-icon';

          const countSpan = document.createElement('span');
          countSpan.className = 'slot-count';

          btn.append(canvas, countSpan);
          btn.addEventListener('click', () => {
            if (!this.selectedSource) {
              this.selectedSource = { area, index };
              btn.classList.add('selected');
            } else {
              const prev = this.selectedSource;
              this.selectedSource = null;
              for (const s of this.invSlots) {
                s.button.classList.remove('selected');
              }
              if (prev.area !== area || prev.index !== index) {
                this.onAction({
                  type: 'swapSlots',
                  fromArea: prev.area,
                  fromIndex: prev.index,
                  toArea: area,
                  toIndex: index,
                });
              }
            }
          });
          return { area, index, globalIndex, button: btn, canvas, countSpan };
        };

        // 27 backpack slots (indices 9..35)
        for (let i = 0; i < 27; i += 1) {
          const s = createSlot('inventory', i, 9 + i);
          this.invSlots.push(s);
          backpackGrid.append(s.button);
        }

        // 9 hotbar slots (indices 0..8)
        for (let i = 0; i < 9; i += 1) {
          const s = createSlot('hotbar', i, i);
          this.invSlots.push(s);
          hotbarGrid.append(s.button);
        }

        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'mc-btn mc-btn-secondary mc-screen-close';
        closeBtn.textContent = '×';
        closeBtn.addEventListener('click', () => this.closeActive());

        const header = document.createElement('div');
        header.className = 'mc-screen-header';
        header.append(this.invTitle, closeBtn);

        card.append(header, backpackGrid, hotbarGrid);
        overlay.append(card);
      } else {
        const card = document.createElement('div');
        card.className = 'mc-panel mc-inventory-panel';
        const title = document.createElement('h2');
        title.className = 'mc-screen-title';
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'mc-btn mc-btn-secondary mc-screen-close';
        closeBtn.textContent = '×';
        closeBtn.addEventListener('click', () => this.closeActive());

        const header = document.createElement('div');
        header.className = 'mc-screen-header';
        header.append(title, closeBtn);
        card.append(header);
        overlay.append(card);
      }

      this.screens.set(id, overlay);
      container.append(overlay);
    }

    this.unsubscribeLocale = onLocaleChange(() => {
      this.applyLocalization();
      if (this.lastPlayer) {
        this.update(this.lastPlayer);
      }
    });
    this.applyLocalization();
  }

  public setAtlas(atlas: ProceduralAtlas | null): void {
    this.atlas = atlas;
  }

  public isOpen(): boolean {
    return this.activeScreen !== null;
  }

  public getActiveScreen(): ContainerScreenId | null {
    return this.activeScreen;
  }

  public open(id: ContainerScreenId): void {
    if (document.pointerLockElement) {
      try {
        document.exitPointerLock();
      } catch {
        // Ignore
      }
    }
    this.closeActive(false);
    const el = this.screens.get(id);
    if (!el) return;
    this.activeScreen = id;
    el.hidden = false;
    if (this.lastPlayer) {
      this.update(this.lastPlayer);
    }
  }

  public toggleInventory(): void {
    if (this.activeScreen === 'inventory') {
      this.closeActive();
    } else {
      this.open('inventory');
    }
  }

  public closeActive(notify = true): void {
    const prev = this.activeScreen;
    this.activeScreen = null;
    this.selectedSource = null;
    for (const s of this.invSlots) {
      s.button.classList.remove('selected');
    }
    for (const el of this.screens.values()) {
      el.hidden = true;
    }
    if (prev !== null && notify) {
      this.onClose();
    }
  }

  public update(player: PlayerSnapshot): void {
    this.lastPlayer = player;
    if (this.activeScreen !== 'inventory') {
      return;
    }
    const locale = getLocale();
    for (const s of this.invSlots) {
      const stack: ItemStack | null =
        s.area === 'hotbar'
          ? (player.hotbar[s.index] ?? null)
          : (player.inventory[s.index] ?? null);

      if (stack && stack.count > 0) {
        const label = getItemDisplayName(stack.itemId, locale);
        s.button.dataset.itemId = stack.itemId;
        s.button.dataset.item = stack.itemId;
        s.button.dataset.count = String(stack.count);
        s.button.setAttribute('aria-label', label);
        s.button.title = label;
        s.countSpan.textContent = stack.count > 1 ? String(stack.count) : '';
        this.drawIcon(stack.itemId, s.canvas);
        s.canvas.hidden = false;
      } else {
        delete s.button.dataset.itemId;
        delete s.button.dataset.item;
        delete s.button.dataset.count;
        s.button.removeAttribute('aria-label');
        s.button.removeAttribute('title');
        s.countSpan.textContent = '';
        s.canvas.hidden = true;
      }
    }
  }

  private drawIcon(itemId: string, canvas: HTMLCanvasElement): void {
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

  public applyLocalization(): void {
    const lang = getLocale();
    for (const id of ALL_SCREEN_IDS) {
      const el = this.screens.get(id);
      if (!el) continue;
      const titleText = SCREEN_TITLES[id][lang];
      el.setAttribute('aria-label', titleText);
      const heading = el.querySelector('.mc-screen-title');
      if (heading) {
        heading.textContent = titleText;
      }
    }
  }

  public dispose(): void {
    this.unsubscribeLocale();
    for (const el of this.screens.values()) {
      el.remove();
    }
    this.screens.clear();
  }
}
