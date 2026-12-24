import { describe, expect, it } from 'vitest';
import { TRACKS } from '../../src/data/tracks';
import { createInitialRiderState } from '../../src/physics/RiderPhysics';
import { IceReflectionLayer } from '../../src/render/IceReflection';
import { getRenderTuning, QUALITY_PROFILES, resolveQuality } from '../../src/render/Quality';
import { SnowDeformationSystem } from '../../src/render/SnowDeformation';
import { createSnowUniforms } from '../../src/render/SnowMaterial';
import { TrackSurface } from '../../src/world/Surface';

describe('Apple Silicon Ultra profile & 3D snow deformation', () => {
  it('auto-selects ultra on Apple Silicon desktop while keeping non-Apple & touch presets unchanged', () => {
    expect(resolveQuality('auto', { coarsePointer: false, appleSilicon: true, cores: 8 })).toBe('ultra');
    expect(resolveQuality('auto', { coarsePointer: true, appleSilicon: true, cores: 8 })).toBe('medium');
    expect(resolveQuality('auto', { coarsePointer: false, appleSilicon: false, cores: 8 })).toBe('high');
    expect(resolveQuality('ultra', { coarsePointer: false })).toBe('ultra');

    expect(QUALITY_PROFILES.ultra).toEqual({
      gtao: true,
      bloom: true,
      maxPixelRatio: 2.0,
      shadowMapSize: 4096,
    });

    const ultraTuning = getRenderTuning('ultra', false);
    expect(ultraTuning.maxPixelRatio).toBe(2.0);
    expect(ultraTuning.targetFps).toBe(0);
    expect(ultraTuning.snowParticles).toBe(12000);
    expect(ultraTuning.snowDeformation).toBe(true);
    expect(ultraTuning.iceReflections).toBe(true);
    expect(ultraTuning.godRays).toBe(true);
    expect(ultraTuning.secondaryPhysics).toBe(true);

    const mobileTuning = getRenderTuning('medium', true);
    expect(mobileTuning.snowDeformation).toBe(false);
    expect(mobileTuning.iceReflections).toBe(false);
    expect(mobileTuning.godRays).toBe(false);
  });

  it('stamps deep snow grooves + raised rims for all 4 gears and rolls window cleanly without losing tracks', () => {
    const surface = new TrackSurface(TRACKS.sunnegga);
    const deform = new SnowDeformationSystem();
    const uniforms = createSnowUniforms();
    deform.setEnabled(true);

    for (const gear of ['ski', 'snowboard', 'sled', 'saucer'] as const) {
      deform.clear();
      const rider = createInitialRiderState(gear, surface);
      rider.position = { x: 0, y: 0, z: 20 };
      rider.speed = 18;
      rider.edgeAngle = 0.65;
      deform.stampRider(rider);
      rider.position = { x: 0.4, y: 0, z: 22 };
      deform.stampRider(rider);
      deform.bindUniforms(uniforms);

      expect(uniforms.uDeformEnabled.value).toBe(1.0);
      expect(deform.sampleDepthAt(0.2, 21)).toBeGreaterThan(0.15);
      // Displaced snow berm appears beside the trench
      expect(
        Math.max(deform.sampleRimAt(0.95, 21), deform.sampleRimAt(-0.55, 21)),
      ).toBeGreaterThan(0.05);
    }

    // Rolling the window forward by 14 m preserves recently stamped tracks behind the rider
    deform.clear();
    deform.stampCrater(0, 50, 1.0, 0.9, 0.7);
    expect(deform.sampleDepthAt(0, 50)).toBeGreaterThan(0.7);
    deform.updateFocus(0, 64);
    expect(deform.sampleDepthAt(0, 50)).toBeGreaterThan(0.7);

    deform.dispose();
  });

  it('mounts proximity-culled planar ice reflection layer on Starspire rink and disposes cleanly', () => {
    const surface = new TrackSurface(TRACKS.starspire);
    const layer = new IceReflectionLayer(surface, TRACKS.starspire);
    expect(layer.getReflectorCount()).toBe(1);

    layer.setEnabled(true);
    layer.update(100); // far from ice piazza at z=835
    expect(layer.group.children[0].visible).toBe(false);
    layer.update(835); // right on the ice piazza
    expect(layer.group.children[0].visible).toBe(true);
    layer.setEnabled(false);
    expect(layer.group.children[0].visible).toBe(false);

    layer.dispose();
    expect(layer.group.children).toHaveLength(0);
  });
});
