import type { RiderInput, WeatherKind } from './Contracts';

export interface WalkVector {
  /** -1 (left) .. +1 (right) */
  x: number;
  /** -1 (backward) .. +1 (forward) */
  z: number;
}

export interface OrbitDelta {
  /** Radians of horizontal orbit change */
  yaw: number;
  /** Radians of vertical orbit change */
  pitch: number;
}

export type TouchButton = 'jump' | 'brake' | 'interact' | 'pause' | 'recover';

const FLIP_DOUBLE_TAP_MS = 380;

/**
 * Screen-space stick offset (+dy is down) to axes where +z is up.
 * Travel past the deadzone is rescaled to 0..1 and |v| never exceeds 1.
 */
export function stickToAxes(
  dx: number,
  dy: number,
  radius: number,
  deadzone = 0.15,
): WalkVector {
  const len = Math.hypot(dx, dy);
  const mag = radius > 0 ? len / radius : 0;
  if (mag <= deadzone) return { x: 0, z: 0 };
  const scale = Math.min(1, (mag - deadzone) / (1 - deadzone)) / len;
  return { x: dx * scale, z: dy === 0 ? 0 : -dy * scale };
}

const clampUnit = (v: number, min = -1): number => Math.max(min, Math.min(1, v));

const TRACKED_CODES = new Set<string>([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'Space',
  'KeyF',
  'ShiftLeft',
  'ShiftRight',
  'KeyE',
  'KeyR',
  'Escape',
  'KeyM',
  'Digit1',
  'Digit2',
  'Digit3',
]);

const GAME_PREVENT_DEFAULT_CODES = new Set<string>([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
]);

export class InputManager {
  private readonly keysDown = new Set<string>();
  private readonly targetElement: HTMLElement | null;

  private interactQueued = false;
  private jumpQueued = false;
  private flipQueued = false;
  private lastSpaceDownMs = -Infinity;
  private touchX = 0;
  private touchZ = 0;
  private readonly touchDown = new Set<TouchButton>();
  private touchBoost = false;
  private recoverQueued = false;
  private escapeQueued = false;
  private muteQueued = false;
  private weatherSwitchQueued: WeatherKind | null = null;

  private orbitYawDelta = 0;
  private orbitPitchDelta = 0;
  private zoomDelta = 0;
  private isDragging = false;
  private activePointerId: number | null = null;
  private lastPointerX = 0;
  private lastPointerY = 0;

  private enabled = true;
  private disposed = false;

  private readonly dragSensitivity = 0.0052;
  private readonly pointerLockSensitivity = 0.0024;

  constructor(targetElement?: HTMLElement | null) {
    this.targetElement = targetElement ?? null;

    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);

    const pointerTarget: EventTarget = this.targetElement ?? window;
    pointerTarget.addEventListener('pointerdown', this.handlePointerDown);
    pointerTarget.addEventListener('wheel', this.handleWheel, { passive: false });
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerUp);
    document.addEventListener('mousemove', this.handlePointerLockMouseMove);
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.resetTouch();
      this.keysDown.clear();
      this.isDragging = false;
      this.activePointerId = null;
      this.orbitYawDelta = 0;
      this.orbitPitchDelta = 0;
      this.zoomDelta = 0;
    }
  }

  public consumeZoomDelta(): number {
    const z = this.zoomDelta;
    this.zoomDelta = 0;
    return z;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public isPointerDragging(): boolean {
    return this.isDragging || document.pointerLockElement !== null;
  }

  public requestPointerLock(): void {
    if (this.targetElement && typeof this.targetElement.requestPointerLock === 'function') {
      try {
        this.targetElement.requestPointerLock();
      } catch {
        // Ignore if browser rejects pointer lock; mouse-drag orbit remains active.
      }
    }
  }

  public exitPointerLock(): void {
    if (document.pointerLockElement && typeof document.exitPointerLock === 'function') {
      document.exitPointerLock();
    }
  }

  public isKeyDown(code: string): boolean {
    return this.enabled && this.keysDown.has(code);
  }

  /**
   * Normalized 2D walk vector for Chalet / Yard movement.
   * x: -1 (left) .. +1 (right), z: -1 (back) .. +1 (forward).
   */
  public getWalkVector(): WalkVector {
    if (!this.enabled) {
      return { x: 0, z: 0 };
    }

    let x = 0;
    let z = 0;
    if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) x -= 1;
    if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) x += 1;
    if (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')) z += 1;
    if (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')) z -= 1;
    x += this.touchX;
    z += this.touchZ;

    const len = Math.hypot(x, z);
    if (len > 1) {
      x /= len;
      z /= len;
    }
    return { x, z };
  }

  /**
   * Produces RiderInput for physics stepping. Consumes queued jump & recover presses.
   */
  public getRiderInput(): RiderInput {
    if (!this.enabled) {
      this.jumpQueued = false;
      this.flipQueued = false;
      this.recoverQueued = false;
      return {
        steer: 0,
        tuck: 0,
        brake: 0,
        jumpPressed: false,
        flipPressed: false,
        grabHeld: false,
        recoverPressed: false,
        boost: false,
      };
    }

    let steer = 0;
    if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) steer -= 1;
    if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) steer += 1;

    steer = clampUnit(steer + this.touchX);

    const keyTuck = this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp') ? 1 : 0;
    const tuck = clampUnit(keyTuck + Math.max(0, this.touchZ), 0);
    const brake =
      this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown') || this.touchDown.has('brake')
        ? 1
        : 0;
    const shift = this.keysDown.has('ShiftLeft') || this.keysDown.has('ShiftRight');
    const grabHeld = this.touchDown.has('jump') || this.keysDown.has('Space') || shift;

    return {
      steer,
      tuck,
      brake,
      jumpPressed: this.consumeJump(),
      flipPressed: this.consumeFlip(),
      grabHeld,
      recoverPressed: this.consumeRecover(),
      boost: shift || this.touchBoost,
    };
  }

  public consumeInteract(): boolean {
    const val = this.interactQueued;
    this.interactQueued = false;
    return val;
  }

  public consumeJump(): boolean {
    const val = this.jumpQueued;
    this.jumpQueued = false;
    return val;
  }

  public consumeFlip(): boolean {
    const val = this.flipQueued;
    this.flipQueued = false;
    return val;
  }

  public consumeRecover(): boolean {
    const val = this.recoverQueued;
    this.recoverQueued = false;
    return val;
  }

  public consumeEscape(): boolean {
    const val = this.escapeQueued;
    this.escapeQueued = false;
    return val;
  }

  public consumeMuteToggle(): boolean {
    const val = this.muteQueued;
    this.muteQueued = false;
    return val;
  }

  public consumeWeatherSwitch(): WeatherKind | null {
    const val = this.weatherSwitchQueued;
    this.weatherSwitchQueued = null;
    return val;
  }

  public getOrbitDelta(): OrbitDelta {
    const delta: OrbitDelta = {
      yaw: this.orbitYawDelta,
      pitch: this.orbitPitchDelta,
    };
    this.orbitYawDelta = 0;
    this.orbitPitchDelta = 0;
    return delta;
  }

  public setTouchAxes(x: number, z: number): void {
    if (!this.enabled) return;
    this.touchX = clampUnit(x);
    this.touchZ = clampUnit(z);
  }

  public setTouchButton(button: TouchButton, down: boolean): void {
    if (!down) {
      this.touchDown.delete(button);
      return;
    }
    if (!this.enabled || this.touchDown.has(button)) return;
    this.touchDown.add(button);
    if (button === 'jump') this.queueJump(performance.now());
    else if (button === 'interact') this.interactQueued = true;
    else if (button === 'pause') this.escapeQueued = true;
    else if (button === 'recover') this.recoverQueued = true;
  }

  /** Northern Boost button: true on press, false on release. */
  public setTouchBoost(active: boolean): void {
    this.touchBoost = active && this.enabled;
  }

  /** Releases held touch state; presses already queued still reach the game. */
  public resetTouch(): void {
    this.touchX = 0;
    this.touchZ = 0;
    this.touchDown.clear();
    this.touchBoost = false;
  }

  private queueJump(nowMs: number): void {
    if (nowMs - this.lastSpaceDownMs <= FLIP_DOUBLE_TAP_MS) {
      this.flipQueued = true;
    }
    this.lastSpaceDownMs = nowMs;
    this.jumpQueued = true;
  }

  public clearQueuedActions(): void {
    this.interactQueued = false;
    this.jumpQueued = false;
    this.flipQueued = false;
    this.recoverQueued = false;
    this.escapeQueued = false;
    this.muteQueued = false;
    this.weatherSwitchQueued = null;
    this.orbitYawDelta = 0;
    this.orbitPitchDelta = 0;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    const pointerTarget: EventTarget = this.targetElement ?? window;
    pointerTarget.removeEventListener('pointerdown', this.handlePointerDown);
    pointerTarget.removeEventListener('wheel', this.handleWheel);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerUp);
    document.removeEventListener('mousemove', this.handlePointerLockMouseMove);
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    const target = e.target as HTMLElement | null;
    // Escape still has to close Pause while a volume slider has focus.
    const escapeOnSlider = e.code === 'Escape' && (target as HTMLInputElement | null)?.type === 'range';
    if (
      !escapeOnSlider &&
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable)
    ) {
      return;
    }

    if (GAME_PREVENT_DEFAULT_CODES.has(e.code)) {
      e.preventDefault();
    }

    if (!TRACKED_CODES.has(e.code)) return;

    const wasDown = this.keysDown.has(e.code);
    this.keysDown.add(e.code);

    if (!wasDown) {
      switch (e.code) {
        case 'KeyE':
          this.interactQueued = true;
          break;
        case 'Space':
          this.queueJump(performance.now());
          break;
        case 'KeyF':
          this.flipQueued = true;
          break;
        case 'KeyR':
          this.recoverQueued = true;
          break;
        case 'Escape':
          this.escapeQueued = true;
          break;
        case 'KeyM':
          this.muteQueued = true;
          break;
        case 'Digit1':
          this.weatherSwitchQueued = 'sun';
          break;
        case 'Digit2':
          this.weatherSwitchQueued = 'snow';
          break;
        case 'Digit3':
          this.weatherSwitchQueued = 'blizzard';
          break;
      }
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keysDown.delete(e.code);
  };

  private handleBlur = (): void => {
    this.resetTouch();
    this.keysDown.clear();
    this.isDragging = false;
    this.activePointerId = null;
  };

  private handlePointerDown = (ev: Event): void => {
    if (!this.enabled) return;
    const e = ev as PointerEvent;
    if (e.button !== 0 && e.button !== 2) return;

    // Ignore clicks starting on interactive UI controls
    const target = e.target as HTMLElement | null;
    if (target && target.closest('button, a, input, select, .alpine-modal, .alpine-hud-interactive')) {
      return;
    }

    this.isDragging = true;
    this.activePointerId = e.pointerId;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (!this.enabled || !this.isDragging) return;
    if (this.activePointerId !== null && e.pointerId !== this.activePointerId) return;
    if (document.pointerLockElement) return;

    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;

    this.orbitYawDelta -= dx * this.dragSensitivity;
    this.orbitPitchDelta -= dy * this.dragSensitivity;
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (this.activePointerId !== null && e.pointerId !== this.activePointerId) return;
    this.isDragging = false;
    this.activePointerId = null;
  };

  private handlePointerLockMouseMove = (e: MouseEvent): void => {
    if (!this.enabled || !document.pointerLockElement) return;
    this.orbitYawDelta -= e.movementX * this.pointerLockSensitivity;
    this.orbitPitchDelta -= e.movementY * this.pointerLockSensitivity;
  };

  private handleWheel = (ev: Event): void => {
    if (!this.enabled) return;
    const e = ev as WheelEvent;
    const target = e.target as HTMLElement | null;
    if (target && target.closest('.alpine-modal')) return;
    e.preventDefault();
    this.zoomDelta += Math.sign(e.deltaY) * 0.08;
  };
}
