import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TRACKS } from '../../src/data/tracks';
import { HATS, TRAILS } from '../../src/gameplay/Wardrobe';
import { RudolfController } from '../../src/player/RudolfController';
import { BoostEffects } from '../../src/render/BoostEffects';
import { GhostRivalMesh } from '../../src/world/GhostRivalMesh';
import { SlopeWorld } from '../../src/world/SlopeWorld';
import { TrackSurface } from '../../src/world/Surface';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const at = { x: 1, y: 3, z: 5 };

function assertTransparentExcluded(root: THREE.Object3D) {
  root.traverse(obj => {
    if (!(obj instanceof THREE.Mesh || obj instanceof THREE.Sprite)) return;
    const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
    if (materials.some(m => m.transparent)) expect(obj.userData.__excludeAO).toBe(true);
  });
}

describe('Wave 2 visuals', () => {
  it('moves cached hats to the loaded head and restores both parts of the classic hat', async () => {
    const scene = new THREE.Group();
    const head = new THREE.Group();
    const hat = new THREE.Group(), tip = new THREE.Group();
    scene.add(head); head.add(hat); hat.add(tip);
    head.name = 'Head'; hat.name = 'Hat'; tip.name = 'HatTip';
    vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue({ scene } as GLTF);
    const hero = new RudolfController();
    hero.setHat('crown');
    const crown = hero.root.getObjectByName('RudolfHat_crown')!;
    await Promise.resolve();
    expect(crown.parent).toBe(head);
    expect(hero.getHat()).toBe('crown');
    for (const { id } of HATS) {
      hero.setHat(id);
      expect(hat.visible).toBe(id === 'classic');
      expect(tip.visible).toBe(hat.visible);
      const visible = head.children.filter(o => o.visible && o.name.startsWith('RudolfHat_'));
      expect(visible.map(o => o.name)).toEqual(id === 'classic' ? [] : ['RudolfHat_' + id]);
    }
    assertTransparentExcluded(head);
    const dispose = vi.spyOn((crown.children[0] as THREE.Mesh).geometry, 'dispose');
    hero.dispose();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it.each(TRAILS)('gates $id by speed and keeps its resources across resets', ({ id }) => {
    const fx = new BoostEffects();
    const ids = fx.root.children.map(o => o.id);
    const active = () => fx.root.children.some(o => o.visible);
    fx.setTrailStyle(id);
    fx.update(0.05, at, false, { speed: 9 });
    expect(active()).toBe(false);
    fx.update(0.05, at, false, { speed: 12 });
    expect(active()).toBe(id !== 'snow_classic');
    fx.update(0.05, at, true, { speed: 18 });
    expect(active()).toBe(true);
    assertTransparentExcluded(fx.root);
    fx.reset();
    expect(active()).toBe(false);
    expect(fx.root.children.map(o => o.id)).toEqual(ids);
    expect(fx.getTrailStyle()).toBe(id);
    fx.dispose();
  });

  it('keeps shield, magnet and ice burst independent from the boost', () => {
    const fx = new BoostEffects();
    const visible = () => fx.root.children.filter(o => o.visible);
    fx.update(0.02, at, false, { shieldActive: true, magnetActive: true });
    expect(visible()).toHaveLength(2);
    expect(visible().some(o => o.position.y === at.y + 0.35)).toBe(true);
    fx.shatterShield(at);
    fx.update(0.02, at, false);
    expect(visible().some(o => o instanceof THREE.InstancedMesh && o.count > 0)).toBe(true);
    fx.update(1, at, false);
    expect(visible()).toHaveLength(0);
    fx.dispose();
  });

  it('changes the badge only when the name or ghost kind changes', () => {
    const fillText = vi.fn();
    const ctx = { clearRect() {}, beginPath() {}, roundRect() {}, fill() {}, stroke() {}, fillText,
      createLinearGradient: () => ({ addColorStop() {} }) };
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) });
    const rival = new GhostRivalMesh();
    const pose = { ...at, label: 'Саша', yaw: 0, inAir: false, targetMedal: null };
    rival.update(0.03, pose);
    rival.update(0.03, { ...pose, isFamilyGhost: true });
    rival.reset();
    rival.update(0.03, { ...pose, isFamilyGhost: true });
    rival.update(0.03, { ...pose, label: 'Мама', isFamilyGhost: true });
    rival.update(0.03, pose);
    expect(fillText.mock.calls.map(args => args[0])).toEqual(['✦', 'Саша', '◆', 'Саша', '◆', 'Мама', '✦', 'Саша']);
    assertTransparentExcluded(rival.root);
    rival.dispose();
  });

  it('switches the complete star to a hologram and back without rebuilding the mesh', () => {
    const track = TRACKS.sunnegga;
    const world = new SlopeWorld(new TrackSurface(track), track, [], []);
    (world as unknown as { buildPickups(): void }).buildPickups();
    const star = world.group.getObjectByName('Star_' + world.stars[0].id)!;
    const core = star.children.find(o => o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial) as THREE.Mesh;
    const gold = core.material;
    world.syncOwnedStars([true, false, false]);
    expect(core.material).toMatchObject({ transparent: true, opacity: 0.45, depthWrite: false });
    for (const item of world.group.children.filter(o => /^(Star|PowerUp)_/.test(o.name))) assertTransparentExcluded(item);
    world.syncOwnedStars([false, false, false]);
    expect(core.material).toBe(gold);
    world.dispose();
  });
});
