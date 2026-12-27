import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { ImpactFlashLight } from '../../src/render/ImpactFlashLight';
import { LightBeams, type LightBeamSpec } from '../../src/render/LightBeams';

const LANTERNS: LightBeamSpec[] = [
  { x: -4, y: 3.2, z: -20 },
  { x: 4, y: 3.2, z: -24, height: 3, topRadius: 0.1, bottomRadius: 1.2 },
  { x: -6, y: 3.4, z: -30, color: 0xffb060, opacity: 0.2 },
  { x: 6, y: 3.4, z: -34, yaw: 0.6, pitch: 0.2 },
];

function instancedMeshes(root: THREE.Object3D): THREE.InstancedMesh[] {
  const found: THREE.InstancedMesh[] = [];
  root.traverse(obj => { if (obj instanceof THREE.InstancedMesh) found.push(obj); });
  return found;
}

function pointLights(root: THREE.Object3D): THREE.PointLight[] {
  return root.children.filter((obj): obj is THREE.PointLight => obj instanceof THREE.PointLight);
}

function expectFiniteBeams(mesh: THREE.InstancedMesh) {
  expect(Array.from(mesh.instanceMatrix.array).every(Number.isFinite)).toBe(true);
  if (mesh.instanceColor) expect(Array.from(mesh.instanceColor.array).every(Number.isFinite)).toBe(true);
  const material = mesh.material as THREE.Material & { uniforms?: Record<string, THREE.IUniform> };
  expect(Number.isFinite(material.opacity)).toBe(true);
  for (const [name, { value }] of Object.entries(material.uniforms ?? {})) {
    if (typeof value === 'number') expect(Number.isFinite(value), name).toBe(true);
  }
}

describe('LightBeams', () => {
  it('builds nothing when disabled for mobileLite', () => {
    const beams = new LightBeams(LANTERNS, false);
    expect(beams.mesh).toBeNull();
    expect(beams.beamCount).toBe(0);
    expect(beams.visible).toBe(false);
    expect(instancedMeshes(beams)).toHaveLength(0);
    expect(() => { beams.update(1.5, 0.8); beams.dispose(); }).not.toThrow();
  });

  it('builds nothing for an empty lantern list', () => {
    const beams = new LightBeams([]);
    expect(beams.mesh).toBeNull();
    expect(beams.beamCount).toBe(0);
    expect(() => { beams.update(1.5, 0.8); beams.dispose(); }).not.toThrow();
  });

  it('batches four lanterns into one additive instanced mesh', () => {
    const beams = new LightBeams(LANTERNS);
    const mesh = beams.mesh!;
    expect(instancedMeshes(beams)).toEqual([mesh]);
    expect(mesh.count).toBe(4);
    expect(beams.beamCount).toBe(4);
    const material = mesh.material as THREE.Material;
    expect(material.blending).toBe(THREE.AdditiveBlending);
    expect(material.depthWrite).toBe(false);
    expect(mesh.userData.__excludeAO).toBe(true);
    beams.dispose();
  });

  it('stays finite while animating', () => {
    const beams = new LightBeams(LANTERNS);
    expectFiniteBeams(beams.mesh!);
    beams.update(1.5, 0.8);
    expectFiniteBeams(beams.mesh!);
    beams.dispose();
  });

  it('frees its geometry and material on dispose', () => {
    const beams = new LightBeams(LANTERNS);
    const mesh = beams.mesh!;
    const geometryFreed = vi.fn(), materialFreed = vi.fn();
    mesh.geometry.addEventListener('dispose', geometryFreed);
    (mesh.material as THREE.Material).addEventListener('dispose', materialFreed);
    expect(() => beams.dispose()).not.toThrow();
    expect(geometryFreed).toHaveBeenCalled();
    expect(materialFreed).toHaveBeenCalled();
  });
});

describe('ImpactFlashLight', () => {
  const at = { x: 1, y: 2, z: 3 };

  it('adds no light when disabled for mobileLite', () => {
    const parent = new THREE.Group();
    const flash = new ImpactFlashLight(parent, false);
    expect(pointLights(parent)).toHaveLength(0);
    expect(flash.isEnabled).toBe(false);
    flash.trigger(at, 0xffaa33, 6, 0.15);
    expect(flash.intensity).toBe(0);
    expect(() => { flash.update(0.05); flash.dispose(); }).not.toThrow();
    expect(flash.intensity).toBe(0);
    expect(parent.children).toHaveLength(0);
  });

  it('lights up on trigger with a single shadowless point light', () => {
    const parent = new THREE.Group();
    const flash = new ImpactFlashLight(parent);
    expect(flash.isEnabled).toBe(true);
    expect(pointLights(parent)).toHaveLength(1);
    const [light] = pointLights(parent);
    expect(light.castShadow).toBe(false);
    expect(flash.intensity).toBe(0);

    flash.trigger(at, 0xffaa33, 6, 0.15);
    expect(Number.isFinite(flash.intensity)).toBe(true);
    expect(flash.intensity).toBeGreaterThan(0);
    expect(light.intensity).toBe(flash.intensity);
    expect(light.color.getHex()).toBe(0xffaa33);
    expect(pointLights(parent)).toHaveLength(1);
    flash.dispose();
  });

  it('decays on every frame and is fully dark by the end of its duration', () => {
    const flash = new ImpactFlashLight(new THREE.Group());
    flash.trigger(at, 0xffaa33, 6, 0.15);
    let previous = flash.intensity;
    for (let i = 0; i < 4; i++) {
      flash.update(0.03);
      expect(flash.intensity).toBeLessThan(previous);
      expect(flash.intensity).toBeGreaterThan(0);
      previous = flash.intensity;
    }
    flash.update(0.031);
    expect(flash.intensity).toBe(0);
    flash.update(0.05);
    expect(flash.intensity).toBe(0);
    flash.dispose();
  });

  it('lets a stronger hit take over a weaker flash', () => {
    const parent = new THREE.Group();
    const flash = new ImpactFlashLight(parent);
    flash.trigger(at, 0xff0000, 2, 0.15);
    flash.update(0.05);
    const weak = flash.intensity;
    flash.trigger({ x: -4, y: 1, z: 8 }, 0x3366ff, 8, 0.15);
    expect(flash.intensity).toBeGreaterThan(weak);
    expect(pointLights(parent)).toHaveLength(1);
    expect(pointLights(parent)[0].color.getHex()).toBe(0x3366ff);
    // The weak flash would have ended here; the strong one is still running on its own clock.
    flash.update(0.11);
    expect(flash.intensity).toBeGreaterThan(0);
    flash.update(0.05);
    expect(flash.intensity).toBe(0);
    flash.dispose();
  });

  it('removes its light from the parent on dispose', () => {
    const parent = new THREE.Group();
    const flash = new ImpactFlashLight(parent);
    flash.trigger(at, 0xffaa33, 6, 0.15);
    flash.dispose();
    expect(pointLights(parent)).toHaveLength(0);
  });
});
