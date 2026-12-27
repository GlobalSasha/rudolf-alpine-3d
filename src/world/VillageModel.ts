import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export type XYZ = [number, number, number];
export const TAU = Math.PI * 2;
export const wood = 0x84432a, oak = 0xb86832, dark = 0x482524, iron = 0x263039;
export const gold = 0xe9a341, red = 0xb22436, pine = 0x165542, cream = 0xffe6b2;
export const snow = 0xe8f5ff, amber = 0xffca63;
export const stone = [0x726867, 0x998276, 0x897974, 0xb09e89, 0x61565a];

export function group(parent: THREE.Object3D, name: string, x = 0, y = 0, z = 0, yaw = 0): THREE.Group {
  const part = new THREE.Group();
  part.name = name;
  part.position.set(x, y, z);
  part.rotation.y = yaw;
  parent.add(part);
  return part;
}

// Bake the small carvings into one indexed, vertex-coloured mesh per moving part.
// Keep repeated stones, decorations and bulbs as instances sharing their source geometry.
class Surface {
  positions: number[] = [];
  normals: number[] = [];
  colors: number[] = [];
  indices: number[] = [];

  add(geo: THREE.BufferGeometry, matrix: THREE.Matrix4, tint: THREE.Color): void {
    const offset = this.positions.length / 3;
    const { position, normal } = geo.attributes;
    const n = new THREE.Matrix3().getNormalMatrix(matrix);
    const v = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i).applyMatrix4(matrix);
      this.positions.push(v.x, v.y, v.z);
      v.fromBufferAttribute(normal, i).applyNormalMatrix(n);
      this.normals.push(v.x, v.y, v.z);
      this.colors.push(tint.r, tint.g, tint.b);
    }
    const idx = geo.index;
    for (let i = 0; i < (idx?.count ?? position.count); i++) this.indices.push(offset + (idx ? idx.getX(i) : i));
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    g.setIndex(this.indices);
    return g;
  }
}

type Finish = 'solid' | 'lit' | 'glass';
type Instance = 'Cobblestones' | 'FairyLights' | 'Ornaments' | 'SnowTips' | 'Boughs';
const up = new THREE.Vector3(0, 1, 0);
const identity: XYZ = [1, 1, 1];
const zero: XYZ = [0, 0, 0];

export class VillageModel {
  private sphere = new THREE.SphereGeometry(1, 10, 7);
  private box = new RoundedBoxGeometry(1, 1, 1, 1, 0.075);
  private board = new THREE.BoxGeometry();
  private cylinders = new Map<number, THREE.CylinderGeometry>();
  private batches = new Map<THREE.Group, Map<Finish, Surface>>();
  private copies = new Map<THREE.Group, Map<Instance, Array<[THREE.Matrix4, THREE.Color]>>>();
  private matrix = new THREE.Matrix4();
  private color = new THREE.Color();
  private origin = new THREE.Vector3();
  private rotation = new THREE.Quaternion();
  private size = new THREE.Vector3();

  private transform(p: XYZ, size: XYZ, rotation: XYZ | THREE.Quaternion): THREE.Matrix4 {
    const q = rotation instanceof THREE.Quaternion ? rotation : this.rotation.setFromEuler(new THREE.Euler(...rotation));
    return this.matrix.compose(this.origin.set(...p), q, this.size.set(...size));
  }

  private add(parent: THREE.Group, g: THREE.BufferGeometry, c: number, p: XYZ,
    size = identity, r: XYZ | THREE.Quaternion = zero, finish: Finish = 'solid'): void {
    let parts = this.batches.get(parent);
    if (!parts) this.batches.set(parent, parts = new Map());
    let surface = parts.get(finish);
    if (!surface) parts.set(finish, surface = new Surface());
    surface.add(g, this.transform(p, size, r), this.color.setHex(c));
  }

  custom(parent: THREE.Group, g: THREE.BufferGeometry, c: number, p: XYZ = zero, r: XYZ = zero, finish: Finish = 'solid'): void {
    this.add(parent, g, c, p, identity, r, finish);
    g.dispose();
  }

  ball(parent: THREE.Group, c: number, p: XYZ, size: XYZ, r: XYZ = zero, finish: Finish = 'solid'): void {
    this.add(parent, this.sphere, c, p, size, r, finish);
  }

  block(parent: THREE.Group, c: number, p: XYZ, size: XYZ, r: XYZ = zero, round = false): void {
    this.add(parent, round ? this.box : this.board, c, p, size, r);
  }

  post(parent: THREE.Group, c: number, p: XYZ, radius: number, length: number, taper = 1,
    r: XYZ | THREE.Quaternion = zero, finish: Finish = 'solid'): void {
    let g = this.cylinders.get(taper);
    if (!g) this.cylinders.set(taper, g = new THREE.CylinderGeometry(taper, 1, 1, 14));
    this.add(parent, g, c, p, [radius, length, radius], r, finish);
  }

  rod(parent: THREE.Group, c: number, from: XYZ, to: XYZ, radius: number, taper = 1): void {
    const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to);
    const delta = b.clone().sub(a);
    const length = delta.length();
    this.post(parent, c, a.lerp(b, 0.5).toArray(), radius, length, taper, new THREE.Quaternion().setFromUnitVectors(up, delta.normalize()));
  }

  curve(parent: THREE.Group, c: number, points: XYZ[], radius: number): void {
    const path = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)));
    this.custom(parent, new THREE.TubeGeometry(path, Math.max(8, points.length * 2), radius, 6), c);
  }

  ring(parent: THREE.Group, c: number, p: XYZ, radius: number, thickness: number, r: XYZ = zero): void {
    this.custom(parent, new THREE.TorusGeometry(radius, thickness, 6, radius > 0.5 ? 32 : 16), c, p, r);
  }

  instance(parent: THREE.Group, type: Instance, c: number, p: XYZ, size: XYZ, r: XYZ = zero): void {
    let parts = this.copies.get(parent);
    if (!parts) this.copies.set(parent, parts = new Map());
    let items = parts.get(type);
    if (!items) parts.set(type, items = []);
    const rotation = type === 'Boughs' || type === 'SnowTips'
      ? this.rotation.setFromEuler(new THREE.Euler(...r, 'YXZ')) : r;
    items.push([this.transform(p, size, rotation).clone(), new THREE.Color(c)]);
  }

  bulb(parent: THREE.Group, p: XYZ, radius = 0.065, c = amber): void {
    this.instance(parent, 'FairyLights', c, p, [radius, radius * 1.16, radius]);
  }

  finish(): void {
    const lit = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    const solid = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78 });
    const glass = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.48, depthWrite: false, toneMapped: false });
    const materials = { solid, lit, glass };
    for (const [part, surfaces] of this.batches) {
      for (const [kind, surface] of surfaces) {
        const mesh = new THREE.Mesh(surface.build(), materials[kind]);
        mesh.name = part.name + '_' + kind;
        mesh.receiveShadow = kind === 'solid';
        part.add(mesh);
      }
    }
    const pebble = new THREE.DodecahedronGeometry(1);
    const small = new THREE.SphereGeometry(1, 8, 5);
    const needle = new THREE.ConeGeometry(1, 1, 7);
    const shine = new THREE.MeshStandardMaterial({ roughness: 0.21, metalness: 0.34, emissive: 0x341506, emissiveIntensity: 0.42 });
    const lamp = new THREE.MeshBasicMaterial({ toneMapped: false });
    const matte = new THREE.MeshStandardMaterial({ roughness: 0.9 });
    for (const [part, sets] of this.copies) {
      for (const [type, items] of sets) {
        const geometry = type === 'Cobblestones' ? pebble : type === 'Boughs' ? needle : small;
        const material = type === 'FairyLights' ? lamp : type === 'Ornaments' ? shine : matte;
        const mesh = new THREE.InstancedMesh(geometry, material, items.length);
        mesh.name = type;
        mesh.receiveShadow = type !== 'FairyLights';
        items.forEach(([matrix, tint], i) => { mesh.setMatrixAt(i, matrix); mesh.setColorAt(i, tint); });
        part.add(mesh);
      }
    }
    this.batches.clear();
    this.copies.clear();
    for (const g of [this.sphere, this.box, this.board, ...this.cylinders.values()]) g.dispose();
    this.cylinders.clear();
  }
}
