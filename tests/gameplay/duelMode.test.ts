import { describe, expect, it } from 'vitest';
import { TRACKS } from '../../src/data/tracks';
import { TrackSurface } from '../../src/world/Surface';
import {
  buildDuelLiveSnapshot,
  computeDuelGearPlacement,
  createDuelRivalState,
  finalizeDuelResult,
  pickRandomDuelGear,
  sampleDuelGearCornerClearances,
  stepDuelRival,
} from '../../src/gameplay/DuelRival';
import type { GearType, TrackId } from '../../src/core/Contracts';

/** Deterministic PRNG (mulberry32) so statistical balance tests are 100% reproducible. */
function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('Duel Mode — Rudolf vs Grinch', () => {
  it('picks Grinch gear randomly across all 4 gear types', () => {
    const rng = makeRng(20261225);
    const counts: Record<GearType, number> = { ski: 0, snowboard: 0, sled: 0, saucer: 0 };
    for (let i = 0; i < 400; i++) {
      counts[pickRandomDuelGear(rng)] += 1;
    }
    for (const g of ['ski', 'snowboard', 'sled', 'saucer'] as const) {
      expect(counts[g]).toBeGreaterThan(70);
      expect(counts[g]).toBeLessThan(130);
    }
  });

  it('keeps Grinch competitive with ~50% win rate across full simulated races on real tracks', () => {
    const trackIds: TrackId[] = ['sunnegga', 'arlberg', 'streif', 'starspire'];
    const surfaces = Object.fromEntries(trackIds.map((id) => [id, new TrackSurface(TRACKS[id])]));
    const rng = makeRng(424242);

    const totalRaces = 80;
    let grinchWins = 0;
    let rudolfWins = 0;

    for (let race = 0; race < totalRaces; race++) {
      const id = trackIds[race % trackIds.length]!;
      const track = TRACKS[id];
      const surface = surfaces[id]!;
      const gifts = surface.getGifts();
      const duel = createDuelRivalState(track, surface, gifts.length, rng);

      // Simulate an authentic average human player skiing down the track (~23.5 m/s average with slight race variance)
      const playerPace = 22.8 + (rng() - 0.5) * 1.4;
      let playerZ = 2.0;
      let playerTime = 0;
      const dt = 0.05;

      while (playerZ < track.length && playerTime < 140) {
        playerTime += dt;
        const sample = surface.sampleSurface(0, playerZ);
        const ahead = surface.sampleSurface(0, Math.min(track.length, playerZ + 16));
        const slope = Math.max(0.06, (sample.height - ahead.height) / 16);
        const speed = playerPace * (1 + Math.min(0.35, (slope - 0.16) * 1.2));
        playerZ += speed * dt;

        stepDuelRival(
          duel,
          dt,
          track,
          surface,
          gifts,
          {
            position: { x: sample.centerX, y: sample.height, z: playerZ },
            speed,
            progress: Math.min(1, playerZ / track.length),
            finished: playerZ >= track.length,
            wipeoutCount: 0,
            mode: 'ground',
          },
          rng,
        );
      }

      const result = finalizeDuelResult(duel, playerTime, track.length);
      expect(Number.isFinite(result.timeSeconds)).toBe(true);
      expect(result.score).toBeGreaterThan(0);
      expect(result.maxSpeedKmh).toBeGreaterThan(40);
      expect(result.giftsCollected).toBeGreaterThanOrEqual(0);
      expect(result.giftsCollected).toBeLessThanOrEqual(gifts.length);

      if (result.winner === 'grinch') grinchWins += 1;
      else if (result.winner === 'rudolf') rudolfWins += 1;
    }

    const grinchWinRate = grinchWins / totalRaces;
    // True ~50% competitive balance band (40%..60%)
    expect(grinchWinRate).toBeGreaterThanOrEqual(0.4);
    expect(grinchWinRate).toBeLessThanOrEqual(0.6);
    expect(rudolfWins).toBeGreaterThan(25);
  });

  it('reports live gap snapshot and accurate finish comparison metrics', () => {
    const track = TRACKS.sunnegga;
    const surface = new TrackSurface(track);
    const gifts = surface.getGifts();
    const rng = makeRng(777);
    const duel = createDuelRivalState(track, surface, gifts.length, rng, 'snowboard');

    const snap = buildDuelLiveSnapshot(duel, {
      position: { x: 0, y: 0, z: duel.position.z + 15 },
      progress: 0.05,
    });
    expect(snap.gear).toBe('snowboard');
    expect(snap.gapMeters).toBe(15);
    expect(snap.grinchFinished).toBe(false);

    duel.finished = true;
    duel.finishTimeSeconds = 52.4;
    duel.giftsCollected = 19;
    duel.score = 14800;
    duel.tricksCount = 4;
    duel.maxSpeedKmh = 88.6;

    const grinchWin = finalizeDuelResult(duel, 54.1, track.length);
    expect(grinchWin.winner).toBe('grinch');
    expect(grinchWin.timeSeconds).toBe(52.4);
    expect(grinchWin.giftsCollected).toBe(19);
    expect(grinchWin.maxSpeedKmh).toBe(89);

    const rudolfWin = finalizeDuelResult(duel, 50.8, track.length);
    expect(rudolfWin.winner).toBe('rudolf');
  });

  it('stays close and fair for a casual ~16 m/s human player without running far ahead', () => {
    const surface = new TrackSurface(TRACKS.bellevarde);
    const gifts = surface.getGifts();
    const rng = makeRng(991122);
    let maxGap = 0;

    for (let race = 0; race < 20; race++) {
      const duel = createDuelRivalState(TRACKS.bellevarde, surface, gifts.length, rng);
      let playerZ = 2.0;
      let playerTime = 0;
      const dt = 0.05;

      while (playerZ < TRACKS.bellevarde.length && playerTime < 180) {
        playerTime += dt;
        const speed = 15.8;
        playerZ += speed * dt;
        stepDuelRival(
          duel,
          dt,
          TRACKS.bellevarde,
          surface,
          gifts,
          {
            position: { x: 0, y: 0, z: playerZ },
            speed,
            progress: Math.min(1, playerZ / TRACKS.bellevarde.length),
            finished: playerZ >= TRACKS.bellevarde.length,
            wipeoutCount: 1,
            mode: 'ground',
          },
          rng,
        );
        if (!duel.finished) {
          maxGap = Math.max(maxGap, Math.abs(duel.position.z - playerZ));
        }
      }

      if (duel.finishTimeSeconds !== null) {
        expect(playerTime - duel.finishTimeSeconds).toBeLessThan(12);
      }
    }

    // Grinch should stay excitingly close visually rather than bolting 200m+ ahead
    expect(maxGap).toBeLessThan(95);
  });

  it('keeps all 4 corners of Grumm snowboard and skis above snow across steep, curved, and banked slopes', () => {
    const steepTracks: TrackId[] = ['mausefalle', 'streif', 'starspire'];
    for (const id of steepTracks) {
      const track = TRACKS[id];
      const surface = new TrackSurface(track);
      for (const gear of ['snowboard', 'ski'] as const) {
        const duel = createDuelRivalState(track, surface, 0, makeRng(101), gear);
        for (let z = 25; z < track.length - 40; z += 45) {
          const center = surface.sampleSurface(0, z);
          for (const bank of [-0.55, -0.32, 0, 0.32, 0.55]) {
            const x = center.centerX + Math.sin(z * 0.03) * (center.trackHalfWidth * 0.45);
            const g = surface.sampleSurface(x, z);
            const pos = { x, y: g.height, z };
            const yaw = Math.sin(z * 0.02) * 0.35;
            const placement = computeDuelGearPlacement(pos, yaw, bank, gear, surface);
            const clearances = sampleDuelGearCornerClearances(
              {
                position: pos,
                surfaceNormal: placement.surfaceNormal,
                boardClearanceY: placement.boardClearanceY,
                yaw,
                bank,
                gear,
                airborne: false,
              },
              surface,
            );
            expect(clearances).toHaveLength(4);
            for (const c of clearances) {
              expect(c).toBeGreaterThanOrEqual(0.01);
            }
          }
        }
        // Also step through the real race loop on this steep track and verify zero corner sinking
        let playerZ = 2;
        for (let step = 0; step < 320; step++) {
          playerZ += 20 * 0.05;
          stepDuelRival(
            duel,
            0.05,
            track,
            surface,
            [],
            {
              position: { x: 0, y: 0, z: playerZ },
              speed: 20,
              progress: Math.min(1, playerZ / track.length),
              finished: false,
              wipeoutCount: 0,
              mode: 'ground',
            },
            makeRng(step + 5),
          );
          if (!duel.airborne) {
            const clearances = sampleDuelGearCornerClearances(duel, surface);
            for (const c of clearances) {
              expect(c).toBeGreaterThanOrEqual(0.005);
            }
          }
        }
      }
    }
  });
});
