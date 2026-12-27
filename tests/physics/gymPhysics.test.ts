import { describe, expect, it } from 'vitest';
import type {
  FenceSegment,
  GearType,
  ObstacleCollider,
  RiderInput,
  RiderState,
  SnowType,
  SurfaceSample,
  SurfaceSampler,
  WeatherState,
} from '../../src/core/Contracts';
import { TRACKS } from '../../src/data/tracks';
import { createInitialRiderState, GEAR_CONFIG, stepRiderPhysics } from '../../src/physics/RiderPhysics';
import { WEATHER_PRESETS } from '../../src/render/WeatherSystem';
import { TrackSurface } from '../../src/world/Surface';

const DT = 1 / 120;
const G = 9.81;
const GEARS: GearType[] = ['ski', 'snowboard', 'sled', 'saucer'];
const SUN: WeatherState = WEATHER_PRESETS.sun;
const NEUTRAL: RiderInput = { steer: 0, tuck: 0, brake: 0, jumpPressed: false, recoverPressed: false };

function makePlanarSurface(opts: {
  slopeDeg?: number;
  length?: number;
  halfWidth?: number;
  snowType?: SnowType;
  obstacles?: ObstacleCollider[];
  fences?: FenceSegment[];
  bump?: { z0: number; len: number; height: number };
}): SurfaceSampler {
  const slopeDeg = opts.slopeDeg ?? 0;
  const tan = Math.tan((slopeDeg * Math.PI) / 180);
  const length = opts.length ?? 600;
  const halfWidth = opts.halfWidth ?? 40;
  const snowType = opts.snowType ?? 'packed';
  const obstacles = opts.obstacles ?? [];
  const fences = opts.fences ?? [];
  const bump = opts.bump;

  const heightAt = (z: number) => {
    let h = -z * tan;
    if (bump && z >= bump.z0 && z <= bump.z0 + bump.len) {
      const u = (z - bump.z0) / bump.len;
      h += bump.height * Math.sin(u * Math.PI);
    }
    return h;
  };
  const dz = 0.05;

  return {
    sampleSurface: (x: number, z: number): SurfaceSample => {
      const h = heightAt(z);
      const hp = heightAt(z + dz);
      const hm = heightAt(z - dz);
      const slopeZ = (hp - hm) / (2 * dz);
      const hzz = (hp - 2 * h + hm) / (dz * dz);
      const invLen = 1 / Math.hypot(0, 1, slopeZ);
      return {
        height: h,
        normal: { x: 0, y: invLen, z: -slopeZ * invLen },
        curvature: hzz,
        hxx: 0,
        hxz: 0,
        hzz,
        snowType,
        distanceToCenter: Math.abs(x),
        trackHalfWidth: halfWidth,
        progress: Math.max(0, Math.min(1, z / length)),
        centerX: 0,
      };
    },
    getObstaclesNear: (z: number, radius: number) =>
      obstacles.filter((o) => Math.abs(o.z - z) <= radius + o.radius),
    getTrackLength: () => length,
    getFenceSegments: () => fences,
  };
}

function setSpeed(r: RiderState, surface: SurfaceSampler, speedMs: number, z = 40): void {
  const s = surface.sampleSurface(0, z);
  r.position = { x: 0, y: s.height, z };
  const dirZ = Math.cos(Math.atan2(-s.normal.z, s.normal.y));
  const dirY = -Math.sin(Math.atan2(-s.normal.z, s.normal.y));
  r.heading = { x: 0, y: dirY, z: dirZ };
  r.velocity = { x: 0, y: dirY * speedMs, z: dirZ * speedMs };
  r.speed = speedMs;
  r.surfaceNormal = s.normal;
  r.lastSafePos = { ...r.position };
  r.lastSafeHeading = { ...r.heading };
}

function round(v: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

/** Exact sweep helper matching SnowballFight.ts:23-30 */
function segPointDist(
  ax: number, ay: number, az: number, bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
): number {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const len2 = dx * dx + dy * dy + dz * dz;
  const u = len2 > 1e-9 ? Math.max(0, Math.min(1, ((cx - ax) * dx + (cy - ay) * dy + (cz - az) * dz) / len2)) : 0;
  return Math.hypot(ax + dx * u - cx, ay + dy * u - cy, az + dz * u - cz);
}

const report: Record<string, unknown> = {
  timestepHz: 120,
  stepDt: round(DT, 6),
  gears: {},
  snowballSweep: {},
  determinism: {},
};

describe('Gym_Physics (B4.8 baseline measurements)', () => {
  it('measures all B4.8 baseline metrics across 4 gears', () => {
    const gearsOut: Record<string, Record<string, unknown>> = {};

    for (const gear of GEARS) {
      // 1. Drop 1 m onto flat packed snow
      const flat = makePlanarSurface({ slopeDeg: 0 });
      const dropR: RiderState = createInitialRiderState(gear, flat);
      dropR.position = { x: 0, y: 1.0, z: 20 };
      dropR.velocity = { x: 0, y: 0, z: 0 };
      dropR.mode = 'air';
      dropR.airborneTime = 0.01;
      let peakComp = 0;
      let landingImpactG = 0;
      let maxBounceM = 0;
      let touchedDown = false;
      let settleTimeS = -1;
      let touchdownTime = 0;
      for (let i = 0; i < 120 * 3; i++) {
        const t = (i + 1) * DT;
        stepRiderPhysics(dropR, NEUTRAL, flat, SUN, DT);
        peakComp = Math.max(peakComp, Math.abs(dropR.landingCompression));
        if (!touchedDown && (dropR.mode as RiderState['mode']) === 'ground') {
          touchedDown = true;
          touchdownTime = t;
          landingImpactG = dropR.lastLanding ? dropR.lastLanding.impact / G : 0;
        }
        if (touchedDown) {
          maxBounceM = Math.max(maxBounceM, Math.max(0, dropR.position.y));
          if (settleTimeS < 0 && t - touchdownTime > 0.05 && Math.abs(dropR.landingCompression) < 0.03) {
            settleTimeS = t - touchdownTime;
          }
        }
      }

      // 2. Park on 15° slope for 10 s (brake=1 vs coast)
      const slope15 = makePlanarSurface({ slopeDeg: 15 });
      const parkBrake = createInitialRiderState(gear, slope15);
      setSpeed(parkBrake, slope15, 0, 20);
      const startZBrake = parkBrake.position.z;
      let maxSpeedBrake = 0;
      for (let i = 0; i < 120 * 10; i++) {
        stepRiderPhysics(parkBrake, { ...NEUTRAL, brake: 1 }, slope15, SUN, DT);
        maxSpeedBrake = Math.max(maxSpeedBrake, parkBrake.speed);
      }
      const driftBrakeCm = (parkBrake.position.z - startZBrake) * 100;

      const parkCoast = createInitialRiderState(gear, slope15);
      setSpeed(parkCoast, slope15, 0, 20);
      const startZCoast = parkCoast.position.z;
      for (let i = 0; i < 120 * 10; i++) {
        stepRiderPhysics(parkCoast, NEUTRAL, slope15, SUN, DT);
      }
      const driftCoastM = parkCoast.position.z - startZCoast;

      // 3. Accelerate (tuck 5 s) & Brake to stop/min on 15° slope (compare vs ideal flat v²/(2μg))
      const accelR = createInitialRiderState(gear, slope15);
      setSpeed(accelR, slope15, 0, 20);
      for (let i = 0; i < 120 * 5; i++) {
        stepRiderPhysics(accelR, { ...NEUTRAL, tuck: 1 }, slope15, SUN, DT);
      }
      const v0 = accelR.speed;
      const brakeStartZ = accelR.position.z;
      let brakeTimeS = 10;
      let finalSpeedMs = accelR.speed;
      for (let i = 0; i < 120 * 10; i++) {
        stepRiderPhysics(accelR, { ...NEUTRAL, brake: 1 }, slope15, SUN, DT);
        finalSpeedMs = accelR.speed;
        if (accelR.speed <= 0.5) {
          brakeTimeS = (i + 1) * DT;
          break;
        }
      }
      const brakeDistM = accelR.position.z - brakeStartZ;
      const muEff = GEAR_CONFIG[gear].braking;
      const idealFlatDistM = (v0 * v0) / (2 * muEff * G);

      // 4. Steady circle / full-lock carve (15° slope, initial 18 m/s, steer=1 for 4 s)
      const circleR = createInitialRiderState(gear, slope15);
      setSpeed(circleR, slope15, 18, 40);
      let peakLateralG = 0;
      let peakVelocityTurnG = 0;
      let maxEdgeAngleRad = 0;
      let peakLateralSkidMs = 0;
      let prevHeadingX = circleR.heading.x;
      let prevHeadingZ = circleR.heading.z;
      let prevVelX = circleR.velocity.x;
      let prevVelZ = circleR.velocity.z;
      for (let i = 0; i < 120 * 4; i++) {
        stepRiderPhysics(circleR, { ...NEUTRAL, steer: 1 }, slope15, SUN, DT);
        maxEdgeAngleRad = Math.max(maxEdgeAngleRad, Math.abs(circleR.edgeAngle));
        peakLateralSkidMs = Math.max(peakLateralSkidMs, Math.abs(circleR.lateralSkid));
        const dAng = Math.abs(
          Math.atan2(
            prevHeadingX * circleR.heading.z - prevHeadingZ * circleR.heading.x,
            prevHeadingX * circleR.heading.x + prevHeadingZ * circleR.heading.z,
          ),
        );
        const yawRate = dAng / DT;
        peakLateralG = Math.max(peakLateralG, (yawRate * circleR.speed) / G);
        const dVelAng = Math.abs(
          Math.atan2(
            prevVelX * circleR.velocity.z - prevVelZ * circleR.velocity.x,
            prevVelX * circleR.velocity.x + prevVelZ * circleR.velocity.z,
          ),
        );
        const vHoriz = Math.hypot(circleR.velocity.x, circleR.velocity.z);
        if (vHoriz > 1) {
          peakVelocityTurnG = Math.max(peakVelocityTurnG, ((dVelAng / DT) * vHoriz) / G);
        }
        prevHeadingX = circleR.heading.x;
        prevHeadingZ = circleR.heading.z;
        prevVelX = circleR.velocity.x;
        prevVelZ = circleR.velocity.z;
      }

      // 5. Slalom weave (alternating steer ±1 every 0.6 s for 6 s at 18 m/s)
      const slalomR = createInitialRiderState(gear, slope15);
      setSpeed(slalomR, slope15, 18, 40);
      let maxCarveFlow = 0;
      for (let i = 0; i < 120 * 6; i++) {
        const steer = Math.floor(i / 72) % 2 === 0 ? 1 : -1;
        stepRiderPhysics(slalomR, { ...NEUTRAL, steer }, slope15, SUN, DT);
        maxCarveFlow = Math.max(maxCarveFlow, slalomR.carveFlow);
      }

      // 6. 0.2 m kerb/bump at 3 speeds (10, 20, 30 m/s)
      const kerbResults: Record<string, Record<string, unknown>> = {};
      for (const spd of [10, 20, 30]) {
        const kerbSurf = makePlanarSurface({ slopeDeg: 8, bump: { z0: 45, len: 0.6, height: 0.2 } });
        const kr = createInitialRiderState(gear, kerbSurf);
        setSpeed(kr, kerbSurf, spd, 40);
        let maxAirS = 0;
        let peakVertG = 0;
        let lastAir = 0;
        let prevVy = kr.velocity.y;
        for (let i = 0; i < 120 * 2.5; i++) {
          stepRiderPhysics(kr, NEUTRAL, kerbSurf, SUN, DT);
          const ay = Math.abs(kr.velocity.y - prevVy) / DT;
          if (i > 2) peakVertG = Math.max(peakVertG, ay / G);
          prevVy = kr.velocity.y;
          if (kr.mode === 'air') {
            lastAir = Math.max(lastAir, kr.airborneTime);
            maxAirS = Math.max(maxAirS, lastAir);
          }
        }
        kerbResults[`${spd}ms`] = {
          airtimeS: round(maxAirS, 3),
          peakVerticalG: round(peakVertG, 2),
          landedClean: kr.wipeoutCount === 0,
        };
      }

      // 6b. Realistic alpine roller (0.2 m height over 2.4 m length) at 20 m/s
      const rollerSurf = makePlanarSurface({ slopeDeg: 8, bump: { z0: 45, len: 2.4, height: 0.2 } });
      const rr = createInitialRiderState(gear, rollerSurf);
      setSpeed(rr, rollerSurf, 20, 40);
      let rollerAirS = 0;
      let rollerPeakG = 0;
      let rollerPrevVy = rr.velocity.y;
      for (let i = 0; i < 120 * 2.5; i++) {
        stepRiderPhysics(rr, NEUTRAL, rollerSurf, SUN, DT);
        if (i > 2) rollerPeakG = Math.max(rollerPeakG, Math.abs(rr.velocity.y - rollerPrevVy) / DT / G);
        rollerPrevVy = rr.velocity.y;
        if (rr.mode === 'air') rollerAirS = Math.max(rollerAirS, rr.airborneTime);
      }

      // 7. Wall / tree obstacle (radius 0.6 m directly ahead) at 3 speeds (10, 20, 30 m/s)
      const wallResults: Record<string, Record<string, unknown>> = {};
      for (const spd of [10, 20, 30]) {
        const obs: ObstacleCollider = { id: 'obs', kind: 'tree', x: 0, y: -50 * Math.tan((10 * Math.PI) / 180), z: 50, radius: 0.6, height: 6 };
        const wSurf = makePlanarSurface({ slopeDeg: 10, obstacles: [obs] });
        const wr = createInitialRiderState(gear, wSurf);
        setSpeed(wr, wSurf, spd, 42);
        const startKe = 0.5 * spd * spd;
        let minDistCenter = Infinity;
        let hit = false;
        let postHitKeRatio = 0;
        let maxZ = wr.position.z;
        for (let i = 0; i < 120 * 2; i++) {
          const preSpeed = wr.speed;
          stepRiderPhysics(wr, NEUTRAL, wSurf, SUN, DT);
          const d = Math.hypot(wr.position.x - obs.x, wr.position.z - obs.z);
          minDistCenter = Math.min(minDistCenter, d);
          maxZ = Math.max(maxZ, wr.position.z);
          if (!hit && (wr.lastImpact || wr.mode === 'wipeout')) {
            hit = true;
            postHitKeRatio = (0.5 * wr.speed * wr.speed) / Math.max(1e-6, 0.5 * preSpeed * preSpeed);
          }
        }
        const expectedContactR = obs.radius + 0.36; // RADIUS = 0.36 in RiderPhysics.ts
        const maxPenetrationM = Math.max(0, expectedContactR - minDistCenter);
        wallResults[`${spd}ms`] = {
          hit,
          tunnelled: !hit && maxZ > obs.z + 1.0,
          maxPenetrationM: round(maxPenetrationM, 3),
          energyRetainedRatio: round(postHitKeRatio, 3),
          finalKeVsStart: round((0.5 * wr.speed * wr.speed) / startKe, 3),
          modeAfter: wr.mode,
        };
      }

      // 8a. 100 fast rider steps (38 m/s at 120 Hz) aimed at thin 0.25 m radius pole
      let riderThinMisses = 0;
      for (let shot = 0; shot < 100; shot++) {
        const obsZ = 48 + (shot * 0.031); // sweep sub-step phase offsets across 100 trials
        const obs: ObstacleCollider = { id: `pole_${shot}`, kind: 'gate_post', x: 0, y: 0, z: obsZ, radius: 0.25, height: 3 };
        const pSurf = makePlanarSurface({ slopeDeg: 0, obstacles: [obs] });
        const pr = createInitialRiderState(gear, pSurf);
        setSpeed(pr, pSurf, 38, 42);
        let hit = false;
        for (let i = 0; i < 60; i++) {
          stepRiderPhysics(pr, NEUTRAL, pSurf, SUN, DT);
          if (pr.lastImpact || pr.mode === 'wipeout') {
            hit = true;
            break;
          }
        }
        if (!hit) riderThinMisses++;
      }

      gearsOut[gear] = {
        drop1m: {
          settleTimeS: settleTimeS < 0 ? 'did_not_settle' : round(settleTimeS, 3),
          peakCompression: round(peakComp, 3),
          landingImpactG: round(landingImpactG, 2),
          maxBounceM: round(maxBounceM, 3),
        },
        park15deg10s: {
          driftBrakeCm: round(driftBrakeCm, 1),
          maxSpeedBrakeMs: round(maxSpeedBrake, 2),
          driftCoastM: round(driftCoastM, 2),
        },
        accelBrake15deg: {
          accelPeakMs: round(v0, 2),
          brakeTimeS: round(brakeTimeS, 2),
          brakeDistM: round(brakeDistM, 2),
          idealFlatDistM: round(idealFlatDistM, 2),
          finalSpeedMs: round(finalSpeedMs, 2),
        },
        steadyCircle15deg: {
          peakLateralG: round(peakLateralG, 2),
          peakVelocityTurnG: round(peakVelocityTurnG, 2),
          maxEdgeAngleRad: round(maxEdgeAngleRad, 3),
          peakLateralSkidMs: round(peakLateralSkidMs, 2),
          wipeout: circleR.wipeoutCount > 0,
        },
        roller02x24m20ms: {
          airtimeS: round(rollerAirS, 3),
          peakVerticalG: round(rollerPeakG, 2),
          landedClean: rr.wipeoutCount === 0,
        },
        slalom15deg: {
          wipeout: slalomR.wipeoutCount > 0,
          speedRetentionRatio: round(slalomR.speed / 18, 2),
          maxCarveFlow: round(maxCarveFlow, 3),
        },
        kerb02m: kerbResults,
        wallObstacle: wallResults,
        thinPole100ShotsMisses: riderThinMisses,
      };
    }

    // 8b. 100 fast snowballs (25-45 m/s at 60 Hz) against 0.78 m target using SnowballFight.ts segPointDist sweep
    let snowballMisses = 0;
    for (let i = 0; i < 100; i++) {
      const speed = 25 + (i % 21);
      const stepDt = 1 / 60;
      let z = 0;
      const targetZ = 10 + (i * 0.13) % 1.0;
      let hit = false;
      for (let f = 0; f < 60; f++) {
        const nextZ = z + speed * stepDt;
        if (segPointDist(0, 1, z, 0, 1, nextZ, 0, 1, targetZ) < 0.78) {
          hit = true;
          break;
        }
        z = nextZ;
      }
      if (!hit) snowballMisses++;
    }
    report.snowballSweep = { trials: 100, speedRangeMs: '25-45', stepHz: 60, misses: snowballMisses };

    // 9. Determinism: same scripted input × 5 runs on real TRACKS.sunnegga (10 s)
    const surf = new TrackSurface(TRACKS.sunnegga);
    const finals: Array<{ x: number; y: number; z: number }> = [];
    for (let run = 0; run < 5; run++) {
      const r = createInitialRiderState('ski', surf);
      for (let i = 0; i < 120 * 10; i++) {
        const t = i * DT;
        const input: RiderInput = {
          steer: Math.sin(t * 1.4) > 0.25 ? 0.65 : Math.sin(t * 1.4) < -0.25 ? -0.65 : 0,
          tuck: t < 6 ? 1 : 0,
          brake: t > 8 ? 0.8 : 0,
          jumpPressed: i === 240 || i === 600,
          recoverPressed: false,
        };
        stepRiderPhysics(r, input, surf, SUN, DT);
      }
      finals.push({ ...r.position });
    }
    let maxSpreadMm = 0;
    for (let i = 1; i < finals.length; i++) {
      const d = Math.hypot(
        finals[i].x - finals[0].x,
        finals[i].y - finals[0].y,
        finals[i].z - finals[0].z,
      );
      maxSpreadMm = Math.max(maxSpreadMm, d * 1000);
    }
    report.gears = gearsOut;
    report.determinism = {
      track: 'sunnegga',
      runs: 5,
      durationS: 10,
      maxPosSpreadMm: round(maxSpreadMm, 6),
      finalPos: { x: round(finals[0].x, 3), y: round(finals[0].y, 3), z: round(finals[0].z, 3) },
    };

    console.log(`__GYM_PHYSICS_JSON__=${JSON.stringify(report)}`);

    // Baseline invariants only (do NOT hide real baseline quirks)
    expect(Number.isFinite(finals[0].z)).toBe(true);
    expect(maxSpreadMm).toBe(0);
  });
});
