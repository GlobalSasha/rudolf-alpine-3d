import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TrackId } from '../../src/core/Contracts';
import { TRACK_LIST, TRACKS } from '../../src/data/tracks';
import { countTrophies, getMedal, getMedalThresholds } from '../../src/gameplay/Medals';
import { ScoreSystem } from '../../src/gameplay/ScoreSystem';

const TABLE: Record<TrackId, [number, number, number]> = {
  sunnegga: [3500, 8100, 13800],
  arlberg: [4500, 10600, 18100],
  streif: [5600, 13100, 22500],
  matterhorn: [5000, 11600, 19900],
  eiger: [6300, 14600, 25100],
  vallee_blanche: [4300, 10100, 17400],
  bellunese: [5200, 12100, 20800],
  saslong: [5000, 11600, 19900],
  lauberhorn: [6700, 15700, 26800],
  le_tunnel: [5800, 13600, 23300],
  mausefalle: [6900, 16100, 27700],
  bellevarde: [7300, 17100, 29400],
  starspire: [6300, 14600, 25100],
  aiguille_midi: [8000, 18700, 32000],
  golden_valley: [5200, 12100, 20800],
  taiga_glade: [5000, 11600, 19900],
  cloud_freeride: [6100, 14200, 24300],
  aurora_night: [4500, 10600, 18200],
};

afterEach(() => vi.unstubAllGlobals());

describe('track medals', () => {
  it('matches the threshold table for all 18 tracks', () => {
    expect(TRACK_LIST).toHaveLength(18);
    for (const t of TRACK_LIST) {
      const [bronze, silver, gold] = TABLE[t.id];
      expect(getMedalThresholds(t), t.id).toEqual({ bronze, silver, gold });
    }
  });

  it('treats each boundary as inclusive', () => {
    const th = getMedalThresholds(TRACKS.sunnegga);
    expect(getMedal(3499, th)).toBe('none');
    expect(getMedal(3500, th)).toBe('bronze');
    expect(getMedal(8099, th)).toBe('bronze');
    expect(getMedal(8100, th)).toBe('silver');
    expect(getMedal(13799, th)).toBe('silver');
    expect(getMedal(13800, th)).toBe('gold');
  });

  it('counts 0/54 with no records and 54/54 with all gold', () => {
    expect(countTrophies(() => 0)).toBe(0);
    expect(countTrophies(() => 1_000_000)).toBe(54);
    expect(countTrophies((id) => (id === 'sunnegga' ? 8100 : 0))).toBe(2);
  });

  it('takes the best score across all four gears', () => {
    const record = (bestScore: number) => ({ bestScore });
    const stored = JSON.stringify({
      'sunnegga:ski': record(100),
      'sunnegga:snowboard': record(4000),
      'sunnegga:sled': record(900),
      'sunnegga:saucer': record(9000),
      'eiger:ski': record(50),
    });
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => (k === 'rudolf_alpine_best_records_v1' ? stored : null),
        setItem: () => {},
      },
    });
    const score = new ScoreSystem();
    expect(score.getBestScore('sunnegga')).toBe(9000);
    expect(score.getBestScore('eiger')).toBe(50);
    expect(score.getBestScore('streif')).toBe(0);
    score.clearLeaderboard();
    expect(score.getBestScore('sunnegga')).toBe(0);
  });
});
