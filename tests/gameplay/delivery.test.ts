import { describe, expect, it, vi } from 'vitest';
import { ScoreSystem } from '../../src/gameplay/ScoreSystem';
import { TRACK_LIST } from '../../src/data/tracks';
import { renderRunReplaySvg } from '../../src/ui/TrackMiniMap';
import { DeliveryPlaza } from '../../src/world/DeliveryPlaza';

describe('New Year delivery', () => {
  it('keeps the complete route bounded and finds peaks between samples', () => {
    const score = new ScoreSystem();
    score.startRun('sunnegga', 'ski', 1);
    for (let i = 0; i <= 2000; i++) {
      const kmh = i === 501 ? 98 : 35;
      score.update(0.1, kmh / 3.6, true);
      score.recordTelemetry(i / 2000, 0.3, kmh);
      if (i % 20 === 0) score.recordEvent(i / 2000, 0.3, 'rail');
    }
    const result = score.finalizeRun().result;
    expect(result.telemetry!.length).toBeLessThanOrEqual(240);
    expect(result.telemetry![0].progress).toBe(0);
    expect(result.telemetry!.at(-1)?.progress).toBe(1);
    expect(result.events).toHaveLength(60);
    expect(result.events!.filter(e => e.kind === 'peak')).toEqual([{progress:501/2000, lateral:0.3, kind:'peak'}]);
    expect(result.breakdown?.railsCount).toBe(101);
    score.startRun('sunnegga', 'ski', 1);
    expect(score.finalizeRun().result.events).toEqual([]);
  });

  it('reconciles all points and awards the clean bonus only on eligible runs', () => {
    const score = new ScoreSystem();
    score.startRun('sunnegga','ski',1);
    score.update(5, 5, true);
    score.collectGift({points:100,golden:false});
    score.addTrickPoints(175);
    score.recordEvent(.4,0,'trick');
    score.addBonusPoints(20);
    const {result} = score.finalizeRun();
    expect(result.score).toBe(545);
    expect(score.getLeaderboard()[0]).not.toHaveProperty('telemetry');
    expect(score.getLeaderboard()[0]).not.toHaveProperty('events');
    expect(result.breakdown).toEqual({gifts:100,tricks:175,speed:20,cleanBonus:250,tricksCount:1,railsCount:0,wipeouts:0});
    score.startRun('sunnegga','ski',1);
    score.update(6,5,true);
    score.onWipeout();
    expect(score.finalizeRun().result.score).toBe(0);
  });

  it('lands each pooled parcel once, including across large frame steps', () => {
    const plaza = new DeliveryPlaza(8,0,0,0);
    const landed = vi.fn();
    plaza.trigger(35,landed);
    plaza.update(.8);
    expect(landed).not.toHaveBeenCalled();
    plaza.update(1.31);
    plaza.update(1);
    expect(landed).toHaveBeenCalledTimes(20);
    plaza.trigger(0,landed);
    plaza.update(3);
    expect(landed).toHaveBeenCalledTimes(20);
  });

  it('renders every legacy course and distinguishes lateral paths', () => {
    for (const track of TRACK_LIST) {
      expect(renderRunReplaySvg(track)).not.toMatch(/NaN|undefined|Infinity/);
      const replay = (lateral: number) => renderRunReplaySvg(track, [0,.5,1].map(progress => ({progress,lateral,speedKmh:40})));
      expect(replay(-1)).not.toEqual(replay(1));
    }
  });
});
