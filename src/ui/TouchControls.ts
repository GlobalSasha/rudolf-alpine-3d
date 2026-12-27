import type { GameMode, InteractablePrompt } from '../core/Contracts';
import { getDeviceFormFactor, isTouchDevice } from '../core/Device';
import { stickToAxes, type InputManager, type TouchButton } from '../core/Input';

type TouchInput = Pick<InputManager, 'setTouchAxes' | 'setTouchButton' | 'setTouchBoost' | 'resetTouch'>;

const BUTTON_LABELS: Record<TouchButton, string> = {
  interact: 'Действие',
  recover: 'На трассу',
  pause: 'Пауза',
  brake: 'Тормоз',
  jump: 'Прыжок',
};

/** On-screen stick and buttons, shown only on touch devices. Also owns the `touch-ui` class the styles rely on. */
export class TouchControls {
  private readonly input: TouchInput;
  private readonly rootEl: HTMLElement;
  private readonly stickEl: HTMLElement;
  private readonly knobEl: HTMLElement;
  private readonly buttons = new Map<TouchButton, HTMLButtonElement>();
  private readonly boost: HTMLButtonElement;
  private readonly coarse = window.matchMedia('(pointer: coarse)');
  private touch = false;

  private stickPointer: number | null = null;
  private mode: GameMode = 'CHALET';
  private started = false;
  private prompt: InteractablePrompt | null = null;
  private snowballState: 'idle' | 'crafting' | 'holding' = 'idle';
  private lastKey = '';

  constructor(host: HTMLElement, input: TouchInput, private readonly onLayoutChange?: () => void) {
    this.input = input;
    this.rootEl = document.createElement('div');
    this.rootEl.className = 'alpine-touch alpine-hidden';
    this.rootEl.innerHTML = `
      <div class="alpine-stick" aria-label="Стик движения"><span class="alpine-stick-knob"></span></div>
      <button type="button" class="alpine-touch-btn alpine-hidden" data-touch="pause" aria-label="${BUTTON_LABELS.pause}">⏸︎</button>
      <button type="button" class="alpine-touch-btn alpine-hidden" data-touch="recover" aria-label="${BUTTON_LABELS.recover}">↺</button>
      <div class="alpine-touch-buttons">
        <button type="button" class="alpine-touch-btn alpine-hidden" data-touch-boost aria-label="Турбо">
          <span aria-hidden="true">ϟ</span>Турбо<small>АВТО</small>
        </button>
        ${(['interact', 'brake', 'jump'] as const)
          .map(
            (b) =>
              `<button type="button" class="alpine-touch-btn alpine-hidden" data-touch="${b}">${BUTTON_LABELS[b]}</button>`,
          )
          .join('')}
      </div>`;
    host.appendChild(this.rootEl);
    this.stickEl = this.rootEl.querySelector<HTMLElement>('.alpine-stick')!;
    this.knobEl = this.rootEl.querySelector<HTMLElement>('.alpine-stick-knob')!;

    this.rootEl.addEventListener('contextmenu', (e) => e.preventDefault());
    // Prevent iOS Safari proprietary pinch-zoom gesture during two-thumb steering + jump/brake
    const blockGesture = (e: Event) => e.preventDefault();
    this.rootEl.addEventListener('gesturestart', blockGesture, { passive: false });
    this.rootEl.addEventListener('gesturechange', blockGesture, { passive: false });
    this.bindStick();
    this.boost = this.rootEl.querySelector<HTMLButtonElement>('[data-touch-boost]')!;
    this.rootEl.querySelectorAll<HTMLButtonElement>('[data-touch], [data-touch-boost]').forEach((el) => {
      const button = el.dataset.touch as TouchButton | undefined;
      if (button) this.buttons.set(button, el);
      const suppressGhostClick = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
      };
      // Suppress delayed synthetic clicks without blocking touchstart->pointerdown synthesis on iOS Safari
      el.addEventListener('touchend', suppressGhostClick, { passive: false });
      el.addEventListener('click', suppressGhostClick);
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          // iOS WebKit may throw InvalidStateError during rapid multi-touch; release still fires via pointerup/cancel
        }
        if (button) this.input.setTouchButton(button, true);
        else this.input.setTouchBoost(true);
      });
      const release = () => {
        if (button) this.input.setTouchButton(button, false);
        else this.input.setTouchBoost(false);
      };
      el.addEventListener('pointerup', release);
      el.addEventListener('pointercancel', release);
      el.addEventListener('lostpointercapture', release);
    });
    this.coarse.addEventListener('change', this.detect);
    window.addEventListener('resize', this.detect);
    this.detect();
  }

  /** Called every frame while walking, so it only touches the DOM on change. */
  public setContext(mode: GameMode, started: boolean, prompt: InteractablePrompt | null): void {
    this.mode = mode;
    this.started = started;
    this.prompt = prompt;
    this.render();
  }

  public setBoost(ready: boolean, active: boolean, auto: boolean): void {
    this.boost.classList.toggle('ready', ready);
    this.boost.classList.toggle('burning', active);
    this.boost.classList.toggle('auto', auto);
  }

  public setSnowballState(state: 'idle' | 'crafting' | 'holding'): void {
    if (this.snowballState === state) return;
    this.snowballState = state;
    this.render();
  }

  public dispose(): void {
    this.coarse.removeEventListener('change', this.detect);
    window.removeEventListener('resize', this.detect);
    this.input.resetTouch();
    this.rootEl.remove();
  }

  private readonly detect = (): void => {
    this.touch = isTouchDevice();
    document.documentElement.classList.toggle('touch-ui', this.touch);
    document.documentElement.dataset.formFactor = getDeviceFormFactor();
    this.onLayoutChange?.();
    this.render();
  };

  private readonly render = (): void => {
    const walking = this.mode === 'CHALET' || this.mode === 'YARD';
    const riding =
      this.mode === 'COUNTDOWN' ||
      this.mode === 'RIDING' ||
      this.mode === 'WIPEOUT' ||
      this.mode === 'RECOVERY';
    const visible = this.touch && this.started && (walking || riding);
    const shown: TouchButton[] = !visible
      ? []
      : riding
        ? ['jump', 'brake', 'pause', 'recover']
        : [
            ...(this.prompt ? (['interact'] as const) : []),
            ...(this.mode === 'YARD' ? (['jump'] as const) : []),
          ];
    const jumpLabel =
      this.mode === 'YARD'
        ? this.snowballState === 'holding'
          ? 'Бросить!'
          : this.snowballState === 'crafting'
            ? 'Лепит...'
            : 'Взять снежок'
        : BUTTON_LABELS.jump;
    const key = `${visible}|${shown.join()}|${jumpLabel}|${this.snowballState}`;
    if (key === this.lastKey) return;
    this.lastKey = key;

    this.rootEl.classList.toggle('alpine-hidden', !visible);
    this.rootEl.classList.toggle('riding', riding);
    this.boost.classList.toggle('alpine-hidden', !visible || !riding);
    if (!visible || !riding) this.input.setTouchBoost(false);
    for (const [button, el] of this.buttons) {
      const show = shown.includes(button);
      el.classList.toggle('alpine-hidden', !show);
      if (!show) this.input.setTouchButton(button, false);
    }
    const jumpBtn = this.buttons.get('jump')!;
    jumpBtn.textContent = jumpLabel;
    jumpBtn.classList.toggle('snowball-ready', this.mode === 'YARD' && this.snowballState === 'holding');
    if (!visible) {
      this.stickPointer = null;
      this.knobEl.style.transform = '';
      this.input.resetTouch();
    }
  };

  private bindStick(): void {
    const move = (e: PointerEvent) => {
      if (e.pointerId !== this.stickPointer) return;
      const rect = this.stickEl.getBoundingClientRect();
      const radius = rect.width / 2;
      const dx = e.clientX - (rect.left + radius);
      const dy = e.clientY - (rect.top + rect.height / 2);
      const { x, z } = stickToAxes(dx, dy, radius);
      this.input.setTouchAxes(x, z);
      const k = Math.min(1, radius / Math.max(1, Math.hypot(dx, dy)));
      this.knobEl.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
    };
    const release = (e: PointerEvent) => {
      if (e.pointerId !== this.stickPointer) return;
      this.stickPointer = null;
      this.knobEl.style.transform = '';
      this.input.setTouchAxes(0, 0);
    };
    this.stickEl.addEventListener('pointerdown', (e) => {
      if (this.stickPointer !== null) return;
      e.preventDefault();
      this.stickPointer = e.pointerId;
      try {
        this.stickEl.setPointerCapture(e.pointerId);
      } catch {
        // Safe fallback on iOS WebKit multi-touch edge cases
      }
      move(e);
    });
    this.stickEl.addEventListener('pointermove', move);
    this.stickEl.addEventListener('pointerup', release);
    this.stickEl.addEventListener('pointercancel', release);
    this.stickEl.addEventListener('lostpointercapture', release);
  }
}
