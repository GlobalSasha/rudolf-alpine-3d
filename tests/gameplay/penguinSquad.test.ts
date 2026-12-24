import { describe, expect, it } from 'vitest';
import { TRACKS, TRACK_LIST } from '../../src/data/tracks';
import { createInitialRiderState } from '../../src/physics/RiderPhysics';
import { PenguinSkiSquad } from '../../src/world/PenguinSkiSquad';
import { TrackSurface } from '../../src/world/Surface';

describe('PenguinSkiSquad (пингвины на лыжах)', () => {
  it('spawns a group of 3-4 penguins at a random safe point on every track', () => {
    for (const track of TRACK_LIST) {
      const surface = new TrackSurface(track);
      const squad = new PenguinSkiSquad(surface, track, () => 0.35);
      expect(squad.getMemberCount()).toBeGreaterThanOrEqual(3);
      expect(squad.getMemberCount()).toBeLessThanOrEqual(4);
      expect(squad.getTriggerZ()).toBeGreaterThan(100);
      expect(squad.getTriggerZ()).toBeLessThan(track.length - 180);
      expect(squad.group.visible).toBe(false);
      squad.dispose();
    }
  });

  it('enters, plays & cuts across Rudolf, awards dodge bonus, zooms away, and disposes cleanly', () => {
    const surface = new TrackSurface(TRACKS.sunnegga);
    const squad = new PenguinSkiSquad(surface, TRACKS.sunnegga, () => 0.2);
    const rider = createInitialRiderState('ski', surface);
    rider.speed = 22;
    rider.velocity = { x: 0, y: 0, z: 22 };

    // Before triggerZ: stays idle & hidden
    rider.position = { x: 0, y: surface.sampleSurface(0, 50).height, z: 50 };
    expect(squad.update(0.016, 0.5, rider)).toBeNull();
    expect(squad.getPhase()).toBe('waiting');

    // Cross triggerZ: penguins swoop in!
    const tz = squad.getTriggerZ() + 2;
    rider.position = { x: 0, y: surface.sampleSurface(0, tz).height, z: tz };
    const entered = squad.update(0.016, 1.0, rider);
    expect(entered?.kind).toBe('entered');
    expect(squad.group.visible).toBe(true);

    // Advance through play phase & verify penguins hug terrain smoothly and stay finite
    let sawDodged = false;
    let time = 1.0;
    for (let step = 0; step < 320; step++) {
      time += 0.05;
      rider.position.z += rider.speed * 0.05;
      // Steer slightly away from penguin cluster to test clean dodge
      rider.position.x = surface.sampleSurface(0, rider.position.z).centerX + 12;
      rider.position.y = surface.sampleSurface(rider.position.x, rider.position.z).height;
      const ev = squad.update(0.05, time, rider);
      if (ev?.kind === 'dodged') sawDodged = true;

      if (squad.group.visible) {
        for (const p of squad.getMemberPositions()) {
          const groundY = surface.sampleSurface(p.x, p.z).height;
          expect(Number.isFinite(p.y)).toBe(true);
          expect(p.y).toBeGreaterThanOrEqual(groundY - 0.05);
          expect(p.y).toBeLessThanOrEqual(groundY + 1.5);
        }
      }
    }

    expect(sawDodged).toBe(true);
    expect(squad.getPhase()).toBe('done');
    expect(squad.group.visible).toBe(false);

    squad.dispose();
    expect(squad.group.children).toHaveLength(0);
  });

  it('triggers a playful bump event with cooldown when Rudolf clips a cutting penguin', () => {
    const surface = new TrackSurface(TRACKS.starspire);
    const squad = new PenguinSkiSquad(surface, TRACKS.starspire, () => 0.1);
    const rider = createInitialRiderState('snowboard', surface);
    rider.speed = 20;
    rider.position = { x: 0, y: surface.sampleSurface(0, 200).height, z: 200 };

    squad.forceSpawnAt(200, rider);
    // Advance into play phase
    for (let i = 0; i < 40; i++) {
      squad.update(0.05, i * 0.05, rider);
    }
    expect(squad.getPhase()).toBe('play');

    // Place Rudolf right on top of the first penguin
    const target = squad.getMemberPositions()[0]!;
    rider.position = { x: target.x, y: target.y, z: target.z };
    const bump = squad.update(0.016, 2.5, rider);
    expect(bump?.kind).toBe('bumped');

    // Immediate next frame is protected by cooldown
    expect(squad.update(0.016, 2.52, rider)).toBeNull();
    squad.dispose();
  });
});
