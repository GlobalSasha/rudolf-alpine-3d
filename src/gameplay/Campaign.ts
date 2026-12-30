import type {
  CampaignLiveTarget,
  CampaignProgressState,
  CampaignRunOutcome,
  HatId,
  TrackDifficulty,
  TrackId,
  TrailId,
} from '../core/Contracts';
import { TRACKS } from '../data/tracks';
import { getMedalThresholds } from './Medals';

export interface CampaignChapterDef {
  index: number;
  title: string;
  subtitle: string;
  icon: string;
  trackIds: TrackId[];
  rewardCookies: number;
  rewardHat?: HatId;
  rewardTrail?: TrailId;
  rewardLabel: string;
}

export interface CampaignStageDef {
  index: number;
  chapterIndex: number;
  chapterTitle: string;
  chapterIcon: string;
  trackId: TrackId;
  trackName: string;
  difficulty: TrackDifficulty;
  isBoss: boolean;
  /** Target times (seconds) for 1★, 2★, 3★ (strictly decreasing). */
  timeTargets: [number, number, number];
  /** Target scores for 1★, 2★, 3★ (strictly increasing). */
  scoreTargets: [number, number, number];
}

export const CAMPAIGN_CHAPTERS: ReadonlyArray<CampaignChapterDef> = [
  {
    index: 0,
    title: 'Долина Шале',
    subtitle: 'Разминка на зелёных склонах и первая дуэль с Груммом',
    icon: '🏡',
    trackIds: ['sunnegga', 'vallee_blanche', 'aurora_night', 'starspire'],
    rewardCookies: 60,
    rewardHat: 'santa_gold',
    rewardLabel: '+60 пряников и Золотой Санта',
  },
  {
    index: 1,
    title: 'Синие перевалы',
    subtitle: 'Карвинг, ледяные туннели и золотые долины',
    icon: '❄',
    trackIds: ['arlberg', 'matterhorn', 'saslong', 'golden_valley'],
    rewardCookies: 90,
    rewardTrail: 'aurora',
    rewardLabel: '+90 пряников и шлейф «Северное сияние»',
  },
  {
    index: 2,
    title: 'Дикий снег',
    subtitle: 'Свободный фрирайд над облаками и лесные просеки',
    icon: '🌲',
    trackIds: ['bellunese', 'cloud_freeride', 'taiga_glade'],
    rewardCookies: 120,
    rewardTrail: 'frost_crystal',
    rewardLabel: '+120 пряников и шлейф «Морозный кристалл»',
  },
  {
    index: 3,
    title: 'Кубок мира',
    subtitle: 'Скоростные трассы с крутыми виражами и туннелями',
    icon: '🏔',
    trackIds: ['streif', 'eiger', 'le_tunnel', 'lauberhorn'],
    rewardCookies: 160,
    rewardHat: 'aviator',
    rewardLabel: '+160 пряников и Шлем авиатора',
  },
  {
    index: 4,
    title: 'Вершины легенд',
    subtitle: 'Чёрные трассы и гранд-финал против Грумма',
    icon: '👑',
    trackIds: ['mausefalle', 'bellevarde', 'aiguille_midi'],
    rewardCookies: 250,
    rewardHat: 'crown',
    rewardLabel: '+250 пряников и Корона вершины',
  },
];

const DIFFICULTY_SPEEDS: Record<TrackDifficulty, [number, number, number]> = {
  Green: [13.5, 16.5, 19.5],
  Blue: [15.0, 18.2, 21.5],
  Red: [16.2, 19.5, 23.0],
  Black: [17.2, 20.5, 24.2],
};

function computeStageTargets(trackId: TrackId): {
  timeTargets: [number, number, number];
  scoreTargets: [number, number, number];
} {
  const track = TRACKS[trackId];
  const [v1, v2, v3] = DIFFICULTY_SPEEDS[track.difficulty];
  const t1 = Math.round(track.length / v1);
  const t2 = Math.min(t1 - 4, Math.round(track.length / v2));
  const t3 = Math.min(t2 - 4, Math.round(track.length / v3));
  const th = getMedalThresholds(track);
  return {
    timeTargets: [t1, t2, t3],
    scoreTargets: [th.bronze, th.silver, th.gold],
  };
}

export const CAMPAIGN_STAGES: ReadonlyArray<CampaignStageDef> = (() => {
  const out: CampaignStageDef[] = [];
  for (const ch of CAMPAIGN_CHAPTERS) {
    for (const trackId of ch.trackIds) {
      const track = TRACKS[trackId];
      const { timeTargets, scoreTargets } = computeStageTargets(trackId);
      const isBoss = trackId === 'starspire' || trackId === 'aiguille_midi';
      out.push({
        index: out.length,
        chapterIndex: ch.index,
        chapterTitle: ch.title,
        chapterIcon: ch.icon,
        trackId,
        trackName: track.name,
        difficulty: track.difficulty,
        isBoss,
        timeTargets,
        scoreTargets,
      });
    }
  }
  return out;
})();

export function createEmptyCampaignProgress(): CampaignProgressState {
  return { stages: {}, claimedChapters: [] };
}

export function normalizeCampaignProgress(raw: unknown): CampaignProgressState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return createEmptyCampaignProgress();
  }
  const obj = raw as Record<string, unknown>;
  const stages: CampaignProgressState['stages'] = {};
  if (obj.stages && typeof obj.stages === 'object' && !Array.isArray(obj.stages)) {
    for (const [key, val] of Object.entries(obj.stages as Record<string, unknown>)) {
      if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
      const r = val as Record<string, unknown>;
      const starsNum = typeof r.stars === 'number' && Number.isFinite(r.stars)
        ? Math.max(0, Math.min(3, Math.floor(r.stars)))
        : 0;
      const bestTimeSec =
        typeof r.bestTimeSec === 'number' && Number.isFinite(r.bestTimeSec) && r.bestTimeSec > 0
          ? r.bestTimeSec
          : null;
      const bestScore =
        typeof r.bestScore === 'number' && Number.isFinite(r.bestScore) && r.bestScore >= 0
          ? Math.floor(r.bestScore)
          : 0;
      stages[key] = {
        bestTimeSec,
        bestScore,
        stars: starsNum as 0 | 1 | 2 | 3,
        beatGrumm: r.beatGrumm === true,
      };
    }
  }
  const claimedChapters = Array.isArray(obj.claimedChapters)
    ? Array.from(new Set(obj.claimedChapters.filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < CAMPAIGN_CHAPTERS.length)))
    : [];
  return { stages, claimedChapters };
}

export function getCampaignStageByIndex(index: number): CampaignStageDef | undefined {
  return CAMPAIGN_STAGES[index];
}

export function getCampaignStageByTrack(trackId: TrackId): CampaignStageDef | undefined {
  return CAMPAIGN_STAGES.find((s) => s.trackId === trackId);
}

export function getStageStars(progress: CampaignProgressState, stageIndex: number): 0 | 1 | 2 | 3 {
  const stage = CAMPAIGN_STAGES[stageIndex];
  if (!stage) return 0;
  return progress.stages[stage.trackId]?.stars ?? 0;
}

export function getUnlockedStageCount(progress: CampaignProgressState): number {
  let count = 1;
  for (let i = 0; i < CAMPAIGN_STAGES.length - 1; i++) {
    if (getStageStars(progress, i) >= 1) count = i + 2;
    else break;
  }
  return Math.min(CAMPAIGN_STAGES.length, count);
}

export function isStageUnlocked(progress: CampaignProgressState, stageIndex: number): boolean {
  if (stageIndex < 0 || stageIndex >= CAMPAIGN_STAGES.length) return false;
  return stageIndex < getUnlockedStageCount(progress);
}

export function getFrontierStageIndex(progress: CampaignProgressState): number {
  const unlocked = getUnlockedStageCount(progress);
  return Math.max(0, Math.min(CAMPAIGN_STAGES.length - 1, unlocked - 1));
}

export function getCampaignLiveTarget(stageIndex: number): CampaignLiveTarget | null {
  const stage = CAMPAIGN_STAGES[stageIndex];
  if (!stage) return null;
  return {
    stageIndex: stage.index,
    totalStages: CAMPAIGN_STAGES.length,
    chapterIndex: stage.chapterIndex,
    chapterTitle: stage.chapterTitle,
    targetTimeSec: stage.timeTargets[0],
    targetScore: stage.scoreTargets[0],
    goldTimeSec: stage.timeTargets[2],
    goldScore: stage.scoreTargets[2],
    isBoss: stage.isBoss,
  };
}

export function getCampaignSummary(progress: CampaignProgressState): {
  completedStages: number;
  totalStages: number;
  totalStars: number;
  maxStars: number;
  completedChapters: number;
} {
  let completedStages = 0;
  let totalStars = 0;
  for (let i = 0; i < CAMPAIGN_STAGES.length; i++) {
    const s = getStageStars(progress, i);
    if (s >= 1) completedStages++;
    totalStars += s;
  }
  const completedChapters = CAMPAIGN_CHAPTERS.filter((ch) =>
    ch.trackIds.every((id) => (progress.stages[id]?.stars ?? 0) >= 1),
  ).length;
  return {
    completedStages,
    totalStages: CAMPAIGN_STAGES.length,
    totalStars,
    maxStars: CAMPAIGN_STAGES.length * 3,
    completedChapters,
  };
}

export function evaluateCampaignRun(
  progress: CampaignProgressState,
  stageIndex: number,
  run: { timeSeconds: number; score: number; beatGrumm: boolean },
): CampaignRunOutcome {
  const stage = CAMPAIGN_STAGES[stageIndex] ?? CAMPAIGN_STAGES[0]!;
  const [t1, t2, t3] = stage.timeTargets;
  const [s1, s2, s3] = stage.scoreTargets;
  const timePassed = run.timeSeconds <= t1;
  const scorePassed = run.score >= s1;

  let starsEarned: 0 | 1 | 2 | 3 = 0;
  if (timePassed && scorePassed) {
    starsEarned = 1;
    if (run.timeSeconds <= t2 && run.score >= s2) starsEarned = 2;
    if (run.timeSeconds <= t3 && run.score >= s3 && (!stage.isBoss || run.beatGrumm)) {
      starsEarned = 3;
    }
  }

  const prev = progress.stages[stage.trackId];
  const prevStars = prev?.stars ?? 0;
  const bestStars = Math.max(prevStars, starsEarned) as 0 | 1 | 2 | 3;
  const passed = starsEarned >= 1;

  const unlockedBefore = getUnlockedStageCount(progress);
  const willUnlockNext = passed && stage.index === unlockedBefore - 1 && stage.index + 1 < CAMPAIGN_STAGES.length;
  const newlyUnlockedStageIndex = willUnlockNext ? stage.index + 1 : null;
  const newlyUnlockedTrackName = newlyUnlockedStageIndex !== null ? CAMPAIGN_STAGES[newlyUnlockedStageIndex]!.trackName : null;

  const chapter = CAMPAIGN_CHAPTERS[stage.chapterIndex]!;
  const alreadyClaimed = progress.claimedChapters.includes(chapter.index);
  const allChapterDone = chapter.trackIds.every((id) =>
    id === stage.trackId ? bestStars >= 1 : (progress.stages[id]?.stars ?? 0) >= 1,
  );
  const chapterCompleted = allChapterDone && !alreadyClaimed;

  // Reward bonus cookies for new stars earned + chapter bonus
  const newStarsDelta = Math.max(0, bestStars - prevStars);
  const rewardCookies = newStarsDelta * 12 + (chapterCompleted ? chapter.rewardCookies : 0);

  return {
    stageIndex: stage.index,
    totalStages: CAMPAIGN_STAGES.length,
    chapterIndex: stage.chapterIndex,
    chapterTitle: stage.chapterTitle,
    passed,
    starsEarned,
    bestStars,
    timePassed,
    scorePassed,
    targetTimeSec: t1,
    targetScore: s1,
    isBoss: stage.isBoss,
    beatGrumm: run.beatGrumm,
    newlyUnlockedStageIndex,
    newlyUnlockedTrackName,
    chapterCompleted,
    chapterRewardLabel: chapterCompleted ? chapter.rewardLabel : null,
    rewardCookies,
  };
}

export function applyCampaignProgress(
  progress: CampaignProgressState,
  outcome: CampaignRunOutcome,
  runTimeSec: number,
  runScore: number,
): CampaignProgressState {
  const stage = CAMPAIGN_STAGES[outcome.stageIndex];
  if (!stage) return progress;
  const prev = progress.stages[stage.trackId];
  const nextStages = { ...progress.stages };
  nextStages[stage.trackId] = {
    bestTimeSec:
      prev?.bestTimeSec != null ? Math.min(prev.bestTimeSec, runTimeSec) : runTimeSec,
    bestScore: Math.max(prev?.bestScore ?? 0, Math.floor(runScore)),
    stars: outcome.bestStars,
    beatGrumm: Boolean(prev?.beatGrumm || outcome.beatGrumm),
  };
  const nextClaimed = outcome.chapterCompleted && !progress.claimedChapters.includes(outcome.chapterIndex)
    ? [...progress.claimedChapters, outcome.chapterIndex]
    : [...progress.claimedChapters];
  return {
    stages: nextStages,
    claimedChapters: nextClaimed,
  };
}
