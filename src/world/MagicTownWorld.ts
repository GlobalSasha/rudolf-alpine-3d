import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ObstacleCollider, SurfaceSampler, TrackDefinition, Vec3 } from '../core/Contracts';
import {
  ensureBoxUVs,
  getLeadedWindowTexture,
  getPBRTextureSet,
} from '../render/PBRTextures';
import { ChimneySmoke, LightPools, type LightPool } from '../render/LightPools';
import { LightBeams, type LightBeamSpec } from '../render/LightBeams';
import { sampleLoop } from './LoopPath';

const TAU = Math.PI * 2;
const SNOW = 0xf0f8ff;
const TIMBER = 0x44291e;
const DARK_TIMBER = 0x2d1b19;
const DARK_STONE = 0x525b78;
const WARM_STONE = 0x7b7888;
const COBBLE = 0x67728c;
const SLATE = 0x2f3b5c;
const COPPER = 0x2b5851;
const RED = 0xd42c44;
const BURGUNDY = 0x8e2438;
const GOLD = 0xffc656;
const AMBER = 0xffa63a;
const MINT = 0x4df5e2;
const ROSE = 0xff5a87;
const IVORY = 0xfff0be;
const PINE = 0x165f48;
const LIGHTS = [GOLD, ROSE, MINT, IVORY];

const FACADE_PALETTE = [
  0xc4b49b, // weathered limestone
  0xddcfb4, // parchment
  0xc49563, // ochre
  0xb08079, // stone rose
  0x8293a2, // slate wash
  0xcca875, // honey plaster
  0xa2a3a2, // pewter
];

const ROOF_PALETTE = [0x364442, 0x403544, 0x713238, 0x27483f, 0x754337];
const COAT_PALETTE = [0xd42c44, 0x1f7a5c, 0x2d68b8, 0xd88c28, 0x8f3a7a, 0xc75444, 0x3a8c8c];
const HAT_PALETTE = [RED, GOLD, 0x2c8c68, 0xe85a84, 0x3c78d8];

const pt = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

type SolidBucket = 'stone' | 'timber' | 'roof' | 'stucco' | 'fabric' | 'iron' | 'snow' | 'window';
type Shape = 'box' | 'bulb' | 'ball' | 'cone' | 'neon' | 'smoke' | 'window';

interface Part {
  baseShape: 'box' | 'cone' | 'sphere';
  local: THREE.Matrix4;
  color: number;
  bucket?: SolidBucket;
  pivot?: THREE.Object3D;
}

const SOLID_UV_SCALE: Record<SolidBucket, number> = {
  stone: 0.42,
  timber: 0.55,
  roof: 0.55,
  stucco: 0.5,
  fabric: 0.8,
  iron: 0.65,
  snow: 0.5,
  window: 1.0,
};

const ROOF_SET = new Set<number>([...ROOF_PALETTE, COPPER]);
const FACADE_SET = new Set<number>([...FACADE_PALETTE, 0xc8786e, 0xaa4b5c]);

function classifySolidBucket(color: number, isRoofCone = false): SolidBucket {
  if (color === SNOW) return 'snow';
  if (color === WARM_STONE || color === DARK_STONE || color === COBBLE) return 'stone';
  if (color === TIMBER || color === DARK_TIMBER || color === 0xc88a4b || color === 0xb56b30) return 'timber';
  if (color === SLATE) return isRoofCone ? 'roof' : 'iron';
  if (ROOF_SET.has(color) || (isRoofCone && color === PINE)) return 'roof';
  if (color === RED || color === BURGUNDY) return 'fabric';
  if (FACADE_SET.has(color)) return 'stucco';
  return 'stone';
}

interface GlbSubMesh {
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
  local: THREE.Matrix4;
  tintable: boolean;
}

// Static batches bake transforms into positions in metres. Normalized integers would
// wrap outside [-1, 1], and packed UVs cannot merge with generated Float32 UVs.
// Expand once per template, leaving the shared GLB and moving instances compressed.
function staticTemplate(source: THREE.BufferGeometry, needsUv: boolean): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry().setIndex(source.index);
  for (const key of ['position', 'normal', 'uv']) {
    if (key === 'uv' && !needsUv) continue;
    const attr = source.getAttribute(key);
    if (!attr) continue;
    if (!attr.normalized || key === 'normal') {
      geo.setAttribute(key, attr);
      continue;
    }
    const expanded = new THREE.BufferAttribute(new Float32Array(attr.count * attr.itemSize), attr.itemSize);
    for (let i = 0; i < attr.count; i++) {
      if (key === 'uv') expanded.setXY(i, attr.getX(i), attr.getY(i));
      else expanded.setXYZ(i, attr.getX(i), attr.getY(i), attr.getZ(i));
    }
    geo.setAttribute(key, expanded);
  }
  if (!geo.hasAttribute('normal')) geo.computeVertexNormals();
  if (needsUv && !geo.hasAttribute('uv')) {
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
  }
  return geo;
}

interface GlbInstanceItem {
  local: THREE.Matrix4;
  tint?: number;
  pivot?: THREE.Object3D;
}

interface Batch {
  mesh: THREE.Mesh;
  start: number;
  span: number;
  moving: { index: number; local: THREE.Matrix4; pivot: THREE.Object3D }[];
}

interface LocalFrame {
  origin: THREE.Vector3;
  yaw: number;
  q: THREE.Quaternion;
}

const HOUSE_ASSETS = Array.from(
  { length: 24 },
  (_, i) => `House_${String(i).padStart(2, '0')}`,
);

const SPRUCE_ASSETS = ['Spruce_Tall', 'Spruce_Wide', 'Fir_Silver', 'Pine_Swiss'] as const;

/**
 * «Звёздный Альпбург» — High-altitude fairytale mountain castle cascading through
 * intimate, richly detailed winding Alpine streets, breathtaking cliffside overlooks,
 * a broken stone bridge jump over horse-drawn carriages, a bustling Christmas market
 * with animated pretzel/mulled-wine vendors, a 31m Golden Loop-the-Loop, a clockwork
 * archway jump, and a wide unobstructed Grand Christmas Celebration Square.
 * Uses GPU-instanced sculpted Blender GLB architecture & Alpine conifers (zero PointLights)
 * for high visual detail at 60–120 FPS.
 */
export class MagicTownWorld {
  readonly root = new THREE.Group();
  private readonly boxGeo = new THREE.BoxGeometry();
  private readonly globe = new THREE.SphereGeometry(1, 8, 6);
  private readonly coneGeo = new THREE.ConeGeometry(1, 1, 10);
  private readonly solid = new THREE.MeshStandardMaterial({ roughness: 0.78, metalness: 0.06 });
  private readonly solidMats: Record<SolidBucket, THREE.MeshStandardMaterial>;
  private readonly light = new THREE.MeshBasicMaterial({ toneMapped: false });
  private readonly haze = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
  });
  private readonly blocks = new Map<number, Map<Shape, Part[]>>();
  private readonly glbLibrary = new Map<string, GlbSubMesh[]>();
  private readonly glbBlocks = new Map<number, Map<GlbSubMesh, GlbInstanceItem[]>>();
  private readonly ownedGeos: THREE.BufferGeometry[] = [];
  private readonly ownedMats: THREE.Material[] = [];
  private readonly batches: Batch[] = [];
  private readonly poolLocations: LightPool[] = [];
  private readonly lightPools: LightPools;
  private readonly beamSpecs: LightBeamSpec[] = [];
  public readonly beams: LightBeams;
  private readonly chimneyOrigins: THREE.Vector3[] = [];
  private readonly smoke: ChimneySmoke;
  private readonly flues = new Map<string, THREE.Vector3>();
  private readonly extraColliders: ObstacleCollider[] = [];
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
    townGlb: THREE.Group | null = null,
    spruceGlb: THREE.Group | null = null,
    private readonly mobileLite = false,
    finishBeams: LightBeamSpec[] = [],
  ) {
    this.root.name = 'Звёздный Альпбург';
    const iz = track.iceZones[0] ?? { zStart: 735, zEnd: 845 };
    this.iceZoneStart = iz.zStart;
    this.iceZoneEnd = iz.zEnd;
    this.iceCenterZ = (iz.zStart + iz.zEnd) * 0.5;

    const stonePbr = getPBRTextureSet('ashlarBrick');
    const woodPbr = getPBRTextureSet('woodLog');
    const roofPbr = getPBRTextureSet('roofShingle');
    const plasterPbr = getPBRTextureSet('plasterWall');
    const fabricPbr = getPBRTextureSet('wovenFabric');
    const winTex = getLeadedWindowTexture();

    this.solidMats = {
      stone: new THREE.MeshStandardMaterial({
        map: stonePbr.map,
        normalMap: stonePbr.normalMap,
        roughnessMap: stonePbr.roughnessMap,
        normalScale: new THREE.Vector2(1.35, 1.35),
        roughness: 0.88,
        metalness: 0.04,
        vertexColors: true,
      }),
      timber: new THREE.MeshStandardMaterial({
        map: woodPbr.map,
        normalMap: woodPbr.normalMap,
        roughnessMap: woodPbr.roughnessMap,
        normalScale: new THREE.Vector2(0.9, 0.9),
        roughness: 0.84,
        metalness: 0.04,
        vertexColors: true,
      }),
      roof: new THREE.MeshStandardMaterial({
        map: roofPbr.map,
        normalMap: roofPbr.normalMap,
        roughnessMap: roofPbr.roughnessMap,
        normalScale: new THREE.Vector2(1.25, 1.25),
        roughness: 0.72,
        metalness: 0.08,
        vertexColors: true,
      }),
      stucco: new THREE.MeshStandardMaterial({
        map: plasterPbr.map,
        normalMap: plasterPbr.normalMap,
        roughnessMap: plasterPbr.roughnessMap,
        normalScale: new THREE.Vector2(0.65, 0.65),
        roughness: 0.86,
        metalness: 0.02,
        vertexColors: true,
      }),
      fabric: new THREE.MeshStandardMaterial({
        map: fabricPbr.map,
        normalMap: fabricPbr.normalMap,
        roughnessMap: fabricPbr.roughnessMap,
        normalScale: new THREE.Vector2(0.75, 0.75),
        roughness: 0.82,
        metalness: 0.03,
        vertexColors: true,
      }),
      iron: new THREE.MeshStandardMaterial({
        roughness: 0.42,
        metalness: 0.78,
        vertexColors: true,
      }),
      snow: new THREE.MeshStandardMaterial({
        roughness: 0.74,
        metalness: 0.02,
        vertexColors: true,
      }),
      window: new THREE.MeshStandardMaterial({
        color: 0xffffff,
        ...(winTex ? { map: winTex, emissiveMap: winTex } : {}),
        emissive: new THREE.Color(0xffd178),
        emissiveIntensity: 1.55,
        roughness: 0.22,
        metalness: 0.05,
        vertexColors: true,
      }),
    };

    this.registerGlbTemplates(townGlb, [
      ...HOUSE_ASSETS,
      'Castle_Tower',
      'Market_Pretzel',
      'Market_Gluhwein',
      'Vendor_Pretzel',
      'Vendor_Gluhwein',
      'Villager_Cheer',
      'Horse_Carriage',
      'Grand_ChristmasTree',
      'Street_Lamp',
    ]);
    this.registerGlbTemplates(spruceGlb, [...SPRUCE_ASSETS]);

    this.buildSummitCastle();
    this.buildZigzagStreets();
    this.buildCliffOverlooks();
    this.buildBrokenBridgeJump();
    this.buildOverpassBridges();
    this.buildSteamTrainViaduct();
    this.buildOverheadFuniculars();
    this.buildIcePiazza();
    this.buildChristmasMarketAndFairground();
    this.buildLoopTheLoop();
    this.buildClockArch();
    this.buildStreetLife();
    this.buildChristmasSquare();
    this.compile();
    this.lightPools = new LightPools(this.poolLocations);
    this.smoke = new ChimneySmoke(this.chimneyOrigins);
    const count = Math.min(48, this.beamSpecs.length);
    const specs = Array.from({ length: count }, (_, index) => this.beamSpecs[Math.floor(index * this.beamSpecs.length / count)]);
    specs.push(...finishBeams);
    this.beams = new LightBeams(specs, !this.mobileLite);
    this.root.add(this.lightPools, this.smoke, this.beams);
    this.chimneyOrigins.length = 0;
    this.poolLocations.length = 0;
    this.update(0, { x: 0, y: 0, z: 0 });
  }

  private registerGlbTemplates(root: THREE.Group | null, names: string[]): void {
    if (!root) return;
    root.updateMatrixWorld(true);
    for (const name of names) {
      const node = root.getObjectByName(name);
      if (!node) continue;
      const invNode = node.matrixWorld.clone().invert();
      const subs: GlbSubMesh[] = [];
      node.traverse((child) => {
        if (!(child instanceof THREE.Mesh) || !child.geometry || !child.material) return;
        const mat = Array.isArray(child.material) ? child.material[0] : child.material;
        if (!mat) return;
        const local = invNode.clone().multiply(child.matrixWorld);
        // The clay pots are a single mesh. Undo Meshopt quantization with its node matrix.
        if (mat.name === 'PotClay') {
          const bounds = new THREE.Box3().setFromBufferAttribute(child.geometry.attributes.position)
            .applyMatrix4(local);
          const vent = bounds.getCenter(new THREE.Vector3());
          vent.y = bounds.max.y + 0.24;
          this.flues.set(name, vent);
        }
        const tintable = mat.name === 'WallTint' || mat.name === 'CoatTint';
        subs.push({ geo: child.geometry, mat, local, tintable });
      });
      if (subs.length > 0) this.glbLibrary.set(name, subs);
    }
  }

  private placeGlb(
    assetName: string,
    position: THREE.Vector3,
    yaw: number,
    scale: THREE.Vector3 | number = 1,
    tintHex?: number,
  ): boolean {
    const subs = this.glbLibrary.get(assetName);
    if (!subs || subs.length === 0) return false;

    const sc = typeof scale === 'number' ? pt(scale, scale, scale) : scale;
    let pos = position;
    let rot = new THREE.Quaternion().setFromAxisAngle(pt(0, 1, 0), yaw);
    if (this.frame && !this.parent) {
      pos = position.clone().applyQuaternion(this.frame.q).add(this.frame.origin);
      rot = this.frame.q.clone().multiply(rot);
    }

    const obj = this.transform;
    obj.position.copy(pos);
    obj.quaternion.copy(rot);
    obj.scale.copy(sc);
    obj.updateMatrix();
    const assetMat = obj.matrix.clone();

    const worldZ = this.parent?.position.z ?? pos.z;
    const start = 450 * Math.floor(worldZ / 450);
    if (!this.glbBlocks.has(start)) this.glbBlocks.set(start, new Map());
    const block = this.glbBlocks.get(start)!;

    for (const sub of subs) {
      if (!block.has(sub)) block.set(sub, []);
      block.get(sub)!.push({
        local: assetMat.clone().multiply(sub.local),
        tint: sub.tintable ? tintHex : undefined,
        pivot: this.parent,
      });
    }
    return true;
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
    const wx = cx + lateral * cosY;
    const wz = z - lateral * sinY;
    return pt(wx, this.height(wx, wz) + dy, wz);
  }

  private cliffSideAt(z: number): -1 | 0 | 1 {
    for (const c of this.track.cliffOverlooks ?? []) {
      if (z >= c.zStart - 8 && z <= c.zEnd + 8) return c.side;
    }
    return 0;
  }

  private nearSunkenOrLoop(z: number): boolean {
    for (const t of this.track.clockTowers ?? []) {
      if (z >= t.z - 28 && z <= t.z + 28) return true;
    }
    for (const l of this.track.loops ?? []) {
      if (z >= l.zEntry - 30 && z <= l.zEntry + 30) return true;
    }
    return false;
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
    bucketOverride?: SolidBucket,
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
    const baseShape: Part['baseShape'] =
      shape === 'box' || shape === 'neon' || shape === 'window'
        ? 'box'
        : shape === 'cone'
          ? 'cone'
          : 'sphere';
    const bucket =
      shape === 'window'
        ? 'window'
        : shape === 'box' || shape === 'ball' || shape === 'cone'
          ? (bucketOverride ?? classifySolidBucket(color, shape === 'cone'))
          : undefined;
    block.get(shape)!.push({
      baseShape,
      local: obj.matrix.clone(),
      color,
      bucket,
      pivot: this.parent,
    });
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
    bucketOverride?: SolidBucket,
  ) {
    this.add(
      lit ? 'neon' : 'box',
      color,
      pt(x, y, z),
      pt(w, h, d),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')),
      bucketOverride,
    );
  }

  private stoneBox(
    color: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    rz = 0,
    rx = 0,
    ry = 0,
  ) {
    this.box(color, x, y, z, w, h, d, false, rz, rx, ry, 'stone');
  }

  private ironBox(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    rz = 0,
    rx = 0,
    ry = 0,
  ) {
    this.box(SLATE, x, y, z, w, h, d, false, rz, rx, ry, 'iron');
  }

  private windowPane(
    color: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    ry = 0,
  ) {
    this.add(
      'window',
      color,
      pt(x, y, z),
      pt(w, h, d),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0, 'YXZ')),
      'window',
    );
  }

  /** Sculpted castle arched/framed mullioned window with stone surround, keystone, sill corbels & snow cap. */
  private castleWindow(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    axis: 'x' | 'z',
    dir: 1 | -1,
    tintHex = IVORY,
  ) {
    const outX = axis === 'x' ? dir : 0;
    const outZ = axis === 'z' ? dir : 0;
    const frameW = axis === 'z' ? w + 0.65 : 0.42;
    const frameD = axis === 'x' ? w + 0.65 : 0.42;
    const paneW = axis === 'z' ? w : 0.2;
    const paneD = axis === 'x' ? w : 0.2;
    const mulW = axis === 'z' ? 0.14 : 0.26;
    const mulD = axis === 'x' ? 0.14 : 0.26;
    const sillW = axis === 'z' ? w + 1.05 : 0.72;
    const sillD = axis === 'x' ? w + 1.05 : 0.72;

    // Outer recessed carved stone jamb surround
    this.stoneBox(DARK_STONE, x + outX * 0.08, y, z + outZ * 0.08, frameW, h + 0.65, frameD);
    // Warm leaded-glass window pane (native [0..1] UVs -> crisp mullions + diamond cames + curtains!)
    this.windowPane(tintHex, x + outX * 0.24, y, z + outZ * 0.24, paneW, h, paneD);
    // 3D forged-iron cross mullions
    this.ironBox(x + outX * 0.34, y, z + outZ * 0.34, mulW, h, mulD);
    this.ironBox(x + outX * 0.34, y + h * 0.08, z + outZ * 0.34, axis === 'z' ? w : 0.26, 0.14, axis === 'x' ? w : 0.26);
    // Carved stone keystone lintel crown + snow cushion
    this.stoneBox(WARM_STONE, x + outX * 0.28, y + h * 0.5 + 0.32, z + outZ * 0.28, sillW * 0.94, 0.42, sillD * 0.94);
    this.stoneBox(WARM_STONE, x + outX * 0.38, y + h * 0.5 + 0.44, z + outZ * 0.38, axis === 'z' ? 0.56 : 0.52, 0.62, axis === 'x' ? 0.56 : 0.52);
    this.box(SNOW, x + outX * 0.32, y + h * 0.5 + 0.60, z + outZ * 0.32, sillW * 0.96, 0.2, sillD * 0.96);
    // Projecting stone sill + twin corbel brackets + snow cap
    this.stoneBox(WARM_STONE, x + outX * 0.30, y - h * 0.5 - 0.3, z + outZ * 0.30, sillW, 0.34, sillD);
    this.box(SNOW, x + outX * 0.36, y - h * 0.5 - 0.08, z + outZ * 0.36, sillW * 0.96, 0.16, sillD * 0.96);
    for (const s of [-1, 1]) {
      const off = s * (w * 0.34);
      this.stoneBox(
        DARK_STONE,
        x + (axis === 'z' ? off : outX * 0.24),
        y - h * 0.5 - 0.64,
        z + (axis === 'x' ? off : outZ * 0.24),
        0.34,
        0.46,
        0.34,
      );
    }
  }

  /** Hanging woven crimson & gold heraldic castle banner with forged rod and swallowtail tip. */
  private heraldicBanner(x: number, y: number, z: number, width: number, height: number, axis: 'x' | 'z', dir: 1 | -1) {
    const outX = axis === 'x' ? dir : 0;
    const outZ = axis === 'z' ? dir : 0;
    const spanW = axis === 'z' ? width : 0.16;
    const spanD = axis === 'x' ? width : 0.16;
    // Iron mounting crossbar + golden end finials
    this.ironBox(x + outX * 0.18, y + height * 0.5 + 0.1, z + outZ * 0.18, axis === 'z' ? width + 0.6 : 0.22, 0.18, axis === 'x' ? width + 0.6 : 0.22);
    for (const s of [-1, 1]) {
      const fo = s * (width * 0.5 + 0.36);
      this.ball(GOLD, x + outX * 0.18 + (axis === 'z' ? fo : 0), y + height * 0.5 + 0.1, z + outZ * 0.18 + (axis === 'x' ? fo : 0), 0.18);
    }
    // Woven crimson cloth body + tapered swallowtail bottom points
    this.box(RED, x + outX * 0.16, y, z + outZ * 0.16, spanW, height, spanD, false, 0, 0, 0, 'fabric');
    for (const s of [-1, 1]) {
      const off = s * width * 0.28;
      this.box(
        BURGUNDY,
        x + outX * 0.16 + (axis === 'z' ? off : 0),
        y - height * 0.5 - 0.38,
        z + outZ * 0.16 + (axis === 'x' ? off : 0),
        axis === 'z' ? width * 0.42 : 0.14,
        0.78,
        axis === 'x' ? width * 0.42 : 0.14,
        false,
        0,
        0,
        0,
        'fabric',
      );
    }
    // Golden center stripe + radiant emblem
    this.box(GOLD, x + outX * 0.26, y + 0.1, z + outZ * 0.26, axis === 'z' ? 0.26 : 0.08, height - 0.3, axis === 'x' ? 0.26 : 0.08, true);
    this.ball(GOLD, x + outX * 0.28, y + height * 0.12, z + outZ * 0.28, width * 0.22);
  }

  /** Forged wrought-iron alpine wall lantern sconce with bracket, glass cage, glowing core & snowy hood. */
  private forgedWallLantern(x: number, y: number, z: number, axis: 'x' | 'z', dir: 1 | -1, deckY?: number) {
    const outX = axis === 'x' ? dir : 0;
    const outZ = axis === 'z' ? dir : 0;
    // Wall backplate & curved wrought-iron arm
    this.ironBox(x + outX * 0.08, y, z + outZ * 0.08, axis === 'z' ? 0.42 : 0.14, 0.85, axis === 'x' ? 0.42 : 0.14);
    this.ironBox(x + outX * 0.45, y + 0.25, z + outZ * 0.45, axis === 'x' ? 0.85 : 0.14, 0.14, axis === 'z' ? 0.85 : 0.14);
    const lx = x + outX * 0.82;
    const lz = z + outZ * 0.82;
    if (deckY === undefined) {
      this.addSnowPool(lx, lz, 3.25);
    } else {
      this.addLowerStreetPool(lx, lz, deckY);
    }
    // Cage base + glowing warm glass + iron corner mullions + peaked hood + snow cap
    this.ironBox(lx, y - 0.62, lz, 0.56, 0.12, 0.56);
    this.box(GOLD, lx, y - 0.18, lz, 0.48, 0.78, 0.48, true);
    for (const cx of [-0.25, 0.25]) {
      for (const cz of [-0.25, 0.25]) {
        this.ironBox(lx + cx, y - 0.18, lz + cz, 0.06, 0.82, 0.06);
      }
    }
    this.cone(SLATE, lx, y + 0.36, lz, 0.56, 0.38);
    this.cone(SNOW, lx, y + 0.48, lz, 0.42, 0.22);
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
      const staticBuckets = new Map<SolidBucket, THREE.BufferGeometry[]>();

      for (const [shape, parts] of block) {
        const isTexturedSolid = shape === 'box' || shape === 'ball' || shape === 'cone' || shape === 'window';
        const dynamicParts: Part[] = [];

        if (isTexturedSolid) {
          for (const part of parts) {
            if (part.pivot) {
              dynamicParts.push(part);
              continue;
            }
            const bucket = part.bucket ?? classifySolidBucket(part.color, part.baseShape === 'cone');
            const srcGeo =
              part.baseShape === 'box'
                ? this.boxGeo
                : part.baseShape === 'cone'
                  ? this.coneGeo
                  : this.globe;
            const g = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
            g.applyMatrix4(part.local);
            if (!g.getAttribute('normal')) g.computeVertexNormals();
            const posAttr = g.getAttribute('position');
            if (!posAttr) {
              g.dispose();
              continue;
            }
            if (bucket !== 'window') {
              // World-scale triplanar UVs AFTER applyMatrix4 -> razor-sharp uniform masonry/wood/shingle!
              ensureBoxUVs(g, SOLID_UV_SCALE[bucket], true);
            }
            color.setHex(bucket === 'window' ? 0xffffff : part.color);
            const cols = new Float32Array(posAttr.count * 3);
            for (let k = 0; k < posAttr.count; k++) {
              cols[k * 3] = color.r;
              cols[k * 3 + 1] = color.g;
              cols[k * 3 + 2] = color.b;
            }
            g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
            for (const key of Object.keys(g.attributes)) {
              if (key !== 'position' && key !== 'normal' && key !== 'uv' && key !== 'color') {
                g.deleteAttribute(key);
              }
            }
            let list = staticBuckets.get(bucket);
            if (!list) {
              list = [];
              staticBuckets.set(bucket, list);
            }
            list.push(g);
          }
        } else {
          for (const part of parts) dynamicParts.push(part);
        }

        if (dynamicParts.length > 0) {
          const geometry =
            shape === 'box' || shape === 'neon' || shape === 'window'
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
          const mesh = new THREE.InstancedMesh(geometry, material, dynamicParts.length);
          const moving: Batch['moving'] = [];
          dynamicParts.forEach(({ local, color: hex, pivot }, index) => {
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
          this.batches.push({ mesh, start, span: 220, moving });
        }
      }

      // Emit merged static PBR architecture chunks (1 draw call per material per 220m zone!)
      for (const [bucket, geos] of staticBuckets) {
        if (geos.length === 0) continue;
        const merged = mergeGeometries(geos, false);
        for (const g of geos) g.dispose();
        if (!merged) continue;
        this.ownedGeos.push(merged);
        const mesh = new THREE.Mesh(merged, this.solidMats[bucket]);
        mesh.castShadow = bucket !== 'window' && bucket !== 'snow';
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        this.root.add(mesh);
        this.batches.push({ mesh, start, span: 220, moving: [] });
      }
    }
    this.blocks.clear();

    // Compile GLB assets:
    //  - Static meshes (all 24 house styles, towers, stalls, lamps)
    //    are merged by material per 450m chunk -> ~25 draw calls total even with 24 distinct styles!
    //  - Actors and wind-animated trees use GPU InstancedMesh to retain local coordinates.
    const tintedMats = new Map<THREE.Material, THREE.Material>();
    const getTintedMat = (base: THREE.Material) => {
      let cloned = tintedMats.get(base);
      if (!cloned) {
        cloned = base.clone();
        (cloned as THREE.MeshStandardMaterial).vertexColors = true;
        this.ownedMats.push(cloned);
        tintedMats.set(base, cloned);
      }
      return cloned;
    };

    for (const [start, block] of this.glbBlocks) {
      const staticByMat = new Map<THREE.Material, { geos: THREE.BufferGeometry[]; castShadow: boolean }>();

      for (const [sub, items] of block) {
        const staticItems: GlbInstanceItem[] = [];
        const instancedItems: GlbInstanceItem[] = [];
        for (const it of items) {
          // Baking the downhill elevation into position.y would erase the wind's root mask.
          if (it.pivot || sub.mat.userData.__treeWindApplied) instancedItems.push(it);
          else staticItems.push(it);
        }

        if (staticItems.length > 0) {
          const matKey = sub.tintable ? getTintedMat(sub.mat) : sub.mat;
          const stdMat = sub.mat as THREE.MeshStandardMaterial;
          const needsUv = Boolean(stdMat.map || stdMat.normalMap || stdMat.roughnessMap || stdMat.metalnessMap);
          let bucket = staticByMat.get(matKey);
          if (!bucket) {
            bucket = {
              geos: [],
              castShadow: sub.mat.name !== 'WindowGold' && sub.mat.name !== 'WindowIvory',
            };
            staticByMat.set(matKey, bucket);
          }

          const template = staticTemplate(sub.geo, needsUv);
          for (const { local, tint } of staticItems) {
            const g = template.index ? template.toNonIndexed() : template.clone();
            g.applyMatrix4(local);
            const posAttr = g.getAttribute('position');
            if (sub.tintable) {
              color.setHex(tint ?? 0xf2e8dc);
              const cols = new Float32Array(posAttr.count * 3);
              for (let k = 0; k < posAttr.count; k++) {
                cols[k * 3] = color.r;
                cols[k * 3 + 1] = color.g;
                cols[k * 3 + 2] = color.b;
              }
              g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
            }
            bucket.geos.push(g);
          }
        }

        if (instancedItems.length > 0) {
          const mesh = new THREE.InstancedMesh(sub.geo, sub.mat, instancedItems.length);
          const moving: Batch['moving'] = [];
          let hasTint = false;
          instancedItems.forEach(({ local, tint, pivot }, index) => {
            if (pivot) moving.push({ index, local, pivot });
            mesh.setMatrixAt(index, pivot ? this.matrix.multiplyMatrices(pivot.matrix, local) : local);
            if (sub.tintable) {
              hasTint = true;
              mesh.setColorAt(index, color.setHex(tint ?? 0xf2e8dc));
            }
          });
          if (hasTint && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
          if (moving.length) mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          mesh.castShadow = !sub.mat.userData.__treeWindFrond && sub.mat.name !== 'WindowGold' && sub.mat.name !== 'WindowIvory';
          mesh.receiveShadow = true;
          mesh.frustumCulled = false;
          this.root.add(mesh);
          this.batches.push({ mesh, start, span: 450, moving });
        }
      }

      for (const [mat, { geos, castShadow }] of staticByMat) {
        const merged = mergeGeometries(geos, false);
        for (const g of geos) g.dispose();
        if (!merged) continue;
        this.ownedGeos.push(merged);
        const mesh = new THREE.Mesh(merged, mat);
        mesh.castShadow = castShadow;
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        this.root.add(mesh);
        this.batches.push({ mesh, start, span: 450, moving: [] });
      }
    }
    this.glbBlocks.clear();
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

  update(dt: number, rider: Vec3, strength = 0.95): boolean {
    this.time += dt;
    this.smoke.update(this.time);
    this.beams.update(this.time, strength);
    this.cooldown = Math.max(0, this.cooldown - dt);
    for (const actor of this.actors) {
      if (actor.z < rider.z - 260 || actor.z > rider.z + 640) continue;
      actor.animate(this.time);
      actor.pivot.updateMatrix();
    }
    for (const { mesh, start, span, moving } of this.batches) {
      mesh.visible = start + span > rider.z - 90 && start < rider.z + 520;
      if (!mesh.visible || !moving.length || !(mesh instanceof THREE.InstancedMesh)) continue;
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
    this.lightPools.dispose();
    this.beams.dispose();
    this.smoke.dispose();
    this.root.removeFromParent();
    this.root.clear();
    for (const { mesh } of this.batches) {
      if (mesh instanceof THREE.InstancedMesh) mesh.dispose();
    }
    for (const g of this.ownedGeos) g.dispose();
    for (const m of this.ownedMats) m.dispose();
    for (const res of [
      this.boxGeo,
      this.globe,
      this.coneGeo,
      this.solid,
      this.light,
      this.haze,
      ...Object.values(this.solidMats),
    ]) {
      res.dispose();
    }
    this.ownedGeos.length = this.ownedMats.length = 0;
    this.actors.length = this.batches.length = this.skaters.length = 0;
  }

  // ---------------------------------------------------------------------------
  // Shared Characters & Props: Villagers, Vendors, Horse-Drawn Carriages, Trees
  // ---------------------------------------------------------------------------

  private buildVillagerParts(coat: number, hat: number, armsUp = false, holdingGift = false) {
    if (this.placeGlb('Villager_Cheer', pt(0, 0, 0), 0, 1.0, coat)) return;
    this.box(TIMBER, -0.15, 0.24, 0, 0.16, 0.48, 0.22);
    this.box(TIMBER, 0.15, 0.24, 0, 0.16, 0.48, 0.22);
    this.cone(coat, 0, 0.92, 0, 0.42, 0.96);
    this.ball(SNOW, 0, 0.52, 0, 0.44, false, 0.11, 0.44);
    this.ball(hat === RED ? GOLD : RED, 0, 1.32, 0, 0.26, false, 0.1, 0.26);
    this.ball(0xf9d5b8, 0, 1.54, 0, 0.23, false);
    this.cone(hat, 0, 1.9, 0, 0.25, 0.5);
    this.ball(SNOW, 0, 1.69, 0, 0.26, false, 0.08, 0.26);
    this.ball(SNOW, 0, 2.16, 0, 0.1, false);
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

  /** Cozy market vendor standing behind pretzel / Glühwein counter waving a pretzel or ladle! */
  private buildVendorParts(coat: number, hat: number, sellsPretzels: boolean) {
    if (this.placeGlb(sellsPretzels ? 'Vendor_Pretzel' : 'Vendor_Gluhwein', pt(0, 0, 0), 0, 1.0)) return;
    // Torso + warm white shopkeeper apron
    this.cone(coat, 0, 0.96, 0, 0.46, 1.08);
    this.box(SNOW, 0, 0.88, 0.26, 0.5, 0.86, 0.18);
    this.ball(RED, 0, 1.42, 0, 0.29, false, 0.11, 0.29);
    // Friendly smiling face + rosy cheeks + knit alpine cap
    this.ball(0xf9d5b8, 0, 1.68, 0, 0.26, false);
    this.ball(ROSE, -0.14, 1.64, 0.21, 0.055, false);
    this.ball(ROSE, 0.14, 1.64, 0.21, 0.055, false);
    this.cone(hat, 0, 2.06, 0, 0.29, 0.54);
    this.ball(SNOW, 0, 1.84, 0, 0.3, false, 0.09, 0.3);
    this.ball(SNOW, 0, 2.34, 0, 0.12, false);
    // Left arm welcoming on counter, right arm raised holding a golden pretzel or steaming mug!
    this.box(coat, -0.44, 1.16, 0.18, 0.17, 0.54, 0.17, false, -0.55);
    this.box(coat, 0.44, 1.54, 0.16, 0.17, 0.56, 0.17, false, 2.25);
    this.ball(SNOW, 0.62, 1.78, 0.24, 0.11, false);
    if (sellsPretzels) {
      // Golden pretzel held high
      this.ball(0xd98a2b, 0.66, 2.0, 0.28, 0.22, false, 0.18, 0.08);
      this.ball(GOLD, 0.66, 2.0, 0.33, 0.08, true);
    } else {
      // Steaming mug of Glühwein
      this.box(BURGUNDY, 0.65, 1.96, 0.28, 0.2, 0.26, 0.2);
      this.ball(IVORY, 0.65, 2.15, 0.28, 0.1);
    }
  }

  /** Sculpted horse-drawn winter Alpine carriage / sleigh (faces +X along cross-street!) */
  private buildHorseCarriageParts(horseColor: number, coachColor: number) {
    if (this.placeGlb('Horse_Carriage', pt(0, 0, 0), 0, 1.0)) return;
    // 1. Twin trotting horses leading the carriage along +X
    for (const hz of [-0.72, 0.72]) {
      // Horse torso, chest, arched neck & sculpted head
      this.ball(horseColor, 3.1, 1.38, hz, 0.92, false, 0.52, 0.42);
      this.box(horseColor, 3.88, 1.78, hz, 0.44, 0.85, 0.34, false, -0.35);
      this.ball(horseColor, 4.26, 2.12, hz, 0.38, false, 0.24, 0.24);
      // Mane, tail, festive red bridle & sleigh-bell collar
      this.box(DARK_TIMBER, 3.66, 1.92, hz, 0.18, 0.72, 0.12, false, -0.35);
      this.box(DARK_TIMBER, 2.18, 1.18, hz, 0.22, 0.76, 0.16, false, 0.42);
      this.box(RED, 3.62, 1.48, hz, 0.24, 0.62, 0.54);
      this.ball(GOLD, 3.72, 1.38, hz, 0.14);
      // 4 sturdy legs in mid-trot stance
      this.box(horseColor, 3.62, 0.62, hz - 0.16, 0.18, 1.1, 0.18, false, 0.28);
      this.box(horseColor, 3.62, 0.62, hz + 0.16, 0.18, 1.1, 0.18, false, -0.22);
      this.box(horseColor, 2.55, 0.62, hz - 0.16, 0.18, 1.1, 0.18, false, -0.26);
      this.box(horseColor, 2.55, 0.62, hz + 0.16, 0.18, 1.1, 0.18, false, 0.24);
      // Wooden harness shaft connecting horse to carriage
      this.box(TIMBER, 1.55, 1.15, hz, 2.8, 0.12, 0.12);
    }

    // 2. Covered Victorian / Alpine Winter Coach with warm glowing windows & golden runners
    this.box(coachColor, -1.1, 1.75, 0, 3.8, 2.1, 2.2);
    this.box(TIMBER, -1.1, 0.68, 0, 4.1, 0.36, 2.35);
    this.box(GOLD, -1.1, 2.88, 0, 4.15, 0.22, 2.45, true);
    this.ball(SNOW, -1.1, 3.08, 0, 2.05, false, 0.26, 1.2);
    // Warm glowing coach side windows & twin front carriage lanterns
    for (const sz of [-1.14, 1.14]) {
      this.box(GOLD, -1.75, 1.92, sz, 1.05, 0.95, 0.1, true);
      this.box(IVORY, -0.42, 1.92, sz, 1.05, 0.95, 0.1, true);
      this.ball(AMBER, 0.95, 2.25, sz * 0.92, 0.24);
      // Twin golden sleigh runners / carriage wheels
      this.box(GOLD, -1.0, 0.18, sz * 0.96, 4.8, 0.22, 0.16, true);
      this.ball(TIMBER, 0.1, 0.56, sz * 1.02, 0.56, false, 0.56, 0.14);
      this.ball(TIMBER, -2.3, 0.64, sz * 1.02, 0.64, false, 0.64, 0.14);
    }
    // Coachman seated at front bench with festive red hat
    this.cone(DARK_STONE, 1.05, 1.95, 0, 0.36, 0.85);
    this.ball(0xf9d5b8, 1.05, 2.52, 0, 0.22, false);
    this.cone(RED, 1.05, 2.86, 0, 0.25, 0.44);
    this.ball(SNOW, 1.05, 3.1, 0, 0.09, false);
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

  private snowPine(x: number, z: number, scale = 1, festive = false, yOverride?: number) {
    const y = yOverride ?? this.height(x, z);
    if (z >= 14 && z <= this.track.length - 8) {
      const c = this.surface.sampleSurface(0, z);
      const dist = Math.abs(x - c.centerX);
      if (dist <= c.trackHalfWidth + 20) {
        const rawRadius = Math.min(1.25, Math.max(0.45, 0.48 * scale));
        if (dist - rawRadius >= c.trackHalfWidth + 1.2) {
          this.extraColliders.push({
            id: `${this.track.id}-town-pine-${this.extraColliders.length}`,
            kind: 'tree',
            x,
            y,
            z,
            radius: rawRadius,
            height: Math.max(4.5, 6.4 * scale),
          });
        }
      }
    }
    const assetIdx = Math.abs(Math.round(x * 7 + z * 13)) % SPRUCE_ASSETS.length;
    const assetName = SPRUCE_ASSETS[assetIdx]!;
    const yaw = ((x * 0.37 + z * 0.19) % TAU);
    if (this.placeGlb(assetName, pt(x, y - 0.15, z), yaw, scale * 1.12)) {
      if (festive) {
        // Tuck shimmering holiday bulbs snugly onto sculpted Alpine spruce boughs
        for (let t = 0; t < 4; t++) {
          const r = (1.85 - t * 0.38) * scale;
          const ty = y + (2.4 + t * 1.95) * scale;
          for (let b = 0; b < 5; b++) {
            const a = (b * TAU) / 5 + t * 0.65;
            this.ball(LIGHTS[(b + t) % 4], x + Math.cos(a) * r, ty, z + Math.sin(a) * r, 0.16 * scale);
          }
        }
      }
      return;
    }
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

  private addSnowPool(x: number, z: number, radius: number): void {
    const point = pt(x, 0, z);
    if (this.frame) point.applyQuaternion(this.frame.q).add(this.frame.origin);
    const { height, normal } = this.surface.sampleSurface(point.x, point.z);
    this.poolLocations.push({ x: point.x, y: height + 0.055, z: point.z, normal, radius });
  }

  private lampAt(p: THREE.Vector3, candyCane = false, faceYaw = 0) {
    this.addSnowPool(p.x, p.z, 3.8);
    if (!this.mobileLite) {
      const source = p.clone();
      source.y += 4.4;
      if (this.frame) source.applyQuaternion(this.frame.q).add(this.frame.origin);
      this.beamSpecs.push({ x: source.x, y: source.y, z: source.z, height: 4.6, bottomRadius: 2 });
    }
    if (!candyCane && this.placeGlb('Street_Lamp', p, faceYaw, 1.05)) return;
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
    const w = this.halfWidth(z) + 1.8;
    const left = this.streetPos(z, -w, heightAbove);
    const right = this.streetPos(z, w, heightAbove);
    for (const pole of [left, right]) {
      this.box(SLATE, pole.x, pole.y - heightAbove * 0.5, pole.z, 0.32, heightAbove + 2.5, 0.32);
      this.ball(GOLD, pole.x, pole.y + 0.55, pole.z, 0.34);
    }
    let prev = left.clone();
    const segs = 20;
    for (let i = 1; i <= segs; i++) {
      const t = i / segs;
      const sag = Math.sin(t * Math.PI) * 2.1;
      const cur = left.clone().lerp(right, t);
      cur.y -= sag;
      this.beam(TIMBER, prev, cur, 0.08);
      this.ball(LIGHTS[i % 4], cur.x, cur.y - 0.18, cur.z, 0.22, true, 0.28);
      if (i % 5 === 0 && i < segs) this.star(cur.x, cur.y - 0.85, cur.z, 0.55);
      prev = cur;
    }
  }

  private gothicTower(
    lx: number,
    ly: number,
    lz: number,
    radius: number,
    shaftH: number,
    spireH: number,
    roofCol = SLATE,
  ) {
    const sx = radius / 3.35;
    const sy = (shaftH + spireH) / 34.5;
    if (this.placeGlb('Castle_Tower', pt(lx, ly, lz), (lx + lz) * 0.25, pt(sx, sy, sx))) return;
    this.box(DARK_STONE, lx, ly - 9, lz, radius * 2.1, 20, radius * 2.1);
    this.box(WARM_STONE, lx, ly + shaftH * 0.5, lz, radius * 1.85, shaftH, radius * 1.85);
    this.box(DARK_STONE, lx, ly + shaftH + 0.6, lz, radius * 2.15, 1.3, radius * 2.15);
    this.box(SNOW, lx, ly + shaftH + 1.35, lz, radius * 2.2, 0.36, radius * 2.2);
    this.cone(roofCol, lx, ly + shaftH + 1.2 + spireH * 0.5, lz, radius * 1.55, spireH);
    this.cone(SNOW, lx, ly + shaftH + 1.8 + spireH * 0.56, lz, radius * 1.22, spireH * 0.72);
    this.box(GOLD, lx, ly + shaftH + 1.4 + spireH + 1.2, lz, 0.25, 2.8, 0.25, true);
    this.ball(IVORY, lx, ly + shaftH + 1.4 + spireH + 2.7, lz, 0.45);
    const rows = Math.max(2, Math.floor(shaftH / 6.2));
    for (let r = 0; r < rows; r++) {
      const wy = ly + 4.2 + (r * (shaftH - 6.5)) / Math.max(1, rows - 1);
      for (const s of [-1, 1]) {
        this.box(GOLD, lx + s * (radius * 0.94), wy, lz, 0.16, 2.6, 1.3, true);
        this.box(GOLD, lx, wy, lz + s * (radius * 0.94), 1.3, 2.6, 0.16, true);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Zone 1: Summit Fairytale Castle Citadel & Portcullis Gate (z = -55..130m)
  // ---------------------------------------------------------------------------

  private buildSummitCastle() {
    const origin = this.streetPos(0, 0, 0);
    const yaw0 = this.streetYaw(0);

    this.withFrame(origin, yaw0, () => {
      // Main Rear Keep behind start line (ashlar brickwork, buttresses, stringcourses, leaded windows)
      this.stoneBox(WARM_STONE, 0, 12, -32, 34, 30, 18);
      this.stoneBox(DARK_STONE, 0, 0.8, -32, 35.6, 8, 19.6);
      this.stoneBox(DARK_STONE, 0, 28, -32, 36, 2.2, 20);
      this.box(SNOW, 0, 29.4, -32, 36.5, 0.7, 20.5);
      for (let i = -3; i <= 3; i++) {
        this.castleWindow(i * 4.4, 16.5, -22.9, 2.0, 4.4, 'z', 1, GOLD);
        this.castleWindow(i * 4.4, 8.8, -22.9, 2.0, 3.6, 'z', 1, IVORY);
      }
      this.gothicTower(0, 18, -34, 5.2, 22, 24);
      this.gothicTower(-14, 14, -29, 3.8, 18, 17, COPPER);
      this.gothicTower(14, 14, -29, 3.8, 18, 17, COPPER);
      this.gothicTower(-22, 6, -12, 4.2, 20, 16);
      this.gothicTower(22, 6, -12, 4.2, 20, 16);

      // Flanking Castle Courtyard Curtain Walls (direct hero framing at z=0..34m!)
      for (const s of [-1, 1]) {
        const dir = -s as 1 | -1; // faces inward toward courtyard center x=0
        const innerFaceX = s * 15.0;

        // Heavy battered stone plinth + main ashlar curtain wall + cornice moldings
        this.stoneBox(DARK_STONE, s * 20, -1.2, 16, 11.4, 9.2, 35.6);
        this.stoneBox(WARM_STONE, s * 20, 7.6, 16, 10.0, 16.2, 34.0);
        // Horizontal carved stone stringcourse belt moldings + snow trim
        this.stoneBox(DARK_STONE, s * 19.8, 3.6, 16, 10.9, 0.55, 34.8);
        this.box(SNOW, innerFaceX + dir * 0.42, 3.98, 16, 0.45, 0.2, 34.6);
        this.stoneBox(DARK_STONE, s * 19.8, 14.8, 16, 11.0, 0.65, 35.0);

        // Projecting stone corbels supporting overhanging slate-shingle parapet roof!
        for (let bz = 1; bz <= 31; bz += 4.2) {
          this.stoneBox(DARK_STONE, innerFaceX + dir * 0.35, 14.1, bz, 0.85, 0.9, 0.55);
        }
        this.box(SLATE, s * 19.9, 16.7, 16, 11.8, 3.4, 35.4, false, 0, 0, 0, 'roof');
        this.box(SNOW, s * 19.9, 18.6, 16, 12.1, 0.72, 35.8);

        // 5 projecting stone buttress pilasters along each courtyard wall
        for (const bz of [2, 10, 18, 26, 34]) {
          this.stoneBox(DARK_STONE, innerFaceX + dir * 0.48, 6.8, bz, 1.35, 14.6, 1.55);
          this.stoneBox(WARM_STONE, innerFaceX + dir * 0.58, 14.3, bz, 1.48, 0.45, 1.72);
          this.box(SNOW, innerFaceX + dir * 0.6, 14.65, bz, 1.4, 0.22, 1.65);
        }

        // Flanking courtyard Gothic corner tower
        this.gothicTower(s * 20.5, 4, 24, 3.6, 20, 18);

        // Detailed framed leaded-glass castle windows with stone keystones & snow sills!
        for (let k = 0; k < 4; k++) {
          const wz = 6 + k * 8.0;
          this.castleWindow(innerFaceX, 6.8, wz, 2.0, 3.3, 'x', dir, GOLD);
          this.castleWindow(innerFaceX, 11.9, wz, 1.8, 2.6, 'x', dir, IVORY);
        }

        // Hanging woven crimson & gold heraldic banners + forged iron wall lanterns
        for (const bz of [10, 26]) {
          this.heraldicBanner(innerFaceX + dir * 0.92, 10.6, bz, 2.1, 5.6, 'x', dir);
        }
        for (const lz of [2, 18, 34]) {
          this.forgedWallLantern(innerFaceX + dir * 1.15, 4.6, lz, 'x', dir);
        }
      }
    });

    // Grand Vaulted Castle Portcullis Gateway Arch (z = 44m — focal landmark at start!)
    const gateZ = 44;
    const gatePos = this.streetPos(gateZ, 0, 0);
    const gateYaw = this.streetYaw(gateZ);
    const gateW = this.halfWidth(gateZ) + 1.4;

    this.withFrame(gatePos, gateYaw, () => {
      this.addSnowPool(0, -2.5, 6.8);
      this.gothicTower(-gateW - 3.2, -2, 0, 4.2, 20, 17);
      this.gothicTower(gateW + 3.2, -2, 0, 4.2, 20, 17);

      // Heavy flanking buttress piers framing the grand archway
      for (const s of [-1, 1]) {
        this.stoneBox(DARK_STONE, s * (gateW + 0.6), 5.6, 0, 2.9, 14.5, 6.6);
        this.stoneBox(WARM_STONE, s * (gateW + 0.4), 6.2, -3.35, 1.8, 12.2, 1.1);
        this.heraldicBanner(s * (gateW + 3.2), 11.6, -4.1, 2.2, 6.2, 'z', -1);
        this.forgedWallLantern(s * (gateW - 0.5), 4.6, -3.35, 'z', -1);
      }

      // TRUE 11-segment curved stone voussoir arch spanning the full street width!
      const archSegs = 11;
      const archSpan = gateW - 0.2;
      const springY = 8.4;
      const archRise = 3.2;
      for (let i = 0; i < archSegs; i++) {
        const u = ((i + 0.5) / archSegs) * 2 - 1; // -1..1
        const theta = u * 1.12;
        const ax = Math.sin(theta / 1.12) * archSpan;
        const ay = springY + (1 - u * u) * archRise;
        const tilt = -u * 0.44;
        const isKeystone = i === Math.floor(archSegs / 2);
        this.stoneBox(
          isKeystone ? WARM_STONE : DARK_STONE,
          ax,
          ay,
          0,
          (gateW * 2.2) / archSegs + 0.35,
          isKeystone ? 2.1 : 1.5,
          isKeystone ? 6.5 : 5.9,
          tilt,
        );
        // Decorative stone spandrel infill connecting arch curve up to gallery deck
        const spandrelH = Math.max(0.6, 13.6 - ay);
        this.stoneBox(
          WARM_STONE,
          ax,
          ay + spandrelH * 0.5 + 0.45,
          0,
          (gateW * 2.2) / archSegs + 0.32,
          spandrelH,
          5.6,
        );
      }

      // Upper battlement gallery cornice + snow ledge + machicolation corbels + snow-capped merlons
      this.stoneBox(DARK_STONE, 0, 14.3, 0, gateW * 2 + 4.4, 1.4, 6.4);
      this.box(SNOW, 0, 15.18, 0, gateW * 2 + 4.6, 0.52, 6.6);
      for (let i = -6; i <= 6; i++) {
        this.stoneBox(DARK_STONE, i * 2.4, 13.35, -3.15, 0.65, 1.15, 0.85);
        this.stoneBox(WARM_STONE, i * 2.4, 16.05, -2.55, 1.32, 1.55, 0.95);
        this.box(SNOW, i * 2.4, 16.92, -2.55, 1.42, 0.28, 1.05);
        this.ball(LIGHTS[Math.abs(i) % 4], i * 2.4, 14.8, -3.3, 0.24);
      }

      // Raised forged-iron portcullis grate tucked cleanly along top arch clearance (y = 10.6..12.6m)
      for (let i = -5; i <= 5; i++) {
        this.ironBox(i * 2.1, 11.4, 0.4, 0.26, 2.2, 0.26);
        this.cone(SLATE, i * 2.1, 10.1, 0.4, 0.18, 0.45, -1);
      }
      for (const ry of [10.65, 11.35, 12.05]) {
        this.ironBox(0, ry, 0.4, gateW * 1.9, 0.22, 0.22);
      }

      // Carved stone medallion ring + glowing golden 3D Star crest
      this.ball(DARK_STONE, 0, 13.4, -3.05, 2.55, false, 2.55, 0.45);
      this.star(0, 13.4, -3.45, 2.0);

      // Curved evergreen pine garland draping gracefully across the stone archway
      let prevGarl: THREE.Vector3 | null = null;
      for (let i = -6; i <= 6; i++) {
        const u = i / 6;
        const gx = u * (gateW - 0.8);
        const gy = 13.6 - (1 - u * u) * 0.95;
        const cur = pt(gx, gy, -3.22);
        if (prevGarl) {
          this.beam(PINE, prevGarl, cur, 0.36);
        }
        this.ball(LIGHTS[Math.abs(i) % 4], gx, gy - 0.26, -3.4, 0.22);
        prevGarl = cur;
      }
    });

    // Castle Rampart Parapets, Buttresses & Turrets descending into Upper Old Town (z = 54..128m)
    for (let z = 54; z <= 126; z += 12) {
      const w = this.halfWidth(z) + 1.4;
      const yaw = this.streetYaw(z);
      for (const s of [-1, 1]) {
        const p = this.streetPos(z, s * w, 0);
        this.withFrame(p, yaw, () => {
          this.stoneBox(DARK_STONE, 0, -4.5, 0, 2.5, 12, 12.4);
          this.stoneBox(WARM_STONE, 0, 1.7, 0, 2.2, 2.6, 12.4);
          this.stoneBox(DARK_STONE, -s * 1.15, 0.6, 0, 0.72, 6.2, 1.15);
          this.box(SNOW, 0, 3.1, 0, 2.45, 0.38, 12.4);
          for (const dz of [-4.0, 0, 4.0]) {
            this.stoneBox(WARM_STONE, 0, 3.7, dz, 2.0, 1.1, 1.9);
            this.box(SNOW, 0, 4.35, dz, 2.15, 0.22, 2.05);
          }
          this.forgedWallLantern(-s * 1.1, 2.8, 0, 'x', -s as 1 | -1);
        });
      }
      if (z === 78 || z === 114) {
        const side = z === 78 ? -1 : 1;
        const tp = this.streetPos(z, side * (w + 4.8), -2);
        this.withFrame(tp, yaw, () => this.gothicTower(0, 0, 0, 3.2, 16, 13, COPPER));
      }
    }
  }

  // ---------------------------------------------------------------------------
  // High-Detail 5-Style Tall Alpine Townhouses (Intimate Urban Canyon!)
  // ---------------------------------------------------------------------------

  private buildDetailedHouse(
    pos: THREE.Vector3,
    yaw: number,
    side: number,
    idx: number,
    tier: number,
    whimsical = false,
  ) {
    // Coprime stride (7) across all 24 distinct architectural styles guarantees zero adjacent repeats!
    const styleSlot = Math.abs(idx * 7 + tier * 5 + (whimsical ? 11 : 0)) % HOUSE_ASSETS.length;
    const houseAsset = HOUSE_ASSETS[styleSlot]!;
    const tint = FACADE_PALETTE[(idx + tier * 2 + styleSlot) % FACADE_PALETTE.length]!;
    const faceStreetYaw = yaw - side * Math.PI * 0.5;
    const scaleX = 0.98 + (idx % 3) * 0.09;
    const scaleY = (tier === 0 ? 1.02 : 0.96) + (idx % 4) * 0.08;
    const scaleZ = 0.98 + ((idx + 1) % 3) * 0.07;
    if (this.placeGlb(houseAsset, pos, faceStreetYaw, pt(scaleX, scaleY, scaleZ), tint)) {
      if (tier === 0) {
        const vent = this.flues.get(houseAsset);
        if (vent) this.chimneyOrigins.push(vent.clone().applyMatrix4(this.transform.matrix));
        for (const x of [-3.65, 1.75]) {
          const front = pt(x, 0, 5.65).applyMatrix4(this.transform.matrix);
          this.addSnowPool(front.x, front.z, x < 0 ? 2.55 : 3.15);
        }
      }
      return;
    }

    const style = whimsical ? (idx % 3 === 0 ? 4 : idx % 3 === 1 ? 2 : 3) : idx % 5;
    // Taller, narrower European medieval townhouse footprints tucked tightly along the street!
    const w = 9.0 + (idx % 3) * 1.8;
    const d = 9.2 + ((idx + 1) % 3) * 2.0;
    const h = (tier === 0 ? 11.2 : 10.5) + (idx % 4) * 2.4;
    const facade = FACADE_PALETTE[(idx + tier * 2) % FACADE_PALETTE.length]!;
    const roofCol = ROOF_PALETTE[(idx + style) % ROOF_PALETTE.length]!;
    const frontX = -side * (w * 0.5);

    this.withFrame(pos, yaw, () => {
      // Deep mountain stone plinth & ground-floor rusticated stone arcade (y = 0..3.6)
      this.box(DARK_STONE, 0, -7 - tier * 2.5, 0, w + 1.2, 16 + tier * 7, d + 1.2);
      this.box(WARM_STONE, 0, 1.8, 0, w + 0.35, 3.7, d + 0.35);
      // Stone belt course molding separating ground floor from upper floors
      this.box(DARK_STONE, frontX - side * 0.16, 3.65, 0, 0.55, 0.38, d + 0.5);
      this.box(SNOW, frontX - side * 0.2, 3.92, 0, 0.45, 0.18, d + 0.5);

      // Overhanging jetted upper story (classic medieval Alpine Fachwerk overhang!)
      const jettyShift = style === 0 || style === 3 ? -side * 0.55 : 0;
      const upperH = h - 3.6;
      this.box(facade, jettyShift, 3.6 + upperH * 0.5, 0, w + (jettyShift !== 0 ? 0.55 : 0), upperH, d);
      const uFrontX = frontX + jettyShift - (jettyShift !== 0 ? side * 0.26 : 0);

      // Carved timber corbel brackets supporting the upper overhang
      if (jettyShift !== 0) {
        for (const bz of [-d * 0.36, 0, d * 0.36]) {
          this.box(DARK_TIMBER, frontX - side * 0.45, 3.45, bz, 0.95, 0.52, 0.34, false, side * 0.38);
        }
      }

      // Rich half-timbering (vertical corner posts, floor beams & diagonal X-braces!)
      for (const tz of [-d * 0.48, -d * 0.16, d * 0.16, d * 0.48]) {
        this.box(TIMBER, uFrontX, 3.6 + upperH * 0.5, tz, 0.3, upperH, 0.28);
      }
      this.box(TIMBER, uFrontX, h - 0.18, 0, 0.42, 0.36, d + 0.2);
      if (h > 10) this.box(TIMBER, uFrontX, 7.4, 0, 0.38, 0.3, d + 0.1);
      if (style === 0 && tier === 0) {
        // Diagonal Fachwerk timber braces
        this.beam(TIMBER, pt(uFrontX, 4.1, -d * 0.44), pt(uFrontX, 7.2, -d * 0.18), 0.22);
        this.beam(TIMBER, pt(uFrontX, 4.1, d * 0.44), pt(uFrontX, 7.2, d * 0.18), 0.22);
      }

      // Distinct architectural roofs & silhouettes across all 5 styles!
      if (style === 1) {
        // Style 1: Gothic Corner Turret Townhouse with copper-patina conical spire & dormers
        this.box(SLATE, jettyShift, h + 2.3, 0, w + 1.5, 4.6, d + 1.5);
        this.box(SNOW, jettyShift, h + 4.75, 0, w + 1.7, 0.55, d + 1.7);
        this.gothicTower(uFrontX * 0.72, h * 0.35, -d * 0.36, 2.35, h * 0.78, 8.6, COPPER);
      } else if (style === 2) {
        // Style 2: Crow-Stepped Bavarian Guildhouse Gable (ступенчатый фронтон со снегом!)
        for (let st = 0; st < 5; st++) {
          const sw = d * (1 - st * 0.18);
          const sy = h + 0.7 + st * 1.25;
          this.box(facade, uFrontX, sy, 0, 0.9, 1.35, sw);
          this.box(SNOW, uFrontX, sy + 0.74, 0, 1.15, 0.26, sw + 0.2);
        }
        // Main pitched roof behind stepped gable
        for (const sg of [-1, 1]) {
          this.box(roofCol, 0, h + d * 0.24, sg * d * 0.25, w + 1.2, 0.58, d * 0.76, false, 0, sg * Math.PI / 4);
          this.box(SNOW, 0, h + d * 0.24 + 0.4, sg * d * 0.25, w + 1.4, 0.48, d * 0.78, false, 0, sg * Math.PI / 4);
        }
        this.ball(GOLD, uFrontX, h + 7.2, 0, 0.36);
      } else if (style === 3) {
        // Style 3: Mansard Roof & Protruding Bay Window (Эркер!) with mini snow spire
        this.box(SLATE, jettyShift, h + 1.8, 0, w + 1.0, 3.6, d + 1.0);
        this.box(roofCol, jettyShift, h + 4.3, 0, w * 0.78, 2.1, d * 0.78);
        this.box(SNOW, jettyShift, h + 5.5, 0, w * 0.82, 0.5, d * 0.82);
        // Protruding bay window (эркер) on street facade!
        const bayX = uFrontX - side * 1.15;
        this.box(facade, bayX, 7.6, 0, 2.2, 4.4, 3.8);
        this.box(GOLD, bayX - side * 1.12, 7.7, 0, 0.14, 2.2, 2.4, true);
        this.box(TIMBER, bayX - side * 1.18, 7.7, 0, 0.12, 2.2, 0.12);
        this.cone(COPPER, bayX, 11.4, 0, 2.2, 3.4);
        this.cone(SNOW, bayX, 11.75, 0, 1.9, 2.8);
      } else if (style === 4) {
        // Style 4: Whimsical Fairytale Spire House with flared eaves & dormer
        this.cone(roofCol, 0, h + 5.2, 0, Math.max(w, d) * 0.74, 10.6);
        this.cone(SNOW, 0, h + 5.8, 0, Math.max(w, d) * 0.66, 9.2);
        this.ball(GOLD, 0, h + 10.8, 0, 0.46);
        // Glowing attic dormer window facing street
        this.box(facade, uFrontX - side * 0.65, h + 2.2, 0, 2.2, 2.4, 2.4);
        this.box(IVORY, uFrontX - side * 1.78, h + 2.2, 0, 0.12, 1.5, 1.4, true);
        this.cone(roofCol, uFrontX - side * 0.65, h + 4.2, 0, 1.8, 2.2);
      } else {
        // Style 0: Steep Alpine Fachwerk Gable Roof + Attic Dormer
        this.box(facade, jettyShift, h - 0.1, 0, w + 0.5, d * 0.66, d * 0.66, false, 0, Math.PI / 4);
        for (const sg of [-1, 1]) {
          this.box(roofCol, jettyShift, h + d * 0.24, sg * d * 0.25, w + 2.2, 0.58, d * 0.78, false, 0, sg * Math.PI / 4);
          this.box(SNOW, jettyShift, h + d * 0.24 + 0.4, sg * d * 0.25, w + 2.4, 0.5, d * 0.8, false, 0, sg * Math.PI / 4);
        }
        // Cute attic dormer with glowing pane
        this.box(facade, uFrontX - side * 0.6, h + 1.8, 0, 2.0, 2.1, 2.3);
        this.box(GOLD, uFrontX - side * 1.62, h + 1.8, 0, 0.12, 1.35, 1.4, true);
        this.box(SNOW, uFrontX - side * 0.6, h + 3.05, 0, 2.4, 0.35, 2.8);
      }

      // Multi-story warm mullioned windows with wooden shutters & snow-dusted window boxes
      const floors = tier === 0 ? Math.min(3, Math.floor((h - 3.8) / 3.1)) : 2;
      for (let fl = 0; fl < floors; fl++) {
        const wy = 5.4 + fl * 3.1;
        if (wy > h - 1.2) continue;
        for (const wz of [-d * 0.27, d * 0.27]) {
          if (style === 3 && fl === 1 && Math.abs(wz) < 1.2) continue;
          const glowCol = (idx + fl) % 3 === 0 ? IVORY : GOLD;
          // Recessed frame + glowing mullions + pine shutters
          this.box(DARK_TIMBER, uFrontX, wy, wz, 0.32, 2.25, 1.85);
          this.box(glowCol, uFrontX - side * 0.17, wy, wz, 0.12, 1.82, 1.45, true);
          this.box(DARK_TIMBER, uFrontX - side * 0.24, wy, wz, 0.1, 1.82, 0.11);
          this.box(DARK_TIMBER, uFrontX - side * 0.24, wy, wz, 0.1, 0.11, 1.45);
          // Decorative painted shutters & snow sill
          this.box(style % 2 === 0 ? PINE : BURGUNDY, uFrontX - side * 0.12, wy, wz - 1.15, 0.14, 2.15, 0.45);
          this.box(style % 2 === 0 ? PINE : BURGUNDY, uFrontX - side * 0.12, wy, wz + 1.15, 0.14, 2.15, 0.45);
          this.box(SNOW, uFrontX - side * 0.26, wy - 1.15, wz, 0.42, 0.2, 2.0);
          // Approach-facing side windows (visible as you carve around corners!)
          this.box(glowCol, wz * 0.62, wy, -d * 0.51, 1.55, 1.85, 0.12, true);
          this.box(glowCol, wz * 0.62, wy, d * 0.51, 1.55, 1.85, 0.12, true);
        }
      }

      // Rich Street-Level Shopfronts, Striped Awnings, Balconies & Hanging Tavern Signs (Tier 0!)
      if (tier === 0) {
        // Glowing arched shop display window + doorway
        this.box(DARK_TIMBER, frontX - side * 0.12, 1.85, 0, 0.34, 2.8, 5.2);
        this.box(AMBER, frontX - side * 0.24, 1.85, 0, 0.16, 2.35, 4.6, true);
        this.box(DARK_TIMBER, frontX - side * 0.3, 1.85, -0.8, 0.12, 2.35, 0.14);
        this.box(DARK_TIMBER, frontX - side * 0.3, 1.85, 0.8, 0.12, 2.35, 0.14);
        // Striped shop awning or timber balcony
        const awningX = frontX - side * 1.15;
        for (let k = -2; k <= 2; k++) {
          this.box(
            k % 2 === 0 ? (idx % 2 === 0 ? RED : PINE) : SNOW,
            awningX,
            3.35,
            k * 1.32,
            2.1,
            0.26,
            1.3,
            false,
            side * 0.25,
          );
        }
        // Upper wooden balcony with glowing holiday garland
        if (h > 10.5 && idx % 2 === 0) {
          this.box(TIMBER, uFrontX - side * 0.95, 6.7, 0, 1.85, 0.28, 5.8);
          this.box(DARK_TIMBER, uFrontX - side * 1.75, 7.35, 0, 0.18, 1.15, 5.8);
          this.box(PINE, uFrontX - side * 1.86, 7.72, 0, 0.28, 0.34, 5.6);
          for (let b = -2; b <= 2; b++) {
            this.ball(LIGHTS[Math.abs(b + idx) % 4], uFrontX - side * 2.0, 7.66, b * 1.25, 0.16);
          }
        }
        // Wrought-iron hanging tavern / bakery sign jutting into the street!
        if (idx % 3 === 1) {
          this.box(SLATE, uFrontX - side * 1.2, 4.65, -d * 0.35, 2.4, 0.12, 0.12);
          this.box(GOLD, uFrontX - side * 1.85, 4.05, -d * 0.35, 0.95, 0.85, 0.16, true);
        }
        // Warm doorway sconce
        this.ball(GOLD, frontX - side * 0.45, 3.85, -2.7, 0.24);
        this.ball(GOLD, frontX - side * 0.45, 3.85, 2.7, 0.24);
      }

      // Stone chimney + animated rising fireplace smoke
      const chimX = side * (w * 0.2);
      const chimY = h + (style === 4 ? 5.6 : d * 0.35 + 2.4);
      const chimZ = d * 0.18;
      this.box(WARM_STONE, chimX, chimY, chimZ, 1.35, 4.2, 1.35);
      this.box(SNOW, chimX, chimY + 2.2, chimZ, 1.65, 0.3, 1.65);
      if (tier === 0 && idx % 3 === 0) {
        const chimWorld = pt(chimX, chimY + 2.6, chimZ).applyQuaternion(this.frame!.q).add(pos);
        this.chimneyOrigins.push(chimWorld);
      }
      if (tier === 0) this.addSnowPool(frontX - side * 0.9, 0, 3.2);
    });
  }

  private buildZigzagStreets() {
    let idx = 0;
    for (let z = 136; z <= 1650; z += 15) {
      const inIce = z >= this.iceZoneStart - 16 && z <= this.iceZoneEnd + 16;
      const inMarket = z >= 875 && z <= 1035;
      const inSpecialGap = this.nearSunkenOrLoop(z);
      const cliffSide = this.cliffSideAt(z);
      const whimsical = z >= 1385;
      const w = this.halfWidth(z);
      const yaw = this.streetYaw(z);

      for (const side of [-1, 1]) {
        const openVistaSide = cliffSide === side;

        // Tier 0: Tall dense curbside Alpine townhouses creating true enclosed city streets!
        if (!inIce && !inMarket && !openVistaSide && !inSpecialGap) {
          // Tight curbside placement (w + 6.4..7.6m) so facades tower right beside the street!
          const offset0 = w + 6.4 + (idx % 3) * 0.65;
          const p0 = this.streetPos(z + (side > 0 ? 0 : 6), side * offset0, 0);
          this.buildDetailedHouse(p0, yaw, side, idx, 0, whimsical);

          // Low snow-dusted cobblestone sidewalk curb anchoring the facade cleanly to the road
          const curb = this.streetPos(z, side * (w + 1.15), 0);
          this.withFrame(curb, yaw, () => {
            this.box(COBBLE, 0, -0.45, 0, 2.2, 1.4, 15.2);
            this.box(SNOW, 0, 0.32, 0, 2.3, 0.2, 15.2);
          });
        }

        // Tier 1: Elevated mountainside terraced houses rising high behind the street (+9..13m!)
        if (!openVistaSide && idx % 2 === 0) {
          const offset1 = w + (inIce || inMarket || inSpecialGap ? 25 : 19.5);
          const p1 = this.streetPos(z + 4, side * offset1, 9.2 + (idx % 3) * 2.2);
          this.buildDetailedHouse(p1, yaw, side, idx + 3, 1, whimsical);
        }

        // Tier 2: High upper-cliff castle towers & snow pines crowning the mountainside (+19m!)
        if (!openVistaSide && idx % 3 === 0) {
          const offset2 = w + 35;
          const p2 = this.streetPos(z + 8, side * offset2, 18.5 + (idx % 2) * 3.5);
          if (idx % 6 === 0) {
            this.buildDetailedHouse(p2, yaw, side, idx + 7, 2, false);
          } else {
            this.snowPine(p2.x, p2.z, 1.6 + (idx % 3) * 0.28, idx % 4 === 0);
          }
        }

        // Warm streetlamps along urban curbs (not blocking special gaps or cliff parapet)
        if (!inIce && !openVistaSide && !inSpecialGap && idx % 2 === 0) {
          const lp = this.streetPos(z, side * (w + 1.45), 0);
          this.lampAt(lp, whimsical && idx % 4 === 0, yaw - side * Math.PI * 0.5);
        }
        idx++;
      }

      // Dense festive overhead garlands crisscrossing between facing medieval facades!
      if (!inIce && !inSpecialGap && cliffSide === 0 && z % 52 < 15) {
        this.streetFestoon(z, 9.2);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // High-Altitude Mountain Cliff Overlooks (Open Abyss + Distant Valley Lights!)
  // ---------------------------------------------------------------------------

  private buildCliffOverlooks() {
    for (const cliff of this.track.cliffOverlooks ?? []) {
      const s = cliff.side;
      // 1. Continuous carved stone belvedere parapet + wrought-iron railing + glowing lanterns along the cliff drop!
      for (let z = cliff.zStart; z <= cliff.zEnd; z += 10) {
        const w = this.halfWidth(z) + 1.3;
        const p = this.streetPos(z, s * w, 0);
        const yaw = this.streetYaw(z);
        this.withFrame(p, yaw, () => {
          // Deep cantilevered stone retaining cliff wall plunging down into the abyss
          this.box(DARK_STONE, s * 1.1, -13, 0, 4.2, 26, 10.6);
          this.box(WARM_STONE, 0, 0.65, 0, 1.15, 1.35, 10.4);
          this.box(SNOW, 0, 1.42, 0, 1.3, 0.24, 10.5);
          // Stone parapet pillars + wrought-iron rails
          this.box(WARM_STONE, 0, 1.15, -4.8, 1.45, 2.35, 1.45);
          this.box(SNOW, 0, 2.4, -4.8, 1.55, 0.26, 1.55);
          this.box(SLATE, 0, 1.95, 0, 0.14, 0.14, 9.6);
          if (Math.round(z) % 20 < 10) {
            this.addSnowPool(-s * 0.85, -4.8, 3.1);
            // Detailed wrought-iron cliffside belvedere lantern with stepped pedestal, collar, cage & snow cap
            this.box(SLATE, 0, 2.55, -4.8, 0.42, 0.34, 0.42);
            this.box(SLATE, 0, 3.18, -4.8, 0.16, 1.25, 0.16);
            this.box(SLATE, 0, 3.52, -4.8, 0.56, 0.12, 0.56);
            this.box(GOLD, 0, 4.02, -4.8, 0.62, 0.86, 0.62, true);
            for (const cx of [-0.31, 0.31]) {
              for (const cz of [-5.11, -4.49]) {
                this.box(SLATE, cx, 4.02, cz, 0.06, 0.90, 0.06);
              }
            }
            this.cone(SLATE, 0, 4.72, -4.8, 0.72, 0.52);
            this.cone(SNOW, 0, 4.86, -4.8, 0.58, 0.28);
          }
        });
      }

      // 2. Jagged cliff crags, precariously perched pines, distant twinkling valley hamlet & low cloud wisps!
      for (let i = 0; i < 8; i++) {
        const z = cliff.zStart + 14 + (i / 7) * (cliff.zEnd - cliff.zStart - 28);
        const cx = this.centerX(z);
        const baseY = this.height(cx, z);
        const cragX = cx + s * (this.halfWidth(z) + 11 + (i % 3) * 6.5);
        const cragY = baseY - 11 - (i % 3) * 5;
        // Rocky snow-dusted cliff buttress plunging below road level
        this.box(DARK_STONE, cragX, cragY - 12, z, 8 + (i % 3) * 3, 26, 9.5);
        this.box(SNOW, cragX, cragY + 1.2, z, 8.2 + (i % 3) * 3, 0.7, 9.7);
        this.snowPine(cragX, z, 1.35 + (i % 2) * 0.35, false, cragY + 1.4);

        // Distant miniature illuminated Alpine village clustered down in the mountain gorge (-24..-40m)!
        const valX = cx + s * (this.halfWidth(z) + 34 + (i % 4) * 11);
        const valY = baseY - 26 - (i % 3) * 6;
        const valZ = z + ((i % 2) * 2 - 1) * 9;
        this.box(DARK_STONE, valX, valY - 5, valZ, 6.4, 10, 6.4);
        this.box(FACADE_PALETTE[i % FACADE_PALETTE.length]!, valX, valY + 2.4, valZ, 5.4, 5.0, 5.4);
        this.cone(ROOF_PALETTE[i % ROOF_PALETTE.length]!, valX, valY + 6.8, valZ, 4.6, 4.8);
        this.cone(SNOW, valX, valY + 7.2, valZ, 4.0, 3.8);
        this.ball(GOLD, valX - s * 2.8, valY + 2.8, valZ - 1.1, 0.62);
        this.ball(AMBER, valX - s * 2.8, valY + 2.8, valZ + 1.1, 0.56);

        // Soft drifting valley cloud wisps floating far below the road (-20m) to amplify high-altitude depth!
        if (i % 2 === 0) {
          const cloudX = cx + s * (this.halfWidth(z) + 32 + i * 3);
          const cloudY = baseY - 22 - (i % 3) * 4;
          this.actor(
            cloudX,
            cloudY,
            z,
            (p, t) => {
              p.position.set(cloudX + Math.sin(t * 0.22 + i) * 7, cloudY, z + Math.cos(t * 0.18 + i) * 6);
            },
            () => {
              this.add('smoke', SNOW, pt(0, 0, 0), pt(12, 2.4, 7.5));
              this.add('smoke', SNOW, pt(6, 0.8, 3), pt(9, 2.1, 6.2));
            },
          );
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Stunt Jump #1: Broken Medieval Stone Bridge over Animated Horse-Drawn Carriages!
  // ---------------------------------------------------------------------------

  private buildOverheadFuniculars(): void {
    for (const frac of [0.24, 0.62]) {
      const z = this.track.length * frac;
      const cx = this.centerX(z);
      const baseY = this.height(cx, z);
      const span = 56;
      const h = baseY + 21;
      for (const s of [-1, 1]) {
        const px = cx + s * (span * 0.5);
        const py = this.height(px, z);
        this.box(SLATE, px, py + 11, z, 2.2, 24, 2.2);
        this.box(DARK_STONE, px, py + 1.5, z, 3.6, 3.4, 3.6);
        this.box(SLATE, px, h, z, 2.8, 1.0, 6.2);
      }
      for (const zOff of [-1.8, 1.8]) {
        this.box(SLATE, cx, h, z + zOff, span, 0.22, 0.22);
        for (let k = 0; k < 2; k++) {
          const dir = zOff < 0 ? 1 : -1;
          this.actor(
            cx,
            h - 3.6,
            z + zOff,
            (p, t) => {
              const u = (t * 0.085 + k * 0.5 + frac) % 1.0;
              const px = cx + dir * (u - 0.5) * (span - 6);
              p.position.set(px, h - 3.6 - 4 * 1.1 * u * (1 - u), z + zOff);
              p.rotation.z = Math.sin(t * 1.6 + k * 2) * 0.05;
            },
            () => {
              this.box(SLATE, 0, 2.4, 0, 0.22, 2.2, 0.22);
              this.box(k % 2 === 0 ? RED : GOLD, 0, 0.2, 0, 3.4, 2.6, 2.4);
              this.box(GOLD, 0, 0.5, 0, 2.8, 1.0, 2.48, true);
            },
          );
        }
      }
    }
  }

  // The flat cross-street under the bridge sits above the terrain and has its own local frame.
  private addLowerStreetPool(x: number, z: number, deckY: number): void {
    const origin = this.frame!.origin;
    this.poolLocations.push({ x: origin.x + x, y: origin.y + deckY + 0.018, z: origin.z + z, radius: 3.1 });
  }

  private buildBrokenBridgeJump() {
    const bridge = (this.track.clockTowers ?? []).find((t) => t.kind === 'bridge');
    if (!bridge) return;

    const zMid = bridge.z; // 535m
    const zLaunch = zMid - 18; // 517m (crumbling stone launch edge)
    const zLand = zMid + 17; // 552m (far stone landing edge)
    const cx = this.centerX(zMid);
    const roadYLaunch = this.height(cx, zLaunch - 2);
    const roadYLand = this.height(cx, zLand + 2);
    const streetY = this.height(cx, zMid); // sunken -6.2m cobblestone street below!
    const halfW = this.halfWidth(zMid);

    // 1. Approach & Landing Broken Stone Viaduct Abutments with jagged masonry & splintered beams!
    for (const [edgeZ, edgeY, dir] of [
      [zLaunch, roadYLaunch, 1] as const,
      [zLand, roadYLand, -1] as const,
    ]) {
      this.withFrame(pt(cx, edgeY, edgeZ), 0, () => {
        // Massive vaulted stone bridge abutment holding up the track
        this.box(DARK_STONE, 0, -4.5, -dir * 4.5, halfW * 2 + 8, 10, 9.5);
        this.box(WARM_STONE, 0, -0.4, -dir * 4.0, halfW * 2 + 4, 1.4, 8.8);
        // Jagged broken stone edge slabs & splintered dark-timber bridge beams jutting over the chasm!
        for (let b = -4; b <= 4; b++) {
          const bx = b * 2.6;
          const jut = 1.4 + (Math.abs(b * 3) % 3) * 1.1;
          this.box(WARM_STONE, bx, -0.45, dir * (jut * 0.5), 2.1, 1.05, jut);
          this.box(TIMBER, bx + 0.4, -0.75, dir * (jut * 0.85), 0.36, 0.34, jut + 2.4, false, 0, dir * 0.14);
        }
        // Flanking medieval stone bridge guard towers with glowing braziers & side parapets!
        for (const s of [-1, 1]) {
          this.box(WARM_STONE, s * (halfW + 1.8), 1.4, -dir * 4.5, 2.2, 4.4, 11.5);
          this.box(SNOW, s * (halfW + 1.8), 3.7, -dir * 4.5, 2.4, 0.35, 11.7);
          this.gothicTower(s * (halfW + 3.2), -2, -dir * 2.5, 2.6, 13, 9.5, COPPER);
          this.ball(AMBER, s * (halfW + 0.6), 3.4, dir * 0.2, 0.55);
        }
      });
    }

    // Glowing golden launch chevrons leading straight off the broken bridge ramp!
    for (let k = 0; k < 4; k++) {
      const gz = zLaunch - 16 + k * 4.5;
      const gy = this.height(cx, gz) + 0.16;
      this.beam(GOLD, pt(cx - 3.6, gy, gz - 1.4), pt(cx, gy, gz + 1.2), 0.34, true);
      this.beam(GOLD, pt(cx + 3.6, gy, gz - 1.4), pt(cx, gy, gz + 1.2), 0.34, true);
    }

    // 2. Bustling Lower Cobblestone Cross-Street directly underneath the broken bridge gap!
    this.withFrame(pt(cx, streetY, zMid), 0, () => {
      // Wide lower snow-dusted cobblestone avenue running perpendicular (X = -46..+46)
      this.box(COBBLE, 0, -0.35, 0, 96, 0.9, 17.5);
      // Detailed wrought-iron curb lanterns lining both edges of the lower street
      for (let lx = -32; lx <= 32; lx += 10.5) {
        for (const lz of [-7.6, 7.6]) {
          this.addLowerStreetPool(lx, lz, 0.1);
          this.box(DARK_STONE, lx, 0.35, lz, 0.54, 0.70, 0.54);
          this.box(SLATE, lx, 2.05, lz, 0.18, 3.1, 0.18);
          this.box(SLATE, lx, 3.55, lz, 0.54, 0.12, 0.54);
          this.box(GOLD, lx, 4.05, lz, 0.58, 0.84, 0.58, true);
          for (const ox of [-0.29, 0.29]) {
            for (const oz of [-0.29, 0.29]) {
              this.box(SLATE, lx + ox, 4.05, lz + oz, 0.055, 0.88, 0.055);
            }
          }
          this.cone(SLATE, lx, 4.72, lz, 0.68, 0.50);
          this.cone(SNOW, lx, 4.86, lz, 0.54, 0.26);
        }
      }
      // Vaulted stone city archways with carved voussoirs framing left & right entrances of lower cross-street
      for (const s of [-1, 1]) {
        const ax = s * (halfW + 10.5);
        this.stoneBox(WARM_STONE, ax, 5.8, 0, 5.2, 12, 22);
        this.stoneBox(DARK_STONE, ax, 2.8, -8.5, 5.8, 7.2, 4.2);
        this.stoneBox(DARK_STONE, ax, 2.8, 8.5, 5.8, 7.2, 4.2);
        for (let k = -3; k <= 3; k++) {
          this.stoneBox(k === 0 ? WARM_STONE : DARK_STONE, ax - s * 2.65, 8.6 - (k * k) * 0.25, k * 1.8, 0.65, 1.35, 1.45, 0, k * 0.14);
        }
        this.box(SNOW, ax, 12.1, 0, 5.8, 0.65, 22.6);
        this.forgedWallLantern(ax - s * 2.75, 5.8, -5.8, 'x', -s as 1 | -1, 0.1);
        this.forgedWallLantern(ax - s * 2.75, 5.8, 5.8, 'x', -s as 1 | -1, 0.1);
      }
    });

    // 3. THREE ANIMATED HORSE-DRAWN CARRIAGES trotting right underneath Rudolf's jump!
    const carriageSpecs = [
      { zOff: -3.2, dir: 1, speed: 7.4, phase: 0, horse: 0x5c3624, coach: RED },
      { zOff: 3.4, dir: -1, speed: 6.8, phase: 22, horse: 0xe9e2d8, coach: 0x225d8a },
      { zOff: -3.2, dir: 1, speed: 7.4, phase: 38, horse: 0x3b261c, coach: PINE },
    ];
    for (let i = 0; i < carriageSpecs.length; i++) {
      const c = carriageSpecs[i]!;
      const cz = zMid + c.zOff;
      this.actor(
        cx,
        streetY + 0.15,
        cz,
        (p, t) => {
          const span = 74;
          const raw = ((t * c.speed + c.phase) % span) - span * 0.5;
          const x = cx + c.dir * raw;
          const trotBob = Math.abs(Math.sin(t * 7.2 + i * 1.9)) * 0.14;
          p.position.set(x, streetY + 0.15 + trotBob, cz);
          p.rotation.set(0, c.dir > 0 ? 0 : Math.PI, Math.sin(t * 7.2 + i) * 0.035, 'YXZ');
        },
        () => this.buildHorseCarriageParts(c.horse, c.coach),
      );
    }

    // Cheering spectators watching Rudolf leap from the broken bridge balconies!
    for (const s of [-1, 1]) {
      for (const dz of [-4, 4]) {
        const vx = cx + s * (halfW + 1.8);
        const vz = zLaunch - 4 + dz;
        const vy = roadYLaunch + 3.9;
        this.actor(
          vx,
          vy,
          vz,
          (p, t) => {
            p.position.y = vy + Math.abs(Math.sin(t * 4.5 + s + dz)) * 0.34;
            p.rotation.set(0, -s * Math.PI * 0.5, Math.sin(t * 5.2 + dz) * 0.14, 'YXZ');
          },
          () => this.buildVillagerParts(s > 0 ? RED : 0x2d68b8, GOLD, true, false),
        );
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Arched Stone Footbridges with Cheering Villagers (z = 215, 950, 1440)
  // ---------------------------------------------------------------------------

  private buildOverpassBridges() {
    for (const z of [215, 950, 1440]) {
      const origin = this.streetPos(z, 0, 0);
      const yaw = this.streetYaw(z);
      const span = this.halfWidth(z) + 4.8;
      const deckH = 7.8;

      this.withFrame(origin, yaw, () => {
        for (const s of [-1, 1]) {
          this.box(WARM_STONE, s * (span + 1.4), deckH * 0.5 - 2, 0, 3.4, deckH + 5, 5.2);
          this.box(SNOW, s * (span + 1.4), deckH + 2.2, 0, 3.8, 0.45, 5.6);
        }
        const segs = 14;
        for (let i = 0; i < segs; i++) {
          const u = ((i + 0.5) / segs) * 2 - 1;
          const x = u * span;
          const archLift = (1 - u * u) * 2.2;
          const segW = (span * 2) / segs + 0.2;
          this.stoneBox(WARM_STONE, x, deckH + archLift, 0, segW, 1.0, 4.4);
          // Carved voussoir arch rib stones beneath the stone bridge deck
          this.stoneBox(
            i === 6 || i === 7 ? WARM_STONE : DARK_STONE,
            x,
            deckH + archLift - 0.58,
            0,
            segW * 0.92,
            0.78,
            4.72,
            -u * 0.34,
          );
          this.box(SNOW, x, deckH + archLift + 0.55, 0, segW, 0.28, 4.6);
          for (const rz of [-2.05, 2.05]) {
            this.box(TIMBER, x, deckH + archLift + 1.15, rz, segW, 1.05, 0.26);
            this.box(PINE, x, deckH + archLift + 1.65, rz, segW, 0.34, 0.36);
            this.ball(LIGHTS[i % 4], x, deckH + archLift + 1.52, rz + Math.sign(rz) * 0.2, 0.18);
          }
        }
      });

      for (let v = -2; v <= 2; v++) {
        const u = v * 0.3;
        const archLift = (1 - u * u) * 2.2;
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
  // Illuminated Holiday Steam Train Viaduct (z = 640m)
  // ---------------------------------------------------------------------------

  private buildSteamTrainViaduct() {
    const z = 640;
    const origin = this.streetPos(z, 0, 0);
    const yaw = this.streetYaw(z);
    const span = this.halfWidth(z) + 26;
    const deckH = 11.2;

    this.withFrame(origin, yaw, () => {
      this.box(DARK_STONE, 0, deckH, 0, span * 2, 1.5, 4.2);
      this.box(SNOW, 0, deckH + 0.85, 0, span * 2, 0.3, 4.4);
      for (const px of [-span + 4, -this.halfWidth(z) - 3.6, this.halfWidth(z) + 3.6, span - 4]) {
        this.box(WARM_STONE, px, deckH * 0.5 - 3, 0, 3.4, deckH + 7, 4.4);
      }
      for (let i = -13; i <= 13; i++) {
        this.ball(GOLD, i * 3.1, deckH + 1.15, -2.2, 0.2);
      }
    });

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
        this.box(RED, 0, 1.4, 0, 5.4, 2.3, 2.6);
        this.box(DARK_STONE, 2.2, 1.15, 0, 3.2, 1.8, 2.2);
        this.box(GOLD, 3.2, 2.4, 0, 0.75, 1.4, 0.75, true);
        this.ball(IVORY, 3.85, 1.4, 0, 0.42);
        this.box(GOLD, 0, 2.65, 0, 5.6, 0.28, 2.8, true);
        this.box(IVORY, -0.8, 1.65, -1.35, 1.8, 1.1, 0.12, true);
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
  // Winter Ice Skating Piazza (z = 705..855m)
  // ---------------------------------------------------------------------------

  private buildIcePiazza() {
    const cz = this.iceCenterZ;
    const cx = this.centerX(cz);
    const cy = this.height(cx, cz);

    for (const [rx, rz] of [
      [15, 48],
      [10, 28],
      [5, 13],
    ]) {
      const ringPt = (a: number) => {
        const px = cx + rx * Math.sin(a);
        const pz = cz + rz * Math.cos(a);
        return pt(px, this.height(px, pz) + 0.06, pz);
      };
      const steps = 60;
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

    for (let z = this.iceZoneStart - 5; z <= this.iceZoneEnd + 5; z += 22) {
      const w = this.halfWidth(z);
      const yaw = this.streetYaw(z);
      for (const side of [-1, 1]) {
        const p = this.streetPos(z, side * (w + 9.5), 1.0);
        this.buildDetailedHouse(p, yaw, side, Math.floor(z / 11) + (side > 0 ? 1 : 0), 0, true);
        const tp = this.streetPos(z + 10, side * (w + 4.2), 0);
        if (Math.abs(z - cz) > 16 || side > 0) this.snowPine(tp.x, tp.z, 1.2, true);
      }
    }

    const treePos = this.streetPos(cz, -(this.halfWidth(cz) + 3.5), 0);
    this.snowPine(treePos.x, treePos.z, 2.3, true);
    this.star(treePos.x, treePos.y + 22.5, treePos.z, 1.7);

    for (let i = 0; i < 6; i++) {
      const z0 = cz + (i - 2.5) * 20;
      const c0 = this.centerX(z0);
      const rx = i % 2 === 0 ? 11.5 : 14;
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
  // Christmas Market Stalls WITH REAL ANIMATED VENDORS + Fairground (z = 875..1035m)
  // ---------------------------------------------------------------------------

  private buildMarketStallWithVendor(z: number, side: -1 | 1, idx: number, lateralExtra = 4.6) {
    const w = this.halfWidth(z);
    const yaw = this.streetYaw(z);
    const p = this.streetPos(z, side * (w + lateralExtra), 0);
    const sellsPretzels = idx % 2 === 0;
    const awningCol = sellsPretzels ? RED : PINE;
    const q = new THREE.Quaternion().setFromAxisAngle(pt(0, 1, 0), yaw);
    const faceStreetYaw = yaw - side * Math.PI * 0.5;

    const counter = pt(-side * 2.8, 0, 0).applyQuaternion(q).add(p);
    this.addSnowPool(counter.x, counter.z, 3.4);
    const placedGlbStall = this.placeGlb(
      sellsPretzels ? 'Market_Pretzel' : 'Market_Gluhwein',
      p,
      faceStreetYaw,
      1.06,
    );

    if (!placedGlbStall) {
      this.withFrame(p, yaw, () => {
        // Rear wooden wall + timber counter facing the street (-side)
        this.box(DARK_TIMBER, side * 1.9, 2.2, 0, 0.32, 4.4, 8.4);
        this.box(TIMBER, -side * 0.85, 0.95, 0, 2.4, 1.9, 8.2);
        this.box(0xc88a4b, -side * 1.1, 1.96, 0, 2.7, 0.2, 8.4);
        this.box(SNOW, side * 1.9, 4.5, 0, 0.55, 0.24, 8.6);
        for (const dz of [-3.9, 3.9]) {
          this.box(DARK_TIMBER, -side * 1.95, 2.75, dz, 0.26, 3.4, 0.26);
          this.box(DARK_TIMBER, side * 1.95, 3.0, dz, 0.26, 4.2, 0.26);
        }
        for (let j = -3; j <= 3; j++) {
          this.box(
            j % 2 === 0 ? awningCol : SNOW,
            0,
            4.85,
            j * 1.28,
            5.6,
            0.34,
            1.25,
            false,
            side * 0.16,
          );
          this.ball(GOLD, -side * 2.55, 4.15, j * 1.28, 0.16);
        }
        this.box(GOLD, -side * 2.35, 3.72, 0, 0.18, 0.68, 3.4, true);

        if (sellsPretzels) {
          for (const pz of [-2.4, -1.2, 1.4, 2.5]) {
            this.box(TIMBER, -side * 1.6, 2.55, pz, 0.16, 1.1, 0.16);
            this.ball(0xd98a2b, -side * 1.6, 2.85, pz, 0.34, false, 0.26, 0.12);
            this.ball(GOLD, -side * 1.68, 2.5, pz, 0.22, false, 0.18, 0.12);
          }
          this.box(0xb56b30, -side * 1.4, 2.25, 0, 0.9, 0.45, 1.4);
        } else {
          this.ball(0xc96d32, -side * 1.15, 2.52, -1.6, 0.65, false, 0.56, 0.65);
          this.box(GOLD, -side * 1.15, 2.95, -1.6, 0.95, 0.12, 0.95, true);
          for (const mz of [0.8, 1.6, 2.4]) {
            this.box(BURGUNDY, -side * 1.65, 2.24, mz, 0.32, 0.4, 0.32);
            this.ball(IVORY, -side * 1.65, 2.52, mz, 0.12);
          }
        }
      });
    }

    // Animated Vendor standing proudly behind the counter welcoming Rudolf!
    const vendorWorld = pt(side * 0.52, 0.54, 0).applyQuaternion(q).add(p);
    const coat = COAT_PALETTE[(idx + 1) % COAT_PALETTE.length]!;
    const hat = HAT_PALETTE[(idx + 2) % HAT_PALETTE.length]!;
    this.actor(
      vendorWorld.x,
      vendorWorld.y,
      vendorWorld.z,
      (piv, t) => {
        const wave = Math.sin(t * 4.4 + idx * 1.7);
        piv.position.set(vendorWorld.x, vendorWorld.y + Math.abs(wave) * 0.14, vendorWorld.z);
        piv.rotation.set(0, faceStreetYaw + wave * 0.18, wave * 0.08, 'YXZ');
        piv.scale.setScalar(1.12);
      },
      () => this.buildVendorParts(coat, hat, sellsPretzels),
    );

    // Rising warm steam puffs from every Glühwein cauldron!
    if (!sellsPretzels) {
      const steamOrigin = pt(-side * 1.15, 3.1, -1.6).applyQuaternion(q).add(p);
      this.actor(
        steamOrigin.x,
        steamOrigin.y,
        steamOrigin.z,
        (piv, t) => {
          const u = (t * 0.45 + idx * 0.21) % 1;
          piv.position.set(steamOrigin.x + Math.sin(t * 2 + idx) * 0.2, steamOrigin.y + u * 2.4, steamOrigin.z);
          piv.scale.setScalar(0.28 + Math.sin(u * Math.PI) * 0.42);
        },
        () => this.add('smoke', SNOW, pt(0, 0, 0), pt(0.9, 1.1, 0.9)),
      );
    }
  }

  private buildChristmasMarketAndFairground() {
    let stallIdx = 0;
    for (let z = 885; z <= 1025; z += 18) {
      for (const side of [-1, 1] as const) {
        if (side < 0 && z > 915 && z < 980) continue; // room for Ferris Wheel terrace
        if (side > 0 && z > 970 && z < 1028) continue; // room for Carousel terrace
        this.buildMarketStallWithVendor(z, side, stallIdx++, 4.5);
      }
    }

    // Glowing Ferris Wheel rising above the left terrace (z = 950m)
    const fwBase = this.streetPos(950, -(this.halfWidth(950) + 19), 22);
    const radius = 16.0;
    for (const s of [-1, 1]) {
      const footX = fwBase.x + s * 10.5;
      const footY = this.height(footX, fwBase.z);
      this.beam(SLATE, pt(fwBase.x, fwBase.y, fwBase.z), pt(footX, footY - 1.0, fwBase.z), 1.5);
      this.box(WARM_STONE, footX, footY + 1.0, fwBase.z, 3.0, 3.4, 3.0);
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
          if (i % 4 === 0) this.beam(MINT, pt(0, 0, 0), rim(i, radius), 0.2, true);
        }
        this.star(0, 0, -0.7, 3.6);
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

    // Spinning Holiday Carousel on the right terrace (z = 1002m)
    const cp = this.streetPos(1002, this.halfWidth(1002) + 16, 0);
    this.box(0xaa4b5c, cp.x, cp.y - 1, cp.z, 17, 5, 17);
    this.box(GOLD, cp.x, cp.y + 1.6, cp.z, 17.4, 0.28, 17.4, true);
    this.actor(
      cp.x,
      cp.y + 1.7,
      cp.z,
      (p, t) => {
        p.rotation.y = t * 0.42;
      },
      () => {
        this.cone(RED, 0, 8.6, 0, 10.8, 5.6);
        this.box(GOLD, 0, 5.3, 0, 1.0, 10.8, 1.0, true);
        this.star(0, 12.0, 0, 1.6);
        for (let i = 0; i < 12; i++) {
          const a = (TAU * i) / 12;
          const dx = Math.cos(a);
          const dz = Math.sin(a);
          this.beam(i % 2 ? GOLD : IVORY, pt(0, 11.4, 0), pt(dx * 10.8, 5.7, dz * 10.8), 0.3, true);
          this.ball(i % 2 ? GOLD : ROSE, dx * 10.7, 5.6, dz * 10.7, 0.44);
          if (i % 2 === 0) {
            const mx = dx * 7.2;
            const mz = dz * 7.2;
            this.box(GOLD, mx, 2.9, mz, 0.16, 5.8, 0.16, true);
            this.ball(SNOW, mx, 2.0, mz, 1.05, false, 0.68, 0.96);
            this.box(RED, mx, 2.5, mz, 1.1, 0.25, 1.1);
          }
        }
      },
    );
  }

  // ---------------------------------------------------------------------------
  // Zone 7: THE GOLDEN STARSPIRE LOOP-THE-LOOP (zEntry = 1320m, R = 15.5m!)
  // ---------------------------------------------------------------------------

  private buildLoopTheLoop() {
    for (const loop of this.track.loops ?? []) {
      const segs = 72;
      const trackW = 6.8;
      let prevL: THREE.Vector3 | null = null;
      let prevR: THREE.Vector3 | null = null;
      const upVec = new THREE.Vector3();
      const fwdVec = new THREE.Vector3();
      const rightVec = new THREE.Vector3();
      const basisMat = new THREE.Matrix4();
      const qSeg = new THREE.Quaternion();

      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const p = sampleLoop(this.surface, loop, t);
        fwdVec.set(p.dx, p.dy, p.dz).normalize();
        // Inward normal of the vertical loop points toward loop center
        upVec.set(0, Math.cos(p.angle), -Math.sin(p.angle)).normalize();
        rightVec.crossVectors(upVec, fwdVec).normalize();
        upVec.crossVectors(fwdVec, rightVec).normalize();

        const center = pt(p.x, p.y, p.z);
        const railL = center.clone().addScaledVector(rightVec, -trackW * 0.5).addScaledVector(upVec, 0.65);
        const railR = center.clone().addScaledVector(rightVec, trackW * 0.5).addScaledVector(upVec, 0.65);

        if (i < segs) {
          const pNext = sampleLoop(this.surface, loop, (i + 1) / segs);
          const segLen = Math.hypot(pNext.x - p.x, pNext.y - p.y, pNext.z - p.z) + 0.16;
          basisMat.makeBasis(rightVec, upVec, fwdVec);
          qSeg.setFromRotationMatrix(basisMat);

          // Snow-covered gilded loop deck + festive crimson underside truss + bright outer gold rim!
          const deckCenter = center.clone().addScaledVector(upVec, -0.25);
          this.add('box', SNOW, deckCenter, pt(trackW, 0.34, segLen), qSeg.clone());
          this.add('box', BURGUNDY, center.clone().addScaledVector(upVec, -0.68), pt(trackW + 0.6, 0.55, segLen), qSeg.clone());
          if (i % 2 === 0) {
            this.add('neon', GOLD, center.clone().addScaledVector(upVec, -1.0), pt(trackW + 0.72, 0.16, segLen * 0.65), qSeg.clone());
          }

          // Luminous golden & mint-cyan speed chevrons on the loop roadway!
          if (i % 4 === 0) {
            this.add(
              'neon',
              i % 8 === 0 ? GOLD : MINT,
              center.clone().addScaledVector(upVec, -0.02),
              pt(trackW * 0.72, 0.1, 0.45),
              qSeg.clone(),
            );
          }
        }

        if (prevL && prevR) {
          this.beam(GOLD, prevL, railL, 0.24, true);
          this.beam(MINT, prevR, railR, 0.24, true);
          if (i % 3 === 0) {
            this.ball(LIGHTS[i % 4], railL.x, railL.y + 0.2, railL.z, 0.26);
            this.ball(LIGHTS[(i + 2) % 4], railR.x, railR.y + 0.2, railR.z, 0.26);
          }
        }
        prevL = railL;
        prevR = railR;

        // Ornate alpine wrought-iron & stone support trestles anchored STRICTLY OUTSIDE
        // the wide entry/exit boulevard ([cx - 11.2, cx + 11.2]) so the ramp is 100% clear!
        const loopCx = this.centerX(loop.zEntry);
        const outerAnchor = center.clone().addScaledVector(upVec, -1.0);
        if (i === 12 || i === 24) {
          const botX = loopCx - 13.4;
          const groundY = this.height(botX, p.z) - 1.2;
          const top = outerAnchor.clone().addScaledVector(rightVec, -trackW * 0.48);
          this.beam(SLATE, top, pt(botX, groundY, p.z), 0.62);
          this.box(WARM_STONE, botX, groundY + 1.4, p.z, 2.6, 3.4, 2.6);
        } else if (i === 36) {
          for (const s of [-1, 1]) {
            const botX = loopCx + s * 13.8;
            const groundY = this.height(botX, p.z) - 1.2;
            const top = outerAnchor.clone().addScaledVector(rightVec, s * (trackW * 0.48));
            this.beam(SLATE, top, pt(botX, groundY, p.z), 0.68);
            this.box(WARM_STONE, botX, groundY + 1.5, p.z, 2.8, 3.8, 2.8);
          }
        } else if (i === 48 || i === 60) {
          const botX = loopCx + 13.4;
          const groundY = this.height(botX, p.z) - 1.2;
          const top = outerAnchor.clone().addScaledVector(rightVec, trackW * 0.48);
          this.beam(SLATE, top, pt(botX, groundY, p.z), 0.62);
          this.box(WARM_STONE, botX, groundY + 1.4, p.z, 2.6, 3.4, 2.6);
        }
      }

      // Giant radiant Star Crest crowning the top of the 31m Loop-the-Loop!
      const apex = sampleLoop(this.surface, loop, 0.5);
      this.star(apex.x, apex.y + 4.2, apex.z, 3.2);

      // Wide glowing golden entry gateway arch + runway chevrons framing the clean entry lane!
      const entryZ = loop.zEntry - 32;
      const entryX = this.centerX(entryZ);
      const entryY = this.height(entryX, entryZ);
      this.withFrame(pt(entryX, entryY, entryZ), 0, () => {
        for (const s of [-1, 1]) {
          this.box(WARM_STONE, s * 12.8, 5.0, 0, 2.2, 11.5, 2.2);
          this.ball(GOLD, s * 12.8, 11.2, 0, 0.72);
        }
        this.box(RED, 0, 10.6, 0, 26.8, 1.8, 1.4);
        this.box(GOLD, 0, 10.6, -0.78, 25.8, 0.36, 0.14, true);
        this.star(0, 13.0, 0, 1.8);
      });
      const laneX = this.centerX(loop.zEntry) - loop.shift * 0.5;
      for (let k = 0; k < 4; k++) {
        const gz = loop.zEntry - 26 + k * 5.2;
        const gy = this.height(laneX, gz) + 0.14;
        this.beam(GOLD, pt(laneX - 2.6, gy, gz - 1.2), pt(laneX, gy, gz + 1.0), 0.28, true);
        this.beam(GOLD, pt(laneX + 2.6, gy, gz - 1.2), pt(laneX, gy, gz + 1.0), 0.28, true);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Stunt Jump #2: Storybook Clockwork Arch & Passing Carriage Cross-Alley (z = 1525m)
  // ---------------------------------------------------------------------------

  private buildClockArch() {
    for (const tower of this.track.clockTowers ?? []) {
      if (tower.kind === 'bridge') continue;
      const { z, halfWidth: w } = tower;
      const cx = this.centerX(z);
      const streetY = this.height(cx, z);
      const launchY = this.height(cx, z - 20);
      const yaw = this.streetYaw(z);
      const q = new THREE.Quaternion().setFromAxisAngle(pt(0, 1, 0), yaw);

      // Glowing launch chevrons on the ski-jump ramp before the Clockwork Arch!
      for (let k = 0; k < 3; k++) {
        const gz = z - 32 + k * 4.5;
        const gy = this.height(cx, gz) + 0.15;
        this.beam(GOLD, pt(cx - 3.2, gy, gz - 1.2), pt(cx, gy, gz + 1.0), 0.3, true);
        this.beam(GOLD, pt(cx + 3.2, gy, gz - 1.2), pt(cx, gy, gz + 1.0), 0.3, true);
      }

      const origin = pt(cx, launchY, z);
      this.withFrame(origin, yaw, () => {
        this.gothicTower(-(w + 3.0), -6, 0, 3.0, 22, 12);
        this.gothicTower(w + 3.0, -6, 0, 3.0, 22, 12);
        this.box(0xc8786e, 0, 19.5, 0, w * 2 + 2, 11.5, 6.8, false, 0, 0, 0, 'stucco');
        // Corner stone quoins & carved timber cornice trim framing the Clockwork Arch facade
        for (const s of [-1, 1]) {
          for (let q = 0; q < 5; q++) {
            this.stoneBox(WARM_STONE, s * (w + 0.9), 14.8 + q * 2.2, -3.45, 0.95, 1.1, 0.55);
          }
        }
        this.box(DARK_TIMBER, 0, 13.7, -3.45, w * 2 + 2.4, 0.65, 0.65, false, 0, 0, 0, 'timber');
        this.box(DARK_TIMBER, 0, 25.1, -3.45, w * 2 + 2.8, 0.72, 0.78, false, 0, 0, 0, 'timber');
        this.box(SNOW, 0, 25.6, 0, w * 2 + 3.2, 0.9, 7.6);
        this.cone(SLATE, 0, 31.5, 0, 10.5, 11.5, 1);
        this.star(0, 37.8, 0, 2.2);
        // Illuminated golden clock dial
        this.ball(TIMBER, 0, 19.5, -3.6, 5.4, false, 5.4, 0.42);
        this.ball(IVORY, 0, 19.5, -3.95, 4.9, true, 4.9, 0.3);
        for (let i = 0; i < 12; i++) {
          const a = (i * TAU) / 12;
          this.box(TIMBER, 4.1 * Math.sin(a), 19.5 + 4.1 * Math.cos(a), -4.25, 0.28, 0.85, 0.18, false, -a);
        }
        this.ball(RED, 0, 19.5, -4.55, 0.48);
      });

      // Sunken lower festive cross-alley with a passing horse-drawn sleigh right under the Clockwork Arch!
      this.box(COBBLE, cx, streetY - 0.3, z, 72, 0.8, 12.5);
      this.actor(
        cx,
        streetY + 0.15,
        z,
        (p, t) => {
          const span = 62;
          const x = cx - (((t * 7.2 + 14) % span) - span * 0.5);
          p.position.set(x, streetY + 0.15 + Math.abs(Math.sin(t * 7.0)) * 0.12, z);
          p.rotation.set(0, Math.PI, 0);
        },
        () => this.buildHorseCarriageParts(0xede6dc, BURGUNDY),
      );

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
  // Live City Actors: Strolling Villagers & Cheering Spectators
  // ---------------------------------------------------------------------------

  private buildStreetLife() {
    for (let i = 0; i < 34; i++) {
      const z = 78 + i * 44;
      if (z >= this.iceZoneStart - 12 && z <= this.iceZoneEnd + 12) continue;
      if (this.nearSunkenOrLoop(z)) continue;
      const cliffSide = this.cliffSideAt(z);
      const side: -1 | 1 = cliffSide !== 0 ? (cliffSide === 1 ? -1 : 1) : i % 2 === 0 ? -1 : 1;
      const w = this.halfWidth(z);
      const yaw = this.streetYaw(z);
      const base = this.streetPos(z, side * (w + 1.8), 0);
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
            const dz = Math.sin(t * 0.65 + i * 1.7) * 4.5;
            const zz = z + dz;
            const wp = this.streetPos(zz, side * (this.halfWidth(zz) + 1.9), 0);
            const stepBob = Math.abs(Math.sin(t * 5.2 + i)) * 0.14;
            const dir = Math.cos(t * 0.65 + i * 1.7) >= 0 ? 0 : Math.PI;
            p.position.set(wp.x, wp.y + stepBob, wp.z);
            p.rotation.set(0, this.streetYaw(zz) + dir, Math.sin(t * 5.2 + i) * 0.06, 'YXZ');
          } else {
            const hop = Math.abs(Math.sin(t * 4.4 + i * 2.1)) * 0.28;
            p.position.set(base.x, base.y + hop, base.z);
            p.rotation.set(0, yaw - side * Math.PI * 0.5, Math.sin(t * 6.0 + i) * 0.12, 'YXZ');
          }
        },
        () => this.buildVillagerParts(coat, hat, !walker, holdingGift),
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Zone 9: GRAND CHRISTMAS CELEBRATION SQUARE — ZERO OBSTRUCTING FINISH POLES!
  // ---------------------------------------------------------------------------

  private buildChristmasSquare() {
    const finishZ = this.track.length; // 1800m
    const sqZ = finishZ + 44; // 1844m — giant tree framed cleanly behind the finish arch!
    const sqX = this.centerX(sqZ);
    const sqY = this.height(sqX, sqZ);

    // 1. COLOSSAL 30-meter Sculpted Multi-Bough Centerpiece Christmas Tree!
    if (!this.placeGlb('Grand_ChristmasTree', pt(sqX, sqY, sqZ), 0, 1.0)) {
      this.box(TIMBER, sqX, sqY + 2.2, sqZ, 3.2, 6.5, 3.2);
      for (let tier = 0; tier < 8; tier++) {
        const r = 9.2 - tier * 1.02;
        const h = 7.4 - tier * 0.32;
        const ty = sqY + 6.4 + tier * 2.85;
        this.cone(PINE, sqX, ty, sqZ, r, h);
        this.cone(SNOW, sqX, ty + 0.6, sqZ, r * 0.9, h * 0.88);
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
    }

    // Giant wrapped gift boxes piled around the Christmas Tree base
    for (let g = 0; g < 16; g++) {
      const a = (g * TAU) / 16;
      const dist = 5.6 + (g % 2) * 2.4;
      const gx = sqX + Math.cos(a) * dist;
      const gz = sqZ + Math.sin(a) * dist;
      const gy = this.height(gx, gz);
      const sz = 1.6 + (g % 3) * 0.7;
      const boxCol = [RED, 0x248268, 0x3569b8, 0xd88c28, 0xc94278][g % 5]!;
      this.box(boxCol, gx, gy + sz * 0.5, gz, sz, sz, sz);
      this.box(GOLD, gx, gy + sz * 0.5, gz, sz + 0.08, 0.24, sz + 0.08, true);
      this.box(GOLD, gx, gy + sz * 0.5, gz, 0.24, sz + 0.08, sz + 0.08, true);
    }

    // 2. Radiant Overhead Starlight Canopy — STRICTLY PERIMETER ONLY (ZERO POLES IN FINISH LANE!)
    const canopyPoles = 14;
    const canopyR = 44;
    const treeTop = pt(sqX, sqY + 26.5, sqZ);
    for (let i = 0; i < canopyPoles; i++) {
      const a = (i * TAU) / canopyPoles;
      const px = sqX + Math.cos(a) * canopyR;
      const pz = sqZ + Math.sin(a) * canopyR;
      // CRITICAL: Never place any canopy pole anywhere inside or ahead of the finish approach lane!
      if (pz < finishZ + 16 && Math.abs(px - this.centerX(pz)) < this.halfWidth(pz) + 6) continue;
      const py = this.height(px, pz);
      const poleTop = pt(px, py + 13.5, pz);
      this.box(SLATE, px, py + 6.5, pz, 0.48, 14, 0.48);
      this.ball(GOLD, px, py + 14.0, pz, 0.55);
      let prev = treeTop.clone();
      for (let s = 1; s <= 12; s++) {
        const t = s / 12;
        const cur = treeTop.clone().lerp(poleTop, t);
        cur.y -= Math.sin(t * Math.PI) * 3.4;
        this.beam(TIMBER, prev, cur, 0.09);
        this.ball(LIGHTS[(s + i) % 4], cur.x, cur.y - 0.22, cur.z, 0.26);
        prev = cur;
      }
    }

    // 3. Detailed Fairytale Guildhouses & Domed Palaces Amphitheater framing the Square!
    for (let i = 0; i < 14; i++) {
      const a = -Math.PI * 0.68 + (i / 13) * Math.PI * 1.36;
      const dist = 52 + (i % 2) * 5;
      const hx = sqX + Math.sin(a) * dist;
      const hz = sqZ + Math.cos(a) * dist;
      const hy = this.height(hx, hz);
      // Orient so the house's frontX (-side) faces straight toward the Square center!
      const toCenterYaw = Math.atan2(sqX - hx, sqZ - hz);
      this.buildDetailedHouse(pt(hx, hy, hz), toCenterYaw - Math.PI * 0.5, -1, 100 + i, 0, i % 2 === 0);
    }

    // Alpine pines framing the background horizon behind the Square
    for (let i = 0; i < 18; i++) {
      const a = -Math.PI * 0.85 + (i / 17) * Math.PI * 1.7;
      const dist = 68 + (i % 3) * 7;
      const px = sqX + Math.sin(a) * dist;
      const pz = sqZ + Math.cos(a) * dist;
      this.snowPine(px, pz, 1.85 + (i % 3) * 0.35, i % 2 === 0);
    }

    // Festive market stalls WITH REAL VENDORS cleanly flanking the wide finish boulevard!
    let sqStall = 20;
    for (const side of [-1, 1] as const) {
      for (const mz of [1705, 1742, 1778]) {
        this.buildMarketStallWithVendor(mz, side, sqStall++, 6.8);
      }
    }

    // Glowing candy-cane boulevard lanterns & festive overhead garlands along the wide approach
    for (let z = 1695; z <= 1785; z += 30) {
      const w = this.halfWidth(z);
      for (const side of [-1, 1]) {
        this.lampAt(this.streetPos(z, side * (w + 2.2), 0), true);
      }
      if (z === 1725) this.streetFestoon(z, 11.5);
    }

    // 4. 48 ANIMATED CELEBRATING TOWNSFOLK & FRIENDLY ГРУММЫ ON THE CHRISTMAS SQUARE!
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

    for (let i = 0; i < 32; i++) {
      const a = (i * TAU) / 32;
      const ringR = 23 + (i % 3) * 5.2;
      const cx = sqX + Math.cos(a) * ringR;
      const cz = sqZ + Math.sin(a) * ringR;
      if (cz < finishZ + 18 && Math.abs(cx - this.centerX(cz)) < 16) continue;
      const cy = this.height(cx, cz);
      const coat = COAT_PALETTE[(i + 2) % COAT_PALETTE.length]!;
      const hat = HAT_PALETTE[(i + 1) % HAT_PALETTE.length]!;
      const faceFinish = Math.atan2(this.centerX(finishZ) - cx, finishZ - cz);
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

  public getExtraColliders(): ObstacleCollider[] {
    return this.extraColliders;
  }
}
