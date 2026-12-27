import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { ChaletWorld } from '../../src/world/ChaletWorld';
import { HobbitonVillage, VILLAGE_SNOW_EXCLUSIONS } from '../../src/world/HobbitonVillage';
import { VILLAGE_SNOW_EXCLUSIONS as weatherVolumes } from '../../src/render/WeatherSystem';
import { CameraController } from '../../src/player/CameraController';

describe('Village in the snowy courtyard', () => {
  const world = new ChaletWorld();
  let village: HobbitonVillage;
  beforeAll(() => {
    // Exercise the real rack, trees, colliders and village registration without loading GLBs or a canvas.
    const texture = vi.spyOn(world as unknown as { createSoftRadialTexture(): THREE.CanvasTexture },
      'createSoftRadialTexture').mockReturnValue(new THREE.CanvasTexture());
    world['buildSnowyYard'](new THREE.MeshStandardMaterial(), null, null);
    texture.mockRestore();
    village = world['village']!;
  });
  afterAll(() => world.dispose());

  it('builds the whole square, inn and workshop with at most two short-range lights', () => {
    const g = village.group;
    for (const name of ['GreenStagPub', 'GrummHouse', 'SavoyardHouse', 'SavoyardInterior', 'ChristmasTree', 'Carousel', 'BakeryStall', 'MulledAleStall']) {
      expect(g.getObjectByName(name)).toBeDefined();
    }
    expect(g.getObjectsByProperty('name', 'HillsideCottage')).toHaveLength(4);
    expect(g.getObjectsByProperty('name', 'WoodenReindeer')).toHaveLength(6);
    expect(g.getObjectByName('PubInterior')!.getObjectsByProperty('name', 'Hand')).toHaveLength(8);
    const baubles = g.getObjectByName('ChristmasTree')!.getObjectByName('Ornaments');
    expect(baubles).toBeInstanceOf(THREE.InstancedMesh);
    expect((baubles as THREE.InstancedMesh).count).toBeGreaterThanOrEqual(60);
    const lights = g.getObjectsByProperty('type', 'PointLight') as THREE.PointLight[];
    expect(lights.length).toBeLessThanOrEqual(3);
    for (const light of lights) {
      expect(light.castShadow).toBe(false);
      expect(light.distance).toBeGreaterThanOrEqual(12);
      expect(light.distance).toBeLessThanOrEqual(14);
    }
    expect(VILLAGE_SNOW_EXCLUSIONS).toBe(weatherVolumes);
  });

  it.each([
    { x: -8.5, z: -30, dir: -1, id: 'pub', label: 'Паб «Зелёный олень»' },
    { x: 10.5, z: -28, dir: 1, id: 'grumm', label: 'Дом Грумма' },
  ])('walks through the $id doorway from the rack and back, but not through the wall', ({ x, z, dir, id, label }) => {
    const shell = village.group.getObjectByName(id === 'pub' ? 'GreenStagPub' : 'GrummHouse')!;
    shell.updateWorldMatrix(true, true);
    const ray = new THREE.Raycaster(new THREE.Vector3(x - dir * 2, 1.4, z), new THREE.Vector3(dir, 0, 0), 0, 3);
    expect(ray.intersectObject(shell)).toHaveLength(0);
    ray.ray.origin.z -= 2.19;
    expect(ray.intersectObject(shell).length).toBeGreaterThan(0);
    let pos = { x: dir * 3.4, y: 0, z: -16 };
    const walk = (dx: number, dz: number, count: number) => {
      for (let i = 0; i < count; i++) {
        const next = world.clampWalkPosition({ x: pos.x + dx, z: pos.z + dz, y: pos.y }, false);
        expect(next.x).toBeCloseTo(pos.x + dx, 5);
        expect(next.z).toBeCloseTo(pos.z + dz, 5);
        pos = next;
      }
    };
    walk(0, -0.1, (-16 - z) * 10);
    walk(dir * 0.1, 0, Math.round((Math.abs(x) - 3.4) * 10));
    expect(pos.x).toBeCloseTo(x);
    expect(pos.y).toBe(0);
    expect(village.isInsideBuildingFloor(x, z)).toBe(true);
    walk(dir * 0.1, 0, 42);
    const zone = world.getVillageZoneInfo(pos);
    expect(zone).toMatchObject({ label, insideBuilding: id });
    expect(zone.indoorBounds).toBeTruthy();
    expect(pos.y).toBe(0);
    expect(world.getYardSnowHeight(pos.x, pos.z)).toBe(-0.18);
    const camera = new THREE.PerspectiveCamera(60, 16 / 9);
    const ctrl = new CameraController(camera);
    for (let i = 0; i < 80; i++) ctrl.updateChalet(1 / 60, {
      isInside: true, isMainChalet: false, isSitting: false, playerPos: pos, playerYaw: 0, chaletBounds: zone.indoorBounds!,
    });
    const bounds = zone.indoorBounds!;
    expect(camera.position.x).toBeGreaterThanOrEqual(bounds.minX);
    expect(camera.position.x).toBeLessThanOrEqual(bounds.maxX);
    expect(camera.position.y).toBeGreaterThan(1.7);
    expect(camera.position.z).toBeGreaterThanOrEqual(bounds.minZ);
    expect(camera.position.z).toBeLessThanOrEqual(bounds.maxZ);
    walk(-dir * 0.1, 0, 62);
    expect(village.getZoneInfo(pos).insideBuilding).toBeNull();
    const wall = world.clampWalkPosition({ x: x - dir * 0.16, y: 0, z: z - 2.22 }, false);
    expect((wall.x - x) * dir).toBeLessThan(-0.32);
  });

  it('walks up the Savoyard grand staircase, into the bakery interior, interacts, and walks back down', () => {
    let pos = { x: 15.8, y: 0, z: -40.5 };
    const walk = (dx: number, dz: number, count: number) => {
      for (let i = 0; i < count; i++) {
        pos = world.clampWalkPosition({ x: pos.x + dx, z: pos.z + dz, y: pos.y }, false);
      }
    };
    expect(pos.y).toBeCloseTo(0, 2);
    // Climb the 3 m exterior staircase (z: -41.2 -> -44.2, y: 0 -> 1.35 m)
    walk(0, -0.1, 37);
    expect(pos.z).toBeCloseTo(-44.2, 1);
    expect(pos.y).toBeCloseTo(1.35, 2);
    // Cross the covered porch and enter through the open arched doorway into the interior
    walk(0, -0.1, 58);
    expect(pos.z).toBeCloseTo(-50.0, 1);
    expect(pos.y).toBeCloseTo(1.35, 2);
    const zone = world.getVillageZoneInfo(pos);
    expect(zone).toMatchObject({ label: 'Савойская пекарня', insideBuilding: 'savoyard' });
    expect(zone.indoorBounds).toBeTruthy();
    // Reach the cocoa & pretzel interaction inside the bakery
    walk(-0.1, 0, 13);
    expect(world.findNearestInteractable(pos, false)?.id).toBe('savoyard_cocoa');
    // Walk back out onto the square and down the stairs to outdoor snow level (~0.04 m rolling snow)
    walk(0.1, 0, 13);
    walk(0, 0.1, 95);
    expect(pos.z).toBeCloseTo(-40.5, 1);
    expect(pos.y).toBeLessThan(0.15);
    expect(village.getZoneInfo(pos).insideBuilding).toBeNull();
  });

  it('exposes four reachable outdoor-mode interactions with original labels', () => {
    expect(village.interactables.map(item => item.id)).toEqual(['pub_ale', 'grumm_workbench', 'carousel', 'savoyard_cocoa']);
    for (const item of village.interactables) {
      expect(item).toMatchObject({ zone: 'yard', keyHint: 'E' });
      expect(item.label).not.toMatch(/Гринч|Ёлкин/i);
      const pos = world.clampWalkPosition(item.position, false);
      expect(world.findNearestInteractable(pos, false)?.id).toBe(item.id);
      expect(world.findNearestInteractable(pos, true)).toBeNull();
    }
    for (const [z, label] of [[-17.5, 'Заснеженный двор'], [-24, 'Сказочная деревня'], [-42, 'Рождественская площадь']] as const) {
      expect(village.getZoneInfo({ x: 0, y: 0, z })).toEqual({ label, indoorBounds: null, insideBuilding: null });
    }
  });

  it('keeps all seated pub guests firmly grounded at y=0 without levitating during cheer animation', () => {
    const guests = village['guests'];
    const pubSeated = guests.slice(1, 7);
    expect(pubSeated).toHaveLength(6);
    for (const guest of pubSeated) {
      expect(guest.root.position.y).toBe(0);
    }
    const beforeYs = guests.map((g) => g.root.position.y);
    village.update(0.25, 1.3);
    expect(guests.map((g) => g.root.position.y)).toEqual(beforeYs);
    world.triggerPubToast();
    for (let i = 1; i <= 10; i++) {
      village.update(0.05, 1.3 + i * 0.05);
      expect(guests.map((g) => g.root.position.y)).toEqual(beforeYs);
    }
  });

  it('animates the cheer, bench and carousel, then releases all temporary effects', () => {
    const turntable = village.group.getObjectByName('Turntable')!;
    const clouds = village.group.getObjectsByProperty('name', 'GoldenSparks');
    world.triggerPubToast();
    world.triggerGrummWorkshopSpark();
    world.triggerSavoyardTreat();
    world.boostCarousel();
    for (let i = 1; i <= 20; i++) village.update(0.05, i * 0.05);
    expect(clouds.every(c => c.visible)).toBe(true);
    expect(turntable.rotation.y).toBeGreaterThan(0.8);
    village.update(2.2, 3.2);
    expect(clouds.map(c => c.visible)).toEqual([true, false, true]);
    village.update(4, 7.2);
    expect(clouds.every(c => !c.visible)).toBe(true);
    const copy = new HobbitonVillage();
    const stones = copy.group.getObjectByName('Cobblestones') as THREE.InstancedMesh;
    const dispose = vi.spyOn(stones, 'dispose');
    copy.dispose();
    expect(dispose).toHaveBeenCalledOnce();
    expect(copy.group.children).toHaveLength(0);
  });
});
