import * as THREE from 'three';
import type { SurfaceSampler, TrackDefinition, Vec3 } from '../core/Contracts';

const TAU = Math.PI * 2;
const SNOW = 0xf0f8ff;
const TIMBER = 0x52312a;
const DARK_STONE = 0x3b4462;
const WARM_STONE = 0x7b7888;
const SLATE = 0x2f3b5c;
const RED = 0xd42c44;
const GOLD = 0xffc656;
const AMBER = 0xffa63a;
const MINT = 0x4df5e2;
const ROSE = 0xff5a87;
const IVORY = 0xfff0be;
const PINE = 0x165f48;
const LIGHTS = [GOLD, ROSE, MINT, IVORY];

const FACADE_PALETTE = [
  0xf2cca0, // warm ochre plaster
  0xe7b698, // storybook peach
  0xdcd2c8, // alpine cream
  0xe69aa4, // whimsical pastel rose
  0x9ecbd1, // frosty turquoise
  0xc9a37e, // honey timber
  0xb9a8c9, // twilight lavender
];

const COAT_PALETTE = [0xd42c44, 0x1f7a5c, 0x2d68b8, 0xd88c28, 0x8f3a7a, 0xc75444, 0x3a8c8c];
const HAT_PALETTE = [RED, GOLD, 0x2c8c68, 0xe85a84, 0x3c78d8];

const pt = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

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

interface LocalFrame {
  origin: THREE.Vector3;
  yaw: number;
  q: THREE.Quaternion;
}

/**
 * «Звёздный Альпбург» — Fairytale mountain castle cascading down live
 * zigzagging terraced streets into a grand Christmas Celebration Square.
 * Built from batched instanced primitives with zero PointLights for smooth
 * 60–120 FPS on both Apple Silicon and Windows laptops.
 */
export class MagicTownWorld {
  readonly root = new THREE.Group();
  private readonly boxGeo = new THREE.BoxGeometry();
  private readonly globe = new THREE.SphereGeometry(1, 8, 6);
  private readonly coneGeo = new THREE.ConeGeometry(1, 1, 10);
  private readonly solid = new THREE.MeshLambertMaterial();
  private readonly light = new THREE.MeshBasicMaterial({ toneMapped: false });
  private readonly haze = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0.2,
    depthWrite: false,
  });
  private readonly blocks = new Map<number, Map<Shape, Part[]>>();
  private readonly batches: Batch[] = [];
  private readonly matrix = new THREE.Matrix4();
  private readonly transform = new THREE.Object3D();
  private readonly actors: { pivot: THREE.Object3D; z: number; animate: (time: number) => void }[] = [];
  private readonly skaters: THREE.Object3D[] = [];
  private time = 0;
  private cooldown = 0;
  private parent?: THREE.Object3D;
  private frame?: LocalFrame;

  private readonly iceZoneStart: number;
  private readonly iceZoneEnd: number;
  private readonly iceCenterZ: number;

  constructor(
    private readonly track: TrackDefinition,
    private readonly surface: SurfaceSampler,
  ) {
    this.root.name = 'Звёздный Альпбург';
    const iz = track.iceZones[0] ?? { zStart: 755, zEnd: 915 };
    this.iceZoneStart = iz.zStart;
    this.iceZoneEnd = iz.zEnd;
    this.iceCenterZ = (iz.zStart + iz.zEnd) * 0.5;

    this.buildSummitCastle();
    this.buildZigzagStreets();
    this.buildOverpassBridges();
    this.buildSteamTrainViaduct();
    this.buildIcePiazza();
    this.buildChristmasMarketAndFairground();
    this.buildClockArch();
    this.buildStreetLife();
    this.buildChristmasSquare();
    this.compile();
    this.update(0, { x: 0, y: 0, z: 0 });
  }

  private sampleCenter(z: number) {
    return this.surface.sampleSurface(0, z);
  }

  private centerX(z: number): number {
    return this.sampleCenter(z).centerX;
  }

  private halfWidth(z: number): number {
    return this.sampleCenter(z).trackHalfWidth;
  }

  private streetYaw(z: number): number {
    const a = this.centerX(z - 4);
    const b = this.centerX(z + 4);
    return Math.atan2(b - a, 8);
  }

  private height(x: number, z: number): number {
    return this.surface.sampleSurface(x, z).height;
  }

  private streetPos(z: number, lateral: number, dy = 0): THREE.Vector3 {
    const cx = this.centerX(z);
    const yaw = this.streetYaw(z);
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    // Perpendicular right vector to forward tangent (sinY, cosY) is (cosY, -sinY)
    const wx = cx + lateral * cosY;
    const wz = z - lateral * sinY;
    return pt(wx, this.height(wx, wz) + dy, wz);
  }

  private withFrame(origin: THREE.Vector3, yaw: number, build: () => void): void {
    const prev = this.frame;
    this.frame = {
      origin,
      yaw,
      q: new THREE.Quaternion().setFromAxisAngle(pt(0, 1, 0), yaw),
    };
    build();
    this.frame = prev;
  }

  private add(
    shape: Shape,
    color: number,
    position: THREE.Vector3,
    scale: THREE.Vector3,
    rotation?: THREE.Quaternion,
  ) {
    let pos = position;
    let rot = rotation;
    if (this.frame && !this.parent) {
      pos = position.clone().applyQuaternion(this.frame.q).add(this.frame.origin);
      rot = rotation ? this.frame.q.clone().multiply(rotation) : this.frame.q.clone();
    }
    const worldZ = this.parent?.position.z ?? pos.z;
    const start = 220 * Math.floor(worldZ / 220);
    if (!this.blocks.has(start)) this.blocks.set(start, new Map());
    const block = this.blocks.get(start)!;
    if (!block.has(shape)) block.set(shape, []);
    const obj = this.transform;
    obj.position.copy(pos);
    obj.scale.copy(scale);
    if (rot) obj.quaternion.copy(rot);
    else obj.quaternion.identity();
    obj.updateMatrix();
    block.get(shape)!.push({ local: obj.matrix.clone(), color, pivot: this.parent });
  }

  private box(
    color: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    lit = false,
    rz = 0,
    rx = 0,
    ry = 0,
  ) {
    this.add(
      lit ? 'neon' : 'box',
      color,
      pt(x, y, z),
      pt(w, h, d),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')),
    );
  }

  private ball(color: number, x: number, y: number, z: number, r: number, lit = true, h = r, d = r) {
    this.add(lit ? 'bulb' : 'ball', color, pt(x, y, z), pt(r, h, d));
  }

  private cone(color: number, x: number, y: number, z: number, r: number, h: number, side = 1) {
    this.add(
      'cone',
      color,
      pt(x, y, z),
      pt(r, h, r),
      new THREE.Quaternion().setFromAxisAngle(pt(1, 0, 0), side < 0 ? Math.PI : 0),
    );
  }

  private beam(color: number, a: THREE.Vector3, b: THREE.Vector3, thickness: number, lit = false) {
    const delta = b.clone().sub(a);
    const len = delta.length();
    if (len < 0.01) return;
    this.add(
      lit ? 'neon' : 'box',
      color,
      a.clone().lerp(b, 0.5),
      pt(thickness, thickness, len + 0.04),
      new THREE.Quaternion().setFromUnitVectors(pt(0, 0, 1), delta.normalize()),
    );
  }

  private star(x: number, y: number, z: number, r: number) {
    for (let i = 0; i < 5; i++) {
      const tip = (k: number) =>
        pt(x + r * Math.sin((k * TAU) / 5), y + r * Math.cos((k * TAU) / 5), z);
      this.beam(GOLD, tip(i), tip(i + 2), 0.14 * r, true);
    }
    this.ball(IVORY, x, y, z, r * 0.34);
  }

  private actor(
    x: number,
    y: number,
    z: number,
    animate: (pivot: THREE.Object3D, time: number) => void,
    build: () => void,
  ) {
    const pivot = new THREE.Object3D();
    pivot.position.set(x, y, z);
    pivot.updateMatrix();
    const prevParent = this.parent;
    const prevFrame = this.frame;
    this.parent = pivot;
    this.frame = undefined;
    build();
    this.parent = prevParent;
    this.frame = prevFrame;
    this.actors.push({ pivot, z, animate: (t) => animate(pivot, t) });
    return pivot;
  }

  private compile() {
    const color = new THREE.Color();
    for (const [start, block] of this.blocks) {
      for (const [shape, parts] of block) {
        const geometry =
          shape === 'box' || shape === 'neon'
            ? this.boxGeo
            : shape === 'cone'
              ? this.coneGeo
              : this.globe;
        const material =
          shape === 'neon' || shape === 'bulb'
            ? this.light
            : shape === 'smoke'
              ? this.haze
              : this.solid;
        const mesh = new THREE.InstancedMesh(geometry, material, parts.length);
        const moving: Batch['moving'] = [];
        parts.forEach(({ local, color: hex, pivot }, index) => {
          if (pivot) {
            moving.push({ index, local, pivot });
            mesh.setMatrixAt(index, this.matrix.multiplyMatrices(pivot.matrix, local));
          } else {
            mesh.setMatrixAt(index, local);
          }
          mesh.setColorAt(index, color.setHex(hex));
        });
        if (moving.length) mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.frustumCulled = false;
        this.root.add(mesh);
        this.batches.push({ mesh, start, moving });
      }
    }
    this.blocks.clear();
  }

  /** Temporarily unhide every instanced batch so WebGL/Metal compiles all shaders up front. */
  prepareForCompile(): () => void {
    const prev = this.batches.map((b) => b.mesh.visible);
    for (const b of this.batches) b.mesh.visible = true;
    return () => {
      for (let i = 0; i < this.batches.length; i++) {
        this.batches[i]!.mesh.visible = prev[i]!;
      }
    };
  }

  update(dt: number, rider: Vec3): boolean {
    this.time += dt;
    this.cooldown = Math.max(0, this.cooldown - dt);
    for (const actor of this.actors) {
      if (actor.z < rider.z - 260 || actor.z > rider.z + 640) continue;
      actor.animate(this.time);
      actor.pivot.updateMatrix();
    }
    for (const { mesh, start, moving } of this.batches) {
      mesh.visible = start + 220 > rider.z - 90 && start < rider.z + 520;
      if (!mesh.visible || !moving.length) continue;
      for (const part of moving) {
        mesh.setMatrixAt(part.index, this.matrix.multiplyMatrices(part.pivot.matrix, part.local));
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
    if (this.cooldown || rider.z < this.iceZoneStart - 10 || rider.z > this.iceZoneEnd + 10) {
      return false;
    }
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
    for (const res of [this.boxGeo, this.globe, this.coneGeo, this.solid, this.light, this.haze]) {
      res.dispose();
    }
    this.actors.length = this.batches.length = this.skaters.length = 0;
  }

  // ---------------------------------------------------------------------------
  // Shared reusable props: villagers, pine trees, lanterns, arches, garlands
  // ---------------------------------------------------------------------------

  private buildVillagerParts(coat: number, hat: number, armsUp = false, holdingGift = false) {
    // Boots & legs
    this.box(TIMBER, -0.15, 0.24, 0, 0.16, 0.48, 0.22);
    this.box(TIMBER, 0.15, 0.24, 0, 0.16, 0.48, 0.22);
    // Warm winter coat & white fur hem
    this.cone(coat, 0, 0.92, 0, 0.42, 0.96);
    this.ball(SNOW, 0, 0.52, 0, 0.44, false, 0.11, 0.44);
    // Scarf
    this.ball(hat === RED ? GOLD : RED, 0, 1.32, 0, 0.26, false, 0.1, 0.26);
    // Head
    this.ball(0xf9d5b8, 0, 1.54, 0, 0.23, false);
    // Winter hat + white pom-pom
    this.cone(hat, 0, 1.9, 0, 0.25, 0.5);
    this.ball(SNOW, 0, 1.69, 0, 0.26, false, 0.08, 0.26);
    this.ball(SNOW, 0, 2.16, 0, 0.1, false);
    // Arms
    const armAngle = armsUp ? 2.3 : 0.42;
    const armY = armsUp ? 1.46 : 1.04;
    for (const s of [-1, 1]) {
      this.box(coat, s * 0.4, armY, holdingGift ? 0.16 : 0, 0.16, 0.54, 0.16, false, s * armAngle);
      this.ball(SNOW, s * (armsUp ? 0.54 : 0.48), armsUp ? 1.66 : 0.84, holdingGift ? 0.25 : 0, 0.1, false);
    }
    if (holdingGift) {
      this.box(GOLD, 0, 1.05, 0.42, 0.42, 0.36, 0.36);
      this.box(RED, 0, 1.05, 0.42, 0.44, 0.09, 0.38, true);
      this.box(RED, 0, 1.05, 0.42, 0.09, 0.38, 0.38, true);
    }
  }

  private buildFriendlyElkinParts(skates = false) {
    const green = 0x8fd038;
    this.ball(RED, 0, 0.92, 0, 0.46, false, 0.55, 0.38);
    this.ball(SNOW, 0, 1.24, 0, 0.44, false, 0.12, 0.38);
    this.ball(green, 0, 1.58, 0.05, 0.48, false, 0.4, 0.42);
    this.cone(RED, 0, 2.14, 0, 0.46, 0.72);
    this.ball(SNOW, 0, 1.86, 0, 0.5, false, 0.12, 0.45);
    this.ball(SNOW, 0, 2.52, 0, 0.15, false);
    for (const s of [-1, 1]) {
      this.ball(IVORY, 0.16 * s, 1.64, 0.44, 0.11);
      this.ball(0x21162c, 0.15 * s, 1.63, 0.52, 0.055, false);
      this.box(RED, s * 0.56, 1.12, 0, 0.58, 0.2, 0.22, false, s * 0.35);
      this.ball(green, s * 0.86, 1.22, 0, 0.16, false);
      this.box(green, s * 0.2, 0.38, 0, 0.17, 0.48, 0.22);
      this.box(TIMBER, s * 0.2, 0.15, 0, 0.25, 0.2, 0.48);
      if (skates) this.box(MINT, s * 0.2, 0.04, 0, 0.06, 0.08, 0.62, true);
    }
  }

  private snowPine(x: number, z: number, scale = 1, festive = false) {
    const y = this.height(x, z);
    this.box(TIMBER, x, y + 1.2 * scale, z, 0.75 * scale, 2.8 * scale, 0.75 * scale);
    for (let t = 0; t < 4; t++) {
      const r = (3.1 - t * 0.58) * scale;
      const h = (3.8 - t * 0.42) * scale;
      const ty = y + (3.2 + t * 2.15) * scale;
      this.cone(PINE, x, ty, z, r, h);
      this.cone(SNOW, x, ty + 0.35 * scale, z, r * 0.86, h * 0.84);
      if (festive) {
        for (let b = 0; b < 6; b++) {
          const a = (b * TAU) / 6 + t * 0.5;
          this.ball(
            LIGHTS[(b + t) % 4],
            x + Math.cos(a) * r * 0.72,
            ty - h * 0.22,
            z + Math.sin(a) * r * 0.72,
            0.18 * scale,
          );
        }
      }
    }
  }

  private lampAt(p: THREE.Vector3, candyCane = false) {
    this.box(DARK_STONE, p.x, p.y + 0.45, p.z, 0.62, 1.0, 0.62);
    this.box(candyCane ? RED : SLATE, p.x, p.y + 2.4, p.z, 0.24, 4.6, 0.24);
    if (candyCane) {
      for (let i = 0; i < 4; i++) {
        this.box(SNOW, p.x, p.y + 1.1 + i * 0.95, p.z, 0.28, 0.36, 0.28);
      }
    }
    this.box(GOLD, p.x, p.y + 4.95, p.z, 0.85, 1.15, 0.85, true);
    this.cone(SLATE, p.x, p.y + 5.85, p.z, 0.95, 0.75);
    this.ball(IVORY, p.x, p.y + 6.3, p.z, 0.18);
  }

  private streetFestoon(z: number, heightAbove = 9.5) {
    const w = this.halfWidth(z) + 2.2;
    const left = this.streetPos(z, -w, heightAbove);
    const right = this.streetPos(z, w, heightAbove);
    for (const pole of [left, right]) {
      this.box(SLATE, pole.x, pole.y - heightAbove * 0.5, pole.z, 0.34, heightAbove + 2.5, 0.34);
      this.ball(GOLD, pole.x, pole.y + 0.6, pole.z, 0.36);
    }
    let prev = left.clone();
    const segs = 22;
    for (let i = 1; i <= segs; i++) {
      const t = i / segs;
      const sag = Math.sin(t * Math.PI) * 2.3;
      const cur = left.clone().lerp(right, t);
      cur.y -= sag;
      this.beam(TIMBER, prev, cur, 0.08);
      this.ball(LIGHTS[i % 4], cur.x, cur.y - 0.18, cur.z, 0.22, true, 0.28);
      if (i % 5 === 0 && i < segs) this.star(cur.x, cur.y - 0.9, cur.z, 0.55);
      prev = cur;
    }
  }

  private gothicTower(lx: number, ly: number, lz: number, radius: number, shaftH: number, spireH: number) {
    // Deep stone base + shaft
    this.box(DARK_STONE, lx, ly - 9, lz, radius * 2.1, 20, radius * 2.1);
    this.box(WARM_STONE, lx, ly + shaftH * 0.5, lz, radius * 1.85, shaftH, radius * 1.85);
    // Stone cornice & snow ledge
    this.box(DARK_STONE, lx, ly + shaftH + 0.6, lz, radius * 2.15, 1.3, radius * 2.15);
    this.box(SNOW, lx, ly + shaftH + 1.35, lz, radius * 2.2, 0.36, radius * 2.2);
    // Pointed gothic slate spire + snow cap + golden finial
    this.cone(SLATE, lx, ly + shaftH + 1.2 + spireH * 0.5, lz, radius * 1.55, spireH);
    this.cone(SNOW, lx, ly + shaftH + 1.8 + spireH * 0.56, lz, radius * 1.22, spireH * 0.72);
    this.box(GOLD, lx, ly + shaftH + 1.4 + spireH + 1.2, lz, 0.25, 2.8, 0.25, true);
    this.ball(IVORY, lx, ly + shaftH + 1.4 + spireH + 2.7, lz, 0.45);
    // Warm glowing gothic lancet windows on all 4 sides
    const rows = Math.max(2, Math.floor(shaftH / 6.5));
    for (let r = 0; r < rows; r++) {
      const wy = ly + 4.5 + r * (shaftH - 7) / Math.max(1, rows - 1);
      for (const s of [-1, 1]) {
        this.box(GOLD, lx + s * (radius * 0.94), wy, lz, 0.16, 2.6, 1.3, true);
        this.box(GOLD, lx, wy, lz + s * (radius * 0.94), 1.3, 2.6, 0.16, true);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Zone 1: Summit Fairytale Castle (z = -55..135m) — References 1 & 2
  // ---------------------------------------------------------------------------

  private buildSummitCastle() {
    const origin = this.streetPos(0, 0, 0);
    const yaw0 = this.streetYaw(0);

    this.withFrame(origin, yaw0, () => {
      // Towering Citadel behind the starting terrace (visible in sweep & intro)
      this.box(WARM_STONE, 0, 12, -32, 34, 30, 18);
      this.box(DARK_STONE, 0, 28, -32, 36, 2.2, 20);
      this.box(SNOW, 0, 29.4, -32, 36.5, 0.7, 20.5);
      // Warm palace windows overlooking the start courtyard
      for (let i = -3; i <= 3; i++) {
        this.box(GOLD, i * 4.2, 16, -22.9, 2.1, 4.8, 0.25, true);
        this.box(IVORY, i * 4.2, 8.5, -22.9, 2.1, 3.8, 0.25, true);
      }
      // 5 dramatic gothic spires crowning the summit castle
      this.gothicTower(0, 18, -34, 5.2, 22, 24);
      this.gothicTower(-14, 14, -29, 3.8, 18, 17);
      this.gothicTower(14, 14, -29, 3.8, 18, 17);
      this.gothicTower(-22, 6, -12, 4.2, 20, 16);
      this.gothicTower(22, 6, -12, 4.2, 20, 16);

      // Flanking Castle Courtyard Wings & foreground spires framing the start view
      for (const s of [-1, 1]) {
        this.box(WARM_STONE, s * 22, 5, 16, 10, 20, 34);
        this.box(SLATE, s * 22, 16.5, 16, 11.4, 3.5, 35);
        this.box(SNOW, s * 22, 18.6, 16, 11.6, 0.65, 35.4);
        this.gothicTower(s * 22.5, 4, 24, 3.6, 20, 18);
        for (let k = 0; k < 4; k++) {
          this.box(GOLD, s * 16.9, 6.5, 4 + k * 8.5, 0.2, 3.6, 2.1, true);
          this.box(AMBER, s * 16.9, 12.2, 4 + k * 8.5, 0.2, 2.8, 1.8, true);
        }
        // Royal red & gold banners
        for (const bz of [8, 24]) {
          this.box(RED, s * 16.5, 11, bz, 0.2, 5.8, 1.8);
          this.box(GOLD, s * 16.35, 11, bz, 0.14, 5.6, 0.36, true);
        }
      }
    });

    // Grand Castle Gateway Arch that Rudolf skies straight through (z = 44m)
    const gateZ = 44;
    const gatePos = this.streetPos(gateZ, 0, 0);
    const gateYaw = this.streetYaw(gateZ);
    const gateW = this.halfWidth(gateZ) + 1.5;

    this.withFrame(gatePos, gateYaw, () => {
      this.gothicTower(-gateW - 3.5, -2, 0, 4.4, 20, 17);
      this.gothicTower(gateW + 3.5, -2, 0, 4.4, 20, 17);
      // Stone bridge battlement spanning over the street
      this.box(WARM_STONE, 0, 12.8, 0, gateW * 2 + 4, 4.6, 5.8);
      this.box(SNOW, 0, 15.4, 0, gateW * 2 + 4.4, 0.6, 6.2);
      // Raised portcullis teeth & glowing golden crest
      for (let i = -5; i <= 5; i++) {
        this.box(DARK_STONE, i * 2.4, 10.2, 0, 0.38, 1.8, 0.38);
      }
      for (let i = -7; i <= 7; i++) {
        this.box(DARK_STONE, i * 2.6, 16.1, -2.5, 1.2, 1.4, 0.9);
        this.ball(LIGHTS[Math.abs(i) % 4], i * 2.6, 15.1, -3.1, 0.24);
      }
      this.star(0, 13.4, -3.2, 2.1);
      // Warm gateway torches
      for (const s of [-1, 1]) {
        this.box(DARK_STONE, s * (gateW - 0.6), 4.2, -3.1, 0.6, 1.5, 0.6);
        this.ball(AMBER, s * (gateW - 0.6), 5.3, -3.1, 0.65);
      }
    });

    // Castle Rampart Parapet Walls + glowing torches & lookout turrets (z = 52..135m)
    for (let z = 54; z <= 132; z += 13) {
      const w = this.halfWidth(z) + 1.8;
      const yaw = this.streetYaw(z);
      for (const s of [-1, 1]) {
        const p = this.streetPos(z, s * w, 0);
        this.withFrame(p, yaw, () => {
          this.box(DARK_STONE, 0, -4.5, 0, 2.4, 12, 13.2);
          this.box(WARM_STONE, 0, 1.6, 0, 2.2, 2.4, 13.2);
          this.box(SNOW, 0, 2.95, 0, 2.4, 0.38, 13.2);
          // Crenellations
          for (const dz of [-4.2, 0, 4.2]) {
            this.box(WARM_STONE, 0, 3.6, dz, 2.0, 1.1, 1.9);
          }
          // Glowing wall torch
          this.ball(AMBER, -s * 1.2, 3.7, 0, 0.48);
        });
      }
      if (z === 80 || z === 119) {
        const side = z === 80 ? -1 : 1;
        const tp = this.streetPos(z, side * (w + 5.5), -2);
        this.withFrame(tp, yaw, () => this.gothicTower(0, 0, 0, 3.2, 15, 12));
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Diverse 5-Style Multi-Tiered Houses along the Zigzagging Streets
  // ---------------------------------------------------------------------------

  private buildHouse(
    pos: THREE.Vector3,
    yaw: number,
    side: number,
    idx: number,
    tier: number,
    whimsical = false,
  ) {
    const style = whimsical ? (idx % 2 === 0 ? 2 : 3) : idx % 5;
    const w = 9.5 + (idx % 3) * 2.1;
    const d = 9.8 + ((idx + 1) % 3) * 1.8;
    const h = (tier === 0 ? 7.5 : 8.5) + (idx % 4) * 2.1;
    const facade = FACADE_PALETTE[(idx + tier * 2) % FACADE_PALETTE.length]!;
    const roofCol =
      style === 2
        ? [0xb83856, 0x3b6e8c, 0x7c4a82][idx % 3]!
        : style === 1
          ? SLATE
          : TIMBER;

    // Face the street: if on right (+1), street is -X local; if on left (-1), street is +X local
    const frontX = -side * (w * 0.5);

    this.withFrame(pos, yaw, () => {
      // Deep stone terraced foundation anchored cleanly into the sloped mountainside
      this.box(DARK_STONE, 0, -7 - tier * 2, 0, w + 1.2, 16 + tier * 6, d + 1.2);
      // Main body
      this.box(facade, 0, h * 0.5, 0, w, h, d);

      // Pitched snow-draped roof (distinct silhouettes per style)
      if (style === 1) {
        // Style 1: Stone Turret Manor with conical spire
        this.box(SLATE, 0, h + 2.2, 0, w + 1.4, 4.4, d + 1.4);
        this.box(SNOW, 0, h + 4.55, 0, w + 1.6, 0.55, d + 1.6);
        this.gothicTower(frontX * 0.65, h * 0.35, -d * 0.35, 2.2, h * 0.72, 7.5);
      } else if (style === 2) {
        // Style 2: Storybook Whimsical Cottage with steep frosted fairy cone/gable roof
        this.cone(roofCol, 0, h + 4.6, 0, Math.max(w, d) * 0.76, 9.4);
        this.cone(SNOW, 0, h + 5.2, 0, Math.max(w, d) * 0.68, 8.2);
        this.ball(GOLD, 0, h + 9.5, 0, 0.42);
      } else {
        // Styles 0, 3, 4: Steep alpine gable roof with snow eaves
        this.box(facade, 0, h - 0.1, 0, w, d * 0.68, d * 0.68, false, 0, Math.PI / 4);
        for (const sg of [-1, 1]) {
          this.box(
            roofCol,
            0,
            h + d * 0.24,
            sg * d * 0.26,
            w + 1.8,
            0.55,
            d * 0.78,
            false,
            0,
            sg * Math.PI / 4,
          );
          this.box(
            SNOW,
            0,
            h + d * 0.24 + 0.38,
            sg * d * 0.26,
            w + 2.0,
            0.48,
            d * 0.8,
            false,
            0,
            sg * Math.PI / 4,
          );
        }
      }

      // Half-timbering / architectural trim
      this.box(TIMBER, frontX, h * 0.5, -d * 0.48, 0.34, h, 0.34);
      this.box(TIMBER, frontX, h * 0.5, d * 0.48, 0.34, h, 0.34);
      this.box(TIMBER, frontX, h - 0.15, 0, 0.42, 0.38, d);
      if (style === 0 || style === 3) {
        this.box(TIMBER, frontX, h * 0.52, 0, 0.45, 0.35, d);
      }

      // Warm golden glowing windows (front facing street + side visible on approach!)
      const floors = tier === 0 ? 2 : 1;
      for (let fl = 0; fl < floors; fl++) {
        const wy = h - 2.0 - fl * 3.3;
        if (wy < 1.8) continue;
        for (const wz of [-d * 0.24, d * 0.24]) {
          const glowCol = (idx + fl) % 3 === 0 ? IVORY : GOLD;
          this.box(TIMBER, frontX, wy, wz, 0.3, 2.35, 1.9);
          this.box(glowCol, frontX - side * 0.16, wy, wz, 0.12, 1.9, 1.5, true);
          this.box(TIMBER, frontX - side * 0.24, wy, wz, 0.1, 1.9, 0.12);
          // Side window visible as the rider skis toward the house on curves
          this.box(glowCol, wz * 0.65, wy, -d * 0.51, 1.65, 1.95, 0.12, true);
        }
      }

      // Street-level festive details (Tier 0 only): shop awning, wooden balcony, garlands & wreaths
      if (tier === 0) {
        if (style === 0 || style === 3 || style === 4) {
          // Striped bakery/toyshop awning + warm glowing display window
          const awningX = frontX - side * 1.1;
          for (let k = -2; k <= 2; k++) {
            this.box(
              k % 2 === 0 ? RED : SNOW,
              awningX,
              3.45,
              k * 1.45,
              2.2,
              0.28,
              1.42,
              false,
              side * 0.24,
            );
          }
          this.box(AMBER, frontX - side * 0.15, 1.9, 0, 0.18, 2.1, 4.4, true);
          // Festive balcony above
          if (style === 3 && h > 8.5) {
            this.box(TIMBER, frontX - side * 0.9, 5.2, 0, 1.8, 0.28, 6.2);
            this.box(TIMBER, frontX - side * 1.7, 5.85, 0, 0.18, 1.1, 6.2);
            this.box(PINE, frontX - side * 1.8, 6.2, 0, 0.28, 0.35, 6.0);
            for (let b = -2; b <= 2; b++) {
              this.ball(LIGHTS[Math.abs(b + idx) % 4], frontX - side * 1.95, 6.15, b * 1.3, 0.16);
            }
          }
        }
        // Street-level festive glow lamp above doorway
        this.ball(GOLD, frontX - side * 0.45, 3.9, 0, 0.26);
      }

      // Chimney + gently rising animated smoke on every other Tier 0 house
      const chimX = side * (w * 0.2);
      const chimY = h + (style === 2 ? 5.2 : d * 0.35 + 2.2);
      const chimZ = d * 0.18;
      this.box(TIMBER, chimX, chimY, chimZ, 1.35, 4.2, 1.35);
      this.box(SNOW, chimX, chimY + 2.2, chimZ, 1.65, 0.3, 1.65);
      if (tier === 0 && idx % 3 === 0) {
        const chimWorld = pt(chimX, chimY + 2.6, chimZ).applyQuaternion(this.frame!.q).add(pos);
        for (let k = 0; k < 2; k++) {
          this.actor(
            chimWorld.x,
            chimWorld.y,
            chimWorld.z,
            (p, t) => {
              const u = (t * 0.24 + k * 0.5 + idx * 0.13) % 1;
              p.position.set(
                chimWorld.x + u * u * 3.6,
                chimWorld.y + u * 6.5,
                chimWorld.z + u * 1.5,
              );
              p.scale.setScalar(0.45 + Math.sin(u * Math.PI) * 0.9);
            },
            () => this.add('smoke', SNOW, pt(0, 0, 0), pt(1, 1.2, 1)),
          );
        }
      }
    });
  }

  private buildZigzagStreets() {
    let idx = 0;
    for (let z = 148; z <= 1540; z += 17) {
      const inIce = z >= this.iceZoneStart - 16 && z <= this.iceZoneEnd + 16;
      const inMarket = z >= 950 && z <= 1165;
      const whimsical = z >= 1275;
      const w = this.halfWidth(z);
      const yaw = this.streetYaw(z);

      for (const side of [-1, 1]) {
        // Tier 0: Curbside varied townhouses (clear of ice piazza & market stalls)
        if (!inIce && !inMarket) {
          const offset0 = w + 8.8 + (idx % 3) * 1.1;
          const p0 = this.streetPos(z + (side > 0 ? 0 : 7), side * offset0, 0);
          this.buildHouse(p0, yaw, side, idx, 0, whimsical);
        }

        // Tier 1: Mid-hillside terraced houses rising above the zigzag street (+7..10m up!)
        if (idx % 2 === 0) {
          const offset1 = w + (inIce || inMarket ? 29 : 23.5);
          const p1 = this.streetPos(z + 5, side * offset1, 7.5 + (idx % 3) * 1.8);
          this.buildHouse(p1, yaw, side, idx + 3, 1, whimsical);
        }

        // Tier 2: Upper cliffside silhouettes & snow pines framing the valley (+15m up!)
        if (idx % 3 === 0) {
          const offset2 = w + 41;
          const p2 = this.streetPos(z + 9, side * offset2, 15.5 + (idx % 2) * 3.2);
          if (idx % 6 === 0) {
            this.buildHouse(p2, yaw, side, idx + 7, 2, false);
          } else {
            this.snowPine(p2.x, p2.z, 1.55 + (idx % 3) * 0.25, idx % 4 === 0);
          }
        }

        // Streetlamps & warm curb glow
        if (!inIce && idx % 2 === 0) {
          const lp = this.streetPos(z, side * (w + 1.8), 0);
          this.lampAt(lp, whimsical && idx % 4 === 0);
        }
        idx++;
      }

      // Festive overhead garlands crossing the winding street
      if (!inIce && z % 68 < 17) {
        this.streetFestoon(z, 9.2);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Overpass Stone Footbridges with Cheering Villagers (z = 265, 510, 1095, 1425)
  // ---------------------------------------------------------------------------

  private buildOverpassBridges() {
    for (const z of [265, 510, 1095, 1425]) {
      const origin = this.streetPos(z, 0, 0);
      const yaw = this.streetYaw(z);
      const span = this.halfWidth(z) + 5.5;
      const deckH = 7.4;

      this.withFrame(origin, yaw, () => {
        // Bridge piers
        for (const s of [-1, 1]) {
          this.box(WARM_STONE, s * (span + 1.4), deckH * 0.5 - 2, 0, 3.4, deckH + 5, 5.2);
          this.box(SNOW, s * (span + 1.4), deckH + 2.2, 0, 3.8, 0.45, 5.6);
        }
        // Arched bridge deck + railings + holiday garlands
        const segs = 14;
        for (let i = 0; i < segs; i++) {
          const u = (i + 0.5) / segs * 2 - 1; // -1..1
          const x = u * span;
          const archLift = (1 - u * u) * 2.1;
          const segW = (span * 2) / segs + 0.2;
          this.box(WARM_STONE, x, deckH + archLift, 0, segW, 1.0, 4.4);
          this.box(SNOW, x, deckH + archLift + 0.55, 0, segW, 0.28, 4.6);
          for (const rz of [-2.05, 2.05]) {
            this.box(TIMBER, x, deckH + archLift + 1.15, rz, segW, 1.05, 0.26);
            this.box(PINE, x, deckH + archLift + 1.65, rz, segW, 0.34, 0.36);
            this.ball(LIGHTS[i % 4], x, deckH + archLift + 1.52, rz + Math.sign(rz) * 0.2, 0.18);
          }
        }
      });

      // Cheering townsfolk standing on the overpass bridge waving down at Rudolf!
      for (let v = -2; v <= 2; v++) {
        const u = v * 0.3;
        const archLift = (1 - u * u) * 2.1;
        const localPt = pt(u * span, deckH + archLift + 0.72, -1.2);
        const q = new THREE.Quaternion().setFromAxisAngle(pt(0, 1, 0), yaw);
        const worldPt = localPt.applyQuaternion(q).add(origin);
        const coat = COAT_PALETTE[Math.abs(v + z) % COAT_PALETTE.length]!;
        const hat = HAT_PALETTE[Math.abs(v * 3 + z) % HAT_PALETTE.length]!;
        this.actor(
          worldPt.x,
          worldPt.y,
          worldPt.z,
          (p, t) => {
            p.position.y = worldPt.y + Math.abs(Math.sin(t * 4.2 + v * 1.3)) * 0.32;
            p.rotation.set(0, yaw + Math.PI, Math.sin(t * 5.2 + v) * 0.14, 'YXZ');
          },
          () => this.buildVillagerParts(coat, hat, true, false),
        );
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Illuminated Holiday Steam Train chugging across an Alpine Viaduct (z = 615)
  // ---------------------------------------------------------------------------

  private buildSteamTrainViaduct() {
    const z = 615;
    const origin = this.streetPos(z, 0, 0);
    const yaw = this.streetYaw(z);
    const span = this.halfWidth(z) + 28;
    const deckH = 11.2;

    this.withFrame(origin, yaw, () => {
      // Stone viaduct bridge deck & tall arches
      this.box(DARK_STONE, 0, deckH, 0, span * 2, 1.5, 4.2);
      this.box(SNOW, 0, deckH + 0.85, 0, span * 2, 0.3, 4.4);
      for (const px of [-span + 4, -this.halfWidth(z) - 4, this.halfWidth(z) + 4, span - 4]) {
        this.box(WARM_STONE, px, deckH * 0.5 - 3, 0, 3.4, deckH + 7, 4.4);
      }
      for (let i = -14; i <= 14; i++) {
        this.ball(GOLD, i * 3.1, deckH + 1.15, -2.2, 0.2);
      }
    });

    // Animated locomotive + 3 glowing warm passenger carriages gliding smoothly across the viaduct!
    const q = new THREE.Quaternion().setFromAxisAngle(pt(0, 1, 0), yaw);
    const axisX = pt(1, 0, 0).applyQuaternion(q);
    this.actor(
      origin.x,
      origin.y + deckH + 1.1,
      origin.z,
      (p, t) => {
        const travel = ((t * 9.5) % (span * 2.2)) - span * 1.1;
        p.position.copy(origin).addScaledVector(axisX, travel);
        p.position.y = origin.y + deckH + 1.1;
        p.rotation.set(0, yaw, 0);
      },
      () => {
        // Red & gold festive steam locomotive
        this.box(RED, 0, 1.4, 0, 5.4, 2.3, 2.6);
        this.box(DARK_STONE, 2.2, 1.15, 0, 3.2, 1.8, 2.2);
        this.box(GOLD, 3.2, 2.4, 0, 0.75, 1.4, 0.75, true);
        this.ball(IVORY, 3.85, 1.4, 0, 0.42);
        this.box(GOLD, 0, 2.65, 0, 5.6, 0.28, 2.8, true);
        this.box(IVORY, -0.8, 1.65, -1.35, 1.8, 1.1, 0.12, true);
        // 3 illuminated holiday carriages
        for (let c = 1; c <= 3; c++) {
          const cx = -c * 6.8;
          this.box(c % 2 === 1 ? PINE : RED, cx, 1.45, 0, 5.8, 2.5, 2.5);
          this.box(SNOW, cx, 2.85, 0, 6.0, 0.35, 2.7);
          for (const wx of [-1.7, 0, 1.7]) {
            this.box(GOLD, cx + wx, 1.55, -1.3, 1.25, 1.1, 0.12, true);
            this.box(GOLD, cx + wx, 1.55, 1.3, 1.25, 1.1, 0.12, true);
          }
        }
      },
    );
  }

  // ---------------------------------------------------------------------------
  // Zone: Winter Ice Skating Piazza (z = 755..915m)
  // ---------------------------------------------------------------------------

  private buildIcePiazza() {
    const cz = this.iceCenterZ;
    const cx = this.centerX(cz);
    const cy = this.height(cx, cz);

    // Glowing decorative inlaid ice rings centered on the curve
    for (const [rx, rz] of [
      [18, 52],
      [12, 30],
      [6, 14],
    ]) {
      const ringPt = (a: number) => {
        const px = cx + rx * Math.sin(a);
        const pz = cz + rz * Math.cos(a);
        return pt(px, this.height(px, pz) + 0.06, pz);
      };
      const steps = 64;
      for (let j = 0; j < steps; j++) {
        this.beam(
          j % 6 === 0 ? IVORY : 0x8de8ff,
          ringPt((j * TAU) / steps),
          ringPt(((j + 1) * TAU) / steps),
          0.11,
          true,
        );
      }
    }

    // Cozy terraced hillside houses & festive pines framing both sides of the Ice Piazza
    for (let z = this.iceZoneStart - 5; z <= this.iceZoneEnd + 5; z += 26) {
      const w = this.halfWidth(z);
      const yaw = this.streetYaw(z);
      for (const side of [-1, 1]) {
        const p = this.streetPos(z, side * (w + 13.5), 1.5);
        this.buildHouse(p, yaw, side, Math.floor(z / 13) + (side > 0 ? 1 : 0), 0, true);
        const tp = this.streetPos(z + 11, side * (w + 5.5), 0);
        if (Math.abs(z - cz) > 18 || side > 0) this.snowPine(tp.x, tp.z, 1.25, true);
      }
    }

    // Festive piazza tree perched safely on the outer shoulder so Green-track riders have a wide open lane!
    const treePos = this.streetPos(cz, -(this.halfWidth(cz) + 3.5), 0);
    this.snowPine(treePos.x, treePos.z, 2.4, true);
    this.star(treePos.x, treePos.y + 23.5, treePos.z, 1.7);

    // Cheerful animated skaters (villagers + friendly Ёлкины) gliding in wide scenic loops
    for (let i = 0; i < 6; i++) {
      const z0 = cz + (i - 2.5) * 20;
      const c0 = this.centerX(z0);
      const rx = i % 2 === 0 ? 11.5 : 15;
      const rz = 11;
      const isElkin = i % 2 === 0;
      const coat = COAT_PALETTE[i % COAT_PALETTE.length]!;
      const hat = HAT_PALETTE[i % HAT_PALETTE.length]!;
      const skater = this.actor(
        c0,
        cy,
        z0,
        (p, t) => {
          const a = (i * Math.PI) / 3 + t * (i % 2 === 0 ? 0.42 : 0.34);
          const x = c0 + rx * Math.cos(a);
          const zz = z0 + rz * Math.sin(a);
          p.position.set(x, this.height(x, zz) + 0.06, zz);
          p.rotation.set(0, Math.atan2(-rx * Math.sin(a), rz * Math.cos(a)), 0.1 * Math.sin(3 * a), 'YXZ');
          p.scale.setScalar(1.2);
        },
        () => {
          if (isElkin) this.buildFriendlyElkinParts(true);
          else this.buildVillagerParts(coat, hat, false, false);
        },
      );
      this.skaters.push(skater);
    }
  }

  // ---------------------------------------------------------------------------
  // Zone: Christmas Market Stalls, Ferris Wheel & Carousel (z = 950..1165m)
  // ---------------------------------------------------------------------------

  private buildChristmasMarketAndFairground() {
    // Festive wooden Christmas market stalls along both sides of the curve
    for (let z = 958; z <= 1152; z += 18) {
      const w = this.halfWidth(z);
      const yaw = this.streetYaw(z);
      for (const side of [-1, 1]) {
        if ((side < 0 && z > 1005 && z < 1070) || (side > 0 && z > 1095 && z < 1155)) continue;
        const p = this.streetPos(z, side * (w + 5.8), 0);
        this.withFrame(p, yaw, () => {
          this.box(TIMBER, 0, 1.3, 0, 4.6, 2.6, 8.8);
          this.box(SNOW, 0, 2.7, 0, 5.0, 0.26, 9.2);
          for (const dz of [-4.0, 4.0]) {
            this.box(TIMBER, -side * 2.1, 3.6, dz, 0.26, 2.4, 0.26);
            this.box(TIMBER, side * 2.1, 4.0, dz, 0.26, 3.2, 0.26);
          }
          // Striped festive market awning
          for (let j = -3; j <= 3; j++) {
            this.box(
              j % 2 === 0 ? RED : SNOW,
              0,
              5.1,
              j * 1.35,
              6.2,
              0.38,
              1.32,
              false,
              side * 0.16,
            );
            this.ball(GOLD, -side * 2.9, 4.25, j * 1.35, 0.16);
          }
          // Glowing gifts & treats on the counter
          for (let g = -2; g <= 2; g++) {
            this.box(
              g % 2 === 0 ? GOLD : PINE,
              -side * 1.4,
              3.1,
              g * 1.45,
              0.85,
              0.75,
              0.95,
              g === 0,
            );
          }
        });
      }
    }

    // Glowing Ferris Wheel rising above the left terrace (z = 1038m)
    const fwBase = this.streetPos(1038, -(this.halfWidth(1038) + 22), 22);
    const radius = 16.5;
    for (const s of [-1, 1]) {
      this.beam(SLATE, pt(fwBase.x, fwBase.y, fwBase.z), pt(fwBase.x + s * 11, fwBase.y - 25, fwBase.z), 1.6);
    }
    this.actor(
      fwBase.x,
      fwBase.y,
      fwBase.z,
      (p, t) => {
        p.rotation.z = t * 0.18;
      },
      () => {
        const rim = (i: number, r: number) => pt(r * Math.cos((i * TAU) / 48), r * Math.sin((i * TAU) / 48), 0);
        for (let i = 0; i < 48; i++) {
          this.beam(GOLD, rim(i, radius), rim(i + 1, radius), 0.3, true);
          this.beam(ROSE, rim(i, radius - 1.3), rim(i + 1, radius - 1.3), 0.24, true);
          if (i % 4 === 0) {
            this.beam(MINT, pt(0, 0, 0), rim(i, radius), 0.2, true);
          }
        }
        this.star(0, 0, -0.7, 3.8);
      },
    );
    for (let i = 0; i < 10; i++) {
      this.actor(
        fwBase.x,
        fwBase.y,
        fwBase.z,
        (p, t) => {
          const a = (i * TAU) / 10 + t * 0.18;
          p.position.set(fwBase.x + radius * Math.cos(a), fwBase.y + radius * Math.sin(a), fwBase.z - 1.3);
        },
        () => {
          this.box(i % 2 === 0 ? RED : SLATE, 0, -1.4, 0, 3.1, 1.2, 2.4);
          this.box(GOLD, 0, -0.25, 0, 2.8, 1.15, 2.1, true);
          this.box(SNOW, 0, 0.45, 0, 3.2, 0.3, 2.6);
        },
      );
    }

    // Spinning Holiday Carousel on the right terrace (z = 1125m)
    const cp = this.streetPos(1125, this.halfWidth(1125) + 17, 0);
    this.box(0xaa4b5c, cp.x, cp.y - 1, cp.z, 18, 5, 18);
    this.box(GOLD, cp.x, cp.y + 1.6, cp.z, 18.4, 0.28, 18.4, true);
    this.actor(
      cp.x,
      cp.y + 1.7,
      cp.z,
      (p, t) => {
        p.rotation.y = t * 0.42;
      },
      () => {
        this.cone(RED, 0, 8.8, 0, 11.2, 5.8);
        this.box(GOLD, 0, 5.5, 0, 1.0, 11, 1.0, true);
        this.star(0, 12.2, 0, 1.6);
        for (let i = 0; i < 12; i++) {
          const a = (TAU * i) / 12;
          const dx = Math.cos(a);
          const dz = Math.sin(a);
          this.beam(i % 2 ? GOLD : IVORY, pt(0, 11.7, 0), pt(dx * 11.2, 5.9, dz * 11.2), 0.32, true);
          this.ball(i % 2 ? GOLD : ROSE, dx * 11.1, 5.8, dz * 11.1, 0.45);
          if (i % 2 === 0) {
            const mx = dx * 7.6;
            const mz = dz * 7.6;
            this.box(GOLD, mx, 3.0, mz, 0.16, 6.0, 0.16, true);
            this.ball(SNOW, mx, 2.1, mz, 1.1, false, 0.7, 1.0);
            this.box(RED, mx, 2.6, mz, 1.15, 0.26, 1.15);
          }
        }
      },
    );
  }

  // ---------------------------------------------------------------------------
  // Storybook Clockwork Arch aligned to the zigzag curve (z = 1255m)
  // ---------------------------------------------------------------------------

  private buildClockArch() {
    for (const { z, halfWidth: w } of this.track.clockTowers ?? []) {
      const origin = this.streetPos(z, 0, 0);
      const yaw = this.streetYaw(z);
      const q = new THREE.Quaternion().setFromAxisAngle(pt(0, 1, 0), yaw);

      this.withFrame(origin, yaw, () => {
        // Twin flanking spire towers
        this.gothicTower(-(w + 3.2), -2, 0, 3.0, 18, 12);
        this.gothicTower(w + 3.2, -2, 0, 3.0, 18, 12);
        // Upper clockhouse spanning over the street
        this.box(0xc8786e, 0, 19.5, 0, w * 2 + 2, 11.5, 6.8);
        this.box(SNOW, 0, 25.6, 0, w * 2 + 3.2, 0.9, 7.6);
        this.cone(SLATE, 0, 31.5, 0, 11.0, 11.5);
        this.star(0, 37.8, 0, 2.2);
        // Illuminated clock dial
        this.ball(TIMBER, 0, 19.5, -3.6, 5.4, false, 5.4, 0.42);
        this.ball(IVORY, 0, 19.5, -3.95, 4.9, true, 4.9, 0.3);
        for (let i = 0; i < 12; i++) {
          const a = (i * TAU) / 12;
          this.box(TIMBER, 4.1 * Math.sin(a), 19.5 + 4.1 * Math.cos(a), -4.25, 0.28, 0.85, 0.18, false, -a);
        }
        this.ball(RED, 0, 19.5, -4.55, 0.48);
      });

      // Rotating clock hands in world space
      const facePos = pt(0, 19.5, -4.4).applyQuaternion(q).add(origin);
      for (const length of [2.6, 3.9]) {
        this.actor(
          facePos.x,
          facePos.y,
          facePos.z,
          (p, t) => {
            p.rotation.set(0, yaw, length > 3 ? t * 0.45 : t * 0.04 - 1.1, 'YXZ');
          },
          () => this.box(TIMBER, 0, length * 0.5, 0, 0.36, length, 0.2),
        );
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Live City Actors: Strolling Villagers, Cheering Spectators & Gliding Sleighs
  // ---------------------------------------------------------------------------

  private buildStreetLife() {
    // 36 animated townsfolk strolling & waving along sidewalks down the entire city!
    for (let i = 0; i < 36; i++) {
      const z = 75 + i * 40;
      if (z >= this.iceZoneStart - 12 && z <= this.iceZoneEnd + 12) continue;
      const side = i % 2 === 0 ? -1 : 1;
      const w = this.halfWidth(z);
      const yaw = this.streetYaw(z);
      const base = this.streetPos(z, side * (w + 2.4), 0);
      const coat = COAT_PALETTE[i % COAT_PALETTE.length]!;
      const hat = HAT_PALETTE[(i * 2 + 1) % HAT_PALETTE.length]!;
      const walker = i % 3 !== 0;
      const holdingGift = i % 4 === 1;

      this.actor(
        base.x,
        base.y,
        base.z,
        (p, t) => {
          if (walker) {
            const dz = Math.sin(t * 0.65 + i * 1.7) * 5.2;
            const zz = z + dz;
            const wp = this.streetPos(zz, side * (this.halfWidth(zz) + 2.5), 0);
            const stepBob = Math.abs(Math.sin(t * 5.2 + i)) * 0.14;
            const dir = Math.cos(t * 0.65 + i * 1.7) >= 0 ? 0 : Math.PI;
            p.position.set(wp.x, wp.y + stepBob, wp.z);
            p.rotation.set(0, this.streetYaw(zz) + dir, Math.sin(t * 5.2 + i) * 0.06, 'YXZ');
          } else {
            // Cheering spectator waving at Rudolf
            const hop = Math.abs(Math.sin(t * 4.4 + i * 2.1)) * 0.28;
            p.position.set(base.x, base.y + hop, base.z);
            p.rotation.set(0, yaw - side * Math.PI * 0.5, Math.sin(t * 6.0 + i) * 0.12, 'YXZ');
          }
        },
        () => this.buildVillagerParts(coat, hat, !walker, holdingGift),
      );
    }

    // 4 glowing holiday sleighs cruising smoothly on the snow along upper side lanes
    for (let s = 0; s < 4; s++) {
      const z0 = 240 + s * 320;
      const side = s % 2 === 0 ? 1 : -1;
      const p0 = this.streetPos(z0, side * (this.halfWidth(z0) + 12), 0.06);
      this.actor(
        p0.x,
        p0.y,
        p0.z,
        (p, t) => {
          const zz = z0 + Math.sin(t * 0.35 + s * 1.9) * 24;
          const sp = this.streetPos(zz, side * (this.halfWidth(zz) + 12), 0.06);
          const dir = Math.cos(t * 0.35 + s * 1.9) >= 0 ? 0 : Math.PI;
          p.position.copy(sp);
          p.rotation.set(0, this.streetYaw(zz) + dir, 0);
        },
        () => {
          this.box(RED, 0, 0.9, 0, 1.9, 1.0, 3.6);
          this.box(GOLD, 0, 1.45, 0, 2.0, 0.2, 3.7, true);
          for (const rx of [-0.85, 0.85]) this.box(GOLD, rx, 0.2, 0, 0.16, 0.25, 4.2, true);
          this.ball(IVORY, 0, 1.35, 1.9, 0.34);
          this.box(PINE, 0, 1.5, -0.7, 1.2, 1.0, 1.1);
        },
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Zone 5: GRAND CHRISTMAS CELEBRATION SQUARE (z = 1560..1875m) — Reference 3!
  // ---------------------------------------------------------------------------

  private buildChristmasSquare() {
    const sqZ = this.track.length + 38; // 1838m — giant tree directly ahead beyond the finish ribbon!
    const sqX = this.centerX(sqZ);
    const sqY = this.height(sqX, sqZ);

    // 1. COLOSSAL 28-meter Centerpiece Christmas Tree (Reference 3!)
    this.box(TIMBER, sqX, sqY + 2.2, sqZ, 3.2, 6.5, 3.2);
    for (let tier = 0; tier < 8; tier++) {
      const r = 9.2 - tier * 1.02;
      const h = 7.4 - tier * 0.32;
      const ty = sqY + 6.4 + tier * 2.85;
      this.cone(PINE, sqX, ty, sqZ, r, h);
      this.cone(SNOW, sqX, ty + 0.6, sqZ, r * 0.9, h * 0.88);
      // Dense shimmering multi-color ornaments & spiraling golden garlands
      const bulbs = Math.max(10, 30 - tier * 2);
      for (let b = 0; b < bulbs; b++) {
        const a = (b * TAU) / bulbs + tier * 0.35;
        const ringY = ty - h * 0.34 + Math.sin(a * 4) * 0.24;
        this.ball(
          LIGHTS[(b + tier) % 4],
          sqX + Math.cos(a) * r * 0.86,
          ringY,
          sqZ + Math.sin(a) * r * 0.86,
          0.32,
        );
      }
    }
    this.star(sqX, sqY + 30.8, sqZ, 3.4);

    // Giant festive wrapped gift pyramids piled around the Christmas Tree base
    for (let g = 0; g < 16; g++) {
      const a = (g * TAU) / 16;
      const dist = 5.4 + (g % 2) * 2.4;
      const gx = sqX + Math.cos(a) * dist;
      const gz = sqZ + Math.sin(a) * dist;
      const gy = this.height(gx, gz);
      const sz = 1.6 + (g % 3) * 0.7;
      const boxCol = [RED, 0x248268, 0x3569b8, 0xd88c28, 0xc94278][g % 5]!;
      this.box(boxCol, gx, gy + sz * 0.5, gz, sz, sz, sz);
      this.box(GOLD, gx, gy + sz * 0.5, gz, sz + 0.08, 0.24, sz + 0.08, true);
      this.box(GOLD, gx, gy + sz * 0.5, gz, 0.24, sz + 0.08, sz + 0.08, true);
    }

    // 2. Radiant Overhead Starlight Canopy radiating from the giant tree across the Square!
    const canopyPoles = 12;
    const canopyR = 39;
    const treeTop = pt(sqX, sqY + 26.5, sqZ);
    for (let i = 0; i < canopyPoles; i++) {
      const a = (i * TAU) / canopyPoles;
      const px = sqX + Math.cos(a) * canopyR;
      const pz = sqZ + Math.sin(a) * canopyR;
      const py = this.height(px, pz);
      const poleTop = pt(px, py + 12.5, pz);
      this.box(SLATE, px, py + 6, pz, 0.48, 13, 0.48);
      this.ball(GOLD, px, py + 13.0, pz, 0.55);
      let prev = treeTop.clone();
      for (let s = 1; s <= 12; s++) {
        const t = s / 12;
        const cur = treeTop.clone().lerp(poleTop, t);
        cur.y -= Math.sin(t * Math.PI) * 3.8;
        this.beam(TIMBER, prev, cur, 0.09);
        this.ball(LIGHTS[(s + i) % 4], cur.x, cur.y - 0.22, cur.z, 0.26);
        prev = cur;
      }
    }

    // 3. Semicircular Amphitheater of Whimsical Festive Palaces & Curved Snowy Bridges (Reference 3!)
    for (let i = 0; i < 14; i++) {
      // Arrange in a sweeping horseshoe behind and flanking the Square (from -125 deg to +125 deg around +Z)
      const a = -Math.PI * 0.68 + (i / 13) * Math.PI * 1.36;
      const dist = 48 + (i % 2) * 6;
      const hx = sqX + Math.sin(a) * dist;
      const hz = sqZ + Math.cos(a) * dist;
      const hy = this.height(hx, hz);
      const faceCenterYaw = Math.atan2(sqX - hx, sqZ - hz);
      const facade = FACADE_PALETTE[(i * 2 + 1) % FACADE_PALETTE.length]!;
      const domeCol = [0xd44b6a, 0x3b7ca5, 0x8d4c8c, 0xc76b48, 0x2c826e][i % 5]!;
      const h = 11 + (i % 3) * 3.5;

      this.withFrame(pt(hx, hy, hz), faceCenterYaw, () => {
        this.box(DARK_STONE, 0, -5, 0, 14, 12, 12);
        this.box(facade, 0, h * 0.5, 0, 12.5, h, 10.5);
        // Whimsical frosted storybook dome / curved fairy roof
        this.ball(domeCol, 0, h + 1.5, 0, 6.2, false, 4.2, 5.6);
        this.cone(domeCol, 0, h + 6.4, 0, 4.6, 6.8);
        this.cone(SNOW, 0, h + 6.9, 0, 4.1, 6.0);
        this.ball(GOLD, 0, h + 10.2, 0, 0.52);
        // Glowing arched festive windows on front & both side walls + garland trim
        for (const wx of [-3.4, 0, 3.4]) {
          this.box(GOLD, wx, h * 0.68, 5.35, 2.1, 3.2, 0.2, true);
          this.box(IVORY, wx, 3.2, 5.35, 2.3, 3.6, 0.2, true);
        }
        for (const sx of [-6.35, 6.35]) {
          for (const wz of [-2.4, 2.4]) {
            this.box(GOLD, sx, h * 0.66, wz, 0.2, 2.8, 1.9, true);
            this.box(IVORY, sx, 3.2, wz, 0.2, 3.0, 2.0, true);
          }
        }
        this.box(PINE, 0, h - 0.3, 5.45, 12.6, 0.5, 0.45);
        for (let b = -4; b <= 4; b++) {
          this.ball(LIGHTS[Math.abs(b + i) % 4], b * 1.4, h - 0.55, 5.65, 0.2);
        }
      });
    }

    // Lush winter alpine pine forest & upper hillside houses framing the outer Square horizon
    for (let i = 0; i < 18; i++) {
      const a = -Math.PI * 0.85 + (i / 17) * Math.PI * 1.7;
      const dist = 66 + (i % 3) * 7;
      const px = sqX + Math.sin(a) * dist;
      const pz = sqZ + Math.cos(a) * dist;
      this.snowPine(px, pz, 1.85 + (i % 3) * 0.35, i % 2 === 0);
    }

    // Festive market stalls flanking the grand approach into the Christmas Square
    for (const side of [-1, 1]) {
      for (const mz of [1695, 1735, 1775]) {
        const w = this.halfWidth(mz);
        const mp = this.streetPos(mz, side * (w + 6.5), 0);
        this.withFrame(mp, this.streetYaw(mz), () => {
          this.box(TIMBER, 0, 1.3, 0, 4.6, 2.6, 8.2);
          this.box(SNOW, 0, 2.7, 0, 5.0, 0.26, 8.6);
          for (let j = -3; j <= 3; j++) {
            this.box(j % 2 === 0 ? RED : SNOW, 0, 4.9, j * 1.25, 6.0, 0.36, 1.22, false, side * 0.16);
            this.ball(GOLD, -side * 2.8, 4.1, j * 1.25, 0.16);
          }
        });
      }
    }

    // Flanking Curved Snowy Festive Staircases & Arched Walkways along the square entry (z = 1660..1780m)
    for (const side of [-1, 1]) {
      const archPos = this.streetPos(1745, side * 30, 0);
      this.withFrame(archPos, -side * 0.35, () => {
        // Stepped snowy holiday bridge with glowing balusters (echoes Reference 3 foreground!)
        for (let step = 0; step < 10; step++) {
          const sy = step * 0.52;
          const sz = (step - 5) * 1.5;
          this.box(SNOW, 0, sy + 0.3, sz, 4.8, 0.6, 1.55);
          this.box(0xd99ca6, 0, sy - 1.5, sz, 4.6, 3.2, 1.5);
          this.box(PINE, -side * 2.25, sy + 1.35, sz, 0.35, 0.35, 1.55);
          this.ball(LIGHTS[step % 4], -side * 2.25, sy + 1.6, sz, 0.18);
        }
      });
    }

    // Glowing boulevard approach lanterns & festive arches leading into the Square (z = 1580..1770m)
    for (let z = 1585; z <= 1775; z += 32) {
      const w = this.halfWidth(z);
      for (const side of [-1, 1]) {
        this.lampAt(this.streetPos(z, side * (w + 1.5), 0), true);
      }
      if (z === 1617 || z === 1713) this.streetFestoon(z, 10.5);
    }

    // 4. 48 ANIMATED CELEBRATING TOWNSFOLK, FRIENDLY ЁЛКИНЫ & SNOWMEN ON THE CHRISTMAS SQUARE!
    // Inner joyful dancing ring around the giant Christmas Tree (16 dancers)
    for (let i = 0; i < 16; i++) {
      const ringR = 13.5;
      const isElkin = i % 4 === 0;
      const coat = COAT_PALETTE[i % COAT_PALETTE.length]!;
      const hat = HAT_PALETTE[(i * 3) % HAT_PALETTE.length]!;
      this.actor(
        sqX,
        sqY,
        sqZ,
        (p, t) => {
          const a = (i * TAU) / 16 + t * 0.42;
          const x = sqX + Math.cos(a) * ringR;
          const z = sqZ + Math.sin(a) * ringR;
          const hop = Math.abs(Math.sin(t * 4.8 + i * 0.9)) * 0.42;
          p.position.set(x, this.height(x, z) + hop, z);
          p.rotation.set(0, Math.atan2(sqX - x, sqZ - z), Math.sin(t * 4.8 + i) * 0.12, 'YXZ');
          p.scale.setScalar(1.22);
        },
        () => {
          if (isElkin) this.buildFriendlyElkinParts(false);
          else this.buildVillagerParts(coat, hat, true, i % 3 === 0);
        },
      );
    }

    // Outer celebration crowd welcoming Rudolf right across the finish line (32 cheering citizens!)
    for (let i = 0; i < 32; i++) {
      const a = (i * TAU) / 32;
      const ringR = 23 + (i % 3) * 5.2;
      const cx = sqX + Math.cos(a) * ringR;
      const cz = sqZ + Math.sin(a) * ringR;
      // Keep the direct finish-line approach corridor (z < 1814, |x| < 14) open for Rudolf's arrival!
      if (cz < this.track.length + 14 && Math.abs(cx - this.centerX(cz)) < 14) continue;
      const cy = this.height(cx, cz);
      const coat = COAT_PALETTE[(i + 2) % COAT_PALETTE.length]!;
      const hat = HAT_PALETTE[(i + 1) % HAT_PALETTE.length]!;
      const faceFinish = Math.atan2(this.centerX(this.track.length) - cx, this.track.length - cz);
      this.actor(
        cx,
        cy,
        cz,
        (p, t) => {
          const hop = Math.abs(Math.sin(t * (3.8 + (i % 3) * 0.6) + i * 1.4)) * 0.36;
          p.position.set(cx, cy + hop, cz);
          p.rotation.set(0, faceFinish, Math.sin(t * 5.0 + i) * 0.13, 'YXZ');
          p.scale.setScalar(1.18);
        },
        () => this.buildVillagerParts(coat, hat, i % 2 === 0, i % 5 === 0),
      );
    }
  }
}
