import * as THREE from 'three';
import type { SurfaceSampler, TrackDefinition } from '../core/Contracts';

const GLACIER_SHEEN_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;

  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const GLACIER_SHEEN_FRAG = /* glsl */ `
  uniform vec3 uColor;
  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  void main() {
    vec2 centered = vUv * 2.0 - 1.0;
    float edgeFade = smoothstep(1.0, 0.35, length(centered));
    if (edgeFade <= 0.001) discard;

    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float fresnel = pow(1.0 - ndv, 3.2);

    // Subtle crisp ice-crystal shimmer & brushed skating-lane sheen (zero extra render passes)
    vec2 cell = floor(vWorldPos.xz * 2.8);
    float sparkle = pow(hash21(cell + floor(V.xz * 4.0)), 14.0) * 0.35;
    float streak = 0.78 + 0.22 * sin(vWorldPos.x * 0.65 + vWorldPos.z * 0.14);
    float intensity = edgeFade * streak * (0.06 + 0.30 * fresnel + sparkle);

    vec3 skyTint = mix(uColor, vec3(0.86, 0.95, 1.0), fresnel * 0.7);
    gl_FragColor = vec4(skyTint * intensity, intensity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * Zero-extra-pass Fresnel glacier sheen & ice-crystal reflection layer for Ultra mode.
 * Replaces multi-pass THREE.Reflector (which triggered mid-run shader stalls and re-rendered
 * the entire slope twice per frame) while preserving soft proximity-culled skating rinks.
 */
export class IceReflectionLayer {
  public readonly group = new THREE.Group();
  private readonly reflectors: Array<{
    mesh: THREE.Mesh<THREE.CircleGeometry, THREE.ShaderMaterial>;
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

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0xaad9f5) },
      },
      vertexShader: GLACIER_SHEEN_VERT,
      fragmentShader: GLACIER_SHEEN_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: true,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'GlacierIceSheen';
    mesh.userData.__excludeAO = true;
    mesh.position.set(centerX, mid.height + 0.045, centerZ);
    // CircleGeometry faces +Z; align +Z to planeNormal
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), planeNormal);
    mesh.quaternion.copy(q);
    mesh.visible = false;
    this.group.add(mesh);
    this.reflectors.push({ mesh, centerZ, halfSpanZ: length * 0.5 });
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
      r.mesh.material.dispose();
    }
    this.reflectors.length = 0;
    this.group.clear();
    this.group.removeFromParent();
  }
}
