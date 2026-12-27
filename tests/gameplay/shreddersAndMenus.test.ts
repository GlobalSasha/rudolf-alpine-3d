import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type {
  GearType,
  RiderInput,
  SlopeRail,
  SurfaceSample,
  SurfaceSampler,
  WeatherState,
} from '../../src/core/Contracts';
import { TRACK_LIST } from '../../src/data/tracks';
import { TrackSurface } from '../../src/world/Surface';
import { planRails } from '../../src/world/SlopeWorld';
import { createInitialRiderState, stepRiderPhysics } from '../../src/physics/RiderPhysics';
import { CameraController } from '../../src/player/CameraController';
import { WEATHER_PRESETS } from '../../src/render/WeatherSystem';

const DT = 1 / 120;
const CALM_WEATHER: WeatherState = {
  ...WEATHER_PRESETS.sun,
  wind: { x: 0, y: 0, z: 0 },
};

const NEUTRAL_INPUT: RiderInput = {
  steer: 0,
  tuck: 0,
  brake: 0,
  jumpPressed: false,
  flipPressed: false,
  grabHeld: false,
  recoverPressed: false,
};

function makeRailSurface(rail: SlopeRail, slope = 0.2): SurfaceSampler {
  const ny = 1 / Math.hypot(slope, 1);
  const nz = slope * ny;
  return {
    getTrackLength: () => 1500,
    getObstaclesNear: () => [],
    getRails: () => [rail],
    sampleSurface: (x, z): SurfaceSample => ({
      height: -slope * z,
      normal: { x: 0, y: ny, z: nz },
      curvature: 0,
      hxx: 0,
      hxz: 0,
      hzz: 0,
      snowType: 'packed',
      distanceToCenter: Math.abs(x),
      trackHalfWidth: 20,
      progress: Math.max(0, Math.min(1, z / 1500)),
      centerX: 0,
    }),
  };
}

function makeTestRail(zStart = 50, zEnd = 74, slope = 0.2): SlopeRail {
  const height = 0.85;
  const spans = 8;
  const elevations: number[] = [];
  // index 0 is snow approach slightly before zStart, followed by deck samples along zStart..zEnd
  for (let i = 0; i <= spans; i++) {
    const t = i / spans;
    const z = zStart + (zEnd - zStart) * t;
    elevations.push(-slope * z + height);
  }
  return {
    id: 'test_rail_0',
    style: 'down_rail',
    zStart,
    zEnd,
    x: 0,
    dxDz: 0,
    height,
    elevations,
  };
}

describe('Shredders PS5 snowpark rails, grind physics & cinematic camera', () => {
  it('places deterministic snowpark rails on every Alpine track without overlapping tunnels or jumps', () => {
    let totalRails = 0;
    for (const track of TRACK_LIST) {
      const surface = new TrackSurface(track);
      const railsA = planRails(surface, track, [], []);
      const railsB = planRails(surface, track, [], []);
      if (track.theme === 'cloud_freeride') {
        expect(railsA).toEqual([]);
        continue;
      }
      expect(railsA.length).toBeGreaterThanOrEqual(2);
      expect(railsA.map((r) => r.id)).toEqual(railsB.map((r) => r.id));
      totalRails += railsA.length;

      for (const rail of railsA) {
        expect(rail.zEnd).toBeGreaterThan(rail.zStart + 8);
        expect(rail.elevations.length).toBeGreaterThanOrEqual(4);
        expect(rail.elevations.every((y) => Number.isFinite(y))).toBe(true);
        for (const tn of track.tunnels ?? []) {
          const overlapsTunnel = rail.zEnd > tn.zStart - 4 && rail.zStart < tn.zEnd + 4;
          expect(overlapsTunnel, `${track.id}:${rail.id}`).toBe(false);
        }
        for (const jp of track.jumps) {
          const overlapsJump = rail.zEnd > jp.zStart - 4 && rail.zStart < jp.zEnd + 4;
          expect(overlapsJump, `${track.id}:${rail.id}`).toBe(false);
        }
      }
    }
    expect(totalRails).toBeGreaterThanOrEqual(26);
  });

  it('snaps onto a snowpark rail, switches grind style with A/D, and awards bonus points on exit', () => {
    const rail = makeTestRail(50, 74, 0.2);
    const surface = makeRailSurface(rail, 0.2);
    const rider = createInitialRiderState('snowboard', surface);
    rider.mode = 'air';
    rider.position = { x: 0.05, y: -0.2 * 51 + rail.height + 0.12, z: 51 };
    rider.velocity = { x: 0, y: -0.8, z: 16 };

    let sawGrind = false;
    let sawBoardslide = false;
    for (let i = 0; i < 240; i++) {
      stepRiderPhysics(
        rider,
        { ...NEUTRAL_INPUT, steer: i > 20 && i < 90 ? 1 : 0 },
        surface,
        CALM_WEATHER,
        DT,
      );
      if (rider.grinding) {
        sawGrind = true;
        if (rider.railStyle === 'boardslide') sawBoardslide = true;
      }
      if (sawGrind && !rider.grinding && rider.trickSeq > 0) break;
    }

    expect(sawGrind).toBe(true);
    expect(sawBoardslide).toBe(true);
    expect(rider.trickSeq).toBeGreaterThan(0);
    expect(rider.lastTrickBonus).toBeGreaterThan(0);
    expect(rider.lastTrickText).toBeTruthy();
  });

  it('allows ollie-off mid-rail via jumpPressed into air with trick points across all 4 gear types', () => {
    for (const gear of ['ski', 'snowboard', 'sled', 'saucer'] as GearType[]) {
      const rail = makeTestRail(50, 82, 0.2);
      const surface = makeRailSurface(rail, 0.2);
      const rider = createInitialRiderState(gear, surface);
      rider.mode = 'air';
      rider.position = { x: 0, y: -0.2 * 52 + rail.height + 0.1, z: 52 };
      rider.velocity = { x: 0, y: -0.6, z: 15 };

      let enteredRail = false;
      let olliedOff = false;
      for (let i = 0; i < 160; i++) {
        const triggerOllie = enteredRail && rider.grinding && (rider.grindTime ?? 0) > 0.35;
        stepRiderPhysics(
          rider,
          { ...NEUTRAL_INPUT, jumpPressed: Boolean(triggerOllie) },
          surface,
          CALM_WEATHER,
          DT,
        );
        if (rider.grinding) enteredRail = true;
        if (triggerOllie && !rider.grinding && rider.mode === 'air') {
          olliedOff = true;
          break;
        }
      }

      expect(enteredRail, gear).toBe(true);
      expect(olliedOff, gear).toBe(true);
      expect(rider.velocity.y).toBeGreaterThan(1.5);
      expect(rider.lastTrickBonus).toBeGreaterThan(0);
    }
  });

  it('expands camera FOV on big air and keeps camera above terrain during rail grinding', () => {
    const cam = new THREE.PerspectiveCamera(54, 16 / 9, 0.1, 2000);
    const ctrl = new CameraController(cam);
    const rail = makeTestRail(50, 78, 0.2);
    const surface = makeRailSurface(rail, 0.2);
    const rider = createInitialRiderState('snowboard', surface);
    rider.speed = 22;
    rider.velocity = { x: 0, y: 0, z: 22 };
    const sampleY = (x: number, z: number) => surface.sampleSurface(x, z).height;

    // Settle baseline ground FOV
    for (let i = 0; i < 60; i++) {
      ctrl.updateRiding(1 / 60, rider, 'RIDING', sampleY);
    }
    const groundFov = cam.fov;

    // Big-air trick expands FOV cinematically
    rider.mode = 'air';
    rider.airborneTime = 0.7;
    rider.isGrabbing = true;
    rider.position.y = sampleY(0, 60) + 5.5;
    rider.position.z = 60;
    for (let i = 0; i < 45; i++) {
      ctrl.updateRiding(1 / 60, rider, 'RIDING', sampleY);
    }
    expect(cam.fov).toBeGreaterThan(groundFov + 2.5);
    expect(cam.position.y).toBeGreaterThan(sampleY(cam.position.x, cam.position.z) + 0.5);

    // Rail grinding shifts camera smoothly while staying safely above snow
    rider.mode = 'ground';
    rider.grinding = true;
    rider.railStyle = 'boardslide';
    rider.grindTime = 0.6;
    rider.position = { x: 0, y: sampleY(0, 65) + 0.85, z: 65 };
    for (let i = 0; i < 40; i++) {
      ctrl.updateRiding(1 / 60, rider, 'RIDING', sampleY);
    }
    expect(Number.isFinite(cam.position.x)).toBe(true);
    expect(cam.position.y).toBeGreaterThan(sampleY(cam.position.x, cam.position.z) + 0.5);
  });
});
