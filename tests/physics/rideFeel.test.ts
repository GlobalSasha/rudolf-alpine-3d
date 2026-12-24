import { describe, expect, it } from 'vitest';
import type { GearType, RiderInput, RiderState, SnowType, SurfaceSampler, WeatherState } from '../../src/core/Contracts';
import { TRACKS } from '../../src/data/tracks';
import { createInitialRiderState, stepRiderPhysics } from '../../src/physics/RiderPhysics';
import { TrackSurface } from '../../src/world/Surface';

const dt = 1 / 120;
const GEARS: GearType[] = ['ski', 'snowboard', 'sled', 'saucer'];
const neutral: RiderInput = { steer: 0, tuck: 0, brake: 0, jumpPressed: false, recoverPressed: false };
const calm: WeatherState = {
  kind: 'sun', sunIntensity: 1, snowfall: 0, fogDensity: 0.0001, wind: { x: 0, y: 0, z: 0 },
  sparkleStrength: 1, skyTopHex: 0, skyHorizonHex: 0, sunColorHex: 0, ambientColorHex: 0,
};

function plane(grade = 0, snowType: SnowType = 'packed'): SurfaceSampler {
  const y = 1 / Math.hypot(1, grade);
  return {
    getTrackLength: () => 4000,
    getObstaclesNear: () => [],
    sampleSurface: (x, z) => ({
      height: -grade * z, normal: { x: 0, y, z: grade * y },
      hxx: 0, hxz: 0, hzz: 0, curvature: 0, snowType, distanceToCenter: Math.abs(x),
      trackHalfWidth: 400, centerX: 0, progress: z / 4000,
    }),
  };
}

function moving(surface: SurfaceSampler, speed: number, gear: GearType = 'ski') {
  const r = createInitialRiderState(gear, surface);
  const { x, y, z } = r.heading;
  r.velocity = { x: x * speed, y: y * speed, z: z * speed };
  r.speed = speed;
  return r;
}

function ride(r: RiderState, surface: SurfaceSampler, ticks: number, input: Partial<RiderInput> = {}) {
  for (let i = 0; i < ticks; i++) stepRiderPhysics(r, { ...neutral, ...input }, surface, calm, dt);
  return r;
}

const flat = plane();
const press = { jumpPressed: true };

function flying(lift: number, gear: GearType = 'ski', speed = 14) {
  const r = moving(flat, speed, gear);
  r.mode = 'air';
  r.velocity.y = lift;
  return r;
}

function airTicks(lift: number) {
  const r = flying(lift);
  let ticks = 0;
  while (r.mode === 'air') { ride(r, flat, 1); ticks++; }
  return ticks;
}

describe('jump buffer and coyote time', () => {
  const landing = airTicks(5);

  // The press tick itself counts too, so 16 more ticks to touchdown make 142 ms.
  const WINDOW = 16;

  it.each(GEARS)('keeps a %s jump pressed up to 140 ms early and fires it on touchdown', gear => {
    for (let early = 1; early <= WINDOW; early++) {
      const r = ride(flying(5, gear), flat, landing - early - 1);
      ride(r, flat, 1, press);
      expect(r.flipKind, `${early} ticks early`).toBe('none');
      while (!r.lastLanding) ride(r, flat, 1);
      expect(r.mode).toBe('ground');
      ride(r, flat, 1);
      expect(r.mode, `${early} ticks early`).toBe('air');
      expect(r.velocity.y).toBeGreaterThan(3);
      expect(r.jumpSeq).toBe(1);
      expect(r.wipeoutCount).toBe(0);
    }
  });

  it('never leaves a press between a flip and a hop: every one does exactly one of them', () => {
    for (let early = 1; early <= landing - 12; early++) {
      const r = ride(flying(5), flat, landing - early - 1);
      ride(r, flat, 1, { ...press, flipPressed: true });
      const flipped = r.flipKind !== 'none';
      expect(flipped, `${early} ticks early`).toBe(early > WINDOW);
      ride(r, flat, early + 4);
      expect(r.jumpSeq, `${early} ticks early`).toBe(flipped ? 0 : 1);
    }
  });

  const surface = new TrackSurface(TRACKS.sunnegga);
  const kicker = TRACKS.sunnegga.jumps[0];
  function rampRider() {
    const z = kicker.zStart + 1;
    const { centerX: x } = surface.sampleSurface(0, z);
    const s = surface.sampleSurface(x, z);
    const r = moving(surface, 22);
    r.position = { x, y: s.height, z };
    r.velocity = { x: 0, y: -22 * s.normal.z / s.normal.y, z: 22 };
    return r;
  }
  let lipTicks = 0;
  const passive = rampRider();
  while (passive.mode === 'ground') { ride(passive, surface, 1); lipTicks++; }

  it('holds a press made just before a lip and pops exactly there, on top of the launch', () => {
    for (const early of [4, 8, 12, 15]) {
      const r = ride(rampRider(), surface, lipTicks - early - 1);
      ride(r, surface, 1, press);
      expect(r.mode, `${early} ticks early`).toBe('ground');
      while (r.mode === 'ground') ride(r, surface, 1);
      expect(Math.abs(r.position.z - passive.position.z)).toBeLessThan(0.4);
      expect(r.velocity.y - passive.velocity.y).toBeGreaterThan(3);
      expect(r.jumpSeq).toBe(1);
    }
  });

  it('jumps at once away from a lip and never swallows a press on the ramp', () => {
    const r = ride(moving(plane(0.22), 15), plane(0.22), 1, press);
    expect(r.mode).toBe('air');
    for (let early = 1; early < lipTicks; early++) {
      const ramp = ride(rampRider(), surface, lipTicks - early - 1);
      ride(ramp, surface, 1, press);
      ride(ramp, surface, 17);
      expect(ramp.jumpSeq, `${early} ticks before the lip`).toBe(1);
    }
  });

  it('still pops 110 ms after the lip, even when the press is flagged as a double tap', () => {
    for (const flipPressed of [false, true]) {
      const r = rampRider();
      while (r.mode === 'ground') ride(r, surface, 1);
      ride(r, surface, 12);
      const before = r.velocity.y;
      ride(r, surface, 1, { ...press, flipPressed });
      expect(r.velocity.y - before).toBeGreaterThan(3);
      expect(r.jumpSeq).toBe(1);
      expect(r.flipKind).toBe('none');
    }
  });

  it('flips on a double tap even when both taps come before the lip', () => {
    for (const gap of [8, 10, 12, 18]) {
      for (let first = gap + 1; first <= 30; first++) {
        const r = ride(rampRider(), surface, lipTicks - first - 1);
        ride(r, surface, 1, press);
        ride(r, surface, gap - 1);
        ride(r, surface, 1, { ...press, flipPressed: true });
        ride(r, surface, first - gap + 2);
        expect(r.flipKind, `taps ${first} and ${first - gap} ticks before the lip`).not.toBe('none');
        expect(r.jumpSeq).toBe(1);
      }
    }
  });

  it('forgets a held jump when the town loop takes over instead of firing it seconds later', () => {
    const town = new TrackSurface(TRACKS.starspire);
    const z = town.getLoops()[0].zEntry - 77;
    const { centerX: x } = town.sampleSurface(0, z);
    const snow = town.sampleSurface(x, z);
    const r = moving(town, 24);
    r.mode = 'air';
    // A hand's breadth above the snow, so the press waits for a touchdown that the loop gets to first
    r.position = { x, y: snow.height + 0.07, z };
    r.velocity = { x: 0, y: -24 * snow.normal.z / snow.normal.y, z: 24 };
    ride(r, town, 1, press);
    expect(r.mode).toBe('air');
    while (!r.inLoop) ride(r, town, 1);
    while (r.inLoop) ride(r, town, 1);
    ride(r, town, 30);
    expect(r.mode).toBe('ground');
    expect(r.jumpSeq).toBe(0);
  });
});

describe('carving', () => {
  function turnRate(snow: SnowType, steer: number, gear: GearType = 'ski') {
    const s = plane(0.22, snow);
    const r = ride(moving(s, 20, gear), s, 60, { steer });
    const from = Math.atan2(r.velocity.x, r.velocity.z);
    ride(r, s, 60, { steer });
    return Math.atan2(r.velocity.x, r.velocity.z) - from;
  }

  it('gives each snow its own grip curve', () => {
    for (const gear of ['ski', 'snowboard', 'sled'] as const) {
      expect(turnRate('packed', 1, gear)).toBeGreaterThan(turnRate('powder', 1, gear) * 1.1);
      expect(turnRate('powder', 1, gear)).toBeGreaterThan(turnRate('ice', 1, gear) * 1.5);
    }
    // Groomed snow pays for full lock. On ice the same input overcooks the edge and washes out.
    expect(turnRate('packed', 1)).toBeGreaterThan(turnRate('packed', 0.6) * 1.1);
    expect(turnRate('ice', 0.6)).toBeGreaterThan(turnRate('ice', 1) * 1.08);
  });

  it.each(GEARS)('pumps speed out of a sustained %s carve, most on groomed snow', gear => {
    const boosts = (['packed', 'powder', 'ice'] as const).map(snow => {
      const s = plane(0, snow);
      const r = ride(moving(s, 16, gear), s, 100, { steer: 0.8 });
      expect(r.carveFlow).toBeGreaterThan(0.3);
      expect(r.carveSeq).toBe(0);
      ride(r, s, 60);
      expect(r.carveSeq).toBe(1);
      expect(r.carveFlow).toBe(0);
      return r.carveBoost;
    });
    expect(boosts[0]).toBeGreaterThan(boosts[1]);
    expect(boosts[1]).toBeGreaterThan(boosts[2]);
    expect(boosts[0]).toBeLessThanOrEqual(1.6);
  });

  it('speeds the rider up on level snow after a carve, but not after a tap, a skid or a brake', () => {
    const gain = (controls: Partial<RiderInput>, ticks: number, speed = 16, release: Partial<RiderInput> = {}) => {
      const r = ride(moving(flat, speed), flat, ticks, controls);
      const before = r.speed;
      ride(r, flat, 40, release);
      return { gain: r.speed - before, pumps: r.carveSeq };
    };
    expect(gain({ steer: 0.8 }, 110).gain).toBeGreaterThan(0.35);
    expect(gain({ steer: 1 }, 25).pumps).toBe(0);
    expect(gain({ steer: 1 }, 110, 34).pumps).toBe(0);
    expect(gain({ steer: 0.8 }, 110, 16, { brake: 1 }).gain).toBeLessThan(-2);
  });

  it('rolls from edge to edge faster than it sets one, quickest on skis', () => {
    const switchTicks = (gear: GearType) => {
      const r = ride(moving(flat, 15, gear), flat, 120, { steer: 1 });
      const set = r.edgeAngle;
      let release = 0;
      while (r.edgeAngle > 0) { ride(r, flat, 1, { steer: -1 }); release++; }
      const fresh = moving(flat, 15, gear);
      let edging = 0;
      while (fresh.edgeAngle < set / 2) { ride(fresh, flat, 1, { steer: 1 }); edging++; }
      expect(release, gear).toBeLessThan(edging);
      return release;
    };
    expect(switchTicks('ski')).toBeLessThan(switchTicks('snowboard'));
    expect(switchTicks('snowboard')).toBeLessThan(switchTicks('sled'));
  });
});

describe('landing', () => {
  function drop(impact: number, setup: (r: RiderState) => void = () => {}, gear: GearType = 'ski') {
    const r = moving(flat, 14, gear);
    r.mode = 'air';
    r.position.y = 0.01;
    r.velocity.y = -impact;
    setup(r);
    return ride(r, flat, 1);
  }

  it('sinks into the knees smoothly, peaks at the landing load and rebounds past neutral', () => {
    const r = drop(7);
    const load = r.compression;
    const travel = [r.landingCompression];
    for (let i = 0; i < 90; i++) travel.push(ride(r, flat, 1).landingCompression);
    const peak = Math.max(...travel);
    expect(travel[1]).toBeLessThan(load * 0.35);
    expect(peak).toBeCloseTo(load, 1);
    expect(travel.indexOf(peak) * dt).toBeGreaterThan(0.04);
    expect(travel.indexOf(peak) * dt).toBeLessThan(0.1);
    expect(Math.min(...travel)).toBeLessThan(-0.04);
    expect(Math.abs(travel.at(-1)!)).toBeLessThan(0.01);
  });

  it('squares a slightly crossed landing up with the line of travel and keeps more speed', () => {
    const crossed = (r: RiderState) => { r.heading = { x: Math.sin(0.5), y: 0, z: Math.cos(0.5) }; };
    const r = drop(4, crossed);
    expect(r.mode).toBe('ground');
    expect(Math.atan2(r.heading.x, r.heading.z)).toBeLessThan(0.25);
    expect(Math.abs(r.lateralSkid)).toBeLessThan(3);
    expect(r.yawRate).toBe(0);
    expect(drop(4, q => { q.heading = { x: 1, y: 0, z: 0 }; }).mode).toBe('wipeout');
    // Under fall protection even a backwards landing holds, and must not be turned further away.
    const shielded = drop(4, q => { q.protectTimer = 1; q.heading = { x: Math.sin(2), y: 0, z: Math.cos(2) }; });
    expect(shielded.mode).toBe('ground');
    expect(Math.atan2(shielded.heading.x, shielded.heading.z)).toBeCloseTo(2, 1);
  });

  it('settles a released spin onto the nearest half turn and leaves a sideways one alone', () => {
    const settle = (angle: number) => {
      const r = flying(6);
      ride(r, flat, 12);
      r.airSpinAngle = angle;
      return ride(r, flat, 60).airSpinAngle;
    };
    expect(settle(0.4)).toBeCloseTo(0, 2);
    expect(settle(Math.PI - 0.4)).toBeCloseTo(Math.PI, 2);
    expect(settle(-2 * Math.PI + 0.5)).toBeCloseTo(-2 * Math.PI, 2);
    expect(settle(Math.PI / 2)).toBeCloseTo(Math.PI / 2, 10);
  });

  it('eases a slightly over-rotated flip back upright just above the snow', () => {
    const r = ride(flying(3, 'snowboard'), flat, airTicks(3) - 22);
    r.flipKind = 'backflip';
    r.flipAngle = -(2 * Math.PI + 0.8);
    while (r.mode === 'air') ride(r, flat, 1);
    expect(r.mode).toBe('ground');
    expect(r.lastTrickText).toBe('Бэкфлип! +650');
    expect(r.stompBoost).toBeGreaterThan(0);
  });

  it('forgiving arcade trick landings absorb ~65° spin and ~70° flip off-angles without unfair wipeout', () => {
    const offSpin = drop(4.5, q => { q.airSpinAngle = Math.PI + 1.12; });
    expect(offSpin.mode).toBe('ground');
    expect(offSpin.wipeoutCount).toBe(0);

    const offFlip = drop(4.5, q => { q.flipKind = 'backflip'; q.flipAngle = -(2 * Math.PI - 1.18); });
    expect(offFlip.mode).toBe('ground');
    expect(offFlip.wipeoutCount).toBe(0);
    expect(offFlip.lastTrickText).toBe('Бэкфлип! +650');

    // True 90° sideways slam still catches an edge and crashes.
    expect(drop(5.0, q => { q.airSpinAngle = Math.PI / 2; }).mode).toBe('wipeout');
  });

  it('does not carry the stomp of an earlier trick over to the bridge launch', () => {
    const town = new TrackSurface(TRACKS.starspire);
    const r = createInitialRiderState('ski', town);
    const { centerX: x, height: y } = town.sampleSurface(0, 500);
    Object.assign(r, { position: { x, y, z: 500 }, velocity: { x: 0, y: -4, z: 25 }, speed: 25, stompBoost: 3 });
    while (r.trickSeq === 0) ride(r, town, 1);
    expect(r.lastTrickText).toContain('ПРЫЖОК ЧЕРЕЗ МОСТ');
    expect(r.stompBoost).toBe(0);
  });

  it('reports a stomp only for a straight landing out of big air and pays it back as speed', () => {
    const fall = (lift: number, crossing = 0) => {
      const r = ride(flying(lift), flat, airTicks(lift) - 3);
      if (crossing) r.heading = { x: Math.sin(crossing), y: 0, z: Math.cos(crossing) };
      while (r.mode === 'air') ride(r, flat, 1);
      return r;
    };
    const big = fall(5.4);
    expect(big.lastLanding).toMatchObject({ seq: 1, stomp: true, rail: false });
    expect(big.lastLanding!.airTime).toBeGreaterThan(1);
    expect(big.lastLanding!.impact).toBeGreaterThan(5);
    expect(big.trickSeq).toBe(0);
    const landed = big.speed;
    ride(big, flat, 40);
    expect(big.speed - landed).toBeGreaterThan(0.4);

    const small = fall(3);
    expect(small.lastLanding).toMatchObject({ stomp: false });
    const slower = small.speed;
    expect(ride(small, flat, 40).speed).toBeLessThan(slower);
    const crossed = fall(5.4, 0.7);
    expect(crossed.mode).toBe('ground');
    expect(crossed.lastLanding?.stomp).toBe(false);
  });
});
