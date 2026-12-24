/** Phones and foldables. A touch laptop's window is practically never this small on its short side. */
const MOBILE_SHORT_SIDE = 560;

/**
 * The one answer to "does this player steer by touch?". Phones report a coarse pointer. A hybrid with a mouse
 * attached may not, so a touchscreen on a phone-sized viewport counts too. Desktop mouse users never match.
 */
export function isTouchDevice(win: Window = window): boolean {
  if (win.matchMedia('(pointer: coarse)').matches) return true;
  return 'ontouchstart' in win && win.navigator.maxTouchPoints > 0
    && Math.min(win.innerWidth, win.innerHeight) <= MOBILE_SHORT_SIDE;
}

/**
 * iPhone Safari has fullscreen for video only, and an installed app already runs without browser chrome.
 * Ask once at startup: `display-mode: fullscreen` also matches while the page itself is fullscreen.
 */
export function canGoFullscreen(win: Window = window): boolean {
  const native = (win as Window & { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return typeof win.document.documentElement.requestFullscreen === 'function'
    && !native?.isNativePlatform?.()
    && !win.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
}

export function toggleFullscreen(doc: Document = document): void {
  const tauri = (typeof window !== 'undefined'
    ? (window as Window & { __TAURI_INTERNALS__?: { invoke?: (cmd: string) => Promise<unknown> } }).__TAURI_INTERNALS__
    : undefined);
  if (tauri?.invoke) {
    void tauri.invoke('toggle_fullscreen').catch(() => {});
    return;
  }
  const request = doc.fullscreenElement ? doc.exitFullscreen?.() : doc.documentElement.requestFullscreen?.();
  // The browser may refuse, for example inside an iframe. The game simply stays windowed.
  void request?.catch(() => {});
}
