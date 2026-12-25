import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { TRACKS, TRACK_LIST } from '../../src/data/tracks';
import { createInitialRiderState } from '../../src/physics/RiderPhysics';
import { PenguinSkiSquad } from '../../src/world/PenguinSkiSquad';
import { TrackSurface } from '../../src/world/Surface';

describe('PenguinSkiSquad (пингвины на лыжах, сноубордах и бобслее)', () => {
  it('spawns a group of 3-4 penguins (freestyle or 4-seat bobsled) safely on every track', () => {
    for (const track of TRACK_LIST) {
      const surface = new TrackSurface(track);
      const freestyle = new PenguinSkiSquad(surface, track, () => 0.7, 'freestyle');
      expect(freestyle.getMode()).toBe('freestyle');
      expect(freestyle.getMemberCount()).toBeGreaterThanOrEqual(3);
      expect(freestyle.getMemberCount()).toBeLessThanOrEqual(4);
      expect(freestyle.getTriggerZ()).toBeGreaterThan(100);
      expect(freestyle.getTriggerZ()).toBeLessThan(track.length - 180);
      freestyle.dispose();

      const bobsled = new PenguinSkiSquad(surface, track, () => 0.2, 'bobsled');
      expect(bobsled.getMode()).toBe('bobsled');
      expect(bobsled.getMemberCount()).toBe(4);
      bobsled.dispose();
    }
  });

  for (const mode of ['freestyle', 'bobsled'] as const) {
    it(`${mode}: enters, cuts across Rudolf, awards dodge bonus, zooms away, and disposes cleanly`, () => {
      const surface = new TrackSurface(TRACKS.sunnegga);
      const squad = new PenguinSkiSquad(surface, TRACKS.sunnegga, () => 0.25, mode);
      const rider = createInitialRiderState('ski', surface);
      rider.speed = 22;
      rider.velocity = { x: 0, y: 0, z: 22 };

      rider.position = { x: 0, y: surface.sampleSurface(0, 50).height, z: 50 };
      expect(squad.update(0.016, 0.5, rider)).toBeNull();
      expect(squad.getPhase()).toBe('waiting');

      const tz = squad.getTriggerZ() + 2;
      rider.position = { x: 0, y: surface.sampleSurface(0, tz).height, z: tz };
      const entered = squad.update(0.016, 1.0, rider);
      expect(entered?.kind).toBe('entered');
      expect(entered?.mode).toBe(mode);
      expect(squad.group.visible).toBe(true);

      let sawDodged = false;
      let time = 1.0;
      for (let step = 0; step < 320; step++) {
        time += 0.05;
        rider.position.z += rider.speed * 0.05;
        rider.position.x = surface.sampleSurface(0, rider.position.z).centerX + 13;
        rider.position.y = surface.sampleSurface(rider.position.x, rider.position.z).height;
        const ev = squad.update(0.05, time, rider);
        if (ev?.kind === 'dodged') {
          sawDodged = true;
          expect(ev.bonusPoints).toBe(mode === 'bobsled' ? 250 : 200);
        }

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
  }

  it('triggers a playful bump event with cooldown on both freestyle and bobsled collisions', () => {
    for (const mode of ['freestyle', 'bobsled'] as const) {
      const surface = new TrackSurface(TRACKS.starspire);
      const squad = new PenguinSkiSquad(surface, TRACKS.starspire, () => 0.1, mode);
      const rider = createInitialRiderState('snowboard', surface);
      rider.speed = 20;
      rider.position = { x: 0, y: surface.sampleSurface(0, 200).height, z: 200 };

      squad.forceSpawnAt(200, rider, mode);
      for (let i = 0; i < 40; i++) {
        squad.update(0.05, i * 0.05, rider);
      }
      expect(squad.getPhase()).toBe('play');

      const target = squad.getMemberPositions()[0]!;
      rider.position = { x: target.x, y: target.y, z: target.z };
      const bump = squad.update(0.016, 2.5, rider);
      expect(bump?.kind).toBe('bumped');
      expect(bump?.mode).toBe(mode);
      expect(squad.update(0.016, 2.52, rider)).toBeNull();
      squad.dispose();
    }
  });

  it('aligns the penguin bobsled nose downhill flush with the slope normal (no uphill tilt)', () => {
    const surface = new TrackSurface(TRACKS.streif);
    const squad = new PenguinSkiSquad(surface, TRACKS.streif, () => 0.1, 'bobsled');
    const rider = createInitialRiderState('ski', surface);
    rider.speed = 22;
    const z = 420;
    const c = surface.sampleSurface(0, z);
    rider.position = { x: c.centerX, y: c.height, z };

    squad.forceSpawnAt(z, rider, 'bobsled');
    squad.update(0.05, 1.0, rider);

    const bobsledObj = squad.group.children[0];
    expect(bobsledObj).toBeDefined();
    const nose = new THREE.Vector3(0, 0, 2.0).applyQuaternion(bobsledObj!.quaternion);
    const tail = new THREE.Vector3(0, 0, -2.0).applyQuaternion(bobsledObj!.quaternion);
    // On a downhill slope (+Z descends), nose (+Z) MUST be strictly lower than tail (-Z)!
    expect(nose.y).toBeLessThan(tail.y - 0.1);
    squad.dispose();
  });
});
