import { Game } from './core/Game';

const FADE_MS = 280;

const overlay = document.getElementById('loading-overlay');
const uiRoot = document.getElementById('ui-root');

function setProgress(ratio: number): void {
  const percent = Math.round(ratio * 100);
  overlay?.setAttribute('aria-valuenow', String(percent));
  overlay?.style.setProperty('--progress', `${percent}%`);
}

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

async function revealGame(): Promise<void> {
  // Let the first rendered frames reach the screen before uncovering them.
  await nextFrame();
  await nextFrame();
  setProgress(1);
  overlay?.classList.add('loading-done');
  await new Promise((resolve) => window.setTimeout(resolve, FADE_MS));
  overlay?.remove();
  uiRoot?.removeAttribute('inert');
}

function showLoadError(): void {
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
