import * as THREE from 'three';
import type { RiderState } from '../core/Contracts';
import type { SnowUniforms } from './SnowMaterial';

const GRID_SIZE = 256;
const CELL_SIZE = 0.30; // 0.30 m/texel -> 76.8 m x 76.8 m rolling high-res window
export const DEFORM_WORLD_SPAN = GRID_SIZE * CELL_SIZE;
const SHIFT_THRESHOLD_CELLS = 28;

const clampByte = (v: number): number => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));

/**
 * Real-time rolling 3D snow deformation heightmap (Apple Silicon / Ultra profile).
 *
 * Encodes a 76.8 m x 76.8 m texel-snapped world window around the rider:
 *   R = carved trench depth   (0..1 -> up to 0.28 m depression)
 *   G = pushed-up snow rim    (0..1 -> up to 0.12 m raised bank)
 *   B = compacted track sheen (0..1)
 *
 * Zero extra FBO render passes — direct RGBA DataTexture update over Unified Memory,
 * read by SnowMaterial in both vertex displacement and fragment normal/cavity shading.
 */
export class SnowDeformationSystem {
  public readonly texture: THREE.DataTexture;
  public readonly origin = new THREE.Vector2(0, 0);

  private readonly data = new Uint8Array(GRID_SIZE * GRID_SIZE * 4);
  private readonly scratch = new Uint8Array(GRID_SIZE * GRID_SIZE * 4);
  private originCellX = -GRID_SIZE / 2;
  private originCellZ = -GRID_SIZE / 2;
  private initialized = false;
  private enabled = false;
  private dirty = false;
  private frameTick = 0;
  private forceFlush = false;

  private prevRiderValid = false;
  private prevRiderX = 0;
  private prevRiderZ = 0;
  private wasInAir = false;
  private wasWipeout = false;

  constructor() {
    this.texture = new THREE.DataTexture(
      this.data,
      GRID_SIZE,
      GRID_SIZE,
      THREE.RGBAFormat,
      THREE.UnsignedByteType,
    );
    this.texture.wrapS = THREE.ClampToEdgeWrapping;
    this.texture.wrapT = THREE.ClampToEdgeWrapping;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;
    this.texture.colorSpace = THREE.NoColorSpace;
    this.texture.needsUpdate = true;
    this.syncOrigin();
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.prevRiderValid = false;
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public clear(): void {
    this.data.fill(0);
    this.initialized = false;
    this.prevRiderValid = false;
    this.wasInAir = false;
    this.wasWipeout = false;
    this.frameTick = 0;
    this.forceFlush = false;
    this.texture.needsUpdate = true;
    this.dirty = false;
  }

  /** Bind this deformation heightmap to a SnowMaterial uniform block. */
  public bindUniforms(uniforms: SnowUniforms): void {
    uniforms.uDeformMap.value = this.texture;
    uniforms.uDeformOrigin.value.copy(this.origin);
    uniforms.uDeformSize.value = DEFORM_WORLD_SPAN;
    uniforms.uDeformEnabled.value = this.enabled ? 1.0 : 0.0;
  }

  /** Center or roll the heightmap window cleanly without smearing existing tracks. */
  public updateFocus(worldX: number, worldZ: number): void {
    if (!this.enabled) return;
    const targetCellX = Math.floor(worldX / CELL_SIZE) - (GRID_SIZE >> 1);
    const targetCellZ = Math.floor(worldZ / CELL_SIZE) - (GRID_SIZE >> 1);

    if (!this.initialized) {
      this.originCellX = targetCellX;
      this.originCellZ = targetCellZ;
      this.data.fill(0);
      this.initialized = true;
      this.syncOrigin();
      this.dirty = true;
      this.forceFlush = true;
      return;
    }

    const dx = targetCellX - this.originCellX;
    const dz = targetCellZ - this.originCellZ;
    if (Math.abs(dx) < SHIFT_THRESHOLD_CELLS && Math.abs(dz) < SHIFT_THRESHOLD_CELLS) {
      return;
    }

    if (Math.abs(dx) >= GRID_SIZE || Math.abs(dz) >= GRID_SIZE) {
      this.data.fill(0);
    } else {
      this.scratch.fill(0);
      const srcStartX = Math.max(0, dx);
      const srcEndX = Math.min(GRID_SIZE, GRID_SIZE + dx);
      const srcStartZ = Math.max(0, dz);
      const srcEndZ = Math.min(GRID_SIZE, GRID_SIZE + dz);
      const rowBytes = (srcEndX - srcStartX) * 4;
      for (let sz = srcStartZ; sz < srcEndZ; sz++) {
        const dstZ = sz - dz;
        const dstStartX = srcStartX - dx;
        const srcOff = (sz * GRID_SIZE + srcStartX) * 4;
        const dstOff = (dstZ * GRID_SIZE + dstStartX) * 4;
        this.scratch.set(this.data.subarray(srcOff, srcOff + rowBytes), dstOff);
      }
      this.data.set(this.scratch);
    }

    this.originCellX = targetCellX;
    this.originCellZ = targetCellZ;
    this.syncOrigin();
    this.dirty = true;
    this.forceFlush = true;
  }

  /** Stamp gear-specific 3D snow grooves, raised carve berms, and crash craters. */
  public stampRider(rider: RiderState): void {
    if (!this.enabled) return;
    const { x, z } = rider.position;
    this.updateFocus(x, z);

    const onSnow = (rider.mode === 'ground' || rider.mode === 'wipeout') && !rider.grinding && !rider.inLoop;
    if (rider.mode === 'air' || rider.grinding || rider.inLoop) {
      this.wasInAir = rider.mode === 'air';
      this.prevRiderValid = false;
      this.flush();
      return;
    }

    // Impact crater on landing from air or entering wipeout
    if (this.wasInAir && rider.mode === 'ground') {
      this.stampCrater(x, z, 0.85, 0.78, 0.65);
    }
    if (!this.wasWipeout && rider.mode === 'wipeout') {
      this.stampCrater(x, z, 1.25, 1.0, 0.88);
    }
    this.wasInAir = false;
    this.wasWipeout = rider.mode === 'wipeout';

    if (!onSnow || rider.snowType === 'ice') {
      this.prevRiderValid = false;
      this.flush();
      return;
    }

    // Forward & right unit vectors on the XZ plane
    const hx = rider.heading.x;
    const hz = rider.heading.z;
    const hLen = Math.hypot(hx, hz) || 1;
    const fx = hx / hLen;
    const fz = hz / hLen;
    const rx = fz;
    const rz = -fx;

    const powderBoost = rider.snowType === 'powder' ? 1.22 : 0.92;
    const carveFactor = Math.min(1, Math.abs(rider.edgeAngle) * 1.15 + Math.abs(rider.lateralSkid) * 0.14);
    const carveSide = rider.edgeAngle >= 0 ? 1 : -1;

    const x0 = this.prevRiderValid ? this.prevRiderX : x;
    const z0 = this.prevRiderValid ? this.prevRiderZ : z;
    const dist = Math.hypot(x - x0, z - z0);
    const steps = dist > 6 ? 1 : Math.max(1, Math.ceil(dist / 0.18));

    for (let s = 1; s <= steps; s++) {
      const u = s / steps;
      const px = x0 + (x - x0) * u;
      const pz = z0 + (z - z0) * u;

      if (rider.mode === 'wipeout') {
        this.stampCrater(px, pz, 0.95, 0.82 * powderBoost, 0.72);
        continue;
      }

      if (rider.gear === 'ski') {
        // Two sharp parallel ski grooves + raised snow rim along outer carving edge
        const halfStance = 0.24;
        const depth = (0.58 + 0.34 * carveFactor) * powderBoost;
        for (const side of [-1, 1]) {
          const sx = px + rx * halfStance * side;
          const sz = pz + rz * halfStance * side;
          this.stampTrench(sx, sz, 0.24, depth, 0.42 + 0.4 * carveFactor);
        }
        // Extra pushed-up snow bank on the outside of the turn
        const bankOff = halfStance + 0.36;
        this.stampRim(
          px + rx * bankOff * carveSide,
          pz + rz * bankOff * carveSide,
          0.38,
          (0.35 + 0.58 * carveFactor) * powderBoost,
        );
      } else if (rider.gear === 'snowboard') {
        // One bold wide board groove + dramatic powder berm on the carving heel/toe edge
        const width = 0.36 + 0.24 * carveFactor;
        const depth = (0.64 + 0.36 * carveFactor) * powderBoost;
        this.stampTrench(px, pz, width, depth, 0.55 + 0.35 * carveFactor);
        const bankOff = width + 0.28;
        this.stampRim(
          px + rx * bankOff * carveSide,
          pz + rz * bankOff * carveSide,
          0.46,
          (0.45 + 0.55 * carveFactor) * powderBoost,
        );
      } else if (rider.gear === 'sled') {
        // Twin crisp steel runner tracks + gentle center hull brush
        for (const side of [-1, 1]) {
          this.stampTrench(px + rx * 0.34 * side, pz + rz * 0.34 * side, 0.22, 0.72 * powderBoost, 0.48);
        }
        this.stampTrench(px, pz, 0.30, 0.24 * powderBoost, 0.12);
      } else {
        // Saucer: wide smooth rounded bowl track with symmetric snow rims
        this.stampTrench(px, pz, 0.48, 0.62 * powderBoost, 0.68);
      }
    }

    this.prevRiderX = x;
    this.prevRiderZ = z;
    this.prevRiderValid = true;
    this.flush();
  }

  /** Stamp a crisp yard footstep impression. */
  public stampFootstep(x: number, z: number): void {
    if (!this.enabled) return;
    this.updateFocus(x, z);
    this.stampTrench(x, z, 0.28, 0.64, 0.44);
    this.flush();
  }

  /** Stamp a rounded crater (e.g. snowball splash, landing, crash). */
  public stampCrater(worldX: number, worldZ: number, radius = 0.9, depth = 0.85, rim = 0.7): void {
    if (!this.enabled) return;
    this.updateFocus(worldX, worldZ);
    this.stampTrench(worldX, worldZ, radius, depth, rim);
    this.forceFlush = true;
    this.flush(true);
  }

  /** Sample current encoded depth [0..1] at a world coordinate (useful for tests & QA). */
  public sampleDepthAt(worldX: number, worldZ: number): number {
    const cx = Math.floor(worldX / CELL_SIZE) - this.originCellX;
    const cz = Math.floor(worldZ / CELL_SIZE) - this.originCellZ;
    if (cx < 0 || cx >= GRID_SIZE || cz < 0 || cz >= GRID_SIZE) return 0;
    return this.data[(cz * GRID_SIZE + cx) * 4] / 255;
  }

  /** Sample current encoded rim height [0..1] at a world coordinate. */
  public sampleRimAt(worldX: number, worldZ: number): number {
    const cx = Math.floor(worldX / CELL_SIZE) - this.originCellX;
    const cz = Math.floor(worldZ / CELL_SIZE) - this.originCellZ;
    if (cx < 0 || cx >= GRID_SIZE || cz < 0 || cz >= GRID_SIZE) return 0;
    return this.data[(cz * GRID_SIZE + cx) * 4 + 1] / 255;
  }

  private stampTrench(worldX: number, worldZ: number, radius: number, depth: number, rimStrength: number): void {
    const outerR = radius * 1.9;
    const fcx = (worldX / CELL_SIZE) - this.originCellX;
    const fcz = (worldZ / CELL_SIZE) - this.originCellZ;
    const rCells = Math.ceil(outerR / CELL_SIZE) + 1;
    const minX = Math.max(1, Math.floor(fcx - rCells));
    const maxX = Math.min(GRID_SIZE - 2, Math.ceil(fcx + rCells));
    const minZ = Math.max(1, Math.floor(fcz - rCells));
    const maxZ = Math.min(GRID_SIZE - 2, Math.ceil(fcz + rCells));

    for (let cz = minZ; cz <= maxZ; cz++) {
      const dz = (cz + 0.5 - fcz) * CELL_SIZE;
      for (let cx = minX; cx <= maxX; cx++) {
        const dx = (cx + 0.5 - fcx) * CELL_SIZE;
        const d = Math.hypot(dx, dz);
        if (d >= outerR) continue;

        const idx = (cz * GRID_SIZE + cx) * 4;
        if (d < radius) {
          const u = 1 - d / radius;
          const profile = u * u * (3 - 2 * u);
          const nextD = clampByte(depth * profile * 255);
          if (nextD > this.data[idx]) {
            this.data[idx] = nextD;
            // Inside the carved trench, clear prior raised rims smoothly
            this.data[idx + 1] = Math.round(this.data[idx + 1] * (1 - profile * 0.75));
            this.data[idx + 2] = Math.max(this.data[idx + 2], clampByte(profile * 220));
            this.dirty = true;
          }
        } else {
          // Outer displaced snow berm ring right alongside the groove
          const u = (d - radius) / (outerR - radius);
          const ring = Math.sin(u * Math.PI);
          const nextRim = clampByte(rimStrength * ring * 255);
          if (nextRim > this.data[idx + 1] && this.data[idx] < 65) {
            this.data[idx + 1] = nextRim;
            this.dirty = true;
          }
        }
      }
    }
  }

  private stampRim(worldX: number, worldZ: number, radius: number, rimStrength: number): void {
    const fcx = (worldX / CELL_SIZE) - this.originCellX;
    const fcz = (worldZ / CELL_SIZE) - this.originCellZ;
    const rCells = Math.ceil(radius / CELL_SIZE) + 1;
    const minX = Math.max(1, Math.floor(fcx - rCells));
    const maxX = Math.min(GRID_SIZE - 2, Math.ceil(fcx + rCells));
    const minZ = Math.max(1, Math.floor(fcz - rCells));
    const maxZ = Math.min(GRID_SIZE - 2, Math.ceil(fcz + rCells));

    for (let cz = minZ; cz <= maxZ; cz++) {
      const dz = (cz + 0.5 - fcz) * CELL_SIZE;
      for (let cx = minX; cx <= maxX; cx++) {
        const dx = (cx + 0.5 - fcx) * CELL_SIZE;
        const d = Math.hypot(dx, dz);
        if (d >= radius) continue;
        const u = 1 - d / radius;
        const bump = u * u * (3 - 2 * u);
        const idx = (cz * GRID_SIZE + cx) * 4;
        const nextRim = clampByte(rimStrength * bump * 255);
        if (nextRim > this.data[idx + 1] && this.data[idx] < 55) {
          this.data[idx + 1] = nextRim;
          this.dirty = true;
        }
      }
    }
  }

  private syncOrigin(): void {
    this.origin.set(this.originCellX * CELL_SIZE, this.originCellZ * CELL_SIZE);
  }

  private flush(force = false): void {
    if (!this.dirty) return;
    if (force || this.forceFlush || (this.frameTick++ & 1) === 0) {
      this.texture.needsUpdate = true;
      this.dirty = false;
      this.forceFlush = false;
    }
  }

  public dispose(): void {
    this.texture.dispose();
  }
}
