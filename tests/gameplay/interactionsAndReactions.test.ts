import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import type { GearType, RiderInput, RiderState, SurfaceSample, SurfaceSampler, TrackFeature, TrackId, WeatherState } from '../../src/core/Contracts';
import { createInitialRiderState, stepRiderPhysics } from '../../src/physics/RiderPhysics';
import { TrackSurface } from '../../src/world/Surface';
import { TRACK_LIST, TRACKS } from '../../src/data/tracks';
import { ScoreSystem } from '../../src/gameplay/ScoreSystem';
import { RUDOLF_SNOWBALL_PILE_POS, SlopeGrinchAmbush, YardSnowballFight } from '../../src/gameplay/SnowballFight';
import { WEATHER_PRESETS } from '../../src/render/WeatherSystem';
import { clearSavedSession, loadSavedSession, saveSession } from '../../src/gameplay/GameSave';
import { ChaletWorld } from '../../src/world/ChaletWorld';
import { buildChaletFestiveDecor } from '../../src/world/ChaletFestiveDecor';
import * as THREE from 'three';
import { MEGA_JUMP_HEIGHT, planMegaJumps, planTrackFeatures, withArcadeFeatures } from '../../src/world/SlopeWorld';

const dt = 1 / 120;
const calmWeather: WeatherState = {
  ...WEATHER_PRESETS.sun,
  wind: { x: 0, y: 0, z: 0 },
};

const neutralInput: RiderInput = {
  steer: 0,
  tuck: 0,
  brake: 0,
  jumpPressed: false,
  flipPressed: false,
  grabHeld: false,
  recoverPressed: false,
};

function flatSurface(slope = 0.22): SurfaceSampler {
  const ny = 1 / Math.hypot(slope, 1);
  const nz = slope * ny;
  return {
    getTrackLength: () => 2000,
    getObstaclesNear: () => [],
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
      progress: Math.max(0, Math.min(1, z / 2000)),
      centerX: 0,
    }),
  };
}

function stepMany(
  r: RiderState,
  surface: SurfaceSampler,
  ticks: number,
  input: Partial<RiderInput> = {},
): RiderState {
  const full = { ...neutralInput, ...input };
  for (let i = 0; i < ticks; i++) {
    stepRiderPhysics(r, i === 0 ? full : { ...full, jumpPressed: false, flipPressed: false, recoverPressed: false }, surface, calmWeather, dt);
  }
  return r;
}

describe('Jump landing stability & carving physics reactions', () => {
  it('absorbs upright big-air landings up to ~11.2 m/s cleanly without unfair wipeout, while real flat slams (>=12 m/s) still crash', () => {
    const flat = flatSurface(0);
    const runLanding = (impact: number, airSpin = 0, sideways = false) => {
      const r = createInitialRiderState('ski', flat);
      r.mode = 'air';
      r.position = { x: 0, y: 0.01, z: 20 };
      r.velocity = { x: 0, y: -impact, z: 16 };
      r.airSpinAngle = airSpin;
      if (sideways) r.heading = { x: 1, y: 0, z: 0 };
      return stepMany(r, flat, 1);
    };

    // Clean straight upright landing at 10.6 m/s (typical big alpine kicker) -> absorbs cleanly!
    const bigClean = runLanding(10.6, 0, false);
    expect(bigClean.mode).toBe('ground');
    expect(bigClean.wipeoutCount).toBe(0);
    expect(bigClean.compression).toBeGreaterThan(0.85);

    // Slight accidental 38° steering drift while airborne -> smoothly recovers instead of wiping out
    const mildDrift = runLanding(6.8, 0.66, false);
    expect(mildDrift.mode).toBe('ground');
    expect(mildDrift.wipeoutCount).toBe(0);

    // True heavy slam (12.2 m/s) -> still crashes
    expect(runLanding(12.2, 0, false).mode).toBe('wipeout');

    // True 90° sideways landing -> still crashes
    expect(runLanding(4.5, 0, true).mode).toBe('wipeout');
    expect(runLanding(5.0, Math.PI / 2, false).mode).toBe('wipeout');
  });

  it.each(['ski', 'snowboard', 'sled', 'saucer'] as GearType[])(
    'high-speed carving on %s produces strong lateral edge/skid response for snow vortices and brakes cleanly to rest',
    (gear) => {
      const slope = flatSurface(0.26);
      const r = createInitialRiderState(gear, slope);
      // Accelerate straight downhill to high speed (> 15 m/s) over ~8 seconds
      stepMany(r, slope, 960, { tuck: 1 });
      expect(r.speed).toBeGreaterThan(15);

      // Carve hard right for 0.7s -> edge/skid (or rim spin + drift on saucer) drives snow vortex emission
      stepMany(r, slope, 84, { steer: 1 });
      if (gear === 'saucer') {
        expect(Math.abs(r.saucerSpinRate ?? 0)).toBeGreaterThan(0.5);
        expect(Math.abs(r.lateralSkid)).toBeGreaterThan(4.5);
      } else {
        expect(Math.abs(r.edgeAngle)).toBeGreaterThan(0.25);
        expect(Math.abs(r.lateralSkid) + Math.abs(r.edgeAngle) * r.speed).toBeGreaterThan(4.5);
      }

      // Brake hard until slowed significantly without reversing
      const preBrakeSpeed = r.speed;
      stepMany(r, slope, 360, { brake: 1 });
      expect(r.speed).toBeLessThan(preBrakeSpeed * 0.65);
      expect(r.velocity.z).toBeGreaterThanOrEqual(-0.01);
    },
  );

  it('runs stable multi-second downhill simulation across all 10 real Alpine tracks × all 4 gears with finite physics', () => {
    const gears: GearType[] = ['ski', 'snowboard', 'sled', 'saucer'];
    for (const track of TRACK_LIST) {
      const surface = new TrackSurface(track);
      for (const gear of gears) {
        const r = createInitialRiderState(gear, surface);
        stepMany(r, surface, 480, { steer: 0.15, tuck: 0.75 });
        expect(Number.isFinite(r.position.x)).toBe(true);
        expect(Number.isFinite(r.position.y)).toBe(true);
        expect(Number.isFinite(r.position.z)).toBe(true);
        expect(Number.isFinite(r.speed)).toBe(true);
        expect(r.position.z).toBeGreaterThan(5);
      }
    }
  });
});

describe('Gift pickups, combo multiplier & leaderboard reactions (ScoreSystem)', () => {
  const memStorage = new Map<string, string>();

  beforeEach(() => {
    memStorage.clear();
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        localStorage: {
          getItem: (k: string) => memStorage.get(k) ?? null,
          setItem: (k: string, v: string) => { memStorage.set(k, v); },
          removeItem: (k: string) => { memStorage.delete(k); },
        },
      },
    });
  });

  afterEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    delete (globalThis as Record<string, unknown>).window;
  });

  it('escalates combo on rapid pickups, resets on timeout or wipeout, and records best scores across tracks', () => {
    const score = new ScoreSystem();
    score.startRun('lauberhorn', 'snowboard', 68);

    const g1 = score.collectGift({ points: 100, golden: false });
    expect(g1.newCombo).toBe(1.0);
    expect(g1.awardedPoints).toBe(100);

    score.update(1.2, 22, true);
    const g2 = score.collectGift({ points: 250, golden: true });
    expect(g2.newCombo).toBe(1.25);
    expect(g2.awardedPoints).toBe(Math.round(250 * 1.25));

    // Trick bonus adds points without resetting combo
    score.addBonusPoints(650);
    expect(score.getSnapshot().combo).toBe(1.25);

    // Wipeout resets combo immediately and increments wipeout counter
    score.onWipeout();
    expect(score.getSnapshot().combo).toBe(1.0);
    expect(score.getSnapshot().wipeouts).toBe(1);

    // Combo window expiry after > 4.5s resets combo back to 1.0
    score.collectGift({ points: 100, golden: false });
    score.collectGift({ points: 100, golden: false });
    expect(score.getSnapshot().combo).toBe(1.25);
    score.update(5.0, 18, true);
    expect(score.getSnapshot().combo).toBe(1.0);

    const outcome = score.finalizeRun();
    expect(outcome.isNewRecord).toBe(true);
    expect(outcome.result.trackId).toBe('lauberhorn');
    expect(outcome.result.gear).toBe('snowboard');
    expect(score.getBestRecord('lauberhorn', 'snowboard')?.bestScore).toBe(outcome.result.score);
    expect(score.getLeaderboard('lauberhorn')).toHaveLength(1);
  });

  it('persists and restores every one of the 10 TrackIds and 4 GearTypes cleanly in GameSave', () => {
    const gears: GearType[] = ['ski', 'snowboard', 'sled', 'saucer'];
    for (let i = 0; i < TRACK_LIST.length; i++) {
      const trackId: TrackId = TRACK_LIST[i].id;
      const gear = gears[i % gears.length];
      saveSession({
        location: i % 2 === 0 ? 'chalet' : 'yard',
        weather: 'sun',
        lastTrackId: trackId,
        lastGear: gear,
        savedAt: 1700000000000 + i,
      });
      const loaded = loadSavedSession();
      expect(loaded).not.toBeNull();
      expect(loaded!.lastTrackId).toBe(trackId);
      expect(loaded!.lastGear).toBe(gear);
    }
    clearSavedSession();
    expect(loadSavedSession()).toBeNull();
  });
});

describe('Friendly Grinch calm yard behavior & snowball hit reactions', () => {
  it('stays calm and NEVER auto-starts fighting when Rudolf walks nearby; only fights after Rudolf initiates', () => {
    const fight = new YardSnowballFight(() => 0);
    const grinchPos = fight.getGrinchPosition();

    // Rudolf walks right past Grinch (5m away) for 4 seconds -> Grinch remains peaceful!
    const nearPos = { x: grinchPos.x - 4.2, y: 0, z: grinchPos.z + 2.5 };
    let sawThrow = false;
    for (let i = 0; i < 240; i++) {
      const ev = fight.update(1 / 60, i / 60, nearPos, false);
      if (ev?.kind === 'grinch_throw' || ev?.kind === 'grinch_hit_player') sawThrow = true;
    }
    expect(fight.isActive()).toBe(false);
    expect(sawThrow).toBe(false);
    expect(fight.getScore()).toEqual({ playerHits: 0, grinchHits: 0 });

    // Rudolf initiates by aiming & throwing a snowball at Grinch -> activates fight & scores a hit!
    const throwOrigin = { x: RUDOLF_SNOWBALL_PILE_POS.x, y: 1.12, z: RUDOLF_SNOWBALL_PILE_POS.z };
    const aimYaw = Math.atan2(grinchPos.x - throwOrigin.x, grinchPos.z - throwOrigin.z);
    expect(fight.throwPlayerSnowball(throwOrigin, aimYaw)).toBe(true);
    expect(fight.isActive()).toBe(true);

    let hitGrinch = false;
    for (let i = 0; i < 120; i++) {
      const ev = fight.update(1 / 60, 4 + i / 60, throwOrigin, false);
      if (ev?.kind === 'player_hit_grinch') {
        hitGrinch = true;
        break;
      }
    }
    expect(hitGrinch).toBe(true);
    expect(fight.getScore().playerHits).toBe(1);

    // Walking far away (> 15m) for > 2.5s politely pauses the fight
    const farPos = { x: -12, y: 0, z: 6 };
    for (let i = 0; i < 200; i++) {
      fight.update(1 / 60, 8 + i / 60, farPos, false);
    }
    expect(fight.isActive()).toBe(false);

    // Entering the chalet immediately pauses an active fight too
    fight.startFight();
    expect(fight.isActive()).toBe(true);
    fight.update(1 / 60, 12, { x: 0, y: 0, z: 0 }, true);
    expect(fight.isActive()).toBe(false);
    fight.dispose();
  });

  it('spawns SlopeGrinchAmbush cleanly on new real tracks without throwing errors', () => {
    for (const id of ['vallee_blanche', 'saslong', 'lauberhorn', 'le_tunnel'] as TrackId[]) {
      const track = TRACKS[id];
      const surface = new TrackSurface(track);
      const ambush = new SlopeGrinchAmbush(surface, track);
      const rider = createInitialRiderState('ski', surface);
      // Update a few frames along the track
      for (let i = 0; i < 20; i++) {
        stepRiderPhysics(rider, neutralInput, surface, calmWeather, 1 / 60);
        ambush.update(1 / 60, i / 60, rider);
      }
      ambush.dispose();
    }
  });
});

describe('Chalet & Yard interactables, stairs, colliders & sunny clarity invariants', () => {
  it('exposes all chalet & yard interactables including snowballs and ski rack, and climbs stairs to 2nd-floor loft', () => {
    const chalet = new ChaletWorld();
    const ids = chalet.getInteractables().map((it) => it.id);
    expect(ids).toEqual(
      expect.arrayContaining(['fireplace', 'sofa', 'cocoa', 'tangerines', 'door_exit', 'door_enter', 'ski_rack', 'snowballs']),
    );

    // Standing beside the snowball pile detects 'snowballs' interactable
    const nearSnowballs = chalet.findNearestInteractable(
      { x: RUDOLF_SNOWBALL_PILE_POS.x, y: 0, z: RUDOLF_SNOWBALL_PILE_POS.z + 0.4 },
      false,
    );
    expect(nearSnowballs?.id).toBe('snowballs');

    // Standing beside SkiRack detects 'ski_rack'
    const nearRack = chalet.findNearestInteractable({ x: 0, y: 0, z: -17.0 }, false);
    expect(nearRack?.id).toBe('ski_rack');

    // Climbing the chalet stairs (X in [5.35..6.85], Z from -0.8 up to -4.6) lifts Y smoothly toward mezzanine height (3.55m)
    const midStair = chalet.clampWalkPosition({ x: 6.1, y: 0.5, z: -2.7 }, true);
    expect(midStair.y).toBeGreaterThan(1.5);
    expect(midStair.y).toBeLessThan(3.55);

    // Fireplace stoking boosts intensity cleanly
    expect(chalet.getFireBoost()).toBe(0);
    chalet.stokeFire();
    expect(chalet.getFireBoost()).toBe(1.0);
    chalet.dispose();
  });

  it('prevents Rudolf from ever getting wedged around the 2nd-floor glowing LED reindeer, planters, or balcony rail', () => {
    const prevDoc = globalThis.document;
    (globalThis as unknown as { document: unknown }).document = {
      createElement: () => ({ width: 256, height: 256, getContext: () => null }),
      createElementNS: () => ({ addEventListener: () => {}, removeEventListener: () => {} }),
    };
    const chalet = new ChaletWorld();
    const dummyRoot = new THREE.Group();
    const loftBoxes = (chalet as unknown as { loftBoxColliders: Array<{ minX: number; maxX: number; minZ: number; maxZ: number }> }).loftBoxColliders;
    const makeTex = () => new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1) as unknown as THREE.CanvasTexture;
    try {
      const decor = buildChaletFestiveDecor(dummyRoot, loftBoxes, makeTex);

      // Push Rudolf directly INTO both glowing LED reindeer from every side, then verify he escapes freely!
      const probes: Array<{ start: { x: number; z: number }; pushTo: { x: number; z: number } }> = [
        { start: { x: -3.5, z: -3.2 }, pushTo: { x: -2.4, z: -3.3 } }, // west side of balcony LED reindeer
        { start: { x: -2.4, z: -4.2 }, pushTo: { x: -2.4, z: -3.2 } }, // north side of balcony LED reindeer
        { start: { x: -1.0, z: -3.1 }, pushTo: { x: -2.0, z: -3.2 } }, // east side of balcony LED reindeer
        { start: { x: -3.4, z: -2.9 }, pushTo: { x: -2.5, z: -2.85 } }, // tight rail corner next to balcony reindeer
        { start: { x: 4.2, z: -4.6 }, pushTo: { x: 4.2, z: -5.5 } },  // south side of stairs LED reindeer
        { start: { x: 5.0, z: -5.4 }, pushTo: { x: 4.2, z: -5.5 } },  // east side of stairs LED reindeer
      ];
      for (const { start, pushTo } of probes) {
        let p = chalet.clampWalkPosition({ x: start.x, y: 3.55, z: start.z }, true);
        for (let i = 0; i < 20; i++) {
          const dx = pushTo.x - p.x;
          const dz = pushTo.z - p.z;
          const len = Math.max(1e-4, Math.hypot(dx, dz));
          p = chalet.clampWalkPosition({ x: p.x + (dx / len) * 0.1, y: 3.55, z: p.z + (dz / len) * 0.1 }, true);
        }
        // Now walk toward the central open loft corridor (-0.5, -4.6) for 45 steps — must always escape freely!
        const trappedStart = { ...p };
        for (let i = 0; i < 45; i++) {
          const dx = -0.5 - p.x;
          const dz = -4.6 - p.z;
          const len = Math.hypot(dx, dz);
          if (len < 0.25) break;
          p = chalet.clampWalkPosition({ x: p.x + (dx / len) * 0.12, y: 3.55, z: p.z + (dz / len) * 0.12 }, true);
        }
        const moved = Math.hypot(p.x - trappedStart.x, p.z - trappedStart.z);
        expect(moved).toBeGreaterThan(0.8);
        expect(p.y).toBeCloseTo(3.55, 1);
      }

      decor.dispose();
    } finally {
      (globalThis as unknown as { document: unknown }).document = prevDoc;
      chalet.dispose();
    }
  });

  it('enforces crisp, fog-free sunny Alpine weather preset invariants', () => {
    expect(WEATHER_PRESETS.sun.snowfall).toBe(0);
    expect(WEATHER_PRESETS.sun.fogDensity).toBeLessThanOrEqual(0.00015);
    expect(WEATHER_PRESETS.sun.sunIntensity).toBe(1.0);
    expect(WEATHER_PRESETS.blizzard.fogDensity).toBeGreaterThan(WEATHER_PRESETS.snow.fogDensity);
    expect(WEATHER_PRESETS.snow.fogDensity).toBeGreaterThan(WEATHER_PRESETS.sun.fogDensity);
  });
});

describe('Arcade turbo gates, bonus slalom & snowmen on the piste', () => {
  const flat = flatSurface(0);
  function withFeatures(features: TrackFeature[]): SurfaceSampler {
    return { ...flat, getFeatures: () => features };
  }
  function feature(kind: TrackFeature['kind'], z: number, x = 0, extra: Partial<TrackFeature> = {}): TrackFeature {
    const sizes: Record<string, [number, number]> = {
      turbo_gate: [3.2, 5], slalom_gate: [1.7, 2.2], snowman: [0.55, 0.55],
    };
    const [radius, height] = sizes[kind] ?? [0.6, 0.6];
    return { id: `${kind}-${z}-${x}`, kind, x, y: 0, z, yaw: 0, radius, height, ...extra };
  }
  function rider(surface: SurfaceSampler, speed = 12, x = 0) {
    const r = createInitialRiderState('ski', surface);
    r.position.x = x;
    r.velocity = { x: 0, y: 0, z: speed };
    r.speed = speed;
    return r;
  }

  it('turbo arch adds +6 m/s, +250 points and its popup exactly once', () => {
    const surface = withFeatures([feature('turbo_gate', 6)]);
    const control = stepMany(rider(flat), flat, 120);
    const r = stepMany(rider(surface), surface, 120);
    expect(r.lastFeature).toMatchObject({ kind: 'turbo_gate', points: 250, text: 'ТУРБО-ВОРОТА! +250', cleared: false });
    expect(r.lastFeature?.seq).toBe(1);
    expect(r.speed - control.speed).toBeCloseTo(6, 0);
    // Flying over the top of the arch earns nothing.
    const high = rider(surface);
    high.mode = 'air';
    high.position.y = 6;
    stepMany(high, surface, 40);
    expect(high.lastFeature).toBeNull();
  });

  it('bonus slalom gates score 150, 200, 250 in a streak and reset after a miss', () => {
    const gates = [feature('slalom_gate', 5), feature('slalom_gate', 12), feature('slalom_gate', 19), feature('slalom_gate', 26, 9), feature('slalom_gate', 33)];
    const surface = withFeatures(gates);
    const r = rider(surface);
    const seen: Array<[number, string | null]> = [];
    for (let i = 0; i < 400; i++) {
      const before = r.lastFeature?.seq;
      stepMany(r, surface, 1);
      if (r.lastFeature && r.lastFeature.seq !== before) seen.push([r.lastFeature.points, r.lastFeature.text]);
    }
    expect(seen).toEqual([
      [150, 'СЛАЛОМ! +150'],
      [200, 'СЛАЛОМ! ×2 +200'],
      [250, 'СЛАЛОМ! ×3 +250'],
      [150, 'СЛАЛОМ! +150'],
    ]);
  });

  it('smashes a snowman into snow on contact without a wipeout, and pays +300 for jumping over one', () => {
    const smashSurface = withFeatures([feature('snowman', 5)]);
    const smash = rider(smashSurface);
    stepMany(smash, smashSurface, 60);
    expect(smash.lastFeature).toMatchObject({ kind: 'snowman', cleared: false, points: 0, text: 'СНЕГОВИК ВДРЕБЕЗГИ!' });
    expect(smash.mode).toBe('ground');
    expect(smash.wipeoutCount).toBe(0);
    expect(smash.speed).toBeLessThan(12 * 0.75);

    const hopSurface = withFeatures([feature('snowman', 5)]);
    const hop = rider(hopSurface);
    hop.mode = 'air';
    hop.position.y = 1.2;
    hop.velocity.y = 2;
    stepMany(hop, hopSurface, 60);
    expect(hop.lastFeature).toMatchObject({ kind: 'snowman', cleared: true, points: 300, text: 'ПРЫЖОК НАД СНЕГОВИКОМ! +300' });
    expect(hop.wipeoutCount).toBe(0);

    // Riding past a snowman at a distance does nothing.
    const wideSurface = withFeatures([feature('snowman', 5, 4)]);
    expect(stepMany(rider(wideSurface), wideSurface, 60).lastFeature).toBeNull();
  });

  it('lays out turbo gates, slalom and snowmen on every track, clear of kickers, tunnels and gifts', () => {
    for (const track of TRACK_LIST) {
      const surface = new TrackSurface(track);
      const gifts = surface.getGifts();
      const features = planTrackFeatures(surface, track, gifts);
      if (track.theme === 'cloud_freeride') {
        expect(features, track.id).toEqual([]);
        continue;
      }
      expect(planTrackFeatures(surface, track, gifts), track.id).toEqual(features);
      expect(new Set(features.map((f) => f.id)).size).toBe(features.length);
      const count = (kind: string) => features.filter((f) => f.kind === kind).length;
      expect(count('turbo_gate'), track.id).toBeGreaterThanOrEqual(1);
      expect(count('slalom_gate'), track.id).toBeGreaterThanOrEqual(3);
      expect(count('snowman'), track.id).toBeGreaterThanOrEqual(2);
      for (const f of features) {
        const s = surface.sampleSurface(f.x, f.z);
        expect(Math.abs(s.distanceToCenter) + f.radius, f.id).toBeLessThan(s.trackHalfWidth);
        expect(f.y).toBeCloseTo(s.height, 5);
        expect(track.jumps.some((j) => f.z > j.zStart - 20 && f.z < j.zEnd + 20), f.id).toBe(false);
        expect((track.tunnels ?? []).some((t) => f.z > t.zStart - 10 && f.z < t.zEnd + 10), f.id).toBe(false);
        if (f.kind === 'snowman') {
          expect(gifts.some((g) => Math.hypot(g.x - f.x, g.z - f.z) < 1.5), f.id).toBe(false);
        }
      }
    }
  });

  it('gives only red/black kickers of 3.5 m+ a mega pop, strongest on black pistes', () => {
    for (const track of TRACK_LIST) {
      const mega = planMegaJumps(track);
      if (track.difficulty === 'Green' || track.difficulty === 'Blue') {
        expect(mega, track.id).toEqual([]);
        continue;
      }
      expect(mega.length, track.id).toBe(track.jumps.filter((j) => j.height >= MEGA_JUMP_HEIGHT).length);
      for (const j of mega) {
        expect(j.pop).toBeGreaterThanOrEqual(track.difficulty === 'Black' ? 1.3 : 0.8);
        expect(j.pop).toBeLessThanOrEqual(2);
      }
    }
    for (const id of ['mausefalle', 'bellevarde', 'aiguille_midi'] as TrackId[]) {
      expect(planMegaJumps(TRACKS[id]).length, id).toBe(TRACKS[id].jumps.length);
    }
  });

  it('rides every track through its arcade physics surface with finite state', () => {
    for (const track of TRACK_LIST) {
      const base = new TrackSurface(track);
      const surface = withArcadeFeatures(base, planTrackFeatures(base, track, base.getGifts()), planMegaJumps(track));
      if (track.theme !== 'cloud_freeride') {
        expect(surface.getFeatures?.().length).toBeGreaterThan(0);
      } else {
        expect(surface.getFeatures?.().length).toBe(0);
      }
      expect(surface.getTunnels?.()).toEqual(base.getTunnels());
      const r = createInitialRiderState('snowboard', surface);
      for (let i = 0; i < 1800; i++) {
        stepRiderPhysics(r, {
          ...neutralInput,
          steer: Math.sin(i / 50) * 0.4, tuck: 1,
          jumpPressed: i % 240 === 0, flipPressed: i % 240 === 30, grabHeld: i % 240 > 40 && i % 240 < 80,
          recoverPressed: false,
        }, surface, calmWeather, dt);
      }
      for (const v of [r.position.x, r.position.y, r.position.z, r.speed, r.velocity.x, r.velocity.y, r.velocity.z]) {
        expect(Number.isFinite(v), track.id).toBe(true);
      }
    }
  });
});
