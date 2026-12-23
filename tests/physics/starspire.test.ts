import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import type { GearType, RiderInput, WeatherState } from '../../src/core/Contracts';
import { TRACKS } from '../../src/data/tracks';
import { bounceSkater, createInitialRiderState, stepRiderPhysics } from '../../src/physics/RiderPhysics';
import { CameraController } from '../../src/player/CameraController';
import { TrackSurface } from '../../src/world/Surface';

const surface = new TrackSurface(TRACKS.starspire);
const snow = (x: number, z: number) => surface.sampleSurface(x, z).height;
const neutral: RiderInput = { steer: 0, tuck: 0, brake: 0, jumpPressed: false, recoverPressed: false };
const weather: WeatherState = {
  kind: 'snow', sunIntensity: 1, snowfall: 1, fogDensity: 0.001, wind: { x: 0, y: 0, z: 0 },
  sparkleStrength: 1, skyTopHex: 0, skyHorizonHex: 0, sunColorHex: 0, ambientColorHex: 0,
};

function riderAt(gear: GearType, x: number, z: number, speed: number) {
  const rider = createInitialRiderState(gear, surface);
  rider.position = { x, y: snow(x, z), z };
  rider.speed = speed;
  rider.velocity = { x: 0, y: 0, z: speed };
  return rider;
}

describe('Starspire', () => {
  it('aligns the gold lines with the elevated deck and the parabolic snow walls', () => {
    expect(snow(9, 155)).toBeCloseTo(snow(0, 155));
    expect(snow(9, 220) - snow(0, 220)).toBeCloseTo(5);
    expect(snow(9, 305)).toBeCloseTo(snow(0, 305));
    const w = surface.sampleSurface(0, 840).trackHalfWidth;
    expect(snow(w, 840) - snow(0, 840)).toBeCloseTo(10);
    expect(snow(-w / 2, 840) - snow(0, 840)).toBeCloseTo(2.5);
    const gold = surface.getGifts().filter(g => g.golden);
    expect(gold.filter(g => g.x === 9 && g.z < 305)).toHaveLength(5);
    expect(gold.filter(g => g.z > 680 && g.z < 1020)).toHaveLength(8);
    for (const g of gold) expect(g.y - snow(g.x, g.z)).toBeCloseTo(0.85);
    expect(surface.getAllObstacles()).toEqual([]);
  });

  for (const gear of ['ski', 'snowboard', 'sled', 'saucer'] as const) {
    it(`${gear}: rides from the rooftop ramp to the delivery plaza`, () => {
      const rider = riderAt(gear, 9, 140, 21);
      for (let frame = 0; frame < 3600 && !rider.finished; frame++) {
        stepRiderPhysics(rider, { ...neutral, tuck: 1 }, surface, weather, 1 / 30);
      }
      expect(rider.finished).toBe(true);
      expect(rider.wipeoutCount).toBe(0);
    });

    it.each([false, true])(`${gear}: completes the loop once and flies through the clock (boost %s)`, boost => {
      const rider = riderAt(gear, 10, 1020, 0);
      let inverted = false, crossed = false;
      for (let frame = 0; frame < 900 && rider.position.z < 1320; frame++) {
        const apex = rider.inLoop && Math.abs(0.5 - (rider.loopProgress ?? 0)) < 0.01;
        if (apex) inverted = rider.surfaceNormal.y < -0.9 && rider.heading.z < -0.9;
        const input = rider.inLoop ? { ...neutral, brake: 1, steer: 1, jumpPressed: boost ? !!apex : (rider.loopProgress ?? 0) < 0.3 } : neutral;
        stepRiderPhysics(rider, input, surface, weather, 1 / 60);
        if (rider.inLoop) expect(rider.speed).toBeGreaterThanOrEqual(28);
        const { x, y, z } = rider.position;
        if (Math.abs(z - 1255) < 0.5) {
          crossed = rider.mode === 'air' && Math.abs(x) < 9 && y - snow(x, z) > 3 && y - snow(x, z) < 8;
        }
      }
      expect(inverted).toBe(true);
      expect(crossed).toBe(true);
      expect(rider.position.z).toBeGreaterThanOrEqual(1320);
      expect(rider.trickSeq).toBe(1);
      expect(rider.lastTrickBonus).toBe(boost ? 500 : 250);
      expect(rider.wipeoutCount).toBe(0);
    });
  }

  it('keeps the rider in frame and the camera above the snow around both verticals', () => {
    const rider = riderAt('ski', -6, 1090, 32);
    const camera = new PerspectiveCamera(60, 16 / 9);
    const controller = new CameraController(camera);
    controller.snapTo({ x: -6, y: rider.position.y + 4, z: 1084 }, rider.position);
    for (let frame = 0; frame < 270; frame++) {
      stepRiderPhysics(rider, neutral, surface, weather, 1 / 60);
      controller.updateRiding(1 / 60, rider, 'RIDING', snow);
      if (!rider.inLoop) continue;
      camera.updateMatrixWorld();
      const { x, y, z } = rider.position;
      const body = new Vector3(x, y, z).add(new Vector3().copy(rider.surfaceNormal)).project(camera);
      expect(Math.abs(body.x)).toBeLessThan(1);
      expect(Math.abs(body.y)).toBeLessThan(1);
      expect(camera.position.y - snow(camera.position.x, camera.position.z)).toBeGreaterThan(1);
    }
  });

  it('turns a skater encounter into a protected hop and steers around the tree', () => {
    const rider = riderAt('ski', 0, 490, 22);
    bounceSkater(rider);
    expect(rider.mode).toBe('air');
    for (let i = 0; i < 300; i++) {
      stepRiderPhysics(rider, neutral, surface, weather, 1 / 60);
      expect(Math.hypot(rider.position.x, rider.position.z - 530)).toBeGreaterThan(6);
    }
    expect(rider.position.z).toBeGreaterThan(540);
    expect(rider.wipeoutCount).toBe(0);
  });
});
