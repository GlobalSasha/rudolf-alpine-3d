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
  it('places all gifts cleanly above the winding snow surface and equips structures with solid non-blocking colliders', () => {
    const gifts = surface.getGifts();
    expect(gifts.length).toBeGreaterThanOrEqual(60);
    for (const g of gifts) {
      expect(g.y - snow(g.x, g.z)).toBeGreaterThanOrEqual(0.84);
      const s = surface.sampleSurface(g.x, g.z);
      expect(s.distanceToCenter).toBeLessThan(s.trackHalfWidth);
    }

    const obstacles = surface.getAllObstacles();
    expect(obstacles.length).toBeGreaterThan(50);
    expect(obstacles.some(o => o.id.includes('ferris-support'))).toBe(true);
    expect(obstacles.some(o => o.id.includes('carousel'))).toBe(true);
    expect(obstacles.some(o => o.id.includes('loop-support'))).toBe(true);
    expect(obstacles.some(o => o.id.includes('loop-gate-pillar'))).toBe(true);
    expect(obstacles.some(o => o.id.includes('market-stall'))).toBe(true);

    // Zero colliders may block the loop entry or exit lanes!
    const loop = TRACKS.starspire.loops![0]!;
    const cx = surface.sampleSurface(0, loop.zEntry).centerX;
    for (const o of obstacles) {
      if (o.z >= loop.zEntry - 36 && o.z <= loop.zEntry + 24) {
        const entryLaneDist = Math.abs(o.x - (cx - loop.shift * 0.5)) - o.radius;
        const exitLaneDist = Math.abs(o.x - (cx + loop.shift * 0.5)) - o.radius;
        expect(entryLaneDist).toBeGreaterThan(3.5);
        expect(exitLaneDist).toBeGreaterThan(3.5);
      }
    }
  });

  it('collides solidly with Ferris wheel supports, carousel, and loop flank piers instead of passing through', () => {
    for (const tag of ['ferris-support', 'carousel', 'loop-support'] as const) {
      // Pick the track-facing support (closest to piste centerline, inside playable bounds)
      const matches = surface.getAllObstacles().filter(o => o.id.includes(tag));
      expect(matches.length).toBeGreaterThan(0);
      const target = matches.sort(
        (a, b) => surface.sampleSurface(a.x, a.z).distanceToCenter - surface.sampleSurface(b.x, b.z).distanceToCenter,
      )[0]!;
      const r = createInitialRiderState('ski', surface);
      const startZ = target.z - target.radius - 2.2;
      // Approach from the track-facing side of the cylinder so wide terraces stay inside playable bounds
      const roadX = surface.sampleSurface(0, startZ).centerX;
      const startX = tag === 'carousel' ? target.x - Math.sign(target.x - roadX) * 4.5 : target.x;
      r.position = { x: startX, y: snow(startX, startZ), z: startZ };
      const dx = target.x - startX;
      const dz = target.z - startZ;
      const d = Math.hypot(dx, dz);
      r.heading = { x: dx / d, y: 0, z: dz / d };
      r.velocity = { x: (dx / d) * 18, y: 0, z: (dz / d) * 18 };
      r.speed = 18;
      for (let i = 0; i < 60 && r.mode !== 'wipeout'; i++) {
        stepRiderPhysics(r, neutral, surface, weather, 1 / 60);
      }
      expect(r.mode, tag).toBe('wipeout');
      expect(r.wipeoutCount, tag).toBe(1);
      expect(r.position.z, tag).toBeLessThan(target.z);
    }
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
