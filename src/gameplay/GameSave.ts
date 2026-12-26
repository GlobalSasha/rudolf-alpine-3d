import type { GearType, TrackId, WeatherKind } from '../core/Contracts';
import { TRACKS } from '../data/tracks';

export interface SavedSession {
  location: 'chalet' | 'yard';
  weather: WeatherKind;
  lastTrackId: TrackId;
  lastGear: GearType;
  savedAt: number;
}

const SAVE_KEY = 'rudolf_alpine_save_v1';
const SOUND_KEY = 'rudolf_alpine_sound_v1';
const KIDS_ASSIST_KEY = 'rudolf_alpine_kids_assist_v1';

export function loadSavedSession(): SavedSession | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedSession>;
    if (!parsed || (parsed.location !== 'chalet' && parsed.location !== 'yard')) {
      return null;
    }
    const weather: WeatherKind =
      parsed.weather === 'sun' || parsed.weather === 'snow' || parsed.weather === 'blizzard'
        ? parsed.weather
        : 'snow';
    const lastTrackId: TrackId =
      typeof parsed.lastTrackId === 'string' && parsed.lastTrackId in TRACKS
        ? (parsed.lastTrackId as TrackId)
        : 'sunnegga';
    const lastGear: GearType =
      parsed.lastGear === 'snowboard' || parsed.lastGear === 'sled' || parsed.lastGear === 'saucer'
        ? parsed.lastGear
        : 'ski';
    return {
      location: parsed.location,
      weather,
      lastTrackId,
      lastGear,
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function saveSession(data: SavedSession): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(SAVE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage errors in private browsing mode
  }
}

export function clearSavedSession(): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(SAVE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function loadSoundEnabled(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return true;
    const raw = window.localStorage.getItem(SOUND_KEY);
    if (raw === null) return true;
    return raw !== '0';
  } catch {
    return true;
  }
}

export function saveSoundEnabled(enabled: boolean): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(SOUND_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}

/** «Малыш» mode. Off until switched on, and kept through "Новая игра" like the sound switch. */
export function loadKidsAssist(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return window.localStorage.getItem(KIDS_ASSIST_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveKidsAssist(enabled: boolean): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(KIDS_ASSIST_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}

export type QualityPreset = 'auto' | 'ultra' | 'high' | 'medium' | 'low';
export type ChaletTrackId = 'hearth' | 'snowfall' | 'starlight';

export interface GameSettings {
  quality: QualityPreset;
  musicVolume: number;
  sfxVolume: number;
  chaletTrack: ChaletTrackId;
}

export const DEFAULT_SETTINGS: GameSettings = {
  quality: 'auto',
  musicVolume: 1,
  sfxVolume: 1,
  chaletTrack: 'hearth',
};

// Kept apart from SavedSession: "Новая игра" clears the session but must keep settings.
const SETTINGS_KEY = 'rudolf_alpine_settings_v1';
const QUALITY_PRESETS: readonly QualityPreset[] = ['auto', 'ultra', 'high', 'medium', 'low'];
const CHALET_TRACK_IDS: readonly ChaletTrackId[] = ['hearth', 'snowfall', 'starlight'];

function readVolume(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : fallback;
}

export function loadSettings(): GameSettings {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return { ...DEFAULT_SETTINGS };
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    const p = (raw ? JSON.parse(raw) : null) as Partial<GameSettings> | null;
    if (!p || typeof p !== 'object') return { ...DEFAULT_SETTINGS };
    return {
      quality: QUALITY_PRESETS.includes(p.quality as QualityPreset) ? p.quality! : DEFAULT_SETTINGS.quality,
      musicVolume: readVolume(p.musicVolume, DEFAULT_SETTINGS.musicVolume),
      sfxVolume: readVolume(p.sfxVolume, DEFAULT_SETTINGS.sfxVolume),
      chaletTrack: CHALET_TRACK_IDS.includes(p.chaletTrack as ChaletTrackId)
        ? p.chaletTrack!
        : DEFAULT_SETTINGS.chaletTrack,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: GameSettings): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // Ignore storage errors
  }
}

export type HintContext = 'chalet' | 'yard' | 'riding';

const ONBOARDING_KEY = 'rudolf_alpine_onboarding_v1';
/** Keeps hints dismissed for this page load when storage is unavailable. */
const dismissedInMemory = new Set<HintContext>();

function readDismissedHints(): HintContext[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const parsed = JSON.parse(window.localStorage.getItem(ONBOARDING_KEY) ?? '[]') as unknown;
    return Array.isArray(parsed) ? (parsed as HintContext[]) : [];
  } catch {
    return [];
  }
}

export function isHintDismissed(c: HintContext): boolean {
  return dismissedInMemory.has(c) || readDismissedHints().includes(c);
}

export function dismissHint(c: HintContext): void {
  dismissedInMemory.add(c);
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const all = new Set([...readDismissedHints(), c]);
    window.localStorage.setItem(ONBOARDING_KEY, JSON.stringify([...all]));
  } catch {
    // The in-memory set already covers this session
  }
}
