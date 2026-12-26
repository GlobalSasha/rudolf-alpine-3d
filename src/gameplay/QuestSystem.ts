import type { PlayerProfile, QuestKind, QuestProgress } from '../core/Contracts';
import { TRACK_LIST } from '../data/tracks';
import type { Medal } from './Medals';

export const RANK_TITLES = [
  'Снежный новичок',
  'Покоритель холмов',
  'Друг снеговиков',
  'Карвер Альп',
  'Ловец звёзд',
  'Мастер трамплинов',
  'Вихрь склона',
  'Покоритель пиков',
  'Легенда долины',
  'Хранитель Рождества',
] as const;

const QUESTS_PER_RANK = 3;
const ACTIVE_QUESTS = 3;
/** Targets grow after this many finished quests, twice at most */
const QUESTS_PER_LEVEL = 8;

export interface RankInfo {
  rank: number;
  title: string;
  /** Quests done towards the next rank, out of `nextRankNeed`. The bar stays full at the top rank. */
  inRankProgress: number;
  nextRankNeed: number;
  isMax: boolean;
}

export interface RunQuestSummary {
  giftsCollected: number;
  maxStompStreak: number;
  tricksCount: number;
  boostUses: number;
  slalomGates: number;
  /** Stars the profile did not have before this run */
  newStars: number;
  cleanFinish: boolean;
  isDailyRun: boolean;
  isDuel: boolean;
}

interface QuestSpec {
  kind: QuestKind;
  /** Target and reward for each level */
  levels: ReadonlyArray<readonly [target: number, reward: number]>;
  title: (target: number) => string;
  /** What one run adds */
  gain: (s: RunQuestSummary) => number;
  /** Has to be done within one run, so the best run counts instead of the sum */
  singleRun?: boolean;
}

/** In the order they are handed out: the first three make an easy start. */
const QUESTS: readonly QuestSpec[] = [
  {
    kind: 'gifts_run', levels: [[12, 30], [20, 45], [30, 60]], singleRun: true,
    title: n => `Собери ${n} подарков за один спуск`, gain: s => s.giftsCollected,
  },
  {
    kind: 'boost_uses', levels: [[3, 30], [6, 45], [10, 60]],
    title: n => `Включи Северное ускорение ${n} ${n < 5 ? 'раза' : 'раз'}`, gain: s => s.boostUses,
  },
  {
    kind: 'collect_star', levels: [[1, 50]],
    title: () => 'Найди новую звезду трассы', gain: s => s.newStars,
  },
  {
    kind: 'tricks_run', levels: [[3, 40], [5, 55], [8, 70]], singleRun: true,
    title: n => `Сделай трюки за один спуск: ${n}`, gain: s => s.tricksCount,
  },
  {
    kind: 'gifts_total', levels: [[40, 40], [80, 55], [120, 70]],
    title: n => `Собери ${n} подарков за любые спуски`, gain: s => s.giftsCollected,
  },
  {
    kind: 'clean_finish', levels: [[1, 40], [2, 60], [3, 80]],
    title: n => (n === 1 ? 'Доедь до финиша без падений' : `Доедь до финиша без падений: ${n} раза`),
    gain: s => (s.cleanFinish ? 1 : 0),
  },
  {
    kind: 'daily_run', levels: [[1, 50]],
    title: () => 'Пройди «Заезд дня»', gain: s => (s.isDailyRun ? 1 : 0),
  },
  {
    kind: 'stomp_streak', levels: [[2, 40], [3, 60], [4, 80]], singleRun: true,
    title: n => `Чистые приземления подряд: ${n}`, gain: s => s.maxStompStreak,
  },
  {
    kind: 'slalom_gates', levels: [[3, 40], [6, 50], [9, 65]],
    title: n => `Проедь слаломные ворота: ${n}`, gain: s => s.slalomGates,
  },
  {
    kind: 'duel_finish', levels: [[1, 50]],
    title: () => 'Доедь до финиша в дуэли с Груммом', gain: s => (s.isDuel ? 1 : 0),
  },
];

const specOf = (kind: QuestKind) => QUESTS.find(q => q.kind === kind);

export function getRankInfo(completedQuests: number): RankInfo {
  const done = Math.max(0, Math.floor(completedQuests) || 0);
  const rank = Math.min(RANK_TITLES.length, 1 + Math.floor(done / QUESTS_PER_RANK));
  const isMax = rank === RANK_TITLES.length;
  return {
    rank, title: RANK_TITLES[rank - 1], isMax,
    inRankProgress: isMax ? QUESTS_PER_RANK : done % QUESTS_PER_RANK, nextRankNeed: QUESTS_PER_RANK,
  };
}

function ownsEveryStar(profile: PlayerProfile): boolean {
  return TRACK_LIST.every(t => profile.stars[t.id]?.every(Boolean));
}

/** Tops the profile up to three unfinished quests of different kinds, none of them impossible or in `avoid`. */
function refill(profile: PlayerProfile, avoid: ReadonlySet<QuestKind>): QuestProgress[] {
  const possible = (kind: QuestKind) => specOf(kind) !== undefined && !(kind === 'collect_star' && ownsEveryStar(profile));
  const active: QuestProgress[] = [];
  const taken = (kind: QuestKind) => active.some(q => q.kind === kind);
  for (const q of profile.activeQuests) {
    if (active.length < ACTIVE_QUESTS && !q.completed && possible(q.kind) && !taken(q.kind)) active.push(q);
  }
  for (let i = profile.questCounter; active.length < ACTIVE_QUESTS; i++) {
    const { kind, levels, title } = QUESTS[i % QUESTS.length];
    if (taken(kind) || avoid.has(kind) || !possible(kind)) continue;
    const level = Math.min(levels.length - 1, Math.floor(profile.completedQuests / QUESTS_PER_LEVEL));
    const [target, rewardCookies] = levels[level];
    active.push({
      id: `quest-${profile.questCounter++}`, kind, title: title(target), target, progress: 0, rewardCookies, completed: false,
    });
  }
  profile.activeQuests = active;
  return active;
}

export function ensureThreeQuests(profile: PlayerProfile): QuestProgress[] {
  return refill(profile, new Set());
}

/**
 * Counts a finished run towards the active quests and replaces the finished ones.
 * `bonusCookies` is only reported: the caller adds it to the rest of the run's cookies.
 */
export function evaluateRunQuests(profile: PlayerProfile, summary: RunQuestSummary): {
  completedTitles: string[];
  bonusCookies: number;
  rankUp: { rank: number; title: string } | null;
} {
  const before = getRankInfo(profile.completedQuests).rank;
  const completedTitles: string[] = [];
  const completedKinds = new Set<QuestKind>();
  let bonusCookies = 0;
  // A star quest is judged before it can be dropped for want of stars left to find.
  for (const quest of profile.activeQuests) {
    const spec = specOf(quest.kind);
    if (!spec || quest.completed) continue;
    const gain = spec.gain(summary);
    quest.progress = Math.min(quest.target, spec.singleRun ? Math.max(quest.progress, gain) : quest.progress + gain);
    if (quest.progress < quest.target) continue;
    quest.completed = true;
    profile.completedQuests++;
    completedKinds.add(quest.kind);
    completedTitles.push(quest.title);
    bonusCookies += quest.rewardCookies;
  }
  refill(profile, completedKinds);
  const { rank, title } = getRankInfo(profile.completedQuests);
  return { completedTitles, bonusCookies, rankUp: rank > before ? { rank, title } : null };
}

/** Gingerbread for a new star, handed over right at the pick-up. */
export const STAR_COOKIES = 25;
const MEDAL_COOKIES: Record<Medal, number> = { none: 0, bronze: 10, silver: 20, gold: 35 };

/** Gingerbread for a finished run, quests not included. */
export function getRunCookies(run: { gifts: number; medal: Medal; newStars: number; newSticker: boolean }): number {
  return 15 + Math.floor(run.gifts / 3) + MEDAL_COOKIES[run.medal] + run.newStars * STAR_COOKIES + (run.newSticker ? 80 : 0);
}
