import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearSavedSession,
  DEFAULT_SETTINGS,
  loadSettings,
  saveSettings,
  type GameSettings,
} from '../../src/gameplay/GameSave';
import { QUALITY_PROFILES, resolveQuality } from '../../src/render/Quality';

const KEY = 'rudolf_alpine_settings_v1';
const store = new Map<string, string>();

beforeEach(() => {
  store.clear();
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

const custom: GameSettings = {
  quality: 'low',
  musicVolume: 0.25,
  sfxVolume: 0,
  chaletTrack: 'snowfall',
};

describe('game settings', () => {
  it('returns defaults when nothing is stored', () => {
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('round-trips', () => {
    saveSettings(custom);
    expect(loadSettings()).toEqual(custom);
  });

  it('survives corrupt JSON and non-objects', () => {
    for (const raw of ['{oops', 'null', '7']) {
      store.set(KEY, raw);
      expect(loadSettings(), raw).toEqual(DEFAULT_SETTINGS);
    }
  });

  it('validates each field on its own and clamps volumes', () => {
    store.set(
      KEY,
      JSON.stringify({ quality: 'bogus', musicVolume: 4, sfxVolume: 'loud', chaletTrack: 'starlight' }),
    );
    expect(loadSettings()).toEqual({
      quality: 'auto',
      musicVolume: 1,
      sfxVolume: 1,
      chaletTrack: 'starlight',
    });
    store.set(KEY, JSON.stringify({ musicVolume: -1, sfxVolume: null }));
    expect(loadSettings()).toMatchObject({ musicVolume: 0, sfxVolume: 1 });
  });

  it('survives clearSavedSession()', () => {
    saveSettings(custom);
    clearSavedSession();
    expect(loadSettings()).toEqual(custom);
  });

  it('does not throw when storage throws', () => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => {
          throw new Error('blocked');
        },
        setItem: () => {
          throw new Error('blocked');
        },
      },
    });
    expect(() => saveSettings(custom)).not.toThrow();
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });
});

describe('resolveQuality', () => {
  it('keeps an explicit preset on any device', () => {
    for (const preset of ['high', 'medium', 'low'] as const) {
      expect(resolveQuality(preset, { coarsePointer: true, cores: 2, memoryGb: 2 })).toBe(preset);
    }
  });

  it('picks thermal-safe medium or low for auto touch devices', () => {
    expect(resolveQuality('auto', { coarsePointer: true })).toBe('medium');
    expect(resolveQuality('auto', { coarsePointer: true, cores: 8, memoryGb: 8 })).toBe('medium');
    expect(resolveQuality('auto', { coarsePointer: true, cores: 6, memoryGb: 6 })).toBe('medium');
    expect(resolveQuality('auto', { coarsePointer: true, cores: 4 })).toBe('low');
    expect(resolveQuality('auto', { coarsePointer: true, cores: 8, memoryGb: 4 })).toBe('low');
  });

  it('picks high or medium for mouse devices', () => {
    expect(resolveQuality('auto', { coarsePointer: false })).toBe('high');
    expect(resolveQuality('auto', { coarsePointer: false, cores: 8, memoryGb: 2 })).toBe('high');
    expect(resolveQuality('auto', { coarsePointer: false, cores: 4 })).toBe('medium');
  });

  it('keeps high equal to the previous rendering setup', () => {
    expect(QUALITY_PROFILES.high).toEqual({
      gtao: true,
      bloom: true,
      maxPixelRatio: 1.5,
      shadowMapSize: 2048,
    });
  });
});
