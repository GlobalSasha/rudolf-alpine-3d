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

describe('Starspire (Twisty Alpine Castle Town + Cliff Overlooks + Broken Bridge + Loop-the-Loop)', () => {
  it('places all gifts cleanly above the winding snow surface with zero blocking street obstacles', () => {
    const gifts = surface.getGifts();
    expect(gifts.length).toBeGreaterThanOrEqual(60);
    for (const g of gifts) {
      expect(g.y - snow(g.x, g.z)).toBeGreaterThanOrEqual(0.84);
      const s = surface.sampleSurface(g.x, g.z);
      expect(s.distanceToCenter).toBeLessThan(s.trackHalfWidth);
    }
    expect(surface.getAllObstacles()).toEqual([]);
  });

  it('drops terrain dramatically on cliff overlooks while keeping the street surface smooth', () => {
    for (const c of TRACKS.starspire.cliffOverlooks ?? []) {
      const zMid = (c.zStart + c.zEnd) * 0.5;
      const road = surface.sampleSurface(0, zMid);
      const roadH = snow(road.centerX, zMid);
      const abyssH = snow(road.centerX + c.side * (road.trackHalfWidth + 24), zMid);
      expect(roadH - abyssH).toBeGreaterThan(22);
    }
  });

  for (const gear of ['ski', 'snowboard', 'sled', 'saucer'] as const) {
    it(`${gear}: carves smoothly through all twisty streets, broken bridge jump, loop-the-loop, and clockwork arch to finish`, () => {
      const rider = createInitialRiderState(gear, surface);
      let sawLoop = false;
      let sawBridgeAir = false;
      for (let frame = 0; frame < 4800 && !rider.finished; frame++) {
        if (rider.inLoop) sawLoop = true;
        if (rider.mode === 'air' && rider.position.z > 510 && rider.position.z < 560) sawBridgeAir = true;
        const lookZ = Math.min(TRACKS.starspire.length, rider.position.z + 18);
        const targetX = surface.sampleSurface(0, lookZ).centerX;
        const predictedX = rider.position.x + rider.velocity.x * (gear === 'saucer' ? 0.55 : 0.25);
        const dx = targetX - predictedX;
        const steer = rider.mode === 'air' ? 0 : Math.max(-0.95, Math.min(0.95, dx * 0.12));
        stepRiderPhysics(rider, { ...neutral, steer, tuck: 0.6 }, surface, weather, 1 / 30);
      }
      expect(sawBridgeAir).toBe(true);
      expect(sawLoop).toBe(true);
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
