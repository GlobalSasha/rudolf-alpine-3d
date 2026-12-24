import { describe, expect, it } from 'vitest';
import type { GearType, RiderInput, WeatherState } from '../../src/core/Contracts';
import { TRACKS } from '../../src/data/tracks';
import { bounceSkater, createInitialRiderState, stepRiderPhysics } from '../../src/physics/RiderPhysics';
import { TrackSurface } from '../../src/world/Surface';

const surface = new TrackSurface(TRACKS.starspire);
const snow = (x: number, z: number) => surface.sampleSurface(x, z).height;
const neutral: RiderInput = { steer: 0, tuck: 0, brake: 0, jumpPressed: false, recoverPressed: false };
const weather: WeatherState = {
  kind: 'snow', sunIntensity: 1, snowfall: 1, fogDensity: 0.002, wind: { x: 0, y: 0, z: 0 },
  sparkleStrength: 1, skyTopHex: 0, skyHorizonHex: 0, sunColorHex: 0, ambientColorHex: 0,
};

describe('Starspire (Green Castle-to-Christmas-Square Zigzag)', () => {
  it('places all gifts cleanly above the zigzagging snow surface with zero blocking street obstacles', () => {
    const gifts = surface.getGifts();
    expect(gifts.length).toBeGreaterThanOrEqual(60);
    for (const g of gifts) {
      expect(g.y - snow(g.x, g.z)).toBeCloseTo(0.85);
      const s = surface.sampleSurface(g.x, g.z);
      expect(s.distanceToCenter).toBeLessThan(s.trackHalfWidth);
    }
    expect(surface.getAllObstacles()).toEqual([]);
  });

  for (const gear of ['ski', 'snowboard', 'sled', 'saucer'] as const) {
    it(`${gear}: carves smoothly from the summit castle through all zigzags to the Christmas Square`, () => {
      const rider = createInitialRiderState(gear, surface);
      for (let frame = 0; frame < 4200 && !rider.finished; frame++) {
        // Gentle green-track steering following the zigzagging centerline
        const lookZ = Math.min(TRACKS.starspire.length, rider.position.z + 18);
        const targetX = surface.sampleSurface(0, lookZ).centerX;
        const dx = targetX - rider.position.x;
        const steer = rider.mode === 'air' ? 0 : Math.max(-0.85, Math.min(0.85, dx * 0.09));
        stepRiderPhysics(rider, { ...neutral, steer, tuck: 0.6 }, surface, weather, 1 / 30);
      }
      expect(rider.finished).toBe(true);
      expect(rider.wipeoutCount).toBe(0);
    });
  }

  it('turns a skater encounter on the ice piazza into a safe hop', () => {
    const iz = TRACKS.starspire.iceZones[0]!;
    const zMid = (iz.zStart + iz.zEnd) * 0.5;
    const cx = surface.sampleSurface(0, zMid).centerX;
    const rider = createInitialRiderState('ski', surface);
    rider.position = { x: cx, y: snow(cx, zMid), z: zMid };
    rider.speed = 20;
    rider.velocity = { x: 0, y: 0, z: 20 };

    bounceSkater(rider);
    expect(rider.mode).toBe('air');
    for (let i = 0; i < 180; i++) {
      stepRiderPhysics(rider, neutral, surface, weather, 1 / 60);
    }
    expect(rider.wipeoutCount).toBe(0);
  });
});
