import { afterEach, describe, expect, it, vi } from 'vitest';
import { Vector3 } from 'three';
import { SnowTrails } from '../../src/render/SnowTrails';
import { createInitialRiderState } from '../../src/physics/RiderPhysics';
import { TrackSurface } from '../../src/world/Surface';
import { TRACKS } from '../../src/data/tracks';

function stubCanvas() {
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  vi.stubGlobal('document', {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => ({
        createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: () => {},
      }),
    }),
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('Snow 2.0 (4x4 Sub-UV plumes, velocity-aligned streaks, rival spray)', () => {
  it('constructs all layers without extra scene children on emit/update and disposes cleanly', () => {
    stubCanvas();
    const trails = new SnowTrails();
    const initialSprayChildren = trails.spray.group.children.length;
    expect(trails.spray.group.getObjectByName('SnowRoosterStreaks')).toBeDefined();
    expect(trails.spray.group.getObjectByName('SnowPowderPlumes')).toBeDefined();

    const surface = new TrackSurface(TRACKS.sunnegga);
    const rider = createInitialRiderState('snowboard', surface);
    rider.speed = 22;
    rider.edgeAngle = 0.48;
    rider.lateralSkid = 2.8;
    rider.velocity = { x: 4, y: -2, z: 21 };

    trails.update(0.016, rider, { x: 1, y: 0, z: 0 }, undefined, new Vector3(0.5, 0.7, 0.4));
    trails.spray.emitRivalSpray(
      { x: 3, y: 0, z: 10 },
      0.1,
      -0.38,
      20,
      { x: 0, y: 1, z: 0 },
      'snowboard',
      0.016,
    );
    trails.update(0.016, rider);

    // Zero runtime child churn inside spray group
    expect(trails.spray.group.children.length).toBe(initialSprayChildren);

    trails.reset();
    trails.dispose();
  });
});
