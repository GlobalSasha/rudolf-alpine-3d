import * as THREE from 'three';
import type { Vec3 } from '../core/Contracts';
import type { ChaletBounds } from '../player/CameraController';
import { ChimneySmoke, LightPools, radialTexture, type LightPool } from '../render/LightPools';
import { getLeadedWindowTexture, getPineFrondTexture } from '../render/PBRTextures';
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
export interface HobbitonVillageAssets {
  spruceScene?: THREE.Group | null;
  wildlifeScene?: THREE.Group | null;
  chaletsScene?: THREE.Group | null;
  mobileLite?: boolean;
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
  private assets: HobbitonVillageAssets;
  private pools: LightPool[] = [];
  private stacks: THREE.Vector3[] = [];
  private festoonGlowPositions: number[] = [];
  private festoonGlowPhases: number[] = [];
  private twinkleUniforms = { uTime: { value: 0 } };
  private smoke: ChimneySmoke;
  private guests: VillageGuest[] = [];
  private lights: THREE.PointLight[] = [];
  private fireTime = { value: 0 };
  private sign!: THREE.Group;
  private carousel!: THREE.Group;
  private mounts: THREE.Group[] = [];
  private mountBaseY = 1.05;
  private halo!: THREE.Sprite;
  private sparks: THREE.InstancedMesh[] = [];
  private cheer = 0;
  private workshop = 0;
  private boost = 0;
  private spin = 0.29;
  private interiors: THREE.Group[] = [];
  private localTextures: THREE.Texture[] = [];
  private windowGlowMat: THREE.MeshBasicMaterial | null = null;

  constructor(assets: HobbitonVillageAssets = {}) {
    this.assets = assets;
    this.group.name = 'HobbitonVillage';
    this.street();
    this.pub(this.house('pub'));
    this.workshopRoom(this.house('grumm'));
    this.tree(this.group, 0, -42, 1);
    this.roundabout();
    this.market(true);
    this.market(false);
    this.cottage(-26, -42, red, 'Chalet_Courchevel');
    this.cottage(16, -49, 0x2457a2, 'Chalet_Savoyard');
    this.cottage(25, -39, 0xd28922, 'Chalet_Fachwerk');
    this.cottage(-23, -18, 0x137c7b, 'Chalet_Panoramic');
    this.backdropVillage();
    this.streetProps();
    this.buildFestoonBokeh();
    this.m.finish();
    this.smoke = new ChimneySmoke(this.stacks);
    this.group.add(this.smoke, new LightPools(this.pools));
  }

  private buildFestoonBokeh(): void {
    if (this.festoonGlowPositions.length === 0 || typeof document === 'undefined') return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.festoonGlowPositions, 3));
    geo.setAttribute('aPhase', new THREE.Float32BufferAttribute(this.festoonGlowPhases, 1));
    const tex = radialTexture(64, [
      [0.0, 'rgba(255, 246, 200, 1.0)'],
      [0.24, 'rgba(255, 202, 92, 0.72)'],
      [0.6, 'rgba(255, 152, 42, 0.22)'],
      [1.0, 'rgba(255, 130, 20, 0.0)'],
    ]);
    this.localTextures.push(tex);
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: this.twinkleUniforms.uTime, uMap: { value: tex } },
      vertexShader: /* glsl */ `
        attribute float aPhase;
        uniform float uTime;
        varying float vTwinkle;
        void main() {
          vTwinkle = 0.72 + 0.28 * sin(uTime * 2.6 + aPhase * 6.2831);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp((19.0 * vTwinkle) / max(1.0, -mv.z * 0.14), 3.0, 20.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        varying float vTwinkle;
        void main() {
          vec4 c = texture2D(uMap, gl_PointCoord);
          if (c.a < 0.02) discard;
          gl_FragColor = vec4(c.rgb * (1.1 + 0.35 * vTwinkle), c.a * 0.85 * vTwinkle);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const pts = new THREE.Points(geo, mat);
    pts.name = 'FestoonBokeh';
    pts.frustumCulled = false;
    this.group.add(pts);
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
    m.curve(g, greenery ? pine : iron, [0, 0.25, 0.5, 0.75, 1].map(point), greenery ? 0.075 : 0.014);
    g.updateMatrixWorld(true);
    for (let i = 1; i < count; i++) {
      const p = point(i / count);
      p[1] -= greenery ? 0.068 : 0.044;
      m.bulb(g, p, greenery ? 0.025 : 0.031, i % 3 ? 0xffd98a : 0xfff4c9);
      const wp = g.localToWorld(v(...p));
      this.festoonGlowPositions.push(wp.x, wp.y, wp.z);
      this.festoonGlowPhases.push(Math.sin(i * 19.3 + wp.x * 1.7 + wp.z * 2.1) * 0.5 + 0.5);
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
    const leadedTex = typeof document !== 'undefined' ? getLeadedWindowTexture() : null;
    if (leadedTex) {
      if (!this.windowGlowMat) {
        this.windowGlowMat = new THREE.MeshBasicMaterial({
          map: leadedTex,
          color: 0xffe4b8,
          transparent: true,
          opacity: 0.92,
          toneMapped: false,
        });
      }
      const pane = new THREE.Mesh(new THREE.CircleGeometry(r * 0.96, 20), this.windowGlowMat);
      pane.position.set(x, y, z + 0.026);
      g.add(pane);
    } else {
      m.post(g, tint, [x, y, z], r, 0.04, 1, horizontal, glass ? 'glass' : 'lit');
    }
    m.ring(g, dark, [x, y, z], r, 0.112, undefined, 'wood');
    m.ring(g, gold, [x, y, z + 0.095], r * 0.94, 0.024, undefined, 'metal');
    for (let i = -1; i <= 1; i++) {
      const length = i ? r * 1.66 : r * 2;
      for (const side of [-1, 1]) {
        m.block(g, iron, [x + i * r * 0.5, y, z + side * 0.036], [0.032, length, 0.036], undefined, false, 'metal');
        m.block(g, iron, [x, y + i * r * 0.5, z + side * 0.036], [length, 0.032, 0.036], undefined, false, 'metal');
      }
    }
    // Carved alpine wooden side shutters + snow-dusted window sill box
    for (const s of [-1, 1]) {
      m.block(g, wood, [x + s * (r + 0.22), y, z + 0.06], [0.28, r * 1.55, 0.05], undefined, true, 'wood');
      m.block(g, dark, [x + s * (r + 0.22), y + r * 0.45, z + 0.09], [0.26, 0.05, 0.02], undefined, false, 'wood');
      m.block(g, dark, [x + s * (r + 0.22), y - r * 0.45, z + 0.09], [0.26, 0.05, 0.02], undefined, false, 'wood');
    }
    m.block(g, dark, [x, y - r - 0.12, z + 0.14], [r * 2.15, 0.14, 0.24], undefined, true, 'wood');
    m.ball(g, snow, [x, y - r - 0.03, z + 0.17], [r * 0.96, 0.075, 0.145], undefined, 'snow');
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
      // Continuous horizontal wall-plate beam under eaves so diagonal bracing joins cleanly into structure
      m.block(g, dark, [s * (w + 0.08), eave - 0.06, 0], [0.18, 0.16, d * 2 + 0.2], undefined, false, 'wood');
      // Continuous organic ground snowdrift hugging the stone foundation (replaces chained ellipsoid loaves!)
      {
        const driftLen = d * 2 + 0.5;
        const driftGeo = new THREE.BoxGeometry(1.15, 0.58, driftLen, 6, 4, 24);
        const dp = driftGeo.attributes.position as THREE.BufferAttribute;
        for (let k = 0; k < dp.count; k++) {
          const lx = dp.getX(k);
          const ly = dp.getY(k);
          const lz = dp.getZ(k);
          const nx = lx / 0.575;
          const nz = lz / (driftLen * 0.5);
          const endFade = Math.max(0.15, 1.0 - Math.pow(Math.abs(nz), 3.0));
          const wallSide = s < 0 ? (nx > 0 ? 1.0 : Math.max(0, 1.0 + nx)) : (nx < 0 ? 1.0 : Math.max(0, 1.0 - nx));
          if (ly > 0) {
            const wave = 0.09 * Math.sin(lz * 1.4 + s * 1.1) + 0.05 * Math.cos(lz * 3.1 - lx * 2.2);
            dp.setY(k, Math.max(0.02, (0.34 + wave) * endFade * wallSide));
          } else {
            dp.setY(k, -0.06);
          }
        }
        driftGeo.computeVertexNormals();
        m.custom(g, driftGeo, snow, [s * (w + 0.56), 0, 0], undefined, 'snow');
      }
      // Stone corner quoins & properly joined half-timbered diagonal braces
      for (const cz of [-d + 0.18, d - 0.18]) {
        for (let q = 0; q < 5; q++) {
          m.block(g, stone[q % 5], [s * w, 0.35 + q * 0.56, cz], [0.34, 0.38, 0.34 + (q % 2) * 0.12], undefined, true, 'stone');
        }
      }
      m.rod(g, dark, [s * (w + 0.08), 0.50, -d + 0.18], [s * (w + 0.08), eave - 0.06, -d + 1.75], 0.078, 1, 'wood');
      m.rod(g, dark, [s * (w + 0.08), 0.50, d - 0.18], [s * (w + 0.08), eave - 0.06, d - 1.75], 0.078, 1, 'wood');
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
        const isFront = i === 5;
        m.curve(g, wood, [
          [s * (w - 0.13), isFront ? 0.12 : 1.94, along],
          [s * (w - 0.16), eave - 0.65, along],
          [s * (w - 0.39), eave - 0.1, along],
          [s * (w - 1.43), rise(w - 1.43) - 0.1, along],
        ], 0.107, 'wood');
        if (isFront) {
          // Grounded stone plinth collar so the front decorative arch timber never terminates mid-air
          m.block(g, stone[2], [s * (w - 0.13), 0.24, along], [0.36, 0.52, 0.36], undefined, true, 'stone');
        }
      }
    }
    // Continuous undulating snow lip crowning the front barrel-vault roof eave (no bead/loaf chain!)
    {
      const lipShape = new THREE.Shape();
      const edge = w + 0.47;
      for (let i = 0; i <= 32; i++) {
        const u = edge * (i / 16 - 1);
        const y = rise(u) + 0.26;
        if (i === 0) lipShape.moveTo(u, y); else lipShape.lineTo(u, y);
      }
      for (let i = 32; i >= 0; i--) {
        const u = edge * (i / 16 - 1);
        const wave = 0.055 * Math.cos(u * 2.2) + 0.03 * Math.sin(u * 4.7);
        lipShape.lineTo(u, rise(u) + 0.62 + wave);
      }
      lipShape.closePath();
      m.custom(g, extrude(lipShape, 0.42), snow, [0, 0, d + 0.28], undefined, 'snow');
    }
    if (!pub) {
      for (let i = -10; i <= 10; i++) {
        const u = i * w / 10;
        m.block(g, i % 2 ? 0x335649 : 0x476853, [u, rise(u) + 0.14, d + 0.54], [0.44, 0.21, 0.16], [0, 0, -0.12 * u], true);
      }
    }
    m.rod(g, wood, [0, peak + 0.61, -d - 0.65], [0, peak + 0.61, d + 0.76], 0.165, 1, 'wood');
    m.ball(g, gold, [0, peak + 0.61, d + 0.77], [0.124, 0.124, 0.124], undefined, 'metal');
    // Pitched timber dormer gable facing the street with glowing attic window & eaves icicles
    const dormY = peak - 0.08;
    const dormZ = d - 0.65;
    m.block(g, 0x9b643b, [0, dormY + 0.35, dormZ], [1.9, 1.3, 1.7], undefined, true, 'wood');
    for (const s of [-1, 1]) {
      m.block(g, dark, [s * 0.62, dormY + 1.05, dormZ + 0.15], [1.45, 0.16, 2.05], [0, 0, -s * 0.56], true, 'wood');
      m.block(g, snow, [s * 0.62, dormY + 1.18, dormZ + 0.15], [1.48, 0.16, 2.08], [0, 0, -s * 0.56], true, 'snow');
      // Overhanging rafter tails & slender translucent eaves icicles pointing DOWN
      for (let rt = -4; rt <= 4; rt++) {
        const rz = (rt / 4) * (d - 0.3);
        m.block(g, dark, [s * (w + 0.38), eave + 0.02, rz], [0.42, 0.12, 0.11], undefined, false, 'wood');
        const hSeed = Math.abs(Math.sin(rt * 12.7 + s * 3.1));
        if (hSeed > 0.22) {
          const icLen = 0.18 + hSeed * 0.28;
          const icR = 0.015 + hSeed * 0.009;
          m.post(g, 0xd8f2ff, [s * (w + 0.46), eave - 0.04 - icLen * 0.5, rz], icR, icLen, 0.08, [Math.PI, 0, 0], 'ice');
        }
      }
      // Grounded evergreen doorway planters (multi-tier spruce shrubs instead of bald spheres!)
      m.block(g, dark, [s * (radius + 0.95), 0.28, d + 0.56], [0.64, 0.56, 0.64], undefined, true, 'wood');
      const px = s * (radius + 0.95);
      const pz = d + 0.56;
      m.post(g, 0x164a30, [px, 0.68, pz], 0.34, 0.34, 0.28, undefined, 'solid');
      m.post(g, 0x1f5c3d, [px, 0.90, pz], 0.26, 0.32, 0.20, undefined, 'solid');
      m.post(g, 0x266e48, [px, 1.10, pz], 0.17, 0.28, 0.08, undefined, 'solid');
      m.post(g, snow, [px, 1.19, pz], 0.12, 0.12, 0.15, undefined, 'snow');
      m.bulb(g, [px + 0.19, 0.78, pz + 0.24], 0.024, amber);
      m.bulb(g, [px - 0.17, 0.92, pz + 0.19], 0.024, cream);
    }
    this.window(g, 0, dormY + 0.40, dormZ + 0.86, 0.42, amber, false);
    m.ball(g, 0x53643b, [0, -0.3, -d - 1.14], [w * 1.15, peak + 0.52, 1.23], undefined, 'solid');
    m.ball(g, snow, [0, 0.02, -d - 1.15], [w * 1.14, peak + 0.52, 1.21], undefined, 'snow');
    this.box(back + (pub ? -1.2 : 1.2), z, 2.4, w * 2.18);
    this.chimney(g, -0.35, peak + 0.05, -d + 0.92, 1);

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
      m.post(g, dark, [x, 0.44, z], 0.19, 0.88, 0.73, undefined, 'wood');
      m.post(g, oak, [x, 0.882, z], 0.845, 0.138, 1, undefined, 'wood');
      m.ring(g, gold, [x, 0.856, z], 0.838, 0.024, horizontal, 'metal');
      for (const s of [-1, 1]) {
        m.post(g, cream, [x + s * 0.49, 0.967, z], 0.186, 0.03, 1, undefined, 'solid');
        // Sturdy 4-legged wooden tavern chair with red cushion & curved outer backrest
        const cx = x + s * 1.10;
        for (const lx of [-0.21, 0.21]) {
          for (const lz of [-0.21, 0.21]) {
            m.rod(g, wood, [cx + lx * 1.12, 0.0, z + lz * 1.12], [cx + lx * 0.92, 0.49, z + lz * 0.92], 0.038, 0.82, 'wood');
          }
        }
        m.ring(g, dark, [cx, 0.19, z], 0.24, 0.022, horizontal, 'wood');
        m.post(g, oak, [cx, 0.49, z], 0.34, 0.07, 1, undefined, 'wood');
        m.post(g, red, [cx, 0.545, z], 0.31, 0.06, 1, undefined, 'solid');
        // Curved backrest on the outer side away from the table
        const bx = x + s * 1.38;
        for (const bz of [-0.20, 0.20]) {
          m.rod(g, wood, [bx - s * 0.04, 0.50, z + bz], [bx + s * 0.04, 1.04, z + bz], 0.034, 0.88, 'wood');
        }
        m.block(g, oak, [bx + s * 0.02, 0.84, z], [0.06, 0.12, 0.46], undefined, true, 'wood');
        m.block(g, dark, [bx + s * 0.035, 1.02, z], [0.075, 0.11, 0.50], undefined, true, 'wood');
        this.circleColliders.push({ x: cx, z, radius: 0.30 });
      }
      m.post(g, cream, [x, 1.087, z], 0.057, 0.27, 1, undefined, 'solid');
      m.bulb(g, [x, 1.27, z], 0.034);
      this.pools.push({ x, z, y: 0.955, radius: 0.76 });
    }
    m.ring(g, iron, [-13.84, 3.062, -29.72], 1.12, 0.083, horizontal, 'metal');
    for (let j = 0; j < 10; j++) {
      const x = -13.84 + Math.cos(j * TAU / 10) * 1.12, z = -29.72 + Math.sin(j * TAU / 10) * 1.12;
      if (!(j % 2)) m.rod(g, iron, [x, 3.06, z], [-13.84, 4.36, -29.72], 0.021, 1, 'metal');
      m.post(g, cream, [x, 3.181, z], 0.056, 0.24, 1, undefined, 'solid');
      m.bulb(g, [x, 3.367, z], 0.038);
    }
    this.pools.push({ x: -13.84, z: -29.72, radius: 2.77, y: 0.036 });
    this.festoon(g, [-18.6, 3.13, -34.42], [-9.1, 3.13, -34.42], 0.4);
    this.guests.push(
      new VillageGuest(m, g, 'Barkeep', [-13.88, 0.284, -34.05], 0, pine, red, false),
      new VillageGuest(m, g, 'Dwarf', [-12.22, 0, -26.89], halfPi + 0.08, red, 0x364982, true),
      new VillageGuest(m, g, 'Elf', [-10.02, 0, -26.89], -halfPi - 0.06, pine, red, true),
      new VillageGuest(m, g, 'Fox', [-16.18, 0, -27.13], halfPi - 0.07, 0x295a72, gold, true),
      new VillageGuest(m, g, 'Dwarf', [-13.98, 0, -27.13], -halfPi + 0.05, 0x336888, red, true),
      new VillageGuest(m, g, 'Badger', [-18.05, 0, -31.94], halfPi + 0.05, red, pine, true),
      new VillageGuest(m, g, 'Dwarf', [-15.85, 0, -31.94], -halfPi - 0.08, 0x934352, pine, true),
      new VillageGuest(m, g, 'Elf', [-11.72, 0, -32.12], -0.75, red, pine, false),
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
    const cobbles = [0xc2c8d2, 0xb2bac6, 0x9ea7b4, 0xcdd2db, 0x8f99a8];
    const hash = (x: number, z: number) => {
      const h = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
      return h - Math.floor(h);
    };
    const pebble = (x: number, z: number, a: number, width: number, depth: number, i: number, edgeFade = 0) => {
      const t = Math.sin(i * 217.1 + x * 19.8 + z * 13.72);
      const r = hash(x, z);
      // Smooth continuous snowdrift edge instead of scattered lone confetti tiles
      if (edgeFade > 0.32 || (edgeFade > 0 && r < edgeFade * 1.45)) return;
      const sink = edgeFade > 0 ? edgeFade * 0.032 : 0;
      m.instance(street, 'Cobblestones', cobbles[Math.abs(i) % 5], [x, 0.004 - sink, z],
        [width, 0.044 + t * 0.007, depth], [0, a + 0.095 * t, 0]);
    };
    for (let i = 0; i < 44; i++) {
      const z = -18.56 - i * 0.387;
      for (let j = -7; j <= 7; j++) {
        const x = j * 0.467 + 0.175 * (i % 2) + 0.452 * Math.sin(i * 0.185);
        if (Math.hypot(x, z + 42) < 11.57) continue;
        const edgeFade = Math.max(0, (Math.abs(j) - 3.5) / 3.8);
        pebble(x, z, 0, 0.287, 0.236, i * 7 + j, edgeFade);
      }
    }
    for (const side of [-1, 1]) {
      const end = side < 0 ? 8.5 : 10.5;
      for (let i = 0; i < 19; i++) {
        const x = side * (end - 1.14 - 0.441 * i);
        if (Math.abs(x) < 2.98) break;
        for (let j = -4; j <= 4; j++) {
          const z = (side < 0 ? -30 : -28) + j * 0.37 + Math.sin(i * 0.43) * 0.23;
          const edgeFade = Math.max(0, (Math.abs(j) - 1.6) / 2.6);
          if (Math.hypot(x, z + 42) > 11.57) pebble(x, z, 0, 0.27, 0.218, i * 4 + j, edgeFade);
        }
      }
    }
    for (let ring = 0; ring < 25; ring++) {
      const r = 2.11 + ring * 0.42, count = Math.floor(TAU * r / 0.543);
      const edgeFade = Math.max(0, (ring - 18) / 6.5);
      for (let j = 0; j < count; j++) {
        const a = (j + ring % 2 * 0.5) * TAU / count;
        pebble(Math.sin(a) * r, -42 + Math.cos(a) * r, a, 0.30, 0.23, ring % 6 === 0 ? 2 : j * 3 + ring, edgeFade);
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
    for (const [i, j] of [[0, 1], [0, 2], [1, 3], [2, 4], [3, 5], [4, 6], [5, 7], [6, 8], [7, 9], [8, 10], [9, 10]]) {
      this.festoon(street, posts[i], posts[j], 0.86);
    }
    for (const i of [4, 5, 6, 7, 10]) this.festoon(street, posts[i], [0, 7.72, -42], 1.34);
  }

  private tree(parent: THREE.Group, x: number, z: number, scale: number): void {
    const main = scale === 1;
    const g = group(parent, main ? 'ChristmasTree' : 'MiniFir', x, 0, z);
    const m = this.m;
    g.scale.setScalar(scale);
    if (!main) g.rotation.z = 0.04;

    const spruceTall = this.assets.spruceScene?.getObjectByName('Spruce_Tall') ?? null;
    const spruceWide = this.assets.spruceScene?.getObjectByName('Spruce_Wide') ?? this.assets.spruceScene?.getObjectByName('Fir_Silver') ?? spruceTall;
    let treeHeight = 8.4;

    if (main && spruceTall) {
      // Layer two real Blender-sculpted snow-dusted alpine spruces at offset rotations for a lush living silhouette!
      const layers: Array<[THREE.Object3D, number, number, number]> = [
        [spruceWide ?? spruceTall, 0, 1.30, 1.18],
        [spruceTall, Math.PI / 5, 1.14, 1.24],
      ];
      let maxH = 0;
      layers.forEach(([tpl, rot, xzScale, yScale], idx) => {
        const clone = tpl.clone(true);
        clone.scale.set(xzScale, yScale, xzScale);
        clone.rotation.y = rot;
        clone.position.set(0, -0.05, 0);
        clone.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            const matName = Array.isArray(o.material)
              ? o.material.map((mm) => mm.name).join(' ')
              : o.material?.name ?? '';
            const isFrond = /frond/i.test(o.name) || /frond/i.test(matName);
            o.castShadow = !isFrond && idx === 0;
            o.receiveShadow = true;
          }
        });
        clone.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(clone);
        if (!box.isEmpty()) {
          clone.position.y -= box.min.y + 0.04;
          maxH = Math.max(maxH, box.max.y - box.min.y);
        }
        g.add(clone);
      });
      if (maxH > 4.0) treeHeight = Math.min(10.6, maxH);
    } else {
      // Feathery alpha-cutout pine bough frond cards (never chunky green cone logs!)
      m.post(g, 0x4b3322, [0, 3.6, 0], 0.34, 7.2, 0.14, undefined, 'wood');
      const frondSet = typeof document !== 'undefined' ? getPineFrondTexture() : null;
      const tiers = main ? 11 : 7;
      const perTier = main ? 18 : 10;
      const totalCards = tiers * perTier;
      const cardGeo = new THREE.PlaneGeometry(1.0, 1.0);
      const cardMat = new THREE.MeshStandardMaterial({
        map: frondSet?.map ?? null,
        normalMap: frondSet?.normalMap ?? null,
        alphaTest: frondSet ? 0.32 : 0,
        side: THREE.DoubleSide,
        roughness: 0.86,
        color: 0xffffff,
      });
      const fronds = new THREE.InstancedMesh(cardGeo, cardMat, totalCards);
      fronds.name = 'PineFronds';
      fronds.receiveShadow = true;
      const dummy = new THREE.Object3D();
      const tint = new THREE.Color();
      let idx = 0;
      for (let i = 0; i < tiers; i++) {
        const t = i / Math.max(1, tiers - 1);
        const y = 1.05 + t * 6.55;
        const r = 2.95 * (1 - t * 0.82);
        for (let j = 0; j < perTier; j++) {
          const a = (j + i * 0.43) * TAU / perTier;
          const jitter = 0.88 + 0.24 * Math.abs(Math.sin(i * 11.3 + j * 4.7));
          const dist = r * 0.62 * jitter;
          dummy.position.set(Math.sin(a) * dist, y, Math.cos(a) * dist);
          dummy.rotation.order = 'YXZ';
          dummy.rotation.set(-0.52 - t * 0.18, a, ((i + j) % 2 ? 0.14 : -0.14));
          const cw = (1.35 + (1 - t) * 1.45) * jitter;
          const ch = (1.15 + (1 - t) * 1.25) * jitter;
          dummy.scale.set(cw, ch, 1);
          dummy.updateMatrix();
          fronds.setMatrixAt(idx, dummy.matrix);
          tint.setHex([0xddeee0, 0xbfd8c6, 0xeef5ef, 0xc9e0d1][(i + j) % 4]);
          fronds.setColorAt(idx, tint);
          idx++;
        }
      }
      fronds.instanceMatrix.needsUpdate = true;
      if (fronds.instanceColor) fronds.instanceColor.needsUpdate = true;
      g.add(fronds);
    }

    // Glossy metallic-glass ornaments tucked cleanly around the outer canopy
    const count = main ? 88 : 38;
    const baseR = main ? 3.25 : 2.55;
    for (let i = 0; i < count; i++) {
      const t = (i + 0.5) / count;
      const a = i * 2.39996;
      const r = baseR * (1 - Math.pow(t, 0.92) * 0.88) * (0.86 + 0.16 * Math.sin(i * 7.1));
      const oy = 0.95 + t * (treeHeight - 1.55);
      const radius = main ? (0.082 + 0.026 * (i % 3)) : (0.10 + 0.03 * (i % 3));
      m.instance(g, 'Ornaments', palette[i % 5], [Math.sin(a) * r, oy, Math.cos(a) * r], [radius, radius, radius]);
    }

    // Hundreds of delicate warm golden pinpoint fairy micro-lights (matching the alpine village reference!)
    const lightCount = main ? (this.assets.mobileLite ? 260 : 460) : 120;
    const glowPos: number[] = [];
    const glowPhases: number[] = [];
    for (let i = 0; i < lightCount; i++) {
      const t = i / lightCount;
      const a = t * TAU * (main ? 14.2 : 7.5) + Math.sin(i * 5.7) * 0.18;
      const r = (baseR + 0.08) * (1 - Math.pow(t, 0.90) * 0.90) * (0.88 + 0.16 * Math.sin(i * 11.3));
      const ly = 0.85 + t * (treeHeight - 1.15) + 0.11 * Math.sin(i * 3.1);
      const lx = r * Math.sin(a);
      const lz = r * Math.cos(a);
      glowPos.push(lx, ly, lz);
      glowPhases.push((i * 0.618) % 1);
      if (i % (main ? 4 : 3) === 0) {
        m.bulb(g, [lx, ly, lz], main ? 0.026 : 0.032, i % 3 ? amber : cream);
      }
    }
    if (typeof document !== 'undefined') {
      const pGeo = new THREE.BufferGeometry();
      pGeo.setAttribute('position', new THREE.Float32BufferAttribute(glowPos, 3));
      pGeo.setAttribute('aPhase', new THREE.Float32BufferAttribute(glowPhases, 1));
      const pTex = radialTexture(64, [
        [0.0, 'rgba(255, 250, 214, 1.0)'],
        [0.25, 'rgba(255, 206, 98, 0.82)'],
        [0.6, 'rgba(255, 148, 38, 0.25)'],
        [1.0, 'rgba(255, 125, 20, 0.0)'],
      ]);
      this.localTextures.push(pTex);
      const pMat = new THREE.ShaderMaterial({
        uniforms: { uTime: this.twinkleUniforms.uTime, uMap: { value: pTex } },
        vertexShader: /* glsl */ `
          attribute float aPhase;
          uniform float uTime;
          varying float vTwinkle;
          void main() {
            vTwinkle = 0.68 + 0.32 * sin(uTime * (2.2 + aPhase * 2.4) + aPhase * 6.2831);
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            gl_PointSize = clamp((${main ? '28.0' : '16.0'} * vTwinkle) / max(1.0, -mv.z * 0.14), 3.0, ${main ? '22.0' : '14.0'});
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform sampler2D uMap;
          varying float vTwinkle;
          void main() {
            vec4 c = texture2D(uMap, gl_PointCoord);
            if (c.a < 0.02) discard;
            gl_FragColor = vec4(c.rgb * (1.2 + 0.45 * vTwinkle), c.a * 0.92 * vTwinkle);
          }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const fairyPts = new THREE.Points(pGeo, pMat);
      fairyPts.name = 'TreeFairyLights';
      fairyPts.frustumCulled = false;
      g.add(fairyPts);
    }

    const star = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const a = i * TAU / 10, r = i % 2 ? 0.21 : 0.56;
      if (!i) star.moveTo(0, r); else star.lineTo(r * Math.sin(a), r * Math.cos(a));
    }
    star.closePath();
    m.custom(g, new THREE.ExtrudeGeometry(star, { depth: 0.11, bevelSegments: 2, bevelThickness: 0.09, bevelSize: 0.045 }), 0xffe270, [0, treeHeight + 0.18, 0], undefined, 'lit');
    if (!main) return;
    // Low circular wooden alpine tree planter curb framing the presents
    m.ring(g, dark, [0, 0.24, 0], 2.42, 0.14, horizontal, 'wood');
    m.ring(g, snow, [0, 0.36, 0], 2.42, 0.075, horizontal, 'snow');
    this.halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: typeof document === 'undefined' ? null : radialTexture(64, [[0, '#ffefab'], [0.34, '#ffb54177'], [1, '#ffa52300']]),
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    }));
    this.halo.position.set(0, treeHeight + 0.20, 0);
    this.halo.scale.set(3.4, 3.4, 1);
    g.add(this.halo);
    this.circleColliders.push({ x, z, radius: 2.38 });
    for (let i = 0; i < 14; i++) {
      const a = i * TAU / 14, dx = Math.sin(a) * 1.72, dz = Math.cos(a) * 1.72;
      const size = 0.48 + (i % 3) * 0.14;
      this.present(g, dx, 0, dz, size, palette[(i * 3) % 5]);
      if (i % 3 === 0) this.present(g, dx, size * 0.88, dz, size * 0.68, red);
    }
    this.pools.push({ x, y: 0.058, z, radius: 5.2 });
  }

  private roundabout(): void {
    const m = this.m, x = -10.5, z = -46.5;
    const g = group(this.group, 'Carousel', x, 0, z);
    this.circleColliders.push({ x, z, radius: 3.78 });
    m.custom(g, new THREE.CylinderGeometry(3.77, 3.84, 0.28, 64), dark, [0, 0.14, 0], undefined, 'wood');
    const rotor = this.carousel = group(g, 'Turntable');
    m.custom(rotor, new THREE.CylinderGeometry(3.646, 3.646, 0.19, 64), oak, [0, 0.34, 0], undefined, 'wood');
    m.ring(rotor, gold, [0, 0.36, 0], 3.604, 0.058, horizontal, 'metal');
    for (const [y, r, h, taper] of [[0.59, 0.74, 0.33, 0.82], [2.26, 0.51, 3.17, 0.64], [3.68, 0.716, 0.32, 1.19]]) {
      m.post(rotor, wood, [0, y, 0], r, h, taper, undefined, 'wood');
      m.ring(rotor, gold, [0, y - h * 0.45, 0], r, 0.088, horizontal, 'metal');
    }
    // Carved wooden cornice fascia replacing inflated balloon ovals
    m.custom(g, new THREE.CylinderGeometry(3.92, 3.92, 0.42, 48, 1, true), red, [0, 3.82, 0], undefined, 'wood');
    m.ring(g, gold, [0, 4.02, 0], 3.92, 0.062, horizontal, 'metal');
    m.ring(g, gold, [0, 3.62, 0], 3.92, 0.052, horizontal, 'metal');
    for (let i = 0; i < 24; i++) {
      const a = i * TAU / 24, c = i % 2 ? cream : red;
      m.custom(g, new THREE.CylinderGeometry(0.116, 3.94, 1.72, 3, 1, false, a, TAU / 24 + 0.002), c, [0, 4.86, 0], undefined, 'solid');
      const mid = a + TAU / 48;
      // Thin crisp carved scalloped wooden crest panels around the cornice fascia
      m.block(g, i % 2 ? oak : 0x7c1d28, [Math.sin(mid) * 3.91, 3.81, Math.cos(mid) * 3.91], [0.84, 0.28, 0.07], [0, mid, 0], true, 'wood');
      m.block(g, gold, [Math.sin(mid) * 3.96, 3.81, Math.cos(mid) * 3.96], [0.16, 0.16, 0.05], [0, mid, Math.PI / 4], false, 'metal');
      for (let j = 0; j < 3; j++) {
        const u = a + j * TAU / 72;
        m.bulb(g, [3.99 * Math.sin(u), 3.81, 3.99 * Math.cos(u)], 0.026, j % 2 ? amber : cream);
      }
    }
    m.ring(g, snow, [0, 4.09, 0], 3.86, 0.07, horizontal, 'snow');
    m.post(g, gold, [0, 5.84, 0], 0.18, 0.52, 0.43, undefined, 'metal');
    m.ball(g, gold, [0, 6.12, 0], [0.18, 0.24, 0.18], undefined, 'metal');

    const deerTpl =
      this.assets.wildlifeScene?.getObjectByName('Courtyard_Deer') ??
      this.assets.wildlifeScene?.getObjectByName('Spectator_Deer') ??
      null;
    this.mountBaseY = deerTpl ? 1.05 : 1.56;

    for (let i = 0; i < 6; i++) {
      const a = i * TAU / 6, dx = 2.58 * Math.sin(a), dz = 2.58 * Math.cos(a);
      m.post(rotor, gold, [dx, 2.26, dz], 0.044, 3.74, 1, undefined, 'metal');
      m.ring(rotor, gold, [dx, 0.46, dz], 0.085, 0.026, horizontal, 'metal');
      const deer = group(rotor, 'WoodenReindeer', dx, this.mountBaseY, dz, a + halfPi);
      this.mounts.push(deer);
      const blanketColor = palette[i % 5];

      if (deerTpl) {
        // Real Blender-sculpted alpine reindeer with prancing stride pose & velvet carousel saddle!
        const clone = deerTpl.clone(true);
        clone.scale.setScalar(1.06);
        clone.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            o.castShadow = true;
            o.receiveShadow = true;
          }
        });
        const fl = clone.getObjectByName('CDeer_Leg_FL');
        const fr = clone.getObjectByName('CDeer_Leg_FR');
        const bl = clone.getObjectByName('CDeer_Leg_BL');
        const br = clone.getObjectByName('CDeer_Leg_BR');
        if (fl) fl.rotation.x = -0.58;
        if (fr) fr.rotation.x = -0.26;
        if (bl) bl.rotation.x = 0.48;
        if (br) br.rotation.x = 0.24;
        const fls = clone.getObjectByName('CDeer_Shin_FL');
        const frs = clone.getObjectByName('CDeer_Shin_FR');
        if (fls) fls.rotation.x = 0.72;
        if (frs) frs.rotation.x = 0.42;
        deer.add(clone);
        // Velvet saddle blanket snugly hugging the reindeer back + red leather collar & brass bell
        m.block(deer, blanketColor, [0, 0.78, 0.0], [0.46, 0.11, 0.44], undefined, true, 'solid');
        m.block(deer, gold, [0, 0.74, 0.0], [0.49, 0.035, 0.47], undefined, false, 'metal');
        m.ring(deer, red, [0, 0.82, 0.34], 0.18, 0.034, [1.35, 0, 0], 'solid');
        m.ball(deer, gold, [0, 0.64, 0.47], [0.05, 0.05, 0.05], undefined, 'metal');
      } else {
        // Clean fallback sculpted wooden reindeer when wildlife GLB is absent (e.g. unit tests)
        const c = i % 2 ? 0xa35a2c : 0xe0bd85;
        m.ball(deer, c, [0, 0, 0], [0.27, 0.30, 0.66], undefined, 'wood');
        m.block(deer, blanketColor, [0, 0.21, -0.04], [0.56, 0.18, 0.54], undefined, true, 'solid');
        m.block(deer, gold, [0, 0.15, -0.04], [0.59, 0.04, 0.57], undefined, false, 'metal');
        m.rod(deer, c, [0, 0.12, 0.40], [0, 0.72, 0.66], 0.19, 0.72, 'wood');
        m.ball(deer, c, [0, 0.78, 0.78], [0.18, 0.19, 0.35], undefined, 'wood');
        m.ring(deer, red, [0, 0.42, 0.50], 0.22, 0.042, [1.96, 0, 0], 'solid');
        m.ball(deer, gold, [0, 0.24, 0.64], [0.05, 0.05, 0.05], undefined, 'metal');
        for (const s of [-1, 1]) {
          m.ball(deer, iron, [s * 0.16, 0.84, 0.85], [0.028, 0.036, 0.034], undefined, 'metal');
          m.curve(deer, dark, [[s * 0.10, 0.90, 0.64], [s * 0.24, 1.18, 0.46], [s * 0.38, 1.38, 0.52]], 0.032, 'wood');
          m.rod(deer, dark, [s * 0.23, 1.14, 0.48], [s * 0.18, 1.36, 0.54], 0.03, 0.54, 'wood');
          for (const t of [-1, 1]) {
            const hoof: XYZ = [s * 0.17, -0.62 + s * t * 0.10, t * 0.62];
            m.rod(deer, c, [s * 0.16, -0.09, t * 0.34], hoof, 0.088, 0.58, 'wood');
            m.ball(deer, dark, hoof, [0.082, 0.075, 0.102], undefined, 'wood');
          }
        }
      }
    }
    this.pools.push({ x, y: 0.467, z, radius: 4.1 });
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
    for (const s of [-1, 1]) {
      this.lantern(g, s * 1.696, 2.091, 1.033, 0.794);
      // Carved corner knee-braces supporting the heavy snow-laden booth eaves
      m.rod(g, dark, [s * 1.94, 2.25, 0.96], [s * 1.48, 2.86, 0.96], 0.068, 1, 'wood');
      m.rod(g, dark, [s * 1.94, 2.25, 0.96], [s * 1.94, 2.86, 0.52], 0.068, 1, 'wood');
    }
    // Delicate translucent icicles dripping off the snowy stall roof overhang
    for (let ic = -5; ic <= 5; ic++) {
      m.post(g, 0xdcf0ff, [ic * 0.36, 2.66 - (Math.abs(ic) % 2) * 0.08, 1.56], 0.028, 0.28 + (Math.abs(ic) % 3) * 0.08, 0.1, undefined, 'ice');
    }
    // Back-wall display shelves stocked with warm jars & provisions
    m.block(g, dark, [0, 1.52, -0.78], [3.55, 0.09, 0.30], undefined, false, 'wood');
    m.block(g, dark, [0, 2.05, -0.78], [3.55, 0.09, 0.30], undefined, false, 'wood');
    for (let j = -4; j <= 4; j++) {
      const jc = [oak, 0xc97b36, red, pine, cream][Math.abs(j) % 5];
      m.post(g, jc, [j * 0.36, 1.68, -0.76], 0.085, 0.24, 0.85, undefined, 'solid');
      if (j % 2 === 0) m.post(g, gold, [j * 0.36, 2.20, -0.76], 0.075, 0.22, 0.9, undefined, 'metal');
    }
    // Side barrel & wooden crate cluster beside each stall
    m.post(g, oak, [2.42, 0.42, -0.15], 0.31, 0.84, 0.95, undefined, 'wood');
    m.ring(g, iron, [2.42, 0.22, -0.15], 0.306, 0.011, horizontal, 'metal');
    m.ring(g, iron, [2.42, 0.62, -0.15], 0.299, 0.011, horizontal, 'metal');
    m.block(g, wood, [2.46, 0.24, 0.48], [0.48, 0.48, 0.48], [0, 0.26, 0], true, 'wood');
    // Warm glowing interior booth backing & wooden duckboard step so vendors stand solidly on wood!
    m.block(g, 0xffd082, [0, 2.0, -0.88], [3.7, 1.25, 0.04], undefined, false, 'lit');
    m.block(g, dark, [-0.49, 0.115, 0.014], [1.45, 0.23, 0.85], undefined, true, 'wood');
    this.pools.push({ x: x + (baker ? -1.6 : 1.6), y: 0.069, z, radius: 2.8 });
    this.guests.push(new VillageGuest(m, g, baker ? 'Baker' : 'Brewer', [-0.49, 0.23, 0.014], 0, baker ? pine : red, baker ? red : 0x327288, false));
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

  private cottage(x: number, z: number, c: number, chaletName = 'Chalet_Courchevel'): void {
    const m = this.m, yaw = Math.atan2(-x, z > -24 ? -19 - z : -42 - z);
    const g = group(this.group, 'HillsideCottage', x, 0, z, yaw);
    this.circleColliders.push({ x, z, radius: 4.37 });
    const chaletTpl = this.assets.chaletsScene?.getObjectByName(chaletName) ?? null;
    if (chaletTpl) {
      // Real Blender-sculpted high-detail alpine chalet with glowing leaded windows & snow-laden eaves!
      const clone = chaletTpl.clone(true);
      clone.scale.setScalar(0.92);
      clone.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      clone.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(clone);
      if (!box.isEmpty()) clone.position.y -= box.min.y + 0.05;
      g.add(clone);
      this.stacks.push(g.localToWorld(v(-1.1, 6.2, -0.5)));
      const p = g.localToWorld(v(0, 0.08, 4.4));
      this.pools.push({ x: p.x, y: p.y, z: p.z, radius: 2.6 });
      return;
    }
    m.ball(g, 0x516438, [0, -0.43, -0.172], [4.371, 4.336, 3.848], undefined, 'solid');
    m.ball(g, snow, [0, 0.019, -0.25], [4.19, 4.107, 3.68], undefined, 'snow');
    m.ball(g, wood, [0, 0.494, 2.721], [3.228, 2.773, 0.85], undefined, 'wood');
    m.curve(g, dark, [[-3.29, 0, 2.915], [-2.633, 2.077, 2.99], [0, 3.33, 3.012], [2.633, 2.077, 2.99], [3.29, 0, 2.915]], 0.172, 'wood');
    m.ball(g, snow, [0, 3.088, 2.57], [2.262, 0.39, 0.935], undefined, 'snow');
    const leaf = group(g, 'PaintedDoor', 0, 1.134, 3.548);
    this.door(leaf, c, 1.058);
    for (const s of [-1, 1]) {
      this.window(g, s * 1.983, 1.536, 3.394, 0.517, amber, false);
      for (let j = 0; j < 5; j++) {
        const u = s * (1.491 + j * 0.383);
        m.post(g, wood, [u, 0.355, 3.719 - j * 0.129], 0.077, 0.711, 0.791, undefined, 'wood');
        m.ball(g, snow, [u, 0.731, 3.719 - j * 0.129], [0.102, 0.076, 0.098], undefined, 'snow');
      }
      m.rod(g, oak, [s * 1.49, 0.465, 3.719], [s * 3.024, 0.465, 3.207], 0.052, 1, 'wood');
    }
    this.lantern(g, 0, 2.581, 3.51, 0.753);
    this.chimney(g, -1.653, 3.196, 0.44, 0.818);
    const p = g.localToWorld(v(0, 0.079, 4.087));
    this.pools.push({ x: p.x, y: p.y, z: p.z, radius: 1.88 });
  }

  private backdropVillage(): void {
    if (this.assets.mobileLite) return;
    const chalets = this.assets.chaletsScene;
    if (!chalets) return;
    const placements: Array<{ x: number; z: number; yaw: number; scale: number; name: string }> = [
      { x: -24.5, z: -28.5, yaw: 1.32, scale: 1.04, name: 'Chalet_Fachwerk' },
      { x: 25.5, z: -26.0, yaw: -1.35, scale: 1.02, name: 'Chalet_Courchevel' },
      { x: -15.5, z: -56.5, yaw: 0.42, scale: 1.14, name: 'Chalet_Savoyard' },
      { x: 6.5, z: -58.0, yaw: -0.18, scale: 1.18, name: 'Chalet_Courchevel' },
    ];
    for (const pl of placements) {
      const tpl = chalets.getObjectByName(pl.name) ?? chalets.getObjectByName('Chalet_Courchevel');
      if (!tpl) continue;
      const g = group(this.group, 'BackdropChalet', pl.x, 0, pl.z, pl.yaw);
      g.userData.__excludeAO = true;
      const clone = tpl.clone(true);
      clone.scale.setScalar(pl.scale);
      clone.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.castShadow = false;
          o.receiveShadow = true;
        }
      });
      clone.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(clone);
      if (!box.isEmpty()) clone.position.y -= box.min.y + 0.08;
      g.add(clone);
      this.stacks.push(g.localToWorld(v(-1.0, 6.8 * pl.scale, -0.4)));
      const p = g.localToWorld(v(0, 0.09, 4.6 * pl.scale));
      this.pools.push({ x: p.x, y: p.y, z: p.z, radius: 3.1 });
    }
  }

  private streetProps(): void {
    const m = this.m;
    const props = group(this.group, 'VillageStreetProps');

    // 1. Carved timber village welcome arch framing the entrance behind the SkiRack (z = -19.8)
    for (const s of [-1, 1]) {
      const px = s * 4.78;
      m.block(props, stone[1], [px, 0.42, -19.8], [0.84, 0.84, 0.84], undefined, true, 'stone');
      m.post(props, dark, [px, 2.38, -19.8], 0.24, 3.65, 0.88, undefined, 'wood');
      m.rod(props, dark, [px, 3.35, -19.8], [px - s * 1.15, 4.35, -19.8], 0.11, 1, 'wood');
      this.wreath(props, px, 2.55, -19.48);
    }
    m.curve(props, dark, [[-5.1, 4.25, -19.8], [-2.5, 4.78, -19.8], [0, 4.98, -19.8], [2.5, 4.78, -19.8], [5.1, 4.25, -19.8]], 0.20, 'wood');
    m.curve(props, snow, [[-5.05, 4.44, -19.8], [-2.5, 4.96, -19.8], [0, 5.16, -19.8], [2.5, 4.96, -19.8], [5.05, 4.44, -19.8]], 0.14, 'snow');
    this.festoon(props, [-4.7, 4.22, -19.55], [4.7, 4.22, -19.55], 0.36, 0.32, true);
    this.lantern(props, 0, 4.18, -19.8, 1.08);
    m.post(props, iron, [0, 4.76, -19.8], 0.025, 0.56, 1, undefined, 'metal');

    // 2. Snow-dusted rustic wooden fences lining the street entry
    const fenceSpans: Array<[number, number, number, number]> = [
      [-4.9, -20.5, -5.6, -24.8],
      [4.9, -20.5, 5.6, -23.6],
      [-7.2, -34.0, -9.8, -35.8],
      [7.4, -33.2, 9.8, -36.5],
    ];
    for (const [x0, z0, x1, z1] of fenceSpans) {
      const steps = 4;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const fx = x0 + (x1 - x0) * t;
        const fz = z0 + (z1 - z0) * t;
        m.post(props, wood, [fx, 0.52, fz], 0.085, 1.04, 0.88, undefined, 'wood');
        m.ball(props, snow, [fx, 1.06, fz], [0.12, 0.075, 0.12], undefined, 'snow');
      }
      for (const ry of [0.42, 0.84]) {
        m.rod(props, oak, [x0, ry, z0], [x1, ry, z1], 0.048, 1, 'wood');
      }
      this.festoon(props, [x0, 0.90, z0], [x1, 0.90, z1], 0.16, 0.38, true);
    }

    // 3. Three carved alpine wooden benches facing the Christmas tree
    const benches: Array<[number, number, number]> = [
      [6.4, -37.2, -2.18],
      [-5.9, -36.2, 2.28],
      [5.8, -47.6, -0.92],
    ];
    for (const [bx, bz, byaw] of benches) {
      const b = group(props, 'AlpineBench', bx, 0, bz, byaw);
      for (const sx of [-0.72, 0.72]) {
        m.block(b, dark, [sx, 0.23, 0], [0.11, 0.46, 0.54], undefined, true, 'wood');
        m.rod(b, dark, [sx, 0.42, -0.22], [sx, 0.92, -0.34], 0.052, 0.9, 'wood');
      }
      for (const sz of [-0.14, 0.04, 0.22]) {
        m.block(b, oak, [0, 0.46, sz], [1.72, 0.07, 0.14], undefined, true, 'wood');
      }
      m.block(b, snow, [0, 0.505, -0.10], [1.52, 0.045, 0.18], undefined, true, 'snow');
      m.block(b, wood, [0, 0.74, -0.30], [1.72, 0.14, 0.07], [0.16, 0, 0], true, 'wood');
      m.block(b, snow, [0, 0.84, -0.31], [1.62, 0.05, 0.09], undefined, true, 'snow');
      this.circleColliders.push({ x: bx, z: bz, radius: 0.72 });
    }

    // 4. Vintage wooden village signpost near the square entrance
    const sp = group(props, 'VillageSignpost', 4.1, 0, -34.0, -0.45);
    m.post(sp, dark, [0, 1.45, 0], 0.095, 2.9, 0.84, undefined, 'wood');
    m.ball(sp, snow, [0, 2.96, 0], [0.14, 0.09, 0.14], undefined, 'snow');
    for (const [sy, srot, col] of [[2.42, 0.2, red], [2.06, Math.PI - 0.3, pine], [1.70, -0.5, gold]] as const) {
      m.block(sp, col, [0.42 * Math.sign(Math.cos(srot)), sy, 0], [0.95, 0.24, 0.06], [0, srot, 0], true, 'wood');
    }
    this.circleColliders.push({ x: 4.1, z: -34.0, radius: 0.32 });

    // 5. Pub corner barrel & crate cluster
    const bc = group(props, 'PubBarrels', -7.5, 0, -25.8);
    for (const [ox, oz, h] of [[0, 0, 0.88], [0.68, 0.18, 0.84], [0.30, -0.58, 0.90]]) {
      m.post(bc, oak, [ox, h * 0.5, oz], 0.30, h, 0.94, undefined, 'wood');
      m.ring(bc, iron, [ox, h * 0.24, oz], 0.295, 0.011, horizontal, 'metal');
      m.ring(bc, iron, [ox, h * 0.76, oz], 0.286, 0.011, horizontal, 'metal');
      m.ball(bc, snow, [ox, h + 0.02, oz], [0.24, 0.06, 0.24], undefined, 'snow');
    }
    this.circleColliders.push({ x: -7.2, z: -25.8, radius: 0.85 });

    // 6. Snow-dusted fairy-lit multi-tier evergreen spruce shrubs (replaces bald green spheres!)
    const shrubs: Array<[number, number, number]> = [
      [-6.8, -24.4, 0.95], [-6.8, -35.6, 1.05], [7.8, -22.9, 0.95], [8.2, -33.2, 1.0],
      [-5.2, -50.6, 1.05], [6.2, -49.8, 1.0], [-1.2, -52.8, 0.92], [1.4, -52.8, 0.92],
    ];
    for (const [sx, sz, sc] of shrubs) {
      const tufts: Array<[number, number, number]> = [[0, 0, 1.0], [0.42, -0.18, 0.72], [-0.36, 0.22, 0.65]];
      for (const [ox, oz, ts] of tufts) {
        const s = sc * ts;
        const tx = sx + ox * sc;
        const tz = sz + oz * sc;
        m.post(props, 0x164a30, [tx, 0.24 * s, tz], 0.56 * s, 0.52 * s, 0.34, undefined, 'solid');
        m.post(props, 0x1e5c3d, [tx, 0.56 * s, tz], 0.42 * s, 0.44 * s, 0.22, undefined, 'solid');
        m.post(props, 0x266e48, [tx, 0.82 * s, tz], 0.28 * s, 0.34 * s, 0.08, undefined, 'solid');
        m.post(props, snow, [tx, 0.93 * s, tz], 0.18 * s, 0.15 * s, 0.16, undefined, 'snow');
      }
      for (let b = 0; b < 5; b++) {
        const a = b * TAU / 5;
        const bx = sx + Math.cos(a) * 0.46 * sc;
        const by = (0.38 + (b % 2) * 0.26) * sc;
        const bz = sz + Math.sin(a) * 0.42 * sc;
        m.bulb(props, [bx, by, bz], 0.025, b % 2 ? amber : cream);
        this.festoonGlowPositions.push(bx, by, bz);
        this.festoonGlowPhases.push(b * 0.23);
      }
    }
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

  public setAllInteriorsVisible(visible: boolean): void {
    for (const interior of this.interiors) interior.visible = visible;
  }

  private sparkMatrix = new THREE.Matrix4();

  public update(dt: number, elapsedTime: number, playerPos?: Vec3): void {
    const t = elapsedTime, step = Math.max(0, dt);
    this.cheer = Math.max(0, this.cheer - step);
    this.workshop = Math.max(0, this.workshop - step);
    this.boost = Math.max(0, this.boost - step);
    this.smoke.update(t);
    this.fireTime.value = t;
    this.twinkleUniforms.uTime.value = t;
    this.sign.rotation.x = 0.108 * Math.sin(t * 1.54);
    this.halo.material.opacity = 0.77 + 0.197 * Math.sin(2.2 * t);
    this.spin = THREE.MathUtils.damp(this.spin, this.boost ? 1.29 : 0.29, 3.7, step);
    this.carousel.rotation.y += step * this.spin;
    this.mounts.forEach((mount, i) => {
      mount.position.y = this.mountBaseY + 0.28 * Math.sin(t * 1.8 + this.carousel.rotation.y * 1.8 + i * TAU / 6);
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
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
        geometries.add(obj.geometry);
        if (Array.isArray(obj.material)) obj.material.forEach((mm) => materials.add(mm));
        else materials.add(obj.material);
      } else if (obj instanceof THREE.Sprite) {
        obj.material.map?.dispose();
        materials.add(obj.material);
      }
    });
    geometries.forEach(g => g.dispose());
    materials.forEach(m => m.dispose());
    for (const tex of this.localTextures) tex.dispose();
    this.localTextures.length = 0;
    this.windowGlowMat = null;
    this.group.clear();
  }
}
