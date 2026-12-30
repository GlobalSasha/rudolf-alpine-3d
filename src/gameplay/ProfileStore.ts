import type { CampaignProgressState, CampaignRunOutcome, GearType, PlayerProfile, TrackId } from '../core/Contracts';
import { TRACK_LIST } from '../data/tracks';
import {
  applyCampaignProgress,
  CAMPAIGN_CHAPTERS,
  createEmptyCampaignProgress,
  evaluateCampaignRun,
  normalizeCampaignProgress,
} from './Campaign';
import { ensureThreeQuests } from './QuestSystem';
import type { LeaderboardEntry, TrackBestRecord } from './ScoreSystem';

export interface StorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** A run as `GhostSystem` packs it: `t, z, x, y, air` in hundredths, one flat list. */
export interface GhostPayload {
  score: number;
  d: number[];
}

type StarRow = [boolean, boolean, boolean];

interface ProfileStoreState {
  version: number;
  migratedFromV1: boolean;
  activeProfileId: string;
  profiles: PlayerProfile[];
  recordsByProfile: Record<string, Record<string, TrackBestRecord>>;
  leaderboardByProfile: Record<string, LeaderboardEntry[]>;
  /** Profile id, then `trackId:gear` */
  ghostsByProfile: Record<string, Record<string, GhostPayload>>;
}

export const SCHEMA_VERSION = 2;
export const PROFILE_STORAGE_KEY = 'rudolf_alpine_profiles_v2';
export const MAX_PROFILES = 4;
/** The profile that inherited the saves made before profiles existed */
export const DEFAULT_PROFILE_ID = 'default';

const IDB_NAME = 'rudolf_alpine_idb_v2';
const IDB_STORE = 'kv';
const IDB_KEY = 'state';
const V1_RECORDS_KEY = 'rudolf_alpine_best_records_v1';
const V1_LEADERBOARD_KEY = 'rudolf_alpine_leaderboard_v1';
const V1_GHOST_PREFIX = 'rudolf_alpine_ghost_v1:';
const GEARS: readonly GearType[] = ['ski', 'snowboard', 'sled', 'saucer'];
const MAX_NAME_LENGTH = 16;
const DEFAULT_AVATAR = '🦌';

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const cleanName = (name: string) => name.trim().slice(0, MAX_NAME_LENGTH).trim();

/** The browser's storage, looked up on every call: it may be missing, blocked or full. */
const browserStorage: StorageAdapter = {
  getItem: key => (typeof localStorage === 'undefined' ? null : localStorage.getItem(key)),
  setItem: (key, value) => {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  },
};

/**
 * Up to four family profiles with their own records, leaderboard, ghosts, stars and wardrobe.
 * Lives in localStorage with a copy in IndexedDB. Getters return copies: changes go through the store's methods.
 */
export class ProfileStore {
  private readonly storage: StorageAdapter;
  private readonly listeners = new Set<() => void>();
  private state: ProfileStoreState;
  private db: Promise<IDBDatabase> | null = null;
  private askedToPersist = false;
  /** False while a fresh state could still overwrite a good IndexedDB copy that nobody has looked at yet */
  private mirrorReady: boolean;

  constructor(storage: StorageAdapter = browserStorage) {
    this.storage = storage;
    const saved = parseState(this.read(PROFILE_STORAGE_KEY));
    this.mirrorReady = saved !== null;
    this.state = saved ?? this.migrateFromV1();
    this.state.profiles.forEach(ensureThreeQuests);
  }

  /** True when the saves came back from IndexedDB because localStorage had lost them. */
  public async hydrateFromIndexedDB(): Promise<boolean> {
    if (this.mirrorReady) {
      this.mirror(JSON.stringify(this.state));
      return false;
    }
    const restored = parseState(await this.readMirror());
    this.mirrorReady = true;
    if (restored) {
      this.state = restored;
      this.state.profiles.forEach(ensureThreeQuests);
    }
    this.save();
    if (restored) this.notify();
    return restored !== null;
  }

  public onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  public wasMigratedFromV1(): boolean {
    return this.state.migratedFromV1;
  }

  // Profiles

  public listProfiles(): PlayerProfile[] {
    return copy(this.state.profiles);
  }

  public getActiveProfile(): PlayerProfile {
    return copy(this.find()!);
  }

  public getProfile(id: string): PlayerProfile | null {
    const profile = this.find(id);
    return profile ? copy(profile) : null;
  }

  public setActiveProfile(id: string): boolean {
    if (!this.find(id)) return false;
    if (id !== this.state.activeProfileId) {
      this.state.activeProfileId = id;
      this.commit();
    }
    return true;
  }

  /** Null when the family is full or the name is empty. Does not switch to the new profile. */
  public createProfile(name: string, avatar = DEFAULT_AVATAR): PlayerProfile | null {
    const clean = cleanName(name);
    if (!clean || this.state.profiles.length >= MAX_PROFILES) return null;
    const id = `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const profile = newProfile(id, clean, avatar);
    this.state.profiles.push(profile);
    this.commit();
    return copy(profile);
  }

  public renameProfile(id: string, name: string): boolean {
    const profile = this.find(id);
    const clean = cleanName(name);
    if (!profile || !clean) return false;
    profile.name = clean;
    this.commit();
    return true;
  }

  /** Takes the profile's records, leaderboard and ghosts with it. The last profile stays. */
  public deleteProfile(id: string): boolean {
    const { state } = this;
    if (!this.find(id) || state.profiles.length < 2) return false;
    state.profiles = state.profiles.filter(p => p.id !== id);
    delete state.recordsByProfile[id];
    delete state.leaderboardByProfile[id];
    delete state.ghostsByProfile[id];
    if (state.activeProfileId === id) state.activeProfileId = state.profiles[0].id;
    this.commit();
    return true;
  }

  /** The one way to change a profile: saves and tells the listeners once, however much `mutator` does. */
  public updateProfile(mutator: (p: PlayerProfile) => void, profileId?: string): void {
    const profile = this.find(profileId);
    if (!profile) return;
    mutator(profile);
    this.commit();
  }

  /** Tops every profile up to three quests. */
  public ensureProfileQuests(): void {
    this.state.profiles.forEach(ensureThreeQuests);
    this.commit();
  }

  // Records, leaderboard and ghosts, of the active profile unless told otherwise

  public getRecords(profileId = this.state.activeProfileId): Record<string, TrackBestRecord> {
    return copy(this.state.recordsByProfile[profileId] ?? {});
  }

  public saveRecords(records: Record<string, TrackBestRecord>, profileId = this.state.activeProfileId): void {
    if (!this.find(profileId)) return;
    this.state.recordsByProfile[profileId] = copy(records);
    this.commit();
  }

  public getLeaderboard(profileId = this.state.activeProfileId): LeaderboardEntry[] {
    return copy(this.state.leaderboardByProfile[profileId] ?? []);
  }

  public saveLeaderboard(entries: LeaderboardEntry[], profileId = this.state.activeProfileId): void {
    if (!this.find(profileId)) return;
    this.state.leaderboardByProfile[profileId] = copy(entries);
    this.commit();
  }

  /** `key` is `trackId:gear`. */
  public getGhost(key: string, profileId = this.state.activeProfileId): GhostPayload | null {
    const ghost = this.state.ghostsByProfile[profileId]?.[key];
    return ghost ? copy(ghost) : null;
  }

  public saveGhost(key: string, payload: GhostPayload, profileId = this.state.activeProfileId): void {
    if (!this.find(profileId)) return;
    (this.state.ghostsByProfile[profileId] ??= {})[key] = copy(payload);
    this.commit();
  }

  public listGhostKeys(profileId = this.state.activeProfileId): string[] {
    return Object.keys(this.state.ghostsByProfile[profileId] ?? {});
  }

  // Stars, cookies and stickers of the active profile

  /** True when the star is new to the profile. */
  public markStarCollected(trackId: TrackId, index: 0 | 1 | 2): boolean {
    const { stars } = this.find()!;
    const row = (stars[trackId] ??= [false, false, false]);
    if (row[index]) return false;
    row[index] = true;
    this.commit();
    return true;
  }

  public getTrackStars(trackId: TrackId): StarRow {
    return [...(this.find()!.stars[trackId] ?? [false, false, false])] as StarRow;
  }

  /** 0..48 */
  public getTotalStars(): number {
    const { stars } = this.find()!;
    return TRACK_LIST.reduce((sum, t) => sum + (stars[t.id]?.filter(Boolean).length ?? 0), 0);
  }

  /** Returns the new balance. */
  public addCookies(amount: number): number {
    const profile = this.find()!;
    if (Number.isFinite(amount) && amount >= 1) {
      profile.cookies += Math.floor(amount);
      this.commit();
    }
    return profile.cookies;
  }

  public spendCookies(amount: number): boolean {
    const profile = this.find()!;
    if (!Number.isFinite(amount) || amount < 0 || profile.cookies < amount) return false;
    profile.cookies -= amount;
    this.commit();
    return true;
  }

  /** True when that date had no sticker yet. */
  public recordAdventSticker(dateStr: string): boolean {
    const { adventStickers } = this.find()!;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || adventStickers.includes(dateStr)) return false;
    adventStickers.push(dateStr);
    this.commit();
    return true;
  }

  public getCampaignProgress(): CampaignProgressState {
    const profile = this.find()!;
    return copy(normalizeCampaignProgress(profile.campaign));
  }

  public recordCampaignRun(
    stageIndex: number,
    run: { timeSeconds: number; score: number; beatGrumm: boolean },
  ): CampaignRunOutcome {
    const profile = this.find()!;
    const current = normalizeCampaignProgress(profile.campaign);
    const outcome = evaluateCampaignRun(current, stageIndex, run);
    profile.campaign = applyCampaignProgress(current, outcome, run.timeSeconds, run.score);
    if (outcome.rewardCookies > 0) {
      profile.cookies += outcome.rewardCookies;
    }
    if (outcome.chapterCompleted) {
      const ch = CAMPAIGN_CHAPTERS[outcome.chapterIndex];
      if (ch?.rewardHat && !profile.unlockedHats.includes(ch.rewardHat)) {
        profile.unlockedHats.push(ch.rewardHat);
      }
      if (ch?.rewardTrail && !profile.unlockedTrails.includes(ch.rewardTrail)) {
        profile.unlockedTrails.push(ch.rewardTrail);
      }
    }
    this.commit();
    return outcome;
  }

  // Storage

  private find(id = this.state.activeProfileId): PlayerProfile | undefined {
    return this.state.profiles.find(p => p.id === id);
  }

  private commit(): void {
    this.save();
    this.notify();
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener();
  }

  private save(): void {
    const text = JSON.stringify(this.state);
    try {
      this.storage.setItem(PROFILE_STORAGE_KEY, text);
    } catch {
      // Quota or privacy mode: the IndexedDB copy may still make it.
    }
    if (this.mirrorReady) this.mirror(text);
  }

  private read(key: string): string | null {
    try {
      return this.storage.getItem(key);
    } catch {
      return null;
    }
  }

  private readJson(key: string): unknown {
    try {
      return JSON.parse(this.read(key) ?? 'null');
    } catch {
      return null;
    }
  }

  /** The first profile, with whatever was saved before profiles existed. The old keys stay where they are. */
  private migrateFromV1(): ProfileStoreState {
    const records = this.readJson(V1_RECORDS_KEY);
    const leaderboard = this.readJson(V1_LEADERBOARD_KEY);
    const ghosts: Record<string, GhostPayload> = {};
    for (const { id } of TRACK_LIST) {
      for (const gear of GEARS) {
        const ghost = this.readJson(`${V1_GHOST_PREFIX}${id}:${gear}`);
        if (isObject(ghost) && Array.isArray(ghost.d)) ghosts[`${id}:${gear}`] = ghost as unknown as GhostPayload;
      }
    }
    return {
      version: SCHEMA_VERSION,
      migratedFromV1: isObject(records) || Array.isArray(leaderboard) || Object.keys(ghosts).length > 0,
      activeProfileId: DEFAULT_PROFILE_ID,
      profiles: [newProfile(DEFAULT_PROFILE_ID, 'Рудольф', DEFAULT_AVATAR)],
      recordsByProfile: { [DEFAULT_PROFILE_ID]: isObject(records) ? records as Record<string, TrackBestRecord> : {} },
      leaderboardByProfile: { [DEFAULT_PROFILE_ID]: Array.isArray(leaderboard) ? leaderboard as LeaderboardEntry[] : [] },
      ghostsByProfile: { [DEFAULT_PROFILE_ID]: ghosts },
    };
  }

  private openDb(): Promise<IDBDatabase> {
    this.db ??= new Promise((resolve, reject) => {
      // Throws right here where IndexedDB is missing or blocked, which rejects the promise.
      const request = indexedDB.open(IDB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(IDB_STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return this.db;
  }

  private async readMirror(): Promise<string | null> {
    try {
      const db = await this.openDb();
      return await new Promise((resolve, reject) => {
        const request = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(IDB_KEY);
        request.onsuccess = () => resolve(typeof request.result === 'string' ? request.result : null);
        request.onerror = () => reject(request.error);
      });
    } catch {
      return null;
    }
  }

  private mirror(text: string): void {
    this.openDb()
      .then(db => new Promise<void>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(text, IDB_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = tx.onabort = () => reject(tx.error);
      }))
      .then(async () => {
        if (this.askedToPersist) return;
        this.askedToPersist = true;
        await navigator.storage?.persist?.();
      })
      .catch(() => {
        // No IndexedDB, no space or a private window: localStorage alone will do.
      });
  }
}

function newProfile(id: string, name: string, avatar: string): PlayerProfile {
  const profile: PlayerProfile = {
    id, name, avatar, createdAt: Date.now(), cookies: 0, completedQuests: 0,
    unlockedHats: ['classic'], equippedHat: 'classic', unlockedTrails: ['snow_classic'], equippedTrail: 'snow_classic',
    stars: {}, adventStickers: [], activeQuests: [], questCounter: 0,
    campaign: createEmptyCampaignProgress(),
  };
  ensureThreeQuests(profile);
  return profile;
}

/** Null for anything that is not a usable v2 save. Damaged fields of a profile fall back to a new profile's. */
function parseState(text: string | null): ProfileStoreState | null {
  if (!text) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(raw) || raw.version !== SCHEMA_VERSION || !Array.isArray(raw.profiles)) return null;
  const profiles = raw.profiles.filter(isObject).filter(p => typeof p.id === 'string' && p.id).map(parseProfile);
  if (!profiles.length) return null;
  const byProfile = <T>(v: unknown) => (isObject(v) ? v : {}) as Record<string, T>;
  return {
    version: SCHEMA_VERSION,
    migratedFromV1: raw.migratedFromV1 === true,
    activeProfileId: profiles.find(p => p.id === raw.activeProfileId)?.id ?? profiles[0].id,
    profiles,
    recordsByProfile: byProfile(raw.recordsByProfile),
    leaderboardByProfile: byProfile(raw.leaderboardByProfile),
    ghostsByProfile: byProfile(raw.ghostsByProfile),
  };
}

function parseProfile(raw: Record<string, unknown>): PlayerProfile {
  const text = (v: unknown, fallback: string) => (typeof v === 'string' && v ? v : fallback);
  const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
  const p = newProfile(raw.id as string, text(raw.name, 'Рудольф'), text(raw.avatar, DEFAULT_AVATAR));
  const list = <T>(v: unknown, fallback: T[]) => (Array.isArray(v) ? v as T[] : fallback);
  p.createdAt = count(raw.createdAt) || p.createdAt;
  p.cookies = count(raw.cookies);
  p.completedQuests = count(raw.completedQuests);
  p.unlockedHats = list(raw.unlockedHats, p.unlockedHats);
  p.unlockedTrails = list(raw.unlockedTrails, p.unlockedTrails);
  p.equippedHat = p.unlockedHats.find(h => h === raw.equippedHat) ?? 'classic';
  p.equippedTrail = p.unlockedTrails.find(t => t === raw.equippedTrail) ?? 'snow_classic';
  if (isObject(raw.stars)) {
    for (const { id } of TRACK_LIST) {
      const row = raw.stars[id];
      if (Array.isArray(row)) p.stars[id] = [row[0] === true, row[1] === true, row[2] === true];
    }
  }
  p.adventStickers = list(raw.adventStickers, []);
  p.activeQuests = list<unknown>(raw.activeQuests, []).filter(isObject) as unknown as PlayerProfile['activeQuests'];
  p.questCounter = count(raw.questCounter);
  p.campaign = normalizeCampaignProgress(raw.campaign);
  return p;
}
