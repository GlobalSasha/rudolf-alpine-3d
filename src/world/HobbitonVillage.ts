import * as THREE from 'three';
import type { Vec3 } from '../core/Contracts';
import type { ChaletBounds } from '../player/CameraController';
import { ChimneySmoke, LightPools, radialTexture, type LightPool } from '../render/LightPools';
import { containsXZ, villageFloor, VILLAGE_ROOMS } from './VillageLayout';
import { VillageModel, group, TAU, wood, oak, dark, iron, gold, red, pine, cream, snow, amber, stone, type XYZ } from './VillageModel';
import { VillageGuest, mug } from './VillageGuests';

export { VILLAGE_SNOW_EXCLUSIONS } from './VillageLayout';
export interface VillageBoxCollider { minX: number; maxX: number; minZ: number; maxZ: number }
export interface VillageCircleCollider { x: number; z: number; radius: number }
export interface VillageZoneInfo {
  label: string;
  indoorBounds: ChaletBounds | null;
  insideBuilding: 'pub' | 'grumm' | null;
}

const halfPi = Math.PI / 2;
const palette = [red, gold, 0x139564, 0x2989cf, 0xe34954];
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const horizontal: XYZ = [halfPi, 0, 0];

function cameraRoom(bounds: ChaletBounds): ChaletBounds {
  return { minX: bounds.minX + 0.32, maxX: bounds.maxX - 0.32, minZ: bounds.minZ + 0.37,
    maxZ: bounds.maxZ - 0.37, minY: bounds.minY, maxY: (bounds.maxY ?? 4) - 0.38 };
}
const zones: Record<string, VillageZoneInfo> = {
  pub: { label: 'Паб «Зелёный олень»', indoorBounds: cameraRoom(VILLAGE_ROOMS.pub), insideBuilding: 'pub' },
  grumm: { label: 'Дом Грумма', indoorBounds: cameraRoom(VILLAGE_ROOMS.grumm), insideBuilding: 'grumm' },
  square: { label: 'Рождественская площадь', indoorBounds: null, insideBuilding: null },
  street: { label: 'Сказочная деревня', indoorBounds: null, insideBuilding: null },
  yard: { label: 'Заснеженный двор', indoorBounds: null, insideBuilding: null },
};

export class HobbitonVillage {
  public readonly group = new THREE.Group();
  public readonly boxColliders: VillageBoxCollider[] = [];
  public readonly circleColliders: VillageCircleCollider[] = [];
  public readonly interactables: Array<{
    id: 'pub_ale' | 'grumm_workbench' | 'carousel'; label: string; keyHint: string;
    position: THREE.Vector3; radius: number; zone: 'yard';
  }> = [
    { id: 'pub_ale', label: 'Поднять кружку праздничного эля', keyHint: 'E', position: v(-13.8, 0, -31.8), radius: 2.6, zone: 'yard' },
    { id: 'grumm_workbench', label: 'Осмотреть мастерскую Грумма', keyHint: 'E', position: v(15.2, 0, -29.8), radius: 2.5, zone: 'yard' },
    { id: 'carousel', label: 'Ускорить карусель', keyHint: 'E', position: v(-7.4, 0, -43.9), radius: 3.1, zone: 'yard' },
  ];

  private m = new VillageModel();
  private pools: LightPool[] = [];
  private stacks: THREE.Vector3[] = [];
  private smoke: ChimneySmoke;
  private guests: VillageGuest[] = [];
  private lights: THREE.PointLight[] = [];
  private fireTime = { value: 0 };
  private sign!: THREE.Group;
  private carousel!: THREE.Group;
  private mounts: THREE.Group[] = [];
  private halo!: THREE.Sprite;
  private sparks: THREE.InstancedMesh[] = [];
  private cheer = 0;
  private workshop = 0;
  private boost = 0;
  private spin = 0.29;
  private interiors: THREE.Group[] = [];

  constructor() {
    this.group.name = 'HobbitonVillage';
    this.street();
    this.pub(this.house('pub'));
    this.workshopRoom(this.house('grumm'));
    this.tree(this.group, 0, -42, 1);
    this.roundabout();
    this.market(true);
    this.market(false);
    this.cottage(-26, -42, red);
    this.cottage(16, -49, 0x2457a2);
    this.cottage(25, -39, 0xd28922);
    this.cottage(-23, -18, 0x137c7b);
    this.m.finish();
    this.smoke = new ChimneySmoke(this.stacks);
    this.group.add(this.smoke, new LightPools(this.pools));
  }

  public isInsideBuildingFloor(x: number, z: number): boolean { return villageFloor(x, z); }

  public getZoneInfo({ x, z }: Vec3): VillageZoneInfo {
    if (containsXZ(VILLAGE_ROOMS.pub, x, z)) return zones.pub;
    if (containsXZ(VILLAGE_ROOMS.grumm, x, z)) return zones.grumm;
    if (Math.hypot(x, z + 42) <= 12.5 || (z <= -36 && Math.abs(x) < 14)) return zones.square;
    return z < -19 ? zones.street : zones.yard;
  }

  private box(x: number, z: number, width: number, depth: number): void {
    this.boxColliders.push({ minX: x - width / 2, maxX: x + width / 2, minZ: z - depth / 2, maxZ: z + depth / 2 });
  }

  private lantern(g: THREE.Group, x: number, y: number, z: number, size = 1): void {
    const m = this.m;
    m.post(g, iron, [x, y + 0.27 * size, z], 0.275 * size, 0.2 * size, 0.27);
    m.post(g, gold, [x, y - 0.23 * size, z], 0.212 * size, 0.09 * size, 1.14);
    m.post(g, 0xffdb87, [x, y, z], 0.16 * size, 0.39 * size, 1.25, undefined, 'lit');
    for (const i of [-1, 1]) for (const j of [-1, 1]) {
      m.post(g, iron, [x + i * 0.135 * size, y, z + j * 0.135 * size], 0.019 * size, 0.45 * size);
    }
    m.ring(g, gold, [x, y + 0.41 * size, z], 0.067 * size, 0.016 * size);
  }

  private festoon(g: THREE.Group, a: XYZ, b: XYZ, dip: number, spacing = 0.44, greenery = false): void {
    const m = this.m, start = v(...a), end = v(...b);
    const count = Math.ceil(start.distanceTo(end) / spacing);
    const point = (t: number): XYZ => {
      const p = start.clone().lerp(end, t);
      p.y -= 4 * dip * t * (1 - t);
      return p.toArray();
    };
    m.curve(g, greenery ? pine : iron, [0, 0.25, 0.5, 0.75, 1].map(point), greenery ? 0.081 : 0.016);
    for (let i = 1; i < count; i++) {
      const p = point(i / count);
      p[1] -= greenery ? 0.08 : 0.055;
      m.bulb(g, p, greenery ? 0.052 : 0.068, i % 3 ? 0xffd47b : 0xfff2bf);
    }
  }

  private chimney(g: THREE.Group, x: number, y: number, z: number, size: number): void {
    const m = this.m;
    for (let i = 0; i < 10; i++) {
      const dx = x + size * (0.18 * Math.sin(i * 0.52) - i * 0.033);
      const h = y + i * 0.27 * size;
      m.post(g, dark, [dx, h, z], 0.475 * size, 0.29 * size);
      for (let j = 0; j < 8; j++) {
        const a = (j + i % 2 * 0.5) * TAU / 8;
        m.block(g, stone[(j * 3 + i) % 5], [dx + 0.44 * size * Math.sin(a), h, z + 0.44 * size * Math.cos(a)],
          [0.374 * size, 0.264 * size, 0.232 * size], [0, a, 0], true);
      }
      if (i === 9) {
        m.ring(g, snow, [dx, h + 0.15 * size, z], size * 0.48, size * 0.137, horizontal);
        this.stacks.push(g.localToWorld(v(dx, h + 0.15, z)));
      }
    }
  }

  private window(g: THREE.Group, x: number, y: number, z: number, r: number, tint: number, glass = true): void {
    const m = this.m;
    m.post(g, tint, [x, y, z], r, 0.04, 1, horizontal, glass ? 'glass' : 'lit');
    m.ring(g, dark, [x, y, z], r, 0.117);
    m.ring(g, gold, [x, y, z + 0.101], r * 0.94, 0.028);
    for (let i = -1; i <= 1; i++) {
      const length = i ? r * 1.66 : r * 2;
      for (const side of [-1, 1]) {
        m.block(g, iron, [x + i * r * 0.5, y, z + side * 0.034], [0.038, length, 0.042]);
        m.block(g, iron, [x, y + i * r * 0.5, z + side * 0.034], [length, 0.038, 0.042]);
      }
    }
    m.ball(g, snow, [x, y - r - 0.04, z + 0.156], [r * 0.92, 0.091, 0.155]);
  }

  private wreath(g: THREE.Group, x: number, y: number, z: number): void {
    const m = this.m;
    m.ring(g, pine, [x, y, z], 0.35, 0.107);
    for (let i = 0; i < 16; i++) {
      const a = i * TAU / 16;
      m.ball(g, i % 2 ? red : gold, [x + 0.35 * Math.cos(a), y + 0.35 * Math.sin(a), z + 0.092], [0.054, 0.054, 0.054]);
    }
    for (const s of [-1, 1]) m.ball(g, red, [x + s * 0.124, y + 0.35, z + 0.12], [0.171, 0.085, 0.062], [0, 0, s * 0.42]);
  }

  private door(g: THREE.Group, c: number, r: number): void {
    const m = this.m;
    m.post(g, c, [0, 0, 0], r, 0.15, 1, horizontal);
    m.ring(g, dark, [0, 0, 0], r, 0.072);
    for (let i = -4; i <= 4; i++) {
      const x = i * r / 5;
      m.block(g, dark, [x, 0, 0.079], [0.013, 2 * Math.sqrt(r * r - x * x), 0.008]);
    }
    for (const s of [-1, 1]) {
      m.curve(g, iron, [[-r * 0.86, s * 0.4, 0.1], [-0.55, s * 0.43, 0.1], [-0.29, s * 0.33, 0.1], [-0.35, s * 0.24, 0.1]], 0.043);
      m.ball(g, gold, [-0.59, s * 0.41, 0.14], [0.04, 0.04, 0.04]);
    }
    m.ball(g, gold, [0.41, -0.07, 0.113], [0.08, 0.08, 0.065]);
    m.ring(g, gold, [0.41, -0.18, 0.175], 0.114, 0.03);
  }

  // Facades face local +Z, so the two street entrances use the same arch and roof profile.
  private house(id: 'pub' | 'grumm'): THREE.Group {
    const m = this.m, pub = id === 'pub', b = VILLAGE_ROOMS[id];
    const x = (b.minX + b.maxX) / 2, z = (b.minZ + b.maxZ) / 2;
    const w = (b.maxZ - b.minZ) / 2, d = (b.maxX - b.minX) / 2;
    const front = pub ? b.maxX : b.minX, back = pub ? b.minX : b.maxX;
    const radius = pub ? 1.3 : 1.25, height = pub ? 2.8 : 2.65;
    const peak = b.maxY + 0.24, eave = peak - 1.15;
    const g = group(this.group, pub ? 'GreenStagPub' : 'GrummHouse', x, 0, z, pub ? halfPi : -halfPi);
    const inside = group(this.group, pub ? 'PubInterior' : 'WorkshopInterior');
    this.interiors.push(inside);
    this.box(back, z, 0.24, w * 2);
    for (const s of [-1, 1]) {
      this.box(x, z + s * w, d * 2, 0.24);
      this.box(front, z + s * (w + radius) / 2, 0.24, w - radius);
    }
    const rise = (u: number) => peak - 1.15 * (u / w) ** 2;
    const arch = (u: number) => height + 0.68 * Math.sqrt(Math.max(0, 1 - (u / radius) ** 2));
    // Three r175 triangulates the end caps from the first bevel layer. Keep one tiny bevel.
    const extrude = (shape: THREE.Shape, depth: number) =>
      new THREE.ExtrudeGeometry(shape, { depth, bevelSegments: 1, bevelSize: 0.006, bevelThickness: 0.006, curveSegments: 16 });
    const pane = (wall: THREE.Shape, u: number, r: number) => {
      const hole = new THREE.Path();
      hole.absarc(u, 1.69, r, 0, TAU, true);
      wall.holes.push(hole);
    };
    for (const s of [-1, 1]) {
      const wall = new THREE.Shape();
      wall.moveTo(-w, -0.15);
      if (s > 0) {
        wall.lineTo(-radius, -0.15);
        for (let i = 0; i <= 32; i++) {
          const u = radius * (i / 16 - 1);
          wall.lineTo(u, arch(u));
        }
        wall.lineTo(radius, -0.15);
        for (const side of [-1, 1]) pane(wall, side * w * 0.65, 0.745);
      }
      wall.lineTo(w, -0.15);
      for (let i = 16; i >= 0; i--) {
        const u = w * (i / 8 - 1);
        wall.lineTo(u, rise(u));
      }
      wall.closePath();
      m.custom(g, extrude(wall, 0.22), pub ? 0xb87647 : 0xba8856, [0, 0, s * d - 0.11]);
      const side = group(g, 'TimberGable', s * w, 0, 0, s * halfPi);
      const sideWall = new THREE.Shape();
      sideWall.moveTo(-d, -0.15); sideWall.lineTo(d, -0.15);
      sideWall.lineTo(d, eave + 0.08); sideWall.lineTo(-d, eave + 0.08); sideWall.closePath();
      if (s === (pub ? -1 : 1)) {
        for (const sign of [-1, 1]) {
          pane(sideWall, sign * d * 0.43, 0.66);
          this.window(side, sign * d * 0.43, 1.69, 0, 0.66, amber);
        }
      }
      m.custom(side, extrude(sideWall, 0.22), 0x9b5938, [0, 0, -0.11]);
      for (let j = 0; j < 4; j++) {
        const u = d * (j / 1.5 - 1);
        m.post(side, dark, [u, eave / 2, 0], 0.17, eave, 0.83);
      }
      for (let j = 0; j < 14; j++) {
        const u = (j - 6.5) * d / 7;
        m.block(side, stone[j % 5], [u, 0.24, 0], [d / 7, 0.55, 0.52], undefined, true);
      }
      this.window(g, s * w * 0.65, 1.69, d, 0.745, pub || s === 1 ? 0xffbb4e : 0x69edb3);
      for (let j = 0; j < 5; j++) {
        const length = (w - radius) / 5;
        m.block(g, stone[j], [s * (radius + length * (j + 0.5)), 0.22, d], [length, 0.54, 0.52], undefined, true);
      }
      for (const u of [radius + 0.19, w - 0.21]) {
        m.post(g, dark, [s * u, rise(u) / 2, d], 0.182, rise(u), 0.86);
      }
      // Moss-covered banks stay outside the walls and below the window sills.
      for (const u of [-0.62, 0, 0.62]) {
        const high = s === (pub ? -1 : 1) ? 0.77 : 2.44;
        m.ball(g, 0x55623c, [s * (w + 0.86), -0.1, d * u], [0.94, high, d * 0.47]);
        m.ball(g, snow, [s * (w + 0.87), 0.12, d * u], [0.91, high, d * 0.46]);
      }
      this.box(x, z + s * (w + 0.9), d * 2, 1.8);
    }

    // A low dado and narrow cap moulding continue around the taproom and workshop.
    for (const s of [-1, 1]) {
      for (let j = 0; j < 19; j++) {
        const u = d * ((j + 0.5) * 2 / 19 - 1);
        m.block(g, j % 3 ? wood : oak, [s * (w - 0.121), 0.354, u], [0.062, 0.708, 2 * d / 19 - 0.014]);
      }
      m.block(g, dark, [s * (w - 0.145), 0.723, 0], [0.11, 0.094, 2 * d]);
      for (let j = 0; j < 6; j++) {
        const u = (j + 0.5) * (w - radius) / 6 + radius;
        const h = Math.abs(u - w * 0.65) < 1.09 ? 0.756 : rise(u) - 0.25;
        m.block(g, j % 2 ? 0xa26542 : 0xb5754a, [u * s, h / 2, d + 0.119], [(w - radius) / 6 - 0.013, h, 0.042]);
      }
    }
    for (let j = 0; j < 11; j++) {
      m.block(g, j % 3 ? wood : 0x915334, [0, 0.147 + j * 0.272, -d + 0.127], [w * 2, 0.259, 0.087]);
    }

    // Barrel vault with a continuous timber soffit and a separate curved mantle of snow.
    for (const layer of [0, 1, 2]) {
      const roof = new THREE.Shape();
      const edge = w + 0.47, bottom = layer === 0 ? 0 : layer === 1 ? 0.16 : 0.31;
      for (let i = 0; i <= 32; i++) {
        const u = edge * (i / 16 - 1);
        const y = rise(u) + bottom;
        if (i === 0) roof.moveTo(u, y); else roof.lineTo(u, y);
      }
      for (let i = 32; i >= 0; i--) {
        const u = edge * (i / 16 - 1);
        roof.lineTo(u, rise(u) + bottom + (layer === 2 ? 0.31 + 0.067 * Math.cos(u * 3) : 0.17));
      }
      roof.closePath();
      m.custom(g, extrude(roof, 2 * d + 1.06), [wood, pub ? 0x627043 : 0x36544c, snow][layer], [0, 0, -d - 0.53]);
    }
    for (let i = 0; i <= 5; i++) {
      const along = i === 5 ? d + 0.5 : -d + (d * 2 / 5) * i + 0.18;
      const pts: XYZ[] = [];
      for (let j = -6; j <= 6; j++) pts.push([w * j / 6, rise(w * j / 6) - 0.057, along]);
      m.curve(g, dark, pts, i === 5 ? 0.184 : 0.124);
      for (const s of [-1, 1]) {
        m.curve(g, wood, [[s * (w - 0.13), 1.94, along], [s * (w - 0.39), eave - 0.1, along],
          [s * (w - 1.43), rise(w - 1.43) - 0.1, along]], 0.107);
      }
    }
    for (let i = -10; i <= 10; i++) {
      const u = i * w / 10;
      m.ball(g, snow, [u, rise(u) + 0.35, d + 0.48], [0.48, 0.2 + 0.09 * Math.cos(i * 5), 0.31]);
      if (!pub) m.block(g, i % 2 ? 0x335649 : 0x476853, [u, rise(u) + 0.14, d + 0.54], [0.44, 0.21, 0.16], [0, 0, -0.12 * u], true);
    }
    m.rod(g, wood, [0, peak + 0.61, -d - 0.65], [0, peak + 0.61, d + 0.76], 0.165);
    m.ball(g, gold, [0, peak + 0.61, d + 0.77], [0.124, 0.124, 0.124]);
    m.ball(g, 0x53643b, [0, -0.3, -d - 1.14], [w * 1.15, peak + 0.52, 1.23]);
    m.ball(g, snow, [0, 0.02, -d - 1.15], [w * 1.14, peak + 0.52, 1.21]);
    this.box(back + (pub ? -1.2 : 1.2), z, 2.4, w * 2.18);
    this.chimney(g, -0.35, peak - 0.16, -d + 0.92, 1);

    // Recessed oak boards, flush at the threshold. Width is measured between the jambs.
    const planks = Math.ceil(2 * w / 0.34);
    for (let i = 0; i < planks; i++) {
      const u = w * ((i + 0.5) * 2 / planks - 1);
      m.block(g, [0x96512f, 0x874329, 0xb46739, 0x995831][i % 4], [u, -0.057, 0], [2 * w / planks - 0.006, 0.114, d * 2]);
    }
    m.block(g, dark, [0, -0.123, 0], [2 * w, 0.06, d * 2]);
    for (let i = 0; i < 3; i++) {
      m.block(g, stone[i + 1], [0, -0.07, d + 0.16 + i * 0.31], [3.26 + 0.21 * i, 0.155, 0.325], undefined, true);
    }
    for (const s of [-1, 1]) {
      m.ball(g, snow, [s * 1.82, 0.035, d + 0.55], [0.39, 0.16, 0.65]);
      for (let i = 0; i < 7; i++) m.block(g, stone[(i + 2) % 5],
        [s * (radius + 0.24), (i + 0.5) * height / 7, d + 0.158], [0.41, height / 7, 0.39], undefined, true);
    }
    const frame: XYZ[] = [[-radius - 0.105, 0, d + 0.375], [-radius - 0.105, height * 0.6, d + 0.375]];
    for (let i = 0; i <= 16; i++) {
      const a = i * Math.PI / 16;
      const u = -(radius + 0.109) * Math.cos(a);
      frame.push([u, height + 0.79 * Math.sin(a), d + 0.375]);
      m.block(g, stone[i % 5], [-(radius + 0.246) * Math.cos(a), height + 0.89 * Math.sin(a), d + 0.15],
        [0.38, 0.315, 0.38], [0, 0, -a], true);
    }
    frame.push([radius + 0.105, height * 0.6, d + 0.375], [radius + 0.105, 0, d + 0.375]);
    m.curve(g, pub ? wood : pine, frame, 0.1);
    this.festoon(g, [-w, eave + 0.17, d + 0.74], [0, peak + 0.05, d + 0.74], 0.41, 0.303, true);
    this.festoon(g, [0, peak + 0.05, d + 0.74], [w, eave + 0.17, d + 0.74], 0.41, 0.303, true);
    this.lantern(g, -1.94, 2.48, d + 0.64);
    m.curve(g, iron, [[-1.94, 2.6, d], [-1.94, 3.06, d + 0.44], [-1.94, 2.94, d + 0.66]], 0.043);
    this.pools.push({ x: front + (pub ? 1 : -1), y: 0.061, z, radius: 2.46 });
    if (pub) {
      m.curve(g, iron, [[0, 3.98, d], [0, 4.49, d + 1.13], [0, 4.3, d + 1.57]], 0.066);
      this.sign = group(g, 'GoldenTankard', 0, 4.34, d + 1.43);
      for (const s of [-1, 1]) m.post(this.sign, iron, [s * 0.39, -0.17, 0], 0.026, 0.33);
      m.ball(this.sign, pine, [0, -0.58, 0], [0.83, 0.46, 0.105]);
      m.block(this.sign, gold, [-0.046, -0.624, 0.116], [0.35, 0.39, 0.069], [0, 0, 0.13], true);
      m.ring(this.sign, gold, [0.15, -0.625, 0.14], 0.116, 0.039);
      m.ball(this.sign, cream, [-0.078, -0.427, 0.154], [0.215, 0.071, 0.05]);
      for (const s of [-1, 1]) m.curve(this.sign, gold, [[s * 0.25, -0.82, 0.1], [s * 0.48, -0.64, 0.1], [s * 0.51, -0.4, 0.1]], 0.034);
    } else {
      const leaf = group(g, 'OpenOakDoor', 1.56, 1.34, d + 1.58, -halfPi);
      this.door(leaf, pine, 1.23);
      this.wreath(leaf, 0, 0.45, 0.14);
      // The back of the open door is the first side visible from the ski rack.
      const reverse = group(leaf, 'CourtyardWreath', 0, 0, 0, Math.PI);
      this.wreath(reverse, 0, 0.45, 0.14);
      m.ring(reverse, gold, [-0.41, -0.18, 0.175], 0.114, 0.03);
      for (const s of [-1, 1]) m.rod(reverse, iron, [1.046, s * 0.51, 0.092], [0.399, s * 0.51, 0.092], 0.034);
      this.box(front - 1.58, z + 1.56, 2.55, 0.25);
      for (const s of [-1, 1]) m.post(g, dark, [-2.96 + s * 0.83, 0.59, d + 0.57], 0.079, 1.19);
      for (let row = 0; row < 3; row++) for (let j = 0; j < 5 - row; j++) {
        const u = -2.96 + (j - 2 + row / 2) * 0.31;
        m.post(g, wood, [u, 0.18 + row * 0.28, d + 0.57], 0.156, 0.94, 1, horizontal);
        m.post(g, 0xde9e5e, [u, 0.18 + row * 0.28, d + 1.05], 0.125, 0.027, 1, horizontal);
      }
      this.box(front - 0.54, z - 2.96, 1.12, 1.87);
    }
    return inside;
  }

  private hearth(g: THREE.Group, x: number, z: number, pub: boolean): void {
    const m = this.m, f = group(g, pub ? 'Hearth' : 'Stove', x, 0, z, pub ? halfPi : -halfPi);
    const c = pub ? stone[1] : iron;
    m.block(f, stone[0], [0, 0.1, 0], [2.43, 0.23, 1.49], undefined, true);
    m.block(f, iron, [0, 0.93, -0.36], [1.89, 1.69, 0.48], undefined, true);
    for (const s of [-1, 1]) for (let i = 0; i < 5; i++) {
      m.block(f, pub ? stone[(i + 1) % 5] : iron, [s * 0.844, 0.35 + i * 0.292, 0], [0.406, 0.29, 1.07], undefined, true);
    }
    m.block(f, c, [0, 1.694, 0], [2.1, 0.29, 1.14], undefined, true);
    m.block(f, pub ? wood : gold, [0, 1.901, 0], [2.31, 0.149, 1.23], undefined, true);
    m.post(f, c, [0, 3.04, -0.23], pub ? 0.88 : 0.252, 2.26, pub ? 0.59 : 0.8);
    for (let i = -3; i <= 3; i++) {
      m.post(f, iron, [i * 0.183, 0.42, 0.55], 0.023, 0.43);
      m.bulb(f, [i * 0.18, 0.316, 0.376], 0.083, i % 2 ? 0xff5221 : 0xff972c);
    }
    for (const s of [-1, 1]) m.rod(f, dark, [-0.62, 0.33, s * 0.166], [0.62, 0.41, -s * 0.166], 0.109);
    const fire = new THREE.Mesh(new THREE.PlaneGeometry(1.37, 1.28), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      uniforms: { t: this.fireTime },
      vertexShader: `varying vec2 p;
        void main(){p=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `uniform float t; varying vec2 p;
        void main(){
          float y=p.y, x=p.x+0.07*y*sin(t*7.+y*8.);
          float f=0.;
          for(int i=0;i<5;i++){
            float a=float(i);
            float h=.57+.19*sin(a*5.+t*4.)+.18*sin(3.14*a/4.);
            float u=(x-.14-.18*a+.036*sin(9.*y+4.*a+t*5.))*(6.+5.*y);
            f=max(f,1.-u*u-y/h);
          }
          gl_FragColor=vec4(mix(vec3(1.,.12,.014),vec3(1.,.93,.36),smoothstep(.1,.77,f)),smoothstep(.0,.21,f));
          #include <colorspace_fragment>
        }`,
    }));
    fire.position.set(0, 0.96, 0.264);
    f.add(fire);
    const light = new THREE.PointLight(0xff933f, 15, 13, 1.65);
    light.castShadow = false;
    light.position.set(0, 1.1, 0.96);
    // Keep the light count stable when distant interior details are culled.
    f.localToWorld(light.position);
    this.group.add(light);
    this.lights.push(light);
    this.pools.push({ x: x + (pub ? 1 : -1), z, y: 0.049, radius: 3.34 });
    this.box(x, z, 1.52, 2.44);
  }

  private rug(g: THREE.Group, x: number, z: number, length: number, width: number, c: number): void {
    const m = this.m;
    m.block(g, c, [x, 0.009, z], [length, 0.016, width]);
    for (const s of [-1, 1]) {
      for (const off of [0.09, 0.16]) {
        m.block(g, gold, [x, 0.019, z + s * (width / 2 - off)], [length - 0.18, 0.004, 0.031]);
        m.block(g, gold, [x + s * (length / 2 - off), 0.019, z], [0.031, 0.004, width - 0.18]);
      }
      for (let i = -6; i <= 6; i++) {
        m.block(g, cream, [x + i * length / 15, 0.021, z + s * (width / 2 - 0.33)], [0.136, 0.005, 0.136], [0, 0.785, 0]);
      }
    }
  }

  private pub(g: THREE.Group): void {
    const m = this.m;
    this.hearth(g, -18.51, -30, true);
    this.rug(g, -13.68, -29.82, 6.8, 3.11, 0x852537);
    this.tree(g, -18.24, -26.28, 0.316);
    this.box(-18.24, -26.28, 1.24, 1.24);
    const bar = group(g, 'Taproom', -13.9, 0, -33.2);
    m.block(bar, dark, [0, 0.5, 0], [5.87, 1, 0.84], undefined, true);
    for (let i = -8; i <= 8; i++) m.block(bar, i % 2 ? wood : oak, [i * 0.337, 0.51, 0.426], [0.31, 0.84, 0.07], undefined, true);
    m.block(bar, oak, [0, 1.06, 0], [6.19, 0.17, 1.05], undefined, true);
    m.rod(bar, gold, [-2.9, 0.23, 0.566], [2.9, 0.23, 0.566], 0.046);
    this.box(-13.9, -33.2, 6.19, 1.05);
    this.box(-11.72, -32.12, 0.57, 0.52);
    m.block(bar, dark, [0, 0.142, -0.876], [4.507, 0.284, 0.843], undefined, true);
    for (const s of [-1, 1]) {
      const u = s * 2.23;
      m.post(bar, oak, [u, 1.564, 0], 0.41, 0.76, 1, horizontal);
      for (const h of [-0.29, 0.29]) m.ring(bar, iron, [u, 1.564, h], 0.414, 0.043);
      m.curve(bar, gold, [[u, 1.51, 0.38], [u, 1.51, 0.54], [u, 1.422, 0.56]], 0.044);
      m.post(bar, gold, [u, 1.588, 0.475], 0.031, 0.17);
      mug(m, bar, s * 0.99, 1.26, 0.21);
    }
    for (const y of [1.59, 2.32]) {
      m.block(bar, dark, [0, y, -1.43], [6.7, 0.121, 0.42], undefined, true);
      for (let i = -8; i <= 8; i++) {
        const c = [pine, 0x963831, 0x2d6872, 0x732f43][Math.abs(i) % 4];
        m.post(bar, c, [i * 0.359, y + 0.217, -1.424], 0.11, 0.313, 0.86);
        m.post(bar, c, [i * 0.359, y + 0.414, -1.424], 0.055, 0.174);
        m.post(bar, cream, [i * 0.359, y + 0.207, -1.424], 0.111, 0.087);
      }
    }
    for (const [x, z] of [[-11.12, -26.89], [-15.08, -27.13], [-16.95, -31.94]]) {
      this.box(x, z, 1.64, 1.57);
      m.post(g, dark, [x, 0.44, z], 0.19, 0.88, 0.73);
      m.post(g, oak, [x, 0.882, z], 0.845, 0.138);
      m.ring(g, gold, [x, 0.856, z], 0.838, 0.024, horizontal);
      for (const s of [-1, 1]) {
        m.post(g, cream, [x + s * 0.49, 0.967, z], 0.186, 0.03);
        m.post(g, wood, [x + s * 1.06, 0.26, z], 0.137, 0.52, 0.77);
        m.post(g, red, [x + s * 1.06, 0.52, z], 0.273, 0.109);
        this.circleColliders.push({ x: x + s * 1.06, z, radius: 0.245 });
      }
      m.post(g, cream, [x, 1.087, z], 0.057, 0.27);
      m.bulb(g, [x, 1.27, z], 0.054);
      this.pools.push({ x, z, y: 0.955, radius: 0.76 });
    }
    m.ring(g, iron, [-13.84, 3.062, -29.72], 1.12, 0.083, horizontal);
    for (let j = 0; j < 10; j++) {
      const x = -13.84 + Math.cos(j * TAU / 10) * 1.12, z = -29.72 + Math.sin(j * TAU / 10) * 1.12;
      if (!(j % 2)) m.rod(g, iron, [x, 3.06, z], [-13.84, 4.36, -29.72], 0.021);
      m.post(g, cream, [x, 3.181, z], 0.056, 0.24);
      m.bulb(g, [x, 3.367, z], 0.073);
    }
    this.pools.push({ x: -13.84, z: -29.72, radius: 2.77, y: 0.036 });
    this.festoon(g, [-18.6, 3.13, -34.42], [-9.1, 3.13, -34.42], 0.4);
    this.guests.push(
      new VillageGuest(m, g, 'Barkeep', [-13.88, 0.289, -34.05], 0, pine, red),
      new VillageGuest(m, g, 'Dwarf', [-12.18, 0.15, -26.89], 1.76, red, 0x364982),
      new VillageGuest(m, g, 'Dwarf', [-14.02, 0.15, -27.13], -1.89, 0x336888, red),
      new VillageGuest(m, g, 'Dwarf', [-15.89, 0.15, -31.94], -1.37, 0x934352, pine),
      new VillageGuest(m, g, 'Elf', [-10.06, 0, -26.89], -1.96, pine, red),
      new VillageGuest(m, g, 'Elf', [-11.72, 0, -32.12], -0.75, red, pine),
      new VillageGuest(m, g, 'Fox', [-16.14, 0.17, -27.13], 1.98, 0x295a72, gold),
      new VillageGuest(m, g, 'Badger', [-17.96, 0.14, -31.94], 1.09, red, pine),
    );
    this.sparkCloud(g, -13.87, 1.24, -32.61);
  }

  private present(g: THREE.Group, x: number, y: number, z: number, size: number, c: number): void {
    const m = this.m;
    m.block(g, c, [x, y + size * 0.432, z], [size, size * 0.864, size], undefined, true);
    m.block(g, gold, [x, y + size * 0.44, z], [size * 1.01, size * 0.89, size * 0.142]);
    m.block(g, gold, [x, y + size * 0.44, z], [size * 0.145, size * 0.91, size * 1.01]);
    for (const s of [-1, 1]) m.ring(g, gold, [x + s * size * 0.113, y + size * 0.98, z], size * 0.12, size * 0.029);
  }

  private workshopRoom(g: THREE.Group): void {
    const m = this.m;
    this.hearth(g, 18.2, -28, false);
    this.rug(g, 14.66, -27.61, 4.46, 3.73, pine);
    const bench = group(g, 'ToyWorkbench', 15.72, 0, -31);
    this.box(15.72, -31, 3.87, 1.38);
    for (const s of [-1, 1]) for (const t of [-1, 1]) {
      const x = s * 1.64, z = t * 0.468;
      m.post(bench, dark, [x, 0.537, z], 0.133, 1.074, 0.73);
      for (const h of [0.15, 0.85]) m.post(bench, oak, [x, h, z], 0.146, 0.086);
    }
    m.block(bench, wood, [0, 0.862, 0], [3.65, 0.31, 1.18], undefined, true);
    m.block(bench, oak, [0, 1.036, 0], [3.87, 0.161, 1.38], undefined, true);
    for (let j = -2; j <= 2; j++) {
      m.block(bench, dark, [j * 0.697, 0.854, 0.594], [0.661, 0.233, 0.054], undefined, true);
      m.ball(bench, gold, [j * 0.697, 0.854, 0.634], [0.054, 0.054, 0.054]);
    }
    m.block(bench, 0x457595, [-0.55, 1.124, 0.23], [1.22, 0.012, 0.71]);
    for (const s of [-1, 1]) {
      m.post(bench, cream, [-0.55 + s * 0.59, 1.172, 0.23], 0.053, 0.75, 1, horizontal);
      m.ring(bench, cream, [-0.55 + s * 0.23, 1.137, 0.23], 0.166, 0.009, horizontal);
    }
    for (let j = 0; j < 3; j++) {
      const x = -1.53 + j * 0.253;
      m.post(bench, palette[j], [x, 1.224, -0.26], 0.107, 0.209);
      m.rod(bench, wood, [x, 1.22, -0.26], [x + 0.11, 1.653, -0.26], 0.016);
      m.ball(bench, palette[j], [x + 0.12, 1.673, -0.26], [0.035, 0.084, 0.035], [0, 0, -0.28]);
    }
    // Miniature locomotive and curved wooden runners.
    m.block(bench, red, [0.544, 1.296, -0.23], [0.654, 0.186, 0.27], undefined, true);
    m.block(bench, pine, [0.762, 1.473, -0.23], [0.243, 0.274, 0.26], undefined, true);
    m.post(bench, iron, [0.335, 1.47, -0.23], 0.051, 0.171, 1.4);
    for (let j = 0; j < 3; j++) m.post(bench, gold, [0.329 + j * 0.209, 1.213, -0.084], 0.092, 0.043, 1, horizontal);
    for (const s of [-1, 1]) {
      const z = 0.35 + s * 0.115;
      m.curve(bench, red, [[0.38, 1.313, z], [0.425, 1.159, z], [0.77, 1.158, z], [0.99, 1.162, z]], 0.025);
      m.block(bench, dark, [0.735, 1.248, z], [0.478, 0.067, 0.103]);
    }
    for (const x of [-1.57, 1.434]) {
      m.ring(bench, gold, [x, 1.151, 0.39], 0.154, 0.034, horizontal);
      for (let k = 0; k < 10; k++) {
        const a = k * TAU / 10;
        m.block(bench, gold, [x + 0.18 * Math.sin(a), 1.153, 0.39 + 0.18 * Math.cos(a)], [0.04, 0.053, 0.062], [0, a, 0]);
      }
    }
    this.lantern(bench, 1.51, 1.387, -0.251, 0.95);
    this.pools.push({ x: 16.91, y: 1.142, z: -31.19, radius: 1.13 });
    this.box(13.26, -31.16, 0.652, 0.652);
    this.present(g, 13.26, 0, -31.16, 0.652, red);
    this.present(g, 13.33, 0.59, -31.09, 0.387, pine);
    for (const y of [1.96, 2.73]) {
      m.block(g, wood, [15.57, y, -31.899], [5.16, 0.123, 0.478], undefined, true);
      for (let j = 0; j < 8; j++) {
        const x = 13.52 + j * 0.59;
        m.ball(g, j % 2 ? 0x9de8d2 : 0x96bad6, [x, y + 0.267, -31.88], [0.181, 0.211, 0.184], undefined, 'glass');
        m.post(g, gold, [x, y + 0.105, -31.88], 0.144, 0.099);
        if (j % 2) {
          m.post(g, oak, [x, y + 0.46, -31.88], 0.108, 0.061);
          for (let k = 0; k < 4; k++) m.bulb(g, [x + Math.sin(k * 4) * 0.077, y + 0.177 + k * 0.063, -31.842], 0.028);
        } else m.post(g, snow, [x, y + 0.255, -31.88], 0.098, 0.24, 0.01);
      }
    }
    const chair = group(g, 'PlaidWingback', 17.12, 0, -25.517, -2.52);
    this.box(17.12, -25.517, 1.59, 1.54);
    m.ball(chair, 0x87283b, [0, 0.509, 0], [0.707, 0.31, 0.64]);
    m.ball(chair, red, [0, 1.034, -0.399], [0.688, 0.896, 0.25], [-0.18, 0, 0.088]);
    for (const s of [-1, 1]) {
      m.ball(chair, red, [s * 0.594, 0.817, 0], [0.203, 0.274, 0.683]);
      m.ball(chair, 0x92213b, [s * 0.545, 1.356, -0.286], [0.213, 0.475, 0.246]);
      for (const t of [-1, 1]) m.post(chair, dark, [s * 0.445, 0.192, t * 0.362], 0.091, 0.394, 0.67);
    }
    m.block(chair, pine, [0.126, 0.576, 0.572], [0.604, 0.555, 0.134], undefined, true);
    for (let j = -2; j <= 2; j++) {
      m.block(chair, gold, [0.126 + j * 0.11, 0.576, 0.642], [0.014, 0.536, 0.008]);
      m.block(chair, gold, [0.126, 0.576 + j * 0.096, 0.642], [0.583, 0.014, 0.008]);
    }
    this.tree(g, 12.037, -25.125, 0.31);
    this.box(12.037, -25.125, 1.27, 1.27);
    this.sparkCloud(g, 15.63, 1.201, -30.88);
  }

  private street(): void {
    const m = this.m, street = group(this.group, 'VillageStreet');
    const cobbles = [0x948b8e, 0xaaa4a0, 0x87858a, 0xa59c93, 0xc3c5ca];
    const pebble = (x: number, z: number, a: number, width: number, depth: number, i: number) => {
      const t = Math.sin(i * 217.1 + x * 19.8 + z * 13.72);
      m.instance(street, 'Cobblestones', cobbles[Math.abs(i) % 5], [x, -0.022, z],
        [width, 0.057 + t * 0.009, depth], [0, a + 0.078 * t, 0]);
      if (t > 0.81) m.instance(street, 'SnowTips', snow, [x + 0.018, 0.025, z], [width * 0.73, 0.017, depth * 0.68], [0, a, 0]);
    };
    for (let i = 0; i < 44; i++) {
      const z = -18.56 - i * 0.387;
      for (let j = -6; j <= 6; j++) {
        const x = j * 0.467 + 0.175 * (i % 2) + 0.452 * Math.sin(i * 0.185);
        if (Math.hypot(x, z + 42) < 11.57) continue;
        pebble(x, z, 0, 0.287, 0.236, i * 7 + j);
      }
    }
    for (const side of [-1, 1]) {
      const end = side < 0 ? 8.5 : 10.5;
      for (let i = 0; i < 19; i++) {
        const x = side * (end - 1.14 - 0.441 * i);
        if (Math.abs(x) < 2.98) break;
        for (let j = -3; j <= 3; j++) {
          const z = (side < 0 ? -30 : -28) + j * 0.37 + Math.sin(i * 0.43) * 0.23;
          if (Math.hypot(x, z + 42) > 11.57) pebble(x, z, 0, 0.27, 0.218, i * 4 + j);
        }
      }
    }
    for (let ring = 0; ring < 23; ring++) {
      const r = 2.11 + ring * 0.42, count = Math.floor(TAU * r / 0.543);
      for (let j = 0; j < count; j++) {
        const a = (j + ring % 2 * 0.5) * TAU / count;
        pebble(Math.sin(a) * r, -42 + Math.cos(a) * r, a, 0.324, 0.241, ring % 6 === 0 ? 2 : j * 3 + ring);
      }
    }
    const posts: XYZ[] = [
      [-4.84, 4.65, -19.86], [4.84, 4.65, -19.86], [-5.62, 4.9, -25.23], [5.62, 4.9, -24.44],
      [-5.9, 5.2, -33.76], [5.9, 5.2, -33.76], [-6.55, 5.36, -40.71], [7, 5.36, -39.1],
      [-5.9, 5.22, -50.26], [6.9, 5.22, -49.31], [0, 5.18, -53.1],
    ];
    for (const [x, y, z] of posts) {
      this.circleColliders.push({ x, z, radius: 0.26 });
      m.post(street, stone[1], [x, 0.235, z], 0.316, 0.47, 0.74);
      m.post(street, iron, [x, y / 2, z], 0.109, y, 0.65);
      for (const h of [0.59, 0.82, y - 0.87, y]) m.post(street, gold, [x, h, z], 0.138, 0.086, 0.78);
      m.ball(street, gold, [x, y + 0.118, z], [0.123, 0.183, 0.123]);
      const dx = x > 0 ? -0.573 : 0.573;
      m.curve(street, iron, [[x, y - 1.32, z], [x + dx * 0.46, y - 0.52, z], [x + dx, y - 0.536, z], [x + dx, y - 0.712, z]], 0.041);
      this.lantern(street, x + dx, y - 1.24, z, 1.22);
      this.pools.push({ x: x + dx, y: 0.069, z, radius: 2.63 });
    }
    for (const [i, j] of [[0, 1], [0, 3], [1, 2], [2, 4], [3, 5], [2, 5], [3, 4], [4, 5], [4, 6], [5, 7], [6, 8], [7, 9], [8, 10], [9, 10]]) {
      this.festoon(street, posts[i], posts[j], 0.86);
    }
    for (const i of [4, 5, 6, 7, 8, 9, 10]) this.festoon(street, posts[i], [0, 7.72, -42], 1.34);
  }

  private tree(parent: THREE.Group, x: number, z: number, scale: number): void {
    const main = scale === 1;
    const g = group(parent, main ? 'ChristmasTree' : 'MiniFir', x, 0, z);
    const m = this.m;
    g.scale.setScalar(scale);
    if (!main) g.rotation.z = 0.056;
    m.post(g, dark, [0, 3.78, 0], 0.423, 7.56, 0.161);
    const branches = main ? 19 : 12;
    for (let i = 0; i < 10; i++) {
      const y = 1.26 + 0.641 * i, r = 2.763 - i * 0.245;
      m.post(g, i % 2 ? 0x124839 : 0x103f32, [0, y + 0.635, 0], r * 0.855, 1.565, 0.075);
      for (let j = 0; j < branches; j++) {
        const a = (j + i * 0.41) * TAU / branches, dr = 1 + 0.082 * Math.sin(37 * j + i);
        const dx = Math.sin(a), dz = Math.cos(a);
        const dy = 0.134 * Math.sin(13 * i + j * 7);
        const len = r * 0.76 * dr;
        const tilt = -Math.atan2(len, 0.99);
        m.instance(g, 'Boughs', [0x105341, 0x24604a, 0x18523a, 0x28684c][(i + j) % 4],
          [r * 0.596 * dx, y + 0.34 + dy, r * 0.596 * dz], [r * 0.19, Math.hypot(1.09, len), 0.352], [tilt, a, 0]);
        if ((i + j) % 3 !== 0) m.instance(g, 'SnowTips', snow,
          [r * 0.88 * dx * dr, y + 0.085 + dy, r * 0.88 * dz * dr], [r * 0.145, 0.117, 0.348], [0.33, a, 0]);
      }
    }
    const count = main ? 112 : 47;
    for (let i = 0; i < count; i++) {
      const t = (i + 0.5) / count, a = i * 2.4, r = 2.783 - 2.36 * t;
      const radius = 0.104 + 0.034 * (i % 3);
      m.instance(g, 'Ornaments', palette[i % 5], [Math.sin(a) * r, 1.14 + t * 6.04, Math.cos(a) * r], [radius, radius, radius]);
    }
    for (let i = 0; i < 215; i++) {
      const t = i / 215, a = t * TAU * 7.41, r = 2.829 - 2.53 * t;
      m.bulb(g, [r * Math.sin(a), 1.188 + 6.389 * t + 0.117 * Math.sin(4 * a), r * Math.cos(a)], 0.067, i % 3 ? amber : cream);
    }
    const star = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const a = i * TAU / 10, r = i % 2 ? 0.229 : 0.571;
      if (!i) star.moveTo(0, r); else star.lineTo(r * Math.sin(a), r * Math.cos(a));
    }
    star.closePath();
    m.custom(g, new THREE.ExtrudeGeometry(star, { depth: 0.113, bevelSegments: 2, bevelThickness: 0.092, bevelSize: 0.046 }), 0xffdb53, [0, 7.931, 0], undefined, 'lit');
    if (!main) return;
    this.halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: typeof document === 'undefined' ? null : radialTexture(64, [[0, '#ffefab'], [0.34, '#ffb54177'], [1, '#ffa52300']]),
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    }));
    this.halo.position.set(0, 7.958, 0);
    this.halo.scale.set(2.84, 2.84, 1);
    g.add(this.halo);
    this.circleColliders.push({ x, z, radius: 2.26 });
    for (let i = 0; i < 14; i++) {
      const a = i * TAU / 14, dx = Math.sin(a) * 1.67, dz = Math.cos(a) * 1.67;
      const size = 0.486 + (i % 3) * 0.139;
      this.present(g, dx, 0, dz, size, palette[(i * 3) % 5]);
      if (i % 3 === 0) this.present(g, dx, size * 0.88, dz, size * 0.69, red);
    }
    this.pools.push({ x, y: 0.058, z, radius: 4.59 });
  }

  private roundabout(): void {
    const m = this.m, x = -10.5, z = -46.5;
    const g = group(this.group, 'Carousel', x, 0, z);
    this.circleColliders.push({ x, z, radius: 3.78 });
    m.custom(g, new THREE.CylinderGeometry(3.77, 3.82, 0.268, 64), dark, [0, 0.134, 0]);
    const rotor = this.carousel = group(g, 'Turntable');
    m.custom(rotor, new THREE.CylinderGeometry(3.646, 3.646, 0.185, 64), oak, [0, 0.331, 0]);
    m.ring(rotor, gold, [0, 0.354, 0], 3.604, 0.059, horizontal);
    for (const [y, r, h, taper] of [[0.59, 0.74, 0.33, 0.82], [2.26, 0.51, 3.17, 0.64], [3.68, 0.716, 0.32, 1.19]]) {
      m.post(rotor, wood, [0, y, 0], r, h, taper);
      m.ring(rotor, gold, [0, y - h * 0.45, 0], r, 0.091, horizontal);
    }
    for (let i = 0; i < 24; i++) {
      const a = i * TAU / 24, c = i % 2 ? cream : red;
      m.custom(g, new THREE.CylinderGeometry(0.116, 3.919, 1.74, 3, 1, false, a, TAU / 24 + 0.002), c, [0, 4.755, 0]);
      const mid = a + TAU / 48;
      m.ball(g, c, [Math.sin(mid) * 3.82, 3.831, Math.cos(mid) * 3.82], [0.536, 0.308, 0.131], [0, mid, 0]);
      for (let j = 0; j < 3; j++) {
        const u = a + j * TAU / 72;
        m.bulb(g, [3.949 * Math.sin(u), 3.832, 3.949 * Math.cos(u)], 0.071);
      }
    }
    m.ring(g, gold, [0, 3.929, 0], 3.905, 0.075, horizontal);
    m.post(g, gold, [0, 5.747, 0], 0.186, 0.53, 0.43);
    m.ball(g, gold, [0, 6.032, 0], [0.183, 0.246, 0.183]);
    for (let i = 0; i < 6; i++) {
      const a = i * TAU / 6, dx = 2.594 * Math.sin(a), dz = 2.594 * Math.cos(a);
      m.post(rotor, gold, [dx, 2.287, dz], 0.052, 3.75);
      const deer = group(rotor, 'WoodenReindeer', dx, 1.611, dz, a + halfPi);
      this.mounts.push(deer);
      const c = i % 2 ? 0xb46432 : 0xf0cd91;
      m.ball(deer, c, [0, 0, 0], [0.293, 0.336, 0.662]);
      m.ball(deer, palette[i % 5], [0, 0.2, -0.073], [0.322, 0.185, 0.392]);
      m.ball(deer, c, [0, 0.374, 0.486], [0.221, 0.531, 0.261], [0.419, 0, 0]);
      m.ball(deer, c, [0, 0.768, 0.758], [0.213, 0.23, 0.375]);
      m.ball(deer, red, [0, 0.748, 1.093], [0.099, 0.09, 0.1]);
      m.ring(deer, red, [0, 0.4, 0.5], 0.243, 0.047, [1.961, 0, 0]);
      for (const s of [-1, 1]) {
        m.ball(deer, iron, [s * 0.191, 0.833, 0.833], [0.036, 0.047, 0.044]);
        m.curve(deer, dark, [[s * 0.121, 0.886, 0.607], [s * 0.26, 1.161, 0.44], [s * 0.386, 1.365, 0.507]], 0.039);
        m.rod(deer, dark, [s * 0.247, 1.139, 0.456], [s * 0.188, 1.345, 0.523], 0.038, 0.54);
        for (const t of [-1, 1]) {
          const hoof: XYZ = [s * 0.184, -0.659 + s * t * 0.111, t * 0.641];
          m.rod(deer, c, [s * 0.176, -0.09, t * 0.343], hoof, 0.101, 0.62);
          m.ball(deer, dark, hoof, [0.093, 0.086, 0.114]);
        }
      }
    }
    this.pools.push({ x, y: 0.467, z, radius: 3.669 });
  }

  private pretzel(g: THREE.Group, x: number, y: number, z: number, scale: number): void {
    const points: XYZ[] = [[-0.18, -0.07, 0.03], [0.09, 0.189, 0], [0.236, 0.12, 0], [0.25, -0.023, 0],
      [0, -0.157, 0], [-0.25, -0.023, 0], [-0.236, 0.12, 0], [-0.09, 0.189, 0], [0.18, -0.07, -0.036]];
    this.m.curve(g, 0xec9136, points.map(([u, h, d]) => [x + u * scale, y + h * scale, z + d * scale]), scale * 0.054);
  }

  private market(baker: boolean): void {
    const m = this.m, x = baker ? 10.5 : -10, z = baker ? -41.5 : -38.5;
    const g = group(this.group, baker ? 'BakeryStall' : 'MulledAleStall', x, 0, z, baker ? -halfPi : halfPi);
    g.userData.label = baker ? 'Выпечка и брецели' : 'Горячий эль и глинтвейн';
    this.box(x, z, 2.393, 4.27);
    for (const s of [-1, 1]) for (const t of [-1, 1]) {
      m.post(g, wood, [s * 1.94, 1.537, t * 0.967], 0.145, 3.074, 0.79);
      m.post(g, gold, [s * 1.94, 2.536, t * 0.967], 0.147, 0.092);
    }
    for (let i = 0; i < 13; i++) {
      const u = (i - 6) * 0.335, c = i % 2 ? cream : baker ? red : pine;
      for (const s of [-1, 1]) {
        m.block(g, c, [u, 3.161, s * 0.731], [0.339, 0.15, 1.73], [s * 0.411, 0, 0], true);
        m.ball(g, snow, [u, 3.339, s * 0.671], [0.277, 0.128, 0.853], [s * 0.411, 0, 0]);
      }
      m.ball(g, c, [u, 2.763, 1.482], [0.182, 0.252, 0.088]);
      m.block(g, i % 2 ? wood : oak, [u * 0.923, 0.493, 0.814], [0.303, 0.994, 0.47], undefined, true);
      m.block(g, i % 2 ? dark : wood, [u * 0.923, 1.161, -0.98], [0.302, 2.323, 0.115]);
    }
    m.block(g, oak, [0, 1.029, 0.84], [4.227, 0.147, 0.815], undefined, true);
    this.festoon(g, [-2, 2.86, 1.567], [2, 2.86, 1.567], 0.38, 0.24, true);
    for (const s of [-1, 1]) this.lantern(g, s * 1.696, 2.091, 1.033, 0.794);
    this.pools.push({ x: x + (baker ? -1.6 : 1.6), y: 0.069, z, radius: 2.527 });
    this.guests.push(new VillageGuest(m, g, baker ? 'Baker' : 'Brewer', [-0.49, 0.231, 0.014], 0, baker ? pine : red, baker ? red : 0x327288));
    if (baker) {
      this.pretzel(g, 0.88, 2.16, 1.537, 1.536);
      m.post(g, iron, [0.88, 2.588, 1.537], 0.017, 0.475);
      for (let i = 0; i < 4; i++) this.pretzel(g, -1.572 + 0.581 * i, 1.308, 1.014, 0.945);
      for (const u of [0.777, 1.478]) {
        m.block(g, 0xc36a29, [u, 1.333, 0.878], [0.484, 0.465, 0.462], undefined, true);
        for (const s of [-1, 1]) m.block(g, cream, [u + s * 0.141, 1.636, 0.878], [0.383, 0.089, 0.56], [0, 0, -s * 0.587], true);
        m.ring(g, cream, [u, 1.338, 1.114], 0.091, 0.025);
        m.bulb(g, [u, 1.338, 1.117], 0.069);
      }
    } else {
      m.ball(g, 0xb65929, [0.741, 1.432, 0.936], [0.587, 0.424, 0.482]);
      m.post(g, 0x72162e, [0.741, 1.743, 0.936], 0.407, 0.026);
      m.ring(g, gold, [0.741, 1.764, 0.936], 0.422, 0.056, horizontal);
      this.stacks.push(g.localToWorld(v(0.741, 1.77, 0.936)));
      for (let j = 0; j < 5; j++) mug(m, g, -1.644 + j * 0.346, 1.221, 1.073);
    }
  }

  private cottage(x: number, z: number, c: number): void {
    const m = this.m, yaw = Math.atan2(-x, z > -24 ? -19 - z : -42 - z);
    const g = group(this.group, 'HillsideCottage', x, 0, z, yaw);
    this.circleColliders.push({ x, z, radius: 4.37 });
    m.ball(g, 0x516438, [0, -0.43, -0.172], [4.371, 4.336, 3.848]);
    m.ball(g, snow, [0, 0.019, -0.25], [4.19, 4.107, 3.68]);
    m.ball(g, wood, [0, 0.494, 2.721], [3.228, 2.773, 0.85]);
    m.curve(g, dark, [[-3.29, 0, 2.915], [-2.633, 2.077, 2.99], [0, 3.33, 3.012], [2.633, 2.077, 2.99], [3.29, 0, 2.915]], 0.172);
    m.ball(g, snow, [0, 3.088, 2.57], [2.262, 0.39, 0.935]);
    const leaf = group(g, 'PaintedDoor', 0, 1.134, 3.548);
    this.door(leaf, c, 1.058);
    for (const s of [-1, 1]) {
      this.window(g, s * 1.983, 1.536, 3.394, 0.517, amber, false);
      for (let j = 0; j < 5; j++) {
        const u = s * (1.491 + j * 0.383);
        m.post(g, wood, [u, 0.355, 3.719 - j * 0.129], 0.077, 0.711, 0.791);
        m.ball(g, snow, [u, 0.731, 3.719 - j * 0.129], [0.102, 0.076, 0.098]);
      }
      m.rod(g, oak, [s * 1.49, 0.465, 3.719], [s * 3.024, 0.465, 3.207], 0.052);
    }
    this.lantern(g, 0, 2.581, 3.51, 0.753);
    this.chimney(g, -1.653, 3.196, 0.44, 0.818);
    const p = g.localToWorld(v(0, 0.079, 4.087));
    this.pools.push({ x: p.x, y: p.y, z: p.z, radius: 1.88 });
  }

  private sparkCloud(parent: THREE.Group, x: number, y: number, z: number): void {
    const cloud = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.041),
      new THREE.MeshBasicMaterial({ color: 0xffdb68, toneMapped: false }), 41);
    cloud.name = 'GoldenSparks';
    cloud.position.set(x, y, z);
    cloud.boundingSphere = new THREE.Sphere(v(0, 0.8, 0), 2.1);
    cloud.visible = false;
    this.sparks.push(cloud);
    parent.add(cloud);
  }

  public triggerPubToast(): void { this.cheer = 4; }
  public triggerGrummWorkshopSpark(): void { this.workshop = 3; }
  public boostCarousel(): void { this.boost = 6; }

  private sparkMatrix = new THREE.Matrix4();

  public update(dt: number, elapsedTime: number, playerPos?: Vec3): void {
    const t = elapsedTime, step = Math.max(0, dt);
    this.cheer = Math.max(0, this.cheer - step);
    this.workshop = Math.max(0, this.workshop - step);
    this.boost = Math.max(0, this.boost - step);
    this.smoke.update(t);
    this.fireTime.value = t;
    this.sign.rotation.x = 0.108 * Math.sin(t * 1.54);
    this.halo.material.opacity = 0.77 + 0.197 * Math.sin(2.2 * t);
    this.spin = THREE.MathUtils.damp(this.spin, this.boost ? 1.29 : 0.29, 3.7, step);
    this.carousel.rotation.y += step * this.spin;
    this.mounts.forEach((mount, i) => {
      mount.position.y = 1.61 + 0.309 * Math.sin(t * 1.8 + this.carousel.rotation.y * 1.8 + i * TAU / 6);
    });
    this.lights.forEach((light, i) => {
      light.intensity = 16.8 + 1.53 * Math.sin(t * 9.5 + i) + 1.08 * Math.cos(t * 14.26);
      const room = i ? VILLAGE_ROOMS.grumm : VILLAGE_ROOMS.pub;
      this.interiors[i].visible = !playerPos || containsXZ(room, playerPos.x, playerPos.z, 15);
    });
    const cheer = Math.min(1, this.cheer * 3, (4 - this.cheer) * 4);
    this.guests.forEach((guest, i) => guest.update(t, i * 2.236, i < 8 ? cheer : 0));
    this.sparks.forEach((cloud, i) => {
      const left = i ? this.workshop : this.cheer;
      cloud.visible = left > 0;
      if (!cloud.visible) return;
      for (let k = 0; k < cloud.count; k++) {
        const age = (k * 0.618 + t * 0.76) % 1;
        const s = Math.sin(age * Math.PI) * Math.min(1, 3 * left);
        this.sparkMatrix.makeScale(s, 1.67 * s, s).setPosition(Math.sin(k * 17 + age) * 1.37, age * 1.67, Math.cos(k * 4 + age) * 0.551);
        cloud.setMatrixAt(k, this.sparkMatrix);
      }
      cloud.instanceMatrix.needsUpdate = true;
    });
  }

  public dispose(): void {
    this.group.removeFromParent();
    const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>();
    this.group.traverse(obj => {
      if (obj instanceof LightPools || obj instanceof ChimneySmoke) {
        obj.dispose();
        return;
      }
      if (obj instanceof THREE.InstancedMesh) obj.dispose();
      if (obj instanceof THREE.Mesh) {
        geometries.add(obj.geometry);
        materials.add(obj.material);
      } else if (obj instanceof THREE.Sprite) {
        obj.material.map?.dispose();
        materials.add(obj.material);
      }
    });
    geometries.forEach(g => g.dispose());
    materials.forEach(m => m.dispose());
    this.group.clear();
  }
}
