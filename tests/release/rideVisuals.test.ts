import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GearType, RiderState } from '../../src/core/Contracts';
import { TRACKS } from '../../src/data/tracks';
import { createInitialRiderState } from '../../src/physics/RiderPhysics';
import { RudolfController } from '../../src/player/RudolfController';
import { ContactShadow, contactShadowAt } from '../../src/render/ContactShadow';
import { SnowSpraySystem, sprayPower } from '../../src/render/SnowTrails';
import { TrackSurface } from '../../src/world/Surface';

const surface = new TrackSurface(TRACKS.mausefalle);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function riderAt(z: number, gear: GearType = 'ski') {
  const r = createInitialRiderState(gear, surface);
  const { centerX } = surface.sampleSurface(0, z);
  const ground = surface.sampleSurface(centerX, z);
  r.position = { x: centerX, y: ground.height, z };
  r.surfaceNormal = ground.normal;
  return { r, ground };
}

describe('contact shadow', () => {
  it('spreads, softens and fades as the rider climbs away from the snow', () => {
    let last = contactShadowAt(0);
    expect(last.spread).toBe(1);
    expect(last.opacity).toBeGreaterThan(0.4);
    for (let height = 0.5; height <= 7; height += 0.5) {
      const next = contactShadowAt(height);
      expect(next.spread).toBeGreaterThan(last.spread);
      expect(next.softness).toBeGreaterThanOrEqual(last.softness);
      expect(next.opacity).toBeLessThan(last.opacity);
      last = next;
    }
    expect(last.opacity).toBe(0);
    expect(contactShadowAt(-0.2)).toEqual(contactShadowAt(0));
  });

  it('lies on the slope below the rider, faces up and points along the gear', () => {
    const shadow = new ContactShadow();
    const { r, ground } = riderAt(300, 'snowboard');
    r.position.y += 2;
    shadow.update(r, ground);
    const { mesh } = shadow;
    expect(mesh.visible).toBe(true);
    expect(mesh.position.y).toBeCloseTo(ground.height, 1);
    // The plane is single-sided: turned over, it would not be drawn at all.
    const face = new THREE.Vector3(0, 0, 1).applyQuaternion(mesh.quaternion);
    expect(face.dot(new THREE.Vector3(ground.normal.x, ground.normal.y, ground.normal.z))).toBeCloseTo(1, 5);
    const along = new THREE.Vector3(0, 1, 0).applyQuaternion(mesh.quaternion);
    expect(along.dot(new THREE.Vector3(r.heading.x, r.heading.y, r.heading.z))).toBeGreaterThan(0.98);
    expect(mesh.scale.y).toBeGreaterThan(mesh.scale.x * 1.5);

    r.inLoop = true;
    shadow.update(r, ground);
    expect(mesh.visible).toBe(false);
    r.inLoop = false;
    r.position.y += 20;
    shadow.update(r, ground);
    expect(mesh.visible).toBe(false);
    shadow.dispose();
  });
});

it('throws more snow for a harder edge, more speed or a skid, most in powder and least on ice', () => {
  const calm = { speed: 18, edgeAngle: 0.4, lateralSkid: 0, brake: 0 };
  const power = sprayPower(calm, 'packed');
  expect(sprayPower({ ...calm, edgeAngle: 0.9 }, 'packed')).toBeGreaterThan(power * 1.5);
  expect(sprayPower({ ...calm, speed: 27 }, 'packed')).toBeGreaterThan(power * 1.2);
  expect(sprayPower({ ...calm, lateralSkid: -5 }, 'packed')).toBeGreaterThan(power * 1.5);
  expect(sprayPower({ ...calm, brake: 1 }, 'packed')).toBeGreaterThan(power * 1.5);
  expect(sprayPower(calm, 'powder')).toBeGreaterThan(power);
  expect(sprayPower(calm, 'ice')).toBeLessThan(power);
  expect(sprayPower({ speed: 60, edgeAngle: 1.1, lateralSkid: 40, brake: 1 }, 'powder')).toBeLessThanOrEqual(2.2);
});

it('throws the landing burst up on both sides and leaves the view of Rudolf open', () => {
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }) });
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  const spray = new SnowSpraySystem();
  const speed = 22;
  spray.emitLandingBurst({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, 1.7, { x: 0, y: 0, z: speed });
  const { plumes } = spray as unknown as { plumes: Array<{ active: boolean; vel: THREE.Vector3; endSize: number }> };
  const puffs = plumes.filter(p => p.active);
  const sideways = (p: { vel: THREE.Vector3 }) => Math.abs(p.vel.x) > Math.abs(p.vel.z - speed * 0.45);
  const mean = (list: typeof puffs, of: (p: typeof puffs[number]) => number) => list.reduce((sum, p) => sum + of(p), 0) / list.length;
  const [aside, along] = [puffs.filter(sideways), puffs.filter(p => !sideways(p))];
  expect(along.length).toBeGreaterThan(10);
  expect(mean(aside, p => p.vel.y)).toBeGreaterThan(mean(along, p => p.vel.y) * 1.3);
  expect(mean(aside, p => p.endSize)).toBeGreaterThan(mean(along, p => p.endSize) * 1.1);
  spray.dispose();
});

describe('rider pose', () => {
  /** Bones of the shipped model without its meshes and textures, which need a browser to load. */
  function shippedSkeleton(): THREE.Object3D {
    const glb = readFileSync(resolve(__dirname, '../../public/assets/rudolf.glb'));
    const { nodes, scenes } = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString('utf8'));
    const bones = nodes.map((n: { name: string; translation?: number[]; rotation?: number[] }) => {
      const bone = new THREE.Object3D();
      bone.name = n.name;
      if (n.translation) bone.position.fromArray(n.translation);
      if (n.rotation) bone.quaternion.fromArray(n.rotation as THREE.QuaternionTuple);
      return bone;
    });
    nodes.forEach((n: { children?: number[] }, i: number) => n.children?.forEach(c => bones[i].add(bones[c])));
    return new THREE.Group().add(...scenes[0].nodes.map((i: number) => bones[i]));
  }

  function posed(gear: GearType, change: (r: RiderState, rudolf: RudolfController) => void = () => {}, frames = 40) {
    const rudolf = new RudolfController();
    const rig = rudolf as unknown as {
      modelPivot: THREE.Group; currentModel: THREE.Object3D; parts: unknown; bindParts(model: THREE.Object3D): unknown;
    };
    rig.modelPivot.remove(rig.currentModel);
    rig.modelPivot.add(rig.currentModel = shippedSkeleton());
    rig.parts = rig.bindParts(rig.currentModel);
    const { r } = riderAt(300, gear);
    r.surfaceNormal = { x: 0, y: 1, z: 0 };
    r.heading = { x: 0, y: 0, z: 1 };
    r.speed = 20;
    for (let i = 0; i < 40; i++) rudolf.updateRiding(1 / 60, r);
    change(r, rudolf);
    for (let i = 0; i < frames; i++) rudolf.updateRiding(1 / 60, r);
    rudolf.root.updateMatrixWorld(true);
    const at = (name: string) => rudolf.root.worldToLocal(rudolf.root.getObjectByName(name)!.getWorldPosition(new THREE.Vector3()));
    const result = { torso: at('Torso'), head: at('Head'), feet: [at('LeftFoot'), at('RightFoot')], paws: [at('LeftArm'), at('RightArm')] };
    const arm = rudolf.root.getObjectByName('RightArm')!.rotation.clone();
    rudolf.dispose();
    return { ...result, arm };
  }

  it.each(['ski', 'snowboard'] as const)('sinks into a %s landing with both boots still in the bindings', gear => {
    const standing = posed(gear);
    const landed = posed(gear, r => { r.landingCompression = 1; }, 1);
    expect(standing.torso.y - landed.torso.y).toBeGreaterThan(0.12);
    landed.feet.forEach((foot, i) => expect(foot.distanceTo(standing.feet[i])).toBeLessThan(0.06));
  });

  it.each(['ski', 'snowboard'] as const)('lies deeper into a %s carve at speed, without lifting the gear', gear => {
    for (const side of [-1, 1]) {
      const lean = (speed: number) => posed(gear, r => { r.edgeAngle = 0.95 * side; r.speed = speed; });
      const slow = lean(8);
      const fast = lean(24);
      expect(side * (fast.head.x - slow.head.x)).toBeGreaterThan(0.05);
      expect(fast.torso.y).toBeLessThan(slow.torso.y);
      fast.feet.forEach((foot, i) => expect(foot.distanceTo(slow.feet[i])).toBeLessThan(0.08));
    }
  });

  it('sways away from whatever it dodges and is upright again afterwards', () => {
    for (const gear of ['ski', 'snowboard', 'sled', 'saucer'] as const) {
      const straight = posed(gear).head.x;
      const right = posed(gear, (_, rudolf) => rudolf.dodge(1), 15).head.x;
      const left = posed(gear, (_, rudolf) => rudolf.dodge(-1), 15).head.x;
      expect(right, gear).toBeLessThan(straight - 0.05);
      expect(left, gear).toBeGreaterThan(straight + 0.05);
      expect(posed(gear, (_, rudolf) => rudolf.dodge(1), 45).head.x, gear).toBeCloseTo(straight, 1);
    }
  });

  it('pumps a paw into the air after a stomp', () => {
    const rest = posed('ski').arm.x;
    expect(posed('ski', (_, rudolf) => rudolf.celebrateStomp(), 18).arm.x).toBeLessThan(rest - 1.5);
    expect(posed('ski', (_, rudolf) => rudolf.celebrateStomp(), 70).arm.x).toBeCloseTo(rest, 1);
  });
});
