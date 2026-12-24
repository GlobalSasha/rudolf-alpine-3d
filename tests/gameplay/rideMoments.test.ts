import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { FenceSegment, ObstacleCollider, RiderState, SurfaceSampler, TrackFeature } from '../../src/core/Contracts';
import { TRACKS } from '../../src/data/tracks';
import { giftNoteHz } from '../../src/audio/AudioEngine';
import { giftReach, NearMissTracker, speedRush, stompPoints, type MovingObstacle } from '../../src/gameplay/RideMoments';
import { ScoreSystem } from '../../src/gameplay/ScoreSystem';
import { SlopeGrinchAmbush } from '../../src/gameplay/SnowballFight';
import { createInitialRiderState } from '../../src/physics/RiderPhysics';
import { SlopeWorld } from '../../src/world/SlopeWorld';
import { TrackSurface } from '../../src/world/Surface';

const FRAME = 1 / 60;
const RIDER = 0.36;

function piste(obstacles: ObstacleCollider[] = [], features: TrackFeature[] = [], fences: FenceSegment[] = []): SurfaceSampler {
  return {
    getTrackLength: () => 2000,
    getObstaclesNear: (z, radius) => obstacles.filter(o => Math.abs(o.z - z) <= radius),
    getFeatures: () => features,
    getFenceSegments: () => fences,
    sampleSurface: (x, z) => ({
      height: 0, normal: { x: 0, y: 1, z: 0 }, hxx: 0, hxz: 0, hzz: 0, curvature: 0, snowType: 'packed',
      distanceToCenter: Math.abs(x), trackHalfWidth: 12, centerX: 0, progress: z / 2000,
    }),
  };
}

const tree = (x: number, z: number, extra: Partial<ObstacleCollider> = {}): ObstacleCollider =>
  ({ id: `tree-${x}-${z}`, kind: 'tree', x, y: 0, z, radius: 0.5, height: 8, ...extra });

/** Glides straight down +Z and returns every near miss reported on the way. */
function glide(surface: SurfaceSampler, options: {
  x?: number; speed?: number; seconds?: number; tracker?: NearMissTracker;
  movers?: (r: RiderState) => MovingObstacle[]; each?: (r: RiderState) => void;
} = {}) {
  const { speed = 20, seconds = 2, tracker = new NearMissTracker() } = options;
  const r = createInitialRiderState('ski', surface);
  r.position.x = options.x ?? 0;
  r.speed = speed;
  const events = [];
  for (let i = 0; i < seconds / FRAME; i++) {
    r.position = { ...r.position, z: r.position.z + speed * FRAME };
    options.each?.(r);
    const event = tracker.update(FRAME, r, surface, options.movers?.(r));
    if (event) events.push({ ...event, atZ: r.position.z });
  }
  return events;
}

describe('near misses', () => {
  it('reports a fast close pass once, on the side the tree went by', () => {
    for (const side of [-1, 1] as const) {
      const events = glide(piste([tree(side * (0.5 + RIDER + 0.6), 15)]));
      expect(events).toHaveLength(1);
      expect(events[0].side).toBe(side);
      expect(events[0].atZ).toBeCloseTo(15, 0);
    }
  });

  it('needs speed, a tight gap and the obstacle at body height', () => {
    const close = 0.5 + RIDER + 0.6;
    expect(glide(piste([tree(close, 15)]), { speed: 9, seconds: 4 })).toEqual([]);
    expect(glide(piste([tree(close + 0.8, 15)]))).toEqual([]);
    expect(glide(piste([tree(close, 15, { kind: 'rock', height: 1 })]), { each: r => { r.position.y = 3; } })).toEqual([]);
    // Clearing a rock by a whisker counts as well.
    expect(glide(piste([tree(0, 15, { kind: 'rock', height: 1 })]), { each: r => { r.position.y = 1.7; } })).toHaveLength(1);
  });

  it('never rewards an actual hit, a shielded slide or a tumble', () => {
    const pine = tree(0.5 + RIDER + 0.05, 15);
    const hit = (r: RiderState) => {
      r.lastImpact = { seq: 1, kind: 'tree', obstacleId: pine.id, x: 0, y: 0, z: 15, dirX: 0, dirZ: 1, speed: 20 };
    };
    expect(glide(piste([pine]), { each: hit })).toEqual([]);
    expect(glide(piste([pine]), { each: r => { r.protectTimer = 1; } })).toEqual([]);
    expect(glide(piste([pine]), { each: r => { r.mode = 'wipeout'; } })).toEqual([]);
    expect(glide(piste([tree(0.2, 15)]))).toEqual([]);
  });

  it('pays each obstacle once a run and leaves a pause between callouts in a dense forest', () => {
    const forest = Array.from({ length: 12 }, (_, i) => tree(1.4, 10 + i * 2));
    const tracker = new NearMissTracker();
    const events = glide(piste(forest), { tracker });
    expect(events.length).toBeGreaterThanOrEqual(2);
    expect(events.length).toBeLessThanOrEqual(4);
    for (let i = 1; i < events.length; i++) expect(events[i].atZ - events[i - 1].atZ).toBeGreaterThan(9.5);

    const single = piste([tree(1.4, 15)]);
    const again = new NearMissTracker();
    expect(glide(single, { tracker: again })).toHaveLength(1);
    expect(glide(single, { tracker: again })).toHaveLength(0);
    again.reset();
    expect(glide(single, { tracker: again })).toHaveLength(1);
  });

  it('counts a snowman that is passed, not one that was smashed or jumped', () => {
    const snowman: TrackFeature = { id: 'snowman', kind: 'snowman', x: 1.4, y: 0, z: 15, yaw: 0, radius: 0.55, height: 0.55 };
    const surface = piste([], [snowman, { ...snowman, id: 'gate', kind: 'turbo_gate', x: 0, z: 20, radius: 3 }]);
    expect(glide(surface)).toHaveLength(1);
    const touched = (r: RiderState) => {
      r.lastFeature = { seq: 1, featureId: 'snowman', kind: 'snowman', cleared: true, points: 300, text: null, x: 0, y: 0, z: 0, dirX: 0, dirZ: 1, speed: 20 };
    };
    expect(glide(surface, { each: touched })).toEqual([]);
  });

  it('rewards brushing along a fence when the rider pulls away, unless the net was touched', () => {
    const fenceX = 12 + 1.35;
    const surface = piste([], [], [{ zStart: 0, zEnd: 200, outerSide: 1, margin: 1.35 }]);
    const drift = (closest: number) => (r: RiderState) => {
      const away = Math.abs(r.position.z - 20) * 0.12;
      r.position.x = fenceX - RIDER - closest - away;
    };
    expect(glide(surface, { each: drift(0.5) })).toMatchObject([{ side: 1 }]);
    expect(glide(surface, { each: drift(-0.1) })).toEqual([]);
    expect(glide(surface, { each: drift(1.4) })).toEqual([]);
  });

  it('judges penguins by their closest approach and forgives a bump', () => {
    const cutter = (closest: number) => (r: RiderState): MovingObstacle[] => [{
      id: 'penguin-0', x: r.position.x + closest + Math.abs(r.position.z - 20) * 0.2, y: 0, z: r.position.z + 0.2, radius: 1.5, halfLength: 0,
    }];
    expect(glide(piste(), { movers: cutter(2) })).toMatchObject([{ side: 1 }]);
    expect(glide(piste(), { movers: cutter(1.2) })).toEqual([]);
    expect(glide(piste(), { movers: cutter(3.5) })).toEqual([]);
  });

  it('knows how close a dodged snowball came', () => {
    const track = TRACKS.lauberhorn;
    const surface = new TrackSurface(track);
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.4);
    const ambush = new SlopeGrinchAmbush(surface, track);
    const r = createInitialRiderState('ski', surface);
    const misses: number[] = [];
    try {
      for (let z = 60, i = 0; z < track.length - 60; z += 22 * FRAME, i++) {
        // Swerve hard so that the led throws go wide.
        const x = surface.sampleSurface(0, z).centerX + 5 * Math.sin(i / 14);
        r.velocity = { x: 5 / 14 * 60 * Math.cos(i / 14), y: 0, z: 22 };
        r.position = { x, y: surface.sampleSurface(x, z).height, z };
        const event = ambush.update(FRAME, i * FRAME, r);
        if (event?.dodged) misses.push(event.missDistance);
      }
    } finally {
      random.mockRestore();
      ambush.dispose();
    }
    expect(misses.length).toBeGreaterThan(0);
    for (const miss of misses) {
      expect(miss).toBeGreaterThanOrEqual(1.05);
      expect(miss).toBeLessThanOrEqual(6.5);
    }
  });
});

describe('gift streaks and rewards', () => {
  it('counts gifts in a row apart from the multiplier and ends the streak with the combo window or a crash', () => {
    const score = new ScoreSystem();
    score.startRun('sunnegga', 'ski', 38);
    const pick = () => score.collectGift({ points: 100, golden: false });
    score.boostCombo(2);
    expect([pick().giftStreak, pick().giftStreak, pick().giftStreak]).toEqual([1, 2, 3]);
    score.update(4.6, 20, true);
    expect(score.getSnapshot()).toMatchObject({ giftStreak: 0, combo: 1 });
    pick();
    pick();
    score.onWipeout();
    expect(pick().giftStreak).toBe(1);
  });

  it('kicks the multiplier for a stomp or near miss, up to the cap, and records the best combo', () => {
    const score = new ScoreSystem();
    score.startRun('sunnegga', 'ski', 38);
    score.boostCombo();
    expect(score.getSnapshot()).toMatchObject({ combo: 1.25, comboTimer: 4.5, bestCombo: 1.25, score: 0 });
    expect(score.collectGift({ points: 100, golden: false }).awardedPoints).toBe(150);
    score.boostCombo(40);
    expect(score.getSnapshot().combo).toBe(5);
  });

  it('lets clean carving stretch a running combo without starting or overfilling one', () => {
    const score = new ScoreSystem();
    score.startRun('sunnegga', 'ski', 38);
    score.sustainCombo(1);
    expect(score.getSnapshot().comboTimer).toBe(0);
    score.boostCombo();
    score.update(3, 20, true);
    score.sustainCombo(1);
    expect(score.getSnapshot().comboTimer).toBeCloseTo(2.5);
    score.sustainCombo(10);
    expect(score.getSnapshot().comboTimer).toBe(4.5);
  });

  it('widens the pickup only for a committed carve at speed, by less than a metre', () => {
    const reach = (speed: number, carveFlow: number) => giftReach({ speed, carveFlow });
    expect(reach(25, 0)).toBe(2.05);
    expect(reach(8, 1)).toBe(2.05);
    expect(reach(25, 1)).toBeCloseTo(2.95);
    expect(reach(16, 0.5)).toBeGreaterThan(2.05);
    expect(reach(16, 0.5)).toBeLessThan(reach(25, 0.5));
  });

  it('draws a collected parcel into a fast rider instead of leaving it in front of the camera', () => {
    const track = TRACKS.sunnegga;
    const world = new SlopeWorld(new TrackSurface(track), track, [
      { id: 'gift', x: 3, y: 0, z: 121, golden: false, points: 100, collected: false },
    ], []);
    // Without the GLB props the game falls back to plain boxes.
    (world as unknown as { buildGifts(props: null): void }).buildGifts(null);
    const root = world.group.getObjectByName('Gift_gift')!;
    world.collectGift('gift');
    for (let i = 1; i <= 17; i++) {
      // The physics hands over a new position object on every step.
      const rider = new THREE.Vector3(1, 0, 120 + 22 * FRAME * i);
      world.update(FRAME, i * FRAME, undefined, undefined, rider);
      if (i > 5) expect(root.position.distanceTo(rider)).toBeLessThan(1.2);
      expect(root.scale.x).toBeLessThanOrEqual(1);
    }
    expect(root.visible).toBe(false);
    world.dispose();
  });

  it('climbs a pentatonic scale with the streak and stays in range', () => {
    const run = Array.from({ length: 14 }, (_, i) => giftNoteHz(i));
    const semitones = run.slice(0, 11).map(hz => Math.round(12 * Math.log2(hz / run[0])));
    expect(semitones).toEqual([0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24]);
    expect(run[13]).toBe(run[10]);
    expect(giftNoteHz(-3)).toBe(run[0]);
  });

  it('pays more for longer air and lights the speed streaks only when it is really fast', () => {
    expect(stompPoints(1)).toBe(150);
    expect(stompPoints(2.2)).toBe(270);
    expect(stompPoints(9)).toBe(350);
    expect(speedRush(20, 0)).toBe(0);
    expect(speedRush(30, 0)).toBeGreaterThan(0.3);
    expect(speedRush(60, 0)).toBe(0.8);
    expect(speedRush(15, 1)).toBeCloseTo(0.9);
  });
});
