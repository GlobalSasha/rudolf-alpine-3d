import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { AudioEngine } from '../../src/audio/AudioEngine';
import { computeImpactEnergy, SURFACE_IMPACTS } from '../../src/data/surfaceImpacts';
import { CameraController } from '../../src/player/CameraController';
import { WeatherSystem } from '../../src/render/WeatherSystem';

describe('Tech reference improvements', () => {
  it('bounds computeImpactEnergy cleanly within [0, 1] for all surfaces', () => {
    for (const [kind, spec] of Object.entries(SURFACE_IMPACTS)) {
      const k = kind as keyof typeof SURFACE_IMPACTS;
      expect(computeImpactEnergy(0, k)).toBe(0);
      expect(computeImpactEnergy(spec.minSpeed, k)).toBe(0);
      expect(computeImpactEnergy(spec.maxSpeed, k)).toBe(1);
      expect(computeImpactEnergy(spec.maxSpeed + 40, k)).toBe(1);
      expect(computeImpactEnergy(Number.NaN, k)).toBe(0);
      expect(spec.traumaScale).toBeGreaterThan(0);
    }
    expect(computeImpactEnergy(18, 'tree')).toBeGreaterThan(computeImpactEnergy(10, 'tree'));
  });

  it('accumulates, clamps, decays, and resets CameraController trauma', () => {
    const cam = new THREE.PerspectiveCamera(54, 16 / 9, 0.1, 1000);
    const ctrl = new CameraController(cam);
    ctrl.addTrauma(0.6);
    expect(ctrl.getTrauma()).toBeCloseTo(0.6, 5);
    ctrl.addTrauma(0.8);
    expect(ctrl.getTrauma()).toBe(1);
    ctrl.snapTo({ x: 0, y: 2, z: 0 }, { x: 0, y: 1, z: 10 }, 56);
    expect(ctrl.getTrauma()).toBe(0);
    ctrl.addTrauma(0.5);
    const dummyRider = {
      position: { x: 0, y: 0, z: 0 },
      heading: { x: 0, y: 0, z: 1 },
      velocity: { x: 0, y: 0, z: 12 },
      surfaceNormal: { x: 0, y: 1, z: 0 },
      speed: 12,
      edgeAngle: 0,
      mode: 'ground' as const,
      airborneTime: 0,
      trickSeq: 0,
      stompBoost: 0,
      boostActive: false,
      finished: false,
    };
    ctrl.updateRiding(0.1, dummyRider as never);
    expect(ctrl.getTrauma()).toBeLessThan(0.5);
    expect(ctrl.getTrauma()).toBeGreaterThan(0.3);
  });

  it('never repeats consecutive SFX variations and attenuates distant audio cutoff', () => {
    const audio = new AudioEngine();
    let prev = -1;
    for (let i = 0; i < 40; i++) {
      const next = audio.pickVariation('tree', 4);
      expect(next).toBeGreaterThanOrEqual(0);
      expect(next).toBeLessThan(4);
      expect(next).not.toBe(prev);
      prev = next;
    }
    expect(AudioEngine.distanceLowpassHz(0)).toBe(12000);
    expect(AudioEngine.distanceLowpassHz(30)).toBeLessThan(6000);
    expect(AudioEngine.distanceLowpassHz(200)).toBe(650);
  });

  it('tightens yard shadow frustum to 34 m (~30 texels/m) and boosts clear-sun contrast over hemi', () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    const scene = new THREE.Scene();
    const weather = new WeatherSystem(scene, 'sun');
    try {
      weather.setChaletExclusion(true);
      weather.update(1 / 60, new THREE.Vector3(0, 0, 0));
      const extent = weather.sunLight.shadow.camera.right;
      expect(extent).toBe(34);
      expect(weather.sunLight.shadow.mapSize.x / (extent * 2)).toBeCloseTo(30.12, 1);
      expect(weather.sunLight.intensity / weather.hemiLight.intensity).toBeGreaterThan(6);
    } finally {
      weather.dispose();
      vi.unstubAllGlobals();
    }
  });
});
