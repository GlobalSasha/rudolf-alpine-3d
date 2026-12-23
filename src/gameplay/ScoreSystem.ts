import type { GearType, GiftItem, RunResult, TrackId } from '../core/Contracts';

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

export class ScoreSystem {
  private trackId: TrackId = 'sunnegga';
  private gear: GearType = 'ski';

  private score = 0;
  private giftsCollected = 0;
  private totalGifts = 0;
  private combo = 1.0;
  private comboTimer = 0;
  private bestCombo = 1.0;
  private timeSeconds = 0;
  private maxSpeedKmh = 0;
  private wipeouts = 0;

  private records: Record<string, TrackBestRecord> = {};
  private leaderboard: LeaderboardEntry[] = [];

  constructor() {
    this.records = this.loadRecords();
    this.leaderboard = this.loadLeaderboard();
  }

  public startRun(trackId: TrackId, gear: GearType, totalGifts: number): void {
    this.trackId = trackId;
    this.gear = gear;
    this.score = 0;
    this.giftsCollected = 0;
    this.totalGifts = Math.max(0, totalGifts);
    this.combo = 1.0;
    this.comboTimer = 0;
    this.bestCombo = 1.0;
    this.timeSeconds = 0;
    this.maxSpeedKmh = 0;
    this.wipeouts = 0;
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
      }
    }
  }

  /**
   * Records a gift pickup, increases combo (+0.25x within 4.5s up to 5.0x),
   * and returns the awarded points and active multiplier.
   */
  public collectGift(gift: Pick<GiftItem, 'points' | 'golden'>): {
    awardedPoints: number;
    newCombo: number;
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
    const awardedPoints = Math.round(basePoints * this.combo);
    this.score += awardedPoints;
    this.giftsCollected += 1;

    return { awardedPoints, newCombo: this.combo };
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
      timeSeconds: this.timeSeconds,
      maxSpeedKmh: this.maxSpeedKmh,
      wipeouts: this.wipeouts,
    };
  }

  public finalizeRun(): FinalizeRunOutcome {
    const result: RunResult = {
      trackId: this.trackId,
      gear: this.gear,
      score: this.score,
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
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.records));
    } catch {
      // Ignore quota / privacy mode errors.
    }
  }

  private loadLeaderboard(): LeaderboardEntry[] {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return [];
      const raw = window.localStorage.getItem(LEADERBOARD_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          return parsed as LeaderboardEntry[];
        }
      }
      // Migrate existing track best records into leaderboard on first upgrade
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
    } catch {
      return [];
    }
  }

  private saveLeaderboard(): void {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      window.localStorage.setItem(LEADERBOARD_KEY, JSON.stringify(this.leaderboard));
    } catch {
      // Ignore quota / privacy mode errors.
    }
  }
}
