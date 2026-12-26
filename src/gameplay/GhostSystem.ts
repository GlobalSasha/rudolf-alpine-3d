import type { GearType, SurfaceSampler, TrackDefinition, TrackId, Vec3 } from '../core/Contracts';
import { getMedal, getMedalThresholds, nextMedal, type Medal } from './Medals';
import { DEFAULT_PROFILE_ID, type GhostPayload, type ProfileStore } from './ProfileStore';

type TargetMedal = Exclude<Medal, 'none'>;

/** Metres and seconds, rounded to centimetres and hundredths. `air` is 1 whenever `y` is not the snow height. */
export interface GhostSample {
  t: number;
  z: number;
  x: number;
  y: number;
  air: 0 | 1;
}

export interface GhostPose extends Vec3 {
  /** Heading around +Y, 0 is straight down the piste (+Z) */
  yaw: number;
  inAir: boolean;
  label: string;
  /** Medal this pace is worth, null for the personal best */
  targetMedal: TargetMedal | null;
  /** Rides the line of another family profile */
  isFamilyGhost?: boolean;
  rivalProfileName?: string;
}

/** Another profile's run that can be raced on a track. */
export interface FamilyGhostOption {
  profileId: string;
  profileName: string;
  avatar: string;
  gear: GearType;
  score: number;
}

export interface GhostRunOptions {
  profileStore?: ProfileStore;
  /** `auto` or nothing: the next medal, then the personal best */
  rivalProfileId?: string | 'auto';
}

const STORAGE_PREFIX = 'rudolf_alpine_ghost_v1:';
const SAMPLE_SECONDS = 0.25;
/** Twelve minutes, far beyond any real run */
const MAX_SAMPLES = 2880;
const RECORD_LABEL = 'Рекорд';
const MEDAL_LABELS: Record<TargetMedal, string> = { bronze: 'Бронза', silver: 'Серебро', gold: 'Золото' };
/** Share of the track's usual pace a run of each medal is ridden at */
const MEDAL_PACE: Record<TargetMedal, number> = { bronze: 0.88, silver: 1, gold: 1.12 };

const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x));
const round = (x: number) => Math.round(x * 100) / 100;

/** Average speed of a tidy run, m/s. Fitted to simulated runs: ~17 on Sunnegga, ~23 on the black pistes. */
const usualPace = (track: TrackDefinition) => 13 + 28 * track.verticalDrop / track.length;

/** Rides ahead of the player: at the pace of the next medal, or along the personal best once gold is won. */
export class GhostSystem {
  /** `trackId:gear` */
  private slot = '';
  private path: GhostSample[] = [];
  private label = '';
  private targetMedal: TargetMedal | null = null;
  private rivalName: string | null = null;
  private recording: GhostSample[] = [];
  /** Latest position between two samples, so that the ghost ends on the finish line and not just before it */
  private tail: GhostSample | null = null;
  private cursor = 0;

  public startRun(
    track: TrackDefinition, gear: GearType, surface: SurfaceSampler, bestScore: number, options: GhostRunOptions = {},
  ): void {
    const { profileStore: store, rivalProfileId: rivalId } = options;
    this.slot = `${track.id}:${gear}`;
    this.rivalName = null;
    this.reset();
    if (store && rivalId && rivalId !== 'auto') {
      const rival = store.getProfile(rivalId);
      const run = rival && findFamilyRun(store, rivalId, track.id, gear);
      if (run) {
        this.rivalName = this.label = rival.name;
        this.targetMedal = null;
        this.path = run.path;
        return;
      }
    }
    const target = nextMedal(getMedal(bestScore, getMedalThresholds(track)));
    const record = target ? null : loadGhost(this.slot, store);
    // Gold won before ghosts existed leaves nothing to replay, so the gold pace stands in until the next record.
    this.targetMedal = record ? null : target ?? 'gold';
    this.label = this.targetMedal ? MEDAL_LABELS[this.targetMedal] : RECORD_LABEL;
    this.path = record ?? planPace(track, surface, usualPace(track) * MEDAL_PACE[this.targetMedal!]);
  }

  /** Back to the start gate with the same rival. */
  public reset(): void {
    this.recording = [];
    this.tail = null;
    this.cursor = 0;
  }

  /** `inAir` covers everything off the snow: jumps, rails and the loop. */
  public recordSample(t: number, pos: Vec3, inAir: boolean): void {
    if (this.recording.length >= MAX_SAMPLES || ![t, pos.x, pos.y, pos.z].every(Number.isFinite)) return;
    this.tail = { t: round(t), z: round(pos.z), x: round(pos.x), y: round(pos.y), air: inAir ? 1 : 0 };
    const last = this.recording[this.recording.length - 1];
    if (!last || t >= last.t + SAMPLE_SECONDS - 1e-6) this.recording.push(this.tail);
  }

  public finishRun(score: number, isNewBest: boolean, profileStore?: ProfileStore): void {
    const last = this.recording[this.recording.length - 1];
    if (last && this.tail && this.tail.t > last.t) this.recording.push(this.tail);
    if (isNewBest && this.recording.length > 1) saveGhost(this.slot, score, this.recording, profileStore);
  }

  /** Pose at run time `t`. Before the start and past the finish the ghost waits at the end of its line. */
  public sampleAt(t: number, surface: SurfaceSampler): GhostPose | null {
    const { path } = this;
    if (path.length < 2 || !Number.isFinite(t)) return null;
    if (t < path[this.cursor].t) this.cursor = 0;
    while (this.cursor < path.length - 2 && path[this.cursor + 1].t <= t) this.cursor++;
    const i = this.cursor;
    const a = path[i], b = path[i + 1];
    const f = clamp((t - a.t) / Math.max(1e-6, b.t - a.t), 0, 1);
    const x = a.x + (b.x - a.x) * f;
    const z = a.z + (b.z - a.z) * f;
    const inAir = (f < 0.5 ? a : b).air === 1;
    // On the snow the true surface beats a chord between two samples, which would cut through every bump.
    const y = a.air || b.air ? a.y + (b.y - a.y) * f : surface.sampleSurface(x, z).height;
    const from = headingAt(path, i);
    const turn = headingAt(path, i + 1) - from;
    const yaw = from + Math.atan2(Math.sin(turn), Math.cos(turn)) * f;
    const pose: GhostPose = { x, y, z, yaw, inAir, label: this.label, targetMedal: this.targetMedal };
    if (this.rivalName) {
      pose.isFamilyGhost = true;
      pose.rivalProfileName = this.rivalName;
    }
    return pose;
  }
}

function headingAt(path: GhostSample[], i: number): number {
  const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)];
  return Math.atan2(b.x - a.x, Math.max(0.01, b.z - a.z));
}

/** Gentle linked carves down the piste: faster where it is steep, around the trees, averaging `pace` m/s. */
function planPace(track: TrackDefinition, surface: SurfaceSampler, pace: number): GhostSample[] {
  const length = surface.getTrackLength();
  const step = 4;
  const count = Math.ceil(length / step);
  // Seconds from the gate at every station, then stretched so that the whole run averages `pace`.
  const times = [0];
  for (let i = 1; i <= count; i++) {
    const z = Math.min(length, i * step);
    const here = surface.sampleSurface(surface.sampleSurface(0, z).centerX, z);
    const steepness = here.normal.z / Math.max(0.2, here.normal.y);
    const push = Math.min(1, 0.35 + z / 90);
    const speed = push * (1 + clamp((steepness - track.verticalDrop / track.length) * 0.6, -0.2, 0.25));
    times.push(times[i - 1] + step / speed);
  }
  const stretch = length / pace / times[count];

  const samples: GhostSample[] = [];
  const total = times[count] * stretch;
  let station = 0;
  let offset = -1.8; // Rudolf himself starts on the centreline.
  for (let t = 0; ; t = Math.min(total, t + SAMPLE_SECONDS)) {
    while (station < count - 1 && times[station + 1] * stretch < t) station++;
    const span = (times[station + 1] - times[station]) * stretch;
    const z = Math.min(length, (station + clamp((t - times[station] * stretch) / span, 0, 1)) * step);
    const { centerX, trackHalfWidth } = surface.sampleSurface(0, z);
    let target = -Math.cos(z / 26) * Math.min(4.5, trackHalfWidth * 0.26);
    for (const o of surface.getObstaclesNear(z + 9, 13)) {
      const gap = centerX + target - o.x;
      const room = o.radius + 1.6;
      if (Math.abs(gap) < room) target = o.x + (gap < 0 ? -room : room) - centerX;
    }
    offset += (target - offset) * (1 - Math.exp(-SAMPLE_SECONDS * 2.6));
    const x = centerX + offset;
    samples.push({ t: round(t), z: round(z), x: round(x), y: round(surface.sampleSurface(x, z).height), air: 0 });
    if (t >= total) return samples;
  }
}

/** The other profiles with a run on this track: on the same gear if there is one, else their best on any gear. */
export function listFamilyGhosts(store: ProfileStore, trackId: TrackId, gear: GearType): FamilyGhostOption[] {
  const activeId = store.getActiveProfile().id;
  return store.listProfiles().filter(p => p.id !== activeId).flatMap(({ id, name, avatar }) => {
    const run = findFamilyRun(store, id, trackId, gear);
    return run ? [{ profileId: id, profileName: name, avatar, gear: run.gear, score: run.score }] : [];
  });
}

function findFamilyRun(store: ProfileStore, profileId: string, trackId: TrackId, gear: GearType) {
  const runs = store.listGhostKeys(profileId).filter(key => key.startsWith(`${trackId}:`)).flatMap(key => {
    const saved = store.getGhost(key, profileId);
    const path = unpack(saved?.d);
    return path ? [{ gear: key.slice(trackId.length + 1) as GearType, score: Number(saved?.score) || 0, path }] : [];
  });
  return runs.find(r => r.gear === gear) ?? runs.sort((a, b) => b.score - a.score)[0] ?? null;
}

/** The keys from before profiles hold the first profile's runs and must not leak into anyone else's. */
const usesOldKeys = (store?: ProfileStore) => !store || store.getActiveProfile().id === DEFAULT_PROFILE_ID;

/** Stored as one flat list of integers, `t, z, x, y, air` in hundredths: about 10 KB for a full run. */
function saveGhost(slot: string, score: number, samples: GhostSample[], store?: ProfileStore): void {
  const d = samples.flatMap(s => [s.t, s.z, s.x, s.y].map(v => Math.round(v * 100)).concat(s.air));
  const payload: GhostPayload = { score, d };
  store?.saveGhost(slot, payload);
  if (!usesOldKeys(store)) return;
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_PREFIX + slot, JSON.stringify(payload));
  } catch {
    // Quota or privacy mode: the run simply is not replayed.
  }
}

function loadGhost(slot: string, store?: ProfileStore): GhostSample[] | null {
  const own = unpack(store?.getGhost(slot)?.d);
  if (own || !usesOldKeys(store)) return own;
  try {
    if (typeof localStorage === 'undefined') return null;
    return unpack((JSON.parse(localStorage.getItem(STORAGE_PREFIX + slot) ?? 'null') as { d?: unknown } | null)?.d);
  } catch {
    return null;
  }
}

function unpack(d: unknown): GhostSample[] | null {
  if (!Array.isArray(d) || d.length < 10 || d.length % 5 || !d.every(Number.isFinite)) return null;
  const samples: GhostSample[] = [];
  for (let i = 0; i < d.length; i += 5) {
    samples.push({ t: d[i] / 100, z: d[i + 1] / 100, x: d[i + 2] / 100, y: d[i + 3] / 100, air: d[i + 4] ? 1 : 0 });
  }
  return samples;
}
