import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CameraController } from '../../src/player/CameraController';
import { RudolfController } from '../../src/player/RudolfController';
import { FriendlyGrinchRig } from '../../src/world/FriendlyGrinch';
import { ChaletWorld } from '../../src/world/ChaletWorld';
import { SlopeGrinchAmbush, YardSnowballFight } from '../../src/gameplay/SnowballFight';
import { TRACKS } from '../../src/data/tracks';
import { TrackSurface } from '../../src/world/Surface';
import { createInitialRiderState } from '../../src/physics/RiderPhysics';

function worldUpVector(obj: THREE.Object3D): THREE.Vector3 {
  obj.updateMatrixWorld(true);
  const q = new THREE.Quaternion();
  obj.getWorldQuaternion(q);
  return new THREE.Vector3(0, 1, 0).applyQuaternion(q);
}

describe('Rudolf & Grinch movement, vertical alignment, and grounding', () => {
  it('keeps Rudolf strictly vertical in chalet/yard even after riding on a steeply tilted slope', () => {
    const rudolf = new RudolfController();
    const surface = new TrackSurface(TRACKS.mausefalle);
    const rider = createInitialRiderState('ski', surface);

    // Simulate steeply banked slope normal during riding
    rider.surfaceNormal = { x: 0.36, y: 0.86, z: 0.36 };
    rider.heading = { x: 0.15, y: -0.35, z: 0.92 };
    rider.speed = 22;
    for (let i = 0; i < 30; i++) {
      rudolf.updateRiding(1 / 60, rider);
    }

    // Returning to chalet/yard and turning through multiple yaws must stay 100% upright
    const yaws = [0, 0.9, -1.7, Math.PI, -2.5];
    for (const yaw of yaws) {
      for (let i = 0; i < 15; i++) {
        rudolf.updateChalet(1 / 60, {
          position: { x: 0, y: 0, z: -2 },
          yaw,
          speed: 3.0,
          activity: 'walk',
        });
        const up = worldUpVector(rudolf.root);
        expect(Math.abs(up.x)).toBeLessThan(1e-4);
        expect(up.y).toBeGreaterThan(0.9999);
        expect(Math.abs(up.z)).toBeLessThan(1e-4);
      }
    }

    // Stopping must settle cleanly back to idle without stuck walk stride
    for (let i = 0; i < 60; i++) {
      rudolf.updateChalet(1 / 60, {
        position: { x: 0, y: 0, z: -2 },
        yaw: 0,
        speed: 0,
        activity: 'idle',
      });
    }
    const upIdle = worldUpVector(rudolf.root);
    expect(upIdle.y).toBeGreaterThan(0.9999);
    rudolf.dispose();
  });

  it('keeps Rudolf upright during airborne jumps and finish celebration on sloped terrain', () => {
    const rudolf = new RudolfController();
    const surface = new TrackSurface(TRACKS.bellevarde);
    const rider = createInitialRiderState('snowboard', surface);

    // Airborne off a banked kicker: root vertical axis should stay close to world up
    rider.mode = 'air';
    rider.surfaceNormal = { x: 0.38, y: 0.85, z: 0.36 };
    rider.heading = { x: 0, y: -0.3, z: 0.95 };
    for (let i = 0; i < 40; i++) {
      rudolf.updateRiding(1 / 60, rider);
    }
    const airUp = worldUpVector(rudolf.root);
    expect(airUp.y).toBeGreaterThan(0.95);

    // Finish line celebration should also level root to vertical upright
    rider.mode = 'ground';
    rider.finished = true;
    for (let i = 0; i < 60; i++) {
      rudolf.updateRiding(1 / 60, rider);
    }
    const finishUp = worldUpVector(rudolf.root);
    expect(finishUp.y).toBeGreaterThan(0.98);
    rudolf.dispose();
  });

  it('grounds Rudolf to porch deck (y=0) and undulating snow height across the yard', () => {
    const chalet = new ChaletWorld();

    // Center of wooden porch deck sits flush at y = 0
    const onPorch = chalet.clampWalkPosition({ x: 0, y: 0, z: -7.5 }, false);
    expect(Math.abs(onPorch.y)).toBeLessThan(1e-4);

    // Meadow snow points well outside the porch match getYardSnowHeight(x, z)
    const testPoints = [
      { x: 6.0, z: -13.0 },
      { x: -7.5, z: -14.5 },
      { x: 0.0, z: -15.5 },
      { x: 10.5, z: -4.0 },
    ];
    for (const pt of testPoints) {
      const clamped = chalet.clampWalkPosition({ x: pt.x, y: 0, z: pt.z }, false);
      const snowY = chalet.getYardSnowHeight(clamped.x, clamped.z);
      expect(Math.abs(clamped.y - snowY)).toBeLessThan(1e-4);
    }

    // Stepping smoothly off the porch edge has no abrupt jump (> 0.03m per 0.1m step)
    let prevY = chalet.clampWalkPosition({ x: 0, y: 0, z: -8.5 }, false).y;
    for (let z = -8.6; z >= -10.2; z -= 0.1) {
      const y = chalet.clampWalkPosition({ x: 0, y: 0, z }, false).y;
      expect(Math.abs(y - prevY)).toBeLessThan(0.03);
      prevY = y;
    }

    chalet.dispose();
  });

  it('keeps FriendlyGrinch upright with YXZ torso/head rotation order and grounded stationary feet', () => {
    const grinch = new FriendlyGrinchRig();
    expect(grinch.torso.rotation.order).toBe('YXZ');
    expect(grinch.head.rotation.order).toBe('YXZ');

    // Even if root was tilted externally, update() keeps Grinch strictly upright
    grinch.root.rotation.set(0.35, 0.8, -0.4);
    for (let i = 0; i < 40; i++) {
      grinch.update(1 / 60, i / 60, 'yard_snowball', {
        playerPos: { x: 4, y: 0, z: 2 },
        moveForward: 0,
        moveRight: 0,
        sidestep: 0,
        energy: 0,
      });
    }
    expect(grinch.root.rotation.x).toBe(0);
    expect(grinch.root.rotation.z).toBe(0);

    // Walking laterally/diagonally must not introduce crooked torso roll (> 0.15 rad)
    for (let i = 0; i < 60; i++) {
      grinch.update(1 / 60, 1 + i / 60, 'yard_snowball', {
        playerPos: { x: 2, y: 0, z: 5 },
        moveForward: 0.6,
        moveRight: 0.8,
        sidestep: 0.8,
        energy: 1,
      });
      expect(Math.abs(grinch.torso.rotation.z)).toBeLessThan(0.16);
    }
    grinch.dispose();
  });

  it('keeps YardSnowballFight Grinch calm when idle and SlopeGrinchAmbush upright on steep black tracks', () => {
    const yard = new YardSnowballFight((x, z) => Math.sin(x * 0.2) * 0.08 + Math.cos(z * 0.2) * 0.06);
    // Idle player far away: Grinch drifts to center and stops cleanly without jittering off-ground
    for (let i = 0; i < 180; i++) {
      yard.update(1 / 60, i / 60, { x: 0, y: 0, z: -7 }, false);
    }
    const gPos = yard.getGrinchPosition();
    const expectedY = Math.sin(gPos.x * 0.2) * 0.08 + Math.cos(gPos.z * 0.2) * 0.06;
    expect(Math.abs(gPos.y - expectedY)).toBeLessThan(1e-4);
    yard.dispose();

    // Slope Grinch on steep black diamond tracks stays strictly upright and seated in snow
    const surface = new TrackSurface(TRACKS.mausefalle);
    const ambush = new SlopeGrinchAmbush(surface, TRACKS.mausefalle);
    expect(ambush.getStationCount()).toBeGreaterThanOrEqual(2);
    ambush.group.traverse((obj) => {
      if (obj.name === 'FriendlyGrinch') {
        expect(obj.rotation.x).toBe(0);
        expect(obj.rotation.z).toBe(0);
        const surfY = surface.sampleSurface(obj.position.x, obj.position.z).height;
        expect(obj.position.y).toBeLessThanOrEqual(surfY + 1e-4);
        expect(obj.position.y).toBeGreaterThanOrEqual(surfY - 0.12);
      }
    });
    ambush.dispose();
  });
});

describe('Yard camera clearance', () => {
  it('escapes the opposite wall when moving around the chalet', () => {
    const camera = new THREE.PerspectiveCamera(63);
    const ctrl = new CameraController(camera);
    const playerPos = { x: 0, y: 0, z: 9 };
    ctrl.snapTo({ x: 7.9, y: 2.4, z: -2 }, playerPos);
    ctrl.setOrbit(Math.PI / 2, 0.14);
    ctrl.updateChalet(1 / 60, { playerPos, playerYaw: 0, isInside: false, isSitting: false });
    expect(camera.position.z).toBeGreaterThan(6.95);
  });
});
