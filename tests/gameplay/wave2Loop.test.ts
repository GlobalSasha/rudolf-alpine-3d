import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  GiftItem, ObstacleCollider, PlayerProfile, RiderInput, RiderState, RunModifierId, SurfaceSampler, TrackFeature, WeatherState,
} from '../../src/core/Contracts';
import { AudioEngine } from '../../src/audio/AudioEngine';
import { TRACK_LIST, TRACKS } from '../../src/data/tracks';
import { getAdventCalendarDays, getDailyRunSpec, getTodayKey, MODIFIER_CATALOG } from '../../src/gameplay/DailyRun';
import { GhostSystem, listFamilyGhosts } from '../../src/gameplay/GhostSystem';
import { getMedalThresholds } from '../../src/gameplay/Medals';
import { MAX_PROFILES, PROFILE_STORAGE_KEY, ProfileStore, type StorageAdapter } from '../../src/gameplay/ProfileStore';
import {
  ensureThreeQuests, evaluateRunQuests, getRankInfo, getRunCookies, RANK_TITLES, type RunQuestSummary,
} from '../../src/gameplay/QuestSystem';
import { ScoreSystem } from '../../src/gameplay/ScoreSystem';
import { buyOrEquipHat, buyOrEquipTrail, HATS, TRAILS } from '../../src/gameplay/Wardrobe';
import {
  activateMagnet, activateShield, addBoostCharge, createInitialRiderState, setKidsAssist, setRunModifiers, stepRiderPhysics,
} from '../../src/physics/RiderPhysics';
import {
  planMegaJumps, planRails, planTrackFeatures, planTrackPowerUps, planTrackStars, SlopeWorld,
} from '../../src/world/SlopeWorld';
import { TrackSurface } from '../../src/world/Surface';

const dt = 1 / 120;
const neutral: RiderInput = { steer: 0, tuck: 0, brake: 0, jumpPressed: false, recoverPressed: false, boost: false };
const calm: WeatherState = {
  kind: 'sun', sunIntensity: 1, snowfall: 0, fogDensity: 0.001, wind: { x: 0, y: 0, z: 0 },
  sparkleStrength: 1, skyTopHex: 0, skyHorizonHex: 0, sunColorHex: 0, ambientColorHex: 0,
};

function memory(seed: Record<string, string> = {}) {
  const data = new Map(Object.entries(seed));
  const adapter: StorageAdapter = { getItem: k => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
  return { data, adapter };
}
const makeStore = (seed?: Record<string, string>) => new ProfileStore(memory(seed).adapter);

/** Just enough of IndexedDB for one object store. */
function stubIndexedDB(kept = new Map<string, unknown>()) {
  const later = (run: () => void) => void Promise.resolve().then(run);
  const db = {
    createObjectStore: () => {},
    transaction: () => {
      const tx: Record<string, unknown> = {
        objectStore: () => ({
          get: (k: string) => {
            const request: Record<string, unknown> = {};
            later(() => { request.result = kept.get(k); (request.onsuccess as () => void)(); });
            return request;
          },
          put: (v: unknown, k: string) => { kept.set(k, v); later(() => (tx.oncomplete as () => void)()); },
        }),
      };
      return tx;
    },
  };
  vi.stubGlobal('indexedDB', {
    open: () => {
      const request: Record<string, unknown> = { result: db };
      later(() => { (request.onupgradeneeded as () => void)(); (request.onsuccess as () => void)(); });
      return request;
    },
  });
  return kept;
}
const settle = () => new Promise(resolve => setTimeout(resolve, 5));

afterEach(() => vi.unstubAllGlobals());

const record = {
  bestScore: 9000, bestTimeSeconds: 80, bestCombo: 3, maxSpeedKmh: 90, giftsCollected: 20, totalGifts: 40, updatedAt: 5,
};
/** A straight ride down the middle of Sunnegga, as GhostSystem stores it */
const ghostPayload = (score: number, offset = 0) => {
  const d: number[] = [];
  for (let i = 0; i <= 200; i++) d.push(i * 25, i * 500, offset * 100, 0, 0);
  return { score, d };
};

describe('ProfileStore', () => {
  const v1 = {
    rudolf_alpine_best_records_v1: JSON.stringify({ 'sunnegga:ski': record }),
    rudolf_alpine_leaderboard_v1: JSON.stringify([{ id: 'a', trackId: 'sunnegga', gear: 'ski', score: 9000, timeSeconds: 80 }]),
    'rudolf_alpine_ghost_v1:sunnegga:ski': JSON.stringify(ghostPayload(9000)),
    'rudolf_alpine_ghost_v1:streif:sled': JSON.stringify(ghostPayload(700)),
    'rudolf_alpine_ghost_v1:arlberg:ski': '{broken',
  };

  it('moves the v1 saves into the first profile and leaves the old keys alone', () => {
    const { data, adapter } = memory(v1);
    const store = new ProfileStore(adapter);
    expect(store.getActiveProfile()).toMatchObject({ id: 'default', name: 'Рудольф', avatar: '🦌', cookies: 0 });
    expect(store.wasMigratedFromV1()).toBe(true);
    expect(store.getRecords()).toEqual({ 'sunnegga:ski': record });
    expect(store.getLeaderboard()).toHaveLength(1);
    expect(store.listGhostKeys().sort()).toEqual(['streif:sled', 'sunnegga:ski']);
    expect(store.getGhost('sunnegga:ski')).toEqual(ghostPayload(9000));

    store.addCookies(5);
    for (const [key, value] of Object.entries(v1)) expect(data.get(key)).toBe(value);
    // From now on v2 is what counts.
    data.set('rudolf_alpine_best_records_v1', '{}');
    const again = new ProfileStore(adapter);
    expect(again.getRecords()).toEqual({ 'sunnegga:ski': record });
    expect(again.getActiveProfile().cookies).toBe(5);
  });

  it('starts clean without old saves and with three quests', () => {
    const store = makeStore();
    expect(store.wasMigratedFromV1()).toBe(false);
    expect(store.getActiveProfile().activeQuests).toHaveLength(3);
    expect(store.getTotalStars()).toBe(0);
  });

  it('holds four profiles, and the last one cannot be deleted', () => {
    const store = makeStore();
    expect(store.createProfile('   ')).toBeNull();
    const made = ['Маша', ' Петя ', 'Бабушка'].map(name => store.createProfile(name, '🐻')!);
    expect(made.map(p => p.name)).toEqual(['Маша', 'Петя', 'Бабушка']);
    expect(new Set(store.listProfiles().map(p => p.id)).size).toBe(MAX_PROFILES);
    expect(store.createProfile('Пятый')).toBeNull();
    expect(made.every(p => p.activeQuests.length === 3)).toBe(true);

    expect(store.renameProfile(made[0].id, 'Мария')).toBe(true);
    expect(store.renameProfile(made[0].id, ' ')).toBe(false);
    expect(store.getProfile(made[0].id)!.name).toBe('Мария');
    expect(store.setActiveProfile('nobody')).toBe(false);
    expect(store.setActiveProfile(made[1].id)).toBe(true);

    expect(store.deleteProfile('nobody')).toBe(false);
    expect(store.deleteProfile(made[1].id)).toBe(true);
    expect(store.getActiveProfile().id).toBe('default');
    expect(store.deleteProfile('default')).toBe(true);
    expect(store.deleteProfile(made[0].id)).toBe(true);
    expect(store.deleteProfile(made[2].id)).toBe(false);
    expect(store.listProfiles()).toHaveLength(1);
  });

  it('keeps cookies, stars, clothes, stickers, records and ghosts of each profile apart, also after a reload', () => {
    const { adapter } = memory();
    const store = new ProfileStore(adapter);
    const masha = store.createProfile('Маша')!;
    store.addCookies(100);
    buyOrEquipHat(store, 'santa_gold');
    expect(store.markStarCollected('streif', 1)).toBe(true);
    expect(store.markStarCollected('streif', 1)).toBe(false);
    expect(store.recordAdventSticker('2026-12-25')).toBe(true);
    expect(store.recordAdventSticker('2026-12-25')).toBe(false);
    expect(store.recordAdventSticker('вчера')).toBe(false);
    store.saveRecords({ 'sunnegga:ski': record });
    store.saveGhost('sunnegga:ski', ghostPayload(1));

    store.setActiveProfile(masha.id);
    expect(store.getActiveProfile()).toMatchObject({ cookies: 0, equippedHat: 'classic', adventStickers: [] });
    expect([store.getTotalStars(), store.getRecords(), store.getGhost('sunnegga:ski')]).toEqual([0, {}, null]);
    expect(store.spendCookies(1)).toBe(false);

    const again = new ProfileStore(adapter);
    expect(again.getActiveProfile().id).toBe(masha.id);
    again.setActiveProfile('default');
    expect(again.getActiveProfile()).toMatchObject({ cookies: 40, equippedHat: 'santa_gold', adventStickers: ['2026-12-25'] });
    expect(again.getTrackStars('streif')).toEqual([false, true, false]);
    expect(again.getTotalStars()).toBe(1);
    expect(again.listGhostKeys()).toEqual(['sunnegga:ski']);
  });

  it('hands out copies and reports every change once', () => {
    const store = makeStore();
    store.getActiveProfile().cookies = 999;
    expect(store.getActiveProfile().cookies).toBe(0);
    const heard = vi.fn();
    const stop = store.onChange(heard);
    store.updateProfile(p => { p.cookies = 7; p.name = 'Ру'; });
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    store.addCookies(1);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('survives broken, blocked and missing storage', async () => {
    for (const raw of ['{oops', '7', '{"version":2,"profiles":[]}', '{"version":9,"profiles":[{"id":"x"}]}']) {
      expect(makeStore({ [PROFILE_STORAGE_KEY]: raw }).getActiveProfile().id).toBe('default');
    }
    const patched = makeStore({ [PROFILE_STORAGE_KEY]: '{"version":2,"profiles":[{"id":"x","cookies":"много","stars":7}]}' });
    expect(patched.getActiveProfile()).toMatchObject({ id: 'x', cookies: 0, stars: {}, equippedHat: 'classic' });

    const blocked = () => { throw new Error('blocked'); };
    const store = new ProfileStore({ getItem: blocked, setItem: blocked });
    expect(store.addCookies(3)).toBe(3);
    vi.stubGlobal('indexedDB', undefined);
    await expect(store.hydrateFromIndexedDB()).resolves.toBe(false);
    vi.stubGlobal('indexedDB', { open: blocked });
    await expect(makeStore().hydrateFromIndexedDB()).resolves.toBe(false);
  });

  it('comes back from IndexedDB when localStorage is wiped, without overwriting the copy first', async () => {
    const kept = stubIndexedDB();
    const first = makeStore();
    expect(await first.hydrateFromIndexedDB()).toBe(false);
    first.addCookies(77);
    await settle();
    expect(kept.size).toBe(1);

    const { data, adapter } = memory();
    const store = new ProfileStore(adapter);
    const heard = vi.fn();
    store.onChange(heard);
    expect(store.getActiveProfile().cookies).toBe(0);
    expect(await store.hydrateFromIndexedDB()).toBe(true);
    expect(store.getActiveProfile().cookies).toBe(77);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(data.has(PROFILE_STORAGE_KEY)).toBe(true);
    // With a save of its own the browser's copy is only a backup.
    expect(await new ProfileStore(adapter).hydrateFromIndexedDB()).toBe(false);
  });
});

describe('ScoreSystem with profiles', () => {
  const run = (score: ScoreSystem, points: number) => {
    score.startRun('sunnegga', 'ski', 1);
    score.addBonusPoints(points);
    return score.finalizeRun();
  };

  it('follows the active profile and clears only its own table', () => {
    const store = makeStore();
    const masha = store.createProfile('Маша')!;
    const score = new ScoreSystem();
    score.setProfileStore(store);
    run(score, 500);
    store.setActiveProfile(masha.id);
    score.reloadFromProfile();
    expect(score.getBestScore('sunnegga')).toBe(0);
    expect(run(score, 300).isNewRecord).toBe(true);
    score.clearLeaderboard();
    expect(score.getLeaderboard()).toEqual([]);
    store.setActiveProfile('default');
    score.reloadFromProfile();
    expect(score.getBestScore('sunnegga')).toBe(500);
    expect(score.getLeaderboard()).toHaveLength(1);
    score.setProfileStore(null);
    expect(score.getBestScore('sunnegga')).toBe(0);
  });

  it('multiplies gifts and tricks, keeps within 1..4 and forgets it on the next start', () => {
    const score = new ScoreSystem();
    const earn = (mult?: number) => {
      score.startRun('sunnegga', 'ski', 1);
      if (mult !== undefined) score.setScoreMultiplier(mult);
      score.collectGift({ points: 100, golden: false });
      score.addTrickPoints(50);
      score.addBonusPoints(10);
      return score.getSnapshot().score;
    };
    expect([earn(), earn(2), earn(99), earn(0), earn(NaN), earn()]).toEqual([160, 310, 610, 160, 160, 160]);
  });
});

function plan(track: (typeof TRACK_LIST)[number]) {
  const surface = new TrackSurface(track);
  const features = planTrackFeatures(surface, track, surface.getGifts());
  const rails = planRails(surface, track, surface.getGifts(), features);
  return {
    surface,
    stars: planTrackStars(surface, track, rails, planMegaJumps(track), features),
    powerUps: planTrackPowerUps(surface, track, features),
  };
}

describe('stars and power-ups on the piste', () => {
  function expectReachable(surface: TrackSurface, item: { id: string; x: number; y: number; z: number }) {
    expect([item.x, item.y, item.z].every(Number.isFinite), item.id).toBe(true);
    const s = surface.sampleSurface(item.x, item.z);
    expect(Math.abs(item.x - s.centerX), item.id).toBeLessThanOrEqual(s.trackHalfWidth * 0.72);
    expect(item.y - s.height, item.id).toBeGreaterThan(0.5);
    expect(item.y - s.height, item.id).toBeLessThan(3.6);
    for (const o of surface.getObstaclesNear(item.z, 6)) {
      expect(Math.hypot(o.x - item.x, o.z - item.z), `${item.id} by ${o.id}`).toBeGreaterThanOrEqual(o.radius + 2.2);
    }
  }

  it.each(TRACK_LIST.map(t => [t.id, t] as const))('fit %s', (_, track) => {
    const { surface, stars, powerUps } = plan(track);
    expect(stars.map(s => s.index)).toEqual([0, 1, 2]);
    expect(powerUps.map(p => p.kind)).toEqual(['magnet', 'shield', 'magnet', 'shield']);
    [...stars, ...powerUps].forEach(item => expectReachable(surface, item));
    [0.28, 0.58, 0.82].forEach((share, i) => expect(Math.abs(stars[i].z / track.length - share)).toBeLessThan(0.065));
    [0.18, 0.4, 0.64, 0.85].forEach((share, i) => expect(Math.abs(powerUps[i].z / track.length - share)).toBeLessThan(0.06));
    for (const s of stars) for (const p of powerUps) expect(Math.hypot(s.x - p.x, s.z - p.z)).toBeGreaterThan(3);
    // The same every time
    expect(plan(track)).toMatchObject({ stars, powerUps });
  });

  it('make 48 stars with ids of their own', () => {
    const ids = TRACK_LIST.flatMap(t => plan(t).stars.map(s => s.id));
    expect(ids).toHaveLength(48);
    expect(new Set(ids).size).toBe(48);
  });
});

describe('SlopeWorld pick-ups', () => {
  function build() {
    const track = TRACKS.sunnegga;
    const gifts: GiftItem[] = [{ id: 'g', x: 2, y: 1, z: 40, golden: false, collected: false, points: 100 }];
    const world = new SlopeWorld(new TrackSurface(track), track, gifts, []);
    const parts = world as unknown as Record<string, (...args: unknown[]) => void>;
    parts.buildGifts(null);
    parts.buildPickups();
    return { world, gifts };
  }

  it('come back on a restart in the same objects', () => {
    const { world } = build();
    const state = () => world.group.children
      .filter(o => /^(Star|PowerUp)_/.test(o.name)).map(o => [o.id, o.visible, o.position.y, o.scale.x]);
    const fresh = state();
    expect(fresh).toHaveLength(7);
    world.stars.forEach(s => world.collectStar(s.id));
    world.powerUps.forEach(p => world.collectPowerUp(p.id));
    for (let i = 1; i <= 20; i++) world.update(1 / 30, i / 30);
    expect(state().every(([, visible]) => visible === false)).toBe(true);
    world.resetRun();
    expect(state()).toEqual(fresh);
    expect(world.stars.some(s => s.collectedThisRun) || world.powerUps.some(p => p.collected)).toBe(false);
    world.syncOwnedStars([true, false, true]);
    expect(world.stars.map(s => s.alreadyOwned)).toEqual([true, false, true]);
    world.dispose();
  });

  it('pulls a gift in behind a fast rider without moving the gift itself', () => {
    const { world, gifts } = build();
    const rider = { x: 9, y: 1.5, z: 38 };
    let gap = Infinity;
    for (let i = 0; i < 90; i++) {
      rider.z += 38 / 60;
      const at = world.pullGiftToward('g', rider, 1 / 60)!;
      world.update(1 / 60, i / 60, undefined, undefined, rider);
      gap = Math.hypot(at.x - rider.x, at.y - rider.y, at.z - rider.z);
    }
    expect(gap).toBeLessThan(2.2);
    expect(gifts[0]).toMatchObject({ x: 2, y: 1, z: 40 });
    world.collectGift('g');
    expect(world.pullGiftToward('g', rider, 1 / 60)).toBeNull();
    expect(world.pullGiftToward('none', rider, 1 / 60)).toBeNull();
    world.resetRun();
    const visual = world.group.getObjectByName('Gift_g')!;
    expect([visual.position.x, visual.position.z, visual.visible]).toEqual([2, 40, true]);
    world.dispose();
  });
});

function plane(
  { grade = 0, halfWidth = 40, obstacles = [], features = [], fence = false }:
  { grade?: number; halfWidth?: number; obstacles?: ObstacleCollider[]; features?: TrackFeature[]; fence?: boolean } = {},
): SurfaceSampler {
  const y = 1 / Math.hypot(1, grade);
  return {
    getTrackLength: () => 4000,
    getObstaclesNear: (z, radius) => obstacles.filter(o => Math.abs(o.z - z) <= radius),
    getFeatures: () => features,
    getFenceSegments: () => (fence ? [{ zStart: -10, zEnd: 4000, outerSide: 1, margin: 1.35 }] : []),
    sampleSurface: (x, z) => ({
      height: -grade * z, normal: { x: 0, y, z: grade * y },
      hxx: 0, hxz: 0, hzz: 0, curvature: 0, snowType: 'packed', distanceToCenter: x,
      trackHalfWidth: halfWidth, centerX: 0, progress: z / 4000,
    }),
  };
}

const flat = plane();

function moving(surface: SurfaceSampler, speed: number, mods: RunModifierId[] = []): RiderState {
  const r = createInitialRiderState('ski', surface);
  const { x, y, z } = r.heading;
  r.velocity = { x: x * speed, y: y * speed, z: z * speed };
  r.speed = speed;
  setRunModifiers(r, mods);
  return r;
}

function ride(r: RiderState, surface: SurfaceSampler, ticks: number, input: Partial<RiderInput> = {}) {
  for (let i = 0; i < ticks; i++) stepRiderPhysics(r, { ...neutral, ...input }, surface, calm, dt);
  return r;
}

const rock = (x: number, z: number, radius = 0.4): ObstacleCollider =>
  ({ id: `rock-${z}`, kind: 'rock', x, y: 0, z, radius, height: 8 });

describe('Snow Shield', () => {
  /** Rides until the shield breaks and checks that nothing worse happens. */
  function expectSaved(r: RiderState, surface: SurfaceSampler, input: Partial<RiderInput> = {}) {
    const speed = r.speed;
    for (let i = 0; i < 480 && !r.shieldBreakSeq; i++) ride(r, surface, 1, input);
    expect(r).toMatchObject({ shieldCharges: 0, shieldBreakSeq: 1, wipeoutCount: 0 });
    expect(r.mode).not.toBe('wipeout');
    expect(r.protectTimer).toBeGreaterThan(1.4);
    expect(r.speed).toBeGreaterThan(speed * 0.6);
    ride(r, surface, 120);
    expect(r.wipeoutCount).toBe(0);
    expect(r.speed).toBeGreaterThan(speed * 0.4);
  }

  it.each([[0, 0.4], [0.3, 0.4], [-0.5, 1.4], [0, 4]])('takes a rock %f m off the line, %f m wide', (x, radius) => {
    const surface = plane({ obstacles: [rock(x, 12, radius)] });
    const r = moving(surface, 18);
    activateShield(r);
    expectSaved(r, surface);
    expect(moving(surface, 18).shieldCharges).toBe(0);
    expect(ride(moving(surface, 18), surface, 120).wipeoutCount).toBe(1);
  });

  it('is spent by the first rock, the second one knocks the rider over', () => {
    const surface = plane({ grade: 0.15, obstacles: [6, 80].flatMap(z => [-2, -1, 0, 1, 2].map(x => (
      { ...rock(x, z), id: `r${x}:${z}`, y: -0.15 * z - 2, height: 12 }))) });
    const r = moving(surface, 18);
    activateShield(r);
    activateShield(r);
    expect(r.shieldCharges).toBe(1);
    ride(r, surface, 60);
    expect(r).toMatchObject({ shieldCharges: 0, shieldBreakSeq: 1, wipeoutCount: 0 });
    r.protectTimer = 0;
    r.position = { x: 0, y: -0.15 * 74, z: 74 };
    r.velocity = { x: 0, y: -2.6, z: 17.5 };
    ride(r, surface, 60);
    expect(r).toMatchObject({ shieldBreakSeq: 1, wipeoutCount: 1 });
  });

  it('puts the rider on their feet after a crooked landing', () => {
    const crash = (shield: boolean) => {
      const r = moving(flat, 14);
      if (shield) activateShield(r);
      r.mode = 'air';
      r.velocity.y = 4;
      while (r.mode === 'air' && !(r.velocity.y < 0 && r.position.y < 0.12)) ride(r, flat, 1);
      r.airSpinAngle = Math.PI / 2;
      while (r.mode === 'air') ride(r, flat, 1);
      return r;
    };
    expect(crash(false).mode).toBe('wipeout');
    const saved = crash(true);
    expect(saved).toMatchObject({ mode: 'ground', shieldBreakSeq: 1, stompStreak: 0, trickSeq: 0 });
    expect(saved.speed).toBeGreaterThan(14 * 0.65);
  });

  it('breaks through an ice block', () => {
    const surface = plane({ features: [{ id: 'ice', kind: 'ice_block', x: 0, y: 0, z: 6, yaw: 0, radius: 0.55, height: 0.9 }] });
    const r = moving(surface, 18);
    activateShield(r);
    expectSaved(r, surface);
  });

  it('throws the rider back from the safety net', () => {
    const surface = plane({ halfWidth: 10, fence: true });
    const into = (shield: boolean) => {
      const r = moving(surface, 16);
      r.position.x = 8;
      r.velocity = { x: 11, y: 0, z: 11.6 };
      r.heading = { x: 0.69, y: 0, z: 0.72 };
      if (shield) activateShield(r);
      return r;
    };
    expect(ride(into(false), surface, 240).wipeoutCount).toBe(1);
    const r = into(true);
    expectSaved(r, surface);
    expect(r.position.x).toBeLessThan(11.35);
  });

  it('is left alone by kids assist, which needs no shield', () => {
    const surface = plane({ obstacles: [rock(0.1, 6)] });
    const r = moving(surface, 14);
    setKidsAssist(r, true);
    activateShield(r);
    expect(ride(r, surface, 120)).toMatchObject({ shieldCharges: 1, shieldBreakSeq: 0, wipeoutCount: 0 });
  });
});

describe('run modifiers', () => {
  it('big_air: jumps clearly higher and longer', () => {
    const jump = (mods: RunModifierId[]) => {
      const r = ride(moving(flat, 14, mods), flat, 1, { jumpPressed: true });
      let top = 0, ticks = 0;
      while (r.mode === 'air' && ticks++ < 600) top = Math.max(top, ride(r, flat, 1).position.y);
      expect(r.wipeoutCount).toBe(0);
      return { top, ticks };
    };
    const plain = jump([]), high = jump(['big_air']);
    expect(high.top / plain.top).toBeGreaterThan(1.7);
    expect(high.ticks / plain.ticks).toBeGreaterThan(1.35);
  });

  it('magnet: a pick-up runs out after 8 s, the bag never does', () => {
    const picked = moving(flat, 10);
    activateMagnet(picked);
    ride(picked, flat, 7.9 * 120);
    expect(picked.magnetTimer).toBeCloseTo(0.1, 1);
    expect(ride(picked, flat, 30).magnetTimer).toBe(0);

    const bag = moving(flat, 10, ['magnet_bag']);
    expect(bag.magnetTimer).toBeGreaterThanOrEqual(1);
    activateMagnet(bag, 2);
    expect(ride(bag, flat, 600).magnetTimer).toBe(1);
  });

  it('turbo_charge: fills faster, burns longer and does not drain faster', () => {
    const r = moving(flat, 15, ['turbo_charge']);
    addBoostCharge(r, 0.25);
    expect(r.boostCharge).toBeCloseTo(0.4);
    addBoostCharge(r, -0.1);
    expect(r.boostCharge).toBeCloseTo(0.3);
    addBoostCharge(r, 1);
    ride(r, flat, 1, { boost: true });
    expect(r.boostTimer).toBeCloseTo(2.7 * 1.25, 5);
  });

  it('shield_scarf: gives a shield at the start and a new one 25 s after it breaks', () => {
    const r = moving(flat, 10, ['shield_scarf']);
    expect(r.shieldCharges).toBe(1);
    ride(r, flat, 30 * 120);
    r.shieldCharges = 0;
    ride(r, flat, 24.9 * 120);
    expect(r.shieldCharges).toBe(0);
    ride(r, flat, 30);
    expect(r.shieldCharges).toBe(1);
  });

  it('feather_turn: carves tighter and pays more for it', () => {
    const slope = plane({ grade: 0.22 });
    const carve = (mods: RunModifierId[]) => {
      const r = ride(moving(slope, 16, mods), slope, 90, { steer: 1 });
      const { x } = r.position;
      return { x, boost: ride(r, slope, 60, { steer: -1 }).carveBoost };
    };
    const plain = carve([]), light = carve(['feather_turn']);
    expect(light.x).toBeGreaterThan(plain.x * 1.05);
    expect(light.boost).toBeGreaterThan(plain.boost);
  });
});

describe('DailyRun', () => {
  const dates = Array.from({ length: 366 }, (_, i) => getTodayKey(new Date(2026, 0, 1 + i, 12)));

  it('is the same all day and has two different modifiers', () => {
    const tracks = new Set<string>(), gears = new Set<string>(), mods = new Set<string>();
    for (const key of dates) {
      const spec = getDailyRunSpec(key);
      expect(getDailyRunSpec(key)).toEqual(spec);
      expect(TRACKS[spec.trackId]).toBeDefined();
      expect(spec.modifiers).toHaveLength(2);
      expect(spec.modifiers[0]).not.toBe(spec.modifiers[1]);
      expect(spec.stickerEmoji).toBeTruthy();
      tracks.add(spec.trackId);
      gears.add(spec.gear);
      spec.modifiers.forEach(m => mods.add(m));
    }
    expect([tracks.size, gears.size, mods.size]).toEqual([TRACK_LIST.length, 4, MODIFIER_CATALOG.length]);
    expect(getTodayKey(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });

  it('shows 24 days up to today, and a missed day costs nothing', () => {
    const days = getAdventCalendarDays(['2026-12-20', '2026-12-26', '2025-12-26'], new Date(2026, 11, 26, 0, 5));
    expect(days).toHaveLength(24);
    expect(new Set(days.map(d => d.dateKey)).size).toBe(24);
    expect(days[0].dateKey).toBe('2026-12-03');
    expect(days[23]).toMatchObject({ dateKey: '2026-12-26', dayLabel: '26 дек', isToday: true, collected: true });
    expect(days.filter(d => d.collected).map(d => d.dateKey)).toEqual(['2026-12-20', '2026-12-26']);
    expect(days.filter(d => d.isToday)).toHaveLength(1);
    expect(days[23].stickerEmoji).toBe(getDailyRunSpec('2026-12-26').stickerEmoji);
  });
});

describe('QuestSystem', () => {
  const idle: RunQuestSummary = {
    giftsCollected: 0, maxStompStreak: 0, tricksCount: 0, boostUses: 0, slalomGates: 0,
    newStars: 0, cleanFinish: false, isDailyRun: false, isDuel: false,
  };
  const everything: RunQuestSummary = {
    giftsCollected: 500, maxStompStreak: 50, tricksCount: 50, boostUses: 50, slalomGates: 50,
    newStars: 3, cleanFinish: true, isDailyRun: true, isDuel: true,
  };
  const fresh = (): PlayerProfile => makeStore().getActiveProfile();
  const kinds = (p: PlayerProfile) => p.activeQuests.map(q => q.kind);

  it('always keeps three unfinished quests of different kinds, never repeating the ones just done', () => {
    const p = fresh();
    const seen = new Set<string>(), ids = new Set<string>();
    for (let run = 0; run < 40; run++) {
      expect(new Set(kinds(p)).size).toBe(3);
      expect(p.activeQuests.every(q => !q.completed && q.progress < q.target && q.rewardCookies >= 30 && q.rewardCookies <= 80)).toBe(true);
      kinds(p).forEach(k => seen.add(k));
      p.activeQuests.forEach(q => ids.add(q.id));
      const before = kinds(p), reward = p.activeQuests.reduce((sum, q) => sum + q.rewardCookies, 0), done = p.completedQuests;
      const outcome = evaluateRunQuests(p, everything);
      if (outcome.completedTitles.length === 3) {
        expect(outcome.bonusCookies).toBe(reward);
        expect(kinds(p).some(k => before.includes(k))).toBe(false);
      }
      expect(p.completedQuests - done).toBe(outcome.completedTitles.length);
    }
    expect(seen.size).toBe(10);
    // The last three have only just been handed out.
    expect(ids.size).toBe(p.questCounter - 3);
  });

  it('adds totals up over runs but asks for single-run goals within one run', () => {
    const p = fresh();
    p.activeQuests = [
      { id: 'a', kind: 'gifts_total', title: 'a', target: 40, progress: 0, rewardCookies: 40, completed: false },
      { id: 'b', kind: 'gifts_run', title: 'b', target: 25, progress: 0, rewardCookies: 30, completed: false },
      { id: 'c', kind: 'duel_finish', title: 'c', target: 1, progress: 0, rewardCookies: 50, completed: false },
    ];
    expect(evaluateRunQuests(p, idle)).toEqual({ completedTitles: [], bonusCookies: 0, rankUp: null });
    evaluateRunQuests(p, { ...idle, giftsCollected: 20 });
    expect(p.activeQuests.map(q => q.progress)).toEqual([20, 20, 0]);
    expect(evaluateRunQuests(p, { ...idle, giftsCollected: 20 })).toMatchObject({ completedTitles: ['a'], bonusCookies: 40 });
    expect(p.activeQuests.find(q => q.id === 'b')!.progress).toBe(20);
  });

  it('raises the rank every three quests up to the tenth', () => {
    expect(getRankInfo(0)).toEqual({ rank: 1, title: 'Снежный новичок', inRankProgress: 0, nextRankNeed: 3, isMax: false });
    expect(getRankInfo(5)).toMatchObject({ rank: 2, inRankProgress: 2 });
    expect(getRankInfo(27)).toMatchObject({ rank: 10, title: 'Хранитель Рождества', isMax: true });
    expect(getRankInfo(500).rank).toBe(RANK_TITLES.length);
    const p = fresh();
    p.completedQuests = 2;
    p.activeQuests = [{ id: 'x', kind: 'clean_finish', title: 'x', target: 1, progress: 0, rewardCookies: 40, completed: false }];
    ensureThreeQuests(p);
    expect(evaluateRunQuests(p, { ...idle, cleanFinish: true }).rankUp).toEqual({ rank: 2, title: 'Покоритель холмов' });
  });

  it('never asks for a star once all 48 are found', () => {
    const p = fresh();
    for (const t of TRACK_LIST) p.stars[t.id] = [true, true, true];
    for (let i = 0; i < 20; i++) {
      ensureThreeQuests(p);
      expect(kinds(p)).not.toContain('collect_star');
      evaluateRunQuests(p, { ...everything, newStars: 0 });
    }
  });

  it('pays for the finish, the medal, new stars and the sticker', () => {
    expect(getRunCookies({ gifts: 0, medal: 'none', newStars: 0, newSticker: false })).toBe(15);
    expect(getRunCookies({ gifts: 20, medal: 'gold', newStars: 2, newSticker: true })).toBe(15 + 6 + 35 + 50 + 80);
  });
});

describe('Wardrobe', () => {
  it('lists six hats and six trails with their prices', () => {
    expect(HATS.map(h => [h.id, h.price])).toEqual([
      ['classic', 0], ['santa_gold', 60], ['ushanka', 90], ['crown', 120], ['aviator', 150], ['star_wizard', 200]]);
    expect(TRAILS.map(t => [t.id, t.price])).toEqual([
      ['snow_classic', 0], ['aurora', 50], ['gold_stars', 80], ['candy_cane', 110], ['frost_crystal', 140], ['rainbow_comet', 190]]);
    for (const item of [...HATS, ...TRAILS]) for (const color of item.colors) expect(color).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('sells once, then just equips, and refuses without enough cookies', () => {
    const store = makeStore();
    expect(buyOrEquipHat(store, 'crown')).toEqual({ ok: false, bought: false, reason: 'not_enough_cookies' });
    expect(buyOrEquipHat(store, 'helmet' as never)).toEqual({ ok: false, bought: false, reason: 'invalid' });
    store.addCookies(170);
    expect(buyOrEquipHat(store, 'crown')).toEqual({ ok: true, bought: true });
    expect(buyOrEquipTrail(store, 'aurora')).toEqual({ ok: true, bought: true });
    expect(store.getActiveProfile()).toMatchObject({ cookies: 0, equippedHat: 'crown', equippedTrail: 'aurora' });
    expect(buyOrEquipHat(store, 'classic')).toEqual({ ok: true, bought: false });
    expect(buyOrEquipHat(store, 'crown')).toEqual({ ok: true, bought: false });
    expect(store.getActiveProfile()).toMatchObject({ cookies: 0, unlockedHats: ['classic', 'crown'] });
  });
});

describe('family ghosts', () => {
  const track = TRACKS.sunnegga;
  const surface = new TrackSurface(track);
  const { gold } = getMedalThresholds(track);

  function family() {
    const store = makeStore();
    const masha = store.createProfile('Маша', '🐰')!, petya = store.createProfile('Петя', '🐻')!;
    store.saveGhost('sunnegga:ski', ghostPayload(100, 1), masha.id);
    store.saveGhost('sunnegga:sled', ghostPayload(900, 2), masha.id);
    store.saveGhost('sunnegga:sled', ghostPayload(300, 3), petya.id);
    store.saveGhost('sunnegga:saucer', ghostPayload(400, 4), petya.id);
    store.saveGhost('streif:ski', ghostPayload(400), petya.id);
    return { store, masha, petya };
  }

  it('lists the others, the same gear first and their best one otherwise', () => {
    const { store, masha, petya } = family();
    store.saveGhost('sunnegga:ski', ghostPayload(5000));
    expect(listFamilyGhosts(store, 'sunnegga', 'ski')).toEqual([
      { profileId: masha.id, profileName: 'Маша', avatar: '🐰', gear: 'ski', score: 100 },
      { profileId: petya.id, profileName: 'Петя', avatar: '🐻', gear: 'saucer', score: 400 },
    ]);
    expect(listFamilyGhosts(store, 'eiger', 'ski')).toEqual([]);
  });

  it('rides the chosen one and falls back to the medal pace when there is none', () => {
    const { store, masha, petya } = family();
    const ghost = new GhostSystem();
    ghost.startRun(track, 'ski', surface, 0, { profileStore: store, rivalProfileId: masha.id });
    expect(ghost.sampleAt(3, surface)).toMatchObject({
      isFamilyGhost: true, rivalProfileName: 'Маша', label: 'Маша', targetMedal: null, x: 1,
    });
    ghost.startRun(track, 'ski', surface, 0, { profileStore: store, rivalProfileId: petya.id });
    expect(ghost.sampleAt(3, surface)!.x).toBe(4);
    for (const rivalProfileId of ['auto', 'nobody', undefined]) {
      ghost.startRun(track, 'ski', surface, 0, { profileStore: store, rivalProfileId });
      const pose = ghost.sampleAt(3, surface)!;
      expect(pose).toMatchObject({ label: 'Бронза', targetMedal: 'bronze' });
      expect(pose.isFamilyGhost).toBeUndefined();
    }
  });

  it('saves a record to the profile, and to the old keys only for the first one', () => {
    const { data, adapter } = memory();
    vi.stubGlobal('localStorage', adapter);
    const store = new ProfileStore(adapter);
    const oldKey = 'rudolf_alpine_ghost_v1:sunnegga:ski';
    const finish = () => {
      const ghost = new GhostSystem();
      ghost.startRun(track, 'ski', surface, gold, { profileStore: store });
      for (let t = 0; t < 5; t += 0.25) ghost.recordSample(t, { x: 0, y: 0, z: t * 20 }, false);
      ghost.finishRun(gold + 1, true, store);
      ghost.startRun(track, 'ski', surface, gold, { profileStore: store });
      return ghost.sampleAt(1, surface)!.label;
    };
    expect(finish()).toBe('Рекорд');
    const old = data.get(oldKey);
    expect(JSON.parse(old!)).toEqual(store.getGhost('sunnegga:ski'));

    const masha = store.createProfile('Маша')!;
    store.setActiveProfile(masha.id);
    const ghost = new GhostSystem();
    ghost.startRun(track, 'ski', surface, gold, { profileStore: store });
    expect(ghost.sampleAt(1, surface)!.label).toBe('Золото');
    expect(finish()).toBe('Рекорд');
    expect(data.get(oldKey)).toBe(old);
  });
});

it('the new sounds stay silent without Web Audio', () => {
  const audio = new AudioEngine();
  expect(() => {
    audio.playPowerUp('magnet');
    audio.playPowerUp('shield');
    audio.playShieldBreak();
    audio.playStarCollect(2);
    audio.playQuestComplete();
    audio.playWardrobeBuy();
  }).not.toThrow();
});
