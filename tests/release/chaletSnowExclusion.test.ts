import { describe, expect, it } from 'vitest';
import { CHALET_SNOW_EXCLUSION, isInsideChaletSnowExclusion } from '../../src/render/WeatherSystem';
import { DEFAULT_CHALET_BOUNDS } from '../../src/player/CameraController';

describe('Chalet snow & blizzard exclusion volume', () => {
  it('excludes the entire 1st floor living room including outer walls, fireplace, tree, and dining area', () => {
    const samples: Array<[number, number, number]> = [
      [0, 1.5, 0],
      [-6.85, 1.2, -5.95],
      [6.85, 1.2, -5.95],
      [-6.85, 1.2, 5.95],
      [6.85, 1.2, 5.95],
      [6.4, 2.8, 0],     // previously leaked snow (> 5.2)
      [-6.4, 2.8, 4.8],  // previously leaked snow (> 4.2)
      [0, 2.0, 5.8],     // near panoramic window inside
      [0, 2.0, -5.8],    // near front door inside
    ];
    for (const [x, y, z] of samples) {
      expect(isInsideChaletSnowExclusion(x, y, z)).toBe(true);
    }
  });

  it('excludes the staircase, 2nd floor loft gallery, chess table, and gable ceiling', () => {
    const samples: Array<[number, number, number]> = [
      [6.1, 2.2, -2.5],  // stairs mid-flight
      [6.1, 4.5, -4.8],  // upper landing
      [-5.5, 4.6, 1.5],  // 2nd floor west wing near chess/reading chair
      [0, 5.8, -4.5],    // 2nd floor rear gallery (previously leaked > 5.5)
      [0, 7.2, 0],       // high under central ridge beam
      [DEFAULT_CHALET_BOUNDS.minX, DEFAULT_CHALET_BOUNDS.minY, DEFAULT_CHALET_BOUNDS.minZ],
      [DEFAULT_CHALET_BOUNDS.maxX, 5.0, DEFAULT_CHALET_BOUNDS.maxZ],
    ];
    for (const [x, y, z] of samples) {
      expect(isInsideChaletSnowExclusion(x, y, z)).toBe(true);
    }
  });

  it('excludes the covered front wooden porch under the canopy', () => {
    expect(isInsideChaletSnowExclusion(0, 1.5, -7.8)).toBe(true);
    expect(isInsideChaletSnowExclusion(2.2, 2.4, -8.5)).toBe(true);
    expect(isInsideChaletSnowExclusion(-2.2, 1.0, -7.2)).toBe(true);
  });

  it('allows snow and blizzard flakes to fall freely outside windows, in the yard, and above the roof', () => {
    const outdoorSamples: Array<[number, number, number]> = [
      [0, 2.0, 8.0],    // outside panoramic window (visible from inside!)
      [0, 2.0, -14.0],  // front courtyard / snowball yard
      [10.5, 2.0, 0],   // east yard
      [-10.5, 2.0, 0],  // west yard
      [0, 9.2, 0],      // above roof ridge
      [6.0, 7.2, 0],    // above sloped east roof eave
      [0, 4.5, -8.0],   // above porch canopy
    ];
    for (const [x, y, z] of outdoorSamples) {
      expect(isInsideChaletSnowExclusion(x, y, z)).toBe(false);
    }
  });

  it('keeps main chalet exclusion wide enough to cover all walkable room bounds', () => {
    expect(CHALET_SNOW_EXCLUSION.halfX).toBeGreaterThan(DEFAULT_CHALET_BOUNDS.maxX);
    expect(CHALET_SNOW_EXCLUSION.maxZ).toBeGreaterThan(DEFAULT_CHALET_BOUNDS.maxZ);
    expect(CHALET_SNOW_EXCLUSION.minZ).toBeLessThan(DEFAULT_CHALET_BOUNDS.minZ);
  });
});

describe('Village roof and doorway snow masks', () => {
  it.each([
    [-14, 0, -30], [-13.8, 1.24, -33.2], [-18.5, 1.5, -30], [-11.12, 1, -26.89], [-14, 5.4, -30],
    [15, 0, -28], [15.2, 1.7, -31], [18.2, 2, -28], [17.12, 1.4, -25.517], [15, 5.1, -28],
    [-19.8, -0.5, -35.3], [-8.2, 5.4, -24.7], [10.2, -0.5, -32.55], [19.8, 5.1, -23.45],
  ])('keeps indoor sample (%s, %s, %s) dry', (x, y, z) => {
    expect(isInsideChaletSnowExclusion(x, y, z)).toBe(true);
  });

  it.each([
    [-8.19, 1.6, -30], [10.19, 1.2, -28], [0, 1.7, -22], [0, 2, -42], [-7.4, 3, -43.9],
    [-14, 5.41, -30], [15, 5.11, -28], [15, 2, -23.44], [-14, 2, -24.69],
  ])('keeps outdoor sample (%s, %s, %s) snowy', (x, y, z) => {
    expect(isInsideChaletSnowExclusion(x, y, z)).toBe(false);
  });
});
