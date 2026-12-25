import { describe, expect, it } from 'vitest';
import type {
  GearType, MegaJump, ObstacleCollider, RiderInput, RiderState, SnowType, SurfaceSampler, WeatherState,
} from '../../src/core/Contracts';
import { TRACK_LIST, TRACKS } from '../../src/data/tracks';
import { createInitialRiderState, stepRiderPhysics } from '../../src/physics/RiderPhysics';
import { TrackSurface } from '../../src/world/Surface';

const dt = 1 / 120;
const neutral: RiderInput = { steer: 0, tuck: 0, brake: 0, jumpPressed: false, recoverPressed: false };
const calm: WeatherState = {
  kind: 'sun', sunIntensity: 1, snowfall: 0, fogDensity: 0.001, wind: { x: 0, y: 0, z: 0 },
  sparkleStrength: 1, skyTopHex: 0, skyHorizonHex: 0, sunColorHex: 0, ambientColorHex: 0,
};

function plane(grade = 0.22, obstacles: ObstacleCollider[] = [], snowType: SnowType = 'packed'): SurfaceSampler {
  const y = 1 / Math.hypot(1, grade);
  return {
    getTrackLength: () => 2000,
    getObstaclesNear: (z, radius) => obstacles.filter(o => Math.abs(o.z - z) <= radius),
    sampleSurface: (x, z) => ({
      height: -grade * z, normal: { x: 0, y, z: grade * y },
      hxx: 0, hxz: 0, hzz: 0, curvature: 0, snowType, distanceToCenter: Math.abs(x),
      trackHalfWidth: 40, centerX: 0, progress: z / 2000,
    }),
  };
}

function moving(surface: SurfaceSampler, speed: number, gear: GearType = 'ski') {
  const state = createInitialRiderState(gear, surface);
  const { x, y, z } = state.heading;
  state.velocity = { x: x * speed, y: y * speed, z: z * speed };
  state.speed = speed;
  return state;
}

function ride(r: RiderState, surface: SurfaceSampler, steps: number,
  controls: Partial<RiderInput> = {}, weather = calm) {
  const input = { ...neutral, ...controls };
  for (let i = 0; i < steps; i++) stepRiderPhysics(r, input, surface, weather, dt);
  return r;
}

describe('contact and equipment', () => {
  const slope = plane();

  it('accelerates down an incline and stays tangent to the snow', () => {
    const r = ride(moving(slope, 0), slope, 120);
    const acceleration = 9.81 * (0.22 - 0.032) / Math.hypot(1, 0.22);
    expect(r.speed).toBeCloseTo(acceleration, 1);
    expect(r.position.z).toBeGreaterThan(0.85);
    expect(r.position.y).toBeCloseTo(-0.22 * r.position.z, 10);
    expect(r.velocity.y).toBeCloseTo(-0.22 * r.velocity.z, 10);
    expect(ride(r, slope, 240).speed).toBeGreaterThan(5);
  });

  it('gives skis a quicker edge and a tighter clean arc, boards a deeper lean', () => {
    const skis = moving(slope, 10);
    const board = moving(slope, 10, 'snowboard');
    for (const r of [skis, board]) ride(r, slope, 18, { steer: 1 });
    expect(skis.edgeAngle).toBeGreaterThan(board.edgeAngle);
    for (const r of [skis, board]) {
      ride(r, slope, 102, { steer: 1 });
      expect(Math.abs(r.lateralSkid)).toBeLessThan(0.05);
      expect(r.position.x).toBeGreaterThan(1.5);
    }
    expect(skis.position.x).toBeGreaterThan(board.position.x);
    expect(board.edgeAngle).toBeGreaterThan(skis.edgeAngle);
  });

  it('limits high-speed grip, with more drift on a board and less turning under braking', () => {
    const skis = ride(moving(slope, 28), slope, 120, { steer: 1 });
    const board = ride(moving(slope, 28, 'snowboard'), slope, 120, { steer: 1 });
    const stop = ride(moving(slope, 28), slope, 120, { steer: 1, brake: 1 });
    expect(Math.abs(skis.lateralSkid)).toBeGreaterThan(2);
    expect(Math.abs(board.lateralSkid)).toBeGreaterThan(Math.abs(skis.lateralSkid));
    expect(board.heading.x).toBeGreaterThan(board.velocity.x / board.speed);
    expect(stop.position.x).toBeLessThan(skis.position.x * 0.5);
    expect(stop.speed).toBeLessThan(skis.speed);
  });

  it.each(['ski', 'snowboard'] as const)('brakes %s smoothly to rest without reversing', gear => {
    const r = moving(slope, 15, gear);
    let largestLoss = 0;
    let minForward = Infinity;
    for (let i = 0; i < 420; i++) {
      const before = r.speed;
      ride(r, slope, 1, { brake: 1 });
      largestLoss = Math.max(largestLoss, before - r.speed);
      minForward = Math.min(minForward, r.velocity.z);
    }
    expect(largestLoss).toBeLessThan(0.12);
    expect(minForward).toBeGreaterThanOrEqual(0);
    expect(r.speed).toBeLessThan(0.01);
  });

  it('responds to snow resistance, tuck, wind and gear drag', () => {
    function speed(snow: SnowType, tuck = 0, wind = 0, gear: GearType = 'ski', x = 0) {
      const surface = plane(0.22, [], snow);
      const r = moving(surface, 22, gear);
      r.position.x = x;
      return ride(r, surface, 240, { tuck }, { ...calm, wind: { x: 0, y: 0, z: wind } }).speed;
    }
    const packed = speed('packed');
    expect(speed('ice')).toBeGreaterThan(packed);
    expect(speed('powder')).toBeLessThan(packed);
    expect(speed('powder', 0, 0, 'ski', 43)).toBeLessThan(speed('powder'));
    expect(speed('packed', 1)).toBeGreaterThan(packed);
    expect(speed('packed', 0, -8)).toBeLessThan(packed);
    expect(speed('packed', 0, 0, 'snowboard')).toBeLessThan(packed);
  });
});

describe('flight and recovery', () => {
  it('stomps a full snowboard spin and scores once per landing, including a grab combo', () => {
    const flat = plane(0);
    const r = moving(flat, 12, 'snowboard');
    expect(r.trickSeq).toBe(0);
    for (const grabHeld of [false, true]) {
      // Give the rider enough lift for a full turn at the board's spin rate.
      r.mode = 'air';
      r.velocity.y = 5.5;
      ride(r, flat, 9, { steer: -1, grabHeld });
      expect(r.airSpinAngle).toBe(0);
      expect(r.airGrabTime).toBe(0);
      ride(r, flat, 36, { steer: -1, grabHeld });
      expect(r.airSpinAngle).toBeCloseTo(-6.2 * (grabHeld ? 1.1 : 1) * 36 * dt);
      ride(r, flat, 85, { steer: -1 });
      expect(r.mode).toBe('air');
      expect(r.trickSeq).toBe(grabHeld ? 1 : 0);
      ride(r, flat, 10);
      expect(r.mode).toBe('ground');
      expect(r.trickSeq).toBe(grabHeld ? 2 : 1);
      expect(r.lastTrickBonus).toBe(grabHeld ? 810 : 400);
      expect(r.lastTrickText).toBe(grabHeld ? '360° + INDY GRAB +810' : '360° SPIN +400');
      expect(r.airSpinAngle).toBe(0);
    }
  });

  it('credits a ski grab on landing even after release and rewards a longer hold', () => {
    const flat = plane(0);
    for (const [ticks, bonus] of [[36, 250], [70, 400]]) {
      const r = ride(moving(flat, 12), flat, 1, { jumpPressed: true });
      ride(r, flat, 8 + ticks, { grabHeld: true });
      expect(r.isGrabbing).toBe(true);
      expect(r.airGrabTime).toBeCloseTo(ticks * dt);
      ride(r, flat, 1);
      expect(r.isGrabbing).toBe(false);
      expect(r.lastTrickText).toBeNull();
      ride(r, flat, 100 - ticks);
      expect(r.mode).toBe('ground');
      expect(r.lastTrickText).toBe(`MUTE GRAB +${bonus}`);
      expect(r.lastTrickBonus).toBe(bonus);
      expect(r.trickSeq).toBe(1);
      expect(r.airGrabTime).toBe(0);
    }
  });

  it('wipes out sideways at 90° and discards the grab without scoring', () => {
    const flat = plane(0);
    const r = ride(moving(flat, 12), flat, 1, { jumpPressed: true });
    ride(r, flat, 39, { steer: 1, grabHeld: true });
    expect(r.airSpinAngle).toBeCloseTo(Math.PI / 2, 1);
    ride(r, flat, 60, { grabHeld: true });
    expect(r.mode).toBe('wipeout');
    expect(r.wipeoutCount).toBe(1);
    expect(r.trickSeq).toBe(0);
    expect(r.lastTrickBonus).toBe(0);
    expect(r.airSpinAngle).toBe(0);
    expect(r.airGrabTime).toBe(0);
    expect(r.isGrabbing).toBe(false);
  });

  it('stomps a snowboard backflip triggered by flipPressed and scores a double backflip when held', () => {
    const flat = plane(0);
    const r = moving(flat, 12, 'snowboard');
    r.mode = 'air';
    r.velocity.y = 4.6;
    ride(r, flat, 1, { flipPressed: true });
    expect(r.flipKind).toBe('backflip');
    expect(r.flipAngle).toBeLessThan(0);
    // Release and let the single backflip finish and level upright cleanly.
    ride(r, flat, 125);
    expect(r.mode).toBe('ground');
    expect(r.wipeoutCount).toBe(0);
    expect(r.trickSeq).toBe(1);
    expect(r.lastTrickBonus).toBe(650);
    expect(r.lastTrickText).toBe('Бэкфлип! +650');
    expect(r.flipAngle).toBe(0);
    expect(r.flipKind).toBe('none');
    expect(r.flipCount).toBe(0);

    // Big air with flipPressed held completes a Double Backflip.
    r.mode = 'air';
    r.velocity.y = 8.4;
    ride(r, flat, 200, { flipPressed: true });
    expect(r.flipKind).toBe('backflip');
    expect(r.flipCount).toBeGreaterThanOrEqual(2);
    ride(r, flat, 20);
    expect(r.mode).toBe('ground');
    expect(r.trickSeq).toBe(2);
    expect(r.lastTrickBonus).toBe(1500);
    expect(r.lastTrickText).toBe('Двойной бэкфлип! +1500');
  });

  it('picks a ski backflip on neutral, a frontflip on tuck (W) and a misty flip with steer', () => {
    const flat = plane(0);
    // Second jump press after airborneTime > 0.08 with neutral sticks -> Backflip.
    const back = ride(moving(flat, 12, 'ski'), flat, 1, { jumpPressed: true });
    back.velocity.y = 4.5;
    ride(back, flat, 11);
    ride(back, flat, 1, { jumpPressed: true });
    expect(back.flipKind).toBe('backflip');
    expect(back.flipAngle).toBeLessThan(0);

    // Holding tuck (W) on the second press -> Frontflip.
    const front = ride(moving(flat, 12, 'ski'), flat, 1, { jumpPressed: true });
    front.velocity.y = 4.5;
    ride(front, flat, 11);
    expect(front.flipKind).toBe('none');
    ride(front, flat, 1, { jumpPressed: true, tuck: 1 });
    expect(front.flipKind).toBe('frontflip');
    expect(front.flipAngle).toBeGreaterThan(0);
    ride(front, flat, 115);
    expect(front.mode).toBe('ground');
    expect(front.wipeoutCount).toBe(0);
    expect(front.trickSeq).toBe(1);
    expect(front.lastTrickBonus).toBe(650);
    expect(front.lastTrickText).toBe('Фронтфлип! +650');

    // Steering + flipPressed on skis -> Misty Flip.
    const misty = moving(flat, 12, 'ski');
    misty.mode = 'air';
    misty.velocity.y = 4.6;
    ride(misty, flat, 1, { steer: 0.6, flipPressed: true });
    expect(misty.flipKind).toBe('misty');
    expect(misty.flipAngle).toBeGreaterThan(0);
    ride(misty, flat, 125);
    expect(misty.mode).toBe('ground');
    expect(misty.wipeoutCount).toBe(0);
    expect(misty.trickSeq).toBe(1);
    expect(misty.lastTrickBonus).toBe(750);
    expect(misty.lastTrickText).toBe('Мисти-флип! +750');
  });

  it('wipes out on a half-rotated flip and awards zero trick points', () => {
    const flat = plane(0);
    const r = ride(moving(flat, 12, 'snowboard'), flat, 1, { jumpPressed: true });
    // Wait until halfway through the hop so the backflip lands upside-down (~180°).
    ride(r, flat, 42);
    ride(r, flat, 1, { flipPressed: true });
    expect(r.flipKind).toBe('backflip');
    ride(r, flat, 60);
    expect(r.mode).toBe('wipeout');
    expect(r.wipeoutCount).toBe(1);
    expect(r.trickSeq).toBe(0);
    expect(r.lastTrickBonus).toBe(0);
    expect(r.lastTrickText).toBeNull();
    expect(r.flipAngle).toBe(0);
    expect(r.flipKind).toBe('none');
    expect(r.flipCount).toBe(0);
  });

  it('pops along the normal, flies for 0.6–0.9 seconds and lands safely', () => {
    const slope = plane();
    const r = ride(moving(slope, 14), slope, 1, { jumpPressed: true });
    expect(r.mode).toBe('air');
    let ticks = 1;
    while (r.mode === 'air' && ticks < 150) {
      ride(r, slope, 1);
      ticks++;
    }
    expect(ticks * dt).toBeGreaterThan(0.6);
    expect(ticks * dt).toBeLessThan(0.9);
    expect(r.mode).toBe('ground');
    expect(r.compression).toBeGreaterThan(0.25);
    expect(r.position.y).toBeCloseTo(-0.22 * r.position.z, 8);
    expect(r.wipeoutCount).toBe(0);
  });

  it('launches once from a real convex lip without a button press', () => {
    const surface = new TrackSurface(TRACKS.sunnegga);
    const jump = TRACKS.sunnegga.jumps[0];
    const z = jump.zStart + 1;
    const x = surface.sampleSurface(0, z).centerX;
    const s = surface.sampleSurface(x, z);
    const r = moving(surface, 22);
    r.position = { x, y: s.height, z };
    r.velocity = { x: 0, y: -22 * s.normal.z / s.normal.y, z: 22 };
    let launches = 0;
    for (let i = 0; i < 250; i++) {
      const grounded = r.mode === 'ground';
      ride(r, surface, 1);
      if (grounded && r.mode === 'air') launches++;
    }
    expect(launches).toBe(1);
    expect(r.position.z).toBeGreaterThan(jump.zEnd);
    expect(r.mode).toBe('ground');
    expect(r.wipeoutCount).toBe(0);
  });

  it('distinguishes a deep crouch from hard or sideways landings', () => {
    const flat = plane(0);
    function land(impact: number, sideways: boolean) {
      const r = moving(flat, 13);
      r.mode = 'air';
      r.position.y = 0.01;
      r.velocity.y = -impact;
      if (sideways) r.heading = { x: 1, y: 0, z: 0 };
      return ride(r, flat, 1);
    }
    const deep = land(7, false);
    expect(deep.mode).toBe('ground');
    expect(deep.compression).toBeGreaterThan(0.7);
    expect(land(12, false).mode).toBe('wipeout');
    expect(land(4, true).mode).toBe('wipeout');
  });

  const obstacle: ObstacleCollider = {
    id: 'pine', kind: 'tree', x: 0, y: 0, z: 11, radius: 0.14, height: 6,
  };

  it('stops outside a tree crossed in one tick, tumbles for 1.3s and resets in 0.7s', () => {
    const flat = plane(0, [obstacle]);
    const r = moving(flat, 240);
    expect(r.lastImpact).toBeNull();
    expect(r.fenceStretch).toBeNull();
    r.position.z = 10;
    ride(r, flat, 1);
    expect(r.mode).toBe('wipeout');
    expect(r.position.z).toBeCloseTo(10.5, 4);
    expect(r.lastImpact).toMatchObject({
      seq: 1, kind: 'tree', obstacleId: obstacle.id, x: obstacle.x, y: obstacle.y, z: obstacle.z,
      dirX: 0, dirZ: 1,
    });
    expect(r.lastImpact!.speed).toBeGreaterThan(230);
    expect(r.velocity.z).toBeLessThan(0);
    expect(r.wipeoutCount).toBe(1);
    for (let i = 0; i < 156; i++) {
      expect(obstacle.z - r.position.z).toBeGreaterThan(obstacle.radius + 0.36);
      expect(r.mode).toBe('wipeout');
      ride(r, flat, 1);
    }
    expect(r.mode).toBe('recover');
    expect(r.lastImpact).toBeNull();
    const start = r.position.z;
    ride(r, flat, 42);
    expect(r.position.z).toBeCloseTo(start / 2, 6);
    ride(r, flat, 42);
    expect(r.mode).toBe('ground');
    expect(r.position).toEqual(r.lastSafePos);
    expect(r.velocity.z).toBeCloseTo(4);
    expect(r.wipeoutCount).toBe(1);
  });

  it.each(['rock', 'gate_post'] as const)('rebounds off the nearest %s on a glancing hit', kind => {
    const first = { ...obstacle, id: kind, kind, x: 0.3, z: 10, height: 1 };
    const flat = plane(0, [obstacle, first]);
    const r = moving(flat, 240);
    r.position.z = 9.2;
    ride(r, flat, 1);
    expect(r.lastImpact).toMatchObject({ kind, obstacleId: first.id, x: first.x, z: first.z });
    expect(r.mode).toBe('wipeout');
    expect(Math.hypot(r.position.x - first.x, r.position.z - first.z)).toBeGreaterThan(first.radius + 0.36);
    expect(r.velocity.x).toBeLessThan(0);
    expect(r.velocity.z).toBeLessThan(0);
  });

  it('keeps a slow rebound outside a downhill trunk as gravity pulls the rider back', () => {
    const tree = { ...obstacle, x: 2, y: -5.5 };
    const slope = plane(0.5, [tree]);
    const r = moving(slope, 4);
    r.position = { x: 2, y: -5.245, z: 10.49 };
    for (let i = 0; i < 156; i++) {
      ride(r, slope, 1);
      expect(r.mode).toBe('wipeout');
      expect(tree.z - r.position.z).toBeGreaterThan(tree.radius + 0.36);
      expect(r.lastImpact).toMatchObject({ seq: 1, x: tree.x, y: tree.y, z: tree.z });
    }
  });

  it.each([-1, 1] as const)('pockets and slows a rider in the B-Net on side %i', side => {
    const flat = plane(0);
    flat.getFenceSegments = () => [{ zStart: 10, zEnd: 50, outerSide: side, margin: 1.35 }];
    const fenceX = side * 41.35;
    const r = moving(flat, 40);
    r.position = { x: fenceX - side * 0.4, y: 0, z: 12 };
    r.velocity = { x: side * 32, y: 0, z: 24 };
    ride(r, flat, 1);
    expect(r.lastImpact).toMatchObject({
      seq: 1, kind: 'fence', x: fenceX, y: r.position.y, z: r.position.z, dirX: side, dirZ: r.heading.z,
    });
    const impact = { ...r.lastImpact! };
    expect(impact.speed).toBeGreaterThan(39);
    expect(r.fenceStretch?.active).toBe(true);
    let peak = 0;
    for (let i = 0; i < 58 && r.fenceStretch?.active; i++) {
      const net = r.fenceStretch;
      expect(net).toMatchObject({ x: fenceX, side, z: r.position.z });
      expect(net.amount).toBeGreaterThan(0);
      expect(net.amount).toBeLessThanOrEqual(1.65);
      expect(side * (r.position.x - fenceX) + 0.35).toBeCloseTo(net.amount, 10);
      expect(r.speed).toBeLessThan(impact.speed);
      expect(r.lastImpact).toEqual(impact);
      peak = Math.max(peak, net.amount);
      ride(r, flat, 1);
    }
    expect(peak).toBeCloseTo(1.65);
    expect(Math.abs(r.velocity.z)).toBeLessThan(1.1);
    expect(side * r.velocity.x).toBeLessThan(0);
    expect(r.mode).toBe('wipeout');
    expect(r.speed).toBeLessThan(2.4);
    expect(r.lastImpact).toEqual(impact);
    expect(r.fenceStretch?.active).toBe(false);
    for (let i = 0; i < 156; i++) {
      expect(side * (r.position.x - fenceX)).toBeLessThanOrEqual(0.15 + 1e-9);
      ride(r, flat, 1);
    }
    expect(r.mode).toBe('recover');
    expect(r.fenceStretch).toBeNull();
    expect(r.lastImpact).toBeNull();
  });

  it('catches low jumps only within the net and clears contact on manual recovery', () => {
    const flat = plane(0);
    flat.getFenceSegments = () => [{ zStart: 10, zEnd: 50, outerSide: 1, margin: 1.35 }];
    const r = moving(flat, 14);
    r.mode = 'air';
    r.position = { x: 41.1, y: 1, z: 9 };
    ride(r, flat, 1);
    expect(r.fenceStretch).toBeNull();
    r.position = { x: 41.1, y: 2.2, z: 12 };
    ride(r, flat, 1);
    expect(r.lastImpact).toBeNull();
    r.position.y = 2;
    ride(r, flat, 1);
    expect(r.fenceStretch?.active).toBe(true);
    ride(r, flat, 1, { recoverPressed: true });
    expect(r.fenceStretch).toBeNull();
    expect(r.lastImpact).toBeNull();
    ride(r, flat, 84);
    r.position = { x: 41.1, y: 0, z: 12 };
    ride(r, flat, 1);
    expect(r.lastImpact).toMatchObject({ kind: 'fence', seq: 2 });
  });

  it('allows an airborne capsule to clear a low rock', () => {
    const flat = plane(0, [{ ...obstacle, kind: 'rock', height: 0.8 }]);
    const r = moving(flat, 240);
    r.mode = 'air';
    r.position = { x: 0, y: 1.5, z: 10 };
    ride(r, flat, 1);
    expect(r.position.z).toBeGreaterThan(11.5);
    expect(r.mode).toBe('air');
  });

  it('recovers on request or beyond the 16m margin without adding a crash', () => {
    const slope = plane();
    for (const manual of [true, false]) {
      const r = ride(moving(slope, 12), slope, 80);
      expect(r.lastSafePos.z).toBeGreaterThan(0);
      r.position.x = manual ? 8 : -57;
      ride(r, slope, 1, { recoverPressed: manual });
      expect(r.mode).toBe('recover');
      ride(r, slope, 84);
      expect(r.mode).toBe('ground');
      expect(r.position.x).toBeCloseTo(r.lastSafePos.x);
      expect(r.heading.z).toBeGreaterThan(0.95);
      expect(r.wipeoutCount).toBe(0);
    }
  });
});

describe('track geometry and replay', () => {
  it('warns about a jump on Sunnegga and the nearest ice on Streif', () => {
    function hazardAt(surface: TrackSurface, z: number) {
      const r = moving(surface, 0);
      const x = surface.sampleSurface(0, z).centerX;
      r.position = { x, y: surface.sampleSurface(x, z).height, z };
      return ride(r, surface, 1).upcomingHazard;
    }
    const sunnegga = new TrackSurface(TRACKS.sunnegga);
    expect(hazardAt(sunnegga, TRACKS.sunnegga.jumps[0].zPeak - 42))
      .toEqual({ kind: 'jump', distance: 42 });
    const streif = new TrackSurface(TRACKS.streif);
    expect(hazardAt(streif, TRACKS.streif.iceZones[0].zStart - 20))
      .toEqual({ kind: 'ice', distance: 24 });
  });

  it.each(TRACK_LIST)('$id descends to its exact drop with reproducible safe placements', track => {
    const a = new TrackSurface(track), b = new TrackSurface(track);
    let last = 0, maxRise = -Infinity, normalError = 0;
    for (let i = 0; i <= track.length * 2; i++) {
      const z = i / 2;
      const s = a.sampleSurface(a.sampleSurface(0, z).centerX, z);
      if (i === 0) expect(s.height).toBeCloseTo(0, 9);
      else maxRise = Math.max(maxRise, s.height - last);
      last = s.height;
      const n = s.normal;
      normalError = Math.max(normalError, Math.abs(1 - Math.hypot(n.x, n.y, n.z)));
    }
    expect(maxRise).toBeLessThan(0);
    expect(normalError).toBeLessThan(1e-10);
    expect(last).toBeCloseTo(-track.verticalDrop, 8);
    expect(a.getGifts()).toEqual(b.getGifts());
    expect(a.getGifts()).toHaveLength(track.giftCount);
    expect(a.getGifts().filter(g => g.golden)).toHaveLength(Math.round(track.giftCount / 5));
    expect(a.getAllObstacles()).toEqual(b.getAllObstacles());
    expect(a.getAllObstacles().every(o => {
      const s = a.sampleSurface(o.x, o.z);
      return s.distanceToCenter - o.radius > s.trackHalfWidth * (o.kind === 'tree' ? 1 : 0.6);
    })).toBe(true);
    expect(a.getObstaclesNear(300, 30)).toEqual(a.getAllObstacles().filter(o => Math.abs(o.z - 300) <= 30));
  });

  it('matches independent finite differences on an offset ramp and samples ice', () => {
    const surface = new TrackSurface(TRACKS.streif);
    const z = 437, x = surface.sampleSurface(0, z).centerX - 2;
    const s = surface.sampleSurface(x, z);
    const h = (dx: number, dz: number) => surface.sampleSurface(x + dx, z + dz).height;
    const d = 0.01;
    expect(s.hxx).toBeCloseTo((h(d, 0) + h(-d, 0) - 2 * h(0, 0)) / d ** 2, 4);
    expect(s.hzz).toBeCloseTo((h(0, d) + h(0, -d) - 2 * h(0, 0)) / d ** 2, 4);
    expect(s.hxz).toBeCloseTo((h(d, d) - h(d, -d) - h(-d, d) + h(-d, -d)) / (4 * d ** 2), 4);
    expect(surface.sampleSurface(surface.sampleSurface(0, 190).centerX, 190).snowType).toBe('ice');
  });

  it('keeps button presses across fractional steps and freezes after finishing', () => {
    const flat = plane(0);
    const r = moving(flat, 10), other = moving(flat, 10);
    stepRiderPhysics(r, { ...neutral, jumpPressed: true }, flat, calm, dt / 2);
    expect(r.mode).toBe('ground');
    stepRiderPhysics(r, neutral, flat, calm, dt * 1.5);
    ride(other, flat, 1, { jumpPressed: true });
    ride(other, flat, 1);
    expect(r).toEqual(other);
    r.position.z = flat.getTrackLength() - 0.01;
    ride(r, flat, 1);
    expect(r.finished).toBe(true);
    expect(r.progress).toBe(1);
    const finished = structuredClone(r);
    expect(ride(r, flat, 12)).toEqual(finished);
  });

  it('replays 3000 varied fixed ticks deterministically with only finite numbers', () => {
    function replay() {
      const surface = new TrackSurface(TRACKS.streif);
      const r = moving(surface, 13, 'snowboard');
      const trace: number[] = [];
      for (let i = 0; i < 3000; i++) {
        const input = {
          steer: 0.72 * Math.sin(i / 73), brake: i % 510 > 450 ? 0.65 : 0,
          tuck: (1 + Math.cos(i / 160)) / 2, jumpPressed: i % 397 === 83, recoverPressed: i === 1830,
        };
        stepRiderPhysics(r, input, surface, { ...calm, wind: { x: Math.sin(i / 60) * 4, y: 0, z: -5 } }, dt);
        for (const field of Object.values(r)) {
          if (typeof field === 'number') trace.push(field);
          else if (field && typeof field === 'object') {
            if ('distance' in field) trace.push(field.distance);
            else trace.push(field.x, field.y, field.z);
          }
        }
      }
      return trace;
    }
    const first = replay();
    expect(first.every(Number.isFinite)).toBe(true);
    const second = replay();
    expect(second.length).toBe(first.length);
    expect(first.every((n, i) => n === second[i])).toBe(true);
  });

  it.each(['matterhorn', 'eiger', 'vallee_blanche', 'lauberhorn', 'le_tunnel'] as const)(
    '%s provides clear tunnel corridors, tunnel state tracking, and deterministic replay',
    trackId => {
      const track = TRACKS[trackId];
      const surface = new TrackSurface(track);
      const tunnels = surface.getTunnels();
      expect(tunnels.length).toBe(trackId === 'eiger' ? 2 : 1);

      // No trees or boulders inside tunnel corridors (±12m mouth buffer), and no overlapping jumps.
      for (const tunnel of tunnels) {
        const blocking = surface.getAllObstacles().filter(
          o => (o.kind === 'tree' || o.kind === 'rock') && o.z >= tunnel.zStart - 12 && o.z <= tunnel.zEnd + 12,
        );
        expect(blocking).toEqual([]);
        const overlappingJumps = track.jumps.filter(j => j.zEnd >= tunnel.zStart && j.zStart <= tunnel.zEnd);
        expect(overlappingJumps).toEqual([]);
      }

      // Rider inTunnel flag toggles accurately inside vs outside a tunnel.
      const checkRider = moving(surface, 12, 'ski');
      const t0 = tunnels[0];
      const midZ = (t0.zStart + t0.zEnd) / 2;
      const midX = surface.sampleSurface(0, midZ).centerX;
      checkRider.position = { x: midX, y: surface.sampleSurface(midX, midZ).height, z: midZ };
      ride(checkRider, surface, 1);
      expect(checkRider.inTunnel).toBe(true);

      const outsideZ = Math.max(20, t0.zStart - 40);
      const outX = surface.sampleSurface(0, outsideZ).centerX;
      checkRider.position = { x: outX, y: surface.sampleSurface(outX, outsideZ).height, z: outsideZ };
      ride(checkRider, surface, 1);
      expect(checkRider.inTunnel).toBe(false);

      // Deterministic fixed-tick replay with only finite numbers.
      function replay() {
        const s = new TrackSurface(track);
        const r = moving(s, 14, trackId === 'matterhorn' ? 'snowboard' : 'ski');
        const trace: number[] = [];
        for (let i = 0; i < 1800; i++) {
          const input: RiderInput = {
            steer: 0.65 * Math.sin(i / 67),
            brake: i % 480 > 430 ? 0.5 : 0,
            tuck: (1 + Math.cos(i / 150)) / 2,
            jumpPressed: i % 360 === 60,
            flipPressed: i % 360 === 75,
            grabHeld: i % 360 >= 75 && i % 360 < 95,
            recoverPressed: i === 1200,
          };
          stepRiderPhysics(r, input, s, calm, dt);
          trace.push(r.position.x, r.position.y, r.position.z, r.speed, r.flipAngle, r.airSpinAngle);
        }
        return trace;
      }
      const a = replay();
      const b = replay();
      expect(a.every(Number.isFinite)).toBe(true);
      expect(a).toEqual(b);
    },
  );
});

describe('steel runners and smooth disc', () => {
  const packed = plane();
  const powder = plane(0.22, [], 'powder');
  const ice = plane(0.22, [], 'ice');

  it('lets steel outrun a board on firm snow but sink in powder, where the disc floats', () => {
    const glide = (s: SurfaceSampler, gear: GearType, steps: number) => ride(moving(s, 0, gear), s, steps).speed;
    for (const s of [packed, ice]) {
      const board = glide(s, 'snowboard', 4800);
      const sled = glide(s, 'sled', 4800);
      expect(sled).toBeGreaterThan(board * 1.03);
      expect(sled).toBeLessThan(board * 1.12);
    }
    expect(glide(ice, 'sled', 360)).toBeGreaterThan(glide(packed, 'sled', 360));
    expect(glide(packed, 'sled', 360)).toBeGreaterThan(2 * glide(powder, 'sled', 360));
    expect(glide(powder, 'saucer', 360)).toBeGreaterThan(1.7 * glide(powder, 'sled', 360));
    expect(glide(ice, 'saucer', 360)).toBeGreaterThan(glide(packed, 'saucer', 360));
  });

  it('builds runner lean slowly, tracks a wide arc and breaks the tail loose at speed or on ice', () => {
    const steer = { steer: 1 };
    const sled = moving(packed, 10, 'sled');
    const skis = moving(packed, 10);
    const board = moving(packed, 10, 'snowboard');
    for (const r of [sled, skis, board]) ride(r, packed, 24, steer);
    expect(sled.edgeAngle).toBeLessThan(board.edgeAngle);
    expect(sled.edgeAngle).toBeLessThan(skis.edgeAngle);
    for (const r of [sled, skis, board]) ride(r, packed, 96, steer);
    expect(sled.position.x).toBeGreaterThan(0.8);
    expect(sled.position.x).toBeLessThan(board.position.x);
    expect(sled.position.x).toBeLessThan(skis.position.x * 0.65);
    expect(Math.abs(sled.lateralSkid)).toBeLessThan(0.05);
    const skid = (s: SurfaceSampler, speed: number) =>
      Math.abs(ride(moving(s, speed, 'sled'), s, 120, steer).lateralSkid);
    expect(skid(packed, 28)).toBeGreaterThan(4);
    expect(skid(ice, 18)).toBeGreaterThan(skid(packed, 18) + 2);
    for (const r of [sled, skis, board]) {
      expect(r.saucerSpinRate).toBe(0);
      expect(r.saucerSpinAngle).toBe(0);
    }
  });

  it('brakes progressively without reversing, with longer glide-outs on the disc and on ice', () => {
    function stop(gear: GearType, s: SurfaceSampler) {
      const r = moving(s, 15, gear);
      let minForward = Infinity, peakLoss = 0;
      for (let i = 0; i < 3000 && r.speed > 0; i++) {
        const before = r.speed;
        ride(r, s, 1, { brake: 1 });
        peakLoss = Math.max(peakLoss, before - r.speed);
        minForward = Math.min(minForward, r.velocity.z);
      }
      expect(peakLoss).toBeLessThan(0.1);
      expect(minForward).toBeGreaterThanOrEqual(0);
      expect(r.speed).toBe(0);
      const z = r.position.z;
      expect(ride(r, s, 60, { brake: 1 }).position.z).toBe(z);
      return z;
    }
    const sled = stop('sled', packed);
    expect(sled).toBeGreaterThan(stop('ski', packed) * 1.15);
    expect(stop('sled', powder)).toBeLessThan(sled * 1.3);
    expect(stop('sled', ice)).toBeGreaterThan(sled * 2);
    expect(stop('saucer', packed)).toBeGreaterThan(sled * 1.25);
    expect(stop('saucer', ice)).toBeGreaterThan(stop('sled', ice));
  });

  it('slides down the actual cross-slope with no passive edge steering or heading-dependent drag', () => {
    const flat = plane(0);
    const y = 1 / Math.hypot(1, 0.25);
    const bank = {
      ...flat, sampleSurface: (x: number, z: number) => ({
        ...flat.sampleSurface(x, z), height: -0.25 * x, normal: { x: 0.25 * y, y, z: 0 },
      }),
    };
    const a = moving(bank, 10, 'saucer');
    const b = moving(bank, 10, 'saucer');
    b.heading = { x: y, y: -0.25 * y, z: 0 };
    for (const r of [a, b]) ride(r, bank, 120);
    expect(a.velocity.x).toBeGreaterThan(2);
    expect(a.velocity.y).toBeCloseTo(-0.25 * a.velocity.x, 10);
    expect(a.velocity).toEqual(b.velocity);
    expect(a.position).toEqual(b.position);
    expect(Math.abs(b.saucerSpinAngle!)).toBeGreaterThan(0.1);
  });

  it('drifts wider than skis, spins in either direction and coasts down without trick credit', () => {
    const carve = (s: SurfaceSampler, steer: number, gear: GearType = 'saucer') =>
      ride(moving(s, 18, gear), s, 120, { steer });
    const disc = carve(packed, 1);
    const skis = carve(packed, 1, 'ski');
    expect(disc.edgeAngle).toBe(0);
    expect(disc.position.x).toBeGreaterThan(0);
    expect(disc.position.x).toBeLessThan(skis.position.x);
    expect(Math.abs(disc.lateralSkid)).toBeGreaterThan(Math.abs(skis.lateralSkid) + 5);
    const right = carve(ice, 1), left = carve(ice, -1);
    expect(right.saucerSpinRate!).toBeGreaterThan(disc.saucerSpinRate!);
    expect(right.saucerSpinAngle!).toBeGreaterThan(Math.PI);
    expect(left.saucerSpinAngle!).toBeCloseTo(-right.saucerSpinAngle!, 10);
    expect(left.saucerSpinRate!).toBeCloseTo(-right.saucerSpinRate!, 10);
    const angle = disc.saucerSpinAngle!;
    ride(disc, packed, 360);
    expect(disc.saucerSpinAngle!).toBeGreaterThan(angle);
    expect(Math.abs(disc.saucerSpinRate!)).toBeLessThan(0.3);
    expect(disc.trickSeq).toBe(0);
    ride(disc, packed, 1, { recoverPressed: true });
    expect(disc.saucerSpinRate).toBe(0);
    expect(disc.saucerSpinAngle).toBe(0);
  });

  it('receives a rim impulse on ice entry and on a glancing bump even with neutral input', () => {
    const patch = {
      ...packed, sampleSurface: (x: number, z: number) => (z < 1 ? packed : ice).sampleSurface(x, z),
    };
    const disc = ride(moving(patch, 15, 'saucer'), patch, 12);
    const rate = Math.abs(disc.saucerSpinRate!);
    expect(rate).toBeGreaterThan(0.5);
    ride(disc, patch, 120);
    expect(Math.abs(disc.saucerSpinRate!)).toBeLessThan(rate);
    const flat = plane(0);
    const bump = {
      ...flat, sampleSurface: (x: number, z: number) => {
        const y = 1 / Math.hypot(1, 0.1 * x, 0.1 * z);
        return { ...flat.sampleSurface(x, z), height: 0.1 * x * z, hxz: 0.1,
          normal: { x: -0.1 * z * y, y, z: -0.1 * x * y } };
      },
    };
    expect(ride(moving(bump, 15, 'saucer'), bump, 8).saucerSpinRate!).toBeLessThan(-0.5);
  });
});

describe.each(['sled', 'saucer'] as const)('%s flight and replay', gear => {
  const flat = plane(0);
  const sled = gear === 'sled';
  const pop = () => ride(moving(flat, 12, gear), flat, 1, { jumpPressed: true });
  const launched = (lift: number) => {
    const r = moving(flat, 12, gear);
    r.mode = 'air';
    r.velocity.y = lift;
    return r;
  };

  it('has a distinct jump impulse and takes off naturally from the Sunnegga lip', () => {
    const ski = ride(moving(flat, 12), flat, 1, { jumpPressed: true });
    const jump = pop();
    if (sled) expect(jump.velocity.y).toBeLessThan(ski.velocity.y);
    else expect(jump.velocity.y).toBeGreaterThan(ski.velocity.y);
    const surface = new TrackSurface(TRACKS.sunnegga);
    const lip = TRACKS.sunnegga.jumps[0];
    const z = lip.zStart + 1;
    const x = surface.sampleSurface(0, z).centerX;
    const { height, normal } = surface.sampleSurface(x, z);
    const r = moving(surface, 22, gear);
    r.position = { x, y: height, z };
    r.velocity = { x: 0, y: -22 * normal.z / normal.y, z: 22 };
    let airTicks = 0;
    for (let i = 0; i < 250; i++) {
      if (ride(r, surface, 1).mode === 'air') airTicks++;
    }
    expect(airTicks).toBeGreaterThan(10);
    expect(r.position.z).toBeGreaterThan(lip.zEnd);
    expect(r.mode).toBe('ground');
    expect(r.wipeoutCount).toBe(0);
  });

  it('credits short and held grabs just once, after touchdown', () => {
    for (const long of [false, true]) {
      const r = ride(pop(), flat, long ? 78 : 42, { grabHeld: true });
      expect(r.mode).toBe('air');
      expect(r.trickSeq).toBe(0);
      ride(r, flat, 100);
      const points = sled ? (long ? 320 : 160) : (long ? 350 : 180);
      expect(r.mode).toBe('ground');
      expect(r.trickSeq).toBe(1);
      expect(r.lastTrickText).toBe(`${sled ? 'Супермен на санках' : 'Руки вверх на ледянке'}! +${points}`);
      expect(r.grabKind).toBe('none');
      expect(r.lastTrickBonus).toBe(points);
    }
  });

  it('lands a clean 360 and keeps ground rotation separate from airborne tricks', () => {
    const r = launched(5.5);
    if (!sled) {
      r.saucerSpinRate = 4;
      r.saucerSpinAngle = 9;
    }
    ride(r, flat, sled ? 130 : 102, { steer: -1 });
    expect(r.airSpinAngle).toBeCloseTo(-2 * Math.PI, 0);
    expect(r.saucerSpinAngle).toBe(sled ? 0 : 9);
    ride(r, flat, 45);
    expect(r.mode).toBe('ground');
    expect(r.lastTrickText).toBe(sled ? 'Санки 360°! +400' : 'Ледянка 360°! +400');
    expect(r.lastTrickBonus).toBe(400);
    expect(r.trickSeq).toBe(1);
    expect(r.airSpinAngle).toBe(0);
  });

  it('finishes a double-Space flip on a normal hop and a double rotation off a big jump', () => {
    // Two Space taps 250 ms apart. Space also holds grab until keyup.
    // Neutral sticks: a sled loops the loop, a saucer does the helicopter corkscrew.
    const r = ride(pop(), flat, 29);
    ride(r, flat, 1, { jumpPressed: true, flipPressed: true, grabHeld: true });
    expect(r.flipKind).toBe(sled ? 'loop' : 'corkscrew');
    ride(r, flat, 7, { grabHeld: true });
    ride(r, flat, 120);
    expect(r.mode).toBe('ground');
    expect(r.wipeoutCount).toBe(0);
    expect(r.lastTrickText).toBe(sled ? 'Мёртвая петля на санках! +750' : 'Вертолёт-штопор! +750');
    expect(r.lastTrickBonus).toBe(750);
    expect(r.trickSeq).toBe(1);
    const double = ride(launched(8.4), flat, 200, { flipPressed: true });
    expect(double.flipCount).toBe(2);
    ride(double, flat, 30);
    expect(double.mode).toBe('ground');
    expect(double.lastTrickText).toBe(sled ? 'Двойная мёртвая петля на санках! +1650' : 'Двойной вертолёт-штопор! +1650');
    expect(double.lastTrickBonus).toBe(1650);
    expect(double.trickSeq).toBe(1);
    expect(double.flipAngle).toBe(0);
  });

  it('flips forward when the second Space comes with tuck held', () => {
    const r = ride(pop(), flat, 29);
    ride(r, flat, 1, { jumpPressed: true, flipPressed: true, tuck: 1 });
    expect(r.flipKind).toBe('frontflip');
    expect(r.flipAngle).toBeGreaterThan(0);
    ride(r, flat, 127);
    expect(r.mode).toBe('ground');
    expect(r.wipeoutCount).toBe(0);
    expect(r.lastTrickText).toBe(sled ? 'Сальто на санках! +750' : 'Кувырок на ледянке! +750');
  });

  it('rejects a half flip without awarding a grab or flip', () => {
    const r = ride(launched(2), flat, 60, { flipPressed: true, grabHeld: true });
    expect(r.mode).toBe('wipeout');
    expect(r.trickSeq).toBe(0);
    expect(r.lastTrickBonus).toBe(0);
    const late = ride(pop(), flat, sled ? 54 : 70);
    ride(late, flat, 1, { jumpPressed: true });
    ride(late, flat, 50);
    expect(late.mode).toBe('wipeout');
    expect(late.trickSeq).toBe(0);
  });

  it('replays 2000 fixed ticks with identical finite state throughout', () => {
    function replay() {
      const surface = new TrackSurface(TRACKS.streif);
      const r = moving(surface, 16, gear);
      const trace: number[] = [];
      function record(value: unknown) {
        if (typeof value === 'number') trace.push(value);
        else if (value && typeof value === 'object') Object.values(value).forEach(record);
      }
      for (let i = 0; i < 2000; i++) {
        const input = {
          steer: Math.sin(i / 69), brake: i % 503 > 430 ? 0.75 : 0, tuck: i % 420 < 210 ? 1 : 0,
          jumpPressed: i % 461 === 80, flipPressed: i % 461 === 95, recoverPressed: i === 1321,
        };
        stepRiderPhysics(r, input, surface, { ...calm, wind: { x: 3 * Math.cos(i / 42), y: 0, z: -2 } }, dt);
        record(r);
      }
      return trace;
    }
    const first = replay(), second = replay();
    expect(first.every(Number.isFinite)).toBe(true);
    expect(second.length).toBe(first.length);
    expect(first.every((v, i) => v === second[i])).toBe(true);
  });
});

it('lands a fast saucer 720 off a tall kicker', () => {
  const flat = plane(0);
  const r = moving(flat, 12, 'saucer');
  r.mode = 'air';
  r.velocity.y = 8.4;
  ride(r, flat, 195, { steer: 1 });
  expect(r.airSpinAngle).toBeCloseTo(4 * Math.PI, 1);
  ride(r, flat, 30);
  expect(r.mode).toBe('ground');
  expect(r.lastTrickText).toBe('Ледянка 720°! +900');
  expect(r.lastTrickBonus).toBe(900);
  expect(r.trickSeq).toBe(1);
});

it('restores all four equipment choices and falls back to skis for unknown saves', async () => {
  const { vi } = await import('vitest');
  const { loadSavedSession } = await import('../../src/gameplay/GameSave');
  let raw = '';
  vi.stubGlobal('window', { localStorage: { getItem: () => raw } });
  try {
    for (const lastGear of ['ski', 'snowboard', 'sled', 'saucer', 'unknown', undefined]) {
      raw = JSON.stringify({ location: 'chalet', lastGear });
      expect(loadSavedSession()?.lastGear).toBe(!lastGear || lastGear === 'unknown' ? 'ski' : lastGear);
    }
  } finally {
    vi.unstubAllGlobals();
  }
});

describe('arcade tricks, clean stomp and quick get-up', () => {
  const flat = plane(0);
  const launched = (gear: GearType, lift: number) => {
    const r = moving(flat, 12, gear);
    r.mode = 'air';
    r.velocity.y = lift;
    return r;
  };
  const untilLanded = (r: RiderState, controls: Partial<RiderInput> = {}) => {
    for (let i = 0; i < 600 && r.mode === 'air'; i++) ride(r, flat, 1, controls);
    return r;
  };

  it('rolls a barrel when steering into a board or saucer flip', () => {
    for (const gear of ['snowboard', 'saucer'] as GearType[]) {
      const r = ride(launched(gear, 4.6), flat, 1, { steer: 0.6, flipPressed: true });
      expect(r.flipKind).toBe('barrel');
    }
  });

  it('chains a frontflip, a 360 and a method into one combo with a clean-stomp boost', () => {
    const r = launched('snowboard', 8.4);
    ride(r, flat, 1, { flipPressed: true, tuck: 1 });
    expect(r.flipKind).toBe('frontflip');
    ride(r, flat, 45, { steer: 1, grabHeld: true });
    expect(r.grabKind).toBe('method');
    ride(r, flat, 85, { steer: 1 });
    const before = Math.hypot(r.velocity.x, r.velocity.z);
    untilLanded(r);
    expect(r.mode).toBe('ground');
    expect(r.trickSeq).toBe(1);
    // (650 flip + 400 spin + 250 short grab) × 1.5 for a three-part combo.
    expect(r.lastTrickText).toBe('Фронтфлип + 360° + Метод! +1950');
    expect(r.lastTrickBonus).toBe(1950);
    expect(r.stompBoost).toBeCloseTo(4.5);
    expect(r.speed).toBeCloseTo(before + 4.5, 0);
  });

  it('boosts 2.5..4.5 m/s only after a clean trick landing', () => {
    const plain = untilLanded(launched('snowboard', 5.5));
    expect(plain.trickSeq).toBe(0);
    const spun = launched('snowboard', 5.5);
    ride(spun, flat, 45, { steer: -1 });
    untilLanded(spun, { steer: -1 });
    expect(spun.lastTrickText).toBe('360° SPIN +400');
    expect(spun.stompBoost).toBeGreaterThanOrEqual(2.5);
    expect(spun.stompBoost).toBeLessThanOrEqual(4.5);
    expect(spun.speed - plain.speed).toBeCloseTo(spun.stompBoost, 0);
  });

  it('names multi-rotations up to 1080 and beyond', () => {
    const board = untilLanded(launched('snowboard', 10.5), { steer: 1, tuck: 1 });
    expect(board.lastTrickText).toBe('1080° SPIN +1500');
    const saucer = untilLanded(launched('saucer', 11), { steer: 1, tuck: 1 });
    expect(saucer.lastTrickText).toBe('Ледянка 1440°! +1900');
  });

  it('still pops for a jump pressed within the coyote window after rolling off a lip', () => {
    const surface = new TrackSurface(TRACKS.sunnegga);
    const jump = TRACKS.sunnegga.jumps[0];
    function rollOff(lateTicks: number | null) {
      const z = jump.zStart + 1;
      const x = surface.sampleSurface(0, z).centerX;
      const s = surface.sampleSurface(x, z);
      const r = moving(surface, 22);
      r.position = { x, y: s.height, z };
      r.velocity = { x: 0, y: -22 * s.normal.z / s.normal.y, z: 22 };
      while (r.mode === 'ground') ride(r, surface, 1);
      if (lateTicks !== null) {
        ride(r, surface, lateTicks);
        ride(r, surface, 1, { jumpPressed: true });
      }
      return r;
    }
    const passive = rollOff(null);
    ride(passive, surface, 9);
    const coyote = rollOff(8);
    expect(coyote.flipKind).toBe('none');
    expect(coyote.velocity.y - passive.velocity.y).toBeGreaterThan(3);
    // Past the 0.15 s window the press is a flip, not a second pop.
    const late = rollOff(30);
    expect(late.flipKind).not.toBe('none');
  });

  it('adds the mega-kicker pop on takeoff', () => {
    const mega: MegaJump = { zStart: -20, zPeak: 5, zEnd: 30, xOffset: 0, width: 20, height: 4.2, pop: 1.8 };
    const kicker: SurfaceSampler = { ...flat, getMegaJumps: () => [mega] };
    const normal = ride(moving(flat, 12), flat, 1, { jumpPressed: true });
    const popped = ride(moving(kicker, 12), kicker, 1, { jumpPressed: true });
    expect(popped.velocity.y - normal.velocity.y).toBeCloseTo(1.8, 1);
  });

  it('gets up fast on Space during a tumble, with a boost and a 1.5 s shield', () => {
    // Trees stand towards the piste edge, the shield slides the rider back towards the centre.
    const tree: ObstacleCollider = { id: 'fir', kind: 'tree', x: 6, y: -0.22 * 3, z: 3, radius: 0.4, height: 8 };
    const forest = plane(0.22, [tree]);
    const alongTree = () => {
      const r = moving(forest, 12);
      r.position.x = tree.x;
      r.lastSafePos = { ...r.position };
      return r;
    };
    const quick = alongTree();
    for (let i = 0; i < 60 && quick.mode !== 'wipeout'; i++) ride(quick, forest, 1);
    expect(quick.mode).toBe('wipeout');
    ride(quick, forest, 1, { jumpPressed: true });
    let ticks = 1;
    while (quick.mode !== 'ground' && ticks < 400) {
      ride(quick, forest, 1);
      ticks++;
    }
    // 0.3 s minimum tumble + 0.35 s reset instead of 1.3 s + 0.7 s.
    expect(ticks).toBeLessThanOrEqual(80);
    expect(quick.quickUpSeq).toBe(1);
    expect(quick.speed).toBeCloseTo(8, 0);
    expect(quick.protectTimer).toBeGreaterThan(1.4);

    // Recovery moves the rider back to the clear track centre so they don't re-hit the edge tree.
    expect(quick.lastImpact).toBeNull();
    expect(Math.abs(quick.position.x)).toBeLessThan(1);
    // And while the 1.5 s quick-up shield is active, hitting an obstacle ahead glances off safely.
    const centerTree: ObstacleCollider = {
      id: 'mid', kind: 'tree', x: quick.position.x, y: -0.22 * (quick.position.z + 3),
      z: quick.position.z + 3, radius: 0.4, height: 8,
    };
    const shieldedForest = plane(0.22, [centerTree]);
    ride(quick, shieldedForest, 120);
    expect(quick.lastImpact?.kind).toBe('tree');
    expect(quick.position.z).toBeGreaterThan(centerTree.z);
    expect(quick.wipeoutCount).toBe(1);
    expect(quick.mode).toBe('ground');
    ride(quick, shieldedForest, 90);
    expect(quick.protectTimer).toBe(0);

    const slow = alongTree();
    for (let i = 0; i < 60 && slow.mode !== 'wipeout'; i++) ride(slow, forest, 1);
    ride(slow, forest, 80);
    expect(slow.mode).not.toBe('ground');
    ride(slow, forest, 170);
    expect(slow.mode).toBe('ground');
    expect(slow.quickUpSeq).toBe(0);
    expect(slow.protectTimer).toBe(0);
    // Auto-recovery also puts the rider in the clear centre so they ride straight off without crashing again.
    ride(slow, forest, 180);
    expect(slow.wipeoutCount).toBe(1);
    expect(slow.position.z).toBeGreaterThan(tree.z);
  });

  it('prevents riders from passing through solid tunnel walls when steering hard sideways', () => {
    const surface = new TrackSurface(TRACKS.bellevarde);
    const tunnel = TRACKS.bellevarde.tunnels![0]!;
    const zStart = tunnel.zStart + 20;
    const c = surface.sampleSurface(0, zStart);
    const r = moving(surface, 18);
    r.position = { x: c.centerX, y: c.height, z: zStart };
    r.velocity = { x: 14, y: -2, z: 16 };
    for (let i = 0; i < 120; i++) {
      ride(r, surface, 1, { steer: 1 });
      if (!r.inTunnel) continue;
      const cur = surface.sampleSurface(r.position.x, r.position.z);
      expect(Math.abs(r.position.x - cur.centerX)).toBeLessThanOrEqual(cur.trackHalfWidth + 1.6);
    }
  });
});
