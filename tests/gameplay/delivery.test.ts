import { describe, expect, it, vi } from 'vitest';
import { ScoreSystem } from '../../src/gameplay/ScoreSystem';
import { TRACK_LIST } from '../../src/data/tracks';
import { renderRunReplaySvg } from '../../src/ui/TrackMiniMap';
import { InstancedMesh, PointLight } from 'three';
import { SlopeWorld } from '../../src/world/SlopeWorld';
import { TrackSurface } from '../../src/world/Surface';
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

  it('reuses one particle batch and keeps the scene stable through all ten fireworks', () => {
    const track = TRACK_LIST[0];
    const world = new SlopeWorld(new TrackSurface(track), track, [], []);
    const batch = world.group.getObjectByProperty('isInstancedMesh', true) as InstancedMesh;
    const ids = () => {
      const result: number[] = [];
      world.group.traverse(obj => result.push(obj.id));
      return result;
    };
    const initial = ids();
    world.warmFinishEffects(() => expect(batch.visible).toBe(true));
    expect(batch.visible).toBe(false);
    const pop = vi.fn();
    world.triggerFinishFireworks(pop);
    let peak = 0;
    for (let frame = 0; frame < 240; frame++) {
      world.update(1 / 30, frame / 30);
      peak = Math.max(peak, batch.count);
      expect(ids()).toEqual(initial);
      world.group.traverseVisible(obj => {
        if (obj instanceof PointLight) throw new Error('Fireworks changed the scene lighting');
      });
    }
    expect(pop).toHaveBeenCalledTimes(10);
    expect(peak).toBeGreaterThanOrEqual(38);
    expect(batch.count).toBe(0);
    world.dispose();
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
