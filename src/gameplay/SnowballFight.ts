import * as THREE from 'three';
import type { RiderState, SurfaceSampler, TrackDefinition, Vec3 } from '../core/Contracts';
import { FriendlyGrinchRig, type FriendlyGrinchUpdateOpts } from '../world/FriendlyGrinch';

/**
 * Friendly Grinch snowball gameplay:
 *  - SlopeGrinchAmbush: Grinch stations behind the B-Net fence lob dodgeable snowballs at the rider.
 *  - YardSnowballFight: two-way snowball fight in the chalet courtyard.
 *
 * Both managers expect `group` to be added to the scene with an identity transform
 * (their content is authored directly in world coordinates) and never allocate in `update`.
 * Returned event objects are reused between calls — read them immediately, do not retain.
 */

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const wrapAngle = (a: number) => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};

/** Distance from point C to segment A→B (scalar math, no allocations). */
function segPointDist(
  ax: number, ay: number, az: number, bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
): number {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const len2 = dx * dx + dy * dy + dz * dz;
  const u = len2 > 1e-9 ? clamp(((cx - ax) * dx + (cy - ay) * dy + (cz - az) * dz) / len2, 0, 1) : 0;
  return Math.hypot(ax + dx * u - cx, ay + dy * u - cy, az + dz * u - cz);
}

// ---------------------------------------------------------------------------------------
// Shared pooled FX: fluffy snow-poof bursts + glowing trail puffs in a single draw call
// ---------------------------------------------------------------------------------------
class SnowPuffs {
  readonly mesh: THREE.InstancedMesh;
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly life: Float32Array;
  private readonly maxLife: Float32Array;
  private readonly size: Float32Array;
  private readonly grav: Float32Array;
  private readonly m = new THREE.Matrix4();
  private cursor = 0;
  private alive = 0;

  constructor(private readonly capacity: number) {
    const geo = new THREE.IcosahedronGeometry(1, 1);
    const mat = new THREE.MeshBasicMaterial({ color: 0xf1f9ff, transparent: true, opacity: 0.86, depthWrite: false });
    this.mesh = new THREE.InstancedMesh(geo, mat, capacity);
    this.mesh.name = 'SnowballPuffs';
    this.mesh.frustumCulled = false;
    this.pos = new Float32Array(capacity * 3);
    this.vel = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity);
    this.size = new Float32Array(capacity);
    this.grav = new Float32Array(capacity);
    this.m.makeScale(0, 0, 0);
    for (let i = 0; i < capacity; i++) this.mesh.setMatrixAt(i, this.m);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  private spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, grav: number): void {
    const i = this.cursor;
    this.cursor = (i + 1) % this.capacity;
    if (this.life[i] <= 0) this.alive++;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.life[i] = this.maxLife[i] = life;
    this.size[i] = size;
    this.grav[i] = grav;
  }

  /** Fluffy 3D snow-poof shower. */
  burst(x: number, y: number, z: number, count: number, speed: number): void {
    for (let n = 0; n < count; n++) {
      const a = Math.random() * Math.PI * 2;
      const up = Math.random();
      const s = speed * (0.35 + Math.random() * 0.65);
      const h = Math.sqrt(1 - up * up * 0.6);
      this.spawn(x, y, z, Math.cos(a) * h * s, (0.25 + up) * s, Math.sin(a) * h * s,
        0.45 + Math.random() * 0.5, 0.06 + Math.random() * 0.11, 7.5);
    }
  }

  /** Soft glowing trail puff left behind a flying snowball. */
  trail(x: number, y: number, z: number): void {
    this.spawn(x + (Math.random() - 0.5) * 0.06, y + (Math.random() - 0.5) * 0.06, z + (Math.random() - 0.5) * 0.06,
      0, 0.15, 0, 0.34, 0.085, 0.4);
  }

  clear(): void {
    this.life.fill(0);
    this.alive = 0;
    this.m.makeScale(0, 0, 0);
    for (let i = 0; i < this.capacity; i++) this.mesh.setMatrixAt(i, this.m);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  update(dt: number): void {
    if (this.alive === 0) return;
    const { pos, vel, life, m } = this;
    for (let i = 0; i < this.capacity; i++) {
      if (life[i] <= 0) continue;
      life[i] -= dt;
      const j = i * 3;
      if (life[i] <= 0) {
        this.alive--;
        m.makeScale(0, 0, 0);
      } else {
        vel[j + 1] -= this.grav[i] * dt;
        const drag = 1 - Math.min(1, dt * 1.8);
        vel[j] *= drag; vel[j + 2] *= drag;
        pos[j] += vel[j] * dt; pos[j + 1] += vel[j + 1] * dt; pos[j + 2] += vel[j + 2] * dt;
        const u = life[i] / this.maxLife[i];
        const s = this.size[i] * Math.sin(Math.min(1, u * 1.15) * Math.PI * 0.5) * (1.25 - 0.25 * u);
        m.makeScale(s, s, s).setPosition(pos[j], pos[j + 1], pos[j + 2]);
      }
      this.mesh.setMatrixAt(i, m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}

interface Ball {
  mesh: THREE.Mesh;
  active: boolean;
  vx: number; vy: number; vz: number;
  age: number;
  trailT: number;
  minDist: number;
  resolved: boolean;
  fromPlayer: boolean;
  owner: number;
  /** Slope only: linear ground-height model along the flight (start, target, flight time). */
  gy0: number; gy1: number; flightT: number;
}

function createBallPool(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, count: number): Ball[] {
  const pool: Ball[] = [];
  for (let i = 0; i < count; i++) {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.visible = false;
    mesh.castShadow = true;
    parent.add(mesh);
    pool.push({ mesh, active: false, vx: 0, vy: 0, vz: 0, age: 0, trailT: 0, minDist: Infinity, resolved: false, fromPlayer: false, owner: 0, gy0: 0, gy1: 0, flightT: 1 });
  }
  return pool;
}

function allocBall(pool: Ball[]): Ball | null {
  for (let i = 0; i < pool.length; i++) {
    const b = pool[i];
    if (!b.active) {
      b.active = true; b.age = 0; b.trailT = 0; b.minDist = Infinity; b.resolved = false;
      b.mesh.visible = true;
      return b;
    }
  }
  return null;
}

function freeBall(b: Ball): void {
  b.active = false;
  b.mesh.visible = false;
}

const makeSnowballMaterial = () => new THREE.MeshStandardMaterial({
  color: 0xf6fbff, roughness: 0.62, emissive: 0x9fd8ff, emissiveIntensity: 0.42,
});

// =======================================================================================
// A. Slope ambush
// =======================================================================================

export interface SlopeAmbushEvent {
  hit: boolean;
  dodged: boolean;
  /** 150 for a clean dodge, 0 for a hit. */
  bonusPoints: number;
  message: string;
  /** World position of the snow-poof / near miss. */
  position: Vec3;
  /** Closest approach of a dodged snowball to Rudolf's centre, m */
  missDistance: number;
  stationIndex: number;
}

interface AmbushStation {
  rig: FriendlyGrinchRig;
  x: number; y: number; z: number;
  /** 0 = waiting, 1 = throwing, 2 = done for this pass */
  state: 0 | 1 | 2;
  throwsLeft: number;
  phase: number;
  released: boolean;
  laugh: number;
}

const AMBUSH_AHEAD = 58;
const AMBUSH_BEHIND = 6;
const AMBUSH_GRAVITY = 13;
const AMBUSH_HIT_RADIUS = 1.05;
const AMBUSH_DODGE_RADIUS = 6.5;
const AMBUSH_WINDUP_TIME = 0.85;
const FENCE_OFFSET = 2.4;

export class SlopeGrinchAmbush {
  readonly group = new THREE.Group();

  private readonly stations: AmbushStation[] = [];
  private readonly balls: Ball[];
  private readonly puffs = new SnowPuffs(160);
  private readonly ballGeo = new THREE.SphereGeometry(0.2, 14, 10);
  private readonly ballMat = makeSnowballMaterial();
  private readonly moundGeo = new THREE.SphereGeometry(0.15, 10, 8);
  private readonly moundMat = new THREE.MeshStandardMaterial({ color: 0xf3f8fd, roughness: 0.85 });
  private mound: THREE.InstancedMesh | null = null;
  private readonly rigOpts: FriendlyGrinchUpdateOpts = {};
  private readonly hand = new THREE.Vector3();
  private readonly event: SlopeAmbushEvent = { hit: false, dodged: false, bonusPoints: 0, message: '', position: { x: 0, y: 0, z: 0 }, missDistance: 0, stationIndex: 0 };
  private pendingDodges = 0;
  private pendingMissDistance = 0;
  private pendingDodgeStation = 0;
  private readonly pendingDodgePos: Vec3 = { x: 0, y: 0, z: 0 };

  constructor(private readonly surface: SurfaceSampler, track: TrackDefinition) {
    this.group.name = 'SlopeGrinchAmbush';
    this.balls = createBallPool(this.group, this.ballGeo, this.ballMat, 6);
    this.group.add(this.puffs.mesh);
    this.placeStations(track);
  }

  /** Number of ambush stations actually placed (2–3 on a normal track). */
  getStationCount(): number { return this.stations.length; }

  private placeStations(track: TrackDefinition): void {
    const length = track.length;
    const fractions = length >= 1450 ? [0.3, 0.55, 0.78] : [0.36, 0.7];
    const tunnels = track.tunnels ?? [];
    const fences = this.surface.getFenceSegments?.() ?? [];
    const zMin = 110, zMax = length - 70;

    // The whole engagement window must be tunnel-free and must not ask the rider to dodge mid-jump.
    const blocked = (z: number): boolean => {
      for (const t of tunnels) if (z > t.zStart - AMBUSH_BEHIND - 8 && z < t.zEnd + AMBUSH_AHEAD + 6) return true;
      for (const j of track.jumps) if (z > j.zStart - 4 && z < j.zEnd + 34) return true;
      return false;
    };

    let prevZ = -Infinity;
    let altSide: -1 | 1 = track.seed % 2 === 0 ? 1 : -1;
    for (const f of fractions) {
      let z = clamp(f * length, zMin, zMax);
      // Prefer standing behind a real B-Net fence section close to the wanted spot.
      let side: -1 | 1 = altSide;
      let best = 90;
      for (const seg of fences) {
        if (seg.zEnd - seg.zStart < 16) continue;
        const zc = clamp(z, seg.zStart + 7, seg.zEnd - 7);
        const d = Math.abs(zc - z);
        if (d < best && zc >= zMin && zc <= zMax && !blocked(zc) && zc - prevZ > 130) { best = d; side = seg.outerSide; z = zc; }
      }
      let tries = 0;
      while ((blocked(z) || z - prevZ < 130) && tries++ < 24) z += 18;
      if (z > zMax || blocked(z)) continue;
      if (best >= 90) {
        for (const seg of fences) if (z >= seg.zStart && z <= seg.zEnd) side = seg.outerSide;
      }

      const mid = this.surface.sampleSurface(0, z);
      const x = mid.centerX + side * (mid.trackHalfWidth + FENCE_OFFSET);
      // Keep clear of trees / rocks standing on the same spot.
      let zs = z;
      for (const o of this.surface.getObstaclesNear(z, 4)) {
        if (Math.hypot(o.x - x, o.z - z) < o.radius + 1.6) zs = o.z + (o.z > z ? -1 : 1) * (o.radius + 2.2);
      }
      const center = this.surface.sampleSurface(0, zs);
      const sx = center.centerX + side * (center.trackHalfWidth + FENCE_OFFSET);
      const here = this.surface.sampleSurface(sx, zs);
      const sy = here.height;
      const sink = Math.min(0.06, Math.max(0, 1 - here.normal.y) * 0.35);

      const rig = new FriendlyGrinchRig();
      rig.root.position.set(sx, sy - sink, zs);
      // Face the piste, angled uphill toward the approaching rider.
      const up = this.surface.sampleSurface(0, zs - 20);
      rig.root.rotation.set(0, Math.atan2(up.centerX - sx, -20), 0);
      this.group.add(rig.root);
      this.stations.push({ rig, x: sx, y: sy, z: zs, state: 0, throwsLeft: 0, phase: 0, released: false, laugh: 0 });
      prevZ = zs;
      altSide = altSide === 1 ? -1 : 1;
    }

    // Tiny decorative mound of stacked snowballs beside each Grinch (one instanced draw call).
    const perPile = 6;
    if (this.stations.length > 0) {
      const mound = new THREE.InstancedMesh(this.moundGeo, this.moundMat, this.stations.length * perPile);
      mound.name = 'GrinchSnowballMounds';
      mound.castShadow = true;
      mound.frustumCulled = false;
      const m = new THREE.Matrix4();
      const layout = [[-0.16, 0, -0.1], [0.16, 0, -0.1], [0, 0, 0.17], [-0.3, 0, 0.2], [0, 0.24, 0], [0.31, 0, 0.19]];
      this.stations.forEach((st, si) => {
        const yaw = st.rig.root.rotation.y;
        // Pile sits at his right paw (local -X), slightly forward.
        const bx = st.x + Math.cos(yaw) * -0.85 + Math.sin(yaw) * 0.3;
        const bz = st.z - Math.sin(yaw) * -0.85 + Math.cos(yaw) * 0.3;
        layout.forEach((l, li) => {
          const px = bx + l[0], pz = bz + l[2];
          m.makeScale(1, 0.92, 1).setPosition(px, this.surface.sampleSurface(px, pz).height + 0.11 + l[1], pz);
          mound.setMatrixAt(si * perPile + li, m);
        });
      });
      mound.instanceMatrix.needsUpdate = true;
      this.mound = mound;
      this.group.add(mound);
    }
  }

  update(dt: number, elapsedTime: number, rider: RiderState): SlopeAmbushEvent | null {
    const rp = rider.position;
    const targetable = !rider.finished && !rider.inTunnel && (rider.mode === 'ground' || rider.mode === 'air');
    let result: SlopeAmbushEvent | null = null;

    for (let i = 0; i < this.stations.length; i++) {
      const st = this.stations[i];
      const dz = rp.z - st.z;
      const visible = dz > -280 && dz < 110;
      st.rig.root.visible = visible;
      if (dz < -120 && st.state !== 0) { st.state = 0; st.phase = 0; st.laugh = 0; }   // re-arm for the next pass / run
      if (!visible) continue;

      const inWindow = dz > -AMBUSH_AHEAD && dz < AMBUSH_BEHIND;
      if (st.state === 0 && inWindow && targetable) {
        st.state = 1;
        st.throwsLeft = Math.random() < 0.5 ? 2 : 1;
        st.phase = 0.001;
        st.released = false;
      }
      if (st.state === 1) {
        st.phase += dt / AMBUSH_WINDUP_TIME;
        if (!st.released && st.phase >= FriendlyGrinchRig.RELEASE_PHASE) {
          st.released = true;
          st.throwsLeft--;
          if (targetable && dz < AMBUSH_BEHIND) this.launch(st, i, rider);
        }
        if (st.phase >= 1) {
          if (st.throwsLeft > 0 && targetable && dz < -18) {
            st.phase = 0.001;
            st.released = false;
          } else {
            st.state = 2;
            st.phase = 0;
            st.laugh = Math.max(st.laugh, 1.5);
          }
        }
      }
      if (st.laugh > 0) st.laugh = Math.max(0, st.laugh - dt);

      this.rigOpts.playerPos = rp;
      this.rigOpts.throwPhase = st.phase;
      this.rigOpts.laugh = Math.min(1, st.laugh * 1.6);
      st.rig.update(dt, elapsedTime, 'slope_ambush', this.rigOpts);
    }

    // ---- Snowballs -----------------------------------------------------------------
    const cx = rp.x, cy = rp.y + 0.8, cz = rp.z;
    for (let i = 0; i < this.balls.length; i++) {
      const b = this.balls[i];
      if (!b.active) continue;
      const p = b.mesh.position;
      const ax = p.x, ay = p.y, az = p.z;
      b.vy -= AMBUSH_GRAVITY * dt;
      p.x += b.vx * dt; p.y += b.vy * dt; p.z += b.vz * dt;
      b.age += dt;
      b.mesh.rotation.x += dt * 9;
      b.trailT -= dt;
      if (b.trailT <= 0) { b.trailT = 0.045; this.puffs.trail(p.x, p.y, p.z); }

      const d = segPointDist(ax, ay, az, p.x, p.y, p.z, cx, cy, cz);
      if (d < b.minDist) b.minDist = d;

      if (!b.resolved && targetable && d < AMBUSH_HIT_RADIUS) {
        // Playful, non-fatal splat.
        this.puffs.burst(cx, cy, cz, 34, 5.5);
        this.stations[b.owner].laugh = 2.4;
        freeBall(b);
        const e = this.event;
        e.hit = true; e.dodged = false; e.bonusPoints = 0;
        e.message = 'Грумм попал снежком! Ха-ха!';
        e.position.x = cx; e.position.y = cy; e.position.z = cz;
        e.stationIndex = b.owner;
        result = e;
        continue;
      }

      const ground = b.gy0 + (b.gy1 - b.gy0) * (b.age / b.flightT);
      const landed = b.age > 0.12 && p.y <= ground + 0.14;
      const passed = Math.hypot(p.x - cx, p.y - cy, p.z - cz) > b.minDist + 1.0;
      if (!b.resolved && (landed || passed)) {
        b.resolved = true;
        if (targetable && b.minDist <= AMBUSH_DODGE_RADIUS) {
          this.pendingDodges++;
          this.pendingMissDistance = b.minDist;
          this.pendingDodgeStation = b.owner;
          this.pendingDodgePos.x = p.x; this.pendingDodgePos.y = p.y; this.pendingDodgePos.z = p.z;
        }
      }
      if (landed || b.age > 5) {
        this.puffs.burst(p.x, ground + 0.1, p.z, 18, 3.6);
        freeBall(b);
      }
    }

    this.puffs.update(dt);

    if (!result && this.pendingDodges > 0) {
      this.pendingDodges--;
      const e = this.event;
      e.hit = false; e.dodged = true; e.bonusPoints = 150;
      e.missDistance = this.pendingMissDistance;
      e.message = 'Увернулся от снежка Грумма! +150';
      e.position.x = this.pendingDodgePos.x; e.position.y = this.pendingDodgePos.y; e.position.z = this.pendingDodgePos.z;
      e.stationIndex = this.pendingDodgeStation;
      result = e;
    }
    return result;
  }

  /** Every station armed again, no snowballs left in the air. */
  reset(): void {
    for (const st of this.stations) {
      st.state = 0;
      st.throwsLeft = st.phase = st.laugh = 0;
      st.released = false;
    }
    for (const b of this.balls) freeBall(b);
    this.pendingDodges = 0;
    this.puffs.clear();
  }

  /** Lob a snowball at the spot slightly ahead on Rudolf's current path (fair, readable arc). */
  private launch(st: AmbushStation, index: number, rider: RiderState): void {
    const b = allocBall(this.balls);
    if (!b) return;
    st.rig.root.updateWorldMatrix(true, true);
    st.rig.getThrowHandWorldPosition(this.hand);
    const ox = this.hand.x, oy = this.hand.y, oz = this.hand.z;
    const rp = rider.position, rv = rider.velocity;
    const speed = 20 + Math.random() * 4;
    // Closed-form intercept of a constant-velocity rider: |R + V·t| = speed·t (horizontal plane).
    const rx = rp.x - ox, rz = rp.z - oz;
    const a = rv.x * rv.x + rv.z * rv.z - speed * speed;
    const h = rx * rv.x + rz * rv.z;
    const c = rx * rx + rz * rz;
    let T = Math.sqrt(c) / speed;
    if (Math.abs(a) > 1e-3) {
      const disc = h * h - a * c;
      if (disc >= 0) {
        const r = Math.sqrt(disc);
        const t1 = (-h - r) / a, t2 = (-h + r) / a;
        const best = t1 > 0 && t2 > 0 ? Math.min(t1, t2) : Math.max(t1, t2);
        if (best > 0) T = best;
      }
    } else if (h < -1e-3) {
      T = -c / (2 * h);
    }
    T = clamp(T, 0.4, 2.4);
    const lead = 1.04;                                                     // aimed slightly ahead of his path
    const tx = rp.x + rv.x * T * lead;
    const tz = rp.z + rv.z * T * lead;
    const groundY = this.surface.sampleSurface(tx, tz).height;
    b.mesh.position.set(ox, oy, oz);
    b.vx = (tx - ox) / T;
    b.vz = (tz - oz) / T;
    b.vy = (groundY + 0.85 - oy) / T + 0.5 * AMBUSH_GRAVITY * T;
    b.fromPlayer = false;
    b.owner = index;
    b.gy0 = st.y; b.gy1 = groundY; b.flightT = T;
    this.puffs.burst(ox, oy, oz, 5, 1.6);
  }

  dispose(): void {
    for (const st of this.stations) st.rig.dispose();
    this.stations.length = 0;
    this.puffs.dispose();
    if (this.mound) { this.mound.removeFromParent(); this.mound.dispose(); this.mound = null; }
    this.ballGeo.dispose();
    this.ballMat.dispose();
    this.moundGeo.dispose();
    this.moundMat.dispose();
    this.group.clear();
    this.group.removeFromParent();
  }
}

// =======================================================================================
// B. Yard snowball fight
// =======================================================================================

export interface YardSnowballEvent {
  kind: 'player_hit_grinch' | 'grinch_hit_player' | 'grinch_throw';
  message: string;
  playerHits: number;
  grinchHits: number;
  /** World position of the hit burst / throw origin. */
  position: Vec3;
}

const YARD_CENTER_X = 5.4;
const YARD_CENTER_Z = -12.6;
const YARD_GRINCH_SPEED = 1.45;
const YARD_MIN_X = 4.15;
const YARD_MAX_X = 6.65;
const YARD_GRAVITY = 12.5;
const PLAYER_THROW_SPEED = 16.5;
const PLAYER_THROW_VY = 3.6;
const PLAYER_THROW_COOLDOWN = 0.48;
const ASSIST_ANGLE = THREE.MathUtils.degToRad(28);
const FORT_Z = YARD_CENTER_Z + 1.35;
const FORT_MIN_X = 3.35;
const FORT_MAX_X = 7.45;
const FORT_HEIGHT = 0.58;
const GRINCH_WINDUP_TIME = 2.05;
export const RUDOLF_SNOWBALL_PILE_POS = { x: 3.15, z: -10.6 } as const;

export class YardSnowballFight {
  readonly group = new THREE.Group();

  private readonly rig = new FriendlyGrinchRig();
  private readonly balls: Ball[];
  private readonly puffs = new SnowPuffs(200);
  private readonly ballGeo = new THREE.SphereGeometry(0.125, 14, 10);
  private readonly ballMat = makeSnowballMaterial();
  private readonly decorGeos: THREE.BufferGeometry[] = [];
  private readonly snowMat = new THREE.MeshStandardMaterial({ color: 0xf2f7fc, roughness: 0.88 });
  private readonly rigOpts: FriendlyGrinchUpdateOpts = {};
  private readonly grinchPos = new THREE.Vector3(YARD_CENTER_X, 0, YARD_CENTER_Z);
  private readonly hand = new THREE.Vector3();
  private readonly score = { playerHits: 0, grinchHits: 0 };
  private readonly event: YardSnowballEvent = { kind: 'grinch_throw', message: '', playerHits: 0, grinchHits: 0, position: { x: 0, y: 0, z: 0 } };

  private active = false;
  private manual = false;
  private truce = 0;
  private awayTimer = 0;
  private cooldown = 0;
  private yaw = 0;
  private velX = 0;
  private targetX = YARD_CENTER_X;
  private retarget = 0;
  private throwTimer = 1.05;
  private grinchBallState: 'empty' | 'crafting' | 'holding' | 'throwing' = 'empty';
  private holdTimer = 0;
  private phase = 0;
  private released = false;
  private scooped = false;
  private packPuffsDone = 0;
  private hitReact = 0;
  private staggerGuard = 0;
  private laugh = 0;
  private lastPX = 0;
  private lastPZ = 0;
  private pvx = 0;
  private pvz = 0;
  private hasLast = false;

  constructor(private readonly getGroundY: (x: number, z: number) => number) {
    this.group.name = 'YardSnowballFight';
    this.balls = createBallPool(this.group, this.ballGeo, this.ballMat, 10);
    this.group.add(this.puffs.mesh);
    this.grinchPos.y = getGroundY(YARD_CENTER_X, YARD_CENTER_Z);
    this.rig.root.position.copy(this.grinchPos);
    this.group.add(this.rig.root);
    this.buildFort();
  }

  /** Cute low snow fort wall facing the chalet + a pyramid of ready snowballs. */
  private buildFort(): void {
    const decor = new THREE.Group();
    decor.name = 'GrinchSnowFort';
    const block = new THREE.BoxGeometry(1, 1, 1, 2, 2, 2);
    // Soften the bricks into packed-snow lumps.
    const pa = block.attributes.position;
    for (let i = 0; i < pa.count; i++) {
      const x = pa.getX(i), y = pa.getY(i), z = pa.getZ(i);
      const r = 1 - 0.16 * (x * x + y * y + z * z) / 0.75;
      pa.setXYZ(i, x * r, y * r, z * r);
    }
    block.computeVertexNormals();
    const ball = new THREE.SphereGeometry(0.14, 12, 9);
    this.decorGeos.push(block, ball);

    const put = (g: THREE.BufferGeometry, x: number, yOff: number, z: number, sx: number, sy: number, sz: number, ry: number) => {
      const m = new THREE.Mesh(g, this.snowMat);
      m.position.set(x, this.getGroundY(x, z) + yOff, z);
      m.scale.set(sx, sy, sz);
      m.rotation.y = ry;
      m.castShadow = true;
      m.receiveShadow = true;
      decor.add(m);
    };

    const span = FORT_MAX_X - FORT_MIN_X;
    const bricks = 6;
    const bw = span / bricks;
    for (let i = 0; i < bricks; i++) {                                     // bottom course, gently curved toward the chalet
      const u = (i + 0.5) / bricks;
      const x = FORT_MIN_X + u * span;
      put(block, x, 0.17, FORT_Z + Math.sin(u * Math.PI) * 0.22, bw * 1.06, 0.4, 0.5, (0.5 - u) * 0.3 + ((i * 37) % 5 - 2) * 0.02);
    }
    for (let i = 0; i < bricks - 1; i++) {                                 // staggered top course with a crenel gap
      if (i === 2) continue;
      const u = (i + 1) / bricks;
      const x = FORT_MIN_X + u * span;
      put(block, x, 0.46, FORT_Z + Math.sin(u * Math.PI) * 0.22, bw * 0.92, 0.27, 0.42, (0.5 - u) * 0.3);
    }
    // Snowball pyramid (3-2-1 triangle base + top) beside Grinch's fort.
    const px = FORT_MAX_X + 0.55, pz = YARD_CENTER_Z - 0.2, s = 0.27;
    const base = [[0, 0], [s, 0], [2 * s, 0], [s * 0.5, s * 0.87], [s * 1.5, s * 0.87], [s, s * 1.74]];
    for (const [dx, dzz] of base) put(ball, px + dx, 0.11, pz + dzz, 1, 0.94, 1, 0);
    const mid = [[s * 0.5, s * 0.29], [s * 1.5, s * 0.29], [s, s * 1.16]];
    for (const [dx, dzz] of mid) put(ball, px + dx, 0.33, pz + dzz, 1, 0.94, 1, 0);
    put(ball, px + s, 0.55, pz + s * 0.58, 1, 0.94, 1, 0);

    // Accessible snowball pile on Rudolf's side of the yard so he can pick up snowballs with [E]!
    const rpx = RUDOLF_SNOWBALL_PILE_POS.x - s, rpz = RUDOLF_SNOWBALL_PILE_POS.z - s * 0.55;
    for (const [dx, dzz] of base) put(ball, rpx + dx, 0.11, rpz + dzz, 1, 0.94, 1, 0);
    for (const [dx, dzz] of mid) put(ball, rpx + dx, 0.33, rpz + dzz, 1, 0.94, 1, 0);
    put(ball, rpx + s, 0.55, rpz + s * 0.58, 1, 0.94, 1, 0);
    this.group.add(decor);
  }

  /** Live Grinch position (shared instance — do not mutate). */
  getGrinchPosition(): THREE.Vector3 { return this.grinchPos; }
  getGrinchBallState(): 'empty' | 'crafting' | 'holding' | 'throwing' { return this.grinchBallState; }
  isActive(): boolean { return this.active; }

  startFight(): void {
    this.manual = true;
    this.truce = 0;
    this.activate();
  }

  stopFight(): void {
    this.active = false;
    this.manual = false;
    this.phase = 0;
    this.holdTimer = 0;
    this.grinchBallState = 'empty';
    this.truce = 6;                                                        // no instant proximity re-trigger
  }

  /** Live score (shared instance, updated in place). */
  getScore(): { playerHits: number; grinchHits: number } { return this.score; }

  private activate(): void {
    if (this.active) return;
    this.active = true;
    this.awayTimer = 0;
    this.throwTimer = 0.85 + Math.random() * 0.55;
    this.grinchBallState = 'empty';
    this.holdTimer = 0;
    this.phase = 0;
    this.retarget = 0;
  }

  /**
   * Rudolf throws a snowball from `origin` along (sin(yaw), cos(yaw)).
   * Returns false while the 0.42 s throw cooldown is running.
   */
  throwPlayerSnowball(origin: Vec3, yaw: number, pitch = 0): boolean {
    if (this.cooldown > 0) return false;
    const b = allocBall(this.balls);
    if (!b) return false;
    this.cooldown = PLAYER_THROW_COOLDOWN;
    this.truce = 0;
    this.activate();

    let hs = PLAYER_THROW_SPEED * Math.cos(pitch);
    let vy = PLAYER_THROW_VY + PLAYER_THROW_SPEED * Math.sin(pitch);
    // Light soft auto-assist toward Grinch when the aim is already close.
    const g = this.grinchPos;
    let dx = g.x - origin.x;
    const dz = g.z - origin.z;
    const d0 = Math.hypot(dx, dz);
    dx += this.velX * (d0 / PLAYER_THROW_SPEED) * 0.6;                     // lead his sidestep a little
    const d = Math.hypot(dx, dz);
    const diff = wrapAngle(Math.atan2(dx, dz) - yaw);
    if (Math.abs(diff) < ASSIST_ANGLE && d > 0.6 && d < 24) {
      const w = 0.72 * (1 - 0.45 * Math.abs(diff) / ASSIST_ANGLE);
      yaw += diff * w;
      hs = PLAYER_THROW_SPEED;
      const T = d / hs;
      const vyNeed = (g.y + 1.0 - origin.y) / T + 0.5 * YARD_GRAVITY * T;
      vy += (vyNeed - vy) * w;
    }
    b.mesh.position.set(origin.x, origin.y, origin.z);
    b.vx = Math.sin(yaw) * hs;
    b.vz = Math.cos(yaw) * hs;
    b.vy = vy;
    b.fromPlayer = true;
    return true;
  }

  update(dt: number, elapsedTime: number, playerPos: Vec3, playerInChalet: boolean): YardSnowballEvent | null {
    let result: YardSnowballEvent | null = null;
    const g = this.grinchPos;
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.truce = Math.max(0, this.truce - dt);
    this.hitReact = Math.max(0, this.hitReact - dt);
    this.staggerGuard = Math.max(0, this.staggerGuard - dt);
    this.laugh = Math.max(0, this.laugh - dt);

    // Smoothed player velocity for a fair lead.
    if (this.hasLast && dt > 1e-4) {
      const a = Math.min(1, dt * 6);
      this.pvx += ((playerPos.x - this.lastPX) / dt - this.pvx) * a;
      this.pvz += ((playerPos.z - this.lastPZ) / dt - this.pvz) * a;
    }
    this.lastPX = playerPos.x; this.lastPZ = playerPos.z; this.hasLast = true;

    const dist = Math.hypot(playerPos.x - g.x, playerPos.z - g.z);
    // Grinch is polite & non-pushy: he NEVER auto-attacks just because Rudolf walks past.
    // The snowball fight only runs after Rudolf starts it (presses E at the snowball pile or throws with Space),
    // and gracefully pauses when Rudolf walks away (> 14.5m) or goes inside the chalet.
    if (this.active) {
      this.awayTimer = playerInChalet || dist > 14.5 ? this.awayTimer + dt : 0;
      if (playerInChalet || this.awayTimer > 2.5) {
        this.active = false;
        this.manual = false;
        this.phase = 0;
        this.holdTimer = 0;
        this.grinchBallState = 'empty';
      }
    }
    const fighting = this.active && !playerInChalet && dist < 16.5;

    // ---- Calm, relaxed sidestep behind the snow fort (never chasing Rudolf around the yard) ----
    let desiredV = 0;
    if (fighting && this.hitReact <= 0) {
      this.retarget -= dt;
      if (this.retarget <= 0) {
        this.retarget = 2.0 + Math.random() * 1.4;
        this.targetX = YARD_MIN_X + Math.random() * (YARD_MAX_X - YARD_MIN_X);
      }
      desiredV = clamp((this.targetX - g.x) * 2.1, -YARD_GRINCH_SPEED, YARD_GRINCH_SPEED) * (this.phase > 0 ? 0.06 : 1);
    } else if (!fighting) {
      // Drift calmly back near the middle of his fort and relax
      desiredV = clamp((YARD_CENTER_X - g.x) * 1.2, -0.85, 0.85);
    }
    this.velX += (desiredV - this.velX) * Math.min(1, dt * 5.5);
    const { x: prevX, z: prevZ } = g;
    g.x = clamp(g.x + this.velX * dt, YARD_MIN_X, YARD_MAX_X);
    g.y = this.getGroundY(g.x, g.z);
    const wantYaw =
      !playerInChalet && dist < 12.5
        ? Math.atan2(playerPos.x - g.x, playerPos.z - g.z)
        : -0.25;
    this.yaw += wrapAngle(wantYaw - this.yaw) * Math.min(1, dt * (fighting ? 5.5 : 2.6));
    this.rig.root.position.copy(g);
    this.rig.root.rotation.y = this.yaw;

    // ---- Grinch explicit state machine: empty -> crafting -> holding -> throwing --------------------
    if (fighting && this.hitReact <= 0) {
      if (this.grinchBallState === 'empty') {
        this.throwTimer -= dt;
        if (this.throwTimer <= 0) {
          this.grinchBallState = 'crafting';
          this.phase = 0.001;
          this.released = false;
          this.scooped = false;
          this.packPuffsDone = 0;
        }
      } else if (this.grinchBallState === 'crafting') {
        this.phase += dt / GRINCH_WINDUP_TIME;
        if (!this.scooped && this.phase >= 0.18) {
          this.scooped = true;
          const sx = g.x + Math.sin(this.yaw) * 0.42;
          const sz = g.z + Math.cos(this.yaw) * 0.42;
          this.puffs.burst(sx, this.getGroundY(sx, sz) + 0.08, sz, 8, 1.5);
        }
        if (this.packPuffsDone < 2 && this.phase >= 0.36 + this.packPuffsDone * 0.10) {
          this.packPuffsDone++;
          this.rig.root.updateWorldMatrix(true, true);
          this.rig.getThrowHandWorldPosition(this.hand);
          this.puffs.burst(this.hand.x, this.hand.y, this.hand.z, 4, 0.95);
        }
        if (this.phase >= FriendlyGrinchRig.YARD_CRAFT_END_PHASE) {
          this.grinchBallState = 'holding';
          this.phase = 0;
          this.holdTimer = 1.15 + Math.random() * 0.95;
        }
      } else if (this.grinchBallState === 'holding') {
        this.holdTimer -= dt;
        if (this.holdTimer <= 0) {
          this.grinchBallState = 'throwing';
          this.phase = 0.58;
          this.released = false;
        }
      } else if (this.grinchBallState === 'throwing') {
        this.phase += dt / GRINCH_WINDUP_TIME;
        if (!this.released && this.phase >= FriendlyGrinchRig.YARD_RELEASE_PHASE) {
          this.released = true;
          if (this.launchGrinchBall(playerPos)) {
            result = this.emit('grinch_throw', 'Грумм бросает снежок!', this.hand.x, this.hand.y, this.hand.z);
          }
        }
        if (this.phase >= 1) {
          this.grinchBallState = 'empty';
          this.phase = 0;
          this.throwTimer = 1.0 + Math.random() * 1.1;
        }
      }
    } else if (!fighting) {
      this.grinchBallState = 'empty';
      this.phase = 0;
      this.holdTimer = 0;
    }

    // ---- Snowballs -----------------------------------------------------------------
    const pcx = playerPos.x, pcy = playerPos.y + 0.75, pcz = playerPos.z;
    for (let i = 0; i < this.balls.length; i++) {
      const b = this.balls[i];
      if (!b.active) continue;
      const p = b.mesh.position;
      const ax = p.x, ay = p.y, az = p.z;
      b.vy -= YARD_GRAVITY * dt;
      p.x += b.vx * dt; p.y += b.vy * dt; p.z += b.vz * dt;
      b.age += dt;
      b.mesh.rotation.x += dt * 8;
      b.trailT -= dt;
      if (b.trailT <= 0) { b.trailT = 0.05; this.puffs.trail(p.x, p.y, p.z); }

      if (b.fromPlayer) {
        // Grinch = upright capsule.
        const cy = clamp(p.y, g.y + 0.25, g.y + 1.7);
        if (segPointDist(ax, ay, az, p.x, p.y, p.z, g.x, cy, g.z) < 0.62) {
          this.score.playerHits++;
          // Stagger at most once per ~2.4 s so rapid throws can't stun-lock him out of throwing back.
          if (this.staggerGuard <= 0) {
            this.hitReact = 0.9;
            this.staggerGuard = 2.4;
            this.phase = 0;
            this.holdTimer = 0;
            this.grinchBallState = 'empty';
            this.throwTimer = Math.min(this.throwTimer, 1.15);
          }
          this.puffs.burst(p.x, p.y, p.z, 30, 4.8);
          freeBall(b);
          result = this.emit('player_hit_grinch', `Попал в Грумма! Счёт ${this.score.playerHits}:${this.score.grinchHits}`, p.x, p.y, p.z);
          continue;
        }
        // Splat on the snow fort wall.
        if (p.y < this.getGroundY(p.x, FORT_Z) + FORT_HEIGHT && p.x > FORT_MIN_X && p.x < FORT_MAX_X && (az - FORT_Z - 0.2) * (p.z - FORT_Z - 0.2) <= 0) {
          this.puffs.burst(p.x, p.y, p.z, 14, 3);
          freeBall(b);
          continue;
        }
      } else if (!playerInChalet && segPointDist(ax, ay, az, p.x, p.y, p.z, pcx, pcy, pcz) < 0.78) {
        this.score.grinchHits++;
        this.laugh = 1.9;
        this.puffs.burst(pcx, pcy, pcz, 30, 4.8);
        freeBall(b);
        result = this.emit('grinch_hit_player', `Грумм попал снежком! Счёт ${this.score.playerHits}:${this.score.grinchHits}`, pcx, pcy, pcz);
        continue;
      }

      // Ground, chalet facade, or timeout.
      const hitFacade = p.z > -6.62 && az <= -6.62 && Math.abs(p.x) < 7.7 && p.y < 5.6;
      if (hitFacade || p.y <= this.getGroundY(p.x, p.z) + 0.1 || b.age > 5) {
        this.puffs.burst(p.x, p.y + 0.05, p.z, 16, 3.2);
        freeBall(b);
      }
    }
    this.puffs.update(dt);

    // ---- Rig -------------------------------------------------------------------------
    const o = this.rigOpts;
    o.playerPos = playerPos;
    o.throwPhase = this.phase;
    o.holdingSnowball = this.grinchBallState === 'holding';
    o.hitReactTimer = this.hitReact;
    o.laugh = Math.min(1, this.laugh * 1.5);
    const actualVx = (g.x - prevX) / Math.max(dt, 1e-4);
    const actualVz = (g.z - prevZ) / Math.max(dt, 1e-4);
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    o.moveForward = clamp((actualVx * sin + actualVz * cos) / YARD_GRINCH_SPEED, -1, 1);
    o.moveRight = clamp((actualVx * cos - actualVz * sin) / YARD_GRINCH_SPEED, -1, 1);
    o.sidestep = o.moveRight;
    o.energy = clamp(Math.hypot(actualVx, actualVz) / YARD_GRINCH_SPEED, 0, 1);
    o.wave = !fighting && !playerInChalet && dist < 11.5;                    // gentle friendly wave when Rudolf looks by
    this.rig.update(dt, elapsedTime, 'yard_snowball', o);
    return result;
  }

  private launchGrinchBall(playerPos: Vec3): boolean {
    const b = allocBall(this.balls);
    if (!b) return false;
    this.rig.root.updateWorldMatrix(true, true);
    this.rig.getThrowHandWorldPosition(this.hand);
    const ox = this.hand.x, oy = this.hand.y, oz = this.hand.z;
    let T = clamp(Math.hypot(playerPos.x - ox, playerPos.z - oz) / 11.5, 0.6, 1.7);
    const tx = playerPos.x + this.pvx * T * 0.55 + (Math.random() - 0.5) * 0.7;
    const tz = playerPos.z + this.pvz * T * 0.55 + (Math.random() - 0.5) * 0.7;
    T = clamp(Math.hypot(tx - ox, tz - oz) / 11.5, 0.6, 1.7);
    b.mesh.position.set(ox, oy, oz);
    b.vx = (tx - ox) / T;
    b.vz = (tz - oz) / T;
    b.vy = (playerPos.y + 0.75 - oy) / T + 0.5 * YARD_GRAVITY * T;
    b.fromPlayer = false;
    return true;
  }

  private emit(kind: YardSnowballEvent['kind'], message: string, x: number, y: number, z: number): YardSnowballEvent {
    const e = this.event;
    e.kind = kind;
    e.message = message;
    e.playerHits = this.score.playerHits;
    e.grinchHits = this.score.grinchHits;
    e.position.x = x; e.position.y = y; e.position.z = z;
    return e;
  }

  dispose(): void {
    this.rig.dispose();
    this.puffs.dispose();
    this.ballGeo.dispose();
    this.ballMat.dispose();
    for (const geo of this.decorGeos) geo.dispose();
    this.decorGeos.length = 0;
    this.snowMat.dispose();
    this.group.clear();
    this.group.removeFromParent();
  }
}
