import { clampPitchRad, degToRad, wrapYawRad } from '../sim/math/coords';
import { createNeutralInput, type PlayerInputTick } from '../sim/player/playerState';

const ARROW_LOOK_SPEED_RAD = degToRad(120); // 120 deg/sec
const POINTER_LOCK_SENSITIVITY = 0.0022;
const DRAG_SENSITIVITY = degToRad(0.5); // 0.5 deg/px matches worldActions.lookBy({ mode: 'drag' })

export interface InputUiCallbacks {
  isGameplayActive(): boolean;
  isTextInputFocused(): boolean;
  isStartScreenVisible(): boolean;
  isPauseMenuVisible(): boolean;
  isChatOpen(): boolean;
  isAnyScreenOpen(): boolean;
  onToggleF3(): void;
  onCyclePerspective(): void;
  onOpenChat(initialPrefix: string): void;
  onCloseChat(): void;
  onToggleInventory(): void;
  onCloseActiveScreen(): void;
  onOpenPauseMenu(): void;
  onResumeGame(): void;
  onSelectSlot(slot: number): void;
  onDropItem(entireStack: boolean): void;
  onUserGesture(): void;
  onPrimarySwing(): void;
  onSecondaryAction(): void;
  getCurrentSlot(): number;
}

export class InputController {
  private readonly canvas: HTMLCanvasElement;
  private readonly callbacks: InputUiCallbacks;

  private readonly keysDown = new Set<string>();
  private primaryMouseDown = false;
  private secondaryMouseDown = false;
  private pendingPrimaryPulse = false;
  private pendingSecondaryPulse = false;
  private pendingJumpPulse = false;
  private pendingSelectedSlot: number | undefined;

  private isDragging = false;
  private dragMovedBeyondThreshold = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private lastDragX = 0;
  private lastDragY = 0;

  private yaw = 0;
  private pitch = 0;
  private disposed = false;

  private readonly handleKeyDownBound: (e: KeyboardEvent) => void;
  private readonly handleKeyUpBound: (e: KeyboardEvent) => void;
  private readonly handleMouseDownBound: (e: MouseEvent) => void;
  private readonly handleMouseUpBound: (e: MouseEvent) => void;
  private readonly handleMouseMoveBound: (e: MouseEvent) => void;
  private readonly handleWheelBound: (e: WheelEvent) => void;
  private readonly handleClickBound: (e: MouseEvent) => void;
  private readonly handleContextMenuBound: (e: MouseEvent) => void;
  private readonly handleBlurBound: () => void;

  public constructor(canvas: HTMLCanvasElement, callbacks: InputUiCallbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;

    this.handleKeyDownBound = (e) => this.onKeyDown(e);
    this.handleKeyUpBound = (e) => this.onKeyUp(e);
    this.handleMouseDownBound = (e) => this.onMouseDown(e);
    this.handleMouseUpBound = (e) => this.onMouseUp(e);
    this.handleMouseMoveBound = (e) => this.onMouseMove(e);
    this.handleWheelBound = (e) => this.onWheel(e);
    this.handleClickBound = (e) => this.onCanvasClick(e);
    this.handleContextMenuBound = (e) => e.preventDefault();
    this.handleBlurBound = () => this.clearAllInputs();

    window.addEventListener('keydown', this.handleKeyDownBound);
    window.addEventListener('keyup', this.handleKeyUpBound);
    window.addEventListener('mouseup', this.handleMouseUpBound);
    window.addEventListener('mousemove', this.handleMouseMoveBound);
    window.addEventListener('blur', this.handleBlurBound);

    this.canvas.addEventListener('mousedown', this.handleMouseDownBound);
    this.canvas.addEventListener('wheel', this.handleWheelBound, { passive: false });
    this.canvas.addEventListener('click', this.handleClickBound);
    this.canvas.addEventListener('contextmenu', this.handleContextMenuBound);
  }

  public setOrientation(yaw: number, pitch: number): void {
    this.yaw = wrapYawRad(yaw);
    this.pitch = clampPitchRad(pitch);
  }

  public getYaw(): number {
    return this.yaw;
  }

  public getPitch(): number {
    return this.pitch;
  }

  public clearAllInputs(): void {
    this.keysDown.clear();
    this.primaryMouseDown = false;
    this.secondaryMouseDown = false;
    this.pendingPrimaryPulse = false;
    this.pendingSecondaryPulse = false;
    this.pendingJumpPulse = false;
    this.isDragging = false;
    this.dragMovedBeyondThreshold = false;
  }

  public focusCanvas(): void {
    if (!this.canvas.hasAttribute('tabindex')) {
      this.canvas.setAttribute('tabindex', '-1');
    }
    this.canvas.focus({ preventScroll: true });
  }

  public updateLookFrame(dtSec: number): void {
    if (!this.callbacks.isGameplayActive()) {
      return;
    }
    const clampedDt = Math.max(0, Math.min(0.1, dtSec));
    if (clampedDt === 0) return;

    const yawDir =
      (this.keysDown.has('ArrowLeft') ? 1 : 0) - (this.keysDown.has('ArrowRight') ? 1 : 0);
    const pitchDir =
      (this.keysDown.has('ArrowUp') ? 1 : 0) - (this.keysDown.has('ArrowDown') ? 1 : 0);

    if (yawDir !== 0) {
      this.yaw = wrapYawRad(this.yaw + yawDir * ARROW_LOOK_SPEED_RAD * clampedDt);
    }
    if (pitchDir !== 0) {
      this.pitch = clampPitchRad(this.pitch + pitchDir * ARROW_LOOK_SPEED_RAD * clampedDt);
    }
  }

  public consumeTickInput(): PlayerInputTick {
    if (!this.callbacks.isGameplayActive()) {
      this.pendingPrimaryPulse = false;
      this.pendingSecondaryPulse = false;
      this.pendingJumpPulse = false;
      this.pendingSelectedSlot = undefined;
      return {
        ...createNeutralInput(),
        yaw: this.yaw,
        pitch: this.pitch,
      };
    }

    const forward = this.keysDown.has('KeyW');
    const backward = this.keysDown.has('KeyS');
    const left = this.keysDown.has('KeyA');
    const right = this.keysDown.has('KeyD');
    const jump = this.keysDown.has('Space') || this.pendingJumpPulse;
    const sneak = this.keysDown.has('ShiftLeft') || this.keysDown.has('ShiftRight');
    const sprint = this.keysDown.has('ControlLeft') || this.keysDown.has('ControlRight');
    const primaryAction = this.primaryMouseDown || this.pendingPrimaryPulse;
    const secondaryAction = this.secondaryMouseDown || this.pendingSecondaryPulse;
    const selectedSlot = this.pendingSelectedSlot;

    this.pendingJumpPulse = false;
    this.pendingPrimaryPulse = false;
    this.pendingSecondaryPulse = false;
    this.pendingSelectedSlot = undefined;

    return {
      forward,
      backward,
      left,
      right,
      jump,
      sneak,
      sprint,
      primaryAction,
      secondaryAction,
      yaw: this.yaw,
      pitch: this.pitch,
      ...(selectedSlot !== undefined ? { selectedSlot } : {}),
    };
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (this.disposed) return;
    this.callbacks.onUserGesture();

    if (this.callbacks.isStartScreenVisible()) {
      return;
    }

    if (e.code === 'F3') {
      if (!this.callbacks.isTextInputFocused()) {
        e.preventDefault();
        this.callbacks.onToggleF3();
      }
      return;
    }

    if (e.code === 'Escape') {
      e.preventDefault();
      if (this.callbacks.isChatOpen()) {
        this.clearAllInputs();
        this.callbacks.onCloseChat();
        return;
      }
      if (this.callbacks.isAnyScreenOpen()) {
        this.clearAllInputs();
        this.callbacks.onCloseActiveScreen();
        return;
      }
      if (this.callbacks.isPauseMenuVisible()) {
        this.callbacks.onResumeGame();
        return;
      }
      if (!document.pointerLockElement) {
        this.clearAllInputs();
        this.callbacks.onOpenPauseMenu();
      } else {
        try {
          document.exitPointerLock();
        } catch {
          // Ignore exit errors
        }
      }
      return;
    }

    if (this.callbacks.isChatOpen() || this.callbacks.isTextInputFocused()) {
      return;
    }

    if (e.code === 'KeyE') {
      if (!this.callbacks.isPauseMenuVisible()) {
        e.preventDefault();
        this.clearAllInputs();
        this.callbacks.onToggleInventory();
      }
      return;
    }

    if (this.callbacks.isPauseMenuVisible() || this.callbacks.isAnyScreenOpen()) {
      return;
    }

    if (e.code === 'F5') {
      e.preventDefault();
      this.callbacks.onCyclePerspective();
      return;
    }

    if (e.code === 'KeyT') {
      e.preventDefault();
      this.clearAllInputs();
      this.callbacks.onOpenChat('');
      return;
    }

    if (e.code === 'Slash' || e.key === '/') {
      e.preventDefault();
      this.clearAllInputs();
      this.callbacks.onOpenChat('/');
      return;
    }

    if (e.code.startsWith('Digit') && e.code.length === 6) {
      const digit = Number(e.code.slice(5));
      if (digit >= 1 && digit <= 9) {
        const slot = digit - 1;
        this.pendingSelectedSlot = slot;
        this.callbacks.onSelectSlot(slot);
        return;
      }
    }

    if (e.code === 'KeyQ' && !e.repeat) {
      const entireStack =
        e.ctrlKey || this.keysDown.has('ControlLeft') || this.keysDown.has('ControlRight');
      this.callbacks.onDropItem(entireStack);
      return;
    }

    if (e.code === 'Space' || e.code.startsWith('Arrow')) {
      e.preventDefault();
    }

    if (e.code === 'Space' && !e.repeat) {
      this.pendingJumpPulse = true;
    }

    this.keysDown.add(e.code);
  }

  private onKeyUp(e: KeyboardEvent): void {
    this.keysDown.delete(e.code);
  }

  private onMouseDown(e: MouseEvent): void {
    if (this.disposed) return;
    this.callbacks.onUserGesture();
    if (!this.callbacks.isGameplayActive()) {
      return;
    }

    this.focusCanvas();

    if (e.button === 0) {
      this.primaryMouseDown = true;
      this.pendingPrimaryPulse = true;
      this.isDragging = !document.pointerLockElement;
      this.dragMovedBeyondThreshold = false;
      this.dragStartX = e.clientX;
      this.dragStartY = e.clientY;
      this.lastDragX = e.clientX;
      this.lastDragY = e.clientY;
      this.callbacks.onPrimarySwing();
    } else if (e.button === 2) {
      this.secondaryMouseDown = true;
      this.pendingSecondaryPulse = true;
      this.callbacks.onSecondaryAction();
    }
  }

  private onMouseUp(e: MouseEvent): void {
    if (e.button === 0) {
      this.primaryMouseDown = false;
      this.isDragging = false;
    } else if (e.button === 2) {
      this.secondaryMouseDown = false;
    }
  }

  private onMouseMove(e: MouseEvent): void {
    if (this.disposed || !this.callbacks.isGameplayActive()) {
      return;
    }

    if (document.pointerLockElement === this.canvas) {
      this.yaw = wrapYawRad(this.yaw - e.movementX * POINTER_LOCK_SENSITIVITY);
      this.pitch = clampPitchRad(this.pitch - e.movementY * POINTER_LOCK_SENSITIVITY);
      return;
    }

    if (this.isDragging && (e.buttons & 1) !== 0) {
      const dx = e.clientX - this.lastDragX;
      const dy = e.clientY - this.lastDragY;
      this.lastDragX = e.clientX;
      this.lastDragY = e.clientY;

      if (
        !this.dragMovedBeyondThreshold &&
        Math.hypot(e.clientX - this.dragStartX, e.clientY - this.dragStartY) > 3
      ) {
        this.dragMovedBeyondThreshold = true;
        this.primaryMouseDown = false;
        const totalDx = e.clientX - this.dragStartX;
        const totalDy = e.clientY - this.dragStartY;
        this.yaw = wrapYawRad(this.yaw - totalDx * DRAG_SENSITIVITY);
        this.pitch = clampPitchRad(this.pitch - totalDy * DRAG_SENSITIVITY);
        return;
      }

      if (this.dragMovedBeyondThreshold) {
        this.yaw = wrapYawRad(this.yaw - dx * DRAG_SENSITIVITY);
        this.pitch = clampPitchRad(this.pitch - dy * DRAG_SENSITIVITY);
      }
    }
  }

  private onCanvasClick(e: MouseEvent): void {
    if (this.disposed || !this.callbacks.isGameplayActive()) return;
    if (e.button !== 0 || this.dragMovedBeyondThreshold) {
      return;
    }
    this.focusCanvas();
    if (!document.pointerLockElement && typeof this.canvas.requestPointerLock === 'function') {
      try {
        const res = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      } catch {
        // Headless or blocked pointer lock gracefully falls back to drag + arrows
      }
    }
  }

  private onWheel(e: WheelEvent): void {
    if (this.disposed || !this.callbacks.isGameplayActive()) return;
    e.preventDefault();
    const cur = this.callbacks.getCurrentSlot();
    const delta = e.deltaY > 0 ? 1 : e.deltaY < 0 ? -1 : 0;
    if (delta === 0) return;
    const next = (cur + delta + 9) % 9;
    this.pendingSelectedSlot = next;
    this.callbacks.onSelectSlot(next);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearAllInputs();
    window.removeEventListener('keydown', this.handleKeyDownBound);
    window.removeEventListener('keyup', this.handleKeyUpBound);
    window.removeEventListener('mouseup', this.handleMouseUpBound);
    window.removeEventListener('mousemove', this.handleMouseMoveBound);
    window.removeEventListener('blur', this.handleBlurBound);
    this.canvas.removeEventListener('mousedown', this.handleMouseDownBound);
    this.canvas.removeEventListener('wheel', this.handleWheelBound);
    this.canvas.removeEventListener('click', this.handleClickBound);
    this.canvas.removeEventListener('contextmenu', this.handleContextMenuBound);
  }
}
