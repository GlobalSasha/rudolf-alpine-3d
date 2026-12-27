export type HapticPattern =
  | 'tap' | 'jump' | 'land' | 'gift' | 'boost' | 'snowballThrow' | 'snowballHit' | 'impact' | 'door' | 'victory';

export const HAPTIC_STORAGE_KEY = 'rudolf_haptics_enabled';

/** Milliseconds, in the `navigator.vibrate` format: pulse, pause, pulse… */
export const HAPTIC_PATTERNS: Record<HapticPattern, number | number[]> = {
  tap: 10,
  jump: 14,
  land: 22,
  gift: [10, 22, 16],
  boost: [16, 20, 28],
  snowballThrow: 12,
  snowballHit: 24,
  impact: [28, 20, 18],
  door: 16,
  victory: [18, 30, 18, 30, 42],
};

const ENERGY_SCALED: ReadonlySet<HapticPattern> = new Set<HapticPattern>(['land', 'impact', 'gift']);
const MIN_ENERGY = 0.35;
const MAX_ENERGY = 1.35;
const MIN_GAP_MS = 35;

interface HapticsPlugin {
  vibrate?: (options: { duration: number }) => Promise<void> | void;
}

let enabledCache: boolean | null = null;
/** Per pattern, so a menu tap never swallows the jump or gift that follows it. */
const lastDispatch = new Map<HapticPattern, number>();

/** Missing in Node, and the getter itself throws where the browser blocks site data. */
function storage(): Storage | null {
  try {
    return (typeof window === 'undefined' ? globalThis : window).localStorage ?? null;
  } catch {
    return null;
  }
}

function prefersReducedMotion(): boolean {
  const host = typeof window === 'undefined' ? globalThis : window;
  return typeof host.matchMedia === 'function' && host.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function isHapticsEnabled(): boolean {
  if (enabledCache === null) {
    try {
      enabledCache = storage()?.getItem(HAPTIC_STORAGE_KEY) !== 'false';
    } catch {
      enabledCache = true;
    }
  }
  return enabledCache;
}

export function setHapticsEnabled(enabled: boolean): void {
  enabledCache = enabled;
  try {
    storage()?.setItem(HAPTIC_STORAGE_KEY, String(enabled));
  } catch {
    // Private mode or a full quota: the choice still holds until the page closes.
  }
}

/** Only the pulses grow with energy. The pauses stay put, so the rhythm is still recognisable. */
function scaledPattern(pattern: HapticPattern, energy: number): number | number[] {
  const base = HAPTIC_PATTERNS[pattern];
  if (!ENERGY_SCALED.has(pattern)) return base;
  const scale = Number.isFinite(energy) ? Math.max(MIN_ENERGY, Math.min(MAX_ENERGY, energy)) : 1;
  return typeof base === 'number'
    ? Math.round(base * scale)
    : base.map((ms, i) => (i % 2 === 0 ? Math.round(ms * scale) : ms));
}

/** The native plugin takes one duration per call, so a pattern becomes a few timed pulses. */
function playNative(plugin: HapticsPlugin, pattern: number | number[]): void {
  const pulse = (duration: number) => {
    try {
      void Promise.resolve(plugin.vibrate?.({ duration })).catch(() => {});
    } catch {
      // A missing motor must never reach the game loop.
    }
  };
  if (typeof pattern === 'number') {
    pulse(pattern);
    return;
  }
  let at = 0;
  pattern.forEach((ms, i) => {
    if (i === 0) pulse(ms);
    else if (i % 2 === 0) setTimeout(() => pulse(ms), at);
    at += ms;
  });
}

/** `energy` scales `land`, `impact` and `gift`. Returns true only if the device accepted the pattern. */
export function triggerHaptic(pattern: HapticPattern, energy = 1): boolean {
  if (!isHapticsEnabled() || prefersReducedMotion()) return false;
  const now = performance.now();
  if (now - (lastDispatch.get(pattern) ?? -Infinity) < MIN_GAP_MS) return false;

  const pulses = scaledPattern(pattern, energy);
  const plugin = (globalThis as any).Capacitor?.Plugins?.Haptics as HapticsPlugin | undefined;
  if (typeof plugin?.vibrate === 'function') {
    playNative(plugin, pulses);
  } else {
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return false;
    try {
      if (!navigator.vibrate(pulses)) return false;
    } catch {
      return false;
    }
  }
  lastDispatch.set(pattern, now);
  return true;
}

export function resetHapticsCacheForTests(): void {
  enabledCache = null;
  lastDispatch.clear();
}
