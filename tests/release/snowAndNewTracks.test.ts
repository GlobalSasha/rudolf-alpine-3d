import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TRACK_LIST, TRACKS } from '../../src/data/tracks';
import { TrackSurface } from '../../src/world/Surface';

describe('Astra 6.3 velvety snow overhaul & new panoramic tracks', () => {
  it('replaces harsh striped corduroy with subtle local velvety snow in SnowMaterial.ts', () => {
    const src = readFileSync(resolve(__dirname, '../../src/render/SnowMaterial.ts'), 'utf8');
    // P0: fine 10cm ribs, gentle normal tilt 0.055, subtle 0.12 color weight, near-field 5..18m fade, matte 0.76 roughness
    expect(src).toContain('6.2831853 / 0.10');
    expect(src).toContain('cordNormalTilt * 0.055');
    expect(src).toContain('smoothstep(5.0, 18.0, viewDist)');
    expect(src).toContain('mix(0.89, 0.76, packedMask)');
    expect(src).not.toContain('passLaneTint');
    expect(src).not.toContain('crossNormalTilt');
    // P1: local groomer mask read from precomputed vSnowUv.y
    expect(src).toContain('clamp(vSnowUv.y, 0.0, 1.0)');
  });

  it('registers Golden Valley (Blue golden-hour village) and Taiga Glade (Red forest corridor)', () => {
    expect(TRACK_LIST).toHaveLength(16);

    const gv = TRACKS.golden_valley;
    expect(gv.name).toBe('Золотая долина');
    expect(gv.difficulty).toBe('Blue');
    expect(gv.theme).toBe('golden_valley');
    expect(gv.goldenHour).toBe(true);
    expect(gv.jumps.length).toBeGreaterThanOrEqual(4);

    const tg = TRACKS.taiga_glade;
    expect(tg.name).toBe('Таёжная просека');
    expect(tg.difficulty).toBe('Red');
    expect(tg.theme).toBe('taiga_glade');
    expect(tg.baseHalfWidth).toBeLessThan(18);

    for (const track of [gv, tg]) {
      const surface = new TrackSurface(track);
      expect(surface.getGifts().length).toBeGreaterThan(20);
      const mid = surface.sampleSurface(0, track.length * 0.5);
      expect(Number.isFinite(mid.height)).toBe(true);
      expect(Number.isFinite(mid.normal.y)).toBe(true);
    }
  });
});
