import { afterEach, describe, expect, it, vi } from 'vitest';
import { InstancedMesh, type Object3D } from 'three';
import type {
  GiftItem, ObstacleCollider, RiderInput, RiderState, SurfaceSampler, TrackFeature, TrackId, WeatherState,
} from '../../src/core/Contracts';
import { AudioEngine } from '../../src/audio/AudioEngine';
import { InputManager } from '../../src/core/Input';
import { TRACK_LIST, TRACKS } from '../../src/data/tracks';
import { createDuelRivalState, finalizeDuelResult, stepDuelRival } from '../../src/gameplay/DuelRival';
import { loadKidsAssist, saveKidsAssist } from '../../src/gameplay/GameSave';
import { GhostSystem } from '../../src/gameplay/GhostSystem';
import { getMedalThresholds, getNearMissMedal } from '../../src/gameplay/Medals';
import { ScoreSystem } from '../../src/gameplay/ScoreSystem';
import { SessionMetrics } from '../../src/gameplay/SessionMetrics';
import { SlopeGrinchAmbush } from '../../src/gameplay/SnowballFight';
import {
  addBoostCharge, createInitialRiderState, setKidsAssist, stepRiderPhysics,
} from '../../src/physics/RiderPhysics';
import { DeliveryPlaza } from '../../src/world/DeliveryPlaza';
import { PenguinSkiSquad } from '../../src/world/PenguinSkiSquad';
import { planMegaJumps, planRails, planTrackFeatures, SlopeWorld, withArcadeFeatures } from '../../src/world/SlopeWorld';
import { TrackSurface } from '../../src/world/Surface';

const dt = 1 / 120;
const neutral: RiderInput = { steer: 0, tuck: 0, brake: 0, jumpPressed: false, recoverPressed: false, boost: false };
const calm: WeatherState = {
  kind: 'sun', sunIntensity: 1, snowfall: 0, fogDensity: 0.001, wind: { x: 0, y: 0, z: 0 },
  sparkleStrength: 1, skyTopHex: 0, skyHorizonHex: 0, sunColorHex: 0, ambientColorHex: 0,
};

function plane(
  { grade = 0, halfWidth = 40, obstacles = [], features = [] }:
  { grade?: number; halfWidth?: number; obstacles?: ObstacleCollider[]; features?: TrackFeature[] } = {},
): SurfaceSampler {
  const y = 1 / Math.hypot(1, grade);
  return {
    getTrackLength: () => 4000,
    getObstaclesNear: (z, radius) => obstacles.filter(o => Math.abs(o.z - z) <= radius),
    getFeatures: () => features,
    sampleSurface: (x, z) => ({
      height: -grade * z, normal: { x: 0, y, z: grade * y },
      hxx: 0, hxz: 0, hzz: 0, curvature: 0, snowType: 'packed', distanceToCenter: Math.abs(x),
      trackHalfWidth: halfWidth, centerX: 0, progress: z / 4000,
    }),
  };
}

function moving(surface: SurfaceSampler, speed: number): RiderState {
  const r = createInitialRiderState('ski', surface);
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
const slope = plane({ grade: 0.22 });

/** Throws the rider into the air and rides until touchdown. `setup` runs just before the snow. */
function hop(r: RiderState, lift: number, setup?: (r: RiderState) => void) {
  r.mode = 'air';
  r.velocity.y = lift;
  while (r.mode === 'air' && !(r.velocity.y < 0 && r.position.y < 0.12)) ride(r, flat, 1);
  setup?.(r);
  while (r.mode === 'air') ride(r, flat, 1);
  return r;
}
const sideways = (r: RiderState) => { r.airSpinAngle = Math.PI / 2; };

const tree = (x: number, z: number, grade = 0): ObstacleCollider =>
  ({ id: `fir-${z}`, kind: 'tree', x, y: -grade * z, z, radius: 0.4, height: 8 });
const block = (kind: 'snowman' | 'ice_block'): TrackFeature =>
  ({ id: kind, kind, x: 0, y: 0, z: 6, yaw: 0, radius: 0.55, height: 0.9 });

function stubStorage() {
  const store = new Map<string, string>();
  const localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  vi.stubGlobal('localStorage', localStorage);
  vi.stubGlobal('window', { localStorage });
  return store;
}
afterEach(() => vi.unstubAllGlobals());

describe('Northern Boost', () => {
  it('lights only from 35% charge, burns longer on a fuller one and resets cleanly', () => {
    const low = moving(slope, 15);
    addBoostCharge(low, 0.34);
    ride(low, slope, 5, { boost: true });
    expect(low).toMatchObject({ boostActive: false, boostCharge: 0.34 });

    for (const [charge, seconds] of [[0.35, 1.985], [1, 2.7]] as const) {
      const r = moving(slope, 15);
      addBoostCharge(r, charge);
      ride(r, slope, 1, { boost: true });
      expect(r).toMatchObject({ boostActive: true, boostCharge: 0 });
      expect(r.boostTimer).toBeCloseTo(seconds, 5);
      ride(r, slope, Math.floor(seconds * 120) - 1);
      expect(r.boostActive).toBe(true);
      ride(r, slope, 3);
      expect(r).toMatchObject({ boostActive: false, boostTimer: 0 });
    }
  });

  it('keeps the charge between 0 and 1', () => {
    const r = moving(flat, 10);
    addBoostCharge(r, 5);
    expect(r.boostCharge).toBe(1);
    addBoostCharge(r, -9);
    expect(r.boostCharge).toBe(0);
  });

  it('adds about 7.5 m/s without a jolt and never pushes past its cap', () => {
    const boosted = (speed: number) => {
      const r = moving(flat, speed);
      addBoostCharge(r, 1);
      let jolt = 0, top = 0;
      for (let i = 0; i < 240; i++) {
        const before = r.speed;
        ride(r, flat, 1, { boost: true });
        jolt = Math.max(jolt, r.speed - before);
        top = Math.max(top, r.speed);
      }
      return { jolt, top };
    };
    expect(boosted(15).top).toBeCloseTo(22.5, 0);
    expect(boosted(15).jolt).toBeLessThan(0.15);
    expect(boosted(35).top).toBeLessThanOrEqual(38);
  });

  it('cannot be lit during a wipeout and goes out in one', () => {
    const r = moving(flat, 15);
    addBoostCharge(r, 1);
    ride(r, flat, 10, { boost: true });
    hop(r, 4, sideways);
    expect(r).toMatchObject({ mode: 'wipeout', boostActive: false, boostTimer: 0 });
    addBoostCharge(r, 1);
    ride(r, flat, 10, { boost: true });
    expect(r).toMatchObject({ mode: 'wipeout', boostActive: false, boostCharge: 1 });
  });

  it('waits out a jump, so nothing burns away in the air', () => {
    const r = moving(flat, 15);
    addBoostCharge(r, 1);
    ride(r, flat, 1, { boost: true });
    const left = r.boostTimer;
    r.mode = 'air';
    r.velocity.y = 4;
    ride(r, flat, 60);
    expect(r).toMatchObject({ mode: 'air', boostActive: true, boostTimer: left });
  });

  it.each(['snowman', 'ice_block'] as const)('smashes through a %s and keeps its speed', kind => {
    const surface = plane({ features: [block(kind)] });
    const r = moving(surface, 18);
    addBoostCharge(r, 1);
    ride(r, surface, 60, { boost: true });
    expect(r.lastFeature).toMatchObject({ kind, cleared: false });
    expect(r.wipeoutCount).toBe(0);
    expect(r.speed).toBeGreaterThan(18);

    const plain = ride(moving(surface, 18), surface, 60);
    if (kind === 'ice_block') expect(plain.mode).toBe('wipeout');
    else expect(plain.speed).toBeLessThan(14);
  });

  it('brushes past a trunk under boost but still crashes square into one', () => {
    const hit = (x: number, boost: boolean) => {
      const surface = plane({ obstacles: [tree(x, 6)] });
      const r = moving(surface, 18);
      if (boost) addBoostCharge(r, 1);
      return ride(r, surface, 60, { boost });
    };
    expect(hit(0.72, true).wipeoutCount).toBe(0);
    expect(hit(0.72, false).wipeoutCount).toBe(1);
    expect(hit(0.05, true).wipeoutCount).toBe(1);
  });

  it('leans gently back to the centre and leaves the steering to the player', () => {
    const drift = (boost: boolean, steer: number) => {
      const r = moving(slope, 18);
      r.position.x = 20;
      if (boost) addBoostCharge(r, 1);
      return ride(r, slope, 120, { boost, steer }).position.x;
    };
    expect(drift(true, 0)).toBeLessThan(drift(false, 0) - 0.5);
    expect(drift(true, 1)).toBeGreaterThan(21);
  });

  it('is charged by a clean trick on top of the stomp, and by leaving a rail', () => {
    const spun = hop(moving(flat, 12), 5.5, r => { r.airSpinAngle = 2 * Math.PI; });
    expect(spun.trickSeq).toBe(1);
    expect(spun.boostCharge).toBeCloseTo(0.32 + 0.22);

    const track = TRACK_LIST.find(t => {
      const s = new TrackSurface(t);
      return planRails(s, t, s.getGifts(), planTrackFeatures(s, t, s.getGifts())).length > 0;
    })!;
    const base = new TrackSurface(track);
    const rails = planRails(base, track, base.getGifts(), planTrackFeatures(base, track, base.getGifts()));
    const surface = withArcadeFeatures(base, [], [], rails);
    const r = moving(surface, 18);
    r.position = { x: rails[0].x, y: base.sampleSurface(rails[0].x, rails[0].zStart - 3).height, z: rails[0].zStart - 3 };
    r.velocity = { x: rails[0].dxDz * 18, y: 0, z: 18 };
    for (let i = 0; i < 600 && !r.trickSeq; i++) ride(r, surface, 1);
    expect(r.lastTrickText).toMatch(/50-50/);
    expect(r.boostCharge).toBeCloseTo(0.24);
  });

  it('stays finite and inside sane speeds on every track, boosting whenever it can', () => {
    for (const track of TRACK_LIST) {
      const base = new TrackSurface(track);
      const features = planTrackFeatures(base, track, base.getGifts());
      const surface = withArcadeFeatures(
        base, features, planMegaJumps(track), planRails(base, track, base.getGifts(), features));
      const r = createInitialRiderState('ski', surface);
      for (let i = 0; i < 120 * 60 && !r.finished; i++) {
        addBoostCharge(r, 0.001);
        const { x, z } = r.position;
        const ahead = surface.sampleSurface(0, z + r.velocity.z * 0.7).centerX;
        const steer = Math.max(-1, Math.min(1, (ahead - x - r.velocity.x * 0.5) / 5));
        ride(r, surface, 1, { boost: true, steer });
        if (r.inTunnel) expect(r.distanceToCenter).toBeLessThan(surface.sampleSurface(x, r.position.z).trackHalfWidth + 2);
      }
      expect(Number.isFinite(r.speed), track.id).toBe(true);
      // The cap plus one turbo gate and the kick of a stomp
      expect(r.maxSpeedReached, track.id).toBeLessThan(50);
      expect(r.position.z, track.id).toBeGreaterThan(track.length * 0.4);
    }
  });

  it('reads Shift and the touch button, and lets go on reset and disable', () => {
    const win = new EventTarget();
    vi.stubGlobal('window', win);
    vi.stubGlobal('document', Object.assign(new EventTarget(), { pointerLockElement: null }));
    const input = new InputManager();
    expect(input.getRiderInput().boost).toBe(false);
    for (const code of ['ShiftLeft', 'ShiftRight']) {
      win.dispatchEvent(Object.assign(new Event('keydown'), { code }));
      expect(input.getRiderInput().boost).toBe(true);
      win.dispatchEvent(Object.assign(new Event('keyup'), { code }));
      expect(input.getRiderInput().boost).toBe(false);
    }
    for (const release of [
      () => input.setTouchBoost(false),
      () => input.resetTouch(),
      () => { input.setEnabled(false); input.setTouchBoost(true); input.setEnabled(true); },
    ]) {
      input.setTouchBoost(true);
      expect(input.getRiderInput().boost).toBe(true);
      release();
      expect(input.getRiderInput().boost).toBe(false);
    }
    input.dispose();
  });
});

describe('Perfect Stomp', () => {
  it('counts clean landings in a row, kicks the rider forward and charges the boost', () => {
    const r = moving(flat, 14);
    let before = 0;
    hop(r, 3, q => { before = Math.hypot(q.velocity.x, q.velocity.z); });
    expect(r.lastLanding).toMatchObject({ perfect: true, stompStreak: 1, stomp: false });
    expect(r).toMatchObject({ stompStreak: 1, lastStompPerfect: true });
    expect(r.speed - before).toBeCloseTo(3, 1);
    expect(r.boostCharge).toBeCloseTo(0.22);
    hop(r, 3);
    expect(r.lastLanding!.stompStreak).toBe(2);
    expect(r.boostCharge).toBeCloseTo(0.44);
  });

  it('hands the kick of a big-air stomp over within a fifth of a second', () => {
    const r = hop(moving(flat, 14), 5.4);
    expect(r.lastLanding).toMatchObject({ perfect: true, stomp: true });
    const landed = r.speed;
    expect(ride(r, flat, 24).speed - landed).toBeGreaterThan(3);
  });

  it('ignores small hops, never kicks past the cap', () => {
    const small = hop(moving(flat, 14), 2);
    expect(small.lastLanding!.airTime).toBeLessThan(0.45);
    expect(small).toMatchObject({ stompStreak: 0, lastStompPerfect: false, boostCharge: 0 });
    expect(hop(moving(flat, 37), 3).speed).toBeLessThanOrEqual(38);
  });

  it('loses the streak on a sloppy landing and on a wipeout', () => {
    const sloppy = hop(moving(flat, 14), 3);
    hop(sloppy, 3, r => { r.airSpinAngle = 1.2; }); // Too far off for the landing assist, not enough to crash
    expect(sloppy).toMatchObject({ mode: 'ground', stompStreak: 0, lastStompPerfect: false });
    expect(sloppy.lastLanding).toMatchObject({ perfect: false, stompStreak: 0 });

    const crashed = hop(moving(flat, 14), 3);
    expect(crashed.stompStreak).toBe(1);
    hop(crashed, 4, sideways);
    expect(crashed).toMatchObject({ mode: 'wipeout', stompStreak: 0, lastStompPerfect: false });
  });

  it('rings one step higher for each stomp, eight at most, and stays silent without Web Audio', () => {
    const audio = new AudioEngine();
    expect(() => audio.playPerfectStomp(3)).not.toThrow();
    const notes: number[] = [];
    const param = () => ({
      setValueAtTime: (v: number) => void notes.push(v), linearRampToValueAtTime: () => {}, exponentialRampToValueAtTime: () => {},
    });
    const node = () => ({
      frequency: param(), gain: { ...param(), setValueAtTime: () => {} },
      connect: (to: unknown) => to, start: () => {}, stop: () => {},
    });
    Object.assign(audio, { ctx: { currentTime: 0, createOscillator: node, createGain: node }, sfxBus: {}, muted: false });
    const pitch = (streak: number) => {
      notes.length = 0;
      audio.playPerfectStomp(streak);
      return notes[0];
    };
    for (let streak = 2; streak <= 8; streak++) expect(pitch(streak)).toBeGreaterThan(pitch(streak - 1));
    expect(pitch(9)).toBe(pitch(8));
    expect(pitch(0)).toBe(pitch(1));
  });
});

describe('Kids Assist', () => {
  const kid = (surface: SurfaceSampler, speed: number) => {
    const r = moving(surface, speed);
    setKidsAssist(r, true);
    return r;
  };

  it('is off by default and survives a reload', () => {
    expect(loadKidsAssist()).toBe(false);
    expect(createInitialRiderState('ski', flat).kidsAssist).toBe(false);
    stubStorage();
    expect(loadKidsAssist()).toBe(false);
    saveKidsAssist(true);
    expect(loadKidsAssist()).toBe(true);
    saveKidsAssist(false);
    expect(loadKidsAssist()).toBe(false);
  });

  it('bounces off trees with a dip in speed instead of a wipeout', () => {
    const forest = plane({ grade: 0.22, obstacles: [tree(0.1, 6, 0.22)] });
    expect(ride(moving(forest, 14), forest, 60).wipeoutCount).toBe(1);
    const r = kid(forest, 14);
    let slowest = Infinity;
    for (let i = 0; i < 240; i++) slowest = Math.min(slowest, ride(r, forest, 1).speed);
    expect(r).toMatchObject({ wipeoutCount: 0, mode: 'ground' });
    expect(r.lastImpact?.kind).toBe('tree');
    expect(slowest).toBeLessThan(12);
    expect(r.position.z).toBeGreaterThan(8);
  });

  it('never gains speed from leaning on obstacles', () => {
    const gate = plane({ grade: 0.22, halfWidth: 10, obstacles: [tree(8, 6, 0.22), tree(9.2, 6.3, 0.22), tree(8.6, 7.4, 0.22)] });
    const r = kid(gate, 10);
    r.position.x = 8.6;
    for (let i = 0; i < 1200; i++) expect(ride(r, gate, 1, { steer: 1 }).speed).toBeLessThan(20);
  });

  it('forgives sideways and upside-down landings', () => {
    for (const wreck of [sideways, (r: RiderState) => { r.flipKind = 'backflip'; r.flipAngle = -Math.PI; }]) {
      expect(hop(moving(flat, 14), 4, wreck).mode).toBe('wipeout');
      expect(hop(kid(flat, 14), 4, wreck)).toMatchObject({ mode: 'ground', wipeoutCount: 0, stompStreak: 0 });
    }
  });

  it('pulls back to the piste only near its edge', () => {
    const piste = plane({ grade: 0.22, halfWidth: 12 });
    const at = (x: number, assisted: boolean, speed = 8) => {
      const r = assisted ? kid(piste, speed) : moving(piste, speed);
      r.position.x = x;
      return ride(r, piste, 240).position.x;
    };
    expect(at(11, true)).toBeLessThan(at(11, false) - 1);
    expect(at(-11, true)).toBeGreaterThan(at(-11, false) + 1);
    expect(at(6, true)).toBe(at(6, false));
    // Even from a standstill off the piste
    expect(at(14, true, 0)).toBeLessThan(13);
  });

  it('lights the boost by itself at 92% on the snow', () => {
    const r = kid(slope, 12);
    addBoostCharge(r, 0.91);
    ride(r, slope, 10);
    expect(r.boostActive).toBe(false);
    addBoostCharge(r, 0.02);
    ride(r, slope, 1);
    expect(r).toMatchObject({ boostActive: true, boostCharge: 0 });
    const grown = moving(slope, 12);
    addBoostCharge(grown, 1);
    expect(ride(grown, slope, 10).boostActive).toBe(false);
  });

  it('brings a child who only ever steers full lock to the finish of any track', () => {
    for (const id of ['sunnegga', 'mausefalle', 'starspire'] as TrackId[]) {
      const base = new TrackSurface(TRACKS[id]);
      const features = planTrackFeatures(base, TRACKS[id], base.getGifts());
      const surface = withArcadeFeatures(base, features, planMegaJumps(TRACKS[id]));
      const r = createInitialRiderState('ski', surface);
      setKidsAssist(r, true);
      for (let i = 0; i < 120 * 300 && !r.finished; i++) ride(r, surface, 1, { steer: Math.sin(i * dt * 0.9) > 0 ? 1 : -1 });
      expect(r, id).toMatchObject({ finished: true, wipeoutCount: 0 });
    }
  });
});

describe('near-miss medal', () => {
  const th = { bronze: 1000, silver: 2000, gold: 4000 };

  it('names the next medal only within 15% of it', () => {
    expect(getNearMissMedal(849, th)).toBeNull();
    expect(getNearMissMedal(850, th)).toEqual({ medal: 'bronze', deficit: 150 });
    expect(getNearMissMedal(999, th)).toEqual({ medal: 'bronze', deficit: 1 });
    expect(getNearMissMedal(1000, th)).toBeNull();
    expect(getNearMissMedal(1700, th)).toEqual({ medal: 'silver', deficit: 300 });
    expect(getNearMissMedal(3399, th)).toBeNull();
    expect(getNearMissMedal(3400, th)).toEqual({ medal: 'gold', deficit: 600 });
    expect(getNearMissMedal(4000, th)).toBeNull();
    expect(getNearMissMedal(9000, th)).toBeNull();
  });

  it('comes with the run result, next to timed telemetry', () => {
    const { bronze } = getMedalThresholds(TRACKS.sunnegga);
    const score = new ScoreSystem();
    const run = (points: number) => {
      score.startRun('sunnegga', 'ski', 1);
      score.update(1, 10, true);
      score.recordTelemetry(0.5, 0.1, 36, -12, true);
      score.addBonusPoints(points);
      return score.finalizeRun().result;
    };
    const close = run(bronze - 50);
    expect(close.nearMissMedal).toEqual({ medal: 'bronze', deficit: 50 });
    expect(close.telemetry).toEqual([{ progress: 0.5, lateral: 0.1, speedKmh: 36, t: 1, y: -12, inAir: true }]);
    expect(run(10).nearMissMedal).toBeNull();
  });
});

describe('ghost rival', () => {
  const track = TRACKS.sunnegga;
  const surface = new TrackSurface(track);
  const { bronze, silver, gold } = getMedalThresholds(track);

  function finishTime(ghost: GhostSystem) {
    let t = 0;
    while (ghost.sampleAt(t, surface)!.z < track.length - 0.02) t += 0.05;
    return t;
  }

  it('paces the next medal, faster for each better one', () => {
    const ghost = new GhostSystem();
    const times = ([[0, 'bronze', 'Бронза'], [bronze, 'silver', 'Серебро'], [silver, 'gold', 'Золото']] as const)
      .map(([best, targetMedal, label]) => {
        ghost.startRun(track, 'ski', surface, best);
        expect(ghost.sampleAt(3, surface)).toMatchObject({ targetMedal, label, inAir: false });
        return finishTime(ghost);
      });
    expect(times[0]).toBeGreaterThan(times[1]);
    expect(times[1]).toBeGreaterThan(times[2]);
    for (const t of times) {
      expect(track.length / t).toBeGreaterThan(12);
      expect(track.length / t).toBeLessThan(28);
    }
  });

  it.each(TRACK_LIST.map(t => t.id))('rides smoothly on the snow and on the piste down %s', id => {
    const piste = new TrackSurface(TRACKS[id]);
    const ghost = new GhostSystem();
    ghost.startRun(TRACKS[id], 'ski', piste, 0);
    let last = ghost.sampleAt(0, piste)!;
    expect(last.z).toBe(0);
    for (let t = dt; last.z < TRACKS[id].length - 0.02; t += dt) {
      const p = ghost.sampleAt(t, piste)!;
      const s = piste.sampleSurface(p.x, p.z);
      expect(p.z).toBeGreaterThanOrEqual(last.z);
      expect(Math.hypot(p.x - last.x, p.z - last.z)).toBeLessThan(40 * dt);
      expect(Math.abs(p.yaw - last.yaw)).toBeLessThan(0.05);
      expect(p.y).toBeCloseTo(s.height, 5);
      expect(Math.abs(p.x - s.centerX)).toBeLessThan(s.trackHalfWidth);
      last = p;
      if (t > 300) throw new Error('never finished');
    }
    expect(ghost.sampleAt(1e4, piste)!.z).toBeCloseTo(TRACKS[id].length, 1);
  });

  /** Rides a recognisable line: 20 m/s, 3 m to the left, one long jump. */
  function record(ghost: GhostSystem, isNewBest: boolean) {
    for (let t = 0; t <= 60.11; t += 1 / 60) {
      const z = t * 20;
      const x = surface.sampleSurface(0, z).centerX - 3;
      const air = t > 10 && t < 12;
      ghost.recordSample(t, { x, y: surface.sampleSurface(x, z).height + (air ? 5 : 0), z }, air);
    }
    ghost.finishRun(gold + 100, isNewBest);
  }

  it('saves a new best and replays it once gold is won, per track and gear', () => {
    const store = stubStorage();
    const ghost = new GhostSystem();
    ghost.startRun(track, 'ski', surface, silver);
    record(ghost, true);
    expect([...store.keys()]).toEqual(['rudolf_alpine_ghost_v1:sunnegga:ski']);
    expect([...store.values()][0].length).toBeLessThan(12000);

    const next = new GhostSystem();
    next.startRun(track, 'ski', surface, gold);
    const pose = next.sampleAt(7.13, surface)!;
    expect(pose).toMatchObject({ label: 'Рекорд', targetMedal: null, inAir: false });
    expect(pose.z).toBeCloseTo(142.6, 1);
    expect(pose.x).toBeCloseTo(surface.sampleSurface(0, pose.z).centerX - 3, 1);
    const jump = next.sampleAt(11, surface)!;
    expect(jump.inAir).toBe(true);
    expect(jump.y - surface.sampleSurface(jump.x, jump.z).height).toBeCloseTo(5, 1);
    expect(next.sampleAt(100, surface)!.z).toBeGreaterThan(track.length);

    // Another gear has no record yet, and below gold the medal pace comes first.
    next.startRun(track, 'sled', surface, gold);
    expect(next.sampleAt(1, surface)).toMatchObject({ label: 'Золото', targetMedal: 'gold' });
    next.startRun(track, 'ski', surface, bronze);
    expect(next.sampleAt(1, surface)!.targetMedal).toBe('silver');
  });

  it('forgets a half-ridden run on reset, saves only records and survives broken storage', () => {
    const store = stubStorage();
    const ghost = new GhostSystem();
    ghost.startRun(track, 'ski', surface, gold);
    record(ghost, false);
    expect(store.size).toBe(0);
    ghost.reset();
    ghost.finishRun(gold, true);
    expect(store.size).toBe(0);
    expect(ghost.sampleAt(0, surface)!.z).toBe(0);
    for (const raw of ['{oops', '7', '{"d":[1,2]}', '{"d":["a",1,1,1,1,1,1,1,1,1]}']) {
      store.set('rudolf_alpine_ghost_v1:sunnegga:ski', raw);
      ghost.startRun(track, 'ski', surface, gold);
      expect(ghost.sampleAt(1, surface)!.label).toBe('Золото');
    }
  });

  it('gives no pose before the first run', () => {
    expect(new GhostSystem().sampleAt(1, surface)).toBeNull();
  });
});

describe('session metrics', () => {
  it('counts without storage', () => {
    vi.stubGlobal('localStorage', undefined);
    const m = new SessionMetrics();
    m.recordRunStart();
    expect(m.getSnapshot()).toMatchObject({ runsStarted: 1, sessionRuns: 1, lastRunWasRestart: false });
    m.recordInstantRestart();
    m.recordRunFinish();
    expect(m.getSnapshot()).toEqual({
      runsStarted: 2, runsFinished: 1, instantRestarts: 1, sessionRuns: 2, lastRunWasRestart: true,
    });
  });

  it('keeps totals between sessions and survives blocked or corrupt storage', () => {
    const store = stubStorage();
    const m = new SessionMetrics();
    m.recordRunStart();
    m.recordInstantRestart();
    expect(new SessionMetrics().getSnapshot()).toEqual({
      runsStarted: 2, runsFinished: 0, instantRestarts: 1, sessionRuns: 0, lastRunWasRestart: false,
    });
    store.set([...store.keys()][0], '{"runsStarted":"many","runsFinished":-2}');
    expect(new SessionMetrics().getSnapshot()).toMatchObject({ runsStarted: 0, runsFinished: 0 });
    const blocked = () => { throw new Error('blocked'); };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked });
    expect(() => new SessionMetrics().recordRunStart()).not.toThrow();
  });
});

describe('instant restart', () => {
  it('mends the finish ribbon and empties the sleigh', () => {
    const plaza = new DeliveryPlaza(8, 0, 0, 0);
    const transforms = () => {
      const all: number[] = [];
      plaza.children.slice(0, 2).forEach((o: Object3D) => all.push(o.rotation.x, o.rotation.y));
      return all;
    };
    const batches = () => plaza.children.filter((o): o is InstancedMesh => o instanceof InstancedMesh);
    const [confetti, wraps, bows] = batches();
    const landed = vi.fn();
    plaza.trigger(5, landed);
    plaza.update(0.8);
    expect(confetti.visible).toBe(true);
    plaza.update(2);
    expect(landed).toHaveBeenCalledTimes(5);
    expect(wraps.count).toBe(15);
    expect(transforms().every(v => v !== 0)).toBe(true);

    plaza.reset();
    expect(transforms()).toEqual([0, 0, 0, 0]);
    expect(confetti.visible).toBe(false);
    expect([wraps.count, bows.count]).toEqual([0, 0]);
    plaza.update(3);
    expect(transforms()).toEqual([0, 0, 0, 0]);
    expect(landed).toHaveBeenCalledTimes(5);

    plaza.trigger(5, landed);
    plaza.update(3);
    expect(landed).toHaveBeenCalledTimes(10);
  });

  it('restores gifts, snowmen, sparks and fireworks without touching the scene graph', () => {
    const track = TRACKS.sunnegga;
    const gifts: GiftItem[] = [{ id: 'g', x: 2, y: 1, z: 40, golden: true, collected: false, points: 300 }];
    const world = new SlopeWorld(new TrackSurface(track), track, gifts, []);
    // The parts of build() that need neither a network nor a canvas
    const parts = world as unknown as Record<string, (...args: unknown[]) => void>;
    parts.buildArcadeFeatures();
    parts.buildFinishArch(null);
    parts.buildGifts(null);
    const state = () => {
      const out: unknown[] = [];
      world.group.traverse(o => {
        out.push(o.id, o.visible, o.name.startsWith('Gift') ? [o.position.x, o.position.z, o.scale.x] : 0);
        if (o instanceof InstancedMesh && /Snowman|Bonus/.test(o.name)) out.push([...o.instanceMatrix.array]);
      });
      return out;
    };
    const fresh = state();

    gifts[0].collected = true;
    world.collectGift('g');
    for (const f of world.features) {
      world.triggerFeature({
        seq: 1, featureId: f.id, kind: f.kind, cleared: false, points: 0, text: null,
        x: f.x, y: f.y, z: f.z, dirX: 0, dirZ: 1, speed: 20,
      });
    }
    world.triggerFinishDelivery(3);
    world.triggerFinishFireworks();
    for (let i = 0; i < 40; i++) world.update(1 / 30, i / 30, undefined, undefined, { x: 0, y: 0, z: 44 });
    expect(state()).not.toEqual(fresh);

    world.resetRun();
    expect(gifts[0].collected).toBe(false);
    // The delivery group is culled by distance on the next update, everything else is back already.
    world.group.getObjectByName('DeliveryPlaza')!.visible = true;
    expect(state()).toEqual(fresh);
    world.dispose();
  });

  it('sends the penguins back to wait and re-arms the ambush', () => {
    const track = TRACKS.sunnegga;
    const surface = new TrackSurface(track);
    const squad = new PenguinSkiSquad(surface, track, () => 0.5);
    const rider = createInitialRiderState('ski', surface);
    squad.forceSpawnAt(200, rider);
    expect(squad.group.visible).toBe(true);
    squad.reset();
    expect(squad.group.visible).toBe(false);
    expect(squad.getPhase()).toBe('waiting');
    expect(squad.update(dt, 0, rider)).toBeNull();
    rider.position = { ...rider.position, z: squad.getTriggerZ() };
    expect(squad.update(dt, 0, rider)?.kind).toBe('entered');
    squad.dispose();

    const ambush = new SlopeGrinchAmbush(surface, track);
    const balls = () => ambush.group.children.filter(o => o.type === 'Mesh' && !(o instanceof InstancedMesh) && o.visible).length;
    const stations = (ambush as unknown as { stations: { z: number; state: number }[] }).stations;
    const target = createInitialRiderState('ski', surface);
    target.position = { ...target.position, z: stations[0].z - 45 };
    for (let i = 0; i < 90 && !balls(); i++) ambush.update(1 / 60, i / 60, target);
    expect(balls()).toBeGreaterThan(0);
    ambush.reset();
    expect(balls()).toBe(0);
    expect(stations.every(s => s.state === 0)).toBe(true);
    ambush.dispose();
  });
});

describe('duel against a boosting player', () => {
  function makeRng(seed: number) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  it.each([['fast', 22.8], ['casual', 16]] as const)('stays close to even for a %s one', (_, pace) => {
    const ids: TrackId[] = ['sunnegga', 'arlberg', 'streif', 'starspire'];
    const surfaces = ids.map(id => new TrackSurface(TRACKS[id]));
    const rng = makeRng(2026);
    const races = 160;
    let wins = 0, bursts = 0;
    for (let race = 0; race < races; race++) {
      const track = TRACKS[ids[race % 4]], surface = surfaces[race % 4], gifts: GiftItem[] = [];
      const duel = createDuelRivalState(track, surface, 0, rng);
      const base = pace + (rng() - 0.5) * 1.4;
      let z = 2, time = 0, extra = 0, burning = false;
      while (z < track.length && time < 180) {
        time += 0.05;
        const boostActive = (time + race * 1.7) % 11 < 2.4;
        extra += ((boostActive ? 6 : 0) - extra) * 0.05 * (boostActive ? 2 : 0.7);
        const { centerX, height } = surface.sampleSurface(0, z);
        z += (base + extra) * 0.05;
        stepDuelRival(duel, 0.05, track, surface, gifts, {
          position: { x: centerX, y: height, z }, speed: base + extra, progress: z / track.length,
          finished: z >= track.length, wipeoutCount: 0, mode: 'ground', boostActive,
        }, rng);
        if (duel.boostTimer > 0 && !burning) bursts++;
        burning = duel.boostTimer > 0;
      }
      if (finalizeDuelResult(duel, time, track.length).winner === 'grinch') wins++;
    }
    expect(bursts / races).toBeGreaterThan(1);
    expect(wins / races).toBeGreaterThanOrEqual(0.4);
    expect(wins / races).toBeLessThanOrEqual(0.6);
  });
});
