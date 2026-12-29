import { describe, expect, it } from 'vitest';
import { TRACKS } from '../../src/data/tracks';
import { TrackSurface } from '../../src/world/Surface';
import { AlpineResortProps } from '../../src/world/AlpineProps';
import { createInitialRiderState, stepRiderPhysics } from '../../src/physics/RiderPhysics';
import { SlopeWorld } from '../../src/world/SlopeWorld';
import type { ObstacleCollider, RiderInput, TrackId, WeatherState } from '../../src/core/Contracts';

const neutral: RiderInput = {
  steer: 0,
  tuck: 0,
  brake: 0,
  jumpPressed: false,
  recoverPressed: false,
  boost: false,
};

const calm: WeatherState = {
  kind: 'sun',
  sunIntensity: 1,
  snowfall: 0,
  fogDensity: 0.001,
  wind: { x: 0, y: 0, z: 0 },
  sparkleStrength: 1,
  skyTopHex: 0,
  skyHorizonHex: 0,
  sunColorHex: 0,
  ambientColorHex: 0,
};

describe('Off-piste granite boulder & forest tree collisions', () => {
  it('registers Rock_SteepClusterGranite colliders cleanly outside the piste shoulder', () => {
    const ids: TrackId[] = ['sunnegga', 'streif', 'bellevarde'];
    for (const id of ids) {
      const track = TRACKS[id];
      const surface = new TrackSurface(track);
      const props = new AlpineResortProps(surface, track, null);
      props.build();
      const colliders = props.getStructureColliders();
      const granite = colliders.filter((c) => c.id.includes('granite-cluster'));
      expect(granite.length).toBeGreaterThan(0);

      for (const b of granite) {
        const center = surface.sampleSurface(0, b.z);
        const dist = Math.abs(b.x - center.centerX);
        // Never narrows the groomed piste or start/finish lanes
        expect(dist - b.radius).toBeGreaterThanOrEqual(center.trackHalfWidth + 1.55);
      }

      surface.registerObstacles(colliders);
      const target = granite[0]!;
      const nearby = surface.getObstaclesNear(target.z, 2);
      expect(nearby.some((o) => o.id === target.id)).toBe(true);
      props.dispose();
    }
  });

  it('prevents Rudolf from riding straight through shoulder granite boulders or off-piste trees', () => {
    const track = TRACKS.sunnegga;
    const surface = new TrackSurface(track);
    const props = new AlpineResortProps(surface, track, null);
    props.build();
    const colliders = props.getStructureColliders();
    const boulder = colliders.find((c) => c.id.includes('granite-cluster'))!;
    expect(boulder).toBeDefined();

    // Add a synthetic off-piste spruce right in the off-piste corridor too
    const spruce: ObstacleCollider = {
      id: 'test-offpiste-spruce',
      kind: 'tree',
      x: surface.sampleSurface(0, 120).centerX + surface.sampleSurface(0, 120).trackHalfWidth + 6.0,
      y: surface.sampleSurface(
        surface.sampleSurface(0, 120).centerX + surface.sampleSurface(0, 120).trackHalfWidth + 6.0,
        120,
      ).height,
      z: 120,
      radius: 0.72,
      height: 8.5,
    };
    surface.registerObstacles([...colliders, spruce]);

    for (const target of [boulder, spruce]) {
      const r = createInitialRiderState('ski', surface);
      const startZ = target.z - target.radius - 5.5;
      const g = surface.sampleSurface(target.x, startZ);
      r.position = { x: target.x, y: g.height, z: startZ };
      r.lastSafePos = { ...r.position };
      r.heading = { x: 0, y: 0, z: 1 };
      r.velocity = { x: 0, y: 0, z: 18 };
      r.speed = 18;

      let hitTarget = false;
      for (let i = 0; i < 120; i++) {
        stepRiderPhysics(r, neutral, surface, calm, 1 / 120);
        if (r.lastImpact?.obstacleId === target.id) {
          hitTarget = true;
          break;
        }
        // Assert Rudolf never crosses through the center of the obstacle
        const dz = Math.abs(r.position.z - target.z);
        const dx = Math.abs(r.position.x - target.x);
        if (dz < target.radius * 0.6 && dx < target.radius * 0.6 && r.mode !== 'wipeout') {
          throw new Error(`Rider passed straight through ${target.id} at dist=${Math.hypot(dx, dz).toFixed(2)}`);
        }
      }
      expect(hitTarget).toBe(true);
    }

    props.dispose();
  });

  it('uses a pooled InstancedMesh for SlopeWorld bursts without adding meshes to group during riding', () => {
    const track = TRACKS.sunnegga;
    const surface = new TrackSurface(track);
    const gifts = surface.getGifts();
    const world = new SlopeWorld(surface, track, gifts, surface.getAllObstacles());
    const initialChildren = world.group.children.length;

    world.sparkNearMiss({ x: 0, y: 2, z: 10 }, 1, { x: 0, y: 0, z: 20 });
    world.sparkNearMiss({ x: 1, y: 2, z: 20 }, -1, { x: 0, y: 0, z: 22 });
    world.update(0.016, 1.0, undefined, undefined, { x: 0, y: 2, z: 15 });

    // Zero dynamic THREE.Mesh children added to SlopeWorld.group!
    expect(world.group.children.length).toBe(initialChildren);
    world.dispose();
  });
});
