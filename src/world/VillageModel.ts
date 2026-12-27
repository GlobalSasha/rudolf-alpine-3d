import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { getPBRTextureSet } from '../render/PBRTextures';

export type XYZ = [number, number, number];
export const TAU = Math.PI * 2;
export const wood = 0x84432a, oak = 0xb86832, dark = 0x482524, iron = 0x263039;
export const gold = 0xe9a341, red = 0xb22436, pine = 0x165542, cream = 0xffe6b2;
export const snow = 0xe8f5ff, amber = 0xffca63;
export const stone = [0x726867, 0x998276, 0x897974, 0xb09e89, 0x61565a];

const WOOD_HEX = new Set<number>([wood, oak, dark, 0x96512f, 0x874329, 0xb46739, 0x995831, 0xa26542, 0xb5754a, 0x915334, 0x9b5938, 0x6b4226]);
const STONE_HEX = new Set<number>(stone);
const METAL_HEX = new Set<number>([iron, gold, 0xb65929, 0x9c7436, 0x7c5a2e]);
const PLASTER_HEX = new Set<number>([0xb87647, 0xba8856, 0xc8a47c, cream]);

export function group(parent: THREE.Object3D, name: string, x = 0, y = 0, z = 0, yaw = 0): THREE.Group {
  const part = new THREE.Group();
  part.name = name;
  part.position.set(x, y, z);
  part.rotation.y = yaw;
  parent.add(part);
  return part;
}

export type Finish = 'solid' | 'wood' | 'stone' | 'plaster' | 'metal' | 'snow' | 'ice' | 'lit' | 'glass';

function inferFinish(c: number, explicit?: Finish): Finish {
  if (explicit) return explicit;
  if (c === snow) return 'snow';
  if (STONE_HEX.has(c)) return 'stone';
  if (METAL_HEX.has(c)) return 'metal';
  if (WOOD_HEX.has(c)) return 'wood';
  if (PLASTER_HEX.has(c)) return 'plaster';
  return 'solid';
}

// Bake small carvings into one indexed, vertex-coloured, box-UV-mapped mesh per moving part.
// Keep repeated stones, decorations and bulbs as instances sharing their source geometry.
class Surface {
  positions: number[] = [];
  normals: number[] = [];
  uvs: number[] = [];
  colors: number[] = [];
  indices: number[] = [];

  add(geo: THREE.BufferGeometry, matrix: THREE.Matrix4, tint: THREE.Color, uvScale = 0.58, boost = 1.0): void {
    const offset = this.positions.length / 3;
    const { position, normal } = geo.attributes;
    const n = new THREE.Matrix3().getNormalMatrix(matrix);
    const v = new THREE.Vector3();
    const nm = new THREE.Vector3();
    const br = Math.min(1, tint.r * boost);
    const bg = Math.min(1, tint.g * boost);
    const bb = Math.min(1, tint.b * boost);
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i).applyMatrix4(matrix);
      this.positions.push(v.x, v.y, v.z);
      nm.fromBufferAttribute(normal, i).applyNormalMatrix(n).normalize();
      this.normals.push(nm.x, nm.y, nm.z);
      const ax = Math.abs(nm.x);
      const ay = Math.abs(nm.y);
      const az = Math.abs(nm.z);
      if (ax >= ay && ax >= az) {
        this.uvs.push(v.z * uvScale, v.y * uvScale);
      } else if (ay >= ax && ay >= az) {
        this.uvs.push(v.x * uvScale, v.z * uvScale);
      } else {
        this.uvs.push(v.x * uvScale, v.y * uvScale);
      }
      this.colors.push(br, bg, bb);
    }
    const idx = geo.index;
    for (let i = 0; i < (idx?.count ?? position.count); i++) this.indices.push(offset + (idx ? idx.getX(i) : i));
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    g.setIndex(this.indices);
    return g;
  }
}

type Instance = 'Cobblestones' | 'FairyLights' | 'Ornaments' | 'SnowTips' | 'Boughs';
const up = new THREE.Vector3(0, 1, 0);
const identity: XYZ = [1, 1, 1];
const zero: XYZ = [0, 0, 0];

export class VillageModel {
  private sphere = new THREE.SphereGeometry(1, 12, 8);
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
    size = identity, r: XYZ | THREE.Quaternion = zero, finish?: Finish): void {
    const resolved = inferFinish(c, finish);
    let parts = this.batches.get(parent);
    if (!parts) this.batches.set(parent, parts = new Map());
    let surface = parts.get(resolved);
    if (!surface) parts.set(resolved, surface = new Surface());
    const boost = resolved === 'wood' || resolved === 'stone' || resolved === 'plaster' ? 1.45 : 1.0;
    surface.add(g, this.transform(p, size, r), this.color.setHex(c), resolved === 'stone' ? 0.55 : resolved === 'wood' ? 0.48 : 0.5, boost);
  }

  custom(parent: THREE.Group, g: THREE.BufferGeometry, c: number, p: XYZ = zero, r: XYZ = zero, finish?: Finish): void {
    this.add(parent, g, c, p, identity, r, finish);
    g.dispose();
  }

  ball(parent: THREE.Group, c: number, p: XYZ, size: XYZ, r: XYZ = zero, finish?: Finish): void {
    this.add(parent, this.sphere, c, p, size, r, finish);
  }

  block(parent: THREE.Group, c: number, p: XYZ, size: XYZ, r: XYZ = zero, round = false, finish?: Finish): void {
    this.add(parent, round ? this.box : this.board, c, p, size, r, finish);
  }

  post(parent: THREE.Group, c: number, p: XYZ, radius: number, length: number, taper = 1,
    r: XYZ | THREE.Quaternion = zero, finish?: Finish): void {
    let g = this.cylinders.get(taper);
    if (!g) this.cylinders.set(taper, g = new THREE.CylinderGeometry(taper, 1, 1, 16));
    this.add(parent, g, c, p, [radius, length, radius], r, finish);
  }

  rod(parent: THREE.Group, c: number, from: XYZ, to: XYZ, radius: number, taper = 1, finish?: Finish): void {
    const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to);
    const delta = b.clone().sub(a);
    const length = delta.length();
    this.post(parent, c, a.lerp(b, 0.5).toArray(), radius, length, taper, new THREE.Quaternion().setFromUnitVectors(up, delta.normalize()), finish);
  }

  curve(parent: THREE.Group, c: number, points: XYZ[], radius: number, finish?: Finish): void {
    const path = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)));
    this.custom(parent, new THREE.TubeGeometry(path, Math.max(10, points.length * 2), radius, 7), c, zero, zero, finish);
  }

  ring(parent: THREE.Group, c: number, p: XYZ, radius: number, thickness: number, r: XYZ = zero, finish?: Finish): void {
    this.custom(parent, new THREE.TorusGeometry(radius, thickness, 7, radius > 0.5 ? 36 : 18), c, p, r, finish);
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

  bulb(parent: THREE.Group, p: XYZ, radius = 0.032, c = amber): void {
    this.instance(parent, 'FairyLights', c, p, [radius, radius * 1.18, radius]);
  }

  finish(): void {
    const hasDom = typeof document !== 'undefined';
    const woodTex = hasDom ? getPBRTextureSet('woodLog') : null;
    const stoneTex = hasDom ? getPBRTextureSet('stoneMasonry') : null;
    const plasterTex = hasDom ? getPBRTextureSet('plasterWall') : null;
    const fabricTex = hasDom ? getPBRTextureSet('wovenFabric') : null;
    const rockTex = hasDom ? getPBRTextureSet('graniteRock') : null;

    const materials: Record<Finish, THREE.Material> = {
      lit: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
      glass: new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.52, depthWrite: false, toneMapped: false }),
      ice: new THREE.MeshStandardMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.62,
        roughness: 0.08,
        metalness: 0.10,
      }),
      wood: new THREE.MeshStandardMaterial({
        vertexColors: true,
        map: woodTex?.map ?? null,
        normalMap: woodTex?.normalMap ?? null,
        roughnessMap: woodTex?.roughnessMap ?? null,
        normalScale: new THREE.Vector2(0.65, 0.65),
        roughness: 0.62,
      }),
      stone: new THREE.MeshStandardMaterial({
        vertexColors: true,
        map: stoneTex?.map ?? null,
        normalMap: stoneTex?.normalMap ?? null,
        roughnessMap: stoneTex?.roughnessMap ?? null,
        normalScale: new THREE.Vector2(0.75, 0.75),
        roughness: 0.88,
      }),
      plaster: new THREE.MeshStandardMaterial({
        vertexColors: true,
        map: plasterTex?.map ?? null,
        normalMap: plasterTex?.normalMap ?? null,
        roughnessMap: plasterTex?.roughnessMap ?? null,
        normalScale: new THREE.Vector2(0.48, 0.48),
        roughness: 0.84,
      }),
      metal: new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.28,
        metalness: 0.78,
      }),
      snow: new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughnessMap: rockTex?.roughnessMap ?? null,
        roughness: 0.78,
        metalness: 0.04,
      }),
      solid: new THREE.MeshStandardMaterial({
        vertexColors: true,
        normalMap: fabricTex?.normalMap ?? null,
        roughnessMap: fabricTex?.roughnessMap ?? null,
        normalScale: new THREE.Vector2(0.32, 0.32),
        roughness: 0.82,
      }),
    };

    for (const [part, surfaces] of this.batches) {
      for (const [kind, surface] of surfaces) {
        const mesh = new THREE.Mesh(surface.build(), materials[kind]);
        mesh.name = part.name + '_' + kind;
        mesh.receiveShadow = kind !== 'lit' && kind !== 'glass';
        part.add(mesh);
      }
    }

    // Crisp low-poly granite cobble box (12 tris vs 300 tris RoundedBox!) with normal/roughness relief
    const cobbleGeo = new THREE.BoxGeometry(1.18, 0.68, 1.12);
    const small = new THREE.SphereGeometry(1, 8, 6);
    const needle = new THREE.ConeGeometry(1, 1, 7);
    const shine = new THREE.MeshStandardMaterial({
      roughness: 0.14,
      metalness: 0.68,
      emissive: 0x2a1406,
      emissiveIntensity: 0.32,
    });
    const lamp = new THREE.MeshBasicMaterial({ toneMapped: false });
    const cobbleMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      normalMap: rockTex?.normalMap ?? null,
      roughnessMap: rockTex?.roughnessMap ?? null,
      normalScale: new THREE.Vector2(0.58, 0.58),
      roughness: 0.86,
    });
    const matte = new THREE.MeshStandardMaterial({ roughness: 0.88 });

    for (const [part, sets] of this.copies) {
      for (const [type, items] of sets) {
        const geometry = type === 'Cobblestones' ? cobbleGeo : type === 'Boughs' ? needle : small;
        const material = type === 'FairyLights' ? lamp : type === 'Ornaments' ? shine : type === 'Cobblestones' ? cobbleMat : matte;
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
