import { getLocale, onLocaleChange, t } from '../i18n';
import type { SimEvent } from '../sim/simulationWorld';

export interface ChatCallbacks {
  onSubmitInput(rawText: string): void;
  onClose(): void;
}

const MAX_LOG_LINES = 120;

export class ChatConsole {
  private readonly root: HTMLElement;
  private readonly logEl: HTMLElement;
  private readonly inputEl: HTMLInputElement;
  private readonly callbacks: ChatCallbacks;
  private readonly unsubscribeLocale: () => void;
  private openState = false;

  public constructor(container: HTMLElement, callbacks: ChatCallbacks) {
    this.callbacks = callbacks;

    this.root = document.createElement('div');
    this.root.className = 'mc-chat-container';
    this.root.hidden = true;

    this.logEl = document.createElement('div');
    this.logEl.dataset.testid = 'chat-log';
    this.logEl.className = 'mc-chat-log';

    this.inputEl = document.createElement('input');
    this.inputEl.type = 'text';
    this.inputEl.dataset.testid = 'chat-input';
    this.inputEl.className = 'mc-chat-input';
    this.inputEl.hidden = true;

    this.inputEl.addEventListener('keydown', (e) => {
      if (e.code === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        const raw = this.inputEl.value;
        this.close();
        const trimmed = raw.trim();
        if (trimmed.length > 0 && trimmed !== '/') {
          this.callbacks.onSubmitInput(trimmed);
        }
        return;
      }
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      }
    });

    this.root.append(this.logEl, this.inputEl);
    container.append(this.root);

    this.unsubscribeLocale = onLocaleChange(() => {
      this.applyLocalization();
    });
    this.applyLocalization();
  }

  public isOpen(): boolean {
    return this.openState;
  }

  public setWorldVisible(visible: boolean): void {
    this.root.hidden = !visible;
    if (!visible) {
      this.close(false);
    }
  }

  public open(initialPrefix = ''): void {
    if (document.pointerLockElement) {
      try {
        document.exitPointerLock();
      } catch {
        // Ignore
      }
    }
    this.openState = true;
    this.root.classList.add('open');
    this.inputEl.hidden = false;
    this.inputEl.value = initialPrefix;
    this.inputEl.focus();
    const len = initialPrefix.length;
    this.inputEl.setSelectionRange(len, len);
    this.logEl.scrollTop = this.logEl.scrollHeight;
  }

  public close(notify = true): void {
    const wasOpen = this.openState;
    this.openState = false;
    this.root.classList.remove('open');
    this.inputEl.hidden = true;
    this.inputEl.value = '';
    this.inputEl.blur();
    if (wasOpen && notify) {
      this.callbacks.onClose();
    }
  }

  public appendMessage(text: string, isError = false): void {
    const trimmed = text.trim();
    if (trimmed.length === 0) return;

    const line = document.createElement('div');
    line.className = isError ? 'mc-chat-line error' : 'mc-chat-line';
    line.dataset.error = isError ? 'true' : 'false';
    line.textContent = trimmed;
    this.logEl.append(line);

    while (this.logEl.children.length > MAX_LOG_LINES) {
      this.logEl.firstElementChild?.remove();
    }
    this.logEl.scrollTop = this.logEl.scrollHeight;
  }

  public clearLog(): void {
    this.logEl.replaceChildren();
  }

  public handleSimEvents(events: readonly SimEvent[]): void {
    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i]!;
      if (ev.type === 'chatMessage') {
        this.appendMessage(ev.text, ev.isError);
      }
    }
  }

  public applyLocalization(): void {
    void getLocale();
    this.inputEl.placeholder = t('hud.chatPlaceholder');
  }

  public dispose(): void {
    this.unsubscribeLocale();
    this.root.remove();
  }
}
