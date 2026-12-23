import { describe, expect, it } from 'vitest';
import { AudioEngine, CHALET_TRACKS } from '../../src/audio/AudioEngine';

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
});
