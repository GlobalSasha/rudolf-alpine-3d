import * as THREE from 'three';
import type {
  FenceSegment,
  FenceStretchState,
  ObstacleCollider,
  SurfaceSampler,
  TrackDefinition,
} from '../core/Contracts';
import { ChimneySmoke, LightPools, type LightPool } from '../render/LightPools';
import { applyMacroRockVariation, ensureBoxUVs, getLeadedWindowTexture } from '../render/PBRTextures';

interface FencePostBase {
  x: number;
  y: number;
  z: number;
  yaw: number;
  leanSide: -1 | 1;
}

interface GondolaInstance {
  loopOffset: number;
  swayPhase: number;
  swayAmp: number;
}

interface LiftTowerPoint {
  z: number;
  x: number;
  groundY: number;
  saddleY: number;
  dirX: number;
  dirZ: number;
  perpX: number;
  perpZ: number;
  pitch: number;
}

const LIFT_HALF_GAUGE = 2.45;
const GONDOLA_COUNT = 28;
const GONDOLA_SPEED = 5.4; // m/s authentic alpine gondola cruise

function mulberry32(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let n = Math.imul(s ^ (s >>> 15), 1 | s);
    n ^= n + Math.imul(n ^ (n >>> 7), 61 | n);
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Self-contained non-indexed geometry merger that normalizes position/normal/uv
 * and cleanly disposes temporary parts. Keeps InstancedMesh draw calls minimal.
 */
function mergePartGeometries(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized: THREE.BufferGeometry[] = [];
  let totalVerts = 0;

  for (const raw of parts) {
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    if (!g.getAttribute('normal')) {
      g.computeVertexNormals();
    }
    const pos = g.getAttribute('position');
    if (!g.getAttribute('uv')) {
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
    }
    totalVerts += pos.count;
    normalized.push(g);
    raw.dispose();
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);

  let vOffset = 0;
  for (const g of normalized) {
    const pos = g.getAttribute('position');
    const norm = g.getAttribute('normal');
    const uv = g.getAttribute('uv');
    const count = pos.count;

    for (let i = 0; i < count; i++) {
      const idx3 = (vOffset + i) * 3;
      const idx2 = (vOffset + i) * 2;
      positions[idx3] = pos.getX(i);
      positions[idx3 + 1] = pos.getY(i);
      positions[idx3 + 2] = pos.getZ(i);

      normals[idx3] = norm.getX(i);
      normals[idx3 + 1] = norm.getY(i);
      normals[idx3 + 2] = norm.getZ(i);

      uvs[idx2] = uv.getX(i);
      uvs[idx2 + 1] = uv.getY(i);
    }

    vOffset += count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Rich European Alpine ski-resort midground scenery & animated life:
 * 1. Animated Alpine Gondola / Chairlift with lattice towers, catenary cables & 16 swaying cabins
 * 2. Iconic World Cup orange diamond-mesh safety catch-fencing (B-Net) on major outer turns
 * 3. Festive wooden Alpine Start Gate House at z = -3 with countdown board, banner & lanterns
 * 4. Cozy Alpine Mountain Huts (Berghuette / Alm) with glowing amber windows & rising chimney smoke
 * 5. Instanced forest-edge details: snow-dusted fallen logs, tree stumps, trail signposts & granite outcrops
 */
export class AlpineResortProps {
  public readonly group: THREE.Group;

  private readonly surface: SurfaceSampler;
  private readonly track: TrackDefinition;
  private readonly chaletsRoot: THREE.Group | null;

  private readonly disposableGeos: THREE.BufferGeometry[] = [];
  private readonly disposableMats: THREE.Material[] = [];
  private readonly disposableTexs: THREE.Texture[] = [];
  private readonly structureColliders: ObstacleCollider[] = [];
  private readonly culledProps: Array<{ root: THREE.Object3D; z: number }> = [];

  private built = false;

  // Gondola animation state
  private cableLoopPoints: THREE.Vector3[] = [];
  private cableLoopCumLen: Float32Array = new Float32Array(0);
  private cableLoopTotalLen = 0;
  private gondolaTravel = 0;
  private readonly gondolas: GondolaInstance[] = [];
  private readonly gondolaMeshes: THREE.InstancedMesh[] = [];
  private readonly bullwheels: THREE.Object3D[] = [];
  private readonly crossingCabins: Array<{
    mesh: THREE.Group;
    pA: THREE.Vector3;
    pB: THREE.Vector3;
    phase: number;
    speed: number;
  }> = [];

  private smokeMesh: ChimneySmoke | null = null;
  private lightPools: LightPools | null = null;
  private readonly poolLocations: LightPool[] = [];

  // Start gate pulsing LEDs
  private readonly startPulseMats: THREE.MeshStandardMaterial[] = [];

  // Elastic 3D B-Net safety fence deformation state
  private bNetGeo: THREE.BufferGeometry | null = null;
  private bNetBasePositions: Float32Array = new Float32Array(0);
  private bNetVertSides: Int8Array = new Int8Array(0);
  private bNetVertRowFactor: Float32Array = new Float32Array(0);
  private bluePostInst: THREE.InstancedMesh | null = null;
  private whitePostInst: THREE.InstancedMesh | null = null;
  private bluePostBase: FencePostBase[] = [];
  private whitePostBase: FencePostBase[] = [];
  private activeCenterX = 0;
  private activeCenterZ = 0;
  private activeSide: -1 | 1 = 1;
  private currentStretch = 0;
  private stretchVel = 0;
  private rippleTime = 0;
  private rippleEnergy = 0;
  private bNetDirty = false;

  // Pre-allocated scratch objects for zero-GC update()
  private readonly dummy = new THREE.Object3D();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  constructor(surface: SurfaceSampler, track: TrackDefinition, chaletsRoot: THREE.Group | null = null) {
    this.surface = surface;
    this.track = track;
    this.chaletsRoot = chaletsRoot;
    this.group = new THREE.Group();
    this.group.name = `AlpineResortProps_${track.id}`;
  }

  public getStructureColliders(): ObstacleCollider[] {
    return this.structureColliders;
  }

  public build(): void {
    if (this.built) return;
    this.built = true;

    const rand = mulberry32((this.track.seed ^ 0x4a7f2b1d) >>> 0);

    // 1. Animated Alpine Gondola / Funicular running visibly beside the slope + 2 overhead crossings!
    const liftTowers = this.buildSkiLift();
    this.buildOverheadCrossingFuniculars();

    // 2. Iconic orange diamond-mesh B-Net safety barriers on sharp outer turns
    this.buildSafetyBNet();

    // 3. Festive wooden Alpine Start Gate House at z = -3
    this.buildStartGateHouse();

    // 4. Cozy Berghuette / Alm mountain huts with warm glowing windows & rising smoke
    this.buildMountainHuts(liftTowers, rand);

    // 5. Forest-edge detail: fallen logs, stumps, trail signposts & steep-cut granite outcrops
    this.buildForestEdgeDetails(rand);
  }

  // =========================================================================
  // 1. ANIMATED ALPINE GONDOLA / SKI LIFT
  // =========================================================================

  private buildSkiLift(): LiftTowerPoint[] {
    const liftGroup = new THREE.Group();
    liftGroup.name = 'SkiLift';
    this.group.add(liftGroup);

    const zStart = 20;
    const zEnd = Math.max(zStart + 180, this.track.length - 40);
    const totalSpanZ = zEnd - zStart;
    const towerCount = Math.max(6, Math.round(totalSpanZ / 130) + 1);

    // Place lift towers prominently right beside the piste shoulder (8.0..12.5m) so funiculars are always clearly visible!
    const rawStations: Array<{ z: number; x: number; offset: number }> = [];
    for (let i = 0; i < towerCount; i++) {
      const t = i / (towerCount - 1);
      const z = THREE.MathUtils.lerp(zStart, zEnd, t);
      const center = this.surface.sampleSurface(0, z);
      const baseOffset = 9.5;
      rawStations.push({
        z,
        x: center.centerX + center.trackHalfWidth + baseOffset,
        offset: baseOffset,
      });
    }

    // Nudge stations gently outward (up to +12.8m) if any span chord gets too close to piste shoulder
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < rawStations.length - 1; i++) {
        const a = rawStations[i];
        const b = rawStations[i + 1];
        for (let k = 1; k <= 4; k++) {
          const u = k / 5;
          const mz = THREE.MathUtils.lerp(a.z, b.z, u);
          const mx = THREE.MathUtils.lerp(a.x, b.x, u);
          const mid = this.surface.sampleSurface(0, mz);
          const minSafeX = mid.centerX + mid.trackHalfWidth + 7.6;
          if (mx < minSafeX) {
            const delta = Math.min(3.4, minSafeX - mx);
            a.offset = THREE.MathUtils.clamp(a.offset + delta * (1 - u), 8.2, 12.8);
            b.offset = THREE.MathUtils.clamp(b.offset + delta * u, 8.2, 12.8);
            const ca = this.surface.sampleSurface(0, a.z);
            const cb = this.surface.sampleSurface(0, b.z);
            a.x = ca.centerX + ca.trackHalfWidth + a.offset;
            b.x = cb.centerX + cb.trackHalfWidth + b.offset;
          }
        }
      }
    }

    const towers: LiftTowerPoint[] = rawStations.map((st, idx) => {
      const prev = rawStations[Math.max(0, idx - 1)];
      const next = rawStations[Math.min(rawStations.length - 1, idx + 1)];
      const dx = next.x - prev.x;
      const dz = next.z - prev.z;
      const len = Math.hypot(dx, dz) || 1;
      const dirX = dx / len;
      const dirZ = dz / len;
      // Right-hand perpendicular (+X when dir = +Z)
      const perpX = dirZ;
      const perpZ = -dirX;

      const s = this.surface.sampleSurface(st.x, st.z);
      const groundY = s.height;
      const saddleY = groundY + 12.6;

      this.structureColliders.push({
        id: `${this.track.id}-lift-tower-${idx}`,
        kind: 'rock',
        x: st.x,
        y: groundY,
        z: st.z,
        radius: 1.45,
        height: 13.0,
      });

      return {
        z: st.z,
        x: st.x,
        groundY,
        saddleY,
        dirX,
        dirZ,
        perpX,
        perpZ,
        pitch: 0,
      };
    });

    // Compute longitudinal pitch at each tower so wheel sheaves tilt along the cable grade
    for (let i = 0; i < towers.length; i++) {
      const prev = towers[Math.max(0, i - 1)];
      const next = towers[Math.min(towers.length - 1, i + 1)];
      const horiz = Math.hypot(next.x - prev.x, next.z - prev.z) || 1;
      towers[i].pitch = Math.atan2(next.saddleY - prev.saddleY, horiz);
    }

    // --- Materials ---
    const concreteMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x9aa2ab,
        roughness: 0.92,
        metalness: 0.04,
      }),
    );
    const steelMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x8d99a6,
        roughness: 0.42,
        metalness: 0.78,
      }),
    );
    const darkSteelMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b444f,
        roughness: 0.38,
        metalness: 0.82,
      }),
    );
    const cableMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x252c34,
        roughness: 0.36,
        metalness: 0.85,
      }),
    );
    const bullwheelRedMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc81e28,
        roughness: 0.36,
        metalness: 0.42,
      }),
    );

    // --- 1A. Concrete Footings (InstancedMesh) ---
    const footingGeo = this.trackGeo(this.createLiftFootingGeo());
    const footingInst = new THREE.InstancedMesh(footingGeo, concreteMat, towers.length);
    footingInst.name = 'Rock_LiftFooting';
    footingInst.castShadow = true;
    footingInst.receiveShadow = true;
    footingInst.frustumCulled = false;

    // --- 1B. Galvanized Steel Lattice Towers (InstancedMesh) ---
    const latticeGeo = this.trackGeo(this.createLiftLatticeTowerGeo());
    const latticeInst = new THREE.InstancedMesh(latticeGeo, steelMat, towers.length);
    latticeInst.name = 'Metal_LiftTowerLattice';
    latticeInst.castShadow = true;
    latticeInst.receiveShadow = true;
    latticeInst.frustumCulled = false;

    // --- 1C. Cross-Arms & Maintenance Catwalk (InstancedMesh) ---
    const crossArmGeo = this.trackGeo(this.createLiftCrossArmGeo());
    const crossArmInst = new THREE.InstancedMesh(crossArmGeo, steelMat, towers.length);
    crossArmInst.name = 'Metal_LiftCrossArm';
    crossArmInst.castShadow = true;
    crossArmInst.receiveShadow = true;
    crossArmInst.frustumCulled = false;

    // --- 1D. Roller Sheave Batteries (InstancedMesh: 2 per tower) ---
    const sheaveGeo = this.trackGeo(this.createSheaveBatteryGeo());
    const sheaveInst = new THREE.InstancedMesh(sheaveGeo, darkSteelMat, towers.length * 2);
    sheaveInst.name = 'Metal_LiftSheaves';
    sheaveInst.castShadow = true;
    sheaveInst.frustumCulled = false;

    const dummy = new THREE.Object3D();
    for (let i = 0; i < towers.length; i++) {
      const tw = towers[i];
      const yaw = Math.atan2(tw.dirX, tw.dirZ);

      dummy.position.set(tw.x, tw.groundY, tw.z);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();

      footingInst.setMatrixAt(i, dummy.matrix);
      latticeInst.setMatrixAt(i, dummy.matrix);
      crossArmInst.setMatrixAt(i, dummy.matrix);

      // Left (downhill cable) & Right (uphill cable) sheave batteries tilted with slope pitch
      for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
        const sideSign = sideIdx === 0 ? -1 : 1;
        dummy.position.set(
          tw.x + tw.perpX * LIFT_HALF_GAUGE * sideSign,
          tw.saddleY,
          tw.z + tw.perpZ * LIFT_HALF_GAUGE * sideSign,
        );
        dummy.rotation.set(-tw.pitch, yaw, 0, 'YXZ');
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        sheaveInst.setMatrixAt(i * 2 + sideIdx, dummy.matrix);
      }
    }

    footingInst.instanceMatrix.needsUpdate = true;
    latticeInst.instanceMatrix.needsUpdate = true;
    crossArmInst.instanceMatrix.needsUpdate = true;
    sheaveInst.instanceMatrix.needsUpdate = true;

    liftGroup.add(footingInst, latticeInst, crossArmInst, sheaveInst);

    // --- 1E. Upper & Lower Bullwheel Return Terminals ---
    this.buildBullwheelTerminal(liftGroup, towers[0], steelMat, bullwheelRedMat, 'Upper');
    this.buildBullwheelTerminal(liftGroup, towers[towers.length - 1], steelMat, bullwheelRedMat, 'Lower');

    // --- 1F. Continuous Catenary Steel Haul Cables (Uphill & Downhill) ---
    const downhillPts: THREE.Vector3[] = [];
    const uphillPts: THREE.Vector3[] = [];
    const subPerSpan = 8;

    for (let i = 0; i < towers.length - 1; i++) {
      const a = towers[i];
      const b = towers[i + 1];
      const spanLen = Math.hypot(b.x - a.x, b.z - a.z);
      const sagDepth = THREE.MathUtils.clamp(spanLen * 0.021, 1.35, 3.2);

      const steps = i === towers.length - 2 ? subPerSpan : subPerSpan - 1;
      for (let s = 0; s <= steps; s++) {
        const u = s / subPerSpan;
        const sag = -4 * sagDepth * u * (1 - u);

        // Downhill cable (-perp)
        const axD = a.x - a.perpX * LIFT_HALF_GAUGE;
        const azD = a.z - a.perpZ * LIFT_HALF_GAUGE;
        const bxD = b.x - b.perpX * LIFT_HALF_GAUGE;
        const bzD = b.z - b.perpZ * LIFT_HALF_GAUGE;
        const dx = THREE.MathUtils.lerp(axD, bxD, u);
        const dz = THREE.MathUtils.lerp(azD, bzD, u);
        const dyRaw = THREE.MathUtils.lerp(a.saddleY, b.saddleY, u) + sag;
        const dyGround = this.surface.sampleSurface(dx, dz).height;
        downhillPts.push(new THREE.Vector3(dx, Math.max(dyRaw, dyGround + 6.4), dz));

        // Uphill cable (+perp)
        const axU = a.x + a.perpX * LIFT_HALF_GAUGE;
        const azU = a.z + a.perpZ * LIFT_HALF_GAUGE;
        const bxU = b.x + b.perpX * LIFT_HALF_GAUGE;
        const bzU = b.z + b.perpZ * LIFT_HALF_GAUGE;
        const ux = THREE.MathUtils.lerp(axU, bxU, u);
        const uz = THREE.MathUtils.lerp(azU, bzU, u);
        const uyRaw = THREE.MathUtils.lerp(a.saddleY, b.saddleY, u) + sag;
        const uyGround = this.surface.sampleSurface(ux, uz).height;
        uphillPts.push(new THREE.Vector3(ux, Math.max(uyRaw, uyGround + 6.4), uz));
      }
    }

    // Build TubeGeometry for both cables and merge into 1 draw call
    const downhillCurve = new THREE.CatmullRomCurve3(downhillPts, false, 'centripetal', 0.25);
    const uphillCurve = new THREE.CatmullRomCurve3(uphillPts, false, 'centripetal', 0.25);
    const cableSegs = Math.max(64, towers.length * 14);
    const cableGeo = this.trackGeo(
      mergePartGeometries([
        new THREE.TubeGeometry(downhillCurve, cableSegs, 0.088, 5, false),
        new THREE.TubeGeometry(uphillCurve, cableSegs, 0.088, 5, false),
      ]),
    );
    const cableMesh = new THREE.Mesh(cableGeo, cableMat);
    cableMesh.name = 'Metal_LiftCable';
    liftGroup.add(cableMesh);

    // Construct closed continuous spline loop for smooth gondola gliding (downhill -> lower bullwheel -> uphill -> upper bullwheel)
    const loopPts: THREE.Vector3[] = [];
    for (const p of downhillPts) loopPts.push(p.clone());

    const lastTw = towers[towers.length - 1];
    const arcSteps = 8;
    for (let k = 1; k < arcSteps; k++) {
      const ang = (k / arcSteps) * Math.PI; // 0 -> PI around +dir
      const c = -Math.cos(ang); // -1 -> +1 along perp
      const sn = Math.sin(ang); // 0 -> 1 -> 0 along +dir
      loopPts.push(
        new THREE.Vector3(
          lastTw.x + (lastTw.perpX * c + lastTw.dirX * sn) * LIFT_HALF_GAUGE,
          lastTw.saddleY,
          lastTw.z + (lastTw.perpZ * c + lastTw.dirZ * sn) * LIFT_HALF_GAUGE,
        ),
      );
    }

    for (let i = uphillPts.length - 1; i >= 0; i--) {
      loopPts.push(uphillPts[i].clone());
    }

    const firstTw = towers[0];
    for (let k = 1; k < arcSteps; k++) {
      const ang = (k / arcSteps) * Math.PI; // 0 -> PI around -dir
      const c = Math.cos(ang); // +1 -> -1 along perp
      const sn = Math.sin(ang); // 0 -> 1 -> 0 along -dir
      loopPts.push(
        new THREE.Vector3(
          firstTw.x + (firstTw.perpX * c - firstTw.dirX * sn) * LIFT_HALF_GAUGE,
          firstTw.saddleY,
          firstTw.z + (firstTw.perpZ * c - firstTw.dirZ * sn) * LIFT_HALF_GAUGE,
        ),
      );
    }
    // Close back to start
    loopPts.push(downhillPts[0].clone());

    this.cableLoopPoints = loopPts;
    this.cableLoopCumLen = new Float32Array(loopPts.length);
    let accum = 0;
    this.cableLoopCumLen[0] = 0;
    for (let i = 1; i < loopPts.length; i++) {
      accum += loopPts[i].distanceTo(loopPts[i - 1]);
      this.cableLoopCumLen[i] = accum;
    }
    this.cableLoopTotalLen = Math.max(1, accum);

    // --- 1G. 16 Animated Red-and-Gold Alpine Gondola Cabins (5 InstancedMeshes total) ---
    this.buildGondolaCabins(liftGroup);
    this.updateGondolas(0);

    return towers;
  }

  private createLiftFootingGeo(): THREE.BufferGeometry {
    const base = new THREE.CylinderGeometry(0.95, 1.45, 3.9, 6);
    base.translate(0, -0.55, 0); // -2.5m buried into hillside up to +1.4m above ground
    const collar = new THREE.CylinderGeometry(1.02, 1.02, 0.25, 6);
    collar.translate(0, 1.38, 0);
    return mergePartGeometries([base, collar]);
  }

  private createLiftLatticeTowerGeo(): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = [];
    const baseY = 1.25;
    const topY = 12.6;
    const height = topY - baseY;
    const bottomHalf = 0.72;
    const topHalf = 0.34;

    // 4 tapered corner steel legs
    const corners: Array<[number, number]> = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    for (const [sx, sz] of corners) {
      const p0 = new THREE.Vector3(sx * bottomHalf, baseY, sz * bottomHalf);
      const p1 = new THREE.Vector3(sx * topHalf, topY, sz * topHalf);
      parts.push(this.createStrutBetween(p0, p1, 0.085));
    }

    // Horizontal rings & X-braces across 5 lattice bays
    const bays = 5;
    for (let b = 0; b < bays; b++) {
      const t0 = b / bays;
      const t1 = (b + 1) / bays;
      const y0 = baseY + height * t0;
      const y1 = baseY + height * t1;
      const h0 = THREE.MathUtils.lerp(bottomHalf, topHalf, t0);
      const h1 = THREE.MathUtils.lerp(bottomHalf, topHalf, t1);

      for (let side = 0; side < 4; side++) {
        const [ax, az] = corners[side];
        const [bx, bz] = corners[(side + 1) % 4];
        const a0 = new THREE.Vector3(ax * h0, y0, az * h0);
        const b0 = new THREE.Vector3(bx * h0, y0, bz * h0);
        const a1 = new THREE.Vector3(ax * h1, y1, az * h1);
        const b1 = new THREE.Vector3(bx * h1, y1, bz * h1);

        // Horizontal rung
        parts.push(this.createStrutBetween(a1, b1, 0.05));
        // Alternating diagonal brace
        if ((b + side) % 2 === 0) {
          parts.push(this.createStrutBetween(a0, b1, 0.042));
        } else {
          parts.push(this.createStrutBetween(b0, a1, 0.042));
        }
      }
    }

    return mergePartGeometries(parts);
  }

  private createLiftCrossArmGeo(): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = [];
    const yArm = 12.65;
    const armWidth = LIFT_HALF_GAUGE * 2 + 0.7;

    // Main horizontal box girder
    const beam = new THREE.BoxGeometry(armWidth, 0.42, 0.48);
    beam.translate(0, yArm, 0);
    parts.push(beam);

    // Maintenance service catwalk + safety railing on top
    const walkway = new THREE.BoxGeometry(armWidth + 0.4, 0.08, 0.76);
    walkway.translate(0, yArm + 0.25, 0.35);
    parts.push(walkway);

    const rail = new THREE.BoxGeometry(armWidth + 0.4, 0.06, 0.06);
    rail.translate(0, yArm + 1.05, 0.7);
    parts.push(rail);

    for (const rx of [-LIFT_HALF_GAUGE, 0, LIFT_HALF_GAUGE]) {
      const post = new THREE.BoxGeometry(0.06, 0.82, 0.06);
      post.translate(rx, yArm + 0.65, 0.7);
      parts.push(post);
    }

    // Diagonal knee braces from mast to outer cross-arm ends
    for (const sx of [-1, 1]) {
      const p0 = new THREE.Vector3(sx * 0.36, yArm - 1.75, 0);
      const p1 = new THREE.Vector3(sx * (LIFT_HALF_GAUGE - 0.18), yArm - 0.14, 0);
      parts.push(this.createStrutBetween(p0, p1, 0.075));
    }

    return mergePartGeometries(parts);
  }

  private createSheaveBatteryGeo(): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = [];
    // Rocker beam along Z
    const bar = new THREE.BoxGeometry(0.2, 0.24, 2.75);
    bar.translate(0, -0.22, 0);
    parts.push(bar);

    // 6 grooved pulley wheels along the rocker bar
    for (let i = 0; i < 6; i++) {
      const wz = -1.15 + i * 0.46;
      const wheel = new THREE.CylinderGeometry(0.19, 0.19, 0.12, 10);
      wheel.rotateZ(Math.PI / 2);
      wheel.translate(0, -0.04, wz);
      parts.push(wheel);
    }
    return mergePartGeometries(parts);
  }

  private buildBullwheelTerminal(
    parent: THREE.Group,
    tower: LiftTowerPoint,
    steelMat: THREE.Material,
    redMat: THREE.Material,
    tag: string,
  ): void {
    const term = new THREE.Group();
    term.name = `SkiLiftTerminal_${tag}`;
    const yaw = Math.atan2(tower.dirX, tower.dirZ);
    term.position.set(tower.x, tower.saddleY, tower.z);
    term.rotation.set(0, yaw, 0);

    // Spinning horizontal bullwheel
    const wheelGroup = new THREE.Group();
    wheelGroup.name = `Metal_Bullwheel_${tag}`;

    const rim = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(LIFT_HALF_GAUGE, 0.16, 8, 28)),
      redMat,
    );
    rim.rotation.x = Math.PI / 2;
    rim.castShadow = true;
    wheelGroup.add(rim);

    const hub = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.55, 0.55, 0.5, 12)),
      steelMat,
    );
    wheelGroup.add(hub);

    const spokeGeo = this.trackGeo(new THREE.BoxGeometry(LIFT_HALF_GAUGE * 1.95, 0.14, 0.16));
    for (let s = 0; s < 3; s++) {
      const spoke = new THREE.Mesh(spokeGeo, steelMat);
      spoke.rotation.y = (s * Math.PI) / 3;
      wheelGroup.add(spoke);
    }

    term.add(wheelGroup);
    this.bullwheels.push(wheelGroup);

    // Compact protective alpine steel canopy roof over the bullwheel drive
    const canopy = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(LIFT_HALF_GAUGE * 2.35, 0.24, LIFT_HALF_GAUGE * 2.35)),
      steelMat,
    );
    canopy.name = `Metal_TerminalCanopy_${tag}`;
    canopy.position.set(0, 1.35, 0);
    canopy.castShadow = true;
    term.add(canopy);

    parent.add(term);
  }

  private buildGondolaCabins(parent: THREE.Group): void {
    // All cabin parts are built in local space with the cable grip at (0, 0, 0)
    // so pitching/rolling around the origin creates authentic pendulum wind sway!

    // 1. Swan-neck hanger arm + cable grip clamp
    const hangerParts: THREE.BufferGeometry[] = [];
    const grip = new THREE.BoxGeometry(0.28, 0.26, 0.42);
    hangerParts.push(grip);
    hangerParts.push(
      this.createStrutBetween(new THREE.Vector3(0, -0.05, 0), new THREE.Vector3(-0.34, -0.75, 0), 0.065),
    );
    hangerParts.push(
      this.createStrutBetween(new THREE.Vector3(-0.34, -0.75, 0), new THREE.Vector3(0, -1.78, 0), 0.07),
    );
    const damper = new THREE.CylinderGeometry(0.18, 0.24, 0.26, 8);
    damper.translate(0, -1.76, 0);
    hangerParts.push(damper);

    // Ski-rack basket on cabin side
    const rack = new THREE.BoxGeometry(0.24, 0.65, 1.05);
    rack.translate(1.06, -3.28, 0);
    hangerParts.push(rack);
    const hangerGeo = this.trackGeo(mergePartGeometries(hangerParts));

    // 2. Rounded Alpine Crimson Cabin Body
    const bodyParts: THREE.BufferGeometry[] = [];
    // Lower rounded hull
    const lowerHull = new THREE.CylinderGeometry(1.04, 0.88, 1.02, 8);
    lowerHull.rotateY(Math.PI / 8);
    lowerHull.scale(1.0, 1.0, 0.92);
    lowerHull.translate(0, -3.38, 0);
    bodyParts.push(lowerHull);

    // Rounded roof dome cap
    const roofCap = new THREE.CylinderGeometry(0.82, 1.04, 0.34, 8);
    roofCap.rotateY(Math.PI / 8);
    roofCap.scale(1.0, 1.0, 0.92);
    roofCap.translate(0, -2.02, 0);
    bodyParts.push(roofCap);

    // 4 Corner window mullions linking lower hull and roof
    const cornerOffsets: Array<[number, number]> = [
      [-0.78, -0.72],
      [0.78, -0.72],
      [0.78, 0.72],
      [-0.78, 0.72],
    ];
    for (const [cx, cz] of cornerOffsets) {
      const mullion = new THREE.BoxGeometry(0.14, 0.82, 0.14);
      mullion.translate(cx, -2.52, cz);
      bodyParts.push(mullion);
    }
    const bodyGeo = this.trackGeo(mergePartGeometries(bodyParts));

    // 3. Alpine Gold Trim Stripe & Roof Crest
    const goldParts: THREE.BufferGeometry[] = [];
    const waistBand = new THREE.CylinderGeometry(1.06, 1.06, 0.14, 8);
    waistBand.rotateY(Math.PI / 8);
    waistBand.scale(1.0, 1.0, 0.92);
    waistBand.translate(0, -2.92, 0);
    goldParts.push(waistBand);

    const roofTrim = new THREE.CylinderGeometry(0.95, 1.05, 0.1, 8);
    roofTrim.rotateY(Math.PI / 8);
    roofTrim.scale(1.0, 1.0, 0.92);
    roofTrim.translate(0, -2.14, 0);
    goldParts.push(roofTrim);
    const goldGeo = this.trackGeo(mergePartGeometries(goldParts));

    // 4. Panoramic Dark-Tinted Wrap-Around Windows
    const glassGeo = this.trackGeo(new THREE.CylinderGeometry(0.98, 1.0, 0.74, 8));
    glassGeo.rotateY(Math.PI / 8);
    glassGeo.scale(0.98, 1.0, 0.9);
    glassGeo.translate(0, -2.52, 0);

    // 5. Warm Interior Glow Core (visible through panoramic cabin band + slight rim)
    const glowGeo = this.trackGeo(new THREE.CylinderGeometry(0.72, 0.72, 0.56, 8));
    glowGeo.translate(0, -2.52, 0);

    // Materials
    const hangerMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x6c7785, metalness: 0.82, roughness: 0.34 }),
    );
    const redBodyMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xc81e28, metalness: 0.28, roughness: 0.28 }),
    );
    const goldTrimMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xf0b429, metalness: 0.78, roughness: 0.24 }),
    );
    const glassMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x102030,
        metalness: 0.65,
        roughness: 0.12,
        transparent: true,
        opacity: 0.72,
      }),
    );
    const interiorGlowMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffe4a8,
        emissive: new THREE.Color(0xff9f2e),
        emissiveIntensity: 1.75,
        roughness: 0.4,
      }),
    );

    const meshDefs: Array<{ name: string; geo: THREE.BufferGeometry; mat: THREE.Material; shadow: boolean }> = [
      { name: 'Metal_GondolaHanger', geo: hangerGeo, mat: hangerMat, shadow: true },
      { name: 'Paint_GondolaBodyRed', geo: bodyGeo, mat: redBodyMat, shadow: true },
      { name: 'Paint_GondolaGoldTrim', geo: goldGeo, mat: goldTrimMat, shadow: false },
      { name: 'Glass_GondolaWindow', geo: glassGeo, mat: glassMat, shadow: false },
      { name: 'Glow_GondolaInterior', geo: glowGeo, mat: interiorGlowMat, shadow: false },
    ];

    this.gondolaMeshes.length = 0;
    for (const def of meshDefs) {
      const inst = new THREE.InstancedMesh(def.geo, def.mat, GONDOLA_COUNT);
      inst.name = def.name;
      inst.castShadow = def.shadow;
      inst.receiveShadow = def.shadow;
      inst.frustumCulled = false; // Gondolas move along the full mountain
      this.gondolaMeshes.push(inst);
      parent.add(inst);
    }

    this.gondolas.length = 0;
    for (let i = 0; i < GONDOLA_COUNT; i++) {
      this.gondolas.push({
        loopOffset: (i / GONDOLA_COUNT) * this.cableLoopTotalLen,
        swayPhase: i * 1.37,
        swayAmp: 0.042 + (i % 3) * 0.012,
      });
    }
  }

  private sampleCableLoop(dist: number, outPos: THREE.Vector3, outDir: THREE.Vector3): void {
    const len = this.cableLoopTotalLen;
    const pts = this.cableLoopPoints;
    const cum = this.cableLoopCumLen;
    if (pts.length < 2 || len <= 0) return;

    let d = dist % len;
    if (d < 0) d += len;

    // Binary search cumulative arc length
    let lo = 0;
    let hi = cum.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      if (cum[mid] <= d) lo = mid;
      else hi = mid - 1;
    }

    const segStart = cum[lo];
    const segLen = Math.max(1e-5, cum[lo + 1] - segStart);
    const t = (d - segStart) / segLen;

    const a = pts[lo];
    const b = pts[lo + 1];
    outPos.lerpVectors(a, b, t);
    outDir.subVectors(b, a).normalize();
  }

  private updateGondolas(elapsedTime: number): void {
    if (this.gondolaMeshes.length === 0 || this.gondolas.length === 0) return;

    for (let i = 0; i < this.gondolas.length; i++) {
      const g = this.gondolas[i];
      this.sampleCableLoop(g.loopOffset + this.gondolaTravel, this.tmpPos, this.tmpDir);

      const yaw = Math.atan2(this.tmpDir.x, this.tmpDir.z);
      const roll = Math.sin(elapsedTime * 1.45 + g.swayPhase) * g.swayAmp;
      const pitch = Math.cos(elapsedTime * 1.05 + g.swayPhase * 1.6) * (g.swayAmp * 0.65);

      this.dummy.position.copy(this.tmpPos);
      this.tmpEuler.set(pitch, yaw, roll, 'YXZ');
      this.dummy.quaternion.setFromEuler(this.tmpEuler);
      this.dummy.scale.setScalar(1.32);
      this.dummy.updateMatrix();

      for (let m = 0; m < this.gondolaMeshes.length; m++) {
        this.gondolaMeshes[m].setMatrixAt(i, this.dummy.matrix);
      }
    }

    for (let m = 0; m < this.gondolaMeshes.length; m++) {
      this.gondolaMeshes[m].instanceMatrix.needsUpdate = true;
    }
  }

  // =========================================================================
  // 2. ICONIC ORANGE ALPINE SAFETY CATCH-FENCING (B-NET BARRIERS)
  // =========================================================================

  private buildSafetyBNet(): void {
    const segments: FenceSegment[] = [];

    if (typeof this.surface.getFenceSegments === 'function') {
      const physicsSegs = this.surface.getFenceSegments();
      for (let i = 0; i < physicsSegs.length; i++) {
        segments.push(physicsSegs[i]);
      }
    } else {
      const zMin = 28;
      const zMax = this.track.length - 44;
      const step = 4;
      const h = 12;

      const samples: Array<{ z: number; k: number; absK: number }> = [];
      let maxAbsK = 0;

      for (let z = zMin; z <= zMax; z += step) {
        const xPrev = this.surface.sampleSurface(0, Math.max(0, z - h)).centerX;
        const xMid = this.surface.sampleSurface(0, z).centerX;
        const xNext = this.surface.sampleSurface(0, Math.min(this.track.length, z + h)).centerX;
        const k = (xNext - 2 * xMid + xPrev) / (h * h);
        const absK = Math.abs(k);
        if (absK > maxAbsK) maxAbsK = absK;
        samples.push({ z, k, absK });
      }

      if (maxAbsK < 1e-5) return;

      // Adaptive threshold so every track (Sunnegga, Arlberg, Streif) gets B-Nets on its signature corners
      const threshold = Math.max(0.00085, Math.min(0.0018, maxAbsK * 0.4));

      const rawSegments: Array<{ zStart: number; zEnd: number; outerSide: -1 | 1 }> = [];
      let cur: { zStart: number; zEnd: number; outerSide: -1 | 1 } | null = null;

      for (const smp of samples) {
        if (smp.absK >= threshold) {
          // Turn toward +X (k > 0) pushes skiers to the -X outer banked wall
          const outerSide: -1 | 1 = smp.k > 0 ? -1 : 1;
          if (cur && cur.outerSide === outerSide && smp.z - cur.zEnd <= 16) {
            cur.zEnd = smp.z;
          } else {
            if (cur) rawSegments.push(cur);
            cur = { zStart: smp.z, zEnd: smp.z, outerSide };
          }
        }
      }
      if (cur) rawSegments.push(cur);

      // Pad lead-in/lead-out and merge adjacent same-side segments
      for (const seg of rawSegments) {
        const paddedStart = Math.max(zMin, seg.zStart - 12);
        const paddedEnd = Math.min(zMax, seg.zEnd + 14);
        if (paddedEnd - paddedStart < 20) continue;

        const prev = segments[segments.length - 1];
        if (prev && prev.outerSide === seg.outerSide && paddedStart <= prev.zEnd + 12) {
          prev.zEnd = Math.max(prev.zEnd, paddedEnd);
        } else {
          segments.push({
            zStart: paddedStart,
            zEnd: paddedEnd,
            outerSide: seg.outerSide,
            margin: 1.35,
          });
        }
      }
    }

    if (segments.length === 0) return;

    const netHeight = 1.85;
    const stationSpacing = 1.75;
    const postStride = 2; // Flex posts every ~3.5m (every 2nd ribbon station)

    const netPositions: number[] = [];
    const netNormals: number[] = [];
    const netUvs: number[] = [];
    const netIndices: number[] = [];
    const vertSides: number[] = [];
    const vertRowFactors: number[] = [];

    const bluePosts: FencePostBase[] = [];
    const whitePosts: FencePostBase[] = [];

    let vertBase = 0;

    for (const seg of segments) {
      const span = seg.zEnd - seg.zStart;
      if (span <= 0.5) continue;
      // Even interval count (~1.75m spacing) so flex posts land cleanly at both ends
      const intervals = Math.max(2, Math.round(span / stationSpacing / postStride) * postStride);
      const count = intervals + 1;
      const ringPts: Array<{ x: number; y: number; z: number }> = [];

      for (let i = 0; i < count; i++) {
        const t = i / (count - 1);
        const z = THREE.MathUtils.lerp(seg.zStart, seg.zEnd, t);
        const c = this.surface.sampleSurface(0, z);
        const x = c.centerX + seg.outerSide * (c.trackHalfWidth + seg.margin);
        const s = this.surface.sampleSurface(x, z);
        ringPts.push({ x, y: s.height, z });
      }

      let accumU = 0;
      for (let i = 0; i < ringPts.length; i++) {
        const p = ringPts[i];
        const prev = ringPts[Math.max(0, i - 1)];
        const next = ringPts[Math.min(ringPts.length - 1, i + 1)];
        const tx = next.x - prev.x;
        const tz = next.z - prev.z;
        const tLen = Math.hypot(tx, tz) || 1;
        const yaw = Math.atan2(tx / tLen, tz / tLen);

        // Outward lean slightly away from piste centerline
        const leanX = seg.outerSide * 0.22;

        if (i > 0) {
          accumU += Math.hypot(p.x - ringPts[i - 1].x, p.z - ringPts[i - 1].z) / 1.75;
        }

        // 3 vertical rows per station: bottom (snow-anchored), mid (pocket bulge), top (tension band)
        const nx = -seg.outerSide;
        netPositions.push(
          p.x,
          p.y - 0.08,
          p.z,
          p.x + leanX * 0.52,
          p.y + netHeight * 0.52,
          p.z,
          p.x + leanX,
          p.y + netHeight,
          p.z,
        );
        netNormals.push(nx, 0.12, 0, nx, 0.12, 0, nx, 0.12, 0);
        netUvs.push(accumU, 0, accumU, 0.52, accumU, 1);
        vertSides.push(seg.outerSide, seg.outerSide, seg.outerSide);
        vertRowFactors.push(0.12, 1.0, 0.78);

        if (i < ringPts.length - 1) {
          const v0 = vertBase + i * 3;
          const v1 = v0 + 1;
          const v2 = v0 + 2;
          const v3 = v0 + 3;
          const v4 = v0 + 4;
          const v5 = v0 + 5;
          // Bottom-to-mid quad + mid-to-top quad
          netIndices.push(v0, v3, v1, v1, v3, v4);
          netIndices.push(v1, v4, v2, v2, v4, v5);
        }

        if (i % postStride === 0) {
          const postEntry: FencePostBase = {
            x: p.x,
            y: p.y - 0.12,
            z: p.z,
            yaw,
            leanSide: seg.outerSide,
          };
          if ((i / postStride) % 2 === 0) bluePosts.push(postEntry);
          else whitePosts.push(postEntry);
        }
      }

      vertBase += ringPts.length * 3;
    }

    // Build combined B-Net ribbon mesh (1 draw call for entire slope)
    const netGeo = this.trackGeo(new THREE.BufferGeometry());
    const posAttr = new THREE.Float32BufferAttribute(netPositions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    netGeo.setAttribute('position', posAttr);
    netGeo.setAttribute('normal', new THREE.Float32BufferAttribute(netNormals, 3));
    netGeo.setAttribute('uv', new THREE.Float32BufferAttribute(netUvs, 2));
    netGeo.setIndex(netIndices);
    netGeo.computeBoundingSphere();
    if (netGeo.boundingSphere) {
      netGeo.boundingSphere.radius += 2.5;
    }

    this.bNetGeo = netGeo;
    this.bNetBasePositions = new Float32Array(netPositions);
    this.bNetVertSides = new Int8Array(vertSides);
    this.bNetVertRowFactor = new Float32Array(vertRowFactors);

    const netTex = this.createBNetCanvasTexture();
    const netMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xff6200,
        ...(netTex ? { map: netTex } : {}),
        alphaTest: 0.42,
        side: THREE.DoubleSide,
        roughness: 0.62,
        metalness: 0.04,
      }),
    );

    const netMesh = new THREE.Mesh(netGeo, netMat);
    netMesh.name = 'Net_AlpineSafetyFence';
    netMesh.castShadow = false;
    netMesh.receiveShadow = true;
    this.group.add(netMesh);

    // Blue & White Slalom Flex Support Posts (2 InstancedMeshes total)
    const postGeo = this.trackGeo(new THREE.CylinderGeometry(0.042, 0.048, 2.25, 7));
    postGeo.translate(0, 1.125, 0);

    const blueMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.42, metalness: 0.08 }),
    );
    const whiteMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.45, metalness: 0.05 }),
    );

    const addPosts = (
      list: FencePostBase[],
      mat: THREE.Material,
      name: string,
    ): THREE.InstancedMesh | null => {
      if (list.length === 0) return null;
      const inst = new THREE.InstancedMesh(postGeo, mat, list.length);
      inst.name = name;
      inst.castShadow = true;
      inst.frustumCulled = false;
      const dummy = new THREE.Object3D();
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        dummy.position.set(p.x, p.y, p.z);
        // Lean outward ~6.5 degrees like tensioned catch-net poles
        dummy.rotation.set(0, p.yaw, -p.leanSide * 0.115, 'YXZ');
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
      this.group.add(inst);
      return inst;
    };

    this.bluePostBase = bluePosts;
    this.whitePostBase = whitePosts;
    this.bluePostInst = addPosts(bluePosts, blueMat, 'Post_SafetyFlexBlue');
    this.whitePostInst = addPosts(whitePosts, whiteMat, 'Post_SafetyFlexWhite');
  }

  /**
   * Drives elastic 3D pocketing of the orange B-Net mesh and outward flexing of nearby
   * fiberglass posts while catching Rudolf, then snaps back with a damped spring rebound.
   * Zero CPU / vertex-buffer cost when idle.
   */
  public applyFenceStretch(stretch: FenceStretchState | null, dt: number): void {
    if (!this.bNetGeo || this.bNetBasePositions.length === 0) return;

    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    const isPushing = Boolean(stretch && stretch.active && stretch.amount > 0.01);

    if (isPushing && stretch) {
      const target = THREE.MathUtils.clamp(stretch.amount, 0, 1.65);
      // Cleanly clear previous zone if impact jumped to another side or far segment
      if (
        this.bNetDirty &&
        (this.activeSide !== stretch.side || Math.abs(this.activeCenterZ - stretch.z) > 12)
      ) {
        this.restoreBNetRestPose();
        this.currentStretch = 0;
        this.stretchVel = 0;
      }

      this.activeCenterX = stretch.x;
      this.activeCenterZ = stretch.z;
      this.activeSide = stretch.side;

      const prevStretch = this.currentStretch;
      const alpha = 1 - Math.exp(-safeDt * 24);
      this.currentStretch = THREE.MathUtils.lerp(this.currentStretch, target, alpha);
      if (safeDt > 1e-4) {
        this.stretchVel = (this.currentStretch - prevStretch) / safeDt;
      }
      this.rippleEnergy = Math.min(1, Math.max(this.rippleEnergy, target * 0.78));
      this.rippleTime += safeDt;
    } else if (
      this.bNetDirty ||
      Math.abs(this.currentStretch) > 0.004 ||
      Math.abs(this.stretchVel) > 0.01 ||
      this.rippleEnergy > 0.015
    ) {
      // Snappy damped spring oscillation + travelling 2D elastic ripple wave along the net
      const stiffness = 190;
      const damping = 9.5;
      const substeps = safeDt > 0.02 ? 2 : 1;
      const h = safeDt / substeps;
      for (let s = 0; s < substeps; s++) {
        const acc = -stiffness * this.currentStretch - damping * this.stretchVel;
        this.stretchVel += acc * h;
        this.currentStretch += this.stretchVel * h;
      }
      this.rippleTime += safeDt;
      this.rippleEnergy *= Math.exp(-safeDt * 3.2);
    } else {
      return;
    }

    if (
      !isPushing &&
      Math.abs(this.currentStretch) <= 0.004 &&
      Math.abs(this.stretchVel) <= 0.01 &&
      this.rippleEnergy <= 0.015
    ) {
      this.currentStretch = 0;
      this.stretchVel = 0;
      this.rippleEnergy = 0;
      if (this.bNetDirty) {
        this.restoreBNetRestPose();
      }
      return;
    }

    this.deformBNetAndPosts(this.currentStretch);
    this.bNetDirty = true;
  }

  private deformBNetAndPosts(stretchAmt: number): void {
    if (!this.bNetGeo) return;
    const posAttr = this.bNetGeo.getAttribute('position') as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    const base = this.bNetBasePositions;
    const sides = this.bNetVertSides;
    const rowFactors = this.bNetVertRowFactor;
    const vertCount = sides.length;

    const side = this.activeSide;
    const centerZ = this.activeCenterZ;
    const absStretch = Math.abs(stretchAmt);
    const halfPi = Math.PI * 0.5;
    const netRadius = 7.5;
    const rippleRadius = 15.0;
    const rEnergy = this.rippleEnergy;
    const rPhase = this.rippleTime * 14.5;

    for (let i = 0; i < vertCount; i++) {
      const idx = i * 3;
      const bx = base[idx];
      const by = base[idx + 1];
      const bz = base[idx + 2];

      if (sides[i] === side) {
        const dz = Math.abs(bz - centerZ);
        if (dz < rippleRadius) {
          const rf = rowFactors[i];
          let outDisp = 0;
          let dropDisp = 0;
          if (dz < netRadius) {
            const c = Math.cos((dz / netRadius) * halfPi);
            const bell = c * c;
            outDisp += stretchAmt * bell;
            dropDisp += absStretch * 0.14 * bell;
          }
          if (rEnergy > 0.015) {
            // Travelling damped transverse wave propagating outward along the B-Net fabric
            const wave = Math.sin(dz * 1.35 - rPhase) * Math.exp(-dz * 0.22) * rEnergy * 0.26;
            outDisp += wave;
            dropDisp += Math.abs(wave) * 0.18;
          }
          arr[idx] = bx + side * outDisp * rf;
          arr[idx + 1] = by - dropDisp * rf;
          arr[idx + 2] = bz;
          continue;
        }
      }

      arr[idx] = bx;
      arr[idx + 1] = by;
      arr[idx + 2] = bz;
    }
    posAttr.needsUpdate = true;

    this.updatePostFlex(this.bluePostInst, this.bluePostBase, stretchAmt);
    this.updatePostFlex(this.whitePostInst, this.whitePostBase, stretchAmt);
  }

  private updatePostFlex(
    inst: THREE.InstancedMesh | null,
    bases: FencePostBase[],
    stretchAmt: number,
  ): void {
    if (!inst || bases.length === 0) return;

    const side = this.activeSide;
    const centerZ = this.activeCenterZ;
    const halfPi = Math.PI * 0.5;
    const postRadius = 6.5;

    for (let i = 0; i < bases.length; i++) {
      const p = bases[i];
      let extraLean = 0;
      if (stretchAmt !== 0 && p.leanSide === side) {
        const dz = Math.abs(p.z - centerZ);
        if (dz < postRadius) {
          const c = Math.cos((dz / postRadius) * halfPi);
          const postBell = c * c;
          extraLean = stretchAmt * 0.24 * postBell;
        }
      }

      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(0, p.yaw, -p.leanSide * (0.115 + extraLean), 'YXZ');
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      inst.setMatrixAt(i, this.dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
  }

  private restoreBNetRestPose(): void {
    if (this.bNetGeo && this.bNetBasePositions.length > 0) {
      const posAttr = this.bNetGeo.getAttribute('position') as THREE.BufferAttribute;
      (posAttr.array as Float32Array).set(this.bNetBasePositions);
      posAttr.needsUpdate = true;
    }
    this.updatePostFlex(this.bluePostInst, this.bluePostBase, 0);
    this.updatePostFlex(this.whitePostInst, this.whitePostBase, 0);
    this.bNetDirty = false;
  }

  private createBNetCanvasTexture(): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.clearRect(0, 0, size, size);

    // Diamond lattice strands (crisp international safety orange)
    ctx.strokeStyle = '#ff6a00';
    ctx.lineWidth = 7;
    const step = 32;
    for (let offset = -size; offset <= size * 2; offset += step) {
      ctx.beginPath();
      ctx.moveTo(offset, 0);
      ctx.lineTo(offset + size, size);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(offset, size);
      ctx.lineTo(offset + size, 0);
      ctx.stroke();
    }

    // Subtle highlight core on mesh intersections
    ctx.strokeStyle = '#ff8c2e';
    ctx.lineWidth = 2.5;
    for (let offset = -size; offset <= size * 2; offset += step) {
      ctx.beginPath();
      ctx.moveTo(offset, 0);
      ctx.lineTo(offset + size, size);
      ctx.stroke();
    }

    // Reinforced solid top & bottom tension bands (classic World Cup B-Net)
    ctx.fillStyle = '#ff5200';
    ctx.fillRect(0, 0, size, 26);
    ctx.fillRect(0, size - 22, size, 22);

    // High-visibility white safety stripe along top tape
    ctx.fillStyle = '#fff5eb';
    ctx.fillRect(0, 9, size, 7);

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return this.trackTex(tex);
  }

  // =========================================================================
  // 3. FESTIVE WOODEN ALPINE START GATE HOUSE AT z = -3
  // =========================================================================

  private buildStartGateHouse(): void {
    const zGate = -3;
    const centerSample = this.surface.sampleSurface(0, zGate);
    const aheadSample = this.surface.sampleSurface(0, zGate + 8);
    const gx = centerSample.centerX;
    const gy = this.surface.sampleSurface(gx, zGate).height;
    const yaw = Math.atan2(aheadSample.centerX - gx, 8);

    const house = new THREE.Group();
    house.name = 'StartGateHouse';
    house.position.set(gx, gy, zGate);
    house.rotation.set(0, yaw, 0);
    this.group.add(house);

    // Materials
    const timberDarkMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x45291d, roughness: 0.82, metalness: 0.04 }),
    );
    const timberWarmMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x68442e, roughness: 0.78, metalness: 0.04 }),
    );
    const snowRoofMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xf0f6ff, roughness: 0.68, metalness: 0.02 }),
    );
    const metalDarkMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x262d36, roughness: 0.42, metalness: 0.76 }),
    );
    const stoneBaseMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x6f7680, roughness: 0.92, metalness: 0.04 }),
    );
    const startWinTex = getLeadedWindowTexture();
    const warmGlowMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        ...(startWinTex ? { map: startWinTex, emissiveMap: startWinTex } : {}),
        emissive: new THREE.Color(0xffb448),
        emissiveIntensity: 1.65,
        roughness: 0.22,
      }),
    );
    const pineGarlandMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x185c42, roughness: 0.86 }),
    );
    const shutterRedMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x9e1f28, roughness: 0.68 }),
    );
    const wandRedMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.35, metalness: 0.1 }),
    );
    const wandWhiteMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35, metalness: 0.05 }),
    );

    // Wide open A-frame start chute: inner clearance x in [-4.0, +4.0], height >= 4.2m
    // Ensures chase camera at z = -5 frames Rudolf heroically through the open portal!
    const pierX = 4.45;
    const houseDepth = 3.2;

    // --- 3A. Ashlar Brick Stone Plinths + Corner Quoins + Snow Coping ---
    const plinthGeo = this.trackGeo(new THREE.BoxGeometry(2.6, 3.2, houseDepth + 0.5));
    ensureBoxUVs(plinthGeo, 0.45, true);
    const quoinGeo = this.trackGeo(new THREE.BoxGeometry(0.46, 0.44, 0.46));
    ensureBoxUVs(quoinGeo, 0.45, true);
    for (const side of [-1, 1]) {
      const plinth = new THREE.Mesh(plinthGeo, stoneBaseMat);
      plinth.name = 'Brick_StartGatePlinth';
      plinth.position.set(side * (pierX + 0.85), -1.2, 0);
      plinth.receiveShadow = true;
      house.add(plinth);
      const copingSnow = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(2.75, 0.22, houseDepth + 0.65)),
        snowRoofMat,
      );
      copingSnow.name = 'Snow_StartGatePlinthCap';
      copingSnow.position.set(side * (pierX + 0.85), 0.44, 0);
      house.add(copingSnow);
      for (const qz of [-houseDepth * 0.5, houseDepth * 0.5]) {
        for (const qy of [0.85, 1.85, 2.85]) {
          const q = new THREE.Mesh(quoinGeo, stoneBaseMat);
          q.name = 'Brick_StartGateQuoin';
          q.position.set(side * (pierX + 2.08), qy, qz);
          house.add(q);
        }
      }
    }

    // --- 3B. Heavy Timber A-Frame Columns, Side Booth & Overhead Beams ---
    const colGeo = this.trackGeo(new THREE.BoxGeometry(0.42, 5.4, 0.42));
    for (const side of [-1, 1]) {
      for (const dz of [-1.25, 1.25]) {
        const col = new THREE.Mesh(colGeo, timberDarkMat);
        col.name = 'Wood_StartGateTimber';
        col.position.set(side * pierX, 2.7, dz);
        col.castShadow = true;
        col.receiveShadow = true;
        house.add(col);
      }

      // Flanking alpine timing / starter kiosk booth walls
      const boothWall = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(2.1, 3.6, houseDepth)),
        timberWarmMat,
      );
      boothWall.name = 'Wood_StartKioskCabin';
      boothWall.position.set(side * (pierX + 1.05), 2.15, 0);
      boothWall.castShadow = true;
      boothWall.receiveShadow = true;
      house.add(boothWall);

      // Warm leaded-glass starter kiosk window with shutters, snow sill & forged-iron lantern
      const win = new THREE.Mesh(
        this.trackGeo(new THREE.PlaneGeometry(1.35, 1.05)),
        warmGlowMat,
      );
      win.name = 'Glow_StartKioskWindow';
      win.position.set(side * (pierX - 0.04), 2.4, 0);
      win.rotation.y = side > 0 ? -Math.PI * 0.5 : Math.PI * 0.5;
      house.add(win);
      const winSill = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(0.28, 0.14, 1.56)),
        timberDarkMat,
      );
      winSill.position.set(side * (pierX - 0.1), 1.82, 0);
      const winSnow = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(0.26, 0.1, 1.5)),
        snowRoofMat,
      );
      winSnow.position.set(side * (pierX - 0.11), 1.94, 0);
      house.add(winSill, winSnow);
      for (const sz of [-0.84, 0.84]) {
        const sh = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.08, 1.08, 0.28)), shutterRedMat);
        sh.position.set(side * (pierX - 0.04), 2.4, sz);
        house.add(sh);
      }
      // Forged-iron chute sconce lantern facing start camera (-Z)
      const sArm = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.12, 0.12, 0.55)), metalDarkMat);
      sArm.position.set(side * (pierX - 0.18), 3.65, -1.56);
      const sCage = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.32, 0.44, 0.32)), warmGlowMat);
      sCage.position.set(side * (pierX - 0.18), 3.32, -1.78);
      const sCap = new THREE.Mesh(this.trackGeo(new THREE.ConeGeometry(0.32, 0.24, 6)), metalDarkMat);
      sCap.position.set(side * (pierX - 0.18), 3.64, -1.78);
      house.add(sArm, sCage, sCap);
      this.poolAt(house, sCage.position.x, -1.9, 2.2);

      // Diagonal timber corbel knee brace supporting upper gantry
      const brace = new THREE.Mesh(
        this.trackGeo(
          this.createStrutBetween(
            new THREE.Vector3(side * pierX, 3.65, 0),
            new THREE.Vector3(side * (pierX - 1.35), 5.05, 0),
            0.14,
          ),
        ),
        timberDarkMat,
      );
      brace.name = 'Wood_StartGateBrace';
      brace.castShadow = true;
      house.add(brace);
    }

    // Overhead main header beams
    const headerGeo = this.trackGeo(new THREE.BoxGeometry(pierX * 2 + 4.4, 0.46, 0.46));
    for (const dz of [-1.25, 1.25]) {
      const beam = new THREE.Mesh(headerGeo, timberDarkMat);
      beam.name = 'Wood_StartGateHeader';
      beam.position.set(0, 5.25, dz);
      beam.castShadow = true;
      house.add(beam);
    }
    // Festive evergreen garland with glowing fairy bulbs draped along front & back header beam (clear of countdown board!)
    for (const dz of [-1.52, 1.52]) {
      const gPts: THREE.Vector3[] = [];
      for (let k = -6; k <= 6; k++) {
        const u = k / 6;
        gPts.push(new THREE.Vector3(u * (pierX - 0.2), 5.02 - (1 - u * u) * 0.16, dz));
      }
      const gMesh = new THREE.Mesh(
        this.trackGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(gPts), 24, 0.11, 6, false)),
        pineGarlandMat,
      );
      house.add(gMesh);
      const bGeo = this.trackGeo(new THREE.SphereGeometry(0.075, 6, 5));
      for (let k = -5; k <= 5; k += 2) {
        const u = k / 6;
        const b = new THREE.Mesh(bGeo, warmGlowMat);
        b.position.set(u * (pierX - 0.2), 4.90 - (1 - u * u) * 0.16, dz + Math.sign(dz) * 0.11);
        house.add(b);
      }
    }

    // --- 3C. Steep A-Frame Timber Roof + Thick Pillowy Snow Blanket ---
    const roofSlopeLen = 7.4;
    const roofAngle = 0.56; // ~32 degrees classic Tyrolean gable pitch
    const ridgeY = 8.95;

    for (const side of [-1, 1]) {
      // Wooden roof deck slab
      const woodSlab = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(roofSlopeLen, 0.28, houseDepth + 1.35)),
        timberDarkMat,
      );
      woodSlab.name = 'Wood_StartGateRoof';
      woodSlab.position.set(
        side * Math.cos(roofAngle) * (roofSlopeLen * 0.48),
        ridgeY - Math.sin(roofAngle) * (roofSlopeLen * 0.48),
        0,
      );
      woodSlab.rotation.z = -side * roofAngle;
      woodSlab.castShadow = true;
      woodSlab.receiveShadow = true;
      house.add(woodSlab);

      // Thick contoured snow blanket on top of roof
      const snowSlab = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(roofSlopeLen + 0.25, 0.34, houseDepth + 1.55)),
        snowRoofMat,
      );
      snowSlab.name = 'Snow_StartGateRoof';
      snowSlab.position.set(
        side * Math.cos(roofAngle) * (roofSlopeLen * 0.48) + side * Math.sin(roofAngle) * 0.28,
        ridgeY - Math.sin(roofAngle) * (roofSlopeLen * 0.48) + Math.cos(roofAngle) * 0.28,
        0,
      );
      snowSlab.rotation.z = -side * roofAngle;
      snowSlab.receiveShadow = true;
      house.add(snowSlab);
    }

    // Rounded snow ridge cap along gable peak
    const ridgeCap = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.32, 0.32, houseDepth + 1.6, 8)),
      snowRoofMat,
    );
    ridgeCap.name = 'Snow_StartGateRidge';
    ridgeCap.rotation.x = Math.PI / 2;
    ridgeCap.position.set(0, ridgeY + 0.22, 0);
    house.add(ridgeCap);

    // Gable timber truss infill (front & back peak triangles above y = 5.4m)
    const gableShape = new THREE.Shape();
    gableShape.moveTo(-5.8, 0);
    gableShape.lineTo(5.8, 0);
    gableShape.lineTo(0, 3.55);
    gableShape.closePath();
    const gableGeo = this.trackGeo(new THREE.ExtrudeGeometry(gableShape, { depth: 0.28, bevelEnabled: false }));
    gableGeo.translate(0, 5.25, -0.14);
    for (const dz of [-1.25, 1.25]) {
      const gable = new THREE.Mesh(gableGeo, timberWarmMat);
      gable.name = 'Wood_StartGateGable';
      gable.position.z = dz;
      gable.castShadow = true;
      house.add(gable);
    }

    // --- 3D. Sponsor-Free Festive Banner ("ALPINE EXPRESS · RUDOLF CUP") ---
    const bannerTex = this.createStartBannerTexture();
    const bannerMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        ...(bannerTex ? { map: bannerTex } : {}),
        emissive: new THREE.Color(0x3a1010),
        emissiveIntensity: 0.25,
        roughness: 0.45,
        metalness: 0.05,
      }),
    );
    const bannerGeo = this.trackGeo(new THREE.PlaneGeometry(8.2, 1.48));
    // Mount on BOTH -Z (visible to start camera!) and +Z (downhill side)
    const bannerBack = new THREE.Mesh(bannerGeo, bannerMat);
    bannerBack.name = 'Banner_StartGateBack';
    bannerBack.position.set(0, 5.55, -1.52);
    bannerBack.rotation.y = Math.PI;
    house.add(bannerBack);

    const bannerFront = new THREE.Mesh(bannerGeo, bannerMat);
    bannerFront.name = 'Banner_StartGateFront';
    bannerFront.position.set(0, 5.55, 1.52);
    house.add(bannerFront);

    // --- 3E. Racing Countdown Display Board (cleanly centered below header garland) ---
    const boardHousing = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(3.4, 0.84, 0.34)),
      metalDarkMat,
    );
    boardHousing.name = 'Metal_CountdownHousing';
    boardHousing.position.set(0, 4.28, -1.36);
    boardHousing.castShadow = true;
    house.add(boardHousing);

    const countdownTex = this.createCountdownBoardTexture();
    const countdownMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        ...(countdownTex ? { map: countdownTex, emissiveMap: countdownTex } : {}),
        emissive: new THREE.Color(0xffaa33),
        emissiveIntensity: 1.5,
        roughness: 0.25,
      }),
    );
    const displayPlaneGeo = this.trackGeo(new THREE.PlaneGeometry(3.15, 0.66));
    const displayBack = new THREE.Mesh(displayPlaneGeo, countdownMat);
    displayBack.name = 'Display_CountdownBack';
    displayBack.position.set(0, 4.28, -1.55);
    displayBack.rotation.y = Math.PI;
    house.add(displayBack);

    const displayFront = new THREE.Mesh(displayPlaneGeo, countdownMat);
    displayFront.name = 'Display_CountdownFront';
    displayFront.position.set(0, 4.28, -1.17);
    house.add(displayFront);

    // 3 glowing race start indicator lamps beneath countdown board (housed in dark bezels + mounts)
    const lampColors = [0xff3b30, 0xffb703, 0x22c55e];
    const lampGeo = this.trackGeo(new THREE.SphereGeometry(0.105, 14, 10));
    const bezelGeo = this.trackGeo(new THREE.CylinderGeometry(0.145, 0.145, 0.14, 16));
    bezelGeo.rotateX(Math.PI / 2);
    const lampMountGeo = this.trackGeo(new THREE.BoxGeometry(0.06, 0.20, 0.08));
    for (let i = 0; i < lampColors.length; i++) {
      const lx = (i - 1) * 0.42;
      const strut = new THREE.Mesh(lampMountGeo, metalDarkMat);
      strut.position.set(lx, 3.88, -1.36);
      house.add(strut);

      const bezel = new THREE.Mesh(bezelGeo, metalDarkMat);
      bezel.position.set(lx, 3.74, -1.36);
      house.add(bezel);

      const lampMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: lampColors[i],
          emissive: new THREE.Color(lampColors[i]),
          emissiveIntensity: 1.85,
          roughness: 0.2,
        }),
      );
      this.startPulseMats.push(lampMat);
      const lamp = new THREE.Mesh(lampGeo, lampMat);
      lamp.name = `Glow_CountdownLamp_${i}`;
      lamp.position.set(lx, 3.74, -1.42);
      house.add(lamp);
    }

    // --- 3F. Authentic Red-and-White Start Wand Gate ---
    // Positioned at z = +2.45m local (approx z = -0.55m world, framing Rudolf's start line!)
    const wandZ = 2.45;
    const wandPostGeo = this.trackGeo(new THREE.BoxGeometry(0.16, 1.25, 0.18));
    const wandBaseGeo = this.trackGeo(new THREE.BoxGeometry(0.32, 0.06, 0.32));
    const wandCapGeo = this.trackGeo(new THREE.BoxGeometry(0.20, 0.05, 0.22));
    const wandHingeGeo = this.trackGeo(new THREE.CylinderGeometry(0.055, 0.055, 0.14, 12));
    const wandSegGeo = this.trackGeo(new THREE.CylinderGeometry(0.026, 0.026, 0.24, 10));
    wandSegGeo.rotateZ(Math.PI / 2);

    for (const side of [-1, 1]) {
      const base = new THREE.Mesh(wandBaseGeo, metalDarkMat);
      base.position.set(side * 1.48, 0.03, wandZ);
      base.receiveShadow = true;
      house.add(base);

      const post = new THREE.Mesh(wandPostGeo, metalDarkMat);
      post.name = 'Metal_StartWandPost';
      post.position.set(side * 1.48, 0.625, wandZ);
      post.castShadow = true;
      house.add(post);

      const cap = new THREE.Mesh(wandCapGeo, metalDarkMat);
      cap.position.set(side * 1.48, 1.27, wandZ);
      house.add(cap);

      const hinge = new THREE.Mesh(wandHingeGeo, metalDarkMat);
      hinge.position.set(side * 1.38, 0.86, wandZ);
      house.add(hinge);

      // Hinged striped red-and-white wand bar angling gently inward & open so Rudolf has clear chute
      const wandArm = new THREE.Group();
      wandArm.name = 'Paint_StartWandBar';
      wandArm.position.set(side * 1.36, 0.86, wandZ);
      wandArm.rotation.y = side * 0.58; // Angled forward toward downhill start!
      for (let s = 0; s < 4; s++) {
        const seg = new THREE.Mesh(wandSegGeo, s % 2 === 0 ? wandRedMat : wandWhiteMat);
        seg.position.set(-side * (0.14 + s * 0.24), 0, 0);
        wandArm.add(seg);
      }
      house.add(wandArm);
    }

    // --- 3G. Warm Hanging Alpine Lanterns (open iron cage + glowing glass + warm ground pool) ---
    const lanternCapGeo = this.trackGeo(new THREE.ConeGeometry(0.28, 0.2, 6));
    const lanternRimGeo = this.trackGeo(new THREE.TorusGeometry(0.19, 0.018, 6, 6));
    const lanternBotRimGeo = this.trackGeo(new THREE.TorusGeometry(0.15, 0.016, 6, 6));
    const lanternStrutGeo = this.trackGeo(new THREE.CylinderGeometry(0.013, 0.013, 0.42, 6));
    const lanternCoreGeo = this.trackGeo(new THREE.CylinderGeometry(0.17, 0.135, 0.38, 6));
    const chainGeo = this.trackGeo(new THREE.CylinderGeometry(0.022, 0.022, 1.35, 6));
    const litLanternMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffe49e,
        emissive: new THREE.Color(0xffb84d),
        emissiveIntensity: 2.6,
        roughness: 0.22,
      }),
    );

    for (const side of [-1, 1]) {
      for (const dz of [-1.25, 1.25]) {
        const lantern = new THREE.Group();
        lantern.name = 'StartGateLantern';
        lantern.position.set(side * 3.85, 3.65, dz);

        const chain = new THREE.Mesh(chainGeo, metalDarkMat);
        chain.name = 'Metal_LanternChain';
        chain.position.y = 0.88;
        lantern.add(chain);

        const cap = new THREE.Mesh(lanternCapGeo, metalDarkMat);
        cap.name = 'Metal_LanternFrame';
        cap.position.y = 0.24;
        lantern.add(cap);

        const topRim = new THREE.Mesh(lanternRimGeo, metalDarkMat);
        topRim.rotation.x = Math.PI / 2;
        topRim.position.y = 0.18;
        lantern.add(topRim);

        const botRim = new THREE.Mesh(lanternBotRimGeo, metalDarkMat);
        botRim.rotation.x = Math.PI / 2;
        botRim.position.y = -0.19;
        lantern.add(botRim);

        for (let m = 0; m < 6; m++) {
          const ang = (m / 6) * Math.PI * 2;
          const strut = new THREE.Mesh(lanternStrutGeo, metalDarkMat);
          strut.position.set(Math.cos(ang) * 0.17, 0, Math.sin(ang) * 0.17);
          strut.rotation.z = -Math.cos(ang) * 0.09;
          strut.rotation.x = Math.sin(ang) * 0.09;
          lantern.add(strut);
        }

        const core = new THREE.Mesh(lanternCoreGeo, litLanternMat);
        core.name = 'Glow_StartLantern';
        lantern.add(core);

        house.add(lantern);
        this.poolAt(house, lantern.position.x, dz, 3.1);
      }
    }
  }

  private createStartBannerTexture(): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const w = 1024;
    const h = 256;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Deep Alpine Crimson gradient backdrop
    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, '#7f1219');
    grad.addColorStop(0.5, '#b91c1c');
    grad.addColorStop(1, '#7f1219');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Classic alpine navy & gold top/bottom trim ribbons
    ctx.fillStyle = '#0f2544';
    ctx.fillRect(0, 0, w, 26);
    ctx.fillRect(0, h - 26, w, 26);

    ctx.fillStyle = '#f5c542';
    ctx.fillRect(0, 26, w, 8);
    ctx.fillRect(0, h - 34, w, 8);

    // Flanking Swiss-inspired mountain peak crests
    const drawPeakEmblem = (cx: number) => {
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.moveTo(cx - 54, 178);
      ctx.lineTo(cx - 10, 74);
      ctx.lineTo(cx + 12, 118);
      ctx.lineTo(cx + 30, 88);
      ctx.lineTo(cx + 62, 178);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#f5c542';
      ctx.beginPath();
      ctx.arc(cx - 10, 62, 7, 0, Math.PI * 2);
      ctx.fill();
    };
    drawPeakEmblem(115);
    drawPeakEmblem(w - 115);

    // Main title & subtitle typography
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.fillStyle = '#fde68a';
    ctx.font = 'bold 34px system-ui, -apple-system, sans-serif';
    ctx.fillText('★  RUDOLF CUP  ★', w / 2, 74);

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 72px system-ui, -apple-system, sans-serif';
    ctx.fillText('ALPINE EXPRESS', w / 2, 146);

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '600 22px system-ui, -apple-system, sans-serif';
    ctx.fillText(this.track.name.toUpperCase(), w / 2, 204);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return this.trackTex(tex);
  }

  private createCountdownBoardTexture(): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const w = 512;
    const h = 128;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#0c1118';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 6;
    ctx.strokeRect(4, 4, w - 8, h - 8);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f59e0b';
    ctx.font = 'bold 28px monospace';
    ctx.fillText('START', 28, 44);

    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 20px monospace';
    ctx.fillText(this.track.difficulty.toUpperCase(), 28, 86);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#ff6b35';
    ctx.font = '900 62px monospace';
    ctx.fillText('00:00.00', w - 26, 66);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return this.trackTex(tex);
  }

  // =========================================================================
  // 4. COZY MOUNTAIN HUTS (BERGHUETTE / ALM) + RISING CHIMNEY SMOKE
  // =========================================================================

  private poolAt(building: THREE.Object3D, localX: number, localZ: number, radius: number): void {
    building.updateMatrix();
    const { x, z } = new THREE.Vector3(localX, 0, localZ).applyMatrix4(building.matrix);
    const { height, normal } = this.surface.sampleSurface(x, z);
    this.poolLocations.push({ x, y: height + 0.055, z, normal, radius });
  }

  private buildMountainHuts(liftTowers: LiftTowerPoint[], rand: () => number): void {
    // Shared materials across all 3 alpine cabins
    const logWallMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x523323, roughness: 0.85, metalness: 0.03 }),
    );
    const darkTimberMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x33201a, roughness: 0.86, metalness: 0.04 }),
    );
    const stoneMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x676f7a, roughness: 0.93, metalness: 0.04 }),
    );
    const snowRoofMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xf1f7ff, roughness: 0.66, metalness: 0.02 }),
    );
    const shutterMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x991b1b, roughness: 0.65, metalness: 0.04 }),
    );
    const hutWinTex = getLeadedWindowTexture();
    const windowGlowMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        ...(hutWinTex ? { map: hutWinTex, emissiveMap: hutWinTex } : {}),
        emissive: new THREE.Color(0xffaa38),
        emissiveIntensity: 1.65,
        roughness: 0.22,
      }),
    );
    const pineMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x175a3e, roughness: 0.86 }));
    const ironMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x22262e, roughness: 0.42, metalness: 0.78 }));
    const skiAccentMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xd92638, roughness: 0.35, metalness: 0.15 }));

    // 4 picturesque slope-side Alpine chalet lodges showcasing ALL 4 reference styles on every standard track!
    const hutPlans = [
      { progress: 0.18, side: -1, offset: 16.5, style: 'Chalet_Courchevel', chimney: new THREE.Vector3(-2.2, 10.0, -1.4) },
      { progress: 0.42, side: 1, offset: 22.0, style: 'Chalet_Savoyard', chimney: new THREE.Vector3(1.2, 10.8, -1.6) },
      { progress: 0.66, side: -1, offset: 17.5, style: 'Chalet_Fachwerk', chimney: new THREE.Vector3(2.1, 10.8, -1.5) },
      { progress: 0.85, side: 1, offset: 23.0, style: 'Chalet_Panoramic', chimney: new THREE.Vector3(-3.2, 10.8, -2.0) },
    ] as const;

    const chimneyOrigins: THREE.Vector3[] = [];

    for (let hIdx = 0; hIdx < hutPlans.length; hIdx++) {
      const plan = hutPlans[hIdx];
      const z = this.track.length * plan.progress;
      const center = this.surface.sampleSurface(0, z);
      let side: number = plan.side;
      let offset: number = plan.offset;
      let x = center.centerX + side * (center.trackHalfWidth + offset);

      // Keep clear of lift towers on the right side
      if (side === 1) {
        const tooCloseToLift = liftTowers.some((tw) => Math.hypot(tw.x - x, tw.z - z) < 10.5);
        if (tooCloseToLift) {
          offset = Math.min(26.0, offset + 3.0);
          x = center.centerX + side * (center.trackHalfWidth + offset);
          const stillClose = liftTowers.some((tw) => Math.hypot(tw.x - x, tw.z - z) < 9.5);
          if (stillClose) {
            side = -1;
            x = center.centerX + side * (center.trackHalfWidth + 18.0);
          }
        }
      }

      const groundY = this.surface.sampleSurface(x, z).height;

      const glbTpl = this.chaletsRoot?.getObjectByName(plan.style) ?? null;
      if (glbTpl) {
        const lodge = glbTpl.clone(true);
        lodge.name = `MountainHut_${plan.style}_${hIdx}`;
        lodge.position.set(x, groundY - 0.35, z);
        const facePisteYaw = side === -1 ? Math.PI * 0.62 : -Math.PI * 0.62;
        lodge.rotation.y = facePisteYaw + (rand() - 0.5) * 0.16;
        const sc = 0.96 + rand() * 0.12;
        lodge.scale.setScalar(sc);
        lodge.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            const name = (obj.name || '').toLowerCase();
            const isGlass = name.includes('glass');
            const isSnow = name.includes('snow');
            const isGlow = name.includes('glow') || name.includes('bulb') || name.includes('window');
            obj.castShadow = !isGlass && !isSnow && !isGlow;
            obj.receiveShadow = !isGlow;
          }
        });
        this.group.add(lodge);
        this.culledProps.push({ root: lodge, z });
        lodge.updateMatrixWorld(true);
        const pots = lodge.getObjectByName(plan.style + '__PotClay');
        if (pots) {
          const bounds = new THREE.Box3().setFromObject(pots);
          const vent = bounds.getCenter(new THREE.Vector3());
          vent.y = bounds.max.y + 0.24;
          chimneyOrigins.push(vent);
        } else {
          chimneyOrigins.push(plan.chimney.clone().applyMatrix4(lodge.matrixWorld));
        }
        for (const sx of [-2.7, 2.7]) this.poolAt(lodge, sx, plan.style === 'Chalet_Savoyard' && sx < 0 ? 6 : 4.85, 3.1);

        this.structureColliders.push({
          id: `${this.track.id}-mountain-hut-${hIdx}`,
          kind: 'rock',
          x,
          y: groundY,
          z,
          radius: 5.2,
          height: 8.5,
        });
        continue;
      }

      this.structureColliders.push({
        id: `${this.track.id}-mountain-hut-${hIdx}`,
        kind: 'rock',
        x,
        y: groundY,
        z,
        radius: 4.1,
        height: 6.5,
      });

      const hut = new THREE.Group();
      hut.name = `MountainHut_${hIdx}`;
      hut.position.set(x, groundY, z);
      // Angle front porch & glowing windows diagonally toward oncoming skiers
      const facePisteYaw = side === -1 ? Math.PI * 0.65 : -Math.PI * 0.65;
      hut.rotation.y = facePisteYaw + (rand() - 0.5) * 0.22;

      const scale = 0.96 + rand() * 0.14;
      hut.scale.setScalar(scale);

      // 4A. Ashlar brick stone foundation plinth + corner stone quoins (anchors solidly on steep mountain slopes)
      const foundationGeo = this.trackGeo(new THREE.BoxGeometry(7.8, 3.8, 6.4));
      ensureBoxUVs(foundationGeo, 0.48, true);
      const foundation = new THREE.Mesh(foundationGeo, stoneMat);
      foundation.name = 'Brick_HutFoundation';
      foundation.position.set(0, -1.25, 0);
      foundation.castShadow = true;
      foundation.receiveShadow = true;
      hut.add(foundation);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          for (const qy of [0.85, 1.85, 2.85]) {
            const quoin = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.42, 0.46, 0.42)), stoneMat);
            quoin.name = 'Brick_HutQuoin';
            quoin.position.set(sx * 3.68, qy, sz * 2.88);
            hut.add(quoin);
          }
        }
      }

      // 4B. Main timber log cabin body
      const walls = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(7.4, 3.5, 5.8)),
        logWallMat,
      );
      walls.name = 'Wood_HutWall';
      walls.position.set(0, 2.35, 0);
      walls.castShadow = true;
      walls.receiveShadow = true;
      hut.add(walls);

      // Notched projecting corner log ends for authentic Berghuette silhouette
      const cornerParts: THREE.BufferGeometry[] = [];
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          for (let row = 0; row < 5; row++) {
            const ly = 1.0 + row * 0.64;
            const stubX = new THREE.CylinderGeometry(0.14, 0.14, 0.72, 6);
            stubX.rotateZ(Math.PI / 2);
            stubX.translate(sx * 3.72, ly, sz * 2.74);
            cornerParts.push(stubX);

            const stubZ = new THREE.CylinderGeometry(0.14, 0.14, 0.72, 6);
            stubZ.rotateX(Math.PI / 2);
            stubZ.translate(sx * 3.54, ly, sz * 2.94);
            cornerParts.push(stubZ);
          }
        }
      }
      const cornersMesh = new THREE.Mesh(
        this.trackGeo(mergePartGeometries(cornerParts)),
        darkTimberMat,
      );
      cornersMesh.name = 'Wood_HutCornerLogs';
      cornersMesh.castShadow = true;
      hut.add(cornersMesh);

      // Gable timber end triangles
      const gableShape = new THREE.Shape();
      gableShape.moveTo(-3.7, 0);
      gableShape.lineTo(3.7, 0);
      gableShape.lineTo(0, 2.65);
      gableShape.closePath();
      const gableGeo = this.trackGeo(
        new THREE.ExtrudeGeometry(gableShape, { depth: 5.8, bevelEnabled: false }),
      );
      gableGeo.translate(0, 4.1, -2.9);
      const gableMesh = new THREE.Mesh(gableGeo, logWallMat);
      gableMesh.name = 'Wood_HutGable';
      gableMesh.castShadow = true;
      hut.add(gableMesh);

      // 4C. Steep Overhanging Pitched Roof + Thick Snow Blanket
      const roofLen = 5.35;
      const roofPitch = 0.61; // ~35 degrees
      const ridgeY = 6.82;
      const roofDepth = 7.7;

      for (const rs of [-1, 1]) {
        const woodSlope = new THREE.Mesh(
          this.trackGeo(new THREE.BoxGeometry(roofLen, 0.24, roofDepth)),
          darkTimberMat,
        );
        woodSlope.name = 'Wood_HutRoofEaves';
        woodSlope.position.set(
          rs * Math.cos(roofPitch) * (roofLen * 0.48),
          ridgeY - Math.sin(roofPitch) * (roofLen * 0.48),
          0.25,
        );
        woodSlope.rotation.z = -rs * roofPitch;
        woodSlope.castShadow = true;
        woodSlope.receiveShadow = true;
        hut.add(woodSlope);

        const snowSlope = new THREE.Mesh(
          this.trackGeo(new THREE.BoxGeometry(roofLen + 0.22, 0.36, roofDepth + 0.22)),
          snowRoofMat,
        );
        snowSlope.name = 'Snow_HutRoof';
        snowSlope.position.set(
          rs * Math.cos(roofPitch) * (roofLen * 0.48) + rs * Math.sin(roofPitch) * 0.28,
          ridgeY - Math.sin(roofPitch) * (roofLen * 0.48) + Math.cos(roofPitch) * 0.28,
          0.25,
        );
        snowSlope.rotation.z = -rs * roofPitch;
        snowSlope.receiveShadow = true;
        hut.add(snowSlope);
      }

      const snowRidge = new THREE.Mesh(
        this.trackGeo(new THREE.CylinderGeometry(0.3, 0.3, roofDepth + 0.24, 8)),
        snowRoofMat,
      );
      snowRidge.name = 'Snow_HutRidge';
      snowRidge.rotation.x = Math.PI / 2;
      snowRidge.position.set(0, ridgeY + 0.25, 0.25);
      hut.add(snowRidge);

      // 4D. Front Porch Deck, Railings, Upper Balcony Garland, Crossed Skis & Stacked Firewood
      const porchParts: THREE.BufferGeometry[] = [];
      const deckGeo = new THREE.BoxGeometry(7.2, 0.24, 1.85);
      deckGeo.translate(0, 0.72, 3.72);
      porchParts.push(deckGeo);

      const railGeo = new THREE.BoxGeometry(7.2, 0.14, 0.14);
      railGeo.translate(0, 1.65, 4.55);
      porchParts.push(railGeo);

      for (const px of [-3.35, -1.25, 1.25, 3.35]) {
        const pPost = new THREE.BoxGeometry(0.18, 3.4, 0.18);
        pPost.translate(px, 2.4, 4.5);
        porchParts.push(pPost);
      }

      const doorGeo = new THREE.BoxGeometry(1.15, 2.15, 0.16);
      doorGeo.translate(0, 1.85, 2.9);
      porchParts.push(doorGeo);

      // Upper gable balcony + exposed rafter tails
      const balDeck = new THREE.BoxGeometry(3.8, 0.18, 1.15);
      balDeck.translate(0, 4.25, 3.42);
      porchParts.push(balDeck);
      const balRail = new THREE.BoxGeometry(3.8, 0.12, 0.12);
      balRail.translate(0, 5.05, 3.94);
      porchParts.push(balRail);
      for (const bx of [-1.7, -0.85, 0, 0.85, 1.7]) {
        const bPost = new THREE.BoxGeometry(0.1, 0.78, 0.1);
        bPost.translate(bx, 4.65, 3.94);
        porchParts.push(bPost);
      }
      for (const rx of [-2.8, -1.4, 1.4, 2.8]) {
        const raf = new THREE.BoxGeometry(0.16, 0.2, 0.65);
        raf.translate(rx, 4.22, 3.92);
        porchParts.push(raf);
      }

      const porchMesh = new THREE.Mesh(
        this.trackGeo(mergePartGeometries(porchParts)),
        darkTimberMat,
      );
      porchMesh.name = 'Wood_HutPorch';
      porchMesh.castShadow = true;
      porchMesh.receiveShadow = true;
      hut.add(porchMesh);

      // Festive pine garland on upper balcony rail + glowing bulbs
      const balGarl = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(3.7, 0.22, 0.22)), pineMat);
      balGarl.position.set(0, 5.02, 4.02);
      hut.add(balGarl);
      // Pair of crossed wooden Alpine skis leaning casually beside porch door
      for (const skDir of [-1, 1]) {
        const ski = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.11, 1.95, 0.04)), skiAccentMat);
        ski.position.set(-1.12, 1.72, 3.22);
        ski.rotation.set(-0.22, 0, skDir * 0.22);
        hut.add(ski);
      }

      // Cozy stacked firewood pile beside the cabin
      const firewood = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(1.75, 0.95, 0.65)),
        logWallMat,
      );
      firewood.name = 'Wood_FirewoodPile';
      firewood.position.set(2.2, 1.25, 3.25);
      hut.add(firewood);

      // 4E. Leaded-Glass Warm Amber Windows + Shutters + Snowy Flowerboxes + Forged Porch Lantern
      const frameParts: THREE.BufferGeometry[] = [];
      const shutterParts: THREE.BufferGeometry[] = [];

      const windowSpecs: Array<[number, number, number, number]> = [
        [-1.85, 2.55, 2.92, 0],
        [1.85, 2.55, 2.92, 0],
        [0, 4.95, 2.92, 0],
        [3.72, 2.55, 0.35, Math.PI / 2],
        [-3.72, 2.55, 0.35, -Math.PI / 2],
      ];

      const paneGeo = this.trackGeo(new THREE.PlaneGeometry(1.22, 1.12));
      for (const [wx, wy, wz, rotY] of windowSpecs) {
        const xform = new THREE.Matrix4().compose(
          new THREE.Vector3(wx, wy, wz),
          new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY),
          new THREE.Vector3(1, 1, 1),
        );

        const f = new THREE.BoxGeometry(1.42, 1.32, 0.1);
        f.applyMatrix4(xform);
        frameParts.push(f);

        const fBox = new THREE.BoxGeometry(1.44, 0.22, 0.24);
        fBox.translate(0, -0.66, 0.12);
        fBox.applyMatrix4(xform);
        frameParts.push(fBox);

        const pane = new THREE.Mesh(paneGeo, windowGlowMat);
        pane.position.set(wx, wy, wz);
        pane.rotation.y = rotY;
        pane.translateZ(0.08);
        hut.add(pane);

        const pineBox = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(1.3, 0.16, 0.18)), pineMat);
        pineBox.position.set(wx, wy - 0.52, wz);
        pineBox.rotation.y = rotY;
        pineBox.translateZ(0.14);
        hut.add(pineBox);

        const snowSill = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(1.48, 0.1, 0.22)), snowRoofMat);
        snowSill.position.set(wx, wy - 0.44, wz);
        snowSill.rotation.y = rotY;
        snowSill.translateZ(0.15);
        hut.add(snowSill);

        for (const ss of [-1, 1]) {
          const sh = new THREE.BoxGeometry(0.36, 1.18, 0.12);
          sh.translate(ss * 0.88, 0, 0.05);
          sh.applyMatrix4(xform);
          shutterParts.push(sh);
        }
      }

      // Forged wrought-iron porch lantern beside front door
      const lArm = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.08, 0.08, 0.42)), ironMat);
      lArm.position.set(0.85, 3.28, 3.06);
      const lBody = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.16, 0.12, 0.34, 6)), windowGlowMat);
      lBody.position.set(0.85, 3.04, 3.22);
      const lCap = new THREE.Mesh(this.trackGeo(new THREE.ConeGeometry(0.22, 0.16, 6)), ironMat);
      lCap.position.set(0.85, 3.26, 3.22);
      hut.add(lArm, lBody, lCap);

      const framesMesh = new THREE.Mesh(
        this.trackGeo(mergePartGeometries(frameParts)),
        darkTimberMat,
      );
      framesMesh.name = 'Wood_HutWindowFrame';
      hut.add(framesMesh);

      const shuttersMesh = new THREE.Mesh(
        this.trackGeo(mergePartGeometries(shutterParts)),
        shutterMat,
      );
      shuttersMesh.name = 'Wood_HutShutter';
      hut.add(shuttersMesh);

      // 4F. Tapered Ashlar Brick Chimney with stepped crown rising cleanly above roof slope
      const chimneyGeo = this.trackGeo(new THREE.BoxGeometry(0.95, 3.2, 0.95));
      ensureBoxUVs(chimneyGeo, 0.55, true);
      const chimney = new THREE.Mesh(chimneyGeo, stoneMat);
      chimney.name = 'Brick_HutChimney';
      chimney.position.set(-1.55, 6.35, -0.75);
      chimney.castShadow = true;
      hut.add(chimney);

      const chimneyCrown = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(1.22, 0.24, 1.22)),
        stoneMat,
      );
      chimneyCrown.name = 'Brick_HutChimneyCrown';
      chimneyCrown.position.set(-1.55, 7.88, -0.75);
      hut.add(chimneyCrown);

      const chimneyCap = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(1.24, 0.18, 1.24)),
        snowRoofMat,
      );
      chimneyCap.name = 'Snow_HutChimneyCap';
      chimneyCap.position.set(-1.55, 8.08, -0.75);
      hut.add(chimneyCap);

      this.group.add(hut);
      this.culledProps.push({ root: hut, z });

      // Compute exact world-space chimney mouth for rising smoke wisps
      hut.updateMatrixWorld(true);
      const worldMouth = new THREE.Vector3(-1.55, 8.15, -0.75).applyMatrix4(hut.matrixWorld);
      chimneyOrigins.push(worldMouth);
      for (const sx of [-2, 1.5]) this.poolAt(hut, sx, 3.55, 2.85);
    }

    this.smokeMesh = new ChimneySmoke(chimneyOrigins);
    this.lightPools = new LightPools(this.poolLocations);
    this.poolLocations.length = 0;
    this.group.add(this.smokeMesh, this.lightPools);
    // Keep the existing seeded forest layout after moving puff animation to the GPU.
    for (let i = 0; i < chimneyOrigins.length * 10 * 6; i++) rand();
  }

  // =========================================================================
  // 5. NATURAL FOREST-EDGE DETAIL (InstancedMesh)
  // =========================================================================

  private buildForestEdgeDetails(rand: () => number): void {
    this.buildFallenLogsAndStumps(rand);
    this.buildTrailSignposts(rand);
    this.buildSteepGraniteOutcrops(rand);
  }

  private buildFallenLogsAndStumps(rand: () => number): void {
    const logTransforms: Array<{
      x: number;
      y: number;
      z: number;
      normal: THREE.Vector3;
      yaw: number;
      scale: number;
    }> = [];
    const stumpTransforms: Array<{
      x: number;
      y: number;
      z: number;
      yaw: number;
      scaleXZ: number;
      scaleY: number;
    }> = [];

    const zStart = 35;
    const zEnd = this.track.length - 35;

    // Scatter fallen pine logs along both treelines
    const logCountTarget = 52;
    for (let i = 0; i < logCountTarget; i++) {
      const z = THREE.MathUtils.lerp(zStart, zEnd, (i + rand() * 0.8) / logCountTarget);
      const side = i % 2 === 0 ? -1 : 1;
      const c = this.surface.sampleSurface(0, z);
      const offset = c.trackHalfWidth + 3.8 + rand() * 10.5;
      const x = c.centerX + side * offset;

      if (this.isNearObstacle(x, z, 2.2)) continue;
      const s = this.surface.sampleSurface(x, z);
      logTransforms.push({
        x,
        y: s.height,
        z,
        normal: new THREE.Vector3(s.normal.x, s.normal.y, s.normal.z).normalize(),
        yaw: rand() * Math.PI * 2,
        scale: 0.78 + rand() * 0.65,
      });
    }

    // Scatter snow-capped tree stumps along both treelines
    const stumpCountTarget = 64;
    for (let i = 0; i < stumpCountTarget; i++) {
      const z = THREE.MathUtils.lerp(zStart, zEnd, (i + rand() * 0.85) / stumpCountTarget);
      const side = rand() < 0.5 ? -1 : 1;
      const c = this.surface.sampleSurface(0, z);
      const offset = c.trackHalfWidth + 3.2 + rand() * 11.5;
      const x = c.centerX + side * offset;

      if (this.isNearObstacle(x, z, 1.6)) continue;
      const s = this.surface.sampleSurface(x, z);
      stumpTransforms.push({
        x,
        y: s.height - 0.12,
        z,
        yaw: rand() * Math.PI * 2,
        scaleXZ: 0.75 + rand() * 0.65,
        scaleY: 0.7 + rand() * 0.75,
      });
    }

    const barkMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x4b3321, roughness: 0.92, metalness: 0.02 }),
    );
    const snowMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xf0f6ff, roughness: 0.7, metalness: 0.02 }),
    );

    const upVec = new THREE.Vector3(0, 1, 0);
    const alignQuat = new THREE.Quaternion();
    const yawQuat = new THREE.Quaternion();
    const dummy = new THREE.Object3D();

    // --- Fallen Pine Logs (bark + top snow blanket) ---
    if (logTransforms.length > 0) {
      const trunk = new THREE.CylinderGeometry(0.24, 0.34, 4.2, 7);
      trunk.rotateZ(Math.PI / 2);
      trunk.translate(0, 0.22, 0);

      const branchStub = new THREE.CylinderGeometry(0.08, 0.13, 0.95, 5);
      branchStub.rotateZ(-0.55);
      branchStub.translate(0.75, 0.52, 0.16);

      const logGeo = this.trackGeo(mergePartGeometries([trunk, branchStub]));

      const logSnowGeo = this.trackGeo(
        new THREE.CylinderGeometry(0.22, 0.28, 3.7, 7, 1, false, 0, Math.PI),
      );
      logSnowGeo.rotateZ(Math.PI / 2);
      logSnowGeo.rotateX(-Math.PI / 2);
      logSnowGeo.scale(1.0, 0.48, 0.92);
      logSnowGeo.translate(0, 0.42, 0);

      const logInst = new THREE.InstancedMesh(logGeo, barkMat, logTransforms.length);
      logInst.name = 'Wood_FallenLog';
      logInst.castShadow = true;
      logInst.receiveShadow = true;
      logInst.frustumCulled = false;

      const logSnowInst = new THREE.InstancedMesh(logSnowGeo, snowMat, logTransforms.length);
      logSnowInst.name = 'Snow_FallenLogCap';
      logSnowInst.receiveShadow = true;
      logSnowInst.frustumCulled = false;

      for (let i = 0; i < logTransforms.length; i++) {
        const l = logTransforms[i];
        alignQuat.setFromUnitVectors(upVec, l.normal);
        yawQuat.setFromAxisAngle(upVec, l.yaw);
        dummy.position.set(l.x, l.y, l.z);
        dummy.quaternion.copy(alignQuat).multiply(yawQuat);
        dummy.scale.setScalar(l.scale);
        dummy.updateMatrix();
        logInst.setMatrixAt(i, dummy.matrix);
        logSnowInst.setMatrixAt(i, dummy.matrix);
      }
      logInst.instanceMatrix.needsUpdate = true;
      logSnowInst.instanceMatrix.needsUpdate = true;
      this.group.add(logInst, logSnowInst);
    }

    // --- Snow-Capped Tree Stumps ---
    if (stumpTransforms.length > 0) {
      const stumpGeo = this.trackGeo(new THREE.CylinderGeometry(0.32, 0.52, 0.95, 7));
      stumpGeo.translate(0, 0.42, 0);

      const capGeo = this.trackGeo(new THREE.SphereGeometry(0.36, 7, 5));
      capGeo.scale(1.0, 0.42, 1.0);
      capGeo.translate(0, 0.92, 0);

      const stumpInst = new THREE.InstancedMesh(stumpGeo, barkMat, stumpTransforms.length);
      stumpInst.name = 'Wood_TreeStump';
      stumpInst.castShadow = true;
      stumpInst.receiveShadow = true;
      stumpInst.frustumCulled = false;

      const capInst = new THREE.InstancedMesh(capGeo, snowMat, stumpTransforms.length);
      capInst.name = 'Snow_StumpCap';
      capInst.receiveShadow = true;
      capInst.frustumCulled = false;

      for (let i = 0; i < stumpTransforms.length; i++) {
        const st = stumpTransforms[i];
        dummy.position.set(st.x, st.y, st.z);
        dummy.rotation.set(0, st.yaw, 0);
        dummy.scale.set(st.scaleXZ, st.scaleY, st.scaleXZ);
        dummy.updateMatrix();
        stumpInst.setMatrixAt(i, dummy.matrix);
        capInst.setMatrixAt(i, dummy.matrix);
      }
      stumpInst.instanceMatrix.needsUpdate = true;
      capInst.instanceMatrix.needsUpdate = true;
      this.group.add(stumpInst, capInst);
    }
  }

  private buildTrailSignposts(rand: () => number): void {
    const progressMarks = [0.12, 0.24, 0.36, 0.48, 0.6, 0.72, 0.84, 0.93];
    const placements: Array<{ x: number; y: number; z: number; yaw: number }> = [];

    for (let i = 0; i < progressMarks.length; i++) {
      const z = this.track.length * progressMarks[i];
      const side = i % 2 === 0 ? -1 : 1;
      const c = this.surface.sampleSurface(0, z);
      const ahead = this.surface.sampleSurface(0, Math.min(this.track.length, z + 10));
      const x = c.centerX + side * (c.trackHalfWidth + 2.15);
      const s = this.surface.sampleSurface(x, z);
      const slopeYaw = Math.atan2(ahead.centerX - c.centerX, 10);
      // Angle signs so approaching skiers read them cleanly
      const signYaw = slopeYaw + (side === -1 ? -0.42 : 0.42) + (rand() - 0.5) * 0.14;
      placements.push({ x, y: s.height - 0.12, z, yaw: signYaw });
    }

    if (placements.length === 0) return;

    const postGeo = this.trackGeo(new THREE.CylinderGeometry(0.08, 0.105, 3.1, 7));
    postGeo.translate(0, 1.55, 0);

    // Pair of classic European alpine wooden arrow sign blades
    const blade1 = new THREE.BoxGeometry(1.48, 0.34, 0.06);
    blade1.translate(0.55, 2.72, 0.08);
    blade1.rotateY(0.18);

    const blade2 = new THREE.BoxGeometry(1.32, 0.32, 0.06);
    blade2.translate(-0.48, 2.24, 0.08);
    blade2.rotateY(-0.24);

    const bladesGeo = this.trackGeo(mergePartGeometries([blade1, blade2]));

    const snowCapGeo = this.trackGeo(new THREE.SphereGeometry(0.14, 7, 5));
    snowCapGeo.scale(1.2, 0.55, 1.2);
    snowCapGeo.translate(0, 3.12, 0);

    const postMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x5c3c22, roughness: 0.86, metalness: 0.03 }),
    );
    const signTex = this.createTrailSignTexture();
    const bladeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        ...(signTex ? { map: signTex } : {}),
        roughness: 0.62,
        metalness: 0.04,
      }),
    );
    const snowMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xf1f7ff, roughness: 0.68 }),
    );

    const postInst = new THREE.InstancedMesh(postGeo, postMat, placements.length);
    postInst.name = 'Wood_SignPost';
    postInst.castShadow = true;
    postInst.frustumCulled = false;

    const bladeInst = new THREE.InstancedMesh(bladesGeo, bladeMat, placements.length);
    bladeInst.name = 'Wood_SignBlade';
    bladeInst.castShadow = true;
    bladeInst.frustumCulled = false;

    const capInst = new THREE.InstancedMesh(snowCapGeo, snowMat, placements.length);
    capInst.name = 'Snow_SignCap';
    capInst.frustumCulled = false;

    const dummy = new THREE.Object3D();
    for (let i = 0; i < placements.length; i++) {
      const p = placements[i];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      postInst.setMatrixAt(i, dummy.matrix);
      bladeInst.setMatrixAt(i, dummy.matrix);
      capInst.setMatrixAt(i, dummy.matrix);
    }

    postInst.instanceMatrix.needsUpdate = true;
    bladeInst.instanceMatrix.needsUpdate = true;
    capInst.instanceMatrix.needsUpdate = true;
    this.group.add(postInst, bladeInst, capInst);
  }

  private createTrailSignTexture(): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const w = 512;
    const h = 128;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Classic Tyrolean/Swiss alpine yellow trail board with crimson-white tip
    ctx.fillStyle = '#facc15';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = '#3f2a14';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, w - 8, h - 8);

    // Austrian/Swiss red-white-red mountain trail tip on right edge
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(w - 76, 8, 68, h - 16);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(w - 52, 8, 22, h - 16);

    ctx.fillStyle = '#1e293b';
    ctx.font = '900 44px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('TALABFAHRT →', 28, h / 2 + 2);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return this.trackTex(tex);
  }

  private buildSteepGraniteOutcrops(rand: () => number): void {
    const placements: Array<{
      x: number;
      y: number;
      z: number;
      rotX: number;
      rotY: number;
      rotZ: number;
      sx: number;
      sy: number;
      sz: number;
      shade: number;
    }> = [];

    const zStart = 32;
    const zEnd = this.track.length - 30;

    for (let z = zStart; z < zEnd; z += 12 + rand() * 10) {
      const c = this.surface.sampleSurface(0, z);
      // Slope steepness estimate from normal.y (lower normal.y = steeper cut!)
      const steepFactor = THREE.MathUtils.clamp((1 - c.normal.y) * 14, 0, 1);

      for (const side of [-1, 1]) {
        // Place more frequently on steep cuts and banked shoulders
        const spawnChance = 0.38 + steepFactor * 0.45;
        if (rand() > spawnChance) continue;

        const offset = c.trackHalfWidth + 3.4 + rand() * 10.5;
        const x = c.centerX + side * offset;
        if (this.isNearObstacle(x, z, 2.8)) continue;

        const s = this.surface.sampleSurface(x, z);
        const baseScale = 1.15 + rand() * 1.45 + steepFactor * 0.55;
        placements.push({
          x,
          // Partially buried ~38% into the snowbank so it emerges organically from the cut
          y: s.height - baseScale * 0.32,
          z,
          rotX: (rand() - 0.5) * 0.35,
          rotY: rand() * Math.PI * 2,
          rotZ: (rand() - 0.5) * 0.35,
          sx: baseScale * (0.9 + rand() * 0.5),
          sy: baseScale * (0.72 + rand() * 0.58),
          sz: baseScale * (0.85 + rand() * 0.55),
          shade: 0.78 + rand() * 0.3,
        });
      }
    }

    if (placements.length === 0) return;

    // Build craggy multi-boulder jagged granite cluster geometry
    const rockGeo = this.trackGeo(this.createGraniteClusterGeo());
    const rockSnowGeo = this.trackGeo(this.createGraniteSnowCapGeo());
    // Like the crags, the merged caps have separate vertices per triangle.
    // Bake their face normals once so both batches can use regular PBR shaders.
    rockSnowGeo.computeVertexNormals();

    const graniteMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x5c6470,
        roughness: 0.92,
        metalness: 0.06,
      }),
    );
    applyMacroRockVariation(graniteMat);
    const snowCapMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf0f6ff,
        roughness: 0.68,
      }),
    );

    const rockInst = new THREE.InstancedMesh(rockGeo, graniteMat, placements.length);
    rockInst.name = 'Rock_SteepClusterGranite';
    rockInst.castShadow = true;
    rockInst.receiveShadow = true;
    rockInst.frustumCulled = false;

    const snowInst = new THREE.InstancedMesh(rockSnowGeo, snowCapMat, placements.length);
    snowInst.name = 'Snow_RockClusterCap';
    snowInst.receiveShadow = true;
    snowInst.frustumCulled = false;

    const dummy = new THREE.Object3D();
    const tint = new THREE.Color();

    for (let i = 0; i < placements.length; i++) {
      const p = placements[i];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(p.rotX, p.rotY, p.rotZ);
      dummy.scale.set(p.sx, p.sy, p.sz);
      dummy.updateMatrix();
      rockInst.setMatrixAt(i, dummy.matrix);
      snowInst.setMatrixAt(i, dummy.matrix);

      tint.setRGB(p.shade * 0.96, p.shade * 0.98, p.shade * 1.04);
      rockInst.setColorAt(i, tint);

      // Register solid collider matching the granite boulder footprint while keeping
      // the groomed piste shoulder and auto-recovery corridor completely clear.
      if (p.z >= 16 && p.z <= this.track.length - 16) {
        const c = this.surface.sampleSurface(0, p.z);
        const distFromCenter = Math.abs(p.x - c.centerX);
        const rawRadius = Math.max(p.sx, p.sz) * 0.92;
        const maxAllowedRadius = distFromCenter - (c.trackHalfWidth + 1.6);
        const radius = Math.min(rawRadius, maxAllowedRadius);
        if (radius >= 0.45) {
          this.structureColliders.push({
            id: `${this.track.id}-granite-cluster-${i}`,
            kind: 'rock',
            x: p.x,
            y: this.surface.sampleSurface(p.x, p.z).height,
            z: p.z,
            radius,
            height: Math.max(1.2, p.sy * 1.45),
          });
        }
      }
    }

    rockInst.instanceMatrix.needsUpdate = true;
    if (rockInst.instanceColor) rockInst.instanceColor.needsUpdate = true;
    snowInst.instanceMatrix.needsUpdate = true;
    this.group.add(rockInst, snowInst);
  }

  private createGraniteClusterGeo(): THREE.BufferGeometry {
    const makeCrag = (radius: number, ox: number, oy: number, oz: number, sx: number, sy: number, sz: number, seed: number) => {
      const g = new THREE.DodecahedronGeometry(radius, 1);
      const pos = g.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vy = pos.getY(i);
        const vz = pos.getZ(i);
        // Deterministic sharp granite facets
        const n = Math.sin(vx * 3.7 + seed) * Math.cos(vy * 4.1 - seed) * Math.sin(vz * 3.3 + seed * 0.5);
        const jitter = 1.0 + n * 0.24;
        pos.setXYZ(i, vx * sx * jitter + ox, vy * sy * jitter + oy, vz * sz * jitter + oz);
      }
      g.computeVertexNormals();
      return g;
    };

    return mergePartGeometries([
      makeCrag(1.05, 0, 0.55, 0, 1.15, 1.0, 0.95, 1.3),
      makeCrag(0.75, 0.85, 0.28, 0.35, 1.1, 0.78, 0.95, 4.7),
      makeCrag(0.68, -0.78, 0.24, -0.32, 0.95, 0.72, 1.08, 8.9),
    ]);
  }

  private createGraniteSnowCapGeo(): THREE.BufferGeometry {
    const capMain = new THREE.IcosahedronGeometry(0.86, 1);
    capMain.scale(1.05, 0.36, 0.88);
    capMain.translate(0.02, 1.38, -0.02);

    const capSide = new THREE.IcosahedronGeometry(0.56, 1);
    capSide.scale(1.0, 0.34, 0.9);
    capSide.translate(0.82, 0.82, 0.32);

    return mergePartGeometries([capMain, capSide]);
  }

  // =========================================================================
  // HELPERS, UPDATE & DISPOSE
  // =========================================================================

  private createStrutBetween(a: THREE.Vector3, b: THREE.Vector3, radius: number): THREE.BufferGeometry {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = Math.max(1e-4, dir.length());
    const geo = new THREE.CylinderGeometry(radius, radius, len, 6);
    const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
    const quat = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      dir.normalize(),
    );
    const mat = new THREE.Matrix4().compose(mid, quat, new THREE.Vector3(1, 1, 1));
    geo.applyMatrix4(mat);
    return geo;
  }

  private isNearObstacle(x: number, z: number, minDist: number): boolean {
    const nearby = this.surface.getObstaclesNear(z, minDist + 2.5);
    for (let i = 0; i < nearby.length; i++) {
      const o = nearby[i];
      if (Math.hypot(o.x - x, o.z - z) < o.radius + minDist) {
        return true;
      }
    }
    return false;
  }

  /** Two scenic high-overhead alpine funicular lines crossing right across the sky above the piste! */
  private buildOverheadCrossingFuniculars(): void {
    const steelMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x3b4656, metalness: 0.78, roughness: 0.36 }));
    const cableMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x1b2029, metalness: 0.85, roughness: 0.4 }));
    const cabinRedMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xd92638, metalness: 0.25, roughness: 0.3 }));
    const cabinGoldMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xf59e0b, metalness: 0.35, roughness: 0.28 }));
    const glassMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xfff0c2, emissive: new THREE.Color(0xffb44c), emissiveIntensity: 1.6, roughness: 0.2 }));
    const towerGeo = this.trackGeo(new THREE.CylinderGeometry(0.45, 0.95, 22, 8));
    towerGeo.translate(0, 11, 0);
    const armGeo = this.trackGeo(new THREE.BoxGeometry(1.1, 0.85, 6.2));
    const cabinBodyGeo = this.trackGeo(new THREE.BoxGeometry(3.2, 2.35, 2.2));
    const cabinWinGeo = this.trackGeo(new THREE.BoxGeometry(2.7, 1.05, 2.28));
    const hangerGeo = this.trackGeo(new THREE.CylinderGeometry(0.11, 0.11, 2.4, 6));

    const marks = [0.22, 0.58];
    marks.forEach((frac, idx) => {
      const z = this.track.length * frac;
      const c = this.surface.sampleSurface(0, z);
      const spanHalf = c.trackHalfWidth + 14.5;
      const leftX = c.centerX - spanHalf;
      const rightX = c.centerX + spanHalf;
      const leftY = this.surface.sampleSurface(leftX, z).height;
      const rightY = this.surface.sampleSurface(rightX, z).height;
      const cableYLeft = Math.max(leftY, c.height) + 17.5;
      const cableYRight = Math.max(rightY, c.height) + 17.5;

      for (const [tx, ty] of [[leftX, leftY], [rightX, rightY]] as const) {
        const pylon = new THREE.Mesh(towerGeo, steelMat);
        pylon.position.set(tx, ty - 1.0, z);
        pylon.castShadow = true;
        this.group.add(pylon);
        const cross = new THREE.Mesh(armGeo, steelMat);
        cross.position.set(tx, Math.max(ty, c.height) + 17.5, z);
        this.group.add(cross);
      }

      for (const zOff of [-1.8, 1.8]) {
        const pA = new THREE.Vector3(leftX, cableYLeft, z + zOff);
        const pB = new THREE.Vector3(rightX, cableYRight, z + zOff);
        const mid = pA.clone().lerp(pB, 0.5);
        mid.y -= 1.35;
        const curve = new THREE.QuadraticBezierCurve3(pA, mid, pB);
        const cable = new THREE.Mesh(this.trackGeo(new THREE.TubeGeometry(curve, 24, 0.1, 6, false)), cableMat);
        this.group.add(cable);

        for (let k = 0; k < 2; k++) {
          const cabin = new THREE.Group();
          const hanger = new THREE.Mesh(hangerGeo, steelMat);
          hanger.position.y = -1.2;
          const body = new THREE.Mesh(cabinBodyGeo, (idx + k + (zOff > 0 ? 1 : 0)) % 2 === 0 ? cabinRedMat : cabinGoldMat);
          body.position.y = -3.1;
          body.castShadow = true;
          const win = new THREE.Mesh(cabinWinGeo, glassMat);
          win.position.y = -2.85;
          cabin.add(hanger, body, win);
          this.group.add(cabin);
          this.crossingCabins.push({
            mesh: cabin,
            pA: zOff < 0 ? pA : pB,
            pB: zOff < 0 ? pB : pA,
            phase: (k * 0.5 + idx * 0.25) % 1,
            speed: 0.085,
          });
        }
      }
    });
  }

  public cullProps(focusZ: number): void {
    for (let i = 0; i < this.culledProps.length; i++) {
      const entry = this.culledProps[i]!;
      const ahead = entry.z - focusZ;
      entry.root.visible = ahead > -50 && ahead < 360;
    }
  }

  public update(dt: number, elapsedTime: number, focusZ?: number): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);

    if (focusZ !== undefined && this.culledProps.length > 0) {
      this.cullProps(focusZ);
    }

    // 1. Glide all 28 gondola cabins along the exact catenary cable loop with gentle wind sway
    this.gondolaTravel = (this.gondolaTravel + safeDt * GONDOLA_SPEED) % Math.max(1, this.cableLoopTotalLen);
    this.updateGondolas(elapsedTime);

    // Animate scenic overhead crossing funicular cabins
    for (let i = 0; i < this.crossingCabins.length; i++) {
      const cc = this.crossingCabins[i]!;
      const u = (elapsedTime * cc.speed + cc.phase) % 1.0;
      const x = THREE.MathUtils.lerp(cc.pA.x, cc.pB.x, u);
      const z = THREE.MathUtils.lerp(cc.pA.z, cc.pB.z, u);
      const y = THREE.MathUtils.lerp(cc.pA.y, cc.pB.y, u) - 4 * 1.35 * u * (1 - u);
      cc.mesh.position.set(x, y, z);
      cc.mesh.rotation.z = Math.sin(elapsedTime * 1.6 + i * 2.1) * 0.055;
    }

    // Spin upper & lower terminal bullwheels cleanly in sync with cable velocity
    const wheelOmega = GONDOLA_SPEED / LIFT_HALF_GAUGE;
    for (let i = 0; i < this.bullwheels.length; i++) {
      this.bullwheels[i].rotation.y += safeDt * wheelOmega;
    }

    // 2. Animate rising alpine chimney smoke wisps on mountain huts
    this.smokeMesh?.update(elapsedTime);

    // 3. Subtle rhythmic race-ready pulse on start gate countdown indicator lamps
    for (let i = 0; i < this.startPulseMats.length; i++) {
      const phase = elapsedTime * 2.4 - i * 0.9;
      this.startPulseMats[i].emissiveIntensity = 1.2 + Math.max(0, Math.sin(phase)) * 1.3;
    }
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.disposableGeos.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.disposableMats.push(mat);
    return mat;
  }

  private trackTex<T extends THREE.Texture>(tex: T): T {
    this.disposableTexs.push(tex);
    return tex;
  }

  public prepareForCompile(): () => void {
    const prev = this.culledProps.map((e) => e.root.visible);
    for (let i = 0; i < this.culledProps.length; i++) {
      this.culledProps[i]!.root.visible = true;
    }
    return () => {
      for (let i = 0; i < this.culledProps.length; i++) {
        this.culledProps[i]!.root.visible = prev[i]!;
      }
    };
  }

  public dispose(): void {
    this.culledProps.length = 0;
    this.smokeMesh?.removeFromParent().dispose();
    this.lightPools?.removeFromParent().dispose();
    this.lightPools = null;
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
        if (obj.geometry && !this.disposableGeos.includes(obj.geometry)) {
          obj.geometry.dispose();
        }
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => {
            if (!this.disposableMats.includes(m)) m.dispose();
          });
        } else if (obj.material && !this.disposableMats.includes(obj.material)) {
          obj.material.dispose();
        }
      }
    });

    for (const g of this.disposableGeos) g.dispose();
    for (const m of this.disposableMats) m.dispose();
    for (const t of this.disposableTexs) t.dispose();

    this.disposableGeos.length = 0;
    this.disposableMats.length = 0;
    this.disposableTexs.length = 0;
    this.gondolas.length = 0;
    this.gondolaMeshes.length = 0;
    this.bullwheels.length = 0;
    this.crossingCabins.length = 0;
    this.startPulseMats.length = 0;
    this.cableLoopPoints = [];
    this.cableLoopCumLen = new Float32Array(0);
    this.cableLoopTotalLen = 0;
    this.smokeMesh = null;
    this.bNetGeo = null;
    this.bNetBasePositions = new Float32Array(0);
    this.bNetVertSides = new Int8Array(0);
    this.bNetVertRowFactor = new Float32Array(0);
    this.bluePostInst = null;
    this.whitePostInst = null;
    this.bluePostBase = [];
    this.whitePostBase = [];
    this.currentStretch = 0;
    this.stretchVel = 0;
    this.bNetDirty = false;
    this.built = false;

    this.group.clear();
  }
}
