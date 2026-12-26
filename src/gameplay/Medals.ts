import type { TrackDefinition, TrackId } from '../core/Contracts';
import { TRACK_LIST } from '../data/tracks';

export type Medal = 'none' | 'bronze' | 'silver' | 'gold';

export interface MedalThresholds {
  bronze: number;
  silver: number;
  gold: number;
}

/** 20% golden gifts at 300 points, the rest at 100. */
const AVERAGE_GIFT_POINTS = 140;

const MEDAL_TROPHIES: Record<Medal, number> = { none: 0, bronze: 1, silver: 2, gold: 3 };

export function getMedalThresholds(
  t: Pick<TrackDefinition, 'length' | 'giftCount'>,
): MedalThresholds {
  let comboSum = 0;
  for (let i = 0; i < t.giftCount; i++) comboSum += Math.min(5, 1 + 0.25 * i);
  const par = AVERAGE_GIFT_POINTS * comboSum + t.length;
  const round100 = (percent: number) => Math.round((par * percent) / 10000) * 100;
  return { bronze: round100(15), silver: round100(35), gold: round100(60) };
}

export function getMedal(score: number, th: MedalThresholds): Medal {
  if (score >= th.gold) return 'gold';
  if (score >= th.silver) return 'silver';
  if (score >= th.bronze) return 'bronze';
  return 'none';
}

/** The next medal when the score is at most 15% of its threshold short, otherwise null. */
export function getNearMissMedal(
  score: number,
  th: MedalThresholds,
): { medal: Exclude<Medal, 'none'>; deficit: number } | null {
  const medal = nextMedal(getMedal(score, th));
  if (!medal) return null;
  const deficit = th[medal] - score;
  // In whole hundredths, so that a score exactly 15% short is not lost to rounding.
  return deficit > 0 && deficit * 100 <= th[medal] * 15 ? { medal, deficit } : null;
}

export function nextMedal(current: Medal): Exclude<Medal, 'none'> | null {
  if (current === 'gold') return null;
  return current === 'silver' ? 'gold' : current === 'bronze' ? 'silver' : 'bronze';
}

/** 1/2/3 trophies per bronze/silver/gold track, at most 3 × track count. */
export function countTrophies(best: (id: TrackId) => number): number {
  return TRACK_LIST.reduce(
    (sum, t) => sum + MEDAL_TROPHIES[getMedal(best(t.id), getMedalThresholds(t))],
    0,
  );
}
