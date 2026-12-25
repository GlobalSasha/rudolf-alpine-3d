import { isTouchDevice } from './core/Device';
import { Game } from './core/Game';

const FADE_MS = 360;
const MIN_SPLASH_MS = 1600;

const LOADING_TIPS = [
  'На зелёной трассе «Звёздный Альпбург» стартуйте с вершины горного замка и спускайтесь по живым зигзагам прямо на Рождественскую площадь.',
  'Нажмите Пробел дважды на трамплине, чтобы крутить сальто назад, а в воздухе используйте A/D для зрелищных 360°.',
  'В уютном шале можно угоститься мандаринкой, выпить горячего какао и сыграть с добрым Груммом в снежки во дворе.',
  'Попробуйте все 4 вида снаряжения: точные лыжи, манёвренный сноуборд, быстрые альпийские санки и задорную ледянку.',
  'У стойки со снаряжением всё управляется с клавиатуры: ←/→ выбирают режим, снаряжение и трассу, а Enter или Пробел ведут к старту.',
];

const LOADING_STAGES: Array<{ until: number; label: string }> = [
  { until: 0.26, label: 'Зажигаем огни альпийского шале…' },
  { until: 0.56, label: 'Прокладываем 16 альпийских трасс…' },
  { until: 0.84, label: 'Готовим снаряжение Рудольфа…' },
  { until: 0.99, label: 'Настраиваем снег, ветер и сияние…' },
  { until: 1.01, label: 'Склон готов!' },
];

const overlay = document.getElementById('loading-overlay');
const uiRoot = document.getElementById('ui-root');
const stageEl = overlay?.querySelector<HTMLElement>('[data-role="loading-stage"]') ?? null;
const percentEl = overlay?.querySelector<HTMLElement>('[data-role="loading-percent"]') ?? null;
const tipEl = overlay?.querySelector<HTMLElement>('[data-role="loading-tip"]') ?? null;

const splashStart = performance.now();
const hasSceneParam = new URLSearchParams(window.location.search).has('scene');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const minSplashDuration = hasSceneParam || reducedMotion ? 0 : MIN_SPLASH_MS;

let targetProgress = 0.04;
let displayedProgress = 0.02;
let splashClosed = false;

// Pick a fresh gameplay pro-tip on every launch
if (tipEl) {
  const tips = isTouchDevice() ? LOADING_TIPS.filter((tip) => !/Пробел/.test(tip)) : LOADING_TIPS;
  tipEl.textContent = tips[Math.floor(Math.random() * tips.length)]!;
}

function renderProgress(ratio: number): void {
  const clamped = Math.max(0, Math.min(1, ratio));
  const percent = Math.round(clamped * 100);
  overlay?.setAttribute('aria-valuenow', String(percent));
  overlay?.style.setProperty('--progress-scale', Math.max(0.02, clamped).toFixed(4));
  if (percentEl) percentEl.textContent = `${percent}%`;
  if (stageEl) {
    const stage = LOADING_STAGES.find((s) => clamped < s.until) ?? LOADING_STAGES[LOADING_STAGES.length - 1]!;
    if (stageEl.textContent !== stage.label) stageEl.textContent = stage.label;
  }
}

function tickSplashProgress(): void {
  if (splashClosed || !overlay) return;
  // Smooth visual sweep across the minimum AAA splash window so fast loads feel intentional, never jumpy
  const timeCap = minSplashDuration > 0
    ? Math.min(1, (performance.now() - splashStart) / minSplashDuration)
    : 1;
  const effectiveTarget = targetProgress >= 1 ? timeCap : Math.min(targetProgress, Math.max(0.12, timeCap * 0.96));
  displayedProgress += (effectiveTarget - displayedProgress) * 0.22;
  if (Math.abs(effectiveTarget - displayedProgress) < 0.004) {
    displayedProgress = effectiveTarget;
  }
  renderProgress(displayedProgress);
  if (!splashClosed) {
    requestAnimationFrame(tickSplashProgress);
  }
}

renderProgress(displayedProgress);
requestAnimationFrame(tickSplashProgress);

function setProgress(ratio: number): void {
  targetProgress = Math.max(targetProgress, Math.min(1, ratio));
}

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

async function revealGame(): Promise<void> {
  targetProgress = 1;
  // Hold briefly so the player can take in the AAA key-art & tip even on instant local cache
  const remaining = minSplashDuration - (performance.now() - splashStart);
  if (remaining > 0) {
    await new Promise((resolve) => window.setTimeout(resolve, remaining));
  }
  // Let the first rendered frames reach the screen before uncovering them.
  await nextFrame();
  await nextFrame();
  splashClosed = true;
  renderProgress(1);
  if (!reducedMotion) {
    overlay?.classList.add('loading-exit-ui');
    await new Promise((resolve) => window.setTimeout(resolve, 150));
  }
  overlay?.classList.add('loading-done');
  await new Promise((resolve) => window.setTimeout(resolve, reducedMotion ? 0 : FADE_MS));
  overlay?.remove();
  uiRoot?.removeAttribute('inert');
}

function showLoadError(): void {
  splashClosed = true;
  if (!overlay) return;
  overlay.setAttribute('role', 'alert');
  overlay.classList.add('loading-failed');
  overlay.querySelector('button')?.addEventListener('click', () => window.location.reload());
}

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;

  if (!canvas || !uiRoot) {
    throw new Error('Missing #game-canvas or #ui-root in index.html');
  }

  const game = new Game(canvas, uiRoot);
  // The last 5% is scene building, which reports no progress of its own.
  await game.init((ratio) => setProgress(Math.min(0.95, ratio)));
  await revealGame();

  // Expose handle for debugging / QA inspection
  (window as unknown as { __RUDOLF_GAME__?: Game }).__RUDOLF_GAME__ = game;
}

bootstrap().catch((err) => {
  console.error('Failed to bootstrap Rudolf Alpine 3D:', err);
  showLoadError();
});
