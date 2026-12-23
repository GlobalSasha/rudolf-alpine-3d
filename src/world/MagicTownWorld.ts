import * as THREE from 'three';
import type { SurfaceSampler, TrackDefinition, Vec3 } from '../core/Contracts';
import { sampleLoop } from './LoopPath';

const TAU = Math.PI * 2;
const snow = 0xe9f7ff, timber = 0x512d40, slate = 0x435078, red = 0xcd244c;
const gold = 0xffc453, mint = 0x48fff0, rose = 0xff4779, ivory = 0xffefb5;
const lights = [gold, rose, mint, ivory];
const point = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

type Shape = 'box' | 'bulb' | 'ball' | 'cone' | 'neon' | 'smoke';
interface Part {
  local: THREE.Matrix4;
  color: number;
  pivot?: THREE.Object3D;
}

interface Batch {
  mesh: THREE.InstancedMesh;
  start: number;
  moving: { index: number; local: THREE.Matrix4; pivot: THREE.Object3D }[];
}

/** Shared primitives, batched by street block. Animated parts share the static
 * draw calls and only their individual matrices change during the run. */
export class MagicTownWorld {
  readonly root = new THREE.Group();
  private readonly boxGeo = new THREE.BoxGeometry();
  private readonly globe = new THREE.SphereGeometry(1, 8, 6);
  private readonly coneGeo = new THREE.ConeGeometry(1, 1, 12);
  private readonly solid = new THREE.MeshLambertMaterial();
  private readonly light = new THREE.MeshBasicMaterial({ toneMapped: false });
  private readonly haze = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.19, depthWrite: false });
  private readonly blocks = new Map<number, Map<Shape, Part[]>>();
  private readonly batches: Batch[] = [];
  private readonly matrix = new THREE.Matrix4();
  private readonly transform = new THREE.Object3D();
  private readonly actors: { pivot: THREE.Object3D; z: number; animate: (time: number) => void }[] = [];
  private readonly skaters: THREE.Object3D[] = [];
  private time = 0;
  private cooldown = 0;
  private parent?: THREE.Object3D;

  constructor(private readonly track: TrackDefinition, private readonly surface: SurfaceSampler) {
    this.root.name = 'Звёздный Альпбург';
    this.streets();
    this.townHall();
    this.rooftops();
    this.rink();
    this.funnel();
    this.runway();
    this.clock();
    this.park();
    this.compile();
    this.update(0, { x: 0, y: 0, z: 0 });
  }

  private height(x: number, z: number) {
    return this.surface.sampleSurface(x, z).height;
  }

  private add(shape: Shape, color: number, position: THREE.Vector3, scale: THREE.Vector3,
              rotation?: THREE.Quaternion) {
    const start = 250 * Math.floor((this.parent?.position.z ?? position.z) / 250);
    if (!this.blocks.has(start)) this.blocks.set(start, new Map());
    const block = this.blocks.get(start)!;
    if (!block.has(shape)) block.set(shape, []);
    const obj = this.transform;
    obj.position.copy(position);
    obj.scale.copy(scale);
    if (rotation) obj.quaternion.copy(rotation);
    else obj.quaternion.identity();
    obj.updateMatrix();
    block.get(shape)!.push({ local: obj.matrix.clone(), color, pivot: this.parent });
  }

  private box(color: number, x: number, y: number, z: number, w: number, h: number, d: number,
              lit = false, rz = 0, rx = 0, ry = 0) {
    this.add(lit ? 'neon' : 'box', color, point(x, y, z), point(w, h, d),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')));
  }

  private ball(color: number, x: number, y: number, z: number, r: number, lit = true, h = r, d = r) {
    this.add(lit ? 'bulb' : 'ball', color, point(x, y, z), point(r, h, d));
  }

  private cone(color: number, x: number, y: number, z: number, r: number, h: number, side = 1) {
    this.add('cone', color, point(x, y, z), point(r, h, r),
      new THREE.Quaternion().setFromAxisAngle(point(1, 0, 0), side < 0 ? Math.PI : 0));
  }

  private beam(color: number, a: THREE.Vector3, b: THREE.Vector3, thickness: number, lit = false) {
    const delta = b.clone().sub(a);
    this.add(lit ? 'neon' : 'box', color, a.clone().lerp(b, 0.5),
      point(thickness, thickness, delta.length() + 0.03),
      new THREE.Quaternion().setFromUnitVectors(point(0, 0, 1), delta.normalize()));
  }

  private star(x: number, y: number, z: number, r: number) {
    for (let i = 0; i < 5; i++) {
      const tip = (k: number) => point(x + r * Math.sin(k * TAU / 5), y + r * Math.cos(k * TAU / 5), z);
      this.beam(gold, tip(i), tip(i + 2), 0.14 * r, true);
    }
    this.ball(ivory, x, y, z, r * 0.34);
  }

  private actor(x: number, y: number, z: number, animate: (pivot: THREE.Object3D, time: number) => void,
                build: () => void) {
    const pivot = new THREE.Object3D();
    pivot.position.set(x, y, z);
    this.parent = pivot;
    build();
    this.parent = undefined;
    this.actors.push({ pivot, z, animate: t => animate(pivot, t) });
    return pivot;
  }

  private compile() {
    const color = new THREE.Color();
    for (const [start, block] of this.blocks) {
      for (const [shape, parts] of block) {
        const geometry = shape === 'box' || shape === 'neon' ? this.boxGeo :
          shape === 'cone' ? this.coneGeo : this.globe;
        const material = shape === 'neon' || shape === 'bulb' ? this.light :
          shape === 'smoke' ? this.haze : this.solid;
        const mesh = new THREE.InstancedMesh(geometry, material, parts.length);
        const moving: Batch['moving'] = [];
        parts.forEach(({ local, color: hex, pivot }, index) => {
          if (pivot) moving.push({ index, local, pivot });
          mesh.setMatrixAt(index, local);
          mesh.setColorAt(index, color.setHex(hex));
        });
        if (moving.length) mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.frustumCulled = false; // Visibility is evaluated by block, including moving rides.
        this.root.add(mesh);
        this.batches.push({ mesh, start, moving });
      }
    }
    this.blocks.clear();
  }

  update(dt: number, rider: Vec3): boolean {
    this.time += dt;
    this.cooldown = Math.max(0, this.cooldown - dt);
    for (const actor of this.actors) {
      if (actor.z < rider.z - 340 || actor.z > rider.z + 725) continue;
      actor.animate(this.time);
      actor.pivot.updateMatrix();
    }
    for (const { mesh, start, moving } of this.batches) {
      mesh.visible = start + 250 > rider.z - 70 && start < rider.z + 455;
      if (!mesh.visible || !moving.length) continue;
      for (const part of moving) {
        mesh.setMatrixAt(part.index, this.matrix.multiplyMatrices(part.pivot.matrix, part.local));
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
    if (this.cooldown || rider.z < 390 || rider.z > 668) return false;
    for (const { position: p } of this.skaters) {
      if (Math.abs(rider.y - p.y) < 2 && (rider.x - p.x) ** 2 + (rider.z - p.z) ** 2 < 2.25) {
        this.cooldown = 1.4;
        return true;
      }
    }
    return false;
  }

  dispose() {
    this.root.removeFromParent();
    this.root.clear();
    for (const { mesh } of this.batches) mesh.dispose();
    for (const resource of [this.boxGeo, this.globe, this.coneGeo, this.solid, this.light, this.haze]) resource.dispose();
    this.actors.length = this.batches.length = this.skaters.length = 0;
  }

  private cottage(x: number, z: number, i: number, tier: number) {
    const side = Math.sign(x);
    const y = this.height(x, z) + tier * 4;
    const h = 7 + (i % 3) * 2.3;
    const facade = [0xf8cb93, 0x9ad4d7, 0xe69986, 0xe9ddd2][i % 4];
    const front = x - side * 5.55;
    this.box(slate, x, y - 4, z, 11.6, 11 + tier * 8, 12.6);
    this.box(facade, x, y + h / 2, z, 11, h, 12);
    this.box(facade, x, y + h - 0.1, z, 11, 8.45, 8.45, false, 0, Math.PI / 4);
    for (const sign of [-1, 1]) {
      this.box(timber, x, y + h + 2.78, z + sign * 3.25, 13, 0.58, 9.55, false, 0, sign * Math.PI / 4);
      this.box(snow, x, y + h + 3.17, z + sign * 3.25, 13.2, 0.5, 9.65, false, 0, sign * Math.PI / 4);
      this.box(timber, front, y + h / 2, z + sign * 5.7, 0.34, h, 0.35);
      this.box(timber, front, y + h - 1.6, z + sign * 4.2, 0.27, 4.2, 0.22, false, 0, sign * 0.76);
      this.box(timber, x + sign * 5, y + h / 2, z - 6, 0.36, h, 0.35);
      for (let floor = 0; floor < (tier ? 1 : 2); floor++) {
        const wy = y + h - 1.8 - floor * 3.4;
        const tint = (i + floor + sign) % 3 ? gold : ivory;
        this.box(timber, front, wy, z + sign * 2.7, 0.27, 2.55, 2.03);
        this.box(tint, front - side * 0.16, wy, z + sign * 2.7, 0.1, 2.1, 1.68, true);
        this.box(timber, front - side * 0.25, wy, z + sign * 2.7, 0.1, 2.1, 0.12);
        this.box(rose, front - side * 0.25, wy + 0.32, z + sign * 2.7, 0.1, 0.16, 1.7, true);
        this.box(tint, x + sign * 2.5, wy, z - 6.05, 2, 2.1, 0.1, true);
        this.box(timber, x + sign * 2.5, wy, z - 6.16, 0.14, 2.2, 0.16);
      }
    }
    this.box(timber, front, y + h - 3.4, z, 0.46, 0.35, 12);
    this.box(timber, front, y + h, z, 0.36, 0.4, 12);
    this.ball(gold, front - side * 0.12, y + h + 2, z, 0.2, true, 0.96, 0.96);
    this.box(timber, x + side * 2, y + h + 4, z + 2.2, 1.42, 5.7, 1.42);
    this.box(snow, x + side * 2, y + h + 6.95, z + 2.2, 1.7, 0.3, 1.7);
    if (!tier && i % 2 === 0) {
      for (let k = 0; k < 3; k++) {
        this.actor(x + side * 2, y + h + 7, z + 2.2, (p, t) => {
          const u = (t / 4 + k / 3 + i * 0.1) % 1;
          p.position.set(x + side * 2 + u * u * 4, y + h + 7 + u * 6, z + 2.2 + u);
          p.scale.setScalar(0.45 + Math.sin(u * Math.PI) * 0.8);
        }, () => this.add('smoke', snow, point(0, 0, 0), point(1, 1.25, 1)));
      }
    }
  }

  private festoon(z: number, w: number, height: number) {
    const y = this.height(0, z) + height;
    for (const s of [-1, 1]) {
      this.box(slate, w * s, y - 5, z, 0.35, 16, 0.35);
      this.ball(gold, w * s, y + 3, z, 0.42);
    }
    let prev = point(-w, y + 2.8, z);
    for (let i = 1; i <= 30; i++) {
      const t = i / 15 - 1;
      const p = point(w * t, y + 2.8 * t * t, z);
      this.beam(timber, prev, p, 0.085);
      this.ball(lights[i % 4], p.x, p.y - 0.18, z, 0.23, true, 0.32);
      if (i % 5 === 0 && i < 30) this.star(p.x, p.y - 1, z, 0.62);
      prev = p;
    }
  }

  private lamp(x: number, z: number) {
    const y = this.height(x, z);
    this.box(slate, x, y + 2, z, 0.25, 5, 0.25);
    this.box(timber, x, y + 0.4, z, 0.65, 1.1, 0.65);
    this.box(gold, x, y + 4.7, z, 0.82, 1.24, 0.82, true);
    this.cone(slate, x, y + 5.7, z, 0.92, 0.8);
    this.ball(ivory, x, y + 6.15, z, 0.17);
  }

  private arch(z: number, w: number, h: number, color: number, trim: number, thick: number) {
    const y = this.height(0, z);
    for (const s of [-1, 1]) {
      this.box(color, w * s, y + h / 2 - 1, z, thick, h + 2, thick);
      this.box(trim, w * s, y + h / 2, z - thick * 0.52, thick * 0.22, h, 0.13, true);
    }
    for (let i = 0; i < 24; i++) {
      const a = (i + 0.5) * Math.PI / 24;
      const x = w * Math.cos(a), top = y + h + w * Math.sin(a) * 0.43;
      const angle = Math.atan2(-0.43 * Math.cos(a), Math.sin(a));
      const span = w * Math.PI / 24 * Math.hypot(Math.sin(a), 0.43 * Math.cos(a));
      this.box(color, x, top, z, span * 1.15, thick, thick, false, angle);
      this.box(trim, x, top, z - thick * 0.52, span * 1.2, thick * 0.25, 0.16, true, angle);
    }
    this.star(0, y + h + 0.43 * w, z - thick * 0.7, thick * 0.96);
  }

  private streets() {
    for (const s of [-1, 1]) {
      for (let i = 0; i < 125; i++) {
        const z = i * 16 + (s > 0 ? 2 : 8);
        if (z > 1990 || (z > 685 && z < 1040) || (z > 1050 && z < 1162)) continue;
        const { trackHalfWidth: w } = this.surface.sampleSurface(0, z);
        const park = z > 1295 && z < 1675;
        if (!park) this.cottage(s * (w + 8.5 + i % 3), z, i + s + 2, 0);
        if (i % 2 === 0) this.cottage(s * (w + (park ? 39 : 24)), z + 6, i + 2, 1);
        if (i % 2 === 0 || z > 1660) this.lamp(s * (w + 1.8), z);
      }
    }
    for (const start of [65, 209, 328]) {
      for (let k = 0; k < 24; k++) {
        const z = start + k;
        const y = this.height(-8, z);
        this.box(slate, -8, y - 0.16, z + 0.5, 4.2, 0.54, 1);
        this.box(snow, -8, y + 0.11, z + 0.5, 4.2, 0.09, 0.92);
        for (const edge of [-6, -10]) this.box(gold, edge, y + 0.17, z + 0.5, 0.15, 0.08, 0.95, true);
      }
    }
    for (const z of [25, 83, 145, 215, 287, 351, 411, 644, 1345, 1495, 1635, 1705, 1765, 1825, 1885]) {
      this.festoon(z, this.surface.sampleSurface(0, z).trackHalfWidth + 1, z > 150 && z < 310 ? 14 : 9);
    }
    for (const z of [60, 331, 1718, 1850]) this.arch(z, 16.9, 6, slate, gold, 2.1);
  }

  private townHall() {
    const z = this.track.length + 47, y = this.height(0, z);
    this.box(0xd38c79, 0, y + 6, z, 42, 14, 12);
    this.box(slate, 0, y + 13.5, z, 45, 1.5, 14);
    this.box(snow, 0, y + 14.4, z, 45.4, 0.45, 14.5);
    for (let i = -5; i <= 5; i++) {
      const x = i * 3.8;
      this.box(ivory, x, y + 9.5, z - 6.1, 2, 3.8, 0.25, true);
      this.box(timber, x, y + 9.5, z - 6.3, 0.17, 3.8, 0.15);
      this.box(timber, x, y + 9.8, z - 6.3, 2, 0.17, 0.15);
      this.box(0x743557, x, y + 2.8, z - 6.1, 2.85, 6, 0.32);
      this.box(gold, x, y + 3.2, z - 6.35, 2.36, 4.4, 0.18, true);
      this.box(snow, x, y + 6.3, z - 6.58, 3.7, 0.41, 1.4);
      this.ball(lights[Math.abs(i) % 4], x, y + 12.8, z - 7.24, 0.3);
    }
    for (const s of [-1, 1]) {
      this.box(slate, s * 17, y + 8.5, z - 3, 6, 19, 9);
      this.box(ivory, s * 17, y + 15.1, z - 7.6, 2.6, 3.4, 0.19, true);
      this.cone(0x944361, s * 17, y + 22, z - 3, 5.8, 10);
      this.star(s * 17, y + 27.5, z - 3, 1.6);
      for (let i = 0; i < 6; i++) this.lamp(s * 12.8, z - 21 - i * 9);
    }
    this.box(0x914261, 0, y + 14, z - 2, 10.7, 10.7, 10, false, Math.PI / 4);
    this.star(0, y + 15, z - 7.3, 3.2);
    this.festoon(z - 17, 16, 8);
  }

  private rooftops() {
    for (const roof of this.track.rooftops ?? []) {
      const { xOffset: x, width: w, zStart, zTop, zEnd } = roof;
      for (let z = zStart; z < zEnd; z += 1.5) {
        const a = this.height(x, z), b = this.height(x, z + 1.5);
        const y = (a + b) / 2;
        const pitch = Math.atan2(a - b, 1.5);
        const ramp = z < zTop || z >= zEnd - 30;
        this.box(ramp ? 0xb27849 : slate, x, y - 0.13, z + 0.75, w, 0.36, Math.hypot(a - b, 1.5), false, 0, pitch);
        this.box(snow, x, y + 0.06, z + 0.75, w - 0.9, 0.1, ramp ? 1.04 : 1.8, false, 0, pitch);
        for (const s of [-1, 1]) {
          const edge = x + s * (w / 2 - 0.25);
          this.box(gold, edge, y + 0.11, z + 0.75, 0.18, 0.13, 1.8, true, 0, pitch);
          if ((z - zStart) % 6 === 0) {
            this.actor(edge, a + 1.6, z, (p, t) => {
              p.position.y = a + 1.65 + Math.sin(t * 2 + z + s) * 0.22;
            }, () => {
              this.box(ivory, 0, 0, 0, 0.23, 0.85, 0.23, true);
              this.ball(gold, 0, 0.61, 0, 0.15, true, 0.28);
            });
          }
        }
        if (!ramp && (z - zStart) % 15 === 0) {
          this.box(timber, x + 7, y - 3.8, z, 5, 6, 9);
          this.box(snow, x + 7, y - 0.68, z, 5.2, 0.42, 9.5);
          for (const dx of [6, 8]) this.box(gold, x + dx, y - 2.4, z - 4.55, 1, 1.4, 0.15, true);
        }
      }
    }
  }

  private rink() {
    const y = this.height(0, 530);
    this.box(timber, 0, y + 1, 530, 2.5, 6, 2.5);
    for (let i = 0; i < 6; i++) {
      const r = 5.7 - 0.77 * i, top = y + 5 + i * 2.6;
      this.cone(0x126555, 0, top, 530, r, 7);
      this.cone(snow, 0, top + 0.66, 530, r * 0.92, 6.4);
      for (let j = 0; j < 32; j++) {
        const a = j * TAU / 32;
        this.ball(lights[(j + i) % 4], r * Math.cos(a), top - 3.18 + Math.sin(a * 4) * 0.28,
          530 + r * Math.sin(a), 0.22);
      }
    }
    this.star(0, y + 21.8, 530, 2);
    // Inlaid skating circles over the track's procedural blue ice shader.
    for (const [rz, rx] of [[121, 26], [40, 23], [22, 16], [9, 9]]) {
      const ring = (a: number) => {
        const x = rx * Math.sin(a), z = 530 + rz * Math.cos(a);
        return point(x, this.height(x, z) + 0.055, z);
      };
      for (let j = 0; j < 128; j++) this.beam(j % 8 ? 0x94eaff : ivory, ring(j * TAU / 128), ring((j + 1) * TAU / 128), 0.105, true);
    }
    for (let i = 0; i < 8; i++) {
      const z = [430, 466, 530, 530, 530, 530, 594, 630][i];
      const rx = i % 2 ? 19 : 13, rz = z === 530 ? 26 : 12;
      const skater = this.actor(0, 0, z, (p, t) => {
        const a = i * Math.PI / 2 + t * (i % 2 ? 0.34 : 0.43);
        const x = rx * Math.cos(a), zz = z + rz * Math.sin(a);
        p.position.set(x, this.height(x, zz) + 0.06, zz);
        p.rotation.set(0, Math.atan2(-rx * Math.sin(a), rz * Math.cos(a)), 0.12 * Math.sin(4 * a), 'YXZ');
        p.scale.setScalar(1.25);
      }, () => {
        const green = 0x94d239;
        this.ball(red, 0, 0.9, 0, 0.48, false, 0.56, 0.38);
        this.ball(snow, 0, 1.24, 0, 0.45, false, 0.12, 0.38);
        this.ball(green, 0, 1.59, 0.06, 0.52, false, 0.43, 0.44);
        this.cone(red, 0, 2.17, 0, 0.5, 0.77);
        this.ball(snow, 0, 1.88, 0, 0.55, false, 0.12, 0.49);
        this.ball(snow, 0, 2.56, 0, 0.16, false);
        this.ball(timber, 0, 1.54, 0.51, 0.08, false);
        for (const s of [-1, 1]) {
          this.ball(ivory, 0.17 * s, 1.65, 0.46, 0.12);
          this.ball(0x21162c, 0.15 * s, 1.64, 0.55, 0.058, false);
          this.box(red, s * 0.61, 1.08, 0, 0.66, 0.22, 0.25, false, s * 0.21);
          this.ball(green, s * 0.95, 1.15, 0, 0.17, false);
          this.box(green, s * 0.22, 0.38, s * 0.13, 0.18, 0.51, 0.25);
          this.box(timber, s * 0.22, 0.16, s * 0.13, 0.28, 0.22, 0.55);
          this.box(mint, s * 0.22, 0.04, s * 0.13, 0.06, 0.08, 0.68, true);
        }
      });
      this.skaters.push(skater);
    }
  }

  private funnel() {
    for (let i = 0; i <= 105; i++) {
      const t = i / 105, z = 705 + 263 * t;
      const x = 0.76 * this.surface.sampleSurface(0, z).trackHalfWidth * Math.sin(3 * Math.PI * t);
      this.ball(i % 3 ? gold : ivory, x, this.height(x, z) + 0.18, z, 0.19);
    }
    for (const s of [-1, 1]) {
      for (let z = 682; z < 1012; z += 4) {
        const p = (zz: number, u: number) => {
          const x = s * this.surface.sampleSurface(0, zz).trackHalfWidth * u;
          return point(x, this.height(x, zz) + 0.15, zz);
        };
        for (const u of [0.83, 0.98]) this.beam(u > 0.9 ? mint : 0x86caff, p(z, u), p(z + 4, u), 0.18, true);
        if ((z - 682) % 12 === 0) {
          const a = p(z, 1.08);
          this.cone(0x75d8ff, a.x, a.y + 1.5, z, 1.8, 6.2);
          this.ball(ivory, a.x, a.y + 4.65, z, 0.23);
        }
      }
    }
    for (const z of [981, 990, 999, 1008]) this.arch(z, 12.6, 5, 0x80b9ff, mint, 1.7);
  }

  private runway() {
    for (const loop of this.track.loops ?? []) {
      const lane = -loop.shift / 2;
      for (let z = 1020; z < loop.zEntry - 4; z += 5) {
        for (const s of [-1, 1]) {
          const x = lane + s * 3.2;
          this.beam(mint, point(x, this.height(x, z) + 0.12, z), point(x, this.height(x, z + 5) + 0.12, z + 5), 0.19, true);
          this.beam(gold, point(x, this.height(x, z) + 0.12, z), point(lane, this.height(lane, z + 2) + 0.12, z + 2), 0.31, true);
        }
      }
      const at = (i: number) => sampleLoop(this.surface, loop, i / 128);
      for (let i = 0; i < 128; i++) {
        const a = at(i), b = at(i + 1);
        const pitch = Math.atan2(a.y - b.y, b.z - a.z);
        const span = Math.hypot(a.y - b.y, a.z - b.z);
        this.box(i % 4 ? 0x4654a1 : 0x69aaff, (a.x + b.x) / 2, (a.y + b.y) / 2 - Math.cos(pitch) * 0.19,
          (a.z + b.z) / 2 - Math.sin(pitch) * 0.19, 5.8, 0.36, span + 0.1, false, 0, pitch);
        for (const s of [-1, 1]) {
          const p = (v: typeof a) => point(v.x + s * 2.8, v.y, v.z);
          this.beam(s < 0 ? mint : gold, p(a), p(b), 0.32, true);
          if (i % 4 === 0) this.ball(ivory, a.x + s * 2.8, a.y, a.z, 0.29);
        }
      }
    }
  }

  private clock() {
    for (let z = 1215; z < 1229; z += 4) {
      for (const x of [-4, 4]) {
        this.beam(gold, point(x, this.height(x, z) + 0.17, z), point(0, this.height(0, z + 2.4) + 0.17, z + 2.4), 0.3, true);
      }
    }
    for (const { z, halfWidth: w } of this.track.clockTowers ?? []) {
      const y = this.height(0, z);
      this.arch(z, w + 1.5, 11, 0x9f6574, gold, 3);
      this.box(0xc87c71, 0, y + 22.8, z, 17.5, 14, 8);
      for (const s of [-1, 1]) {
        this.box(slate, s * 11.6, y + 9.5, z, 3.2, 22, 7);
        this.box(gold, s * 11.6, y + 10, z - 3.55, 0.4, 20, 0.19, true);
        this.cone(0x465483, s * 11.6, y + 24, z, 4.5, 9);
        this.star(s * 11.6, y + 29, z, 1.3);
        this.box(slate, s * 8.3, y + 23, z - 4.04, 1.1, 14, 0.58);
      }
      this.box(snow, 0, y + 30.1, z, 20, 1, 10);
      this.cone(slate, 0, y + 35.6, z, 11.5, 12);
      this.star(0, y + 42, z, 2.3);
      this.ball(timber, 0, y + 22.7, z - 4.2, 6.7, false, 6.7, 0.44);
      this.ball(ivory, 0, y + 22.7, z - 4.6, 6.2, true, 6.2, 0.34);
      for (let i = 0; i < 12; i++) {
        const a = i * TAU / 12;
        this.box(timber, 5.3 * Math.sin(a), y + 22.7 + 5.3 * Math.cos(a), z - 5, 0.34, 1, 0.21, false, -a);
      }
      for (const length of [3.3, 4.8]) {
        this.actor(0, y + 22.7, z - 5.15, (p, t) => {
          p.rotation.z = length > 4 ? t * 0.42 : t * 0.035 - 1.1;
        }, () => this.box(timber, 0, length / 2, 0, 0.43, length, 0.25));
      }
      this.ball(red, 0, y + 22.7, z - 5.4, 0.57);
    }
  }

  private park() {
    const x = -37, z = 1410, y = this.height(x, z) + 22;
    for (const s of [-1, 1]) this.beam(slate, point(x, y, z), point(x + s * 12, y - 25, z), 1.8);
    const radius = 17;
    this.actor(x, y, z, (p, t) => { p.rotation.z = t * 0.16; }, () => {
      const rim = (i: number, r: number) => point(r * Math.cos(i * TAU / 72), r * Math.sin(i * TAU / 72), 0);
      for (let i = 0; i < 72; i++) {
        for (const r of [radius, radius - 1.4]) this.beam(r === radius ? gold : rose, rim(i, r), rim(i + 1, r), 0.31, true);
        if (i % 6 === 0) {
          this.beam(mint, point(0, 0, 0), rim(i, radius), 0.21, true);
          const p = rim(i, radius * 0.7);
          this.star(p.x, p.y, 0, 1.4);
        }
      }
      this.star(0, 0, -0.75, 4.2);
    });
    for (let i = 0; i < 12; i++) {
      this.actor(x, y, z, (p, t) => {
        const a = i * TAU / 12 + 0.16 * t;
        p.position.set(x + radius * Math.cos(a), y + radius * Math.sin(a), z - 1.45);
      }, () => {
        this.box(i % 2 ? red : slate, 0, -1.6, 0, 3.45, 1.3, 2.75);
        this.box(gold, 0, -0.35, 0, 3.12, 1.3, 2.5, true);
        this.box(timber, 0, -0.35, -1.3, 0.2, 1.4, 0.16);
        this.box(snow, 0, 0.38, 0, 3.62, 0.32, 3);
      });
    }
    const cx = 31, cz = 1530, cy = this.height(cx, cz);
    this.box(0xb05360, cx, cy - 1, cz, 20, 6, 20);
    this.box(gold, cx, cy + 2, cz, 20.25, 0.28, 20.25, true);
    this.actor(cx, cy + 2, cz, (p, t) => { p.rotation.y = t * 0.38; }, () => {
      this.cone(red, 0, 9.5, 0, 12.5, 6.5);
      this.box(gold, 0, 6, 0, 1, 12, 1, true);
      this.star(0, 13.4, 0, 1.7);
      for (let i = 0; i < 16; i++) {
        const a = TAU * i / 16, dx = Math.cos(a), dz = Math.sin(a);
        this.beam(i % 2 ? gold : ivory, point(0, 12.83, 0), point(dx * 12.5, 6.28, dz * 12.5), 0.36, true);
        this.ball(i % 2 ? gold : rose, dx * 12.4, 6.2, dz * 12.4, 0.49);
        if (i % 2) continue;
        const mx = dx * 8.6, mz = dz * 8.6;
        this.box(gold, mx, 3.2, mz, 0.16, 6.4, 0.16, true);
        this.ball(snow, mx, 2, mz, 1.22, false, 0.75, 1.12);
        this.ball(snow, mx - dz, 2.98, mz + dx, 0.58, false, 0.77);
        this.box(red, mx, 2.71, mz, 1.26, 0.28, 1.26);
        for (const s of [-1, 1]) this.box(timber, mx + dz * s * 0.7, 1.08, mz - dx * s * 0.7, 0.33, 1.3, 0.33);
      }
    });
    for (const s of [-1, 1]) {
      for (let zz = 1316; zz < 1680; zz += 19) {
        const distance = zz - (s > 0 ? cz : z);
        if (distance > -85 && distance < 32) continue;
        const xx = s * 24, yy = this.height(xx, zz);
        this.box(0xa85946, xx, yy - 0.64, zz, 7, 3.85, 10);
        this.box(snow, xx, yy + 1.36, zz, 7.5, 0.25, 10.5);
        for (const corner of [-1, 1]) {
          this.box(timber, xx - 3.2 * s, yy + 2.5, zz + corner * 4.7, 0.28, 3, 0.28);
          this.box(timber, xx + 3.2 * s, yy + 3.4, zz + corner * 4.7, 0.28, 4.4, 0.28);
        }
        for (let j = 0; j < 6; j++) {
          const dz = j * 1.45 - 3.65, size = 0.55 + (j % 3) * 0.25;
          this.box(j % 2 ? red : 0x358e80, xx - 2.7 * s, yy + 1.5 + size / 2, zz + dz, 0.9, size, 1.1);
          this.box(gold, xx - 3.18 * s, yy + 1.5 + size / 2, zz + dz, 0.1, size, 0.16, true);
        }
        for (let j = -4; j <= 4; j++) {
          this.box(j % 2 ? red : snow, xx, yy + 4.6, zz + j * 1.18, 8.9, 0.5, 1.2, false, s * 0.2);
          this.ball(gold, xx - s * 4.25, yy + 3.4, zz + j * 1.18, 0.17);
        }
      }
    }
    for (const zz of [1372, 1472, 1590]) this.arch(zz, 10, 5, red, mint, 0.9);
  }
}
