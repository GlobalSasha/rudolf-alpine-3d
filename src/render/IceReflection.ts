import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import type { SurfaceSampler, TrackDefinition } from '../core/Contracts';

/**
 * Shimmering frost-tinted planar ice reflections for Apple Silicon / Ultra mode.
 * Mounts over flat/uniformly-sloped ice rinks (e.g. «Звёздный Альпбург» plaza)
 * and automatically culls itself when the rider is outside proximity range.
 */
export class IceReflectionLayer {
  public readonly group = new THREE.Group();
  private readonly reflectors: Array<{
    mesh: Reflector;
    centerZ: number;
    halfSpanZ: number;
  }> = [];
  private enabled = false;

  constructor(surface: SurfaceSampler, track: TrackDefinition) {
    this.group.name = 'UltraIceReflections';
    if (track.theme === 'magic_town' && track.iceZones.length > 0) {
      const zone = track.iceZones[0]!;
      const midZ = (zone.zStart + zone.zEnd) * 0.5;
      const mid = surface.sampleSurface(0, midZ);
      this.addRinkReflector(
        surface,
        midZ,
        Math.max(36, mid.trackHalfWidth * 1.7),
        Math.min(110, (zone.zEnd - zone.zStart) * 0.72),
        mid.centerX,
      );
    } else if (track.iceZones.length > 0) {
      // Mount crisp reflection patches on the widest glacier ice zones (skip tunnels)
      const tunnels = track.tunnels ?? [];
      for (const zone of track.iceZones) {
        const midZ = (zone.zStart + zone.zEnd) * 0.5;
        if (tunnels.some((t) => midZ >= t.zStart - 10 && midZ <= t.zEnd + 10)) continue;
        const len = zone.zEnd - zone.zStart;
        if (len < 65) continue;
        const mid = surface.sampleSurface(0, midZ);
        this.addRinkReflector(surface, midZ, mid.trackHalfWidth * 1.45, Math.min(len * 0.72, 76), mid.centerX);
        if (this.reflectors.length >= 2) break;
      }
    }
  }

  private addRinkReflector(
    surface: SurfaceSampler,
    centerZ: number,
    width: number,
    length: number,
    centerX = 0,
  ): void {
    const mid = surface.sampleSurface(centerX, centerZ);
    const front = surface.sampleSurface(centerX, centerZ + length * 0.45);
    const back = surface.sampleSurface(centerX, centerZ - length * 0.45);
    const slopeVec = new THREE.Vector3(
      front.centerX - back.centerX,
      front.height - back.height,
      length * 0.9,
    ).normalize();
    const rightVec = new THREE.Vector3(1, 0, 0);
    const planeNormal = new THREE.Vector3().crossVectors(slopeVec, rightVec).normalize();
    if (planeNormal.y < 0) planeNormal.negate();

    const geo = new THREE.CircleGeometry(1, 36);
    geo.scale(width * 0.5, length * 0.5, 1);

    const reflector = new Reflector(geo, {
      color: 0xaad9f5,
      textureWidth: 512,
      textureHeight: 512,
      clipBias: 0.004,
    });
    // Blend softly over the procedural Voronoi glacier ice underneath
    const mat = reflector.material as THREE.ShaderMaterial;
    mat.transparent = true;
    mat.depthWrite = false;
    mat.blending = THREE.AdditiveBlending;
    // Scale down reflection intensity gently so ice cracks & snow lighting remain crisp
    if (mat.fragmentShader.includes('gl_FragColor = vec4( blendOverlay')) {
      mat.fragmentShader = mat.fragmentShader.replace(
        'gl_FragColor = vec4( blendOverlay( base.rgb, color ), 1.0 );',
        'gl_FragColor = vec4( blendOverlay( base.rgb, color ) * 0.28, 0.28 );',
      );
      mat.needsUpdate = true;
    }

    reflector.position.set(centerX, mid.height + 0.045, centerZ);
    // CircleGeometry faces +Z; align +Z to planeNormal
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), planeNormal);
    reflector.quaternion.copy(q);
    reflector.visible = false;
    this.group.add(reflector);
    this.reflectors.push({ mesh: reflector, centerZ, halfSpanZ: length * 0.5 });
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      for (const r of this.reflectors) r.mesh.visible = false;
    }
  }

  public update(riderZ: number): void {
    if (!this.enabled) return;
    for (const r of this.reflectors) {
      r.mesh.visible = Math.abs(riderZ - r.centerZ) < r.halfSpanZ + 175;
    }
  }

  public prepareForCompile(): () => void {
    const prev = this.reflectors.map((r) => r.mesh.visible);
    if (this.enabled) {
      for (const r of this.reflectors) r.mesh.visible = true;
    }
    return () => {
      for (let i = 0; i < this.reflectors.length; i++) {
        this.reflectors[i]!.mesh.visible = prev[i]!;
      }
    };
  }

  public getReflectorCount(): number {
    return this.reflectors.length;
  }

  public dispose(): void {
    for (const r of this.reflectors) {
      r.mesh.removeFromParent();
      r.mesh.geometry.dispose();
      r.mesh.dispose();
    }
    this.reflectors.length = 0;
    this.group.clear();
    this.group.removeFromParent();
  }
}
