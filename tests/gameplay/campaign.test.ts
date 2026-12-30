import { describe, expect, it } from 'vitest';
import { TRACK_LIST } from '../../src/data/tracks';
import {
  CAMPAIGN_CHAPTERS,
  CAMPAIGN_STAGES,
  createEmptyCampaignProgress,
  evaluateCampaignRun,
  applyCampaignProgress,
  getCampaignSummary,
  getFrontierStageIndex,
  getUnlockedStageCount,
  isStageUnlocked,
} from '../../src/gameplay/Campaign';
import { ProfileStore } from '../../src/gameplay/ProfileStore';

describe('Campaign mode («Кубок Альп»)', () => {
  it('covers all 18 tracks exactly once across 5 chapters with monotonic targets', () => {
    expect(CAMPAIGN_CHAPTERS).toHaveLength(5);
    expect(CAMPAIGN_STAGES).toHaveLength(TRACK_LIST.length);
    const seen = new Set(CAMPAIGN_STAGES.map((s) => s.trackId));
    expect(seen.size).toBe(TRACK_LIST.length);

    for (const s of CAMPAIGN_STAGES) {
      expect(s.timeTargets[0]).toBeGreaterThan(s.timeTargets[1]);
      expect(s.timeTargets[1]).toBeGreaterThan(s.timeTargets[2]);
      expect(s.scoreTargets[0]).toBeLessThan(s.scoreTargets[1]);
      expect(s.scoreTargets[1]).toBeLessThan(s.scoreTargets[2]);
    }
  });

  it('unlocks next stage only when both time AND score targets are met', () => {
    let p = createEmptyCampaignProgress();
    expect(getUnlockedStageCount(p)).toBe(1);
    expect(isStageUnlocked(p, 0)).toBe(true);
    expect(isStageUnlocked(p, 1)).toBe(false);

    const s0 = CAMPAIGN_STAGES[0]!;
    // Fast enough but score too low -> fail
    const failScore = evaluateCampaignRun(p, 0, {
      timeSeconds: s0.timeTargets[0] - 5,
      score: s0.scoreTargets[0] - 10,
      beatGrumm: false,
    });
    expect(failScore.passed).toBe(false);
    expect(failScore.timePassed).toBe(true);
    expect(failScore.scorePassed).toBe(false);
    expect(failScore.newlyUnlockedStageIndex).toBeNull();

    // High score but too slow -> fail
    const failTime = evaluateCampaignRun(p, 0, {
      timeSeconds: s0.timeTargets[0] + 2,
      score: s0.scoreTargets[2] + 500,
      beatGrumm: false,
    });
    expect(failTime.passed).toBe(false);
    expect(failTime.timePassed).toBe(false);
    expect(failTime.scorePassed).toBe(true);

    // Both met -> pass & unlock stage 2!
    const pass = evaluateCampaignRun(p, 0, {
      timeSeconds: s0.timeTargets[1] - 1,
      score: s0.scoreTargets[1] + 100,
      beatGrumm: false,
    });
    expect(pass.passed).toBe(true);
    expect(pass.starsEarned).toBe(2);
    expect(pass.newlyUnlockedStageIndex).toBe(1);
    p = applyCampaignProgress(p, pass, s0.timeTargets[1] - 1, s0.scoreTargets[1] + 100);
    expect(isStageUnlocked(p, 1)).toBe(true);
    expect(getFrontierStageIndex(p)).toBe(1);
  });

  it('requires beating Grumm for 3 stars on boss stages and awards chapter reward once', () => {
    const map = new Map<string, string>();
    const store = new ProfileStore({
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => void map.set(k, v),
    });

    // Clear stages 0, 1, 2
    for (let i = 0; i < 3; i++) {
      const s = CAMPAIGN_STAGES[i]!;
      store.recordCampaignRun(i, {
        timeSeconds: s.timeTargets[2] - 1,
        score: s.scoreTargets[2] + 200,
        beatGrumm: false,
      });
    }

    // Stage 3 is starspire (boss!)
    const boss = CAMPAIGN_STAGES[3]!;
    expect(boss.isBoss).toBe(true);
    const lossRun = store.recordCampaignRun(3, {
      timeSeconds: boss.timeTargets[2] - 1,
      score: boss.scoreTargets[2] + 500,
      beatGrumm: false,
    });
    expect(lossRun.passed).toBe(true);
    expect(lossRun.starsEarned).toBe(2); // capped at 2 without beating Grumm!
    expect(lossRun.chapterCompleted).toBe(true);
    expect(store.getActiveProfile().unlockedHats).toContain('santa_gold');

    const cookiesAfterFirst = store.getActiveProfile().cookies;
    const winRun = store.recordCampaignRun(3, {
      timeSeconds: boss.timeTargets[2] - 2,
      score: boss.scoreTargets[2] + 800,
      beatGrumm: true,
    });
    expect(winRun.starsEarned).toBe(3);
    expect(winRun.chapterCompleted).toBe(false); // never double-claim chapter reward
    expect(store.getActiveProfile().cookies).toBe(cookiesAfterFirst + 12);

    const sum = getCampaignSummary(store.getCampaignProgress());
    expect(sum.completedStages).toBe(4);
    expect(sum.completedChapters).toBe(1);
    expect(sum.totalStars).toBe(12);
  });
});
