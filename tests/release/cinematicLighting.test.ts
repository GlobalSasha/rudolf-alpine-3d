import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { createGltfLoader } from '../../src/core/GltfLoader';
import { TRACKS } from '../../src/data/tracks';
import { LightPools } from '../../src/render/LightPools';
import { ensureModelUVs } from '../../src/render/PBRTextures';
import { WeatherSystem } from '../../src/render/WeatherSystem';
import { MagicTownWorld } from '../../src/world/MagicTownWorld';
import { TrackSurface } from '../../src/world/Surface';

it('snaps one sun to light-space texels when switching between the yard and the slope', () => {
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  const scene = new THREE.Scene();
  const weather = new WeatherSystem(scene);
  try {
    const sun = weather.sunLight;
    expect(scene.children.filter(o => o instanceof THREE.DirectionalLight)).toEqual([sun]);
    for (const size of [2048, 4096] as const) {
      weather.setShadowQuality(size);
      expect(sun.shadow.camera.right).toBe(52);
      weather.setChaletExclusion(false);
      expect(sun.shadow.camera.right).toBe(34);
      weather.update(1 / 60, new THREE.Vector3(19.25, -31, 327.91));
      const dir = sun.position.clone().sub(sun.target.position).normalize();
      const right = new THREE.Vector3().crossVectors(sun.up, dir).normalize();
      const up = new THREE.Vector3().crossVectors(dir, right);
      for (const axis of [right, up]) {
        const texels = sun.target.position.dot(axis) * size / 68;
        expect(texels).toBeCloseTo(Math.round(texels), 7);
      }
      weather.setChaletExclusion(true);
      expect(sun.shadow.camera.right).toBe(52);
    }
    weather.setShadowQuality(0);
    weather.setChaletExclusion(false);
    expect(sun.castShadow).toBe(false);
  } finally {
    weather.dispose();
    vi.unstubAllGlobals();
  }
});

it('decodes the shipped Meshopt lamp, preserves world coordinates and batches the light pools', async () => {
  const bytes = readFileSync(resolve(__dirname, '../../public/assets/magic_town.glb'));
  const { scene } = await createGltfLoader().parseAsync(new Uint8Array(bytes).buffer, '');
  const lamp = scene.getObjectByName('Street_Lamp')!;
  const iron = lamp.getObjectByName('Street_Lamp__Iron') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  iron.material.map = new THREE.Texture();
  const track = TRACKS.starspire;
  const town = new MagicTownWorld(track, new TrackSurface(track), new THREE.Group().add(lamp));
  try {
    const pools = town.root.children.filter(o => o instanceof LightPools);
    expect(pools).toHaveLength(1);
    expect(pools[0].count).toBeGreaterThan(20);
    expect(pools[0].material.blending).toBe(THREE.AdditiveBlending);
    expect(pools[0].material.depthWrite).toBe(false);
    expect(pools[0].userData.__excludeAO).toBe(true);
    const lamps = town.root.children.filter((o): o is THREE.Mesh => o instanceof THREE.Mesh && o.material === iron.material);
    expect(lamps.some(o => new THREE.Box3().setFromObject(o).max.z > 100)).toBe(true);
    for (const mesh of lamps) expect(mesh.geometry.attributes.uv.array).toBeInstanceOf(Float32Array);
  } finally {
    town.dispose();
    iron.material.map.dispose();
  }
});

it('keeps the floorboard grain at the same scale after position quantization', async () => {
  const bytes = readFileSync(resolve(__dirname, '../../public/assets/chalet.glb'));
  const { scene } = await createGltfLoader().parseAsync(new Uint8Array(bytes).buffer, '');
  const board = scene.getObjectByName('BoardSmoked_Oak_0') as THREE.Mesh;
  ensureModelUVs(board, 0.39);
  const { position, uv, normal } = board.geometry.attributes;
  let left = Infinity, right = -Infinity;
  for (let i = 0; i < position.count; i++) {
    if (normal.getY(i) < 0.99) continue;
    left = Math.min(left, uv.getX(i));
    right = Math.max(right, uv.getX(i));
  }
  expect(right - left).toBeCloseTo(15 * 0.39, 1);
});
