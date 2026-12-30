import { MagicTownWorld } from './MagicTownWorld';
import { DeliveryPlaza } from './DeliveryPlaza';
import { APPROACH, railX, railProfile } from '../physics/Rail';
import * as THREE from 'three';
import { createGltfLoader } from '../core/GltfLoader';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type {
  FenceStretchState,
  GiftItem,
  MegaJump,
  ObstacleCollider,
  PowerUpItem,
  PowerUpKind,
  RiderState,
  SlopeRail,
  SurfaceSampler,
  TrackDefinition,
  TrackFeature,
  TrackFeatureEvent,
  TrackStar,
  Vec3,
  WeatherState,
} from '../core/Contracts';
import { createSnowMaterial, type SnowUniforms } from '../render/SnowMaterial';
import { AlpineMountainRange } from '../render/AlpineMountains';
import { applyMacroRockVariation, applyPBRTexturesToModel, ensureBoxUVs, getLeadedWindowTexture, getPBRTextureSet } from '../render/PBRTextures';
import { createLightBerryGeometry } from '../render/LightBerryGeometry';
import { AlpineResortProps } from './AlpineProps';
import { SlopeGrinchAmbush, type SlopeAmbushEvent } from '../gameplay/SnowballFight';
import type { MovingObstacle } from '../gameplay/RideMoments';
import { PenguinSkiSquad, type PenguinSquadEvent } from './PenguinSkiSquad';
import { IceReflectionLayer } from '../render/IceReflection';
import { LightPools, radialTexture, type LightPool } from '../render/LightPools';
import { LightBeams, type LightBeamSpec } from '../render/LightBeams';

interface GiftVisual {
  id: string;
  golden: boolean;
  root: THREE.Group;
  ring: THREE.Mesh;
  baseY: number;
  phase: number;
  collected: boolean;
  popTimer: number;
  /** In the grip of the magnet: flies after the rider instead of bobbing in place */
  pulled?: boolean;
}

/** A star or a power-up. `root` is placed and animated here, everything inside it is up to the look. */
interface PickupVisual {
  root: THREE.Group;
  /** Resting height */
  baseY: number;
  phase: number;
  collected: boolean;
  popTimer: number;
}

interface BurstParticle {
  px: number;
  py: number;
  pz: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  age: number;
  life: number;
  floorY: number;
  color: THREE.Color;
}

const MAX_BURST_PARTICLES = 96;

interface FeaturePart {
  mesh: THREE.InstancedMesh;
  index: number;
  local: THREE.Matrix4;
}

interface FeatureRecord {
  feature: TrackFeature;
  base: THREE.Matrix4;
  parts: FeaturePart[];
  /** 0 idle, 1 slalom bend, 2 snowman wobble */
  animKind: 0 | 1 | 2;
  animT: number;
  hidden: boolean;
}

interface PendingFirework {
  delay: number;
  origin: THREE.Vector3;
  peakY: number;
  colorIdx: number;
}

interface FireworkRocket {
  position: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  fuseTime: number;
  trailAccum: number;
  colorIdx: number;
}

interface JumpFlagAnim {
  mesh: THREE.Mesh;
  baseYaw: number;
  phase: number;
}

interface TreeSpeciesGroup {
  meshes: THREE.InstancedMesh[];
  localMatrices: THREE.Matrix4[];
}

interface TreeChunkLod {
  minZ: number;
  maxZ: number;
  highMeshes: THREE.InstancedMesh[];
  shadowMeshes: THREE.InstancedMesh[];
  lodMeshes: THREE.InstancedMesh[];
  lastState: number;
}

interface TreeInstanceRecord {
  x: number;
  y: number;
  z: number;
  scaleXZ: number;
  scaleY: number;
  rotY: number;
  tiltX: number;
  tiltZ: number;
  speciesIdx: number;
  instanceIdx: number;
}

interface ActiveTreeShake {
  record: TreeInstanceRecord;
  elapsed: number;
  duration: number;
  amplitude: number;
  dirX: number;
  dirZ: number;
}

interface WildlifeSpectator {
  root: THREE.Object3D;
  head: THREE.Object3D | null;
  kind: 'deer' | 'fox' | 'hare' | 'squirrel';
  baseX: number;
  baseY: number;
  baseZ: number;
  baseYaw: number;
  phase: number;
  cheerLevel: number;
}

/** Kickers at least this tall on red and black pistes get chevrons and an extra pop. */
export const MEGA_JUMP_HEIGHT = 3.5;

/** Mega kickers: a red piste adds ~0.8 m/s along the snow normal at takeoff, a black one ~1.3-2 m/s. */
export function planMegaJumps(track: TrackDefinition): MegaJump[] {
  if (track.difficulty !== 'Red' && track.difficulty !== 'Black') return [];
  const base = track.difficulty === 'Black' ? 1.3 : 0.8;
  return track.jumps
    .filter((j) => j.height >= MEGA_JUMP_HEIGHT)
    .map((j) => ({ ...j, pop: Math.round((base + 0.5 * (j.height - MEGA_JUMP_HEIGHT)) * 100) / 100 }));
}

function featureRandom(seed: number): () => number {
  let s = seed ^ 0x5f3759df;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let n = Math.imul(s ^ (s >>> 15), 1 | s);
    n ^= n + Math.imul(n ^ (n >>> 7), 61 | n);
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic arcade layout: turbo arches, a three-gate bonus slalom and a pair of
 * snowmen take turns every ~150-190 m, never on a kicker, inside a tunnel or on a gift.
 */
export function planTrackFeatures(
  surface: SurfaceSampler,
  track: TrackDefinition,
  gifts: GiftItem[] = [],
): TrackFeature[] {
  const random = featureRandom(track.seed);
  const features: TrackFeature[] = [];
  const length = track.length;
  const tunnels = track.tunnels ?? [];
  const blocked = (z: number) =>
    z < 70 || z > length - 70
    || track.jumps.some((j) => z > j.zStart - 25 && z < j.zEnd + 25)
    || tunnels.some((t) => z > t.zStart - 15 && z < t.zEnd + 15);
  const spanFree = (z: number, span: number) => {
    for (let at = z; at <= z + span; at += 4) if (blocked(at)) return false;
    return !blocked(z + span);
  };
  const clearOfProps = (x: number, z: number, radius: number) =>
    !gifts.some((g) => Math.hypot(g.x - x, g.z - z) < radius + 1.6)
    && surface.getObstaclesNear(z, radius + 3).every((o) => Math.hypot(o.x - x, o.z - z) > o.radius + radius + 1.4);
  const place = (
    kind: TrackFeature['kind'], z: number, lateral: number, radius: number, height: number,
  ): boolean => {
    const c = surface.sampleSurface(0, z);
    const x = c.centerX + lateral * c.trackHalfWidth;
    if (kind === 'snowman' && !clearOfProps(x, z, radius)) return false;
    const dx = surface.sampleSurface(0, z + 3).centerX - surface.sampleSurface(0, z - 3).centerX;
    features.push({
      id: `${track.id}-${kind}-${features.length}`, kind,
      x, y: surface.sampleSurface(x, z).height, z,
      yaw: Math.atan2(dx, 6), radius, height,
    });
    return true;
  };

  if (track.theme === 'cloud_freeride') {
    return features;
  }
  if (track.theme === 'magic_town') {
    for (const z of [230, 468, 1250, 1460]) place('turbo_gate', z, 0, 3.4, 5);
    for (const z of [1605, 1628, 1652]) place('slalom_gate', z, z === 1628 ? -0.18 : 0.18, 2, 2.5);
    place('snowman', 1685, -0.68, 0.55, 0.55);
    place('snowman', 1705, 0.68, 0.55, 0.55);
    return features;
  }
  const patterns = ['turbo', 'slalom', 'snowmen'] as const;
  let turn = Math.floor(random() * patterns.length);
  for (let slot = 105; slot < length - 70; slot += 150 + random() * 40) {
    const pattern = patterns[turn % patterns.length];
    const span = pattern === 'slalom' ? 40 : pattern === 'snowmen' ? 16 : 0;
    let z = slot;
    while (z < slot + 60 && !spanFree(z, span)) z += 5;
    if (z >= slot + 60) continue;
    const side = random() < 0.5 ? -1 : 1;
    if (pattern === 'turbo') {
      const halfWidth = surface.sampleSurface(0, z).trackHalfWidth;
      place('turbo_gate', z, side * 0.12 * random(), Math.min(3.4, halfWidth * 0.3), 5);
    } else if (pattern === 'slalom') {
      for (let i = 0; i < 3; i++) place('slalom_gate', z + i * 20, (i % 2 ? -side : side) * 0.32, 1.7, 2.2);
    } else {
      for (let i = 0; i < 2; i++) {
        const lateral = (i % 2 ? -side : side) * (0.36 + 0.08 * random());
        if (!place('snowman', z + i * 16, lateral, 0.55, 0.55)) place('snowman', z + i * 16, -lateral, 0.55, 0.55);
      }
    }
    turn++;
  }
  return features;
}

export function planRails(surface: SurfaceSampler, track: TrackDefinition, gifts: GiftItem[], features: TrackFeature[]) {
  const rails: SlopeRail[] = [];
  if (track.theme === 'cloud_freeride') {
    return rails;
  }
  if (track.theme === 'magic_town') {
    return [155, 895, 1575].map((zStart, i): SlopeRail => {
      const a = surface.sampleSurface(0, zStart);
      const b = surface.sampleSurface(0, zStart + 24);
      const lane = i % 2 === 0 ? -0.36 : 0.36;
      const xStart = a.centerX + lane * a.trackHalfWidth;
      const xEnd = b.centerX + lane * b.trackHalfWidth;
      const dxDz = (xEnd - xStart) / 24;
      const elevations = [surface.sampleSurface(xStart - dxDz * APPROACH, zStart - APPROACH).height];
      for (let d = 0; d <= 24; d += 2) {
        elevations.push(surface.sampleSurface(xStart + dxDz * d, zStart + d).height + 0.87);
      }
      return {
        id: track.id + '-rail-' + i,
        style: 'down_rail',
        zStart,
        zEnd: zStart + 24,
        x: xStart,
        dxDz,
        height: 0.87,
        elevations,
      };
    });
  }
  const styles = ['box', 'down_rail', 'rainbow'] as const;
  const span = track.length / 3;
  for (let slot = 0; slot < 3; slot++) {
    const style = styles[(slot + track.seed) % 3];
    const length = style === 'rainbow' ? 28 : 24;
    search: for (let offset = 0; offset < span - 110; offset += 4) {
      const start = Math.round(span * slot + 70 + offset);
      const end = start + length;
      const near = (z: number) => z >= start - 9 && z <= end + 7;
      if ([...track.jumps, ...(track.tunnels ?? [])].some(t => t.zStart < end + 15 && t.zEnd > start - 12)
        || features.some(f => near(f.z))) continue;
      const a = surface.sampleSurface(0, start);
      const dxDz = (surface.sampleSurface(0, end).centerX - a.centerX) / length;
      const obstacles = surface.getObstaclesNear(start + length / 2, length / 2 + 10);
      for (const lane of [0.22, -0.22, 0.43, -0.43, 0]) {
        const rail: SlopeRail = {
          id: track.id + '-rail-' + slot, style, zStart: start, zEnd: end,
          x: a.centerX + lane * a.trackHalfWidth * (slot === 1 ? -1 : 1),
          dxDz, height: style === 'box' ? 0.62 : 0.87, elevations: [],
        };
        if (gifts.some(g => near(g.z) && Math.abs(railX(rail, g.z) - g.x) < 3.4)
          || obstacles.some(o => Math.abs(railX(rail, o.z) - o.x) < o.radius + 3)) continue;
        for (let d = -APPROACH; d <= length; d += d < 0 ? APPROACH : 2) {
          const z = start + d;
          const snow = surface.sampleSurface(railX(rail, z), z);
          if (Math.abs(snow.distanceToCenter) > snow.trackHalfWidth - 3) break;
          const arch = style === 'rainbow' ? 1.25 * Math.sin(Math.PI * d / length) : 0;
          rail.elevations.push(snow.height + (d < 0 ? 0 : rail.height + arch));
        }
        if (rail.elevations.length !== length / 2 + 2) continue;
        rails.push(rail);
        break search;
      }
    }
  }
  return rails;
}

/** Pick-ups keep to this share of the piste half-width and this far from the surface of any obstacle. */
const PICKUP_LANE = 0.72;
const PICKUP_CLEARANCE = 2.2;

/** Stretches where the rider is carried along a set line or flies past overhead, out of reach of anything on the snow. */
function isOutOfReach(track: TrackDefinition, z: number): boolean {
  return (track.loops ?? []).some((l) => z > l.zEntry - 80 && z < l.zEntry + l.radius + 15)
    || (track.clockTowers ?? []).some((t) => z > t.z - 66 && z < t.z + 50)
    || track.jumps.some((j) => z > j.zPeak - 2 && z < j.zEnd + 32);
}

function isClearSpot(surface: SurfaceSampler, features: TrackFeature[], x: number, z: number): boolean {
  const s = surface.sampleSurface(x, z);
  return Math.abs(x - s.centerX) <= s.trackHalfWidth * PICKUP_LANE
    && surface.getObstaclesNear(z, 6).every((o) => Math.hypot(o.x - x, o.z - z) >= o.radius + PICKUP_CLEARANCE)
    && features.every((f) => (f.kind !== 'snowman' && f.kind !== 'ice_block')
      || Math.hypot(f.x - x, f.z - z) >= f.radius + PICKUP_CLEARANCE);
}

/** The nearest free spot from `z` on, uphill or downhill, trying `lane` first and then the rest of the piste. */
function findClearSpot(
  surface: SurfaceSampler, track: TrackDefinition, features: TrackFeature[], z: number, lane: number,
  direction: -1 | 1,
): { x: number; z: number } {
  for (let d = 0; d < track.length * 0.05; d += 3) {
    const at = z + d * direction;
    if (isOutOfReach(track, at)) continue;
    const s = surface.sampleSurface(0, at);
    for (const offset of [lane, -lane, lane / 2, -lane / 2, 0]) {
      const x = s.centerX + offset * s.trackHalfWidth;
      if (isClearSpot(surface, features, x, at)) return { x, z: at };
    }
  }
  return { x: surface.sampleSurface(0, z).centerX, z };
}

/**
 * Three stars per track, at about 28%, 58% and 82% of the way. Each one crowns the nearest kicker, rail
 * or gate if there is a free one around, and otherwise waits on the side of the piste.
 */
export function planTrackStars(
  surface: SurfaceSampler,
  track: TrackDefinition,
  rails: SlopeRail[],
  megaJumps: MegaJump[],
  features: TrackFeature[],
): TrackStar[] {
  const centerX = (z: number) => surface.sampleSurface(0, z).centerX;
  const snow = (x: number, z: number) => surface.sampleSurface(x, z).height;
  const anchors: Vec3[] = [
    // Just past the lip, where a jump takes off
    ...megaJumps.map((j) => {
      const z = j.zPeak + 2, x = centerX(z) + j.xOffset;
      return { x, y: snow(x, z) + 2, z };
    }),
    ...[
      ...rails.map((r) => {
        const z = (r.zStart + r.zEnd) / 2;
        return { x: railX(r, z), y: railProfile(r, z).y + 1.1, z };
      }),
      ...features.filter((f) => f.kind === 'turbo_gate' || f.kind === 'slalom_gate')
        .map((f) => ({ x: f.x, y: snow(f.x, f.z) + 1.2, z: f.z })),
    ].filter((a) => !isOutOfReach(track, a.z)),
  ];
  return ([0.28, 0.58, 0.82] as const).map((share, i) => {
    const target = track.length * share;
    const anchor = anchors
      .filter((a) => a.z > target - track.length * 0.06 && a.z < target + track.length * 0.02
        && isClearSpot(surface, features, a.x, a.z))
      .sort((a, b) => Math.abs(a.z - target) - Math.abs(b.z - target))[0];
    let spot = anchor;
    if (!spot) {
      const { x, z } = findClearSpot(surface, track, features, target, i % 2 ? -0.45 : 0.45, -1);
      spot = { x, y: snow(x, z) + 1.2, z };
    }
    const index = i as 0 | 1 | 2;
    return { id: `${track.id}-star-${i}`, trackId: track.id, index, ...spot, collectedThisRun: false, alreadyOwned: false };
  });
}

/**
 * Two magnets and two shields in turn, at about 18%, 40%, 64% and 85% of the way. They look for room downhill
 * and the stars uphill, so that the two never end up in one place.
 */
export function planTrackPowerUps(
  surface: SurfaceSampler, track: TrackDefinition, features: TrackFeature[],
): PowerUpItem[] {
  return [0.18, 0.4, 0.64, 0.85].map((share, i) => {
    const { x, z } = findClearSpot(surface, track, features, track.length * share, i % 2 ? 0.3 : -0.3, 1);
    return {
      id: `${track.id}-powerup-${i}`, kind: i % 2 ? 'shield' : 'magnet',
      x, y: surface.sampleSurface(x, z).height + 1.1, z, collected: false,
    };
  });
}

/** The physics view of a piste with its arcade features and mega-kicker pops attached. */
export function withArcadeFeatures(
  surface: SurfaceSampler,
  features: TrackFeature[],
  megaJumps: MegaJump[],
  rails: SlopeRail[] = [],
): SurfaceSampler {
  return {
    sampleSurface: (x, z) => surface.sampleSurface(x, z),
    getTrackLength: () => surface.getTrackLength(),
    getObstaclesNear: (z, radiusZ) => surface.getObstaclesNear(z, radiusZ),
    getFenceSegments: () => surface.getFenceSegments?.() ?? [],
    getTunnels: () => surface.getTunnels?.() ?? [],
    getLoops: () => surface.getLoops?.() ?? [],
    getClockTowers: () => surface.getClockTowers?.() ?? [],
    getMegaJumps: () => megaJumps,
    getFeatures: () => features,
    getRails: () => rails,
  };
}

export class SlopeWorld {
  public readonly group: THREE.Group;
  /** Turbo arches, bonus slalom gates and snowmen shared 1:1 with RiderPhysics */
  public readonly rails: SlopeRail[];
  public readonly features: TrackFeature[];
  public readonly megaJumps: MegaJump[];
  public readonly stars: TrackStar[];
  public readonly powerUps: PowerUpItem[];

  private readonly surface: SurfaceSampler;
  private readonly track: TrackDefinition;
  private readonly gifts: GiftItem[];
  private readonly obstacles: ObstacleCollider[];
  private readonly snowUniforms?: SnowUniforms;

  private readonly loader = createGltfLoader();
  private readonly disposableGeos: THREE.BufferGeometry[] = [];
  private readonly disposableMats: THREE.Material[] = [];
  private readonly disposableTextures: THREE.Texture[] = [];

  private readonly giftVisuals = new Map<string, GiftVisual>();
  private readonly starVisuals = new Map<string, PickupVisual & { core: THREE.Mesh; halo: THREE.Sprite; inner: THREE.Mesh; outline: THREE.Mesh }>();
  private readonly powerUpVisuals = new Map<string, PickupVisual>();
  private starLooks: {
    new: { core: THREE.MeshStandardMaterial; halo: THREE.SpriteMaterial; inner: THREE.MeshBasicMaterial; outline: THREE.MeshBasicMaterial };
    owned: { core: THREE.MeshStandardMaterial; halo: THREE.SpriteMaterial; inner: THREE.MeshBasicMaterial; outline: THREE.MeshBasicMaterial };
  } | null = null;
  private readonly burstParticles: BurstParticle[] = [];
  private readonly burstMesh: THREE.InstancedMesh;
  private readonly burstDummy = new THREE.Object3D();
  private readonly burstTmpColor = new THREE.Color();
  private readonly burstGeo: THREE.BufferGeometry;
  private readonly burstGoldMat: THREE.MeshStandardMaterial;
  private readonly burstRedMat: THREE.MeshStandardMaterial;

  // Arcade track features (turbo arches, bonus slalom gates, snowmen, mega-kicker chevrons)
  private readonly featureRecords = new Map<string, FeatureRecord>();
  private readonly activeFeatureAnims: FeatureRecord[] = [];
  private chevronFlatGeo: THREE.BufferGeometry | null = null;
  private chevronSignGeo: THREE.BufferGeometry | null = null;
  private turboBlueMat: THREE.MeshStandardMaterial | null = null;
  private turboGoldMat: THREE.MeshStandardMaterial | null = null;
  private chevGoldMat: THREE.MeshStandardMaterial | null = null;
  private chevCyanMat: THREE.MeshStandardMaterial | null = null;
  private snowChunkMat: THREE.MeshStandardMaterial | null = null;
  private turboFlash = 0;
  private readonly featTmpA = new THREE.Matrix4();
  private readonly featTmpB = new THREE.Matrix4();
  private readonly featTmpC = new THREE.Matrix4();

  // Jump flags & finish line celebration fireworks
  private readonly jumpFlagAnims: JumpFlagAnim[] = [];
  private readonly wildlifeSpectators: WildlifeSpectator[] = [];
  private readonly slalomGateRoots: Array<{ root: THREE.Object3D; z: number }> = [];
  private readonly slopeChaletRoots: Array<{ root: THREE.Object3D; z: number }> = [];
  private readonly finishArchOrigin = new THREE.Vector3();
  private readonly pendingFireworks: PendingFirework[] = [];
  private readonly fireworkRockets: FireworkRocket[] = [];
  public needsFinishWarmup = true;
  private readonly finishEffects = new THREE.Group();
  private readonly fireworkColors = [0xffd43b, 0xff3b5c, 0x38bdf8, 0x34d399].map(hex => new THREE.Color(hex));
  private readonly sparks = Array.from({ length: 260 }, () => ({
    position: new THREE.Vector3(), vel: new THREE.Vector3(), age: 0, life: 0, scale: 0, color: 0,
  }));
  private sparkCursor = 0;
  private readonly particles: THREE.InstancedMesh;
  private readonly particleMatrix = new THREE.Matrix4();
  private readonly flashes: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] = [];
  private fireworkOnPop?: () => void;

  private delivery?: DeliveryPlaza;
  private deliveryLight?: { light: THREE.PointLight; intensity: number };
  private finishArch: THREE.Group | null = null;
  private mountainRange: AlpineMountainRange | null = null;
  private resortProps: AlpineResortProps | null = null;
  private town?: MagicTownWorld;
  private grinchAmbush: SlopeGrinchAmbush | null = null;
  private penguinSquad: PenguinSkiSquad | null = null;
  private iceReflections: IceReflectionLayer | null = null;
  private cloudSea: THREE.InstancedMesh | null = null;
  private cloudSeaData: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number; ry: number; phase: number; drift: number }> = [];
  private cloudAnimAccum = 0.05;
  private readonly cloudDummy = new THREE.Object3D();
  private nightTrailGroup: THREE.Group | null = null;
  private nightLightPools: LightPools | null = null;
  private readonly beamSpecs: LightBeamSpec[] = [];
  private beams: LightBeams | null = null;
  private nightMotes: THREE.Points | null = null;
  private iceReflectionsEnabled = false;
  private fastTerrain = false;
  private built = false;

  // Shared in-memory GLB template cache so tracks never re-fetch or re-parse 20 MB of models
  private static readonly sharedLoader = createGltfLoader();
  private static readonly glbSceneCache = new Map<string, Promise<THREE.Group | null>>();

  private static preloadStarted = false;

  public static preloadAssets(): void {
    if (SlopeWorld.preloadStarted) return;
    SlopeWorld.preloadStarted = true;
    const queue: Array<[string, ('tree' | 'props' | 'town' | 'chalets')?]> = [
      ['./assets/spruce.glb?v=10', 'tree'],
      ['./assets/props.glb?v=7', 'props'],
      ['./assets/wildlife.glb?v=4'],
      ['./assets/penguins.glb?v=3'],
      ['./assets/alpine_chalets.glb?v=4', 'chalets'],
    ];
    let idx = 0;
    const scheduleNext = () => {
      if (idx >= queue.length) return;
      const run = () => {
        const entry = queue[idx++];
        if (!entry) return;
        void SlopeWorld.loadCachedGltf(entry[0], entry[1]).finally(() => {
          globalThis.setTimeout(scheduleNext, 900);
        });
      };
      if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
        (window as Window & { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number })
          .requestIdleCallback(run, { timeout: 1200 });
      } else {
        globalThis.setTimeout(run, 400);
      }
    };
    scheduleNext();
  }

  private static loadCachedGltf(
    url: string,
    pbrKind?: 'tree' | 'props' | 'town' | 'chalets',
  ): Promise<THREE.Group | null> {
    const existing = SlopeWorld.glbSceneCache.get(url);
    if (existing) return existing;
    const promise = SlopeWorld.sharedLoader
      .loadAsync(url)
      .then((gltf) => {
        if (pbrKind) applyPBRTexturesToModel(gltf.scene, pbrKind);
        gltf.scene.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            if (obj.geometry) obj.geometry.userData.__sharedGlbTemplate = true;
            if (Array.isArray(obj.material)) {
              obj.material.forEach((m) => { m.userData.__sharedGlbTemplate = true; });
            } else if (obj.material) {
              obj.material.userData.__sharedGlbTemplate = true;
            }
          }
        });
        return gltf.scene;
      })
      .catch(() => null);
    SlopeWorld.glbSceneCache.set(url, promise);
    return promise;
  }

  // Physical 3D tree impact wobble state (zero idle per-frame cost)
  private readonly treeSpeciesGroups: TreeSpeciesGroup[] = [];
  private readonly treeChunkLods: TreeChunkLod[] = [];
  private lastTreeFocusZ = 0;
  private readonly tunnelLightAnchors: Array<{ x: number; y: number; z: number; color: number; intensity: number }> = [];
  private tunnelPoolLights: THREE.PointLight[] = [];
  private readonly treeRecords: TreeInstanceRecord[] = [];
  private readonly activeTreeShakes: ActiveTreeShake[] = [];
  private readonly shakeDummy = new THREE.Object3D();
  private readonly shakeCombinedMat = new THREE.Matrix4();
  private readonly shakeQuatBase = new THREE.Quaternion();
  private readonly shakeQuatImpact = new THREE.Quaternion();
  private readonly shakeEulerBase = new THREE.Euler(0, 0, 0, 'XYZ');
  private readonly shakeAxis = new THREE.Vector3();

  constructor(
    surface: SurfaceSampler,
    track: TrackDefinition,
    gifts: GiftItem[],
    obstacles: ObstacleCollider[],
    snowUniforms?: SnowUniforms,
    private readonly mobileLite = false,
  ) {
    this.group = new THREE.Group();
    this.group.name = `SlopeWorld_${track.id}`;
    this.surface = surface;
    this.track = track;
    this.gifts = gifts;
    this.obstacles = obstacles;
    this.snowUniforms = snowUniforms;
    this.features = planTrackFeatures(surface, track, gifts);
    this.rails = planRails(surface, track, gifts, this.features);
    this.megaJumps = planMegaJumps(track);
    this.stars = planTrackStars(surface, track, this.rails, this.megaJumps, this.features);
    this.powerUps = planTrackPowerUps(surface, track, this.features);

    this.burstGeo = this.trackGeo(new THREE.OctahedronGeometry(0.11, 0));
    this.burstGoldMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffe066,
        emissive: new THREE.Color(0xffb703),
        emissiveIntensity: 2.2,
        roughness: 0.2,
      }),
    );
    this.burstRedMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xff6b6b,
        emissive: new THREE.Color(0xff3b3b),
        emissiveIntensity: 1.9,
        roughness: 0.25,
      }),
    );
    // Single pre-allocated pooled InstancedMesh for all gameplay bursts (gifts, stars, gates, snowmen, near-miss)
    // Eliminates runtime new THREE.Mesh / group.add / VAO churn & GC spikes mid-ride.
    const burstPoolMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.55,
        roughness: 0.25,
        metalness: 0.1,
      }),
    );
    this.burstMesh = new THREE.InstancedMesh(this.burstGeo, burstPoolMat, MAX_BURST_PARTICLES);
    this.burstMesh.name = 'SlopeBurstParticlesPool';
    this.burstMesh.setColorAt(0, new THREE.Color(0xffe066));
    this.burstMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.burstMesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    this.burstMesh.count = 0;
    this.burstMesh.frustumCulled = false;
    this.burstMesh.visible = false;

    const additive = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false };
    this.particles = new THREE.InstancedMesh(
      this.trackGeo(new THREE.OctahedronGeometry(0.16)),
      this.trackMat(new THREE.MeshBasicMaterial(additive)), this.sparks.length + 10);
    this.particles.setColorAt(0, this.fireworkColors[0]); // Compile with instance colors from the start.
    this.particles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.particles.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    this.particles.count = 0;
    this.particles.frustumCulled = false;
    this.particles.visible = false;
    this.finishEffects.add(this.particles);
    this.finishEffects.add(this.burstMesh);

    const pixels = new Uint8Array(64 * 64 * 4).fill(255);
    for (let i = 0; i < 64 * 64; i++) {
      const distance = Math.hypot(i % 64 - 31.5, Math.floor(i / 64) - 31.5) / 32;
      pixels[i * 4 + 3] = 255 * Math.max(0, 1 - distance) ** 2;
    }
    const map = new THREE.DataTexture(pixels, 64, 64);
    map.magFilter = map.minFilter = THREE.LinearFilter;
    map.needsUpdate = true;
    this.disposableTextures.push(map);
    const plane = this.trackGeo(new THREE.PlaneGeometry(12, 12));
    for (let i = 0; i < 10; i++) {
      const halo = new THREE.Mesh(plane, this.trackMat(new THREE.MeshBasicMaterial({ ...additive, map })));
      halo.rotation.y = Math.PI; // Face uphill, towards the chase camera.
      halo.visible = false;
      this.flashes.push(halo);
      this.finishEffects.add(halo);
    }
    this.group.add(this.finishEffects);
  }

  // Exercise the real render pass once, including GPU buffers and driver pipelines
  // that renderer.compile alone does not initialize. Collapse the set for this frame.
  public warmFinishEffects(render: () => void): void {
    const hidden: THREE.Object3D[] = [];
    const culled: THREE.Mesh[] = [];
    const empty: THREE.InstancedMesh[] = [];
    this.finishEffects.scale.setScalar(0);
    this.finishEffects.traverse(obj => {
      if (!obj.visible) {
        hidden.push(obj);
        obj.visible = true;
      }
      if (obj instanceof THREE.Mesh && obj.frustumCulled) {
        culled.push(obj);
        obj.frustumCulled = false;
      }
      if (obj instanceof THREE.InstancedMesh && !obj.count) {
        empty.push(obj);
        obj.count = 1;
      }
    });
    try {
      render();
      this.needsFinishWarmup = false;
    } finally {
      this.finishEffects.scale.setScalar(1);
      for (const obj of hidden) obj.visible = false;
      for (const mesh of culled) mesh.frustumCulled = true;
      for (const batch of empty) batch.count = 0;
    }
  }

  public async build(): Promise<void> {
    if (this.built) return;
    this.built = true;

    const snowMat = createSnowMaterial(this.snowUniforms);
    this.disposableMats.push(snowMat);

    // 1. High-resolution continuous snow terrain mesh sampled directly from surface.sampleSurface(x, z)
    this.buildTerrainMesh(snowMat);

    // 2. Towering Matterhorn-inspired Alpine mountain range surrounding the valley
    this.buildMountainRange();

    // 3. Load optional GLB assets from shared cache (zero repeat fetch/parse on track switches!)
    const town = this.track.theme === 'magic_town';
    const isFreeride = this.track.theme === 'cloud_freeride';
    const isNightAurora = this.track.theme === 'night_aurora';
    const [spruceRoot, propsRoot, wildlifeRoot, penguinsRoot, townGlb, chaletsRoot] = await Promise.all([
      SlopeWorld.loadCachedGltf('./assets/spruce.glb?v=10', 'tree'),
      SlopeWorld.loadCachedGltf('./assets/props.glb?v=7', 'props'),
      town || isFreeride ? null : SlopeWorld.loadCachedGltf('./assets/wildlife.glb?v=4'),
      SlopeWorld.loadCachedGltf('./assets/penguins.glb?v=3'),
      town ? SlopeWorld.loadCachedGltf('./assets/magic_town.glb?v=4', 'town') : null,
      town || isFreeride ? null : SlopeWorld.loadCachedGltf('./assets/alpine_chalets.glb?v=4', 'chalets'),
    ]);

    // 4. Instanced forest + rocks + slalom gates + mountain/ice tunnels + wildlife spectators + piste markers + jump kickers + living resort props + finish arch
    if (town) {
      this.buildFinishArch(propsRoot);
      this.town = new MagicTownWorld(this.track, this.surface, townGlb, spruceRoot, this.mobileLite, this.beamSpecs);
      this.surface.registerObstacles?.(this.town.getExtraColliders());
      this.group.add(this.town.root);
    } else if (isFreeride) {
      // Pure wild high-mountain powder freeride: zero lifts, zero huts, zero fences, zero piste markers, zero Grumm ambush!
      this.buildObstaclesAndForest(spruceRoot, propsRoot);
      this.buildCloudSea();
    } else {
      this.buildObstaclesAndForest(spruceRoot, propsRoot);
      if (this.track.theme === 'golden_valley') {
        this.buildGoldenValleyVillage(chaletsRoot);
      }
      this.buildTunnels();
      this.buildSpectatorWildlife(wildlifeRoot);
      this.buildPisteMarkers();
      this.buildJumpMarkers();
      this.buildMegaJumpChevrons();

      this.resortProps = new AlpineResortProps(this.surface, this.track, chaletsRoot);
      this.resortProps.build();
      this.surface.registerObstacles?.(this.resortProps.getStructureColliders());
      applyPBRTexturesToModel(this.resortProps.group, 'props');
      this.group.add(this.resortProps.group);

      this.grinchAmbush = new SlopeGrinchAmbush(this.surface, this.track);
      this.group.add(this.grinchAmbush.group);

      if (isNightAurora) {
        this.buildNightTrailLights();
      }
    }
    this.buildArcadeFeatures();
    this.buildRails();
    if (!town) {
      this.buildFinishArch(propsRoot);
      this.beams = new LightBeams(this.beamSpecs, !this.mobileLite);
      this.group.add(this.beams);
    }

    // Random roving squad of 3–4 skiing penguins in scarves & hats across every track
    this.penguinSquad = new PenguinSkiSquad(this.surface, this.track, Math.random, undefined, penguinsRoot);
    this.group.add(this.penguinSquad.group);

    // Ultra planar ice reflections (active only on Ultra / Apple Silicon profile)
    this.iceReflections = new IceReflectionLayer(this.surface, this.track);
    this.iceReflections.setEnabled(this.iceReflectionsEnabled);
    this.group.add(this.iceReflections.group);

    // 5. Animated 3D Gifts with glowing sparkle rings
    this.buildGifts(propsRoot);
    this.buildPickups();
    this.applyDistanceCulling(0);
    this.freezeStaticSubtrees();
  }

  private freezeStaticSubtrees(): void {
    const skip = new Set<THREE.Object3D>();
    for (const f of this.jumpFlagAnims) skip.add(f.mesh);
    for (const w of this.wildlifeSpectators) skip.add(w.root);
    for (const v of this.giftVisuals.values()) skip.add(v.root);
    for (const v of this.starVisuals.values()) skip.add(v.root);
    for (const v of this.powerUpVisuals.values()) skip.add(v.root);
    if (this.penguinSquad) skip.add(this.penguinSquad.group);
    if (this.grinchAmbush) skip.add(this.grinchAmbush.group);
    if (this.resortProps) skip.add(this.resortProps.group);
    if (this.town) skip.add(this.town.root);
    if (this.iceReflections) skip.add(this.iceReflections.group);
    if (this.cloudSea) skip.add(this.cloudSea);
    if (this.finishEffects) skip.add(this.finishEffects);
    if (this.beams) skip.add(this.beams);
    if (this.nightMotes) skip.add(this.nightMotes);

    const freezeNode = (obj: THREE.Object3D) => {
      if (skip.has(obj)) return;
      const n = obj.name || '';
      if (
        n.includes('Lift') ||
        n.includes('Chair') ||
        n.includes('Gondola') ||
        n.includes('Cable') ||
        n.includes('Flag') ||
        n.includes('Banner') ||
        n.includes('BNet') ||
        n.includes('Fence') ||
        n.includes('Smoke') ||
        n.includes('Actor') ||
        n.includes('Skater') ||
        n.includes('Carousel') ||
        n.includes('Ferris') ||
        n.includes('Train') ||
        n.includes('Delivery')
      ) {
        return;
      }
      obj.updateMatrix();
      obj.matrixAutoUpdate = false;
      for (let i = 0; i < obj.children.length; i++) {
        freezeNode(obj.children[i]!);
      }
    };

    this.group.updateMatrixWorld(true);
    for (let i = 0; i < this.group.children.length; i++) {
      freezeNode(this.group.children[i]!);
    }
    this.group.updateMatrix();
    this.group.matrixAutoUpdate = false;
  }

  /**
   * Sculpted vaulted Alpine rock & glacier-ice tunnels passing straight through the mountain,
   * complete with exterior snow-capped cliff ridges, portal arch frames, timber ribs / icicles,
   * and warm glowing interior Alpine lanterns.
   */
  private static cachedGlacialIceTex: { map: THREE.CanvasTexture; normalMap: THREE.CanvasTexture } | null = null;

  private createGlacialIceTexture(): { map: THREE.CanvasTexture; normalMap: THREE.CanvasTexture } | null {
    if (SlopeWorld.cachedGlacialIceTex) return SlopeWorld.cachedGlacialIceTex;
    if (typeof document === 'undefined') return null;
    const size = 256;
    const colorCanvas = document.createElement('canvas');
    colorCanvas.width = size;
    colorCanvas.height = size;
    const ctx = colorCanvas.getContext('2d');
    if (!ctx) return null;

    // Rich frosted Alpine glacier strata (deep ice blue → frosty cyan-white veins → packed snow streaks)
    const grad = ctx.createLinearGradient(0, 0, 0, size);
    grad.addColorStop(0.0, '#6bb8dc');
    grad.addColorStop(0.24, '#8ed2ee');
    grad.addColorStop(0.5, '#59a6cf');
    grad.addColorStop(0.76, '#9bd9f2');
    grad.addColorStop(1.0, '#6bb8dc');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Horizontal & diagonal carved glacial stratification bands
    for (let i = 0; i < 36; i++) {
      const y = (i / 36) * size;
      const h = 4 + (i % 5) * 3.5;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(225, 248, 255, 0.28)' : 'rgba(22, 82, 122, 0.26)';
      ctx.beginPath();
      ctx.moveTo(0, y);
      for (let x = 0; x <= size; x += 32) {
        const dy = Math.sin((x / size) * Math.PI * 2 + i * 0.9) * 5.5;
        ctx.lineTo(x, y + dy);
      }
      for (let x = size; x >= 0; x -= 32) {
        const dy = Math.sin((x / size) * Math.PI * 2 + i * 0.9 + 0.4) * 5.5;
        ctx.lineTo(x, y + h + dy);
      }
      ctx.closePath();
      ctx.fill();
    }

    // Chiseled crystalline fractures & frost veins
    for (let c = 0; c < 48; c++) {
      const x0 = (c * 73) % size;
      const y0 = (c * 41) % size;
      ctx.strokeStyle = c % 3 === 0 ? 'rgba(240, 252, 255, 0.55)' : 'rgba(18, 66, 102, 0.42)';
      ctx.lineWidth = c % 4 === 0 ? 2.2 : 1.1;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x0 + ((c * 29) % 44) - 22, y0 + 18 + (c % 26));
      ctx.lineTo(x0 + ((c * 17) % 52) - 26, y0 + 38 + (c % 30));
      ctx.stroke();
    }

    // Build matching carved relief height → tangent-space normal map
    const nCanvas = document.createElement('canvas');
    nCanvas.width = size;
    nCanvas.height = size;
    const nCtx = nCanvas.getContext('2d');
    if (!nCtx) return null;
    const srcData = ctx.getImageData(0, 0, size, size).data;
    const nImg = nCtx.createImageData(size, size);
    const luma = (x: number, y: number) => {
      const wx = ((x % size) + size) % size;
      const wy = ((y % size) + size) % size;
      const idx = (wy * size + wx) * 4;
      return (srcData[idx]! * 0.3 + srcData[idx + 1]! * 0.5 + srcData[idx + 2]! * 0.2) / 255;
    };
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dx = (luma(x + 1, y) - luma(x - 1, y)) * 4.2;
        const dy = (luma(x, y + 1) - luma(x, y - 1)) * 4.2;
        const inv = 1 / Math.hypot(dx, dy, 1);
        const idx = (y * size + x) * 4;
        nImg.data[idx] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
        nImg.data[idx + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
        nImg.data[idx + 2] = Math.round((inv * 0.5 + 0.5) * 255);
        nImg.data[idx + 3] = 255;
      }
    }
    nCtx.putImageData(nImg, 0, 0);

    const map = new THREE.CanvasTexture(colorCanvas);
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.colorSpace = THREE.SRGBColorSpace;
    const normalMap = new THREE.CanvasTexture(nCanvas);
    normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;
    SlopeWorld.cachedGlacialIceTex = { map, normalMap };
    return SlopeWorld.cachedGlacialIceTex;
  }

  private buildTunnels(): void {
    const tunnels = this.track.tunnels;
    if (!tunnels || tunnels.length === 0) return;

    const rockSet = getPBRTextureSet('graniteRock');
    const woodSet = getPBRTextureSet('woodLog');

    const rockInnerMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x5c6472,
        map: rockSet.map,
        normalMap: rockSet.normalMap,
        roughnessMap: rockSet.roughnessMap,
        normalScale: new THREE.Vector2(1.15, 1.15),
        roughness: 0.92,
        metalness: 0.04,
        side: THREE.DoubleSide,
      }),
    );

    const rockOuterMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x6f7a8b,
        map: rockSet.map,
        normalMap: rockSet.normalMap,
        roughnessMap: rockSet.roughnessMap,
        normalScale: new THREE.Vector2(1.0, 1.0),
        roughness: 0.9,
        metalness: 0.03,
        side: THREE.DoubleSide,
      }),
    );

    const glacierTex = this.createGlacialIceTexture();
    const iceInnerMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xbfeaff,
        emissive: new THREE.Color(0x16496b),
        emissiveIntensity: 0.28,
        ...(glacierTex ? { map: glacierTex.map, normalMap: glacierTex.normalMap } : { normalMap: rockSet.normalMap }),
        normalScale: new THREE.Vector2(1.45, 1.45),
        roughness: 0.52,
        metalness: 0.04,
        side: THREE.DoubleSide,
      }),
    );

    const iceOuterMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xb8e2f8,
        emissive: new THREE.Color(0x123852),
        emissiveIntensity: 0.16,
        ...(glacierTex ? { map: glacierTex.map, normalMap: glacierTex.normalMap } : { normalMap: rockSet.normalMap }),
        normalScale: new THREE.Vector2(1.25, 1.25),
        roughness: 0.62,
        metalness: 0.03,
        side: THREE.DoubleSide,
      }),
    );

    const snowCapMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xeef5ff,
        roughness: 0.84,
        metalness: 0.02,
      }),
    );

    const timberMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x5c3c24,
        map: woodSet.map,
        normalMap: woodSet.normalMap,
        roughnessMap: woodSet.roughnessMap,
        normalScale: new THREE.Vector2(0.75, 0.75),
        roughness: 0.86,
      }),
    );

    const icicleMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc2f0ff,
        emissive: new THREE.Color(0x3ba6d8),
        emissiveIntensity: 0.42,
        roughness: 0.14,
        metalness: 0.1,
      }),
    );

    const lanternBulbMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xfff0c2,
        emissive: new THREE.Color(0xffb444),
        emissiveIntensity: 3.1,
        roughness: 0.16,
      }),
    );

    const lanternBracketMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x20252e,
        roughness: 0.48,
        metalness: 0.78,
      }),
    );

    const icicleGeo = this.trackGeo(new THREE.ConeGeometry(0.16, 1.35, 6));
    icicleGeo.rotateX(Math.PI);
    const lanternGlassGeo = this.trackGeo(new THREE.CylinderGeometry(0.20, 0.14, 0.42, 6));
    const lanternHoodGeo = this.trackGeo(new THREE.ConeGeometry(0.28, 0.18, 6));
    const lanternBaseGeo = this.trackGeo(new THREE.CylinderGeometry(0.16, 0.11, 0.08, 6));
    const sconceArmCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.12, -0.26),
      new THREE.Vector3(0, 0.24, -0.08),
      new THREE.Vector3(0, 0.22, 0.06),
      new THREE.Vector3(0, 0.14, 0.08),
    ]);
    const bracketGeo = this.trackGeo(new THREE.TubeGeometry(sconceArmCurve, 10, 0.032, 6, false));

    for (const tunnel of tunnels) {
      const isIce = tunnel.kind === 'ice';
      const innerMat = isIce ? iceInnerMat : rockInnerMat;
      const outerMat = isIce ? iceOuterMat : rockOuterMat;
      const len = tunnel.zEnd - tunnel.zStart;
      const steps = Math.max(14, Math.ceil(len / 6.5));
      const archSegs = 18;
      const ridgeSegs = 12;

      const stations: Array<{
        z: number;
        cx: number;
        hw: number;
        yBase: number;
        h: number;
      }> = [];

      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const z = tunnel.zStart + u * len;
        const c = this.surface.sampleSurface(0, z);
        const hw = c.trackHalfWidth + 2.3;
        const yL = this.surface.sampleSurface(c.centerX - hw, z).height;
        const yR = this.surface.sampleSurface(c.centerX + hw, z).height;
        const yBase = Math.min(c.height, yL, yR) - 0.6;
        stations.push({ z, cx: c.centerX, hw, yBase, h: tunnel.height });
      }

      // 1. Inner vaulted rock/ice shell (carved mountain ceiling & walls)
      const inPos: number[] = [];
      const inUv: number[] = [];
      const inIdx: number[] = [];

      for (let i = 0; i <= steps; i++) {
        const st = stations[i];
        const vCoord = (st.z - tunnel.zStart) * 0.14;
        for (let a = 0; a <= archSegs; a++) {
          const af = a / archSegs;
          const theta = -0.06 * Math.PI + af * 1.12 * Math.PI;
          const jitter =
            i === 0 || i === steps
              ? 0.14 * Math.sin(a * 2.3)
              : (Math.sin(i * 1.9 + a * 2.7) * 0.44 + Math.cos(i * 3.1 - a * 1.8) * 0.26) *
                Math.sin(Math.max(0, Math.min(Math.PI, theta)));
          const rx = st.hw + jitter;
          const ry = st.h + jitter * 0.65;
          const px = st.cx + Math.cos(theta) * rx;
          const py = st.yBase + Math.sin(theta) * ry;
          inPos.push(px, py, st.z);
          inUv.push(af * 3.5, vCoord);
        }
      }

      const rowStride = archSegs + 1;
      for (let i = 0; i < steps; i++) {
        for (let a = 0; a < archSegs; a++) {
          const v00 = i * rowStride + a;
          const v10 = (i + 1) * rowStride + a;
          const v01 = v00 + 1;
          const v11 = v10 + 1;
          inIdx.push(v00, v01, v10, v01, v11, v10);
        }
      }

      const innerGeo = this.trackGeo(new THREE.BufferGeometry());
      innerGeo.setAttribute('position', new THREE.Float32BufferAttribute(inPos, 3));
      innerGeo.setAttribute('uv', new THREE.Float32BufferAttribute(inUv, 2));
      innerGeo.setIndex(inIdx);
      innerGeo.computeVertexNormals();
      const innerMesh = new THREE.Mesh(innerGeo, innerMat);
      innerMesh.receiveShadow = true;
      innerMesh.castShadow = true;
      this.group.add(innerMesh);

      // 2. Massive exterior mountain ridge & snow cap arching over the tunnel
      const outPos: number[] = [];
      const outUv: number[] = [];
      const outIdx: number[] = [];
      const capPos: number[] = [];
      const capIdx: number[] = [];

      for (let i = 0; i <= steps; i++) {
        const st = stations[i];
        const u = i / steps;
        // Taper the mountain peak slightly at portal ends for a realistic rock ridge
        const longitudinalArch = 0.62 + 0.38 * Math.sin(u * Math.PI);
        const outerHalfSpan = st.hw + 21.0;
        const outerHeight = st.h + (9.5 + 7.0 * longitudinalArch);
        const vCoord = (st.z - tunnel.zStart) * 0.08;

        for (let a = 0; a <= ridgeSegs; a++) {
          const af = a / ridgeSegs;
          const theta = -0.14 * Math.PI + af * 1.28 * Math.PI;
          const crag =
            Math.sin(i * 1.45 + a * 2.1) * 1.55 + Math.cos(i * 2.6 - a * 1.3) * 0.85;
          const px = st.cx + Math.cos(theta) * (outerHalfSpan + crag * 0.6);
          const py = st.yBase - 2.2 + Math.sin(theta) * (outerHeight + crag);
          outPos.push(px, py, st.z);
          outUv.push(af * 4.0, vCoord);

          // Snow blanket along upper half of the mountain ridge
          const capPy = py + (Math.sin(theta) > 0.35 ? 0.42 : -1.2);
          capPos.push(px, capPy, st.z);
        }
      }

      const outStride = ridgeSegs + 1;
      for (let i = 0; i < steps; i++) {
        for (let a = 0; a < ridgeSegs; a++) {
          const v00 = i * outStride + a;
          const v10 = (i + 1) * outStride + a;
          const v01 = v00 + 1;
          const v11 = v10 + 1;
          outIdx.push(v00, v10, v01, v01, v10, v11);
          if (a >= 2 && a <= ridgeSegs - 3) {
            capIdx.push(v00, v10, v01, v01, v10, v11);
          }
        }
      }

      const outerGeo = this.trackGeo(new THREE.BufferGeometry());
      outerGeo.setAttribute('position', new THREE.Float32BufferAttribute(outPos, 3));
      outerGeo.setAttribute('uv', new THREE.Float32BufferAttribute(outUv, 2));
      outerGeo.setIndex(outIdx);
      outerGeo.computeVertexNormals();
      const outerMesh = new THREE.Mesh(outerGeo, outerMat);
      outerMesh.castShadow = true;
      outerMesh.receiveShadow = true;
      this.group.add(outerMesh);

      const capGeo = this.trackGeo(new THREE.BufferGeometry());
      capGeo.setAttribute('position', new THREE.Float32BufferAttribute(capPos, 3));
      capGeo.setIndex(capIdx);
      capGeo.computeVertexNormals();
      const capMesh = new THREE.Mesh(capGeo, snowCapMat);
      capMesh.receiveShadow = true;
      this.group.add(capMesh);

      // 3. Thick front & back mountain portal facades closing the gap between inner & outer shells
      for (const endIdx of [0, steps]) {
        const st = stations[endIdx];
        const facePos: number[] = [];
        const faceUv: number[] = [];
        const faceIdx: number[] = [];
        const segs = 14;
        const outerHalfSpan = st.hw + 21.0;
        const outerHeight = st.h + 13.8;
        const flip = endIdx === steps;

        for (let a = 0; a <= segs; a++) {
          const af = a / segs;
          const theta = -0.05 * Math.PI + af * 1.1 * Math.PI;
          const inX = st.cx + Math.cos(theta) * st.hw;
          const inY = st.yBase + Math.sin(theta) * st.h;
          const crag = Math.sin(a * 2.4 + endIdx) * 1.1;
          const outX = st.cx + Math.cos(theta) * (outerHalfSpan + crag);
          const outY = st.yBase - 2.0 + Math.sin(theta) * (outerHeight + crag);
          facePos.push(inX, inY, st.z, outX, outY, st.z);
          faceUv.push(af * 3.0, 0, af * 3.0, 2.0);
        }

        for (let a = 0; a < segs; a++) {
          const i0 = a * 2;
          const i1 = i0 + 1;
          const i2 = i0 + 2;
          const i3 = i0 + 3;
          if (flip) {
            faceIdx.push(i0, i2, i1, i1, i2, i3);
          } else {
            faceIdx.push(i0, i1, i2, i1, i3, i2);
          }
        }

        const portalGeo = this.trackGeo(new THREE.BufferGeometry());
        portalGeo.setAttribute('position', new THREE.Float32BufferAttribute(facePos, 3));
        portalGeo.setAttribute('uv', new THREE.Float32BufferAttribute(faceUv, 2));
        portalGeo.setIndex(faceIdx);
        portalGeo.computeVertexNormals();
        const portalMesh = new THREE.Mesh(portalGeo, outerMat);
        portalMesh.castShadow = true;
        portalMesh.receiveShadow = true;
        this.group.add(portalMesh);
      }

      // 3b. Chiseled ashlar stone voussoir arch collar framing front & back portals of rock tunnels
      if (!isIce) {
        const brickSet = getPBRTextureSet('ashlarBrick');
        const archMat = this.trackMat(
          new THREE.MeshStandardMaterial({
            color: 0x8f8a84,
            map: brickSet.map,
            normalMap: brickSet.normalMap,
            roughnessMap: brickSet.roughnessMap,
            normalScale: new THREE.Vector2(1.4, 1.4),
            roughness: 0.88,
            metalness: 0.04,
          }),
        );
        const voussoirGeo = this.trackGeo(new THREE.BoxGeometry(2.15, 1.65, 1.85));
        ensureBoxUVs(voussoirGeo, 0.45, true);
        const keystoneGeo = this.trackGeo(new THREE.BoxGeometry(2.35, 2.35, 2.25));
        ensureBoxUVs(keystoneGeo, 0.45, true);
        const vCount = 13;
        for (const endIdx of [0, steps]) {
          const st = stations[endIdx];
          for (let k = 0; k < vCount; k++) {
            const u = k / (vCount - 1);
            const theta = 0.04 * Math.PI + u * 0.92 * Math.PI;
            const isKey = k === Math.floor(vCount / 2);
            const block = new THREE.Mesh(isKey ? keystoneGeo : voussoirGeo, archMat);
            block.position.set(
              st.cx + Math.cos(theta) * (st.hw + 0.55),
              st.yBase + Math.sin(theta) * (st.h + 0.55),
              st.z + (endIdx === 0 ? -0.45 : 0.45),
            );
            block.rotation.z = theta - Math.PI * 0.5;
            block.castShadow = true;
            block.receiveShadow = true;
            this.group.add(block);
          }
        }
      }

      // 4. Interior structural accents: timber gallery ribs (rock) OR hanging glacier icicles (ice)
      if (!isIce) {
        const ribCurvePts: THREE.Vector3[] = [];
        for (let r = 0; r <= 12; r++) {
          const th = (r / 12) * Math.PI;
          ribCurvePts.push(new THREE.Vector3(Math.cos(th), Math.sin(th), 0));
        }
        const unitRibCurve = new THREE.CatmullRomCurve3(ribCurvePts);
        const unitRibGeo = this.trackGeo(new THREE.TubeGeometry(unitRibCurve, 16, 0.022, 6, false));

        for (let i = 0; i <= steps; i += 2) {
          const st = stations[i];
          const rib = new THREE.Mesh(unitRibGeo, timberMat);
          rib.position.set(st.cx, st.yBase, st.z);
          rib.scale.set(st.hw - 0.15, st.h - 0.15, 16);
          this.group.add(rib);
        }
      } else {
        // Sculpted glacial ice ribs & snow-packed side ledges so the tunnel reads unmistakably as a solid carved ice cave!
        const iceRibPts: THREE.Vector3[] = [];
        for (let r = 0; r <= 12; r++) {
          const th = (r / 12) * Math.PI;
          iceRibPts.push(new THREE.Vector3(Math.cos(th), Math.sin(th), 0));
        }
        const iceRibGeo = this.trackGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(iceRibPts), 16, 0.032, 6, false));
        for (let i = 0; i <= steps; i += 2) {
          const st = stations[i];
          const rib = new THREE.Mesh(iceRibGeo, iceOuterMat);
          rib.position.set(st.cx, st.yBase, st.z);
          rib.scale.set(st.hw - 0.12, st.h - 0.12, 18);
          this.group.add(rib);
        }
        const ledgeGeo = this.trackGeo(new THREE.BoxGeometry(1.45, 0.85, len + 1.0));
        const zMidTunnel = tunnel.zStart + len * 0.5;
        for (const side of [-1, 1]) {
          const cMid = this.surface.sampleSurface(0, zMidTunnel);
          const ledge = new THREE.Mesh(ledgeGeo, snowCapMat);
          ledge.position.set(cMid.centerX + side * (cMid.trackHalfWidth + 1.95), cMid.height + 0.12, zMidTunnel);
          ledge.receiveShadow = true;
          this.group.add(ledge);
        }

        // Hanging faceted crystalline icicles along ceiling & portals
        const icicleTransforms: Array<{ x: number; y: number; z: number; sx: number; sy: number }> = [];
        for (let i = 0; i <= steps; i++) {
          const st = stations[i];
          const countHere = i === 0 || i === steps ? 9 : 4;
          for (let k = 0; k < countHere; k++) {
            const frac = (k + 0.5) / countHere;
            const th = (0.18 + frac * 0.64) * Math.PI;
            const ix = st.cx + Math.cos(th) * (st.hw - 0.45);
            const iy = st.yBase + Math.sin(th) * (st.h - 0.25);
            const sy = (i === 0 || i === steps ? 1.15 : 0.75) + ((i * 7 + k * 13) % 10) * 0.09;
            icicleTransforms.push({ x: ix, y: iy, z: st.z, sx: 0.8 + (k % 3) * 0.25, sy });
          }
        }
        if (icicleTransforms.length > 0) {
          const instIcicles = new THREE.InstancedMesh(icicleGeo, icicleMat, icicleTransforms.length);
          const dummy = new THREE.Object3D();
          for (let idx = 0; idx < icicleTransforms.length; idx++) {
            const ic = icicleTransforms[idx];
            dummy.position.set(ic.x, ic.y, ic.z);
            dummy.rotation.set(0, idx * 0.9, 0);
            dummy.scale.set(ic.sx, ic.sy, ic.sx);
            dummy.updateMatrix();
            instIcicles.setMatrixAt(idx, dummy.matrix);
          }
          instIcicles.frustumCulled = false;
          instIcicles.instanceMatrix.needsUpdate = true;
          this.group.add(instIcicles);
        }
      }

      // 5. Warm glowing Alpine wall lanterns + interior point lights guiding Rudolf through the mountain
      const lightIndices = [
        Math.floor(steps * 0.2),
        Math.floor(steps * 0.5),
        Math.floor(steps * 0.8),
      ];
      for (let i = 1; i < steps; i += 3) {
        const st = stations[i];
        for (const side of [-1, 1]) {
          const th = side > 0 ? 0.24 * Math.PI : 0.76 * Math.PI;
          const lx = st.cx + Math.cos(th) * (st.hw - 0.65);
          const ly = st.yBase + Math.sin(th) * (st.h - 0.45);

          const sconce = new THREE.Group();
          sconce.position.set(lx, ly, st.z);
          sconce.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;

          const bracket = new THREE.Mesh(bracketGeo, lanternBracketMat);
          sconce.add(bracket);

          const hood = new THREE.Mesh(lanternHoodGeo, lanternBracketMat);
          hood.position.set(0, 0.06, 0.08);
          sconce.add(hood);

          const glass = new THREE.Mesh(lanternGlassGeo, lanternBulbMat);
          glass.position.set(0, -0.20, 0.08);
          sconce.add(glass);

          const base = new THREE.Mesh(lanternBaseGeo, lanternBracketMat);
          base.position.set(0, -0.44, 0.08);
          sconce.add(base);

          this.group.add(sconce);
          if (!this.mobileLite) {
            const source = sconce.localToWorld(glass.position.clone());
            this.beamSpecs.push({ ...source, height: 3.6, bottomRadius: 1.65, color: 0xffc475 });
          }
        }
      }

      for (const li of lightIndices) {
        const st = stations[Math.min(steps, Math.max(0, li))];
        const lightColor = isIce ? 0x7de4ff : 0xffb85c;
        this.tunnelLightAnchors.push({
          x: st.cx,
          y: st.yBase + st.h * 0.72,
          z: st.z,
          color: lightColor,
          intensity: isIce ? 26 : 34,
        });
      }
    }
    // Pool to exactly 2 reusable PointLights so NUM_POINT_LIGHTS stays constant across all tracks (B9.3)
    if (this.tunnelLightAnchors.length > 0 && this.tunnelPoolLights.length === 0) {
      const poolCount = Math.min(2, this.tunnelLightAnchors.length);
      for (let p = 0; p < poolCount; p++) {
        const anchor = this.tunnelLightAnchors[p]!;
        const pt = new THREE.PointLight(anchor.color, anchor.intensity, 48, 1.5);
        pt.position.set(anchor.x, anchor.y, anchor.z);
        this.group.add(pt);
        this.tunnelPoolLights.push(pt);
      }
    }
  }

  /**
   * Charming Alpine wildlife spectators (deer, red foxes, snow hares & squirrels on stumps)
   * standing safely along both piste borders, watching Rudolf and hopping with excitement
   * when he carves or flies past.
   */
  private buildSpectatorWildlife(wildlifeRoot: THREE.Group | null): void {
    this.wildlifeSpectators.length = 0;
    if (!wildlifeRoot) return;

    const templates: Array<{ kind: WildlifeSpectator['kind']; node: THREE.Object3D; scale: number }> = [];
    const lookup: Array<[string, WildlifeSpectator['kind'], number]> = [
      ['Spectator_Deer', 'deer', 1.15],
      ['Spectator_Fox', 'fox', 1.28],
      ['Spectator_Hare', 'hare', 1.32],
      ['Spectator_Squirrel', 'squirrel', 1.36],
    ];
    for (const [name, kind, scale] of lookup) {
      const obj = wildlifeRoot.getObjectByName(name);
      if (obj) templates.push({ kind, node: obj, scale });
    }
    if (templates.length === 0) return;

    let seed = (this.track.seed ^ 0x51a7c3) >>> 0;
    const nextRand = (): number => {
      seed = (seed + 0x6d2b79f5) | 0;
      let n = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      n ^= n + Math.imul(n ^ (n >>> 7), 61 | n);
      return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
    };

    const isNearTunnel = (zVal: number): boolean => {
      const tunnels = this.track.tunnels;
      if (!tunnels) return false;
      for (const tn of tunnels) {
        if (zVal >= tn.zStart - 16 && zVal <= tn.zEnd + 16) return true;
      }
      return false;
    };

    const countTarget = Math.min(34, Math.max(22, Math.floor(this.track.length / 46)));
    const zSpan = this.track.length - 110;
    let placed = 0;

    for (let i = 0; i < countTarget; i++) {
      const z = 55 + ((i + 0.25 + nextRand() * 0.5) / countTarget) * zSpan;
      if (isNearTunnel(z)) continue;

      const side = (i % 2 === 0 ? 1 : -1) * (nextRand() < 0.85 ? 1 : -1);
      const center = this.surface.sampleSurface(0, z);
      const lateralOffset = center.trackHalfWidth + 2.75 + nextRand() * 2.4;
      const x = center.centerX + side * lateralOffset;
      const s = this.surface.sampleSurface(x, z);

      let blocked = false;
      for (const obs of this.obstacles) {
        if (Math.abs(obs.z - z) > 3.5) continue;
        if (Math.hypot(obs.x - x, obs.z - z) < obs.radius + 1.65) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      const pick = templates[Math.floor(nextRand() * templates.length)];
      const clone = pick.node.clone(true);
      const scaleJitter = pick.scale * (0.92 + nextRand() * 0.18);
      clone.scale.setScalar(scaleJitter);
      const baseY = s.height - 0.04;
      clone.position.set(x, baseY, z);

      // Wildlife models face glTF +Z; aim toward the piste slightly uphill so they watch Rudolf arrive
      const baseYaw = Math.atan2(center.centerX - x, -6.5);
      clone.rotation.set(0, baseYaw, 0);

      clone.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });

      this.group.add(clone);
      const head = pick.kind === 'deer' ? (clone.getObjectByName('Deer_Head') ?? null) : null;
      this.wildlifeSpectators.push({
        root: clone,
        head,
        kind: pick.kind,
        baseX: x,
        baseY,
        baseZ: z,
        baseYaw,
        phase: nextRand() * Math.PI * 2,
        cheerLevel: 0,
      });
      placed++;
    }

    // Welcoming cheering pair right beside the finish arch
    const finCenter = this.surface.sampleSurface(0, this.track.length - 6);
    for (const [side, kindName] of [
      [-1, 'deer'],
      [1, 'fox'],
    ] as const) {
      const tpl = templates.find((t) => t.kind === kindName) ?? templates[0];
      const fx = finCenter.centerX + side * (finCenter.trackHalfWidth + 2.4);
      const fz = this.track.length - 6;
      const fs = this.surface.sampleSurface(fx, fz);
      const clone = tpl.node.clone(true);
      clone.scale.setScalar(tpl.scale * 1.08);
      clone.position.set(fx, fs.height - 0.04, fz);
      const yaw = Math.atan2(finCenter.centerX - fx, -4);
      clone.rotation.set(0, yaw, 0);
      clone.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      this.group.add(clone);
      this.wildlifeSpectators.push({
        root: clone,
        head: tpl.kind === 'deer' ? (clone.getObjectByName('Deer_Head') ?? null) : null,
        kind: tpl.kind,
        baseX: fx,
        baseY: fs.height - 0.04,
        baseZ: fz,
        baseYaw: yaw,
        phase: placed * 0.7,
        cheerLevel: 0,
      });
    }
  }

  /**
   * Authentic European Alpine piste edge marker poles color-coded by track difficulty
   * (Green = easy, Blue = intermediate, Red = advanced) every 55m along both edges.
   */
  private buildPisteMarkers(): void {
    const colorMap: Record<TrackDefinition['difficulty'], number> = {
      Green: 0x22c55e,
      Blue: 0x2563eb,
      Red: 0xdc2626,
      Black: 0x161224,
    };
    const markerHex = colorMap[this.track.difficulty] ?? 0x2563eb;

    const placements: Array<{ x: number; y: number; z: number; yaw: number }> = [];
    for (let z = 25; z < this.track.length - 30; z += 55) {
      const center = this.surface.sampleSurface(0, z);
      const nextCenter = this.surface.sampleSurface(0, Math.min(this.track.length, z + 10));
      const yaw = Math.atan2(nextCenter.centerX - center.centerX, 10);
      for (const side of [-1, 1]) {
        const x = center.centerX + side * (center.trackHalfWidth + 0.55);
        const s = this.surface.sampleSurface(x, z);
        placements.push({ x, y: s.height - 0.08, z, yaw });
      }
    }

    if (placements.length === 0) return;

    const poleGeo = this.trackGeo(new THREE.CylinderGeometry(0.045, 0.055, 2.35, 8));
    poleGeo.translate(0, 1.175, 0);
    const poleMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xf4f6f9, roughness: 0.55, metalness: 0.05 }),
    );

    const discGeo = this.trackGeo(new THREE.CylinderGeometry(0.24, 0.24, 0.06, 16));
    discGeo.rotateX(Math.PI / 2);
    discGeo.translate(0, 2.15, 0);
    const discMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: markerHex,
        emissive: new THREE.Color(markerHex),
        emissiveIntensity: 0.22,
        roughness: 0.35,
      }),
    );

    const poles = new THREE.InstancedMesh(poleGeo, poleMat, placements.length);
    const discs = new THREE.InstancedMesh(discGeo, discMat, placements.length);
    poles.castShadow = true;
    discs.castShadow = true;
    poles.frustumCulled = false;
    discs.frustumCulled = false;

    const dummy = new THREE.Object3D();
    for (let i = 0; i < placements.length; i++) {
      const p = placements[i];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      poles.setMatrixAt(i, dummy.matrix);
      discs.setMatrixAt(i, dummy.matrix);
    }
    poles.instanceMatrix.needsUpdate = true;
    discs.instanceMatrix.needsUpdate = true;

    this.group.add(poles);
    this.group.add(discs);
  }

  /**
   * High-visibility Alpine Jump Kickers: wooden kicker edge rails + bright orange & blue
   * checkered ski-jump flags flanking both sides of every jump lip (±jump.width * 0.5)
   * so kickers read clearly from 80m+ away even in snowfall or blizzard.
   */
  private buildJumpMarkers(): void {
    if (this.track.jumps.length === 0) return;

    const jumpGroup = new THREE.Group();
    jumpGroup.name = 'AlpineJumpMarkers';

    // Crisp procedural orange & alpine-blue checkered banner texture
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const cols = 8;
      const rows = 4;
      const cw = canvas.width / cols;
      const ch = canvas.height / rows;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          ctx.fillStyle = (r + c) % 2 === 0 ? '#ff6b00' : '#1971c2';
          ctx.fillRect(c * cw, r * ch, cw, ch);
        }
      }
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 4;
      ctx.strokeRect(2, 2, canvas.width - 4, canvas.height - 4);
    }
    const checkerTex = new THREE.CanvasTexture(canvas);
    checkerTex.colorSpace = THREE.SRGBColorSpace;
    checkerTex.needsUpdate = true;
    this.disposableTextures.push(checkerTex);

    const railWoodMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x6b4226, roughness: 0.78 }),
    );
    const orangeTrimMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xff6b00,
        emissive: new THREE.Color(0xff5500),
        emissiveIntensity: 0.35,
        roughness: 0.42,
      }),
    );
    const bluePoleMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1c7ed6,
        emissive: new THREE.Color(0x0b4f9c),
        emissiveIntensity: 0.25,
        roughness: 0.38,
      }),
    );
    const flagMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: checkerTex,
        emissiveMap: checkerTex,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.34,
        roughness: 0.45,
        side: THREE.DoubleSide,
      }),
    );

    const postGeo = this.trackGeo(new THREE.BoxGeometry(0.16, 0.95, 0.16));
    const lipPoleGeo = this.trackGeo(new THREE.CylinderGeometry(0.055, 0.072, 3.85, 8));
    lipPoleGeo.translate(0, 1.925, 0);
    const leadPoleGeo = this.trackGeo(new THREE.CylinderGeometry(0.045, 0.058, 2.85, 8));
    leadPoleGeo.translate(0, 1.425, 0);
    const finialGeo = this.trackGeo(new THREE.SphereGeometry(0.11, 8, 6));

    // Flag anchored on left edge (x = 0 -> +width) so fluttering rotates naturally from the pole
    const lipFlagGeo = this.trackGeo(new THREE.PlaneGeometry(1.42, 0.74));
    lipFlagGeo.translate(0.71, 0, 0);
    const leadFlagGeo = this.trackGeo(new THREE.PlaneGeometry(1.05, 0.54));
    leadFlagGeo.translate(0.525, 0, 0);

    const upAxis = new THREE.Vector3(0, 1, 0);
    const dirVec = new THREE.Vector3();

    const addBeam = (p1: THREE.Vector3, p2: THREE.Vector3, mat: THREE.Material, width: number, height: number) => {
      dirVec.subVectors(p2, p1);
      const len = dirVec.length();
      if (len < 0.2) return;
      const beamGeo = this.trackGeo(new THREE.BoxGeometry(width, height, len));
      const beam = new THREE.Mesh(beamGeo, mat);
      beam.position.addVectors(p1, p2).multiplyScalar(0.5);
      beam.lookAt(p2);
      beam.castShadow = true;
      beam.receiveShadow = true;
      jumpGroup.add(beam);
    };

    for (let ji = 0; ji < this.track.jumps.length; ji++) {
      const jump = this.track.jumps[ji];
      const halfW = jump.width * 0.5;
      const zApproach = jump.zStart + Math.min(3.0, (jump.zPeak - jump.zStart) * 0.15);
      const zMid = (zApproach + jump.zPeak) * 0.5;
      const zLip = jump.zPeak;

      const sampleEdge = (z: number, side: number): THREE.Vector3 => {
        const c = this.surface.sampleSurface(0, z);
        const x = c.centerX + jump.xOffset + side * halfW;
        const s = this.surface.sampleSurface(x, z);
        return new THREE.Vector3(x, s.height, z);
      };

      for (const side of [-1, 1]) {
        const pStart = sampleEdge(zApproach, side);
        const pMid = sampleEdge(zMid, side);
        const pLip = sampleEdge(zLip, side);

        // Support posts planted into snow along kicker edge
        for (const pt of [pStart, pMid, pLip]) {
          const post = new THREE.Mesh(postGeo, railWoodMat);
          post.position.set(pt.x, pt.y + 0.18, pt.z);
          post.castShadow = true;
          jumpGroup.add(post);
        }

        // Crisp wooden kicker edge rails + bright orange top safety strip
        const pStartTop = pStart.clone().addScaledVector(upAxis, 0.44);
        const pMidTop = pMid.clone().addScaledVector(upAxis, 0.44);
        const pLipTop = pLip.clone().addScaledVector(upAxis, 0.46);
        addBeam(pStartTop, pMidTop, railWoodMat, 0.22, 0.24);
        addBeam(pMidTop, pLipTop, railWoodMat, 0.22, 0.24);

        const pStartStrip = pStartTop.clone().addScaledVector(upAxis, 0.15);
        const pMidStrip = pMidTop.clone().addScaledVector(upAxis, 0.15);
        const pLipStrip = pLipTop.clone().addScaledVector(upAxis, 0.15);
        addBeam(pStartStrip, pMidStrip, orangeTrimMat, 0.24, 0.08);
        addBeam(pMidStrip, pLipStrip, orangeTrimMat, 0.24, 0.08);

        // Tall high-visibility lip flag pole + checkered orange & blue ski-jump banner
        const lipPole = new THREE.Mesh(lipPoleGeo, bluePoleMat);
        lipPole.position.set(pLip.x, pLip.y - 0.12, pLip.z);
        lipPole.castShadow = true;
        jumpGroup.add(lipPole);

        const finial = new THREE.Mesh(finialGeo, orangeTrimMat);
        finial.position.set(pLip.x, pLip.y + 3.75, pLip.z);
        jumpGroup.add(finial);

        const lipFlag = new THREE.Mesh(lipFlagGeo, flagMat);
        const baseYaw = side < 0 ? Math.PI : 0; // Flutter outward away from jump chute
        lipFlag.position.set(pLip.x, pLip.y + 3.32, pLip.z);
        lipFlag.rotation.y = baseYaw;
        lipFlag.castShadow = true;
        jumpGroup.add(lipFlag);
        this.jumpFlagAnims.push({ mesh: lipFlag, baseYaw, phase: ji * 1.7 + side });

        // Lead-in checkered approach flag midway up the kicker
        const leadPole = new THREE.Mesh(leadPoleGeo, orangeTrimMat);
        leadPole.position.set(pMid.x, pMid.y - 0.1, pMid.z);
        leadPole.castShadow = true;
        jumpGroup.add(leadPole);

        const leadFlag = new THREE.Mesh(leadFlagGeo, flagMat);
        leadFlag.position.set(pMid.x, pMid.y + 2.42, pMid.z);
        leadFlag.rotation.y = baseYaw;
        jumpGroup.add(leadFlag);
        this.jumpFlagAnims.push({ mesh: leadFlag, baseYaw, phase: ji * 1.7 + side + 2.1 });
      }
    }

    this.group.add(jumpGroup);
  }

  private async tryLoadGltf(url: string): Promise<{ scene: THREE.Group } | null> {
    try {
      return await this.loader.loadAsync(url);
    } catch {
      return null;
    }
  }

  private buildTerrainMesh(snowMat: THREE.MeshStandardMaterial): void {
    const zMin = -35;
    const zMax = this.track.length + 115;
    const lengthSpan = zMax - zMin;

    // Adaptive terrain resolution: ~15k verts on fast Windows/mobile, ~24k verts on desktop/Mac (2x faster build & upload, crisp normal relief)
    const segZ = this.fastTerrain
      ? Math.min(340, Math.max(200, Math.round(lengthSpan / 4.2)))
      : Math.min(440, Math.max(280, Math.round(lengthSpan / 3.4)));
    const segX = this.fastTerrain ? 44 : 56;
    const halfSpanX = 115;

    const vertCount = (segX + 1) * (segZ + 1);
    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const colors = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);

    // Non-linear lateral distribution: finer resolution near piste centerline
    const xOffsets = new Float32Array(segX + 1);
    for (let ix = 0; ix <= segX; ix++) {
      const u = (ix / segX) * 2 - 1; // -1..1
      const sign = u < 0 ? -1 : 1;
      const absU = Math.abs(u);
      // Blend linear + cubic so inner 40% of vertices pack tightly across the piste
      xOffsets[ix] = sign * (absU * 0.42 + Math.pow(absU, 2.3) * 0.58) * halfSpanX;
    }

    let vPtr = 0;
    let uvPtr = 0;
    for (let iz = 0; iz <= segZ; iz++) {
      const tz = iz / segZ;
      const z = zMin + tz * lengthSpan;
      const centerSample = this.surface.sampleSurface(0, z);
      const centerX = centerSample.centerX;

      for (let ix = 0; ix <= segX; ix++) {
        const x = centerX + xOffsets[ix];
        const s = this.surface.sampleSurface(x, z);

        positions[vPtr] = x;
        positions[vPtr + 1] = s.height;
        positions[vPtr + 2] = z;

        normals[vPtr] = s.normal.x;
        normals[vPtr + 1] = s.normal.y;
        normals[vPtr + 2] = s.normal.z;

        // Vertex color encoding for SnowMaterial:
        // R = piste mask (1 inside trackHalfWidth, smooth fade into powder)
        // G = ice mask (1 on ice zones)
        // B = snow AO (subtle darkening in concave hollows & outer banks)
        const isFreerideTerrain = this.track.theme === 'cloud_freeride';
        const pisteEdge = s.trackHalfWidth;
        const pisteMask = isFreerideTerrain
          ? 0.0
          : 1.0 - THREE.MathUtils.smoothstep(s.distanceToCenter, pisteEdge * 0.82, pisteEdge * 1.18);
        const iceMask = isFreerideTerrain ? 0.0 : s.snowType === 'ice' ? 1.0 : 0.0;
        const hollowAO = THREE.MathUtils.clamp(0.95 - Math.max(0, s.curvature) * 1.4, 0.72, 1.0);
        const bankAO = THREE.MathUtils.clamp(1.0 - Math.max(0, (s.distanceToCenter - pisteEdge) / 65) * 0.16, 0.82, 1.0);

        colors[vPtr] = pisteMask;
        colors[vPtr + 1] = iceMask;
        colors[vPtr + 2] = hollowAO * bankAO;

        // Local corduroy mask encoded in UV.y (Astra 6.3 P1):
        // Freeride stays 100% untouched deep powder (0); open piste stays soft velvety snow (0..0.20).
        let groomWeight = 0;
        if (!isFreerideTerrain && pisteMask > 0.15 && iceMask < 0.5) {
          const seedPhase = (this.track.seed % 997) * 0.017;
          const patchWave =
            0.5 +
            0.5 *
              Math.sin(z * 0.018 + x * 0.045 + seedPhase) *
              Math.cos(z * 0.007 - x * 0.025 + seedPhase * 1.7);
          groomWeight =
            patchWave > 0.72
              ? THREE.MathUtils.lerp(0.34, 0.52, (patchWave - 0.72) / 0.28)
              : patchWave * 0.18;
          for (let j = 0; j < this.track.jumps.length; j++) {
            const jmp = this.track.jumps[j]!;
            if (z >= jmp.zStart - 18 && z <= jmp.zEnd + 14) {
              const lateralDist = Math.abs(x - (centerX + jmp.xOffset));
              if (lateralDist <= jmp.width * 0.85 + 3.0) {
                groomWeight = Math.max(groomWeight, 0.78);
              }
            }
          }
        }

        uvs[uvPtr] = ix / segX;
        uvs[uvPtr + 1] = groomWeight;

        vPtr += 3;
        uvPtr += 2;
      }
    }

    const indices = new Uint32Array(segX * segZ * 6);
    let idxPtr = 0;
    const rowStride = segX + 1;
    for (let iz = 0; iz < segZ; iz++) {
      for (let ix = 0; ix < segX; ix++) {
        const a = iz * rowStride + ix;
        const b = a + 1;
        const c = a + rowStride;
        const d = c + 1;
        indices[idxPtr++] = a;
        indices[idxPtr++] = c;
        indices[idxPtr++] = b;
        indices[idxPtr++] = b;
        indices[idxPtr++] = c;
        indices[idxPtr++] = d;
      }
    }

    const geo = this.trackGeo(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeBoundingSphere();

    const terrain = new THREE.Mesh(geo, snowMat);
    terrain.name = 'SlopeTerrainMesh';
    terrain.receiveShadow = true;
    this.group.add(terrain);
  }

  private buildMountainRange(): void {
    const len = this.track.length;
    const isFreeride = this.track.theme === 'cloud_freeride';
    this.mountainRange = new AlpineMountainRange({
      length: len,
      verticalDrop: isFreeride ? Math.round(this.track.verticalDrop * 1.16) : this.track.verticalDrop,
      seed: this.track.seed,
      valleyHalfWidth: isFreeride ? 128 : 108,
      sampleCenterX: (z) => this.surface.sampleSurface(0, THREE.MathUtils.clamp(z, 0, len)).centerX,
      sampleBaseY: (z) => this.surface.sampleSurface(0, THREE.MathUtils.clamp(z, 0, len)).height,
    });
    this.group.add(this.mountainRange.group);
  }

  /**
   * Lush drifting sea of soft, feathered volumetric-feel alpine clouds suspended below & around
   * the high-altitude freeride ridge (`cloud_freeride`). Zero hard edges, single draw call.
   */
  private buildCloudSea(): void {
    const len = this.track.length;
    let rng = (this.track.seed ^ 0x5c10d9) >>> 0;
    const next = () => {
      rng = (rng * 1664525 + 1013904223) >>> 0;
      return rng / 0xffffffff;
    };

    const geo = this.trackGeo(new THREE.PlaneGeometry(1, 1));
    const mat = this.trackMat(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: {
          uTime: { value: 0 },
        },
        vertexShader: /* glsl */ `
          attribute float aSeed;
          attribute float aOpacity;
          varying vec2 vUv;
          varying float vSeed;
          varying float vOpacity;
          void main() {
            vUv = uv;
            vSeed = aSeed;
            vOpacity = aOpacity;
            // Camera-facing billboard anchored at instance center using instance scale X/Y
            vec3 center = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
            float sx = length(instanceMatrix[0].xyz);
            float sy = length(instanceMatrix[1].xyz);
            vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
            vec3 up    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
            vec3 worldPos = center + right * (position.x * sx) + up * (position.y * sy);
            gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          varying vec2 vUv;
          varying float vSeed;
          varying float vOpacity;
          float chash(vec2 p) {
            return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
          }
          float cnoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            vec2 u = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(chash(i), chash(i + vec2(1.0, 0.0)), u.x),
              mix(chash(i + vec2(0.0, 1.0)), chash(i + vec2(1.0, 1.0)), u.x),
              u.y
            );
          }
          float cfbm(vec2 p) {
            return cnoise(p) * 0.56 + cnoise(p * 2.07 + 13.7) * 0.30 + cnoise(p * 4.19 - 7.3) * 0.14;
          }
          void main() {
            vec2 q = vUv * 2.0 - 1.0;
            // Broad flat cumulus silhouette with soft billowy top
            float radial = length(q * vec2(0.95, 1.32));
            float n = cfbm(vUv * 3.8 + vec2(vSeed * 17.3, vSeed * 9.1));
            float density = smoothstep(0.98, 0.28, radial - (n - 0.5) * 0.55);
            if (density < 0.01) discard;
            // Warm sunlit crown fading into cool alpine-blue cloud belly
            float lightMix = clamp(vUv.y * 0.85 + n * 0.32 - 0.08, 0.0, 1.0);
            vec3 belly = vec3(0.66, 0.78, 0.94);
            vec3 crown = vec3(1.0, 0.99, 0.97);
            vec3 col = mix(belly, crown, smoothstep(0.18, 0.82, lightMix));
            gl_FragColor = vec4(col, density * vOpacity);
          }
        `,
      }),
    );

    const data: typeof this.cloudSeaData = [];
    // Soft rolling valley cloud banks sitting cleanly below & beyond the overlooks (never blocking the piste!)
    for (let z = -20; z < len + 520; z += 48) {
      const sample = this.surface.sampleSurface(0, THREE.MathUtils.clamp(z, 0, len));
      const baseY = sample.height - (z > len ? (z - len) * 0.14 : 0);
      for (const side of [-1, 1]) {
        for (let k = 0; k < 2; k++) {
          const distX = sample.trackHalfWidth + 46 + k * 62 + next() * 38;
          const x = sample.centerX + side * distX;
          const y = baseY - (10 + k * 14 + next() * 14);
          data.push({
            x,
            y,
            z: z + (next() - 0.5) * 34,
            sx: 95 + next() * 90,
            sy: 38 + next() * 28,
            sz: 1,
            ry: 0,
            phase: next() * Math.PI * 2,
            drift: 0.7 + next() * 1.1,
          });
        }
      }
      // Dreamy high-altitude cumulus bands drifting across the distant mountain vista
      if (z > 80 && z < len - 80 && Math.floor(z / 48) % 3 === 0) {
        const s2 = this.surface.sampleSurface(0, THREE.MathUtils.clamp(z + 320, 0, len));
        data.push({
          x: s2.centerX + (next() - 0.5) * 240,
          y: s2.height + 34 + next() * 36,
          z: z + 320,
          sx: 150 + next() * 110,
          sy: 48 + next() * 30,
          sz: 1,
          ry: 0,
          phase: next() * Math.PI * 2,
          drift: 1.0 + next() * 0.9,
        });
      }
    }
    // Sweeping distant horizon cloud carpet beyond the finish ridge
    const endSample = this.surface.sampleSurface(0, len);
    for (let i = 0; i < 40; i++) {
      data.push({
        x: endSample.centerX + (next() - 0.5) * 580,
        y: endSample.height - 14 - next() * 44,
        z: len + 90 + next() * 460,
        sx: 140 + next() * 120,
        sy: 46 + next() * 34,
        sz: 1,
        ry: 0,
        phase: next() * Math.PI * 2,
        drift: 0.6 + next() * 1.0,
      });
    }

    const seeds = new Float32Array(data.length);
    const opacities = new Float32Array(data.length);
    for (let i = 0; i < data.length; i++) {
      seeds[i] = next();
      opacities[i] = 0.42 + next() * 0.28;
    }
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
    geo.setAttribute('aOpacity', new THREE.InstancedBufferAttribute(opacities, 1));

    const mesh = new THREE.InstancedMesh(geo, mat, data.length);
    mesh.name = 'CloudSea';
    mesh.frustumCulled = false;
    mesh.renderOrder = -2;
    this.cloudSeaData = data;
    for (let i = 0; i < data.length; i++) {
      const c = data[i]!;
      this.cloudDummy.position.set(c.x, c.y, c.z);
      this.cloudDummy.rotation.set(0, 0, 0);
      this.cloudDummy.scale.set(c.sx, c.sy, 1);
      this.cloudDummy.updateMatrix();
      mesh.setMatrixAt(i, this.cloudDummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    this.cloudSea = mesh;
    this.group.add(mesh);
  }

  /**
   * Magical night-trail illumination for `aurora_night`: wrought-iron alpine lamps along both edges,
   * warm golden `LightPools` hugging snow normals, festive overhead string-light arches & twinkling motes.
   */
  private buildNightTrailLights(): void {
    const group = new THREE.Group();
    group.name = 'NightTrailLights';

    const lampPositions: Array<{ x: number; y: number; z: number; yaw: number; side: number }> = [];
    const pools: LightPool[] = [];
    const len = this.track.length;

    for (let z = 24; z < len - 36; z += 42) {
      const center = this.surface.sampleSurface(0, z);
      const ahead = this.surface.sampleSurface(0, Math.min(len, z + 6));
      const yaw = Math.atan2(ahead.centerX - center.centerX, 6);
      for (const side of [-1, 1]) {
        const x = center.centerX + side * (center.trackHalfWidth + 1.8);
        const s = this.surface.sampleSurface(x, z);
        lampPositions.push({ x, y: s.height, z, yaw: side < 0 ? yaw : yaw + Math.PI, side });
        // Warm golden oasis pool hugging the snow just inside each lamp
        const px = center.centerX + side * (center.trackHalfWidth - 1.6);
        const ps = this.surface.sampleSurface(px, z);
        pools.push({
          x: px,
          y: ps.height + 0.06,
          z,
          radius: 8.2,
          radiusZ: 9.0,
          normal: ps.normal,
        });
      }
    }

    if (lampPositions.length > 0) {
      // Single InstancedMesh for dark forged iron poles + bracket arm
      const poleParts: THREE.BufferGeometry[] = [];
      const shaft = new THREE.CylinderGeometry(0.065, 0.11, 4.1, 7);
      shaft.translate(0, 2.05, 0);
      poleParts.push(shaft);
      const arm = new THREE.BoxGeometry(0.85, 0.07, 0.07);
      arm.translate(0.42, 3.92, 0);
      poleParts.push(arm);
      const cap = new THREE.ConeGeometry(0.28, 0.22, 6);
      cap.translate(0.76, 3.84, 0);
      poleParts.push(cap);
      const poleGeo = this.trackGeo(mergeGeometries(poleParts, false)!);
      for (const p of poleParts) p.dispose();
      const poleMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x202736, roughness: 0.55, metalness: 0.65 }));
      const poles = new THREE.InstancedMesh(poleGeo, poleMat, lampPositions.length);
      poles.name = 'NightTrailLampPoles';

      const glassGeo = this.trackGeo(new THREE.CylinderGeometry(0.14, 0.10, 0.34, 6));
      glassGeo.translate(0.76, 3.58, 0);
      const glassMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xffd27d, toneMapped: false }));
      const globes = new THREE.InstancedMesh(glassGeo, glassMat, lampPositions.length);
      globes.name = 'NightTrailLampGlobes';

      const dummy = new THREE.Object3D();
      lampPositions.forEach((lp, i) => {
        dummy.position.set(lp.x, lp.y - 0.12, lp.z);
        dummy.rotation.set(0, lp.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poles.setMatrixAt(i, dummy.matrix);
        globes.setMatrixAt(i, dummy.matrix);
        if (!this.mobileLite) {
          const source = new THREE.Vector3(0.76, 3.4, 0).applyMatrix4(dummy.matrix);
          this.beamSpecs.push({ ...source, height: 3.7, bottomRadius: 1.65, color: 0xffcf80 });
        }
      });
      poles.instanceMatrix.needsUpdate = true;
      globes.instanceMatrix.needsUpdate = true;
      group.add(poles, globes);
    }

    // Warm golden festive string-light arches spanning high above 4 scenic points
    const archZs = [220, 560, 920, 1260].filter((z) => z < len - 80);
    const bulbsPerArch = 15;
    const bulbGeo = this.trackGeo(new THREE.SphereGeometry(0.16, 8, 6));
    const bulbMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }));
    const bulbs = new THREE.InstancedMesh(bulbGeo, bulbMat, archZs.length * bulbsPerArch);
    bulbs.name = 'NightFestiveGarlands';
    const bulbColors = [0xffcf6e, 0x5ef2d6, 0xff7088, 0xfff3c4];
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    let bi = 0;
    const wireMat = this.trackMat(new THREE.LineBasicMaterial({ color: 0x3b4d6d, transparent: true, opacity: 0.72 }));

    for (const az of archZs) {
      const center = this.surface.sampleSurface(0, az);
      const halfW = center.trackHalfWidth + 1.8;
      const linePts: THREE.Vector3[] = [];
      for (let k = 0; k < bulbsPerArch; k++) {
        const u = k / (bulbsPerArch - 1);
        const x = center.centerX + THREE.MathUtils.lerp(-halfW, halfW, u);
        const sag = 1.4 * Math.sin(u * Math.PI);
        const y = center.height + 8.6 - sag;
        linePts.push(new THREE.Vector3(x, y + 0.14, az));
        dummy.position.set(x, y, az);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        bulbs.setMatrixAt(bi, dummy.matrix);
        color.setHex(bulbColors[k % bulbColors.length]!);
        bulbs.setColorAt(bi, color);
        bi++;
      }
      const wireGeo = this.trackGeo(new THREE.BufferGeometry().setFromPoints(linePts));
      group.add(new THREE.Line(wireGeo, wireMat));
    }
    bulbs.instanceMatrix.needsUpdate = true;
    if (bulbs.instanceColor) bulbs.instanceColor.needsUpdate = true;
    group.add(bulbs);

    if (pools.length > 0) {
      const lp = new LightPools(pools);
      lp.material.color.setHex(0xffa838);
      lp.material.opacity = 0.54;
      this.nightLightPools = lp;
      group.add(lp);
    }

    // Soft floating starlight/aurora snow motes twinkling along the track
    const moteCount = 240;
    const motePositions = new Float32Array(moteCount * 3);
    const moteColors = new Float32Array(moteCount * 3);
    let mrng = (this.track.seed ^ 0xa0147) >>> 0;
    const mnext = () => {
      mrng = (mrng * 1664525 + 1013904223) >>> 0;
      return mrng / 0xffffffff;
    };
    const mPalette = [0xffdf8e, 0x6fffe0, 0xa8d8ff];
    for (let i = 0; i < moteCount; i++) {
      const mz = 15 + mnext() * (len - 30);
      const mc = this.surface.sampleSurface(0, mz);
      const mx = mc.centerX + (mnext() - 0.5) * (mc.trackHalfWidth * 2.2);
      const ms = this.surface.sampleSurface(mx, mz);
      motePositions[i * 3] = mx;
      motePositions[i * 3 + 1] = ms.height + 1.2 + mnext() * 9.5;
      motePositions[i * 3 + 2] = mz;
      color.setHex(mPalette[i % mPalette.length]!);
      moteColors[i * 3] = color.r;
      moteColors[i * 3 + 1] = color.g;
      moteColors[i * 3 + 2] = color.b;
    }
    const moteGeo = this.trackGeo(new THREE.BufferGeometry());
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePositions, 3));
    moteGeo.setAttribute('color', new THREE.BufferAttribute(moteColors, 3));
    const moteTex =
      typeof document === 'undefined'
        ? null
        : radialTexture(32, [
            [0, 'rgba(255,255,255,1)'],
            [0.35, 'rgba(255,255,255,0.65)'],
            [1, 'rgba(255,255,255,0)'],
          ]);
    if (moteTex) this.disposableTextures.push(moteTex);
    const moteMat = this.trackMat(
      new THREE.PointsMaterial({
        size: 0.52,
        map: moteTex,
        vertexColors: true,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        sizeAttenuation: true,
      }),
    );
    const motes = new THREE.Points(moteGeo, moteMat);
    motes.name = 'NightAuroraMotes';
    this.nightMotes = motes;
    group.add(motes);

    this.nightTrailGroup = group;
    this.group.add(group);
  }

  private buildObstaclesAndForest(
    spruceRoot: THREE.Group | null,
    propsRoot: THREE.Group | null,
  ): void {
    interface TreeInstance {
      x: number;
      y: number;
      z: number;
      scaleXZ: number;
      scaleY: number;
      rotY: number;
      tiltX: number;
      tiltZ: number;
      speciesIdx: number;
      tint: number;
    }

    const treeTransforms: TreeInstance[] = [];
    const rockObstacles: ObstacleCollider[] = [];
    const gateObstacles: ObstacleCollider[] = [];

    let rng = this.track.seed * 997 + 13;
    const nextRand = () => {
      rng = (rng * 1664525 + 1013904223) >>> 0;
      return rng / 0xffffffff;
    };

    // Weighted Alpine forest species picker (9 distinct Alpine species):
    // 0: Spruce_Tall, 1: Spruce_Wide, 2: Fir_Silver, 3: Pine_Swiss, 4: Larch_Winter,
    // 5: Mugo_Bush, 6: Rowan_Winter (red winter berries!), 7: Birch_Frost, 8: Cedar_Twisted
    const pickSpecies = (allowBush: boolean): number => {
      const r = nextRand();
      if (r < 0.19) return 0; // Tall spire spruce
      if (r < 0.35) return 1; // Wide lush spruce
      if (r < 0.50) return 2; // Silver alpine fir
      if (r < 0.61) return 3; // Gnarled Swiss stone pine
      if (r < 0.70) return 4; // Frosted winter larch
      if (r < 0.80) return 6; // Snowy mountain rowan with red berries
      if (r < 0.89) return 7; // Frosted white-bark silver birch
      if (r < 0.96 || !allowBush) return 8; // Wind-sculpted twisted alpine cedar
      return 5; // Snowy mugo pine shrub
    };

    const isInsideTunnelBuffer = (zVal: number, margin: number): boolean => {
      const tunnels = this.track.tunnels;
      if (!tunnels || tunnels.length === 0) return false;
      for (let i = 0; i < tunnels.length; i++) {
        const tn = tunnels[i];
        if (zVal >= tn.zStart - margin && zVal <= tn.zEnd + margin) return true;
      }
      return false;
    };

    for (const obs of this.obstacles) {
      if (obs.kind === 'tree') {
        const baseS = Math.max(0.75, Math.min(1.45, obs.height / 6.8));
        treeTransforms.push({
          x: obs.x,
          y: obs.y,
          z: obs.z,
          scaleXZ: baseS * (0.85 + nextRand() * 0.35),
          scaleY: baseS * (0.82 + nextRand() * 0.42),
          rotY: nextRand() * Math.PI * 2,
          tiltX: (nextRand() - 0.5) * 0.10,
          tiltZ: (nextRand() - 0.5) * 0.10,
          speciesIdx: pickSpecies(false),
          tint: 0.88 + nextRand() * 0.22,
        });
      } else if (obs.kind === 'rock') {
        rockObstacles.push(obs);
      } else if (obs.kind === 'gate_post') {
        gateObstacles.push(obs);
      }
    }

    // Add rich multi-layered Alpine forest + understory shrubs + scenic granite cliff outcrops outside the playable corridor:
    // - On 'taiga_glade': towering dense snow-laden spruce corridor walls right up to the powder snowbanks!
    // - On 'golden_valley': sweeping pine ridges framing the sunlit chalet village valley.
    const isTaiga = this.track.theme === 'taiga_glade';
    const isGoldenValley = this.track.theme === 'golden_valley';
    const isFreeride = this.track.theme === 'cloud_freeride';
    const stepZ = isTaiga ? 6.2 : isFreeride ? 22.0 : 9.5;
    const layers = isTaiga ? 4 : isFreeride ? 1 : 3;
    const cliffOutcrops: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number; ry: number; rx: number; rz: number }> = [];
    const snowMounds: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number; ry: number }> = [];
    const extraForestColliders: ObstacleCollider[] = [];
    for (let z = -14; z < this.track.length + 55; z += stepZ) {
      for (const side of [-1, 1]) {
        for (let l = 0; l < layers; l++) {
          const tz = z + (nextRand() - 0.5) * (isTaiga ? 5.2 : 8.2);
          if (isInsideTunnelBuffer(tz, 14)) continue;
          // High-altitude freeride keeps the upper mountain treeless above the cloud line!
          if (isFreeride && tz < this.track.length * 0.56) continue;
          // Leave open sunlit clearings on Golden Valley flanks where timber chalets cluster
          if (isGoldenValley && l === 0 && tz > 240 && tz < 1460 && ((Math.floor(tz / 110) + (side > 0 ? 1 : 0)) % 2 === 0)) {
            continue;
          }
          const tCenter = this.surface.sampleSurface(0, THREE.MathUtils.clamp(tz, 0, this.track.length));
          const offset = isTaiga
            ? tCenter.trackHalfWidth + 3.4 + l * 8.2 + nextRand() * 6.5
            : isFreeride
              ? tCenter.trackHalfWidth + 24.0 + nextRand() * 26.0
              : tCenter.trackHalfWidth + 16.5 + l * 13.0 + nextRand() * 14.5;
          const x = tCenter.centerX + side * offset;
          const s = this.surface.sampleSurface(x, tz);
          // Taiga glade is dominated by towering snow-laden spruces & firs
          const speciesIdx = isTaiga ? (nextRand() < 0.78 ? (nextRand() < 0.5 ? 0 : 1) : 2) : pickSpecies(false);
          const baseScale = isTaiga ? 1.02 + nextRand() * 0.88 : 0.80 + nextRand() * 0.72;
          const scaleXZ = baseScale * (0.86 + nextRand() * 0.30);
          const scaleY = baseScale * (isTaiga ? 0.96 + nextRand() * 0.48 : 0.82 + nextRand() * 0.46);
          treeTransforms.push({
            x,
            y: s.height - 0.18,
            z: tz,
            scaleXZ,
            scaleY,
            rotY: nextRand() * Math.PI * 2,
            tiltX: (nextRand() - 0.5) * (isTaiga ? 0.08 : 0.12),
            tiltZ: (nextRand() - 0.5) * (isTaiga ? 0.08 : 0.12),
            speciesIdx,
            tint: 0.84 + nextRand() * 0.28,
          });
          if (tz >= 14 && tz <= this.track.length - 10 && offset <= tCenter.trackHalfWidth + 19.5) {
            const radius = THREE.MathUtils.clamp(0.45 * scaleXZ, 0.42, 1.15);
            if (Math.abs(x - tCenter.centerX) - radius >= tCenter.trackHalfWidth + 1.6) {
              extraForestColliders.push({
                id: `${this.track.id}-forest-tree-${extraForestColliders.length}`,
                kind: 'tree',
                x,
                y: s.height,
                z: tz,
                radius,
                height: Math.max(4.5, 6.2 * scaleY),
              });
            }
          }
        }

        // Lush snowy mugo bushes + natural wind-sculpted snow pillows along the off-piste treeline
        if (!isFreeride && nextRand() < 0.62) {
          const bz = z + (nextRand() - 0.5) * 7;
          if (!isInsideTunnelBuffer(bz, 12)) {
            const bCenter = this.surface.sampleSurface(0, THREE.MathUtils.clamp(bz, 0, this.track.length));
            const bushOffset = bCenter.trackHalfWidth + 8.5 + nextRand() * 7.5;
            const bx = bCenter.centerX + side * bushOffset;
            const bs = this.surface.sampleSurface(bx, bz);
            const bScale = 0.68 + nextRand() * 0.68;
            const scaleXZ = bScale * (0.9 + nextRand() * 0.34);
            const scaleY = bScale * (0.82 + nextRand() * 0.32);
            treeTransforms.push({
              x: bx,
              y: bs.height - 0.12,
              z: bz,
              scaleXZ,
              scaleY,
              rotY: nextRand() * Math.PI * 2,
              tiltX: (nextRand() - 0.5) * 0.08,
              tiltZ: (nextRand() - 0.5) * 0.08,
              speciesIdx: 5,
              tint: 0.88 + nextRand() * 0.22,
            });
            if (bz >= 14 && bz <= this.track.length - 10 && bushOffset <= bCenter.trackHalfWidth + 19.5) {
              const radius = THREE.MathUtils.clamp(0.55 * scaleXZ, 0.45, 1.05);
              if (Math.abs(bx - bCenter.centerX) - radius >= bCenter.trackHalfWidth + 1.6) {
                extraForestColliders.push({
                  id: `${this.track.id}-forest-bush-${extraForestColliders.length}`,
                  kind: 'tree',
                  x: bx,
                  y: bs.height,
                  z: bz,
                  radius,
                  height: Math.max(1.1, 1.45 * scaleY),
                });
              }
            }
          }
        }

        // Sculpted snow-capped granite cliff crags & rocky valley outcrops outside playable bounds
        if (nextRand() < 0.42) {
          const cz = z + (nextRand() - 0.5) * 7.5;
          if (!isInsideTunnelBuffer(cz, 16)) {
            const cCenter = this.surface.sampleSurface(0, THREE.MathUtils.clamp(cz, 0, this.track.length));
            const cliffOff = cCenter.trackHalfWidth + 20.0 + nextRand() * 34.0;
            const cx = cCenter.centerX + side * cliffOff;
            const cs = this.surface.sampleSurface(cx, cz);
            const sx = 2.6 + nextRand() * 4.4;
            const sy = 2.0 + nextRand() * 4.6;
            const sz = 2.4 + nextRand() * 4.0;
            cliffOutcrops.push({
              x: cx,
              y: cs.height + sy * 0.18 - 0.6,
              z: cz,
              sx,
              sy,
              sz,
              ry: nextRand() * Math.PI * 2,
              rx: (nextRand() - 0.5) * 0.35,
              rz: (nextRand() - 0.5) * 0.35,
            });
            if (cz >= 14 && cz <= this.track.length - 10 && cliffOff <= cCenter.trackHalfWidth + 24.0) {
              const radius = THREE.MathUtils.clamp(Math.max(sx, sz) * 0.48, 1.1, 3.8);
              if (Math.abs(cx - cCenter.centerX) - radius >= cCenter.trackHalfWidth + 1.6) {
                extraForestColliders.push({
                  id: `${this.track.id}-cliff-outcrop-${extraForestColliders.length}`,
                  kind: 'rock',
                  x: cx,
                  y: cs.height,
                  z: cz,
                  radius,
                  height: Math.max(2.0, sy * 1.15),
                });
              }
            }
          }
        }

        // Wind-sculpted soft powder drifts framing outer banks
        if (nextRand() < 0.55) {
          const mz = z + (nextRand() - 0.5) * 8.0;
          if (!isInsideTunnelBuffer(mz, 12)) {
            const mCenter = this.surface.sampleSurface(0, THREE.MathUtils.clamp(mz, 0, this.track.length));
            const mOff = mCenter.trackHalfWidth + 6.8 + nextRand() * 10.5;
            const mx = mCenter.centerX + side * mOff;
            const ms = this.surface.sampleSurface(mx, mz);
            snowMounds.push({
              x: mx,
              y: ms.height - 0.22,
              z: mz,
              sx: 1.8 + nextRand() * 2.4,
              sy: 0.48 + nextRand() * 0.55,
              sz: 2.4 + nextRand() * 3.2,
              ry: (nextRand() - 0.5) * 0.6,
            });
          }
        }
      }
    }

    if (extraForestColliders.length > 0) {
      this.surface.registerObstacles?.(extraForestColliders);
    }

    // Build multi-species InstancedMesh Alpine forest
    this.buildInstancedSpruces(treeTransforms, spruceRoot);

    // Build dramatic snow-capped granite cliff outcrops & sculpted off-piste snowdrifts
    this.buildAlpineCliffOutcrops(cliffOutcrops, snowMounds);

    // Build InstancedMesh rocks
    if (rockObstacles.length > 0) {
      this.buildInstancedRocks(rockObstacles, propsRoot);
    }

    // Build Slalom Gates
    if (gateObstacles.length > 0) {
      this.buildSlalomGates(gateObstacles, propsRoot);
    }
  }

  /**
   * Builds the sunlit Alpine Timber Village + Bell Tower nestled in the sweeping valley
   * of 'golden_valley' (rich ashlar brickwork, timber logs, shingled roofs, leaded-glass
   * windows, balconies, garlands & solid colliders registered so Rudolf never clips a chalet).
   */
  private buildGoldenValleyVillage(chaletsRoot: THREE.Group | null = null): void {
    const village = new THREE.Group();
    village.name = 'GoldenValleyVillage';

    const styleCycle = [
      'Chalet_Courchevel',
      'Chalet_Savoyard',
      'Chalet_Fachwerk',
      'Chalet_Panoramic',
      'Chalet_Courchevel',
      'Chalet_Savoyard',
    ] as const;

    const placements: Array<{ z: number; side: -1 | 1; extra: number; w: number; h: number; d: number; rot: number; tower?: boolean }> = [
      { z: 295, side: -1, extra: 11.5, w: 8.6, h: 4.8, d: 6.8, rot: 0.28 },
      { z: 335, side: -1, extra: 18.0, w: 9.8, h: 5.2, d: 7.4, rot: 0.18 },
      { z: 378, side: -1, extra: 12.2, w: 8.2, h: 4.6, d: 6.4, rot: 0.34 },
      { z: 425, side: 1, extra: 13.5, w: 9.4, h: 5.0, d: 7.2, rot: -0.26 },
      { z: 472, side: 1, extra: 19.5, w: 8.4, h: 4.8, d: 6.5, rot: -0.14 },
      { z: 585, side: -1, extra: 16.0, w: 5.2, h: 14.5, d: 5.2, rot: 0.12, tower: true },
      { z: 560, side: -1, extra: 24.5, w: 10.2, h: 5.6, d: 7.8, rot: 0.20 },
      { z: 615, side: -1, extra: 23.5, w: 9.0, h: 5.0, d: 7.0, rot: 0.08 },
      { z: 650, side: 1, extra: 14.5, w: 9.5, h: 5.1, d: 7.2, rot: -0.22 },
      { z: 790, side: 1, extra: 13.0, w: 8.8, h: 4.9, d: 6.8, rot: -0.32 },
      { z: 840, side: 1, extra: 19.0, w: 10.4, h: 5.4, d: 7.6, rot: -0.18 },
      { z: 930, side: -1, extra: 13.5, w: 9.2, h: 5.0, d: 7.0, rot: 0.24 },
      { z: 985, side: -1, extra: 20.5, w: 8.6, h: 4.7, d: 6.6, rot: 0.12 },
      { z: 1120, side: 1, extra: 13.5, w: 9.6, h: 5.2, d: 7.2, rot: -0.28 },
      { z: 1175, side: 1, extra: 18.5, w: 8.4, h: 4.6, d: 6.4, rot: -0.16 },
      { z: 1290, side: -1, extra: 13.5, w: 9.4, h: 5.1, d: 7.2, rot: 0.22 },
      { z: 1355, side: -1, extra: 19.5, w: 8.8, h: 4.9, d: 6.8, rot: 0.10 },
      { z: 1455, side: 1, extra: 14.5, w: 10.2, h: 5.4, d: 7.6, rot: -0.20 },
    ];

    if (chaletsRoot) {
      const colliders: ObstacleCollider[] = [];
      let styleIdx = 0;
      for (let i = 0; i < placements.length; i++) {
        const p = placements[i]!;
        const c = this.surface.sampleSurface(0, p.z);
        const x = c.centerX + p.side * (c.trackHalfWidth + p.extra);
        const s = this.surface.sampleSurface(x, p.z);
        const tplName = p.tower ? 'Village_BellTower' : styleCycle[styleIdx++ % styleCycle.length]!;
        const tpl = chaletsRoot.getObjectByName(tplName);
        if (!tpl) continue;

        const instance = tpl.clone(true);
        instance.position.set(x, s.height - 0.35, p.z);
        // Orient front facade (+Z) cleanly toward oncoming skiers along the piste
        const faceYaw = p.side > 0 ? -Math.PI * 0.62 : Math.PI * 0.62;
        instance.rotation.y = faceYaw + p.rot * 0.35;
        const sc = p.tower ? 0.96 : 0.96 + (i % 3) * 0.08;
        instance.scale.setScalar(sc);

        instance.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            const name = (obj.name || '').toLowerCase();
            const isGlass = name.includes('glass');
            const isSnow = name.includes('snow');
            const isGlow = name.includes('glow') || name.includes('bulb') || name.includes('window');
            obj.castShadow = !isGlass && !isSnow && !isGlow;
            obj.receiveShadow = !isGlow;
          }
        });

        village.add(instance);
        this.slopeChaletRoots.push({ root: instance, z: p.z });
        colliders.push({
          id: `golden-chalet-${i}`,
          kind: 'rock',
          x,
          y: s.height,
          z: p.z,
          radius: p.tower ? 3.2 : 5.4,
          height: p.tower ? 24 : 9,
        });
      }

      if (colliders.length > 0) {
        this.group.add(village);
        this.surface.registerObstacles?.(colliders);
        return;
      }
    }

    const woodSet = getPBRTextureSet('woodLog');
    const brickSet = getPBRTextureSet('ashlarBrick');
    const roofSet = getPBRTextureSet('roofShingle');
    const plasterSet = getPBRTextureSet('plasterWall');
    const winTex = getLeadedWindowTexture();

    const timberMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x8a4b25,
        map: woodSet.map,
        normalMap: woodSet.normalMap,
        roughnessMap: woodSet.roughnessMap,
        normalScale: new THREE.Vector2(0.95, 0.95),
        roughness: 0.82,
        metalness: 0.04,
      }),
    );
    const darkTimberMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x4d2a16,
        map: woodSet.map,
        normalMap: woodSet.normalMap,
        roughness: 0.86,
      }),
    );
    const brickMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xb8aca0,
        map: brickSet.map,
        normalMap: brickSet.normalMap,
        roughnessMap: brickSet.roughnessMap,
        normalScale: new THREE.Vector2(1.4, 1.4),
        roughness: 0.88,
      }),
    );
    const quoinMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x8e847b,
        map: brickSet.map,
        normalMap: brickSet.normalMap,
        normalScale: new THREE.Vector2(1.2, 1.2),
        roughness: 0.9,
      }),
    );
    const plasterMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf4e4c8,
        map: plasterSet.map,
        normalMap: plasterSet.normalMap,
        normalScale: new THREE.Vector2(0.55, 0.55),
        roughness: 0.86,
      }),
    );
    const shingleMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x6b2f28,
        map: roofSet.map,
        normalMap: roofSet.normalMap,
        roughnessMap: roofSet.roughnessMap,
        normalScale: new THREE.Vector2(1.3, 1.3),
        roughness: 0.72,
      }),
    );
    const snowRoofMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf5f9ff,
        roughness: 0.78,
        metalness: 0.02,
      }),
    );
    const steepleMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x354962,
        map: roofSet.map,
        normalMap: roofSet.normalMap,
        normalScale: new THREE.Vector2(1.2, 1.2),
        roughness: 0.65,
        metalness: 0.16,
      }),
    );
    const shutterRedMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xa4222b, roughness: 0.68 }));
    const shutterPineMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x1d5c42, roughness: 0.68 }));
    const goldMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xf6c446, roughness: 0.25, metalness: 0.75 }));
    const ironMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x22262e, roughness: 0.42, metalness: 0.78 }));
    const pineMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x175a3e, roughness: 0.86 }));
    const winGlowMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        ...(winTex ? { map: winTex, emissiveMap: winTex } : {}),
        emissive: new THREE.Color(0xffc056),
        emissiveIntensity: 1.5,
        roughness: 0.22,
      }),
    );

    const bodyGeo = this.trackGeo(new THREE.BoxGeometry(1, 1, 1));
    ensureBoxUVs(bodyGeo, 1.4, true);
    const winGeo = this.trackGeo(new THREE.PlaneGeometry(1, 1));
    const bulbGeo = this.trackGeo(new THREE.SphereGeometry(0.11, 7, 5));

    const addLeadedWindow = (
      parent: THREE.Group,
      px: number,
      py: number,
      pz: number,
      w: number,
      h: number,
      ry: number,
      shutterMat: THREE.Material,
    ) => {
      const wg = new THREE.Group();
      wg.position.set(px, py, pz);
      wg.rotation.y = ry;
      const pane = new THREE.Mesh(winGeo, winGlowMat);
      pane.scale.set(w, h, 1);
      pane.position.z = 0.04;
      const frame = new THREE.Mesh(bodyGeo, darkTimberMat);
      frame.scale.set(w + 0.22, h + 0.2, 0.14);
      const sill = new THREE.Mesh(bodyGeo, quoinMat);
      sill.scale.set(w + 0.42, 0.16, 0.28);
      sill.position.set(0, -h * 0.5 - 0.1, 0.08);
      const snowSill = new THREE.Mesh(bodyGeo, snowRoofMat);
      snowSill.scale.set(w + 0.42, 0.1, 0.24);
      snowSill.position.set(0, -h * 0.5 + 0.02, 0.1);
      wg.add(frame, pane, sill, snowSill);
      for (const s of [-1, 1]) {
        const sh = new THREE.Mesh(bodyGeo, shutterMat);
        sh.scale.set(0.32, h + 0.06, 0.08);
        sh.position.set(s * (w * 0.5 + 0.26), 0, 0.05);
        wg.add(sh);
      }
      parent.add(wg);
    };

    const colliders: ObstacleCollider[] = [];

    for (let i = 0; i < placements.length; i++) {
      const p = placements[i]!;
      const c = this.surface.sampleSurface(0, p.z);
      const x = c.centerX + p.side * (c.trackHalfWidth + p.extra);
      const s = this.surface.sampleSurface(x, p.z);
      const g = new THREE.Group();
      g.position.set(x, s.height - 0.65, p.z);
      g.rotation.y = p.rot;

      if (p.tower) {
        const shaft = new THREE.Mesh(bodyGeo, brickMat);
        shaft.scale.set(p.w, p.h, p.d);
        shaft.position.y = p.h * 0.5;
        shaft.castShadow = true;
        shaft.receiveShadow = true;
        g.add(shaft);

        // Corner stone quoins & horizontal stringcourses climbing the bell tower
        for (let q = 0; q < 6; q++) {
          const qy = 1.6 + q * 2.2;
          for (const sx of [-1, 1]) {
            for (const sz of [-1, 1]) {
              const qm = new THREE.Mesh(bodyGeo, quoinMat);
              qm.scale.set(0.68, 0.72, 0.68);
              qm.position.set(sx * (p.w * 0.5), qy, sz * (p.d * 0.5));
              g.add(qm);
            }
          }
        }
        const belt = new THREE.Mesh(bodyGeo, quoinMat);
        belt.scale.set(p.w + 0.55, 0.45, p.d + 0.55);
        belt.position.y = p.h - 4.2;
        g.add(belt);
        const topBelt = new THREE.Mesh(bodyGeo, quoinMat);
        topBelt.scale.set(p.w + 0.75, 0.55, p.d + 0.75);
        topBelt.position.y = p.h + 0.1;
        g.add(topBelt);

        // Belfry arch windows & golden bell silhouette
        for (const faceYaw of [0, Math.PI, Math.PI * 0.5, -Math.PI * 0.5]) {
          addLeadedWindow(
            g,
            Math.sin(faceYaw) * (p.w * 0.51),
            p.h - 2.1,
            Math.cos(faceYaw) * (p.d * 0.51),
            1.7,
            2.2,
            faceYaw,
            shutterRedMat,
          );
        }
        const spireGeo = this.trackGeo(new THREE.ConeGeometry(p.w * 0.82, 10.5, 8));
        ensureBoxUVs(spireGeo, 0.55, true);
        const spire = new THREE.Mesh(spireGeo, steepleMat);
        spire.position.y = p.h + 5.25;
        spire.castShadow = true;
        const spireSnow = new THREE.Mesh(this.trackGeo(new THREE.ConeGeometry(p.w * 0.66, 7.6, 8)), snowRoofMat);
        spireSnow.position.y = p.h + 6.4;
        const finial = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(0.45, 8, 6)), goldMat);
        finial.position.y = p.h + 10.75;
        g.add(spire, spireSnow, finial);

        // Glowing gold-rimmed clock face
        const clockRim = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(1.15, 1.15, 0.25, 14)), goldMat);
        clockRim.rotation.x = Math.PI * 0.5;
        clockRim.position.set(0, p.h - 5.9, -p.d * 0.51);
        const clockFace = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.95, 0.95, 0.28, 14)), winGlowMat);
        clockFace.rotation.x = Math.PI * 0.5;
        clockFace.position.set(0, p.h - 5.9, -p.d * 0.52);
        g.add(clockRim, clockFace);
      } else {
        const groundH = p.h * 0.44;
        const upperH = p.h * 0.56;
        // Ashlar stone-brick ground story + foundation plinth
        const groundWall = new THREE.Mesh(bodyGeo, brickMat);
        groundWall.scale.set(p.w, groundH + 1.4, p.d);
        groundWall.position.y = groundH * 0.5 - 0.7;
        groundWall.castShadow = true;
        groundWall.receiveShadow = true;

        // Corner stone quoins
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            for (let q = 0; q < 2; q++) {
              const qm = new THREE.Mesh(bodyGeo, quoinMat);
              qm.scale.set(0.55, 0.52, 0.55);
              qm.position.set(sx * (p.w * 0.5), 0.5 + q * 1.1, sz * (p.d * 0.5));
              g.add(qm);
            }
          }
        }

        // Upper log/plaster story slightly overhanging the brick base
        const upperMat = i % 3 === 0 ? plasterMat : i % 2 === 0 ? timberMat : darkTimberMat;
        const upperWall = new THREE.Mesh(bodyGeo, upperMat);
        upperWall.scale.set(p.w + 0.35, upperH, p.d + 0.35);
        upperWall.position.y = groundH + upperH * 0.5;
        upperWall.castShadow = true;
        upperWall.receiveShadow = true;

        const beltCourse = new THREE.Mesh(bodyGeo, darkTimberMat);
        beltCourse.scale.set(p.w + 0.55, 0.28, p.d + 0.55);
        beltCourse.position.y = groundH + 0.05;

        // Steep overhanging shingled pitched roof + snow blanket + exposed timber rafters
        const slopeLen = Math.hypot(p.w * 0.62, p.h * 0.62);
        const pitch = Math.atan2(p.h * 0.62, p.w * 0.62);
        const ridgeY = p.h + p.h * 0.58;
        for (const rs of [-1, 1]) {
          const rf = new THREE.Mesh(bodyGeo, shingleMat);
          rf.scale.set(slopeLen, 0.26, p.d + 1.5);
          rf.position.set(rs * Math.cos(pitch) * (slopeLen * 0.48), ridgeY - Math.sin(pitch) * (slopeLen * 0.48), 0);
          rf.rotation.z = -rs * pitch;
          rf.castShadow = true;
          rf.receiveShadow = true;
          const sn = new THREE.Mesh(bodyGeo, snowRoofMat);
          sn.scale.set(slopeLen + 0.16, 0.34, p.d + 1.66);
          sn.position.set(
            rs * Math.cos(pitch) * (slopeLen * 0.48) + rs * Math.sin(pitch) * 0.24,
            ridgeY - Math.sin(pitch) * (slopeLen * 0.48) + Math.cos(pitch) * 0.24,
            0,
          );
          sn.rotation.z = -rs * pitch;
          sn.receiveShadow = true;
          g.add(rf, sn);
        }

        // Brick chimney with stepped stone crown & snow cap
        const chH = p.h * 0.52;
        const chimney = new THREE.Mesh(bodyGeo, brickMat);
        chimney.scale.set(1.05, chH, 1.05);
        chimney.position.set(p.w * 0.24, p.h + chH * 0.55, p.d * 0.14);
        const chCrown = new THREE.Mesh(bodyGeo, quoinMat);
        chCrown.scale.set(1.28, 0.24, 1.28);
        chCrown.position.set(p.w * 0.24, p.h + chH + 0.1, p.d * 0.14);
        const chSnow = new THREE.Mesh(bodyGeo, snowRoofMat);
        chSnow.scale.set(1.22, 0.16, 1.22);
        chSnow.position.set(p.w * 0.24, p.h + chH + 0.28, p.d * 0.14);

        g.add(groundWall, beltCourse, upperWall, chimney, chCrown, chSnow);

        // Piste-facing windows + wooden balcony + festive pine garland + porch lantern
        const faceSign = p.side > 0 ? -1 : 1;
        const faceYaw = faceSign > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
        const shMat = i % 2 === 0 ? shutterRedMat : shutterPineMat;
        for (const wz of [-0.26, 0.26]) {
          addLeadedWindow(g, faceSign * (p.w * 0.5 + 0.18), groundH + upperH * 0.52, wz * p.d, 1.35, 1.45, faceYaw, shMat);
          addLeadedWindow(g, faceSign * (p.w * 0.5), groundH * 0.55, wz * p.d, 1.25, 1.25, faceYaw, shMat);
        }
        // Wooden balcony with garland & warm bulbs on piste side
        const balFloor = new THREE.Mesh(bodyGeo, timberMat);
        balFloor.scale.set(1.15, 0.18, p.d * 0.86);
        balFloor.position.set(faceSign * (p.w * 0.5 + 0.65), groundH + 0.18, 0);
        const balRail = new THREE.Mesh(bodyGeo, darkTimberMat);
        balRail.scale.set(0.14, 0.82, p.d * 0.86);
        balRail.position.set(faceSign * (p.w * 0.5 + 1.16), groundH + 0.66, 0);
        const garl = new THREE.Mesh(bodyGeo, pineMat);
        garl.scale.set(0.24, 0.26, p.d * 0.82);
        garl.position.set(faceSign * (p.w * 0.5 + 1.28), groundH + 0.96, 0);
        g.add(balFloor, balRail, garl);
        for (let b = -2; b <= 2; b++) {
          const bulb = new THREE.Mesh(bulbGeo, winGlowMat);
          bulb.position.set(faceSign * (p.w * 0.5 + 1.4), groundH + 0.92, b * (p.d * 0.16));
          g.add(bulb);
        }
        // Forged iron wall lantern flanking doorway
        const lArm = new THREE.Mesh(bodyGeo, ironMat);
        lArm.scale.set(0.55, 0.1, 0.1);
        lArm.position.set(faceSign * (p.w * 0.5 + 0.3), groundH * 0.82, 0);
        const lBulb = new THREE.Mesh(bulbGeo, winGlowMat);
        lBulb.scale.setScalar(1.35);
        lBulb.position.set(faceSign * (p.w * 0.5 + 0.55), groundH * 0.72, 0);
        g.add(lArm, lBulb);
        if (!this.mobileLite) {
          const source = g.localToWorld(lBulb.position.clone());
          this.beamSpecs.push({ ...source, height: groundH * 0.72, bottomRadius: 1.6, color: 0xffc475 });
        }
      }

      village.add(g);
      colliders.push({
        id: `golden-chalet-${i}`,
        kind: 'rock',
        x,
        y: s.height,
        z: p.z,
        radius: Math.max(p.w, p.d) * 0.56,
        height: p.h + 3,
      });
    }

    this.group.add(village);
    this.surface.registerObstacles?.(colliders);
  }

  /**
   * Builds instanced snow-capped Alpine granite cliff outcrops & sculpted wind-blown snowdrifts
   * along the valley flanks (2 draw calls total, dramatic geological detail!).
   */
  private buildAlpineCliffOutcrops(
    cliffs: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number; ry: number; rx: number; rz: number }>,
    mounds: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number; ry: number }>,
  ): void {
    const dummy = new THREE.Object3D();
    const tmpColor = new THREE.Color();

    if (cliffs.length > 0) {
      // Sculpted craggy alpine granite rock (perturbed icosahedron) + matching snow cap pillow
      const rockGeo = this.trackGeo(new THREE.IcosahedronGeometry(1.0, 2));
      const rPos = rockGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < rPos.count; i++) {
        const vx = rPos.getX(i);
        const vy = rPos.getY(i);
        const vz = rPos.getZ(i);
        const ridge = 0.82 + 0.24 * Math.sin(vx * 3.7 + vy * 2.9) + 0.14 * Math.cos(vz * 4.3 - vx * 2.1);
        const flatTop = vy > 0.3 ? 1.0 - (vy - 0.3) * 0.22 : 1.0;
        rPos.setXYZ(i, vx * ridge, vy * ridge * flatTop, vz * ridge);
      }
      rockGeo.computeVertexNormals();

      const rockSet = getPBRTextureSet('graniteRock');
      const rockMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x677282,
          map: rockSet.map,
          normalMap: rockSet.normalMap,
          roughnessMap: rockSet.roughnessMap,
          normalScale: new THREE.Vector2(1.15, 1.15),
          roughness: 0.9,
          metalness: 0.04,
        }),
      );

      const capGeo = this.trackGeo(new THREE.SphereGeometry(0.92, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.56));
      capGeo.scale(1.02, 0.42, 1.02);
      capGeo.translate(0, 0.52, 0);
      const capMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xf1f7ff,
          roughness: 0.82,
          metalness: 0.02,
        }),
      );

      applyMacroRockVariation(rockMat);
      const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, cliffs.length);
      const capInst = new THREE.InstancedMesh(capGeo, capMat, cliffs.length);
      rockInst.castShadow = true;
      rockInst.receiveShadow = true;
      capInst.receiveShadow = true;

      for (let i = 0; i < cliffs.length; i++) {
        const c = cliffs[i];
        dummy.position.set(c.x, c.y, c.z);
        dummy.rotation.set(c.rx, c.ry, c.rz);
        dummy.scale.set(c.sx, c.sy, c.sz);
        dummy.updateMatrix();
        rockInst.setMatrixAt(i, dummy.matrix);
        capInst.setMatrixAt(i, dummy.matrix);
        const shade = 0.86 + ((i * 53) % 10) * 0.028;
        tmpColor.setRGB(shade * 0.96, shade * 0.99, shade * 1.04);
        rockInst.setColorAt(i, tmpColor);
      }
      rockInst.frustumCulled = false;
      capInst.frustumCulled = false;
      rockInst.instanceMatrix.needsUpdate = true;
      if (rockInst.instanceColor) rockInst.instanceColor.needsUpdate = true;
      capInst.instanceMatrix.needsUpdate = true;
      this.group.add(rockInst, capInst);
    }

    if (mounds.length > 0) {
      const moundGeo = this.trackGeo(new THREE.SphereGeometry(1.0, 14, 9, 0, Math.PI * 2, 0, Math.PI * 0.52));
      const mPos = moundGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < mPos.count; i++) {
        const vx = mPos.getX(i);
        const vy = mPos.getY(i);
        const vz = mPos.getZ(i);
        // Wind-sculpted asymmetric snow pillow profile
        const drift = 1.0 + 0.14 * Math.sin(vx * 2.5 + vz * 1.8);
        mPos.setXYZ(i, vx * drift, vy * (0.9 + 0.16 * vx), vz * drift);
      }
      moundGeo.computeVertexNormals();

      const moundMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xf3f8ff,
          roughness: 0.86,
          metalness: 0.01,
        }),
      );
      const moundInst = new THREE.InstancedMesh(moundGeo, moundMat, mounds.length);
      moundInst.frustumCulled = false;
      moundInst.receiveShadow = true;
      moundInst.castShadow = false;
      for (let i = 0; i < mounds.length; i++) {
        const m = mounds[i];
        dummy.position.set(m.x, m.y, m.z);
        dummy.rotation.set(0, m.ry, 0);
        dummy.scale.set(m.sx, m.sy, m.sz);
        dummy.updateMatrix();
        moundInst.setMatrixAt(i, dummy.matrix);
      }
      moundInst.instanceMatrix.needsUpdate = true;
      this.group.add(moundInst);
    }
  }

  private buildInstancedSpruces(
    transforms: Array<{
      x: number;
      y: number;
      z: number;
      scaleXZ: number;
      scaleY: number;
      rotY: number;
      tiltX: number;
      tiltZ: number;
      speciesIdx: number;
      tint: number;
    }>,
    spruceRoot: THREE.Group | null,
  ): void {
    this.treeSpeciesGroups.length = 0;
    this.treeChunkLods.length = 0;
    this.lastTreeFocusZ = 0;
    this.treeRecords.length = 0;
    this.activeTreeShakes.length = 0;

    const count = transforms.length;
    if (count === 0) return;

    const dummy = new THREE.Object3D();
    const tmpColor = new THREE.Color();

    // Extract each distinct Alpine tree species separately so they are NEVER overlaid!
    if (spruceRoot) {
      const preferredNames = [
        'Spruce_Tall',
        'Spruce_Wide',
        'Fir_Silver',
        'Pine_Swiss',
        'Larch_Winter',
        'Mugo_Bush',
        'Rowan_Winter',
        'Birch_Frost',
        'Cedar_Twisted',
        'Spruce_0',
        'Spruce_1',
        'Spruce_2',
      ];
      const speciesRoots: THREE.Object3D[] = [];
      for (const name of preferredNames) {
        const found = spruceRoot.getObjectByName(name);
        if (found) speciesRoots.push(found);
      }
      if (speciesRoots.length === 0) {
        for (const child of spruceRoot.children) {
          speciesRoots.push(child);
        }
      }

      if (speciesRoots.length > 0) {
        spruceRoot.updateMatrixWorld(true);
        const buckets: typeof transforms[] = speciesRoots.map(() => []);
        for (const t of transforms) {
          buckets[t.speciesIdx % speciesRoots.length].push(t);
        }

        const invRoot = new THREE.Matrix4();
        const combinedMat = new THREE.Matrix4();
        const CHUNK_Z = 80;
        const chunkMap = new Map<
          number,
          {
            highMeshes: THREE.InstancedMesh[];
            shadowMeshes: THREE.InstancedMesh[];
            trees: typeof transforms;
          }
        >();

        speciesRoots.forEach((speciesNode, sIdx) => {
          const list = buckets[sIdx];
          if (list.length === 0) return;

          invRoot.copy(speciesNode.matrixWorld).invert();
          const subMeshes: THREE.Mesh[] = [];
          speciesNode.traverse((o) => {
            if (o instanceof THREE.Mesh) subMeshes.push(o);
          });

          // Share one geometry & material per species sub-mesh across spatial Z-chunks!
          const preparedParts = subMeshes.map((src) => {
            const triCount = src.geometry.index
              ? src.geometry.index.count / 3
              : (src.geometry.attributes.position?.count ?? 0) / 3;
            const isBerryPart = /berr(y|ies)/i.test(src.name);
            const isSnowPart = src.name.toLowerCase().includes('snow') || src.name.toLowerCase().includes('frost');
            const isBirchBark = src.name.toLowerCase().includes('birch');
            const isFrondPart = /frond/i.test(src.name);
            const geo = this.trackGeo(
              isBerryPart || triCount > 15000
                ? createLightBerryGeometry(src.geometry)
                : src.geometry.clone(),
            );
            const mat = Array.isArray(src.material)
              ? src.material.map((m) => this.cloneTreeMaterial(m))
              : this.cloneTreeMaterial(src.material);
            const localMat = new THREE.Matrix4().multiplyMatrices(invRoot, src.matrixWorld);
            return { geo, mat, localMat, isBerryPart, isSnowPart, isBirchBark, isFrondPart };
          });

          // Partition trees into 160 m Z-chunks for tight distance culling, shadow gating & far LOD
          const chunkBuckets = new Map<number, typeof list>();
          for (const tree of list) {
            const chunkKey = Math.floor(Math.max(0, tree.z) / CHUNK_Z);
            let bucket = chunkBuckets.get(chunkKey);
            if (!bucket) {
              bucket = [];
              chunkBuckets.set(chunkKey, bucket);
            }
            bucket.push(tree);
          }

          for (const [chunkKey, chunkList] of chunkBuckets.entries()) {
            const chunkGroupIdx = this.treeSpeciesGroups.length;
            const groupMeshes: THREE.InstancedMesh[] = [];
            const groupLocalMatrices: THREE.Matrix4[] = [];
            this.treeSpeciesGroups.push({
              meshes: groupMeshes,
              localMatrices: groupLocalMatrices,
            });

            let chunkEntry = chunkMap.get(chunkKey);
            if (!chunkEntry) {
              chunkEntry = { highMeshes: [], shadowMeshes: [], trees: [] };
              chunkMap.set(chunkKey, chunkEntry);
            }
            chunkEntry.trees.push(...chunkList);

            for (const part of preparedParts) {
              const inst = new THREE.InstancedMesh(part.geo, part.mat, chunkList.length);
              const wantsShadow = !part.isSnowPart && !part.isBerryPart && !part.isFrondPart;
              inst.castShadow = wantsShadow;
              inst.receiveShadow = true;
              groupMeshes.push(inst);
              groupLocalMatrices.push(part.localMat);
              chunkEntry.highMeshes.push(inst);
              if (wantsShadow) chunkEntry.shadowMeshes.push(inst);

              for (let i = 0; i < chunkList.length; i++) {
                const t = chunkList[i];
                dummy.position.set(t.x, t.y, t.z);
                dummy.rotation.set(t.tiltX, t.rotY, t.tiltZ);
                dummy.scale.set(t.scaleXZ, t.scaleY, t.scaleXZ);
                dummy.updateMatrix();
                combinedMat.multiplyMatrices(dummy.matrix, part.localMat);
                inst.setMatrixAt(i, combinedMat);

                if (part.isSnowPart) {
                  tmpColor.setRGB(0.96 + (t.tint - 0.86) * 0.15, 0.98, 1.0);
                } else if (part.isBerryPart || part.isBirchBark) {
                  tmpColor.setRGB(1, 1, 1);
                } else {
                  const warmShift = ((i * 37) % 10) * 0.012 - 0.05;
                  tmpColor.setRGB(
                    THREE.MathUtils.clamp(t.tint + warmShift, 0.78, 1.12),
                    THREE.MathUtils.clamp(t.tint, 0.80, 1.12),
                    THREE.MathUtils.clamp(t.tint - warmShift * 0.8, 0.78, 1.12),
                  );
                }
                inst.setColorAt(i, tmpColor);
              }
              inst.instanceMatrix.needsUpdate = true;
              if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
              inst.computeBoundingSphere();
              inst.frustumCulled = true;
              this.group.add(inst);
            }

            for (let i = 0; i < chunkList.length; i++) {
              const t = chunkList[i];
              this.treeRecords.push({
                x: t.x,
                y: t.y,
                z: t.z,
                scaleXZ: t.scaleXZ,
                scaleY: t.scaleY,
                rotY: t.rotY,
                tiltX: t.tiltX,
                tiltZ: t.tiltZ,
                speciesIdx: chunkGroupIdx,
                instanceIdx: i,
              });
            }
          }
        });

        // Build shared lightweight silhouette LOD meshes for mid-far chunks (160–1250 m)
        if (chunkMap.size > 0) {
          const t1 = new THREE.ConeGeometry(1.72, 2.75, 5);
          t1.translate(0, 2.25, 0);
          const t2 = new THREE.ConeGeometry(1.26, 2.35, 5);
          t2.translate(0, 3.75, 0);
          const t3 = new THREE.ConeGeometry(0.82, 1.85, 5);
          t3.translate(0, 5.0, 0);
          const lodCanopyGeo = this.trackGeo(mergeGeometries([t1, t2, t3], false)!);
          t1.dispose();
          t2.dispose();
          t3.dispose();

          const lodSnowGeo = this.trackGeo(new THREE.ConeGeometry(0.84, 1.18, 5));
          lodSnowGeo.translate(0, 5.45, 0);

          const lodCanopyMat = this.trackMat(
            new THREE.MeshStandardMaterial({ color: 0x1d4631, roughness: 0.9 }),
          );
          const lodSnowMat = this.trackMat(
            new THREE.MeshStandardMaterial({ color: 0xeef5ff, roughness: 0.78 }),
          );

          for (const [chunkKey, entry] of chunkMap.entries()) {
            const lodCanopyInst = new THREE.InstancedMesh(
              lodCanopyGeo,
              lodCanopyMat,
              entry.trees.length,
            );
            const lodSnowInst = new THREE.InstancedMesh(
              lodSnowGeo,
              lodSnowMat,
              entry.trees.length,
            );
            lodCanopyInst.castShadow = false;
            lodCanopyInst.receiveShadow = false;
            lodSnowInst.castShadow = false;
            lodSnowInst.receiveShadow = false;
            lodCanopyInst.visible = false;
            lodSnowInst.visible = false;

            for (let i = 0; i < entry.trees.length; i++) {
              const t = entry.trees[i];
              dummy.position.set(t.x, t.y, t.z);
              dummy.rotation.set(t.tiltX, t.rotY, t.tiltZ);
              dummy.scale.set(t.scaleXZ, t.scaleY, t.scaleXZ);
              dummy.updateMatrix();
              lodCanopyInst.setMatrixAt(i, dummy.matrix);
              lodSnowInst.setMatrixAt(i, dummy.matrix);
              tmpColor.setRGB(
                THREE.MathUtils.clamp(t.tint, 0.78, 1.12),
                THREE.MathUtils.clamp(t.tint, 0.80, 1.12),
                THREE.MathUtils.clamp(t.tint, 0.78, 1.12),
              );
              lodCanopyInst.setColorAt(i, tmpColor);
              tmpColor.setRGB(0.95 + (t.tint - 0.86) * 0.12, 0.97, 1.0);
              lodSnowInst.setColorAt(i, tmpColor);
            }
            lodCanopyInst.instanceMatrix.needsUpdate = true;
            if (lodCanopyInst.instanceColor) lodCanopyInst.instanceColor.needsUpdate = true;
            lodCanopyInst.computeBoundingSphere();
            lodCanopyInst.frustumCulled = true;

            lodSnowInst.instanceMatrix.needsUpdate = true;
            if (lodSnowInst.instanceColor) lodSnowInst.instanceColor.needsUpdate = true;
            lodSnowInst.computeBoundingSphere();
            lodSnowInst.frustumCulled = true;

            this.group.add(lodCanopyInst, lodSnowInst);
            this.treeChunkLods.push({
              minZ: chunkKey * CHUNK_Z,
              maxZ: (chunkKey + 1) * CHUNK_Z,
              highMeshes: entry.highMeshes,
              shadowMeshes: entry.shadowMeshes,
              lodMeshes: [lodCanopyInst, lodSnowInst],
              lastState: -1,
            });
          }

          this.updateTreeChunkLods(0);
        }
        return;
      }
    }

    // Procedural fallback: crisp multi-tiered snow-laden alpine spruces
    const trunkGeo = this.trackGeo(new THREE.CylinderGeometry(0.16, 0.28, 1.5, 6));
    trunkGeo.translate(0, 0.75, 0);
    const trunkMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x4b3322, roughness: 0.9 }));

    const tier1Geo = this.trackGeo(new THREE.ConeGeometry(1.75, 2.8, 7));
    tier1Geo.translate(0, 2.35, 0);
    const tier2Geo = this.trackGeo(new THREE.ConeGeometry(1.32, 2.45, 7));
    tier2Geo.translate(0, 3.85, 0);
    const tier3Geo = this.trackGeo(new THREE.ConeGeometry(0.86, 1.95, 7));
    tier3Geo.translate(0, 5.15, 0);
    const foliageMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x1d4732, roughness: 0.86 }));

    const snowCapGeo = this.trackGeo(new THREE.ConeGeometry(0.84, 1.15, 7));
    snowCapGeo.translate(0, 5.55, 0);
    const snowCapMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xf0f6ff, roughness: 0.72 }));

    const meshes = [
      new THREE.InstancedMesh(trunkGeo, trunkMat, count),
      new THREE.InstancedMesh(tier1Geo, foliageMat, count),
      new THREE.InstancedMesh(tier2Geo, foliageMat, count),
      new THREE.InstancedMesh(tier3Geo, foliageMat, count),
      new THREE.InstancedMesh(snowCapGeo, snowCapMat, count),
    ];

    this.treeSpeciesGroups.push({
      meshes,
      localMatrices: meshes.map(() => new THREE.Matrix4()),
    });

    for (let i = 0; i < count; i++) {
      const t = transforms[i];
      dummy.position.set(t.x, t.y, t.z);
      dummy.rotation.set(t.tiltX, t.rotY, t.tiltZ);
      dummy.scale.set(t.scaleXZ, t.scaleY, t.scaleXZ);
      dummy.updateMatrix();
      for (const m of meshes) m.setMatrixAt(i, dummy.matrix);

      this.treeRecords.push({
        x: t.x,
        y: t.y,
        z: t.z,
        scaleXZ: t.scaleXZ,
        scaleY: t.scaleY,
        rotY: t.rotY,
        tiltX: t.tiltX,
        tiltZ: t.tiltZ,
        speciesIdx: 0,
        instanceIdx: i,
      });
    }

    for (const m of meshes) {
      m.castShadow = true;
      m.receiveShadow = true;
      m.frustumCulled = false;
      m.instanceMatrix.needsUpdate = true;
      this.group.add(m);
    }
  }

  private buildInstancedRocks(rocks: ObstacleCollider[], propsRoot: THREE.Group | null): void {
    const rockVariant0 = propsRoot?.getObjectByName('Rock_0') ?? null;
    const rockVariant1 = propsRoot?.getObjectByName('Rock_1') ?? null;

    if (rockVariant0 || rockVariant1) {
      const variants = [rockVariant0, rockVariant1].filter((v): v is THREE.Object3D => v !== null);
      const buckets: ObstacleCollider[][] = variants.map(() => []);
      rocks.forEach((r, idx) => buckets[idx % variants.length].push(r));

      const dummy = new THREE.Object3D();
      const localMat = new THREE.Matrix4();
      const combinedMat = new THREE.Matrix4();

      variants.forEach((variantRoot, vIdx) => {
        const list = buckets[vIdx];
        if (list.length === 0) return;

        variantRoot.updateMatrixWorld(true);
        const invRoot = variantRoot.matrixWorld.clone().invert();
        const subMeshes: THREE.Mesh[] = [];
        variantRoot.traverse((o) => {
          if (o instanceof THREE.Mesh) subMeshes.push(o);
        });

        for (const src of subMeshes) {
          const geo = this.trackGeo(src.geometry.clone());
          const mat = Array.isArray(src.material)
            ? src.material.map((m) => this.trackMat(m.clone()))
            : this.trackMat(src.material.clone());

          const inst = new THREE.InstancedMesh(geo, mat, list.length);
          inst.name = `SlopeRocks_v${vIdx}`;
          inst.castShadow = true;
          inst.receiveShadow = true;
          localMat.multiplyMatrices(invRoot, src.matrixWorld);

          for (let i = 0; i < list.length; i++) {
            const r = list[i];
            const s = Math.max(0.55, r.radius / 1.3);
            dummy.position.set(r.x, r.y, r.z);
            dummy.rotation.set(0, i * 1.7 + vIdx, 0);
            dummy.scale.set(s, Math.max(0.5, r.height / 1.4), s);
            dummy.updateMatrix();
            combinedMat.multiplyMatrices(dummy.matrix, localMat);
            inst.setMatrixAt(i, combinedMat);
          }
          inst.frustumCulled = false;
          inst.instanceMatrix.needsUpdate = true;
          this.group.add(inst);
        }
      });
      return;
    }

    const rockGeo = this.trackGeo(new THREE.DodecahedronGeometry(1.0, 1));
    // Non-indexed triangles retain hard edges with the regular lit shader.
    rockGeo.computeVertexNormals();
    const rockMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x5c6470,
        roughness: 0.9,
      }),
    );

    applyMacroRockVariation(rockMat);
    const inst = new THREE.InstancedMesh(rockGeo, rockMat, rocks.length);
    inst.name = 'SlopeRocks';
    inst.castShadow = true;
    inst.receiveShadow = true;

    const dummy = new THREE.Object3D();
    for (let i = 0; i < rocks.length; i++) {
      const r = rocks[i];
      dummy.position.set(r.x, r.y + r.height * 0.25, r.z);
      dummy.rotation.set(i * 0.4, i * 1.7, i * 0.2);
      dummy.scale.set(r.radius, r.height * 0.65, r.radius * 0.95);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.frustumCulled = false;
    inst.instanceMatrix.needsUpdate = true;
    this.group.add(inst);
  }

  private buildSlalomGates(gates: ObstacleCollider[], propsRoot: THREE.Group | null): void {
    const glbGate = propsRoot?.getObjectByName('SlalomGate');
    if (glbGate) {
      for (let i = 0; i < gates.length; i++) {
        const g = gates[i];
        const clone = glbGate.clone(true);
        clone.position.set(g.x, g.y, g.z);
        clone.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            o.castShadow = true;
            o.receiveShadow = true;
          }
        });
        this.group.add(clone);
        this.slalomGateRoots.push({ root: clone, z: g.z });
      }
      return;
    }

    // Crisp alpine race slalom poles with alternating red/blue pennants
    const poleGeo = this.trackGeo(new THREE.CylinderGeometry(0.055, 0.06, 2.35, 7));
    poleGeo.translate(0, 1.175, 0);
    const flagGeo = this.trackGeo(new THREE.BoxGeometry(0.72, 0.48, 0.04));
    flagGeo.translate(0.38, 1.92, 0);

    const redMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xe03131, roughness: 0.45 }));
    const blueMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x1971c2, roughness: 0.45 }));

    const redPoles: ObstacleCollider[] = [];
    const bluePoles: ObstacleCollider[] = [];
    gates.forEach((g, idx) => (idx % 2 === 0 ? redPoles : bluePoles).push(g));

    const addGroup = (list: ObstacleCollider[], mat: THREE.Material) => {
      if (list.length === 0) return;
      const poles = new THREE.InstancedMesh(poleGeo, mat, list.length);
      const flags = new THREE.InstancedMesh(flagGeo, mat, list.length);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < list.length; i++) {
        const g = list[i];
        dummy.position.set(g.x, g.y, g.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        poles.setMatrixAt(i, dummy.matrix);
        flags.setMatrixAt(i, dummy.matrix);
      }
      poles.castShadow = true;
      flags.castShadow = true;
      poles.frustumCulled = false;
      flags.frustumCulled = false;
      poles.instanceMatrix.needsUpdate = true;
      flags.instanceMatrix.needsUpdate = true;
      this.group.add(poles, flags);
    };

    addGroup(redPoles, redMat);
    addGroup(bluePoles, blueMat);
  }

  public triggerFinishDelivery(giftsCollected: number, onGiftDelivered?: () => void): void {
    // The chase camera passes under the lintel after the rider. Keep it out of the close-up.
    if (this.finishArch) this.finishArch.visible = false;
    this.delivery?.trigger(giftsCollected, onGiftDelivered);
  }

  private buildFinishArch(propsRoot: THREE.Group | null): void {
    const finishSample = this.surface.sampleSurface(0, this.track.length);
    const fx = finishSample.centerX;
    const fy = this.surface.sampleSurface(fx, this.track.length).height;
    const fz = this.track.length;
    this.finishArchOrigin.set(fx, fy, fz);
    if (!this.mobileLite) {
      const offset = Math.min(22, Math.max(14, finishSample.trackHalfWidth * 1.25)) * 0.32;
      for (const side of [-1, 1]) {
        this.beamSpecs.push({ x: fx + side * offset, y: fy + 5.42, z: fz + 0.18, height: 5.6, bottomRadius: 2.4, color: 0xffdd94 });
      }
    }

    const plaza = this.surface.sampleSurface(0, fz + 14.5);
    this.delivery = new DeliveryPlaza(
      Math.min(11, Math.max(7, finishSample.trackHalfWidth * 0.625)), plaza.centerX - fx,
      this.surface.sampleSurface(plaza.centerX, fz + 14.5).height - fy,
      this.surface.sampleSurface(fx, fz + 10.5).height - fy);
    this.delivery.position.copy(this.finishArchOrigin);
    this.finishEffects.add(this.delivery);

    // The tree is static. Keep its light in the scene when the plaza is culled
    // so the warmup, ride and finish all use the same NUM_POINT_LIGHTS.
    const star = this.delivery.getObjectByProperty('isPointLight', true);
    if (star instanceof THREE.PointLight) {
      this.group.attach(star);
      this.deliveryLight = { light: star, intensity: star.intensity };
    }

    const glbArch = propsRoot?.getObjectByName('FinishArch');
    if (glbArch) {
      const arch = glbArch.clone(true);
      arch.position.set(fx, fy, fz);
      arch.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      this.finishArch = new THREE.Group();
      this.finishArch.add(arch);
      this.group.add(this.finishArch);
      return;
    }

    // Festive alpine timber & crimson banner FinishArch with warm glowing bulbs
    const arch = new THREE.Group();
    arch.name = 'FallbackFinishArch';
    arch.position.set(fx, fy, fz);

    const span = Math.min(22, Math.max(14, finishSample.trackHalfWidth * 1.25));
    const halfSpan = span * 0.5;

    const timberMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x5c381e, roughness: 0.78 }));
    const bannerMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc92a2a,
        emissive: new THREE.Color(0x5a0d0d),
        emissiveIntensity: 0.35,
        roughness: 0.5,
      }),
    );
    const goldMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffe066,
        emissive: new THREE.Color(0xffb703),
        emissiveIntensity: 1.8,
        roughness: 0.3,
      }),
    );

    const pillarGeo = this.trackGeo(new THREE.CylinderGeometry(0.32, 0.42, 7.6, 8));
    for (const side of [-1, 1]) {
      const pillar = new THREE.Mesh(pillarGeo, timberMat);
      pillar.position.set(side * halfSpan, 3.6, 0);
      pillar.castShadow = true;
      arch.add(pillar);
    }

    const crossBeam = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(span + 1.8, 0.55, 0.55)), timberMat);
    crossBeam.position.set(0, 7.2, 0);
    crossBeam.castShadow = true;
    arch.add(crossBeam);

    const banner = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(span - 0.8, 1.5, 0.24)), bannerMat);
    banner.position.set(0, 6.2, 0);
    banner.castShadow = true;
    arch.add(banner);

    // Festive warm fairy lights along the finish arch
    const bulbGeo = this.trackGeo(new THREE.SphereGeometry(0.14, 8, 6));
    const bulbCount = 13;
    for (let i = 0; i < bulbCount; i++) {
      const t = i / (bulbCount - 1);
      const bx = THREE.MathUtils.lerp(-halfSpan + 0.5, halfSpan - 0.5, t);
      const bulb = new THREE.Mesh(bulbGeo, goldMat);
      bulb.position.set(bx, 5.42, 0.18);
      arch.add(bulb);
    }

    this.finishArch = arch;
    this.group.add(arch);
  }

  private buildGifts(_propsRoot: THREE.Group | null): void {
    const ringGeo = this.trackGeo(new THREE.TorusGeometry(0.72, 0.045, 8, 24));
    ringGeo.rotateX(Math.PI / 2);

    const goldRingMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffe066,
        emissive: new THREE.Color(0xffb703),
        emissiveIntensity: 2.0,
        roughness: 0.25,
      }),
    );
    const redRingMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xff8787,
        emissive: new THREE.Color(0xff4d4d),
        emissiveIntensity: 1.4,
        roughness: 0.3,
      }),
    );

    const boxGeo = this.trackGeo(new THREE.BoxGeometry(0.78, 0.78, 0.78));
    const ribbonGeoA = this.trackGeo(new THREE.BoxGeometry(0.82, 0.82, 0.16));
    const ribbonGeoB = this.trackGeo(new THREE.BoxGeometry(0.16, 0.82, 0.82));
    const bowGeo = this.trackGeo(new THREE.TorusGeometry(0.15, 0.04, 6, 12));

    const redBoxMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xd62828, roughness: 0.35, metalness: 0.1 }));
    const goldBoxMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffc300,
        emissive: new THREE.Color(0x9a6400),
        emissiveIntensity: 0.4,
        roughness: 0.22,
        metalness: 0.65,
      }),
    );
    const ribbonMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xfff3bf,
        emissive: new THREE.Color(0xffb703),
        emissiveIntensity: 0.45,
        roughness: 0.3,
      }),
    );

    // Lightweight crisp procedural gift boxes (eliminates ~980k tris & ~360 draw calls from 24k-tri GLB gift clones!)
    for (let i = 0; i < this.gifts.length; i++) {
      const g = this.gifts[i];
      const root = new THREE.Group();
      root.name = `Gift_${g.id}`;
      root.position.set(g.x, g.y + 0.85, g.z);
      root.visible = !g.collected;

      const box = new THREE.Mesh(boxGeo, g.golden ? goldBoxMat : redBoxMat);
      box.castShadow = false;
      const bowL = new THREE.Mesh(bowGeo, ribbonMat);
      bowL.position.set(-0.11, 0.46, 0);
      bowL.rotation.set(0.25, 0, 0.55);
      const bowR = new THREE.Mesh(bowGeo, ribbonMat);
      bowR.position.set(0.11, 0.46, 0);
      bowR.rotation.set(0.25, 0, -0.55);
      root.add(box, new THREE.Mesh(ribbonGeoA, ribbonMat), new THREE.Mesh(ribbonGeoB, ribbonMat), bowL, bowR);

      const ring = new THREE.Mesh(ringGeo, g.golden ? goldRingMat : redRingMat);
      ring.position.y = -0.35;
      root.add(ring);

      this.group.add(root);
      this.giftVisuals.set(g.id, {
        id: g.id,
        golden: g.golden,
        root,
        ring,
        baseY: g.y + 0.85,
        phase: i * 0.85,
        collected: g.collected,
        popTimer: 0,
      });
    }
  }

  /** Shared, tracked meshes for the stars and power-ups. Their roots keep the gameplay positions. */
  private buildPickups(): void {
    const outline = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? 0.3 : 0.68, a = Math.PI / 2 + i * Math.PI / 5;
      if (i) outline.lineTo(r * Math.cos(a), r * Math.sin(a));
      else outline.moveTo(r * Math.cos(a), r * Math.sin(a));
    }
    const starGeo = this.trackGeo(new THREE.ExtrudeGeometry(outline, {
      depth: 0.22, bevelEnabled: true, bevelSize: 0.10, bevelThickness: 0.08, bevelSegments: 1,
    }).translate(0, 0, -0.11));
    const starInnerGeo = this.trackGeo(new THREE.ShapeGeometry(outline).scale(0.62, 0.62, 1).translate(0, 0, 0.202));

    // A single radial texture makes the halos soft without per-frame work or a DOM canvas.
    const haloPixels = new Uint8Array(64 * 64 * 4);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        const distance = Math.hypot(x - 31.5, y - 31.5) / 31.5;
        const falloff = Math.max(0, 1 - distance);
        const offset = (y * 64 + x) * 4;
        haloPixels[offset] = haloPixels[offset + 1] = haloPixels[offset + 2] = 255;
        haloPixels[offset + 3] = Math.round(160 * falloff * falloff);
      }
    }
    const haloTexture = new THREE.DataTexture(haloPixels, 64, 64, THREE.RGBAFormat);
    haloTexture.needsUpdate = true;
    this.disposableTextures.push(haloTexture);
    const haloMat = (color: number, opacity: number) => this.trackMat(new THREE.SpriteMaterial({
      map: haloTexture, color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    const innerMat = (color: number, opacity: number) => this.trackMat(new THREE.MeshBasicMaterial({
      color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    }));
    const outlineMat = (color: number, opacity: number) => this.trackMat(new THREE.MeshBasicMaterial({
      color, transparent: true, opacity, depthWrite: false, side: THREE.BackSide,
    }));
    this.starLooks = {
      new: {
        core: this.trackMat(new THREE.MeshStandardMaterial({
          color: 0xffc526, emissive: 0xff9208, emissiveIntensity: 0.65, roughness: 0.22, metalness: 0.48,
        })),
        halo: haloMat(0xffc84d, 0.8), inner: innerMat(0xfff4a8, 0.38), outline: outlineMat(0xffe88a, 0.3),
      },
      owned: {
        core: this.trackMat(new THREE.MeshStandardMaterial({
          color: 0xb9d9ed, emissive: 0x72b9dd, emissiveIntensity: 0.55, roughness: 0.18, metalness: 0.2,
          transparent: true, opacity: 0.45, depthWrite: false,
        })),
        halo: haloMat(0xa4dbfa, 0.42), inner: innerMat(0xd5f3ff, 0.13), outline: outlineMat(0xc4edff, 0.2),
      },
    };
    const makeHalo = (material: THREE.SpriteMaterial, size: number) => {
      const halo = new THREE.Sprite(material);
      halo.scale.set(size, size, 1);
      halo.userData.__excludeAO = true;
      return halo;
    };
    const place = (item: Vec3 & { id: string }, name: string, phase: number): PickupVisual => {
      const root = new THREE.Group();
      root.name = name;
      root.position.set(item.x, item.y, item.z);
      this.group.add(root);
      return { root, baseY: item.y, phase, collected: false, popTimer: 0 };
    };
    for (const star of this.stars) {
      const visual = place(star, `Star_${star.id}`, star.index * 1.7);
      const look = this.starLooks[star.alreadyOwned ? 'owned' : 'new'];
      const core = new THREE.Mesh(starGeo, look.core);
      core.castShadow = !star.alreadyOwned;
      // GTAO caches its exclusion list before ownership can change on a fast restart.
      core.userData.__excludeAO = true;
      const outlineMesh = new THREE.Mesh(starGeo, look.outline);
      outlineMesh.scale.setScalar(1.09);
      outlineMesh.userData.__excludeAO = true;
      const inner = new THREE.Mesh(starInnerGeo, look.inner);
      inner.userData.__excludeAO = true;
      const halo = makeHalo(look.halo, 2.7);
      visual.root.add(halo, outlineMesh, core, inner);
      this.starVisuals.set(star.id, { ...visual, core, halo, inner, outline: outlineMesh });
    }

    // Open-top U: a red curved body and straight arms ending in metallic pole shoes.
    const magnetArcGeo = this.trackGeo(new THREE.TorusGeometry(0.4, 0.105, 8, 24, Math.PI).rotateZ(Math.PI));
    const magnetArmGeo = this.trackGeo(new THREE.BoxGeometry(0.21, 0.43, 0.22));
    const magnetCapGeo = this.trackGeo(new THREE.BoxGeometry(0.25, 0.22, 0.27));
    const sparkGeo = this.trackGeo(new THREE.OctahedronGeometry(0.10, 0));
    const magnetRed = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0xf12d38, emissive: 0x9c0b16, emissiveIntensity: 0.55, roughness: 0.28, metalness: 0.35,
    }));
    const poleSilver = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0xd5e4eb, emissive: 0x718c9c, emissiveIntensity: 0.32, roughness: 0.21, metalness: 0.58,
    }));
    const sparkGold = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xffe778 }));
    const magnetHalo = haloMat(0xffc259, 0.67);

    const shieldShape = new THREE.Shape();
    shieldShape.moveTo(0, 0.59);
    shieldShape.lineTo(0.45, 0.39);
    shieldShape.lineTo(0.41, -0.16);
    shieldShape.lineTo(0, -0.65);
    shieldShape.lineTo(-0.41, -0.16);
    shieldShape.lineTo(-0.45, 0.39);
    shieldShape.closePath();
    const shieldGeo = this.trackGeo(new THREE.ExtrudeGeometry(shieldShape, {
      depth: 0.14, bevelEnabled: true, bevelSize: 0.055, bevelThickness: 0.055, bevelSegments: 1,
    }).translate(0, 0, -0.07));
    const crystalBase = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x2ccbd4, emissive: 0x087d9f, emissiveIntensity: 0.72, roughness: 0.2, metalness: 0.28,
    }));
    const crystalBevel = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0xc3faff, emissive: 0x72d9f1, emissiveIntensity: 0.36, roughness: 0.17, metalness: 0.54,
    }));
    const rim = [
      [0, 0.5], [0.35, 0.33], [0.32, -0.12], [0, -0.54], [-0.32, -0.12], [-0.35, 0.33],
    ];
    const facetPositions: number[] = [];
    const facetColors: number[] = [];
    const shades = [0x9af8f6, 0x47d9e3, 0x24afd0, 0x69e4eb, 0x147fba, 0x57cfeb];
    for (let i = 0; i < rim.length; i++) {
      const a = rim[i], b = rim[(i + 1) % rim.length];
      facetPositions.push(0, 0.03, 0.24, a[0], a[1], 0.13, b[0], b[1], 0.13);
      const c = new THREE.Color(shades[i]);
      for (let j = 0; j < 3; j++) facetColors.push(c.r, c.g, c.b);
    }
    const facetGeo = this.trackGeo(new THREE.BufferGeometry());
    facetGeo.setAttribute('position', new THREE.Float32BufferAttribute(facetPositions, 3));
    facetGeo.setAttribute('color', new THREE.Float32BufferAttribute(facetColors, 3));
    facetGeo.computeVertexNormals();
    const facetMat = this.trackMat(new THREE.MeshStandardMaterial({
      vertexColors: true, emissive: 0x116c94, emissiveIntensity: 0.48, roughness: 0.14, metalness: 0.28,
      side: THREE.DoubleSide,
    }));
    const shieldRingGeo = this.trackGeo(new THREE.TorusGeometry(0.8, 0.035, 6, 40));
    const shieldRingMat = this.trackMat(new THREE.MeshBasicMaterial({
      color: 0x98edff, transparent: true, opacity: 0.52, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    const shieldHalo = haloMat(0x79dfff, 0.42);

    this.powerUps.forEach((item, i) => {
      const visual = place(item, `PowerUp_${item.id}`, i * 1.3);
      if (item.kind === 'magnet') {
        visual.root.add(makeHalo(magnetHalo, 2.7), new THREE.Mesh(magnetArcGeo, magnetRed));
        for (const side of [-1, 1]) {
          const arm = new THREE.Mesh(magnetArmGeo, magnetRed);
          arm.position.set(side * 0.4, 0.18, 0);
          const cap = new THREE.Mesh(magnetCapGeo, poleSilver);
          cap.position.set(side * 0.4, 0.4, 0);
          visual.root.add(arm, cap);
        }
        for (const [x, y, z, size] of [[-0.16, -0.08, 0.13, 0.75], [0.13, 0.06, 0.16, 1], [0, -0.22, 0.15, 0.55]]) {
          const spark = new THREE.Mesh(sparkGeo, sparkGold);
          spark.position.set(x, y, z);
          spark.scale.setScalar(size);
          spark.userData.__excludeAO = true;
          visual.root.add(spark);
        }
      } else {
        const ring = new THREE.Mesh(shieldRingGeo, shieldRingMat);
        ring.userData.__excludeAO = true;
        const crystal = new THREE.Mesh(shieldGeo, [crystalBase, crystalBevel]);
        crystal.castShadow = true;
        visual.root.add(makeHalo(shieldHalo, 2.5), ring, crystal, new THREE.Mesh(facetGeo, facetMat));
      }
      this.powerUpVisuals.set(item.id, visual);
    });
  }

  /** Tells the stars the active profile already has from the new ones. Safe to call before `build`. */
  public syncOwnedStars(owned: [boolean, boolean, boolean]): void {
    for (const star of this.stars) {
      star.alreadyOwned = owned[star.index];
      const visual = this.starVisuals.get(star.id);
      if (visual && this.starLooks) {
        const look = this.starLooks[star.alreadyOwned ? 'owned' : 'new'];
        visual.core.material = look.core;
        visual.core.castShadow = !star.alreadyOwned;
        visual.halo.material = look.halo;
        visual.inner.material = look.inner;
        visual.outline.material = look.outline;
      }
    }
  }

  public collectStar(id: string): void {
    const star = this.stars.find((s) => s.id === id);
    if (!star || star.collectedThisRun) return;
    star.collectedThisRun = true;
    this.popPickup(this.starVisuals.get(id), this.burstGoldMat);
  }

  public collectPowerUp(id: string): void {
    const item = this.powerUps.find((p) => p.id === id);
    if (!item || item.collected) return;
    item.collected = true;
    this.popPickup(this.powerUpVisuals.get(id), item.kind === 'magnet' ? this.burstRedMat : this.burstGoldMat);
  }

  private popPickup(visual: PickupVisual | undefined, mat: THREE.Material): void {
    if (!visual) return;
    visual.collected = true;
    visual.popTimer = 0.26;
    const { x, y, z } = visual.root.position;
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2, speed = 2.8 + Math.random() * 3.4;
      this.spawnBurst(mat, x, y, z, Math.cos(a) * speed, 2.6 + Math.random() * 3, Math.sin(a) * speed, 0.45 + Math.random() * 0.25);
    }
  }

  private updatePickup(visual: PickupVisual, dt: number, elapsedTime: number): void {
    const { root } = visual;
    if (!visual.collected) {
      root.rotation.y = elapsedTime * 1.8 + visual.phase;
      root.position.y = visual.baseY + Math.sin(elapsedTime * 2.6 + visual.phase) * 0.16;
    } else if (visual.popTimer > 0) {
      visual.popTimer = Math.max(0, visual.popTimer - dt);
      const t = 1 - visual.popTimer / 0.26;
      root.scale.setScalar(Math.max(0.001, 1 + 0.6 * t - 1.6 * t * t));
      root.rotation.y += dt * 14;
      if (visual.popTimer <= 0) root.visible = false;
    }
  }

  /**
   * Draws a parcel towards the rider and returns where it is now, null if it is gone or not built.
   * Only the visual moves: `GiftItem` keeps its place for the next run.
   */
  public pullGiftToward(id: string, targetPos: Vec3, dt: number): { x: number; y: number; z: number } | null {
    const visual = this.giftVisuals.get(id);
    if (!visual || visual.collected) return null;
    visual.pulled = true;
    visual.root.visible = true;
    const { position } = visual.root;
    const dx = targetPos.x - position.x, dy = targetPos.y - position.y, dz = targetPos.z - position.z;
    const distance = Math.hypot(dx, dy, dz);
    // A steady 26 m/s plus a share of the distance, so that it catches even a boosting rider.
    const step = Math.min(distance, 26 * dt + distance * (1 - Math.exp(-12 * dt)));
    if (distance > 1e-6) {
      const f = step / distance;
      position.set(position.x + dx * f, position.y + dy * f, position.z + dz * f);
    }
    return { x: position.x, y: position.y, z: position.z };
  }

  private railBatch?: THREE.InstancedMesh;
  private railAccent = new Map<string, number[]>();
  private litRail: string | null = null;

  public highlightRail(id: string | null) {
    const mesh = this.railBatch;
    if (!mesh || this.litRail === id) return;
    this.litRail = id;
    for (const [key, indices] of this.railAccent) {
      const color = new THREE.Color(key === id ? 0x68fffa : 0xffaf12);
      for (const i of indices) mesh.setColorAt(i, color);
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  private buildRails() {
    const parts: {matrix: THREE.Matrix4; color: THREE.Color}[] = [];
    const piece = new THREE.Object3D();
    for (const rail of this.rails) {
      const accents: number[] = [];
      this.railAccent.set(rail.id, accents);
      const width = rail.style === 'box' ? 1.65 : 0.44;
      const yaw = Math.atan(rail.dxDz);
      const add = (z: number, y: number, w: number, h: number, depth: number, pitch: number, color: number) => {
        piece.position.set(railX(rail, z), y, z);
        piece.rotation.set(pitch, yaw, 0, 'YXZ');
        piece.scale.set(w, h, depth);
        piece.updateMatrix();
        if (color === 0xffaf12) accents.push(parts.length);
        parts.push({matrix: piece.matrix.clone(), color: new THREE.Color(color)});
      };
      for (let z = rail.zStart - APPROACH; z < rail.zEnd; z += z < rail.zStart ? APPROACH : 2) {
        const ramp = z < rail.zStart;
        const dz = ramp ? APPROACH : 2;
        const mid = z + dz / 2;
        const {y, slope} = railProfile(rail, mid);
        const flat = Math.hypot(1, rail.dxDz);
        const pitch = -Math.atan(slope / flat);
        const depth = dz * Math.hypot(flat, slope) + 0.025;
        const layer = (w: number, h: number, drop: number, color: number) =>
          add(mid, y - (drop + h / 2) / Math.cos(pitch), w, h, depth, pitch, color);
        if (ramp) {
          layer(2.6, 1.2, 0, 0xe9f8ff);
          layer(0.28, 0.02, -0.012, 0xffaf12);
          continue;
        }
        layer(width, 0.09, 0, 0xffaf12);
        const ground = this.surface.sampleSurface(railX(rail, mid), mid).height;
        layer(width * 0.94, rail.style === 'box' ? y - ground + 0.2 : 0.18, 0.085, 0x075dde);
        if (rail.style !== 'box' && (z - rail.zStart) % 4 === 0) {
          add(mid, (ground + y) / 2 - 0.18, 0.19, y - ground, 0.22, 0, 0xff6224);
        }
      }
    }
    if (!parts.length) return;
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({
      metalness: 0.22, roughness: 0.28,
    }), parts.length);
    mesh.frustumCulled = false;
    parts.forEach(({matrix, color}, i) => { mesh.setMatrixAt(i, matrix); mesh.setColorAt(i, color); });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.railBatch = mesh;
    this.group.add(mesh);
  }

  /** Surface for RiderPhysics, with the same arcade features this world draws. */
  public createPhysicsSurface(): SurfaceSampler {
    return withArcadeFeatures(this.surface, this.features, this.megaJumps, this.rails);
  }

  /** Shared chevron geometry + glowing materials for turbo arches and mega-kicker approaches. */
  private ensureChevronAssets(): void {
    if (this.chevronFlatGeo) return;
    const shape = new THREE.Shape();
    shape.moveTo(-0.6, -0.4);
    shape.lineTo(0, 0.1);
    shape.lineTo(0.6, -0.4);
    shape.lineTo(0.6, -0.7);
    shape.lineTo(0, -0.2);
    shape.lineTo(-0.6, -0.7);
    shape.closePath();
    // Upright sign version: lies in XY, tip toward +Y
    this.chevronSignGeo = this.trackGeo(new THREE.ShapeGeometry(shape));
    // Flat snow version: lies in XZ, tip toward +Z
    const flat = new THREE.ShapeGeometry(shape);
    flat.rotateX(Math.PI / 2);
    this.chevronFlatGeo = this.trackGeo(flat);

    this.chevGoldMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffc61a,
        emissive: new THREE.Color(0xffa800),
        emissiveIntensity: 1.0,
        roughness: 0.4,
        side: THREE.DoubleSide,
      }),
    );
    this.chevCyanMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x22d3ee,
        emissive: new THREE.Color(0x22d3ee),
        emissiveIntensity: 1.0,
        roughness: 0.4,
        side: THREE.DoubleSide,
      }),
    );
  }

  private makeInstanced(
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    count: number,
    name: string,
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.name = name;
    parent.add(mesh);
    return mesh;
  }

  /** Flat chevron matrix hugging the snow at (x, z); `yaw` rotates it about the snow normal. */
  private chevronMatrix(out: THREE.Matrix4, x: number, z: number, yaw: number, scale: number): void {
    const s = this.surface.sampleSurface(x, z);
    const n = new THREE.Vector3(s.normal.x, s.normal.y, s.normal.z).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
    q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw));
    out.compose(new THREE.Vector3(x, s.height + 0.05, z), q, new THREE.Vector3(scale, 1, scale));
  }

  private buildArcadeFeatures(): void {
    const turbo = this.features.filter((f) => f.kind === 'turbo_gate');
    const slalom = this.features.filter((f) => f.kind === 'slalom_gate');
    const snowmen = this.features.filter((f) => f.kind === 'snowman');
    if (turbo.length + slalom.length + snowmen.length === 0) return;

    const root = new THREE.Group();
    root.name = 'ArcadeFeatures';
    this.group.add(root);

    this.snowChunkMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xf4f8ff, roughness: 0.85 }),
    );

    const mk = (f: TrackFeature, rotYExtra: number): FeatureRecord => {
      const base = new THREE.Matrix4()
        .makeRotationY(f.yaw + rotYExtra)
        .setPosition(f.x, f.y, f.z);
      const rec: FeatureRecord = { feature: f, base, parts: [], animKind: 0, animT: 0, hidden: false };
      this.featureRecords.set(f.id, rec);
      return rec;
    };
    const place = (rec: FeatureRecord, mesh: THREE.InstancedMesh, index: number, local: THREE.Matrix4): void => {
      rec.parts.push({ mesh, index, local });
      mesh.setMatrixAt(index, new THREE.Matrix4().multiplyMatrices(rec.base, local));
    };
    const finish = (...meshes: THREE.InstancedMesh[]): void => {
      for (const m of meshes) m.instanceMatrix.needsUpdate = true;
    };
    const T = (x: number, y: number, z: number, sx = 1, sy = 1, sz = 1): THREE.Matrix4 =>
      new THREE.Matrix4().compose(
        new THREE.Vector3(x, y, z),
        new THREE.Quaternion(),
        new THREE.Vector3(sx, sy, sz),
      );

    // ---- a) Turbo arches ----
    if (turbo.length > 0) {
      this.ensureChevronAssets();
      const chevGold = this.chevGoldMat as THREE.MeshStandardMaterial;
      const chevCyan = this.chevCyanMat as THREE.MeshStandardMaterial;
      this.turboBlueMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x1c4fd8,
          emissive: new THREE.Color(0x2f6bff),
          emissiveIntensity: 1.2,
          roughness: 0.4,
        }),
      );
      this.turboGoldMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xffc61a,
          emissive: new THREE.Color(0xffa800),
          emissiveIntensity: 1.4,
          roughness: 0.35,
          side: THREE.DoubleSide,
        }),
      );
      const pillarGeo = this.trackGeo(new THREE.BoxGeometry(0.42, 1, 0.42));
      pillarGeo.translate(0, 0.5, 0);
      const beamGeo = this.trackGeo(new THREE.BoxGeometry(1, 0.35, 0.45));

      const n = turbo.length;
      const pillars = this.makeInstanced(root, pillarGeo, this.turboBlueMat, n * 2, 'TurboPillars');
      const beams = this.makeInstanced(root, beamGeo, this.turboGoldMat, n, 'TurboBeams');
      const signs = this.makeInstanced(root, this.chevronSignGeo as THREE.BufferGeometry, this.turboGoldMat, n * 3, 'TurboSigns');
      const groundGold = this.makeInstanced(root, this.chevronFlatGeo as THREE.BufferGeometry, chevGold, n * 2, 'TurboGroundGold');
      const groundCyan = this.makeInstanced(root, this.chevronFlatGeo as THREE.BufferGeometry, chevCyan, n, 'TurboGroundCyan');

      const wp = new THREE.Vector3();
      const m = new THREE.Matrix4();
      turbo.forEach((f, i) => {
        const rec = mk(f, 0);
        const H = f.height + 0.6;
        const px = f.radius + 0.35;
        place(rec, pillars, i * 2, T(-px, 0, 0, 1, H, 1));
        place(rec, pillars, i * 2 + 1, T(px, 0, 0, 1, H, 1));
        place(rec, beams, i, T(0, H - 0.1, 0, 2 * px + 0.42, 1, 1));
        place(rec, signs, i * 3, T(-0.7, H - 0.1, -0.25, 0.45, 0.45, 1));
        place(rec, signs, i * 3 + 1, T(0, H - 0.1, -0.25, 0.45, 0.45, 1));
        place(rec, signs, i * 3 + 2, T(0.7, H - 0.1, -0.25, 0.45, 0.45, 1));

        const zs = [-7, -4.5, -2];
        for (let k = 0; k < 3; k++) {
          wp.set(0, 0, zs[k]).applyMatrix4(rec.base);
          this.chevronMatrix(m, wp.x, wp.z, f.yaw, 1.3);
          if (k === 1) groundCyan.setMatrixAt(i, m);
          else groundGold.setMatrixAt(i * 2 + (k === 0 ? 0 : 1), m);
        }
      });
      finish(pillars, beams, signs, groundGold, groundCyan);
    }

    // ---- b) Bonus slalom gates ----
    if (slalom.length > 0) {
      const redMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xe03131,
          emissive: new THREE.Color(0xff2a2a),
          emissiveIntensity: 0.35,
          roughness: 0.5,
          side: THREE.DoubleSide,
        }),
      );
      const blueMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x1971c2,
          emissive: new THREE.Color(0x2f7bff),
          emissiveIntensity: 0.35,
          roughness: 0.5,
          side: THREE.DoubleSide,
        }),
      );
      const tipMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xffc61a,
          emissive: new THREE.Color(0xffa800),
          emissiveIntensity: 1.6,
          roughness: 0.3,
        }),
      );
      const poleGeo = this.trackGeo(new THREE.CylinderGeometry(0.06, 0.06, 2.1, 8));
      poleGeo.translate(0, 1.05, 0);
      const panelGeo = this.trackGeo(new THREE.PlaneGeometry(1, 0.62));
      const tipGeo = this.trackGeo(new THREE.SphereGeometry(0.09, 8, 6));

      const redCount = Math.ceil(slalom.length / 2);
      const blueCount = Math.floor(slalom.length / 2);
      const redPoles = this.makeInstanced(root, poleGeo, redMat, redCount * 2, 'BonusPolesRed');
      const redPanels = this.makeInstanced(root, panelGeo, redMat, redCount, 'BonusPanelsRed');
      const tips = this.makeInstanced(root, tipGeo, tipMat, slalom.length * 2, 'BonusTips');
      const bluePoles = blueCount > 0 ? this.makeInstanced(root, poleGeo, blueMat, blueCount * 2, 'BonusPolesBlue') : null;
      const bluePanels = blueCount > 0 ? this.makeInstanced(root, panelGeo, blueMat, blueCount, 'BonusPanelsBlue') : null;

      slalom.forEach((f, i) => {
        const rec = mk(f, 0);
        const isRed = i % 2 === 0;
        const ci = Math.floor(i / 2);
        const poles = isRed ? redPoles : (bluePoles as THREE.InstancedMesh);
        const panels = isRed ? redPanels : (bluePanels as THREE.InstancedMesh);
        place(rec, poles, ci * 2, T(-f.radius, 0, 0));
        place(rec, poles, ci * 2 + 1, T(f.radius, 0, 0));
        place(rec, panels, ci, T(0, 1.75, 0, Math.max(0.2, 2 * f.radius - 0.12), 1, 1));
        place(rec, tips, i * 2, T(-f.radius, 2.19, 0));
        place(rec, tips, i * 2 + 1, T(f.radius, 2.19, 0));
      });
      finish(redPoles, redPanels, tips);
      if (bluePoles && bluePanels) finish(bluePoles, bluePanels);
    }

    // ---- c) Snowmen ----
    if (snowmen.length > 0) {
      const sphere = (r: number, x: number, y: number, z: number): THREE.BufferGeometry => {
        const g = new THREE.SphereGeometry(r, 14, 10);
        g.translate(x, y, z);
        return g;
      };
      const merge = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => {
        const merged = mergeGeometries(parts);
        for (const p of parts) p.dispose();
        if (!merged) throw new Error('mergeGeometries failed');
        return this.trackGeo(merged);
      };

      const bodyGeo = merge([sphere(0.42, 0, 0.38, 0), sphere(0.3, 0, 0.95, 0), sphere(0.21, 0, 1.38, 0)]);

      const noseG = new THREE.ConeGeometry(0.045, 0.22, 8);
      noseG.rotateX(Math.PI / 2);
      noseG.translate(0, 1.38, 0.32);
      const noseGeo = this.trackGeo(noseG);

      const brim = new THREE.CylinderGeometry(0.2, 0.2, 0.03, 12);
      brim.translate(0, 1.6, 0);
      const crown = new THREE.CylinderGeometry(0.12, 0.12, 0.22, 12);
      crown.translate(0, 1.72, 0);
      const hatGeo = merge([brim, crown]);

      const scarfG = new THREE.TorusGeometry(0.24, 0.06, 8, 16);
      scarfG.rotateX(Math.PI / 2);
      scarfG.translate(0, 1.17, 0);
      const scarfGeo = this.trackGeo(scarfG);

      const coalGeo = merge([
        sphere(0.025, -0.07, 1.43, 0.19),
        sphere(0.025, 0.07, 1.43, 0.19),
        sphere(0.03, 0, 1.12, 0.247),
        sphere(0.03, 0, 0.95, 0.3),
        sphere(0.03, 0, 0.78, 0.247),
      ]);

      const snowMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xf4f8ff,
          roughness: 0.85,
          emissive: new THREE.Color(0x223344),
          emissiveIntensity: 0.15,
        }),
      );
      const noseMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xff7a00, roughness: 0.6 }));
      const blackMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x0b0b0e, roughness: 0.7 }));
      const scarfMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xd62828, roughness: 0.7 }));

      const n = snowmen.length;
      const body = this.makeInstanced(root, bodyGeo, snowMat, n, 'SnowmanBody');
      const nose = this.makeInstanced(root, noseGeo, noseMat, n, 'SnowmanNose');
      const hat = this.makeInstanced(root, hatGeo, blackMat, n, 'SnowmanHat');
      const scarf = this.makeInstanced(root, scarfGeo, scarfMat, n, 'SnowmanScarf');
      const coal = this.makeInstanced(root, coalGeo, blackMat, n, 'SnowmanCoal');

      const ident = new THREE.Matrix4();
      snowmen.forEach((f, i) => {
        const rec = mk(f, Math.PI);
        place(rec, body, i, ident.clone());
        place(rec, nose, i, ident.clone());
        place(rec, hat, i, ident.clone());
        place(rec, scarf, i, ident.clone());
        place(rec, coal, i, ident.clone());
      });
      finish(body, nose, hat, scarf, coal);
    }
  }

  private buildMegaJumpChevrons(): void {
    if (this.megaJumps.length === 0) return;
    this.ensureChevronAssets();
    const chevGold = this.chevGoldMat as THREE.MeshStandardMaterial;
    const chevCyan = this.chevCyanMat as THREE.MeshStandardMaterial;

    const zs: Array<{ j: MegaJump; z: number }> = [];
    for (const j of this.megaJumps) {
      for (let z = j.zStart + 2; z <= j.zPeak - 2; z += 3) zs.push({ j, z });
    }

    const root = new THREE.Group();
    root.name = 'MegaJumpChevrons';
    this.group.add(root);

    const goldCount = Math.ceil(zs.length / 2);
    const cyanCount = Math.floor(zs.length / 2);
    const gold = goldCount > 0 ? this.makeInstanced(root, this.chevronFlatGeo as THREE.BufferGeometry, chevGold, goldCount, 'MegaChevGold') : null;
    const cyan = cyanCount > 0 ? this.makeInstanced(root, this.chevronFlatGeo as THREE.BufferGeometry, chevCyan, cyanCount, 'MegaChevCyan') : null;

    const m = new THREE.Matrix4();
    zs.forEach(({ j, z }, i) => {
      const cx = this.surface.sampleSurface(0, z).centerX + j.xOffset;
      this.chevronMatrix(m, cx, z, 0, Math.min(4, j.width * 0.25) / 1.2);
      const target = i % 2 === 0 ? gold : cyan;
      if (target) target.setMatrixAt(Math.floor(i / 2), m);
    });
    if (gold) gold.instanceMatrix.needsUpdate = true;
    if (cyan) cyan.instanceMatrix.needsUpdate = true;

    const poleGeo = this.trackGeo(new THREE.CylinderGeometry(0.07, 0.07, 2.6, 8));
    poleGeo.translate(0, 1.3, 0);
    const poles = this.makeInstanced(root, poleGeo, chevGold, this.megaJumps.length * 2, 'MegaLipPoles');
    this.megaJumps.forEach((j, i) => {
      const cx = this.surface.sampleSurface(0, j.zPeak).centerX + j.xOffset;
      for (let side = 0; side < 2; side++) {
        const x = cx + (side === 0 ? -1 : 1) * (j.width / 2);
        const y = this.surface.sampleSurface(x, j.zPeak).height;
        m.makeTranslation(x, y, j.zPeak);
        poles.setMatrixAt(i * 2 + side, m);
      }
    });
    poles.instanceMatrix.needsUpdate = true;
  }

  private spawnBurst(
    mat: THREE.Material,
    px: number, py: number, pz: number,
    vx: number, vy: number, vz: number,
    life: number,
    floorY?: number,
  ): void {
    const resolvedFloor = floorY ?? (this.surface.sampleSurface(px, pz).height + 0.08);
    const stdMat = mat as THREE.MeshStandardMaterial;
    const srcColor = stdMat.color ?? this.burstTmpColor.setHex(0xffe066);
    if (this.burstParticles.length >= MAX_BURST_PARTICLES) {
      // Recycle the oldest slot instead of allocating new objects
      const oldest = this.burstParticles.shift()!;
      oldest.px = px; oldest.py = py; oldest.pz = pz;
      oldest.vx = vx; oldest.vy = vy; oldest.vz = vz;
      oldest.rx = 0; oldest.ry = 0;
      oldest.age = 0; oldest.life = life;
      oldest.floorY = resolvedFloor;
      oldest.color.copy(srcColor);
      this.burstParticles.push(oldest);
      return;
    }
    this.burstParticles.push({
      px, py, pz, vx, vy, vz,
      rx: 0, ry: 0,
      age: 0, life,
      floorY: resolvedFloor,
      color: srcColor.clone(),
    });
  }

  /** Writes base * anim * local for every part of a record. */
  private writeFeatureMatrices(rec: FeatureRecord, anim: THREE.Matrix4 | null): void {
    const baseAnim = this.featTmpB;
    if (anim) baseAnim.multiplyMatrices(rec.base, anim);
    else baseAnim.copy(rec.base);
    for (const p of rec.parts) {
      this.featTmpC.multiplyMatrices(baseAnim, p.local);
      p.mesh.setMatrixAt(p.index, this.featTmpC);
      p.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  private updateFeatureAnims(safeDt: number): void {
    for (let i = this.activeFeatureAnims.length - 1; i >= 0; i--) {
      const rec = this.activeFeatureAnims[i];
      rec.animT += safeDt;
      const t = rec.animT;
      const dur = rec.animKind === 1 ? 1.4 : 1.0;
      if (rec.hidden || t >= dur) {
        rec.animKind = 0;
        this.activeFeatureAnims.splice(i, 1);
        if (!rec.hidden) this.writeFeatureMatrices(rec, null);
        continue;
      }
      if (rec.animKind === 1) {
        this.featTmpA.makeRotationX(0.55 * Math.exp(-3 * t) * Math.cos(14 * t));
      } else {
        this.featTmpA.makeRotationZ(0.25 * Math.exp(-3 * t) * Math.cos(12 * t));
      }
      this.writeFeatureMatrices(rec, this.featTmpA);
    }
  }

  /** Visual reaction to a gate pass or an obstacle hit / jump-over reported by RiderPhysics. */
  public triggerFeature(event: TrackFeatureEvent): void {
    const rec = this.featureRecords.get(event.featureId);
    if (!rec) return;
    const f = rec.feature;

    if (event.kind === 'turbo_gate') {
      this.turboFlash = 2.5;
      const cyan = this.chevCyanMat;
      for (let i = 0; i < 16; i++) {
        const ang = (i / 16) * Math.PI * 2 + Math.random() * 0.3;
        const spd = 3 + Math.random() * 3;
        this.spawnBurst(
          i % 2 === 0 || !cyan ? this.burstGoldMat : cyan,
          f.x, f.y + 2.5, f.z,
          Math.cos(ang) * spd, 1 + Math.random() * 3, Math.sin(ang) * spd,
          0.5 + Math.random() * 0.3,
        );
      }
    } else if (event.kind === 'slalom_gate') {
      rec.animKind = 1;
      rec.animT = 0;
      if (!this.activeFeatureAnims.includes(rec)) this.activeFeatureAnims.push(rec);
      const wp = new THREE.Vector3(0, 1.75, 0).applyMatrix4(rec.base);
      for (let i = 0; i < 6; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 1.5 + Math.random() * 2;
        this.spawnBurst(
          this.burstRedMat, wp.x, wp.y, wp.z,
          Math.cos(ang) * spd, 1.5 + Math.random() * 2.5, Math.sin(ang) * spd,
          0.5 + Math.random() * 0.3,
        );
      }
    } else if (event.kind === 'snowman') {
      if (!event.cleared) {
        if (rec.hidden) return;
        rec.hidden = true;
        this.featTmpA.makeScale(0, 0, 0);
        for (const p of rec.parts) {
          p.mesh.setMatrixAt(p.index, this.featTmpA);
          p.mesh.instanceMatrix.needsUpdate = true;
        }
        const mat = this.snowChunkMat;
        if (!mat) return;
        for (let i = 0; i < 18; i++) {
          this.spawnBurst(
            mat,
            f.x + (Math.random() - 0.5) * 0.4, f.y + 0.4 + Math.random() * 1.0, f.z + (Math.random() - 0.5) * 0.4,
            event.dirX * event.speed * 0.35 + (Math.random() * 2 - 1) * 2.5,
            3 + Math.random() * 3,
            event.dirZ * event.speed * 0.35 + (Math.random() * 2 - 1) * 2.5,
            0.9,
          );
        }
      } else {
        if (rec.hidden) return;
        rec.animKind = 2;
        rec.animT = 0;
        if (!this.activeFeatureAnims.includes(rec)) this.activeFeatureAnims.push(rec);
        for (let i = 0; i < 10; i++) {
          const ang = (i / 10) * Math.PI * 2 + Math.random() * 0.3;
          const spd = 1.5 + Math.random() * 2.5;
          this.spawnBurst(
            this.burstGoldMat, f.x, f.y + 1.8, f.z,
            Math.cos(ang) * spd, 2 + Math.random() * 3, Math.sin(ang) * spd,
            0.5 + Math.random() * 0.3,
          );
        }
      }
    }
  }

  /** Gold sparks off the edge nearest to whatever Rudolf has just brushed past, carried along with him. */
  public sparkNearMiss(at: Vec3, side: -1 | 1, velocity: Vec3): void {
    for (let i = 0; i < 9; i++) {
      this.spawnBurst(
        this.burstGoldMat, at.x, at.y - 0.3 + Math.random() * 0.6, at.z,
        velocity.x * 0.8 + side * (1 + Math.random() * 3),
        velocity.y * 0.8 + 1.5 + Math.random() * 3,
        velocity.z * (0.75 + Math.random() * 0.2),
        0.3 + Math.random() * 0.2,
      );
    }
  }

  public collectGift(id: string): void {
    const visual = this.giftVisuals.get(id);
    if (!visual || visual.collected) return;

    visual.collected = true;
    visual.popTimer = 0.26;

    // Spawn sparkle burst at gift location (zero allocations via pooled InstancedMesh)
    const burstCount = visual.golden ? 18 : 12;
    const mat = visual.golden ? this.burstGoldMat : this.burstRedMat;
    const { x, y, z } = visual.root.position;
    const floorY = this.surface.sampleSurface(x, z).height + 0.08;
    for (let i = 0; i < burstCount; i++) {
      const ang = (i / burstCount) * Math.PI * 2 + Math.random() * 0.3;
      const spd = 2.8 + Math.random() * 3.8;
      this.spawnBurst(
        mat,
        x, y, z,
        Math.cos(ang) * spd,
        2.6 + Math.random() * 3.4,
        Math.sin(ang) * spd,
        0.48 + Math.random() * 0.28,
        floorY,
      );
    }
  }

  /** Puts everything a run uses up back in place, so that the next one starts without rebuilding the world. */
  public resetRun(): void {
    for (const gift of this.gifts) {
      gift.collected = false;
      const visual = this.giftVisuals.get(gift.id);
      if (!visual) continue;
      visual.collected = visual.pulled = false;
      visual.popTimer = 0;
      // A picked up parcel was pulled along with the rider and shrunk.
      visual.root.position.set(gift.x, visual.baseY, gift.z);
      visual.root.scale.setScalar(1);
      visual.root.visible = true;
    }
    for (const star of this.stars) star.collectedThisRun = false;
    for (const item of this.powerUps) item.collected = false;
    for (const visual of this.starVisuals.values()) this.resetPickupVisual(visual);
    for (const visual of this.powerUpVisuals.values()) this.resetPickupVisual(visual);
    this.activeFeatureAnims.length = 0;
    for (const rec of this.featureRecords.values()) {
      rec.hidden = false;
      rec.animKind = 0;
      this.writeFeatureMatrices(rec, null);
    }
    this.turboFlash = 0;
    for (const sh of this.activeTreeShakes) {
      this.applyTreeShakeMatrix(sh.record, this.treeSpeciesGroups[sh.record.speciesIdx], 0, sh.dirX, sh.dirZ);
    }
    this.activeTreeShakes.length = 0;
    this.burstParticles.length = 0;
    this.burstMesh.count = 0;
    this.burstMesh.visible = false;
    this.highlightRail(null);

    if (this.finishArch) this.finishArch.visible = true;
    this.pendingFireworks.length = this.fireworkRockets.length = 0;
    for (const spark of this.sparks) spark.age = spark.life;
    this.particles.count = 0;
    this.particles.visible = false;
    for (const halo of this.flashes) halo.visible = false;
    this.fireworkOnPop = undefined;
    this.delivery?.reset();
    this.grinchAmbush?.reset();
    this.penguinSquad?.reset();
    // Both are culled around the rider, who has just been at the finish.
    this.iceReflections?.update(0);
    const { centerX, height } = this.surface.sampleSurface(0, 0);
    if (this.town) this.updateTown(0, { x: centerX, y: height, z: 0 });
  }

  private resetPickupVisual(visual: PickupVisual): void {
    visual.collected = false;
    visual.popTimer = 0;
    visual.root.position.y = visual.baseY;
    visual.root.scale.setScalar(1);
    visual.root.visible = true;
  }

  /**
   * Launches a festive salvo of colorful bursting Alpine firework rockets
   * (gold, crimson, sky-blue, emerald) behind the sleigh, within the finish camera’s field of view.
   */
  public triggerFinishFireworks(onPop?: () => void): void {
    this.fireworkOnPop = onPop;
    const fx = this.finishArchOrigin.x;
    const fy = this.finishArchOrigin.y;
    const fz = this.finishArchOrigin.z;

    const salvo = [
      { delay: 0.0, dx: -5.5, dz: 25.0, peak: 6.7, colorIdx: 0 },
      { delay: 0.18, dx: 5.5, dz: 26.5, peak: 7.4, colorIdx: 1 },
      { delay: 0.55, dx: 0.0, dz: 29.0, peak: 8.6, colorIdx: 2 },
      { delay: 1.05, dx: -8.0, dz: 28.0, peak: 7.7, colorIdx: 3 },
      { delay: 1.45, dx: 7.8, dz: 27.5, peak: 8.1, colorIdx: 0 },
      { delay: 2.0, dx: -3.2, dz: 30.5, peak: 9.0, colorIdx: 1 },
      { delay: 2.55, dx: 3.8, dz: 29.5, peak: 8.3, colorIdx: 2 },
      { delay: 3.15, dx: -6.5, dz: 27.0, peak: 7.0, colorIdx: 3 },
      { delay: 3.7, dx: 6.2, dz: 28.5, peak: 7.9, colorIdx: 0 },
      { delay: 4.3, dx: 0.2, dz: 30.0, peak: 9.4, colorIdx: 1 },
    ];

    for (const r of salvo) {
      this.pendingFireworks.push({
        delay: r.delay,
        origin: new THREE.Vector3(fx + r.dx, fy + 2.4, fz + r.dz),
        peakY: fy + r.peak,
        colorIdx: r.colorIdx % this.fireworkColors.length,
      });
    }
  }

  private launchFireworkRocket(spec: PendingFirework): void {
    const fuseTime = 0.62 + Math.random() * 0.26;
    const riseH = Math.max(1, spec.peakY - spec.origin.y);
    const vy = riseH / fuseTime + 0.5 * 9.8 * fuseTime;
    const vel = new THREE.Vector3(
      (Math.random() - 0.5) * 3.2,
      vy,
      (Math.random() - 0.5) * 3.2,
    );

    this.fireworkRockets.push({
      position: spec.origin,
      vel,
      age: 0,
      fuseTime,
      trailAccum: 0,
      colorIdx: spec.colorIdx,
    });
  }

  private drawParticle(position: THREE.Vector3, scale: number, color: number): void {
    const index = this.particles.count++;
    this.particles.setMatrixAt(index, this.particleMatrix.makeScale(scale, scale, scale).setPosition(position));
    this.particles.setColorAt(index, this.fireworkColors[color]);
  }

  private updateFireworks(dt: number, elapsedTime: number): void {
    this.particles.count = 0;
    for (let i = this.pendingFireworks.length - 1; i >= 0; i--) {
      const spec = this.pendingFireworks[i];
      spec.delay -= dt;
      if (spec.delay <= 0) {
        this.launchFireworkRocket(spec);
        this.pendingFireworks.splice(i, 1);
      }
    }
    for (let i = this.fireworkRockets.length - 1; i >= 0; i--) {
      const r = this.fireworkRockets[i];
      r.age += dt;
      r.vel.y -= 9.8 * dt;
      r.position.addScaledVector(r.vel, dt);
      r.trailAccum += dt;
      if (r.trailAccum >= 0.025) {
        r.trailAccum = 0;
        this.emitSpark(r.position, 0, 0.34, 0.55).set(
          (Math.random() - 0.5) * 1.1, -1.4 - Math.random() * 1.2, (Math.random() - 0.5) * 1.1);
      }
      if (r.age >= r.fuseTime) {
        this.burstFireworkRocket(r);
        this.fireworkRockets.splice(i, 1);
      } else {
        this.drawParticle(r.position, 1.2, r.colorIdx);
      }
    }
    const drag = Math.exp(-1.55 * dt);
    for (let i = 0; i < this.sparks.length; i++) {
      const sp = this.sparks[i];
      if (sp.age >= sp.life) continue;
      sp.age += dt;
      if (sp.age >= sp.life) continue;
      sp.vel.multiplyScalar(drag);
      sp.vel.y -= 4.8 * dt;
      sp.position.addScaledVector(sp.vel, dt);
      const twinkle = 0.78 + 0.22 * Math.sin(elapsedTime * 28 + i * 2.1);
      this.drawParticle(sp.position, sp.scale * (1 - sp.age / sp.life) * twinkle, sp.color);
    }
    this.particles.visible = this.particles.count > 0;
    this.particles.instanceMatrix.needsUpdate = true;
    this.particles.instanceColor!.needsUpdate = true;
    for (const halo of this.flashes) {
      if (!halo.visible) continue;
      halo.material.opacity = Math.max(0, halo.material.opacity - dt / 0.45);
      halo.visible = halo.material.opacity > 0;
    }
  }

  private emitSpark(position: THREE.Vector3, color: number, life: number, scale: number): THREE.Vector3 {
    const spark = this.sparks[this.sparkCursor];
    this.sparkCursor = (this.sparkCursor + 1) % this.sparks.length;
    spark.position.copy(position);
    spark.color = color;
    spark.age = 0;
    spark.life = life;
    spark.scale = scale;
    return spark.vel;
  }

  private burstFireworkRocket(rocket: FireworkRocket): void {
    for (let i = 0; i < 38; i++) {
      const color = (rocket.colorIdx + (i % 5 === 0 ? 2 : 0)) % this.fireworkColors.length;
      const u = Math.random() * 2 - 1;
      const theta = Math.random() * Math.PI * 2;
      const speed = 7.5 + Math.random() * 7.5;
      const radial = Math.sqrt(1 - u * u) * speed;
      this.emitSpark(rocket.position, color, 1.05 + Math.random() * 0.65, 0.85 + Math.random() * 0.75)
        .set(radial * Math.cos(theta), u * speed + 2, radial * Math.sin(theta));
    }
    const halo = this.flashes.find(mesh => !mesh.visible);
    if (halo) {
      halo.position.copy(rocket.position);
      halo.material.color.copy(this.fireworkColors[rocket.colorIdx]);
      halo.material.opacity = 1;
      halo.visible = true;
    }
    this.fireworkOnPop?.();
  }

  /**
   * Triggers a damped physical 3D sway + branch shudder on any tree instances within 3.6m
   * of an impact point, tilting all sub-meshes (trunk, boughs, fronds, snow) along (dirX, dirZ).
   */
  public triggerTreeImpact(
    x: number,
    z: number,
    dirX: number,
    dirZ: number,
    speed: number,
  ): void {
    const len = Math.hypot(dirX, dirZ);
    const nx = len > 1e-4 ? dirX / len : 0;
    const nz = len > 1e-4 ? dirZ / len : 1;
    const amplitude = THREE.MathUtils.clamp(0.08 + speed * 0.006, 0.09, 0.22);
    const radiusSq = 3.6 * 3.6;

    for (let i = 0; i < this.treeRecords.length; i++) {
      const rec = this.treeRecords[i];
      const dx = rec.x - x;
      const dz = rec.z - z;
      if (dx * dx + dz * dz > radiusSq) continue;

      let existing: ActiveTreeShake | undefined;
      for (let j = 0; j < this.activeTreeShakes.length; j++) {
        if (this.activeTreeShakes[j].record === rec) {
          existing = this.activeTreeShakes[j];
          break;
        }
      }

      if (existing) {
        existing.elapsed = 0;
        existing.duration = 1.55;
        existing.amplitude = Math.max(existing.amplitude, amplitude);
        existing.dirX = nx;
        existing.dirZ = nz;
      } else {
        this.activeTreeShakes.push({
          record: rec,
          elapsed: 0,
          duration: 1.55,
          amplitude,
          dirX: nx,
          dirZ: nz,
        });
      }
    }
  }

  /**
   * Passthrough driving the elastic 3D B-Net safety catch-fence deformation & rebound.
   */
  public updateFenceStretch(stretch: FenceStretchState | null, dt: number): void {
    this.resortProps?.applyFenceStretch(stretch, dt);
  }

  private applyTreeShakeMatrix(
    rec: TreeInstanceRecord,
    group: TreeSpeciesGroup,
    tiltAngle: number,
    dirX: number,
    dirZ: number,
  ): void {
    this.shakeDummy.position.set(rec.x, rec.y, rec.z);
    this.shakeEulerBase.set(rec.tiltX, rec.rotY, rec.tiltZ, 'XYZ');
    this.shakeQuatBase.setFromEuler(this.shakeEulerBase);

    if (tiltAngle !== 0) {
      // Axis = (0, 1, 0) x (dirX, 0, dirZ) = (dirZ, 0, -dirX) tilts +Y directly toward (dirX, dirZ)
      this.shakeAxis.set(dirZ, 0, -dirX);
      this.shakeQuatImpact.setFromAxisAngle(this.shakeAxis, tiltAngle);
      this.shakeDummy.quaternion.multiplyQuaternions(this.shakeQuatImpact, this.shakeQuatBase);
    } else {
      this.shakeDummy.quaternion.copy(this.shakeQuatBase);
    }

    this.shakeDummy.scale.set(rec.scaleXZ, rec.scaleY, rec.scaleXZ);
    this.shakeDummy.updateMatrix();

    for (let m = 0; m < group.meshes.length; m++) {
      this.shakeCombinedMat.multiplyMatrices(this.shakeDummy.matrix, group.localMatrices[m]);
      const inst = group.meshes[m];
      inst.setMatrixAt(rec.instanceIdx, this.shakeCombinedMat);
      inst.instanceMatrix.needsUpdate = true;
    }
  }

  public updateTown(dt: number, position: Vec3): boolean {
    const night = this.track.theme === 'night_aurora' || this.track.id === 'starspire';
    return this.town?.update(dt, position, night ? 1.18 : 0.95) ?? false;
  }

  public updateGrinchAmbush(
    dt: number,
    elapsedTime: number,
    rider: RiderState,
  ): SlopeAmbushEvent | null {
    if (!this.grinchAmbush) return null;
    return this.grinchAmbush.update(dt, elapsedTime, rider);
  }

  public updatePenguinSquad(
    dt: number,
    elapsedTime: number,
    rider: RiderState,
  ): PenguinSquadEvent | null {
    if (!this.penguinSquad) return null;
    return this.penguinSquad.update(dt, elapsedTime, rider);
  }

  /** Penguins on the piste, with the distance at which they bump into Rudolf. */
  public getMovers(): MovingObstacle[] {
    const squad = this.penguinSquad;
    if (!squad?.group.visible) return [];
    const hull = squad.getMode() === 'bobsled' ? { radius: 1.35, halfLength: 1.3 } : { radius: 1.5, halfLength: 0 };
    return squad.getMemberPositions().map((p, i) => ({ ...p, ...hull, id: `penguin-${i}` }));
  }

  public getPenguinSquad(): PenguinSkiSquad | null {
    return this.penguinSquad;
  }

  public update(
    dt: number,
    elapsedTime: number,
    weather?: WeatherState,
    sunDir?: THREE.Vector3,
    riderPos?: Vec3,
  ): void {
    const safeDt = Math.min(dt, 0.05);

    const beamMesh = this.town?.beams.mesh ?? this.beams?.mesh;
    if (beamMesh) beamMesh.count = beamMesh.instanceMatrix.count - (this.finishArch?.visible === false ? 2 : 0);
    const storm = Math.max(weather?.snowfall ?? 0, 1 - (weather?.sunIntensity ?? 1));
    this.beams?.update(elapsedTime, this.track.theme === 'night_aurora' ? 1.24 : 0.46 + 0.56 * storm);

    if (this.delivery) {
      this.delivery.visible = !riderPos || riderPos.z > this.track.length - 180;
      if (this.deliveryLight) {
        this.deliveryLight.light.intensity = this.delivery.visible ? this.deliveryLight.intensity : 0;
      }
      this.delivery.update(dt);
    }
    const focusZ = riderPos ? riderPos.z : this.lastTreeFocusZ;
    this.updateTreeChunkLods(focusZ);
    this.applyDistanceCulling(focusZ);
    if (this.tunnelPoolLights.length > 0 && this.tunnelLightAnchors.length > this.tunnelPoolLights.length) {
      const fz = riderPos ? riderPos.z : 0;
      let best0 = -1, best0D = Infinity, best1 = -1, best1D = Infinity;
      for (let i = 0; i < this.tunnelLightAnchors.length; i++) {
        const d = Math.abs(this.tunnelLightAnchors[i]!.z - fz);
        if (d < best0D) {
          best1 = best0; best1D = best0D;
          best0 = i; best0D = d;
        } else if (d < best1D) {
          best1 = i; best1D = d;
        }
      }
      const chosen = [best0, best1];
      for (let p = 0; p < this.tunnelPoolLights.length; p++) {
        const idx = chosen[p]!;
        if (idx < 0) continue;
        const a = this.tunnelLightAnchors[idx]!;
        const pt = this.tunnelPoolLights[p]!;
        pt.position.set(a.x, a.y, a.z);
        pt.color.setHex(a.color);
        pt.intensity = a.intensity;
      }
    }
    if (this.mountainRange && weather && sunDir) {
      this.mountainRange.update(weather, sunDir);
    }
    if (this.resortProps) {
      this.resortProps.update(safeDt, elapsedTime, focusZ);
    }
    if (this.cloudSea && this.cloudSeaData.length > 0) {
      this.cloudAnimAccum += safeDt;
      if (this.cloudAnimAccum >= 0.05) {
        this.cloudAnimAccum = 0;
        for (let i = 0; i < this.cloudSeaData.length; i++) {
          const c = this.cloudSeaData[i]!;
          const driftX = Math.sin(elapsedTime * 0.055 * c.drift + c.phase) * 7.5;
          const bobY = Math.cos(elapsedTime * 0.11 + c.phase) * 0.85;
          this.cloudDummy.position.set(c.x + driftX, c.y + bobY, c.z);
          this.cloudDummy.rotation.set(0, c.ry, 0);
          this.cloudDummy.scale.set(c.sx, c.sy, c.sz);
          this.cloudDummy.updateMatrix();
          this.cloudSea.setMatrixAt(i, this.cloudDummy.matrix);
        }
        this.cloudSea.instanceMatrix.needsUpdate = true;
      }
    }
    if (this.nightMotes) {
      const mMat = this.nightMotes.material as THREE.PointsMaterial;
      mMat.opacity = 0.68 + 0.22 * Math.sin(elapsedTime * 1.9);
      this.nightMotes.position.y = Math.sin(elapsedTime * 0.65) * 0.45;
    }

    // Animate Alpine wildlife spectators (gentle idle watching + excited cheer hops as Rudolf races past!)
    if (this.wildlifeSpectators.length > 0) {
      const cheerLerp = 1 - Math.exp(-safeDt * 6.5);
      for (let i = 0; i < this.wildlifeSpectators.length; i++) {
        const w = this.wildlifeSpectators[i];
        const ahead = w.baseZ - focusZ;
        if (ahead <= -25 || ahead >= 170) {
          w.root.visible = false;
          continue;
        }
        w.root.visible = true;
        let targetCheer = 0;
        let dx = 0;
        let dz = 0;
        if (riderPos) {
          dx = riderPos.x - w.baseX;
          dz = riderPos.z - w.baseZ;
          const distSq = dx * dx + dz * dz;
          if (distSq < 960) {
            const dist = Math.sqrt(distSq);
            targetCheer = THREE.MathUtils.clamp(1.0 - dist / 31.0, 0, 1);
          }
        }
        w.cheerLevel += (targetCheer - w.cheerLevel) * cheerLerp;

        const hopFreq = w.kind === 'deer' ? 7.2 : 10.5;
        const hopAmp = w.kind === 'deer' ? 0.14 : w.kind === 'hare' ? 0.34 : 0.22;
        const hop = Math.abs(Math.sin(elapsedTime * hopFreq + w.phase)) * hopAmp * w.cheerLevel;
        const idleBob = Math.sin(elapsedTime * 2.1 + w.phase) * 0.02;
        w.root.position.y = w.baseY + hop + idleBob;

        const sway =
          Math.sin(elapsedTime * (2.6 + w.cheerLevel * 6.0) + w.phase) *
          (0.03 + w.cheerLevel * 0.11);
        w.root.rotation.z = sway;

        if (riderPos && w.cheerLevel > 0.04) {
          const desiredYaw = Math.atan2(dx, dz);
          let diff = desiredYaw - w.baseYaw;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          const clampedDiff = THREE.MathUtils.clamp(diff, -0.85, 0.85);
          if (w.head) {
            w.head.rotation.y = clampedDiff * w.cheerLevel;
            w.head.rotation.x = -Math.sin(elapsedTime * 8.0 + w.phase) * 0.18 * w.cheerLevel;
          } else {
            w.root.rotation.y = w.baseYaw + clampedDiff * 0.55 * w.cheerLevel;
          }
        } else {
          if (w.head) {
            w.head.rotation.y = Math.sin(elapsedTime * 1.1 + w.phase) * 0.22;
            w.head.rotation.x = 0;
          } else {
            w.root.rotation.y = w.baseYaw + Math.sin(elapsedTime * 0.9 + w.phase) * 0.12;
          }
        }
      }
    }

    // Animate any struck trees with damped sway + high-frequency branch tremble (zero idle cost)
    if (this.activeTreeShakes.length > 0) {
      for (let i = this.activeTreeShakes.length - 1; i >= 0; i--) {
        const sh = this.activeTreeShakes[i];
        sh.elapsed += safeDt;
        const rec = sh.record;
        const group = this.treeSpeciesGroups[rec.speciesIdx];
        if (!group || group.meshes.length === 0) {
          this.activeTreeShakes.splice(i, 1);
          continue;
        }

        if (sh.elapsed >= sh.duration) {
          this.applyTreeShakeMatrix(rec, group, 0, sh.dirX, sh.dirZ);
          this.activeTreeShakes.splice(i, 1);
        } else {
          const sway = sh.amplitude * Math.exp(-sh.elapsed * 2.8) * Math.sin(sh.elapsed * 17.5);
          const tremble =
            sh.amplitude * 0.22 * Math.exp(-sh.elapsed * 3.5) * Math.sin(sh.elapsed * 34.0);
          this.applyTreeShakeMatrix(rec, group, sway + tremble, sh.dirX, sh.dirZ);
        }
      }
    }

    // Flutter checkered jump-kicker flags in the alpine breeze
    if (this.jumpFlagAnims.length > 0) {
      for (let i = 0; i < this.jumpFlagAnims.length; i++) {
        const f = this.jumpFlagAnims[i];
        f.mesh.rotation.y = f.baseYaw + Math.sin(elapsedTime * 5.6 + f.phase) * 0.14;
      }
    }

    if (this.pendingFireworks.length || this.fireworkRockets.length || this.particles.visible) {
      this.updateFireworks(safeDt, elapsedTime);
    }

    // Animate rotating / bobbing gifts and pop animations
    for (const visual of this.giftVisuals.values()) {
      if (visual.collected) {
        if (visual.popTimer > 0) {
          visual.popTimer = Math.max(0, visual.popTimer - safeDt);
          const t = 1.0 - visual.popTimer / 0.26;
          visual.root.scale.setScalar(Math.max(0.001, 1 - t * t));
          // Drawn in ever harder, so that it keeps up with a fast rider instead of hanging in front of the camera
          if (riderPos) {
            const pull = 1 - Math.exp(-(12 + 60 * t) * safeDt);
            visual.root.position.x += (riderPos.x - visual.root.position.x) * pull;
            visual.root.position.y += (riderPos.y + 0.7 - visual.root.position.y) * pull;
            visual.root.position.z += (riderPos.z - visual.root.position.z) * pull;
          }
          visual.root.rotation.y += safeDt * 12.0;
          if (visual.popTimer <= 0) {
            visual.root.visible = false;
          }
        }
        continue;
      }

      if (visual.pulled) {
        visual.root.rotation.y += safeDt * 9;
        continue;
      }

      // Distance-cull uncollected gifts across every track so far gifts do not burn draw calls.
      const ahead = visual.root.position.z - focusZ;
      visual.root.visible = ahead > -25 && ahead < 190;
      if (!visual.root.visible) continue;
      visual.root.rotation.y = elapsedTime * (visual.golden ? 2.1 : 1.45) + visual.phase;
      visual.root.position.y = visual.baseY + Math.sin(elapsedTime * 2.8 + visual.phase) * 0.18;
      visual.ring.rotation.z = -elapsedTime * 1.8;
      const pulse = 1.0 + Math.sin(elapsedTime * 4.2 + visual.phase) * 0.09;
      visual.ring.scale.setScalar(pulse);
    }

    for (let i = 0; i < this.stars.length; i++) {
      const visual = this.starVisuals.get(this.stars[i].id);
      if (!visual) continue;
      if (!visual.collected) {
        const ahead = visual.root.position.z - focusZ;
        visual.root.visible = ahead > -25 && ahead < 195;
        if (!visual.root.visible) continue;
      }
      this.updatePickup(visual, safeDt, elapsedTime);
    }
    for (let i = 0; i < this.powerUps.length; i++) {
      const visual = this.powerUpVisuals.get(this.powerUps[i].id);
      if (!visual) continue;
      if (!visual.collected) {
        const ahead = visual.root.position.z - focusZ;
        visual.root.visible = ahead > -25 && ahead < 195;
        if (!visual.root.visible) continue;
      }
      this.updatePickup(visual, safeDt, elapsedTime);
    }

    // Update pooled sparkle/snow bursts (single InstancedMesh draw call, zero runtime allocations)
    if (this.burstParticles.length > 0) {
      let writeIdx = 0;
      for (let i = 0; i < this.burstParticles.length; i++) {
        const bp = this.burstParticles[i];
        bp.age += safeDt;
        if (bp.age >= bp.life) continue;
        bp.vy -= 9.5 * safeDt;
        bp.px += bp.vx * safeDt;
        bp.py += bp.vy * safeDt;
        bp.pz += bp.vz * safeDt;
        if (bp.py < bp.floorY && bp.vy < 0) {
          bp.py = bp.floorY;
          bp.vy = -bp.vy * 0.42;
          bp.vx *= 0.78;
          bp.vz = bp.vz * 0.78 + 1.4;
        }
        bp.rx += safeDt * 7.0;
        bp.ry += safeDt * 9.0;
        const s = Math.max(0.01, 1.0 - bp.age / bp.life);
        this.burstDummy.position.set(bp.px, bp.py, bp.pz);
        this.burstDummy.rotation.set(bp.rx, bp.ry, 0);
        this.burstDummy.scale.setScalar(s);
        this.burstDummy.updateMatrix();
        this.burstMesh.setMatrixAt(writeIdx, this.burstDummy.matrix);
        this.burstMesh.setColorAt(writeIdx, bp.color);
        if (writeIdx !== i) this.burstParticles[writeIdx] = bp;
        writeIdx++;
      }
      this.burstParticles.length = writeIdx;
      this.burstMesh.count = writeIdx;
      this.burstMesh.visible = writeIdx > 0;
      if (writeIdx > 0) {
        this.burstMesh.instanceMatrix.needsUpdate = true;
        this.burstMesh.instanceColor!.needsUpdate = true;
      }
    } else if (this.burstMesh.visible) {
      this.burstMesh.count = 0;
      this.burstMesh.visible = false;
    }

    if (this.iceReflections && riderPos) {
      this.iceReflections.update(riderPos.z);
    }

    // Arcade feature glow pulses + wobble animations
    if (this.turboBlueMat && this.turboGoldMat) {
      if (this.turboFlash > 0) this.turboFlash = Math.max(0, this.turboFlash - safeDt * (2.5 / 0.6));
      const pulse = Math.sin(elapsedTime * 4);
      this.turboBlueMat.emissiveIntensity = 1.2 + pulse * 0.35 + this.turboFlash;
      this.turboGoldMat.emissiveIntensity = 1.4 + pulse * 0.35 + this.turboFlash;
    }
    if (this.chevGoldMat && this.chevCyanMat) {
      const run = Math.sin(elapsedTime * 6);
      this.chevGoldMat.emissiveIntensity = 1.0 + run * 0.6;
      this.chevCyanMat.emissiveIntensity = 1.0 - run * 0.6;
    }
    if (this.activeFeatureAnims.length > 0) this.updateFeatureAnims(safeDt);
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.disposableGeos.push(geo);
    return geo;
  }

  private cloneTreeMaterial(source: THREE.Material): THREE.Material {
    // Three copies userData but drops shader callbacks when cloning a material.
    const mat = this.trackMat(source.clone());
    if (source.userData.__treeWindApplied) {
      mat.onBeforeCompile = source.onBeforeCompile;
      mat.customProgramCacheKey = source.customProgramCacheKey;
    }
    return mat;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.disposableMats.push(mat);
    return mat;
  }

  public setIceReflectionsEnabled(enabled: boolean): void {
    this.iceReflectionsEnabled = enabled;
    this.iceReflections?.setEnabled(enabled);
  }

  public setFastTerrain(enabled: boolean): void {
    this.fastTerrain = enabled;
    this.updateTreeChunkLods(this.lastTreeFocusZ);
  }

  private applyDistanceCulling(focusZ: number): void {
    for (let i = 0; i < this.slalomGateRoots.length; i++) {
      const g = this.slalomGateRoots[i]!;
      const ahead = g.z - focusZ;
      g.root.visible = ahead > -25 && ahead < 195;
    }
    for (let i = 0; i < this.slopeChaletRoots.length; i++) {
      const c = this.slopeChaletRoots[i]!;
      const ahead = c.z - focusZ;
      c.root.visible = ahead > -45 && ahead < 340;
    }
    for (let i = 0; i < this.wildlifeSpectators.length; i++) {
      const w = this.wildlifeSpectators[i]!;
      const ahead = w.baseZ - focusZ;
      w.root.visible = ahead > -25 && ahead < 170;
    }
    for (const visual of this.giftVisuals.values()) {
      if (visual.collected || visual.pulled) continue;
      const ahead = visual.root.position.z - focusZ;
      visual.root.visible = ahead > -25 && ahead < 190;
    }
    for (const visual of this.starVisuals.values()) {
      if (visual.collected) continue;
      const ahead = visual.root.position.z - focusZ;
      visual.root.visible = ahead > -25 && ahead < 195;
    }
    for (const visual of this.powerUpVisuals.values()) {
      if (visual.collected) continue;
      const ahead = visual.root.position.z - focusZ;
      visual.root.visible = ahead > -25 && ahead < 195;
    }
    this.resortProps?.cullProps(focusZ);
  }

  public updateTreeChunkLods(focusZ: number): void {
    this.lastTreeFocusZ = focusZ;
    const nearDist = this.fastTerrain ? 120 : 165;
    const shadowDist = this.fastTerrain ? 60 : 90;
    const farDist = this.fastTerrain ? 720 : 1000;
    for (let i = 0; i < this.treeChunkLods.length; i++) {
      const chunk = this.treeChunkLods[i]!;
      let state: number;
      if (chunk.maxZ < focusZ - 32 || chunk.minZ > focusZ + farDist) {
        state = 0;
      } else if (chunk.minZ <= focusZ + shadowDist) {
        state = 3;
      } else if (chunk.minZ <= focusZ + nearDist) {
        state = 2;
      } else {
        state = 1;
      }
      if (state === chunk.lastState) continue;
      chunk.lastState = state;
      const showHigh = state >= 2;
      const showLod = state === 1;
      const showShadow = state === 3;
      for (let j = 0; j < chunk.highMeshes.length; j++) {
        chunk.highMeshes[j]!.visible = showHigh;
      }
      for (let j = 0; j < chunk.shadowMeshes.length; j++) {
        chunk.shadowMeshes[j]!.castShadow = showShadow;
      }
      for (let j = 0; j < chunk.lodMeshes.length; j++) {
        chunk.lodMeshes[j]!.visible = showLod;
      }
    }
  }

  /** Temporarily unhide distance-culled town, forest LOD, props & reflection meshes for one-shot GPU shader compilation. */
  public prepareForCompile(): () => void {
    const restoreIce = this.iceReflections?.prepareForCompile();
    const restoreTown = this.town?.prepareForCompile?.();
    const restoreResort = this.resortProps?.prepareForCompile();
    const prevPenguins = this.penguinSquad?.group.visible ?? false;
    if (this.penguinSquad) this.penguinSquad.group.visible = true;
    const savedVis: Array<{ obj: THREE.Object3D; vis: boolean }> = [];
    const showTemp = (obj: THREE.Object3D) => {
      savedVis.push({ obj, vis: obj.visible });
      obj.visible = true;
    };
    for (const w of this.wildlifeSpectators) showTemp(w.root);
    for (const g of this.slalomGateRoots) showTemp(g.root);
    for (const c of this.slopeChaletRoots) showTemp(c.root);
    for (const v of this.giftVisuals.values()) showTemp(v.root);
    for (const v of this.starVisuals.values()) showTemp(v.root);
    for (const v of this.powerUpVisuals.values()) showTemp(v.root);
    const firstChunk = this.treeChunkLods[0];
    if (firstChunk) {
      for (const m of firstChunk.highMeshes) m.visible = true;
      for (const m of firstChunk.lodMeshes) m.visible = true;
    }
    // r175 gathers lights with traverseVisible but compiles materials with
    // traverse. Exclude the inactive hub only for the synchronous compile,
    // preserving the original parents, child order and hidden slope LODs.
    const scene = this.group.parent;
    const roots = scene?.children;
    if (scene && roots) {
      scene.children = roots.filter(root => root.visible || root.name !== 'ChaletWorld');
    }
    return () => {
      if (scene && roots) scene.children = roots;
      restoreIce?.();
      restoreTown?.();
      restoreResort?.();
      for (let i = 0; i < savedVis.length; i++) {
        savedVis[i]!.obj.visible = savedVis[i]!.vis;
      }
      if (this.penguinSquad) this.penguinSquad.group.visible = prevPenguins;
      if (firstChunk) {
        firstChunk.lastState = -1;
        this.updateTreeChunkLods(this.lastTreeFocusZ);
      }
    };
  }

  public dispose(): void {
    this.beams?.dispose();
    this.iceReflections?.dispose();
    this.iceReflections = null;
    this.town?.dispose();
    this.town = undefined;
    this.delivery?.dispose();
    this.railBatch?.dispose();
    if (this.mountainRange) {
      this.group.remove(this.mountainRange.group);
      this.mountainRange.dispose();
      this.mountainRange = null;
    }
    if (this.resortProps) {
      this.group.remove(this.resortProps.group);
      this.resortProps.dispose();
      this.resortProps = null;
    }
    if (this.grinchAmbush) {
      this.group.remove(this.grinchAmbush.group);
      this.grinchAmbush.dispose();
      this.grinchAmbush = null;
    }
    if (this.penguinSquad) {
      this.group.remove(this.penguinSquad.group);
      this.penguinSquad.dispose();
      this.penguinSquad = null;
    }
    if (this.cloudSea) {
      this.group.remove(this.cloudSea);
      this.cloudSea.dispose();
      this.cloudSea = null;
      this.cloudSeaData.length = 0;
    }
    if (this.nightLightPools) {
      this.nightLightPools.dispose();
      this.nightLightPools = null;
    }
    if (this.nightTrailGroup) {
      this.group.remove(this.nightTrailGroup);
      this.nightTrailGroup = null;
    }
    this.nightMotes = null;

    this.burstParticles.length = 0;
    this.burstMesh.count = 0;
    this.burstMesh.visible = false;
    this.burstMesh.dispose();

    this.particles.dispose();
    this.fireworkRockets.length = 0;
    this.pendingFireworks.length = 0;
    this.jumpFlagAnims.length = 0;
    this.wildlifeSpectators.length = 0;
    this.slalomGateRoots.length = 0;
    this.slopeChaletRoots.length = 0;
    this.giftVisuals.clear();
    this.starVisuals.clear();
    this.powerUpVisuals.clear();
    this.treeSpeciesGroups.length = 0;
    this.treeChunkLods.length = 0;
    this.treeRecords.length = 0;
    this.activeTreeShakes.length = 0;
    this.featureRecords.clear();
    this.activeFeatureAnims.length = 0;

    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
        if (
          obj.geometry &&
          !obj.geometry.userData?.__sharedGlbTemplate &&
          !this.disposableGeos.includes(obj.geometry)
        ) {
          obj.geometry.dispose();
        }
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => {
            if (!m.userData?.__sharedGlbTemplate && !this.disposableMats.includes(m)) m.dispose();
          });
        } else if (
          obj.material &&
          !obj.material.userData?.__sharedGlbTemplate &&
          !this.disposableMats.includes(obj.material)
        ) {
          obj.material.dispose();
        }
      }
    });

    for (const g of this.disposableGeos) g.dispose();
    for (const m of this.disposableMats) m.dispose();
    for (const t of this.disposableTextures) t.dispose();
    this.disposableGeos.length = 0;
    this.disposableMats.length = 0;
    this.disposableTextures.length = 0;
    this.group.clear();
    this.delivery = undefined;
    this.deliveryLight = undefined;
    this.finishArch = null;
  }
}
