import * as THREE from 'three';
import { VILLAGE_ROOMS } from '../world/VillageLayout';
import type { GameMode, RiderState, Vec3 } from '../core/Contracts';

export interface ChaletBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY?: number;
  maxY?: number;
}

export interface ChaletCameraOptions {
  playerPos: Vec3;
  playerYaw: number;
  isInside: boolean;
  isMainChalet?: boolean;
  isSitting: boolean;
  walkSpeed?: number;
  walkInputX?: number;
  walkInputZ?: number;
  isUserOrbiting?: boolean;
  chaletBounds?: ChaletBounds;
  /** Optional explicit cinematic camera pose when sitting on the sofa */
  sofaCamera?: {
    position: Vec3;
    lookAt: Vec3;
  };
}

interface ScalarSpring {
  value: number;
  velocity: number;
}

export const DEFAULT_CHALET_BOUNDS: Readonly<Required<ChaletBounds>> = {
  minX: -6.95, maxX: 6.95, minZ: -6.1, maxZ: 6.1, minY: 0.75, maxY: 6.8,
};

const VILLAGE_WALLS = Object.values(VILLAGE_ROOMS);
const YARD_WALL = { minX: -7.85, maxX: 7.85, minZ: -6.85, maxZ: 6.95, minY: -0.5, maxY: 8.2 };

// Opaque volumes along the camera arm. The two rear boxes leave the stairwell open.
const INTERIOR_OBSTACLES = [
  [-7.3, 5.35, 3.01, 3.55, -6.3, -2.5],
  [5.35, 7.3, 3.01, 3.55, -6.3, -4.6],
  [-7.3, -4.1, 3.01, 3.55, -2.5, 3.6],
  [-3.425, -2.275, 1.62, 7.2, 0.375, 1.925],
] as const;

/**
 * Critically-damped spring stepper (Game Programming Gems 4).
 */
function dampScalar(
  spring: ScalarSpring,
  target: number,
  smoothTime: number,
  dt: number
): number {
  const safeTime = Math.max(0.0001, smoothTime);
  const omega = 2 / safeTime;
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = spring.value - target;
  const temp = (spring.velocity + omega * change) * dt;
  spring.velocity = (spring.velocity - omega * temp) * exp;
  spring.value = target + (change + temp) * exp;
  return spring.value;
}

function dampVec3(
  current: THREE.Vector3,
  velocity: THREE.Vector3,
  target: THREE.Vector3,
  smoothTime: number,
  dt: number
): void {
  const safeTime = Math.max(0.0001, smoothTime);
  const omega = 2 / safeTime;
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);

  const cx = current.x - target.x;
  const cy = current.y - target.y;
  const cz = current.z - target.z;

  const tx = (velocity.x + omega * cx) * dt;
  const ty = (velocity.y + omega * cy) * dt;
  const tz = (velocity.z + omega * cz) * dt;

  velocity.x = (velocity.x - omega * tx) * exp;
  velocity.y = (velocity.y - omega * ty) * exp;
  velocity.z = (velocity.z - omega * tz) * exp;

  current.x = target.x + (cx + tx) * exp;
  current.y = target.y + (cy + ty) * exp;
  current.z = target.z + (cz + tz) * exp;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

const PORTRAIT_WIDEN = 0.35;
const WIDE_REF_ASPECT = 1.5;
const MAX_PORTRAIT_FOV = 92;

/**
 * Three.js keeps the vertical FOV and crops the sides, so a 58° shot shows only 29° across a 390×844 phone.
 * Below 3:2 (1.5), this smoothly widens vertical FOV across 4:3 tablets, square foldables, and upright phones
 * with zero discontinuity (42° across on 390×844, 60° vertical on 4:3 iPad, 65° vertical on 1:1 foldable).
 */
export function fitFov(fov: number, aspect: number): number {
  if (aspect >= WIDE_REF_ASPECT) return fov;
  const tan = Math.tan(THREE.MathUtils.degToRad(fov / 2)) * (WIDE_REF_ASPECT / aspect) ** PORTRAIT_WIDEN;
  return Math.min(MAX_PORTRAIT_FOV, THREE.MathUtils.radToDeg(2 * Math.atan(tan)));
}

/** Camera distance multiplier that goes with `fitFov`: up to a third further back on a tall phone. */
export function fitDistance(aspect: number): number {
  return aspect >= 1 ? 1 : 1 + 0.6 * (1 - Math.max(0.45, aspect));
}

export class CameraController {
  private readonly camera: THREE.PerspectiveCamera;

  private readonly currentPos = new THREE.Vector3(0, 2.2, 4.5);
  private readonly posVelocity = new THREE.Vector3();
  private readonly currentLookAt = new THREE.Vector3(0, 1.1, 0);
  private readonly lookVelocity = new THREE.Vector3();

  private lastStompSeq = 0;
  private lastLandingSeq = 0;
  private lastFeatureSeq = 0;
  private boostLens = 0;
  private shakePhase = 0;
  private trauma = 0;
  private shakeScale = 1;
  private perfectPunch = 0;
  /** 1 right after a turbo gate, fades within a second or so */
  private surge = 0;
  private motionScale = 1;
  private shotAir = 0;
  private shotRail = 0;
  private readonly fovSpring: ScalarSpring = { value: 58, velocity: 0 };
  private readonly bankSpring: ScalarSpring = { value: 0, velocity: 0 };
  /** Landing punch: a dip of the camera (m) and a pinch of the lens (degrees) added after all smoothing */
  private readonly thumpSpring: ScalarSpring = { value: 0, velocity: 0 };
  private readonly pinchSpring: ScalarSpring = { value: 0, velocity: 0 };

  private orbitYaw = Math.PI;
  private orbitPitch = 0.24;
  private zoomScale = 1.0;
  private manualOrbitCooldown = 0;

  private finishOrbitAngle = 0;
  private loFiTime = 0;

  // Reusable scratch vectors to avoid per-frame allocations
  private readonly desiredPos = new THREE.Vector3();
  private readonly desiredLookAt = new THREE.Vector3();
  private readonly chaseForward = new THREE.Vector3(0, 0, 1);
  private readonly tempVel = new THREE.Vector3();
  private readonly tempRight = new THREE.Vector3();
  private readonly tempUp = new THREE.Vector3(0, 1, 0);
  private readonly lookMatrix = new THREE.Matrix4();
  private readonly targetQuat = new THREE.Quaternion();
  private readonly bankQuat = new THREE.Quaternion();
  private readonly zAxis = new THREE.Vector3(0, 0, 1);

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
    this.fovSpring.value = camera.fov;
  }

  public applyOrbitDelta(deltaYaw: number, deltaPitch: number): void {
    if (Math.abs(deltaYaw) > 1e-5 || Math.abs(deltaPitch) > 1e-5) {
      this.manualOrbitCooldown = 1.65;
    }
    this.orbitYaw += deltaYaw;
    this.orbitPitch = clamp(this.orbitPitch + deltaPitch, -0.05, 0.88);
  }

  public applyZoomDelta(delta: number): void {
    if (Math.abs(delta) > 1e-5) {
      this.zoomScale = clamp(this.zoomScale + delta, 0.72, 1.38);
    }
  }

  public setOrbit(yaw: number, pitch = 0.24): void {
    this.orbitYaw = yaw;
    this.orbitPitch = clamp(pitch, -0.05, 0.88);
    this.manualOrbitCooldown = 0;
  }

  public getOrbitYaw(): number {
    return this.orbitYaw;
  }

  /** 0..1 kick of the last turbo gate or the loop, shared with the speed streaks */
  public getSurge(): number {
    return this.surge * this.motionScale;
  }

  /** Add impact trauma in [0, 1] for quadratic rotational shake (GDC Eiserloh, B7.2). */
  public addTrauma(amount: number): void {
    if (!Number.isFinite(amount) || amount <= 0) return;
    this.trauma = Math.min(1, this.trauma + amount);
  }

  public getTrauma(): number {
    return this.trauma;
  }

  public setShakeScale(scale: number): void {
    if (!Number.isFinite(scale)) return;
    this.shakeScale = clamp(scale, 0, 2);
  }

  /** Tones the landing punch and FOV surges down for `prefers-reduced-motion`. */
  public setReducedMotion(reduced: boolean): void {
    this.motionScale = reduced ? 0.2 : 1;
  }

  public snapTo(position: Vec3, lookAt: Vec3, fov = 58): void {
    this.currentPos.set(position.x, position.y, position.z);
    this.posVelocity.set(0, 0, 0);
    this.currentLookAt.set(lookAt.x, lookAt.y, lookAt.z);
    this.lookVelocity.set(0, 0, 0);
    this.shotAir = this.shotRail = this.lastStompSeq = this.lastLandingSeq = this.lastFeatureSeq = this.surge = 0;
    this.boostLens = this.shakePhase = this.trauma = this.perfectPunch = 0;
    this.fovSpring.value = fov;
    this.fovSpring.velocity = 0;
    this.bankSpring.value = 0;
    this.bankSpring.velocity = 0;
    this.thumpSpring.value = this.thumpSpring.velocity = 0;
    this.pinchSpring.value = this.pinchSpring.velocity = 0;

    this.camera.position.copy(this.currentPos);
    this.camera.fov = fitFov(fov, this.camera.aspect);
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(this.currentLookAt);
  }

  /**
   * Third-person follow and mouse orbit in the chalet and yard, plus sofa framing.
   */
  public updateChalet(dt: number, options: ChaletCameraOptions): void {
    const safeDt = clamp(dt, 0.001, 0.1);
    this.loFiTime += safeDt;

    if (options.isSitting) {
      // Cinematic lo-fi composition: Rudolf on the sofa, crackling fireplace on the left,
      // and the giant panoramic snow window framed ahead.
      if (options.sofaCamera) {
        this.desiredPos.set(
          options.sofaCamera.position.x + Math.sin(this.loFiTime * 0.22) * 0.12,
          options.sofaCamera.position.y + Math.sin(this.loFiTime * 0.35) * 0.04,
          options.sofaCamera.position.z
        );
        this.desiredLookAt.set(
          options.sofaCamera.lookAt.x,
          options.sofaCamera.lookAt.y,
          options.sofaCamera.lookAt.z
        );
      } else {
        // Compute a warm 3/4 over-shoulder composition relative to Rudolf's seated facing
        const fwdX = Math.sin(options.playerYaw);
        const fwdZ = Math.cos(options.playerYaw);
        const rightX = Math.cos(options.playerYaw);
        const rightZ = -Math.sin(options.playerYaw);

        const drift = Math.sin(this.loFiTime * 0.22) * 0.14;
        this.desiredPos.set(
          options.playerPos.x - fwdX * 2.15 + rightX * (1.35 + drift),
          options.playerPos.y + 1.48 + Math.sin(this.loFiTime * 0.34) * 0.03,
          options.playerPos.z - fwdZ * 2.15 + rightZ * (1.35 + drift)
        );
        this.desiredLookAt.set(
          options.playerPos.x + fwdX * 2.4 - rightX * 0.35,
          options.playerPos.y + 1.15,
          options.playerPos.z + fwdZ * 2.4 - rightZ * 0.35
        );
      }

      if (options.isInside) {
        this.clampInsideChalet(this.desiredPos, options.chaletBounds, options.isMainChalet);
      }

      dampVec3(this.currentPos, this.posVelocity, this.desiredPos, 0.55, safeDt);
      dampVec3(this.currentLookAt, this.lookVelocity, this.desiredLookAt, 0.5, safeDt);
      dampScalar(this.fovSpring, 54, 0.5, safeDt);
      dampScalar(this.bankSpring, 0, 0.35, safeDt);
    } else {
      // Smooth third-person exploration camera:
      // 1. Gentle auto-follow behind Rudolf when turning/walking so arrow-key exploration feels natural
      //    (pauses for 1.65s after manual mouse orbit so it never fights the player!)
      if (options.isUserOrbiting) {
        this.manualOrbitCooldown = 1.65;
      } else if (this.manualOrbitCooldown > 0) {
        this.manualOrbitCooldown = Math.max(0, this.manualOrbitCooldown - safeDt);
      }

      const walkSpeed = options.walkSpeed ?? 0;
      const walkX = options.walkInputX ?? 0;
      const walkZ = options.walkInputZ ?? 0;
      const isBackingUpOnly = walkZ < -0.4 && Math.abs(walkX) < 0.2;

      if (walkSpeed > 0.25 && this.manualOrbitCooldown <= 0 && !isBackingUpOnly) {
        // Camera position sits at angle (orbitYaw) around player; behind player facing playerYaw is playerYaw + PI
        const targetBehindYaw = options.playerYaw + Math.PI;
        let diff = targetBehindYaw - this.orbitYaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;

        // Stronger gentle swing when turning left/right, softer settle when walking straight
        const turnWeight = Math.abs(walkX) > 0.1 ? 2.15 : 0.85;
        this.orbitYaw += diff * (1 - Math.exp(-turnWeight * safeDt));

        // Gently settle pitch to comfortable elevated third-person angle
        const idealPitch = options.isInside ? 0.27 : 0.31;
        this.orbitPitch += (idealPitch - this.orbitPitch) * (1 - Math.exp(-0.9 * safeDt));
      }

      const baseDistance = (options.isInside ? 3.7 : 5.1) * this.zoomScale * fitDistance(this.camera.aspect);
      const pitch = options.isInside
        ? clamp(this.orbitPitch, 0.08, 0.62)
        : clamp(this.orbitPitch, 0.04, 0.78);

      // Anchor ray at Rudolf's upper shoulder/head height so indoor wall pullback stays over his head
      const pivotX = options.playerPos.x;
      const pivotY = options.playerPos.y + (options.isInside ? 1.58 : 1.72);
      const pivotZ = options.playerPos.z;

      const cosP = Math.cos(pitch);
      const dirX = Math.sin(this.orbitYaw) * cosP;
      const dirY = Math.sin(pitch);
      const dirZ = Math.cos(this.orbitYaw) * cosP;

      // Subtle over-the-shoulder right offset so Rudolf doesn't hide interactables directly ahead
      // Camera forward in XZ is (-sin(orbitYaw), -cos(orbitYaw)); screen-right is (cos(orbitYaw), -sin(orbitYaw))
      const shoulderOffset = options.isInside ? 0.24 : 0.30;
      const rightX = Math.cos(this.orbitYaw);
      const rightZ = -Math.sin(this.orbitYaw);

      let armDist = baseDistance;

      if (options.isInside) {
        // True ray-box spring-arm pullback inside chalet walls (preserves viewing angle, never crushes onto neck!)
        const b = options.chaletBounds ?? DEFAULT_CHALET_BOUNDS;
        const maxT = this.intersectInsideBox(
          pivotX,
          pivotY,
          pivotZ,
          dirX,
          dirY,
          dirZ,
          b.minX - 0.15,
          b.maxX + 0.15,
          b.minY ?? DEFAULT_CHALET_BOUNDS.minY,
          b.maxY ?? DEFAULT_CHALET_BOUNDS.maxY,
          b.minZ + 0.22,
          b.maxZ - 0.22,
        );
        armDist = clamp(Math.min(baseDistance, maxT - 0.22), 1.35, baseDistance);
        if (options.isMainChalet !== false) {
          for (const [x0, x1, y0, y1, z0, z1] of INTERIOR_OBSTACLES) {
            const hit = this.intersectOutsideBox(pivotX, pivotY, pivotZ, dirX, dirY, dirZ, x0, x1, y0, y1, z0, z1);
            armDist = Math.min(armDist, Math.max(0.23, hit - 0.24));
          }
        }
      } else {
        // Outside in the yard: prevent camera from clipping inside the chalet exterior building box!
        const chaletHit = this.intersectOutsideBox(
          pivotX,
          pivotY,
          pivotZ,
          dirX,
          dirY,
          dirZ,
          YARD_WALL.minX, YARD_WALL.maxX,
          YARD_WALL.minY, YARD_WALL.maxY,
          YARD_WALL.minZ, YARD_WALL.maxZ,
        );
        if (chaletHit < baseDistance) {
          armDist = clamp(chaletHit - 0.28, 1.85, baseDistance);
        }
        for (const b of VILLAGE_WALLS) {
          const hit = this.intersectOutsideBox(pivotX, pivotY, pivotZ, dirX, dirY, dirZ,
            b.minX, b.maxX, 0, b.maxY + 0.65, b.minZ, b.maxZ);
          armDist = Math.min(armDist, Math.max(0.18, hit - 0.38));
        }
      }

      // Smart high-angle peek when pressed close to a wall: lift slightly & widen FOV so you see over Rudolf's hat!
      const compressionRatio = clamp(1 - armDist / Math.max(0.1, baseDistance), 0, 1);
      const rescueLiftY = compressionRatio * (options.isInside ? 0.48 : 0.65);

      this.desiredPos.set(
        pivotX + dirX * armDist + rightX * shoulderOffset * (1 - compressionRatio * 0.65),
        pivotY + dirY * armDist + rescueLiftY,
        pivotZ + dirZ * armDist + rightZ * shoulderOffset * (1 - compressionRatio * 0.65),
      );

      if (options.isInside) {
        this.clampInsideChalet(this.desiredPos, options.chaletBounds, options.isMainChalet);
      } else {
        this.desiredPos.y = Math.max(options.playerPos.y + 0.85, this.desiredPos.y);
        this.keepOutsideChalet(this.desiredPos);
      }

      // Look-ahead framing: gaze ~1.35m AHEAD of Rudolf so the room, fireplace, window, door & ski path open up!
      const lookAhead = options.isInside ? 1.25 : 1.85;
      const camFwdX = -Math.sin(this.orbitYaw);
      const camFwdZ = -Math.cos(this.orbitYaw);
      this.desiredLookAt.set(
        options.playerPos.x + camFwdX * lookAhead + rightX * shoulderOffset * 0.45,
        options.playerPos.y + (options.isInside ? 1.36 : 1.46),
        options.playerPos.z + camFwdZ * lookAhead + rightZ * shoulderOffset * 0.45,
      );

      const targetFov = (options.isInside ? 59 : 63) + compressionRatio * 7;
      dampVec3(this.currentPos, this.posVelocity, this.desiredPos, 0.14, safeDt);
      dampVec3(this.currentLookAt, this.lookVelocity, this.desiredLookAt, 0.11, safeDt);
      dampScalar(this.fovSpring, targetFov, 0.28, safeDt);
      dampScalar(this.bankSpring, 0, 0.25, safeDt);
    }

    // Also constrain the spring itself after a teleport or a rapid orbit near the porch.
    if (options.isInside) {
      this.clampInsideChalet(this.currentPos, options.chaletBounds, options.isMainChalet);
      if (options.isMainChalet !== false) {
        const { x, z } = this.currentPos;
        const underDeck = (z < -2.35 && (x < 5.35 || z < -4.6)) || (x < -3.98 && z < 3.75);
        const player = options.playerPos;
        if (x >= 5.35 && player.x >= 5.35 && player.z >= -4.6 && player.z <= -0.8) {
          // Looking down the flight puts the camera uphill, above the higher treads.
          const treadHeight = 3.55 * clamp((-0.8 - z) / 3.8, 0, 1);
          this.currentPos.y = Math.max(this.currentPos.y, treadHeight + 0.55);
        } else if (underDeck && player.y < 1.15) {
          this.currentPos.y = Math.min(this.currentPos.y, 2.82);
        }
      }
    } else {
      // After a large displacement the spring can stick to the opposite wall.
      // Reset it if the chalet blocks the entire line back to the player.
      const p = options.playerPos;
      const hit = this.intersectOutsideBox(p.x, p.y + 1.72, p.z,
        this.currentPos.x - p.x, this.currentPos.y - p.y - 1.72, this.currentPos.z - p.z,
        YARD_WALL.minX, YARD_WALL.maxX, YARD_WALL.minY, YARD_WALL.maxY, YARD_WALL.minZ, YARD_WALL.maxZ);
      if (hit < 1) {
        this.currentPos.copy(this.desiredPos);
        this.posVelocity.set(0, 0, 0);
      }
      this.keepOutsideChalet(this.currentPos);
      // The damped position can still be behind a facade on the first frame after exiting.
      for (const b of VILLAGE_WALLS) {
        const dx = this.currentPos.x - p.x, dy = this.currentPos.y - p.y - 1.72, dz = this.currentPos.z - p.z;
        const wall = this.intersectOutsideBox(p.x, p.y + 1.72, p.z, dx, dy, dz,
          b.minX, b.maxX, 0, b.maxY + 0.65, b.minZ, b.maxZ);
        if (wall < 1) {
          const fraction = Math.max(0, wall - 0.25 / Math.max(0.01, Math.hypot(dx, dy, dz)));
          this.currentPos.set(p.x + dx * fraction, p.y + 1.72 + dy * fraction, p.z + dz * fraction);
          this.posVelocity.set(0, 0, 0);
        }
      }
    }
    this.applyCameraTransform(0);
  }

  private keepOutsideChalet(pos: THREE.Vector3): void {
    // Allow 360° walk-around exterior exploration while keeping the camera outside the chalet hull.
    if (
      pos.x > YARD_WALL.minX &&
      pos.x < YARD_WALL.maxX &&
      pos.z > YARD_WALL.minZ &&
      pos.z < YARD_WALL.maxZ &&
      pos.y < YARD_WALL.maxY
    ) {
      const dLeft = pos.x - YARD_WALL.minX;
      const dRight = YARD_WALL.maxX - pos.x;
      const dFront = pos.z - YARD_WALL.minZ;
      const dBack = YARD_WALL.maxZ - pos.z;
      const minD = Math.min(dLeft, dRight, dFront, dBack);
      if (minD === dFront) pos.z = YARD_WALL.minZ - 0.12;
      else if (minD === dBack) pos.z = YARD_WALL.maxZ + 0.12;
      else if (minD === dLeft) pos.x = YARD_WALL.minX - 0.12;
      else pos.x = YARD_WALL.maxX + 0.12;
    }
    if (Math.abs(pos.x) < 2.84 && pos.z > -9.2 && pos.z <= YARD_WALL.minZ) {
      pos.y = Math.min(pos.y, 2.54);
    }
  }

  /**
   * Velocity-aligned downhill chase camera elevated at an angled hero perspective
   * above the snow slope, with dynamic speed FOV (56° -> 69°) and turbo surge, carve bank tilt,
   * landing punch, wipeout pull-back, and finish orbit.
   */
  public updateRiding(
    dt: number,
    state: RiderState,
    mode?: GameMode,
    sampleGroundY?: (x: number, z: number) => number,
  ): void {
    const safeDt = clamp(dt, 0.001, 0.1);
    const isFinish = state.finished || mode === 'FINISH';
    const isWipeout = state.mode === 'wipeout' || mode === 'WIPEOUT';
    const isCountdown = mode === 'COUNTDOWN';

    // Punch in on touchdown: ~4 cm for a hop, ~30 cm and 3° for a mega kicker, gone within a third of a second
    const landing = state.lastLanding;
    if (landing && landing.seq !== this.lastLandingSeq) {
      this.lastLandingSeq = landing.seq;
      if (landing.perfect) this.perfectPunch = .12;
      const force = clamp((landing.impact - 1.5) / 8.5, 0, 1) * this.motionScale;
      this.thumpSpring.velocity -= 1.2 + 9 * force;
      this.pinchSpring.velocity -= 130 * force;
    }
    const thump = dampScalar(this.thumpSpring, 0, 0.16, safeDt);
    const pinch = dampScalar(this.pinchSpring, 0, 0.12, safeDt);

    const feature = state.lastFeature;
    if (feature && feature.seq !== this.lastFeatureSeq) {
      this.lastFeatureSeq = feature.seq;
      if (feature.kind === 'turbo_gate') this.surge = 1;
    }
    if (state.inLoop) this.surge = Math.max(this.surge, state.loopBoosted ? 1 : 0.6);
    this.surge = Math.max(0, this.surge - safeDt / 1.2);

    const boosting = state.boostActive && !isWipeout && !isFinish;
    this.boostLens = THREE.MathUtils.damp(this.boostLens, boosting ? 1 : 0, boosting ? 18 : 6, safeDt);
    const widen = 7 * this.boostLens * this.motionScale;
    if (isFinish) {
      this.finishOrbitAngle = Math.min(1, this.finishOrbitAngle + dt / 2.6);
      const ease = THREE.MathUtils.smoothstep(this.finishOrbitAngle, 0, 1);
      const angle = -0.14 + 0.43 * ease;
      const { x, y, z } = state.position;
      // On widescreen, gently shift the look target right (-X when facing +Z) so live 3D Rudolf
      // celebrates in full view on the left half while the festive Victory Plaque floats on the right!
      const sideOffset = this.camera.aspect >= 1.15 ? -1.85 * ease : 0;
      this.desiredPos.set(x + Math.sin(angle) * 7.8 + sideOffset * 0.45, y + 3.15, z + 2 - Math.cos(angle) * 7.8);
      this.desiredLookAt.set(x + sideOffset, y + 2.05, z + 2.5);
      dampVec3(this.currentPos, this.posVelocity, this.desiredPos, 0.19, safeDt);
      dampVec3(this.currentLookAt, this.lookVelocity, this.desiredLookAt, 0.16, safeDt);
      if (sampleGroundY) this.currentPos.y = Math.max(this.currentPos.y, sampleGroundY(this.currentPos.x, this.currentPos.z) + 1.25);
      dampScalar(this.fovSpring, 58, 0.4, safeDt);
      dampScalar(this.bankSpring, 0, 0.3, safeDt);
      this.applyCameraTransform(0, 0, 0, widen);
      return;
    }

    this.finishOrbitAngle = 0;
    // Blend heading and velocity for smooth velocity-aligned chase direction
    this.chaseForward.set(state.heading.x, 0, state.heading.z);
    if (this.chaseForward.lengthSq() < 1e-4) {
      this.chaseForward.set(0, 0, 1);
    } else {
      this.chaseForward.normalize();
    }

    const speedRatio = clamp(state.speed / 30, 0, 1);
    const pullback = fitDistance(this.camera.aspect);
    this.tempVel.set(state.velocity.x, 0, state.velocity.z);
    if (this.tempVel.lengthSq() > 4) {
      this.tempVel.normalize();
      this.chaseForward.lerp(this.tempVel, 0.45 + speedRatio * 0.3).normalize();
    }

    // Keep a stable world axis as the tangent reverses above the loop.
    if (state.inLoop) this.chaseForward.set(0, 0, 1);

    // Closer, higher angled chase framing so Rudolf stays prominent in the lower third
    // while giving a clear downhill view over his shoulders onto the approaching slope
    const inTunnel = Boolean(state.inTunnel);
    const action = !inTunnel && !isCountdown && !isWipeout;
    const flying = action && state.mode === 'air'
      ? (state.isGrabbing || state.flipKind !== 'none' ? 1 : clamp((state.airborneTime - 0.16) / 0.46, 0, 1)) : 0;
    const blend = 1 - Math.exp(-9 * safeDt);
    this.shotAir += (flying - this.shotAir) * blend;
    this.shotRail += ((action && state.grinding ? 1 : 0) - this.shotRail) * blend;
    if (state.trickSeq !== this.lastStompSeq) {
      this.lastStompSeq = state.trickSeq;
      if (state.stompBoost > 0 && action) this.fovSpring.velocity += 47;
    }
    const zoom = clamp(this.zoomScale, 0.82, 1.25);
    const baseDist = pullback * (isWipeout
      ? 6.6
      : isCountdown
        ? 4.35
        : inTunnel
          ? (3.85 + speedRatio * 0.45) * Math.min(zoom, 1.05)
          : (4.35 + speedRatio * 0.85 + this.shotAir * 1.1) * zoom);

    // Slight lateral swing during hard carves so the rider stays framed heroically
    this.tempRight.crossVectors(this.tempUp, this.chaseForward).normalize();
    const carveLateralOffset = isWipeout ? 0 : clamp(state.edgeAngle * 0.55, -0.55, 0.55) + this.shotRail * 2.45;

    const camX = state.position.x - this.chaseForward.x * baseDist + this.tempRight.x * carveLateralOffset;
    const camZ = state.position.z - this.chaseForward.z * baseDist + this.tempRight.z * carveLateralOffset;

    // Account for true terrain elevation behind the rider so steep drops (e.g. Streif)
    // NEVER leave the camera grazing the snow behind Rudolf!
    const slopeGradY = state.surfaceNormal.y > 0.2
      ? -(state.surfaceNormal.x * this.chaseForward.x + state.surfaceNormal.z * this.chaseForward.z) / state.surfaceNormal.y
      : -0.18;
    const groundAtCamY = sampleGroundY
      ? sampleGroundY(camX, camZ)
      : state.position.y - slopeGradY * baseDist;

    const minHeightAboveRider = isWipeout
      ? 4.1
      : inTunnel
        ? 2.25 + speedRatio * 0.15
        : 3.05 + speedRatio * 0.35 - this.shotAir * 1.35 - this.shotRail * 1.1;
    const minHeightAboveCamSnow = isWipeout
      ? 3.5
      : inTunnel
        ? 2.05 + speedRatio * 0.12
        : 2.65 + speedRatio * 0.30 - this.shotRail * 0.95 - this.shotAir * 0.7;
    let camY = Math.max(
      state.position.y + minHeightAboveRider,
      groundAtCamY + minHeightAboveCamSnow,
    );
    if (inTunnel) {
      // Keep camera comfortably underneath the 9.0–9.5m vaulted mountain tunnel ceiling
      camY = Math.min(camY, groundAtCamY + 4.8);
    }

    this.desiredPos.set(camX, camY, camZ);

    // Look down along the actual approaching slope tangent so gates, gifts, ice & jumps read clearly
    const lookAhead = isWipeout ? 0.8 : (5.8 + speedRatio * 4.4) * (1 - 0.66 * this.shotRail - 0.26 * this.shotAir);
    const lookX = state.position.x + this.chaseForward.x * lookAhead;
    const lookZ = state.position.z + this.chaseForward.z * lookAhead;
    const groundAtLookY = sampleGroundY
      ? sampleGroundY(lookX, lookZ)
      : state.position.y + slopeGradY * lookAhead;
    const lookY = isWipeout
      ? state.position.y + 0.9
      : THREE.MathUtils.lerp(state.position.y + 0.92, groundAtLookY + 1.12, 0.62 - this.shotAir * 0.36);

    this.desiredLookAt.set(lookX, lookY, lookZ);

    if (state.inLoop) {
      const t = state.loopProgress ?? 0;
      const side = THREE.MathUtils.smoothstep(Math.min(t, 1 - t), 0, 0.21);
      const { x, y, z } = state.position;
      // Slide out alongside the luminous road, looking slightly into the ring.
      // Keep the post-damping terrain clearance below active throughout.
      this.desiredPos.lerp(this.tempVel.set(x + 18, y + 3 * state.surfaceNormal.y, z - 3.5 + 3 * state.surfaceNormal.z), side);
      this.desiredLookAt.lerp(this.tempVel.set(x, y + 1.3 * state.surfaceNormal.y, z), side);
    }

    const posSmooth = isWipeout ? 0.32 : 0.13;
    const lookSmooth = isWipeout ? 0.22 : 0.1;
    dampVec3(this.currentPos, this.posVelocity, this.desiredPos, posSmooth, safeDt);
    dampVec3(this.currentLookAt, this.lookVelocity, this.desiredLookAt, lookSmooth, safeDt);

    // Hard post-damp ground-clearance floor: guarantees the camera & near-plane can NEVER dip
    // underneath a steep snow crest or roller (no seeing through the underside of the slope!)
    if (sampleGroundY) {
      const groundAtCurrent = sampleGroundY(this.currentPos.x, this.currentPos.z);
      const midX = this.currentPos.x * 0.65 + state.position.x * 0.35;
      const midZ = this.currentPos.z * 0.65 + state.position.z * 0.35;
      const groundAtMid = sampleGroundY(midX, midZ);
      const minAllowedY = Math.max(groundAtCurrent + 1.55, groundAtMid + 0.95);
      if (this.currentPos.y < minAllowedY) {
        this.currentPos.y = minAllowedY;
        if (this.posVelocity.y < 0) this.posVelocity.y = 0;
      }
    }

    // Calm dynamic FOV up to 108 km/h keeps Rudolf crisp and sizeable. Turbo gates and real speed open it further.
    const rush = clamp((state.speed - 26) / 14, 0, 1) * 5 + this.surge * 9 * this.motionScale;
    const cruiseFov = 56 + speedRatio * 8;
    // The loop is filmed side-on from a set distance. A wider lens would only shrink Rudolf there, so the surge
    // waits for the way out and the portrait widening is taken back.
    const targetFov = isWipeout ? 57 : state.inLoop ? cruiseFov / pullback : cruiseFov + this.shotAir * 6.5 + rush;
    dampScalar(this.fovSpring, targetFov, 0.28, safeDt);

    // Gentle bank tilt on hard carves
    const targetBank = isWipeout ? 0 : clamp(-state.edgeAngle * 0.11 * (0.4 + speedRatio * 0.6), -0.085, 0.085);
    const bank = dampScalar(this.bankSpring, targetBank, 0.18, safeDt);

    // Keep speed feedback out of the tracking springs so the chase target stays steady.
    this.shakePhase += safeDt * 24;
    this.trauma = Math.max(0, this.trauma - safeDt * 1.65);
    const punch = Math.sin(Math.PI * this.perfectPunch / .12) * this.motionScale;
    this.perfectPunch = Math.max(0, this.perfectPunch - safeDt);
    this.applyCameraTransform(bank, thump - 0.055 * punch, pinch - 1.65 * punch, widen);

    // Rotational trauma^2 shake (smooth layered trig) + subtle rotational boost tremor (never clips geometry, B7.2)
    const shakeAmt = this.trauma * this.trauma * this.motionScale * this.shakeScale;
    const boostShake = this.boostLens * this.motionScale * this.shakeScale * 0.004;
    if (shakeAmt > 0.0005 || boostShake > 0.0002) {
      const t = this.shakePhase;
      const pitch = shakeAmt * 0.032 * (Math.sin(t * 1.7) * 0.6 + Math.sin(t * 3.1 + 1.1) * 0.4)
        + boostShake * Math.sin(t * 2.9);
      const yaw = shakeAmt * 0.026 * (Math.sin(t * 1.3 + 2.4) * 0.6 + Math.sin(t * 2.7 + 0.3) * 0.4);
      const roll = shakeAmt * 0.036 * (Math.sin(t * 2.1 + 0.7) * 0.65 + Math.sin(t * 3.7 + 2.0) * 0.35)
        + boostShake * 0.8 * Math.sin(t * 3.3 + 0.5);
      const shakeEuler = new THREE.Euler(pitch, yaw, roll, 'YXZ');
      this.bankQuat.setFromEuler(shakeEuler);
      this.camera.quaternion.multiply(this.bankQuat);
    }
  }

  /**
   * Distance from an interior origin along unit ray (dx, dy, dz) to the nearest wall of an axis-aligned room box.
   */
  private intersectInsideBox(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    minZ: number,
    maxZ: number,
  ): number {
    let tMin = Infinity;
    if (dx > 1e-5) tMin = Math.min(tMin, (maxX - ox) / dx);
    else if (dx < -1e-5) tMin = Math.min(tMin, (minX - ox) / dx);

    if (dy > 1e-5) tMin = Math.min(tMin, (maxY - oy) / dy);
    else if (dy < -1e-5) tMin = Math.min(tMin, (minY - oy) / dy);

    if (dz > 1e-5) tMin = Math.min(tMin, (maxZ - oz) / dz);
    else if (dz < -1e-5) tMin = Math.min(tMin, (minZ - oz) / dz);

    return Math.max(0.2, tMin);
  }

  /**
   * Slab ray-box intersection from outside an obstacle.
   */
  private intersectOutsideBox(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    minZ: number,
    maxZ: number,
  ): number {
    let tEnter = 0;
    let tExit = Infinity;

    const testAxis = (o: number, d: number, mn: number, mx: number): boolean => {
      if (Math.abs(d) < 1e-6) {
        return o >= mn && o <= mx;
      }
      let t1 = (mn - o) / d;
      let t2 = (mx - o) / d;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      tEnter = Math.max(tEnter, t1);
      tExit = Math.min(tExit, t2);
      return tEnter <= tExit;
    };

    if (!testAxis(ox, dx, minX, maxX)) return Infinity;
    if (!testAxis(oy, dy, minY, maxY)) return Infinity;
    if (!testAxis(oz, dz, minZ, maxZ)) return Infinity;

    return tExit >= 0 && tEnter >= 0 ? tEnter : Infinity;
  }

  private clampInsideChalet(pos: THREE.Vector3, bounds?: ChaletBounds, main = true): void {
    const b = {
      minX: bounds?.minX ?? DEFAULT_CHALET_BOUNDS.minX,
      maxX: bounds?.maxX ?? DEFAULT_CHALET_BOUNDS.maxX,
      minZ: bounds?.minZ ?? DEFAULT_CHALET_BOUNDS.minZ,
      maxZ: bounds?.maxZ ?? DEFAULT_CHALET_BOUNDS.maxZ,
      minY: bounds?.minY ?? DEFAULT_CHALET_BOUNDS.minY,
      maxY: bounds?.maxY ?? DEFAULT_CHALET_BOUNDS.maxY,
    };

    pos.x = clamp(pos.x, b.minX, b.maxX);
    pos.z = clamp(pos.z, b.minZ, b.maxZ);
    // Village barrel vaults run east-west. Their eaves are lowest near the Z walls.
    const across = (2 * pos.z - b.minZ - b.maxZ) / (b.maxZ - b.minZ);
    const ceiling = main ? Math.min(b.maxY, 7.29 - 0.32 * Math.abs(pos.x)) : b.maxY - 0.82 * across ** 2;
    pos.y = clamp(pos.y, b.minY, ceiling);
  }

  private applyCameraTransform(bankRadians: number, dip = 0, pinch = 0, widen = 0): void {
    this.camera.position.copy(this.currentPos);
    this.camera.position.y += dip;

    const fov = fitFov(this.fovSpring.value + pinch, this.camera.aspect) + widen;
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }

    this.lookMatrix.lookAt(this.currentPos, this.currentLookAt, this.tempUp);
    this.targetQuat.setFromRotationMatrix(this.lookMatrix);

    if (Math.abs(bankRadians) > 0.0002) {
      this.bankQuat.setFromAxisAngle(this.zAxis, bankRadians);
      this.targetQuat.multiply(this.bankQuat);
    }

    this.camera.quaternion.copy(this.targetQuat);
  }
}
