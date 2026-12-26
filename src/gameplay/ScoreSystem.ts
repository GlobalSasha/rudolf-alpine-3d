import type { GearType, GiftItem, RunResult, RunTelemetryPoint, RunTelemetryEvent, RunTelemetryEventKind, TrackId } from '../core/Contracts';
import { TRACKS } from '../data/tracks';
import { getMedalThresholds, getNearMissMedal } from './Medals';
import type { ProfileStore } from './ProfileStore';

export interface TrackBestRecord {
  bestScore: number;
  bestTimeSeconds: number;
  bestCombo: number;
  maxSpeedKmh: number;
  giftsCollected: number;
  totalGifts: number;
  updatedAt: number;
}

export interface LeaderboardEntry {
  id: string;
  trackId: TrackId;
  gear: GearType;
  score: number;
  giftsCollected: number;
  totalGifts: number;
  timeSeconds: number;
  maxSpeedKmh: number;
  bestCombo: number;
  wipeouts: number;
  playedAt: number;
}

export interface ScoreSnapshot {
  score: number;
  giftsCollected: number;
  totalGifts: number;
  combo: number;
  comboTimer: number;
  comboDuration: number;
  bestCombo: number;
  /** Gifts picked up in a row within the combo window */
  giftStreak: number;
  timeSeconds: number;
  maxSpeedKmh: number;
  wipeouts: number;
}

export interface FinalizeRunOutcome {
  result: RunResult;
  isNewRecord: boolean;
  previousBest: TrackBestRecord | null;
}

const STORAGE_KEY = 'rudolf_alpine_best_records_v1';
const LEADERBOARD_KEY = 'rudolf_alpine_leaderboard_v1';
const MAX_LEADERBOARD_ENTRIES = 24;
const COMBO_WINDOW_SECONDS = 4.5;
const COMBO_STEP = 0.25;
const COMBO_MAX = 5.0;
const MAX_SCORE_MULTIPLIER = 4;

export class ScoreSystem {
  private trackId: TrackId = 'sunnegga';
  private gear: GearType = 'ski';

  private score = 0;
  private giftsCollected = 0;
  private totalGifts = 0;
  private combo = 1.0;
  private comboTimer = 0;
  private bestCombo = 1.0;
  private giftStreak = 0;
  private timeSeconds = 0;
  private maxSpeedKmh = 0;
  private wipeouts = 0;
  private giftPoints = 0;
  private trickPoints = 0;
  private tricksCount = 0;
  private railsCount = 0;
  private telemetry: RunTelemetryPoint[] = [];
  private events: RunTelemetryEvent[] = [];
  private peak?: RunTelemetryPoint;
  private nextSample = 0;
  private sampleInterval = 0.25;

  private records: Record<string, TrackBestRecord> = {};
  private leaderboard: LeaderboardEntry[] = [];
  private profileStore: ProfileStore | null = null;
  /** Gifts and tricks are worth this many times more, 1 outside of modified runs */
  private scoreMultiplier = 1;

  constructor() {
    this.records = this.loadRecords();
    this.leaderboard = this.loadLeaderboard();
  }

  /** From now on records and the leaderboard belong to the active profile. Null goes back to the shared ones. */
  public setProfileStore(store: ProfileStore | null): void {
    this.profileStore = store;
    this.reloadFromProfile();
  }

  /** Call after another profile becomes active. */
  public reloadFromProfile(): void {
    this.records = this.loadRecords();
    this.leaderboard = this.loadLeaderboard();
  }

  /** Lasts until the next `startRun`. */
  public setScoreMultiplier(mult: number): void {
    this.scoreMultiplier = Number.isFinite(mult) ? Math.max(1, Math.min(MAX_SCORE_MULTIPLIER, mult)) : 1;
  }

  public startRun(trackId: TrackId, gear: GearType, totalGifts: number): void {
    this.trackId = trackId;
    this.gear = gear;
    this.scoreMultiplier = 1;
    this.score = 0;
    this.giftsCollected = 0;
    this.totalGifts = Math.max(0, totalGifts);
    this.combo = 1.0;
    this.comboTimer = 0;
    this.bestCombo = 1.0;
    this.giftStreak = 0;
    this.timeSeconds = 0;
    this.maxSpeedKmh = 0;
    this.wipeouts = 0;
    this.giftPoints = this.trickPoints = this.tricksCount = this.railsCount = 0;
    this.telemetry = [];
    this.events = [];
    this.peak = undefined;
    this.nextSample = 0;
    this.sampleInterval = 0.25;
  }

  // Check the peak every frame. Thin the whole route evenly on long runs.
  public recordTelemetry(progress: number, lateral: number, speedKmh: number, y?: number, inAir?: boolean): void {
    const point: RunTelemetryPoint = { t: this.timeSeconds, y, inAir, progress: Math.max(0, Math.min(1, progress)),
      lateral: Math.max(-1.5, Math.min(1.5, lateral)), speedKmh: Math.max(0, speedKmh) };
    if (!this.peak || point.speedKmh > this.peak.speedKmh) this.peak = point;
    this.maxSpeedKmh = Math.max(this.maxSpeedKmh, point.speedKmh);
    if (this.timeSeconds < this.nextSample && progress < 1) return;
    if (this.telemetry.length >= 240) {
      this.telemetry = this.telemetry.filter((_, i) => i % 2 === 0);
      this.sampleInterval *= 2;
    }
    this.telemetry.push(point);
    this.nextSample = this.timeSeconds + this.sampleInterval;
  }

  public recordEvent(progress: number, lateral: number, kind: RunTelemetryEventKind): void {
    if (kind === 'trick') this.tricksCount++;
    if (kind === 'rail') this.railsCount++;
    if (kind !== 'peak' && this.events.length < 59) this.events.push({ progress, lateral, kind });
  }

  public addTrickPoints(points: number): void {
    const awarded = points * this.scoreMultiplier;
    this.trickPoints += Math.max(0, Math.round(awarded));
    this.addBonusPoints(awarded);
  }

  /**
   * Advances elapsed run time, tracks peak speed, and decays the combo window.
   */
  public update(dt: number, speedMs: number, isRunActive: boolean): void {
    if (dt <= 0) return;

    if (isRunActive) {
      this.timeSeconds += dt;
      const kmh = Math.max(0, speedMs * 3.6);
      if (kmh > this.maxSpeedKmh) {
        this.maxSpeedKmh = kmh;
      }
    }

    if (this.comboTimer > 0) {
      this.comboTimer = Math.max(0, this.comboTimer - dt);
      if (this.comboTimer === 0) {
        this.combo = 1.0;
        this.giftStreak = 0;
      }
    }
  }

  /**
   * Records a gift pickup, increases combo (+0.25x within 4.5s up to 5.0x),
   * and returns the awarded points, active multiplier and gift streak.
   */
  public collectGift(gift: Pick<GiftItem, 'points' | 'golden'>): {
    awardedPoints: number;
    newCombo: number;
    giftStreak: number;
  } {
    if (this.comboTimer > 0) {
      this.combo = Math.min(COMBO_MAX, Math.round((this.combo + COMBO_STEP) * 100) / 100);
    } else {
      this.combo = 1.0;
    }

    this.comboTimer = COMBO_WINDOW_SECONDS;
    if (this.combo > this.bestCombo) {
      this.bestCombo = this.combo;
    }

    const basePoints = gift.points > 0 ? gift.points : gift.golden ? 250 : 100;
    const awardedPoints = Math.round(basePoints * this.combo * this.scoreMultiplier);
    this.score += awardedPoints;
    this.giftPoints += awardedPoints;
    this.giftsCollected += 1;
    this.giftStreak += 1;

    return { awardedPoints, newCombo: this.combo, giftStreak: this.giftStreak };
  }

  /** Kicks the multiplier up for a stomp or a near miss and reopens the combo window. */
  public boostCombo(steps = 1): void {
    this.combo = Math.min(COMBO_MAX, this.combo + COMBO_STEP * steps);
    this.comboTimer = COMBO_WINDOW_SECONDS;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
  }

  /** A clean carve between gifts keeps a running combo alive a little longer. */
  public sustainCombo(seconds: number): void {
    if (this.comboTimer > 0) this.comboTimer = Math.min(COMBO_WINDOW_SECONDS, this.comboTimer + seconds);
  }

  /**
   * Adds optional style / speed bonus points without touching combo.
   */
  public addBonusPoints(points: number): void {
    if (points > 0) {
      this.score += Math.round(points);
    }
  }

  public onWipeout(): void {
    this.wipeouts += 1;
    this.giftStreak = 0;
    this.combo = 1.0;
    this.comboTimer = 0;
  }

  public getSnapshot(): ScoreSnapshot {
    return {
      score: this.score,
      giftsCollected: this.giftsCollected,
      totalGifts: this.totalGifts,
      combo: this.combo,
      comboTimer: this.comboTimer,
      comboDuration: COMBO_WINDOW_SECONDS,
      bestCombo: this.bestCombo,
      giftStreak: this.giftStreak,
      timeSeconds: this.timeSeconds,
      maxSpeedKmh: this.maxSpeedKmh,
      wipeouts: this.wipeouts,
    };
  }

  public finalizeRun(): FinalizeRunOutcome {
    const cleanBonus = this.wipeouts === 0 && this.timeSeconds >= 5 ? 250 : 0;
    const events = this.events.slice();
    if (this.peak && this.peak.speedKmh > 25) {
      const { progress, lateral } = this.peak;
      events.push({ progress, lateral, kind: 'peak' });
    }
    const score = this.score + cleanBonus;
    const result: RunResult = {
      telemetry: this.telemetry.slice(),
      events,
      breakdown: {
        gifts: this.giftPoints, tricks: this.trickPoints,
        speed: this.score - this.giftPoints - this.trickPoints, cleanBonus,
        tricksCount: this.tricksCount, railsCount: this.railsCount, wipeouts: this.wipeouts,
      },
      trackId: this.trackId,
      gear: this.gear,
      score,
      nearMissMedal: getNearMissMedal(score, getMedalThresholds(TRACKS[this.trackId])),
      giftsCollected: this.giftsCollected,
      totalGifts: this.totalGifts,
      timeSeconds: Math.round(this.timeSeconds * 100) / 100,
      maxSpeedKmh: Math.round(this.maxSpeedKmh * 10) / 10,
      bestCombo: this.bestCombo,
      wipeouts: this.wipeouts,
    };

    const key = this.recordKey(this.trackId, this.gear);
    const previousBest = this.records[key] ?? null;

    const isNewRecord =
      previousBest === null ||
      result.score > previousBest.bestScore ||
      (result.score === previousBest.bestScore && result.timeSeconds < previousBest.bestTimeSeconds);

    if (isNewRecord) {
      this.records[key] = {
        bestScore: result.score,
        bestTimeSeconds: result.timeSeconds,
        bestCombo: result.bestCombo,
        maxSpeedKmh: result.maxSpeedKmh,
        giftsCollected: result.giftsCollected,
        totalGifts: result.totalGifts,
        updatedAt: Date.now(),
      };
      this.saveRecords();
    }

    // Record every completed run in the Top leaderboard
    this.leaderboard.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      trackId: result.trackId,
      gear: result.gear,
      score: result.score,
      giftsCollected: result.giftsCollected,
      totalGifts: result.totalGifts,
      timeSeconds: result.timeSeconds,
      maxSpeedKmh: result.maxSpeedKmh,
      bestCombo: result.bestCombo,
      wipeouts: result.wipeouts,
      playedAt: Date.now(),
    });
    this.leaderboard.sort((a, b) =>
      b.score !== a.score ? b.score - a.score : a.timeSeconds - b.timeSeconds,
    );
    if (this.leaderboard.length > MAX_LEADERBOARD_ENTRIES) {
      this.leaderboard.length = MAX_LEADERBOARD_ENTRIES;
    }
    this.saveLeaderboard();

    return { result, isNewRecord, previousBest };
  }

  public getBestRecord(trackId: TrackId, gear: GearType): TrackBestRecord | null {
    return this.records[this.recordKey(trackId, gear)] ?? null;
  }

  /** Best score on a track across all four gears, 0 if it was never finished. */
  public getBestScore(trackId: TrackId): number {
    const gears: GearType[] = ['ski', 'snowboard', 'sled', 'saucer'];
    return Math.max(0, ...gears.map((g) => this.getBestRecord(trackId, g)?.bestScore ?? 0));
  }

  public getAllBestRecords(): Record<string, TrackBestRecord> {
    return { ...this.records };
  }

  public getLeaderboard(trackFilter: TrackId | 'all' = 'all', limit = 10): LeaderboardEntry[] {
    const filtered =
      trackFilter === 'all'
        ? this.leaderboard
        : this.leaderboard.filter((e) => e.trackId === trackFilter);
    return filtered.slice(0, limit).map((e) => ({ ...e }));
  }

  public clearLeaderboard(): void {
    this.records = {};
    this.leaderboard = [];
    this.saveRecords();
    this.saveLeaderboard();
  }

  private recordKey(trackId: TrackId, gear: GearType): string {
    return `${trackId}:${gear}`;
  }

  private loadRecords(): Record<string, TrackBestRecord> {
    if (this.profileStore) return this.profileStore.getRecords();
    try {
      if (typeof window === 'undefined' || !window.localStorage) return {};
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object') {
        return parsed as Record<string, TrackBestRecord>;
      }
    } catch {
      // Ignore storage access or malformed JSON errors.
    }
    return {};
  }

  private saveRecords(): void {
    if (this.profileStore) {
      this.profileStore.saveRecords(this.records);
      return;
    }
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.records));
    } catch {
      // Ignore quota / privacy mode errors.
    }
  }

  private loadLeaderboard(): LeaderboardEntry[] {
    if (this.profileStore) {
      const saved = this.profileStore.getLeaderboard();
      return saved.length ? saved : this.seedLeaderboard();
    }
    try {
      if (typeof window === 'undefined' || !window.localStorage) return [];
      const raw = window.localStorage.getItem(LEADERBOARD_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          return parsed as LeaderboardEntry[];
        }
      }
      return this.seedLeaderboard();
    } catch {
      return [];
    }
  }

  /** Migrate existing track best records into leaderboard on first upgrade */
  private seedLeaderboard(): LeaderboardEntry[] {
    const seeded: LeaderboardEntry[] = [];
    for (const [k, rec] of Object.entries(this.records)) {
      const [trackId, gear] = k.split(':') as [TrackId, GearType];
      if (!trackId || !gear) continue;
      seeded.push({
        id: `seed-${k}`,
        trackId,
        gear,
        score: rec.bestScore,
        giftsCollected: rec.giftsCollected,
        totalGifts: rec.totalGifts,
        timeSeconds: rec.bestTimeSeconds,
        maxSpeedKmh: rec.maxSpeedKmh,
        bestCombo: rec.bestCombo,
        wipeouts: 0,
        playedAt: rec.updatedAt,
      });
    }
    seeded.sort((a, b) =>
      b.score !== a.score ? b.score - a.score : a.timeSeconds - b.timeSeconds,
    );
    return seeded;
  }

  private saveLeaderboard(): void {
    if (this.profileStore) {
      this.profileStore.saveLeaderboard(this.leaderboard);
      return;
    }
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      window.localStorage.setItem(LEADERBOARD_KEY, JSON.stringify(this.leaderboard));
    } catch {
      // Ignore quota / privacy mode errors.
    }
  }
}
