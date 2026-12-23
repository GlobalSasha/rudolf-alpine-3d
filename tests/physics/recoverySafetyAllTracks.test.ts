import { describe, expect, it } from 'vitest';
import type { GearType, RiderInput, RiderState, SurfaceSampler, WeatherState } from '../../src/core/Contracts';
import { TRACK_LIST } from '../../src/data/tracks';
import { createInitialRiderState, stepRiderPhysics } from '../../src/physics/RiderPhysics';
import { planMegaJumps, planTrackFeatures } from '../../src/world/SlopeWorld';
import { TrackSurface } from '../../src/world/Surface';

const DT = 1 / 120;
const NEUTRAL: RiderInput = {
  steer: 0, tuck: 0, brake: 0, jumpPressed: false, recoverPressed: false,
};
const WEATHER: WeatherState = {
  kind: 'sun', sunIntensity: 1, snowfall: 0, fogDensity: 0.0005, wind: { x: 0, y: 0, z: 0 },
  sparkleStrength: 1, skyTopHex: 0, skyHorizonHex: 0, sunColorHex: 0, ambientColorHex: 0,
};

function buildFullPhysicsSurface(track: (typeof TRACK_LIST)[number]): {
  base: TrackSurface;
  sampler: SurfaceSampler;
} {
  const base = new TrackSurface(track);
  const features = planTrackFeatures(base, track, base.getGifts());
  const megaJumps = planMegaJumps(track);
  const sampler: SurfaceSampler = {
    sampleSurface: (x, z) => base.sampleSurface(x, z),
    getTrackLength: () => base.getTrackLength(),
    getObstaclesNear: (z, r) => base.getObstaclesNear(z, r),
    getFenceSegments: () => base.getFenceSegments(),
    getTunnels: () => base.getTunnels(),
    getLoops: () => base.getLoops(),
    getClockTowers: () => base.getClockTowers(),
    getMegaJumps: () => megaJumps,
    getFeatures: () => features,
  };
  return { base, sampler };
}

describe('Post-wipeout center-of-track recovery safety across all 14 tracks', () => {
  for (const track of TRACK_LIST) {
    it(`${track.id} (${track.name}): recovers near center with clean runway after crashing beside obstacles`, () => {
      const { base, sampler } = buildFullPhysicsSurface(track);
      const obstacles = base.getAllObstacles();
      const features = sampler.getFeatures?.() ?? [];

      // Collect representative crash spots right next to real trees/rocks/fences/ice blocks
      // plus evenly spaced spots along the entire track (including sharp bends & Starspire plaza tree)
      const crashSpots: Array<{ x: number; z: number; label: string }> = [];

      // Sample up to 10 actual obstacle locations spread across the track
      if (obstacles.length > 0) {
        const stride = Math.max(1, Math.floor(obstacles.length / 10));
        for (let i = 0; i < obstacles.length && crashSpots.length < 10; i += stride) {
          const o = obstacles[i];
          if (o.z < 30 || o.z > track.length - 45) continue;
          const s = base.sampleSurface(o.x, o.z);
          const inward = Math.sign(s.centerX - o.x) || 1;
          crashSpots.push({ x: o.x + inward * (o.radius + 0.5), z: o.z - 0.5, label: `${o.kind}@z=${Math.round(o.z)}` });
        }
      }

      // Add ice_block features if present
      for (const f of features) {
        if (f.kind === 'ice_block' && f.z > 30 && f.z < track.length - 45) {
          crashSpots.push({ x: f.x, z: f.z - 1, label: `ice_block@z=${Math.round(f.z)}` });
        }
      }

      // Add evenly spaced spots (including track edges & starspire plaza tree z=520)
      for (const frac of [0.15, 0.35, 0.55, 0.75, 0.88]) {
        const z = Math.round(track.length * frac);
        const mid = base.sampleSurface(0, z);
        crashSpots.push({
          x: mid.centerX + mid.trackHalfWidth * 0.92,
          z,
          label: `edge@z=${z}`,
        });
      }
      if (track.id === 'starspire') {
        crashSpots.push({ x: 0, z: 518, label: 'plaza_tree@z=518' });
      }

      for (const spot of crashSpots) {
        for (const quickUp of [false, true]) {
          const gear: GearType = quickUp ? 'snowboard' : 'ski';
          const rider: RiderState = createInitialRiderState(gear, sampler);
          const s0 = base.sampleSurface(spot.x, spot.z);
          rider.position = { x: spot.x, y: s0.height, z: spot.z };
          // Simulate a worst-case stale lastSafePos sitting right near the edge/obstacle!
          const staleZ = Math.max(0, spot.z - 4);
          const sStale = base.sampleSurface(spot.x, staleZ);
          rider.lastSafePos = { x: spot.x, y: sStale.height, z: staleZ };
          rider.mode = 'wipeout';
          rider.modeTimer = 0;
          rider.wipeoutCount = 1;
          rider.velocity = { x: 0, y: 0, z: 0 };

          // Complete recovery (either auto-recover or quick-up with Space)
          let recovered = false;
          for (let i = 0; i < 360; i++) {
            const input = quickUp && rider.mode === 'wipeout' && rider.modeTimer >= 0.31
              ? { ...NEUTRAL, jumpPressed: true }
              : NEUTRAL;
            const stepped = stepRiderPhysics(rider, input, sampler, WEATHER, DT);
            if (stepped.mode === 'ground') {
              recovered = true;
              break;
            }
          }
          expect(recovered, `${track.id} ${spot.label} quick=${quickUp} failed to recover`).toBe(true);

          // Must stand up safely inside the central corridor (not hugging trees/rocks on the edge)
          const recSample = base.sampleSurface(rider.position.x, rider.position.z);
          const maxAllowedDist = track.id === 'starspire' && Math.abs(rider.position.z - 530) < 35
            ? recSample.trackHalfWidth * 0.6
            : recSample.trackHalfWidth * 0.56;
          expect(
            recSample.distanceToCenter,
            `${track.id} ${spot.label} quick=${quickUp} recovered too far off center`,
          ).toBeLessThanOrEqual(maxAllowedDist);

          // Must be able to ride straight off for 1.5s with ZERO steering without crashing again!
          const wipeoutsAfterRecover = rider.wipeoutCount;
          const startZ = rider.position.z;
          for (let i = 0; i < 180 && !rider.finished; i++) {
            stepRiderPhysics(rider, NEUTRAL, sampler, WEATHER, DT);
          }
          expect(
            rider.wipeoutCount,
            `${track.id} ${spot.label} quick=${quickUp} crashed immediately after standing up at z=${rider.position.z.toFixed(1)}`,
          ).toBe(wipeoutsAfterRecover);
          expect(
            rider.position.z,
            `${track.id} ${spot.label} quick=${quickUp} got stuck after standing up`,
          ).toBeGreaterThan(startZ + 6);
        }
      }
    });
  }
});
