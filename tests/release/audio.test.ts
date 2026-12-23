import { describe, expect, it } from 'vitest';
import { statSync } from 'node:fs';
import { resolve } from 'node:path';
import { AudioEngine, CHALET_TRACKS } from '../../src/audio/AudioEngine';
import type { WeatherState } from '../../src/core/Contracts';

const ROOT = resolve(__dirname, '../..');
const SUN_WEATHER: WeatherState = {
  kind: 'sun',
  sunIntensity: 1,
  snowfall: 0,
  fogDensity: 0.0005,
  wind: { x: 0, y: 0, z: 0 },
  sparkleStrength: 0.8,
  skyTopHex: 0x1a5db5,
  skyHorizonHex: 0xaad5f7,
  sunColorHex: 0xfff4dd,
  ambientColorHex: 0xc2d8ee,
};

describe('audio settings', () => {
  it('starts at full volume on the hearth track, before unlock()', () => {
    const audio = new AudioEngine();
    expect(audio.isUnlocked()).toBe(false);
    expect(audio.getMusicVolume()).toBe(1);
    expect(audio.getSfxVolume()).toBe(1);
    expect(audio.getChaletTrack()).toBe('hearth');
  });

  it('clamps volumes to 0..1 and ignores NaN', () => {
    const audio = new AudioEngine();
    audio.setMusicVolume(1.7);
    audio.setSfxVolume(-3);
    expect(audio.getMusicVolume()).toBe(1);
    expect(audio.getSfxVolume()).toBe(0);
    audio.setMusicVolume(0.4);
    audio.setMusicVolume(Number.NaN);
    expect(audio.getMusicVolume()).toBe(0.4);
  });

  it('stores a track choice before unlock()', () => {
    const audio = new AudioEngine();
    audio.setChaletTrack('starlight');
    expect(audio.getChaletTrack()).toBe('starlight');
  });

  it('has 3 tracks of 4 chords with at least 3 notes and a low bass root', () => {
    expect(Object.keys(CHALET_TRACKS)).toEqual(['hearth', 'snowfall', 'starlight']);
    for (const track of Object.values(CHALET_TRACKS)) {
      expect(track.chords).toHaveLength(4);
      for (const chord of track.chords) {
        expect(chord.notesHz.length).toBeGreaterThanOrEqual(3);
        expect(chord.rootHz).toBeGreaterThanOrEqual(65);
        expect(chord.rootHz).toBeLessThanOrEqual(117);
      }
    }
  });

  it('ships all 6 seamless studio BGM MP3 tracks and routes them by scene & slope difficulty', () => {
    const files = [
      'bgm-menu.mp3',
      'bgm-hearth.mp3',
      'bgm-snowfall.mp3',
      'bgm-starlight.mp3',
      'bgm-slope-sunny.mp3',
      'bgm-slope-extreme.mp3',
    ];
    for (const file of files) {
      const size = statSync(resolve(ROOT, 'public/assets/audio', file)).size;
      expect(size).toBeGreaterThan(100_000);
    }

    const audio = new AudioEngine();
    const resolveTrack = (audio as unknown as {
      resolveDesiredBgm: (ctx: Parameters<AudioEngine['update']>[1]) => string;
    }).resolveDesiredBgm.bind(audio);

    expect(resolveTrack({ mode: 'CHALET', inMainMenu: true, isInsideChalet: true, weather: SUN_WEATHER })).toBe('menu');
    expect(resolveTrack({ mode: 'FINISH', isInsideChalet: false, weather: SUN_WEATHER })).toBe('menu');
    expect(resolveTrack({ mode: 'CHALET', isInsideChalet: true, weather: SUN_WEATHER })).toBe('hearth');
    audio.setChaletTrack('snowfall');
    expect(resolveTrack({ mode: 'YARD', isInsideChalet: false, weather: SUN_WEATHER })).toBe('snowfall');
    expect(resolveTrack({ mode: 'RIDING', isInsideChalet: false, trackDifficulty: 'Blue', weather: SUN_WEATHER })).toBe('slope_sunny');
    expect(resolveTrack({ mode: 'RIDING', isInsideChalet: false, trackDifficulty: 'Black', weather: SUN_WEATHER })).toBe('slope_extreme');
    audio.dispose();
  });
});
