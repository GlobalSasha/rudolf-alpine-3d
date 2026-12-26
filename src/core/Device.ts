/** Phones and foldables. A touch laptop's window is practically never this small on its short side. */
const MOBILE_SHORT_SIDE = 560;

/**
 * Detect iPhone, iPod, and iPadOS Safari/WebKit cleanly (including iPadOS reporting "Macintosh"
 * with multi-touch support, while never matching desktop macOS).
 */
export function isIOSDevice(win: Window = window): boolean {
  const nav = win.navigator;
  if (!nav) return false;
  const ua = nav.userAgent || '';
  const platform = nav.platform || '';
  if (/iPad|iPhone|iPod/i.test(ua) || /iPad|iPhone|iPod/i.test(platform)) return true;
  // iPadOS 13+ desktop-class Safari reports MacIntel with touch points > 1
  if (/Mac/i.test(platform) && (nav.maxTouchPoints ?? 0) > 1) return true;
  return false;
}

/**
 * Reliable viewport dimensions on iOS Safari where the dynamic address bar & orientation
 * transitions update `visualViewport` ahead of `window.innerHeight`.
 */
export function getViewportSize(win: Window = window): { width: number; height: number } {
  const vv = win.visualViewport;
  const width = Math.max(1, Math.round(vv?.width || win.innerWidth || 1));
  const height = Math.max(1, Math.round(vv?.height || win.innerHeight || 1));
  return { width, height };
}

export type FormFactor = 'compact_phone' | 'phone' | 'tablet' | 'desktop';

/**
 * The one answer to "does this player steer by touch?". Phones report a coarse pointer. A hybrid with a mouse
 * attached may not, so a touchscreen on a phone-sized viewport counts too. Desktop mouse users never match.
 */
export function isTouchDevice(win: Window = window): boolean {
  if (win.matchMedia('(pointer: coarse)').matches) return true;
  if (isIOSDevice(win)) return true;
  if (
    win.matchMedia('(any-pointer: coarse)').matches &&
    !win.matchMedia('(pointer: fine)').matches &&
    (win.navigator.maxTouchPoints ?? 0) > 0
  ) {
    return true;
  }
  return 'ontouchstart' in win && win.navigator.maxTouchPoints > 0
    && Math.min(win.innerWidth, win.innerHeight) <= MOBILE_SHORT_SIDE;
}

/**
 * Classify device form factor across 5"–5.5" compact phones, 5.6"–7" phones,
 * unfolded 7.8"–8" foldables & 8"–13" tablets, and desktop browsers.
 */
export function getDeviceFormFactor(win: Window = window): FormFactor {
  if (!isTouchDevice(win)) return 'desktop';
  const { width, height } = getViewportSize(win);
  const shortSide = Math.min(width, height);
  if (shortSide >= 600) return 'tablet';
  if (shortSide <= 375) return 'compact_phone';
  return 'phone';
}

/**
 * iPhone/iPad Safari lacks the standard Fullscreen API (`requestFullscreen`) on canvas/root,
 * so when running in browser mode (not installed via «На экран „Домой“»), we offer a fullscreen
 * button that opens a concise 3-step guide modal to launch edge-to-edge standalone mode.
 */
export function isIOSBrowserNotStandalone(win: Window = window): boolean {
  const native = (win as Window & { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  if (!isIOSDevice(win) || native?.isNativePlatform?.()) return false;
  const navStandalone = Boolean((win.navigator as Navigator & { standalone?: boolean }).standalone);
  const displayStandalone = Boolean(win.matchMedia?.('(display-mode: standalone), (display-mode: fullscreen)').matches);
  return !navStandalone && !displayStandalone;
}

/**
 * iPhone Safari has fullscreen for video only, and an installed app already runs without browser chrome.
 * Ask once at startup: `display-mode: fullscreen` also matches while the page itself is fullscreen.
 */
export function canGoFullscreen(win: Window = window): boolean {
  const native = (win as Window & { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  const ua = win.navigator?.userAgent || '';
  if (/iPhone|iPod/i.test(ua)) return false;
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
