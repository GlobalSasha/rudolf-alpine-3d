import * as THREE from 'three';
import type { GearType, RiderState, SurfaceSample } from '../core/Contracts';

/** Half width and half length of the patch each gear shades, m */
const FOOTPRINT: Record<GearType, [number, number]> = {
  ski: [0.46, 1.0],
  snowboard: [0.42, 0.95],
  sled: [0.55, 0.85],
  saucer: [0.62, 0.62],
};
const FADE_HEIGHT = 7;

/** A crisp dark patch under the gear on the snow that grows, softens and fades as the rider climbs away from it. */
export function contactShadowAt(height: number): { spread: number; softness: number; opacity: number } {
  const h = Math.max(0, Math.min(1, height / FADE_HEIGHT));
  return { spread: 1 + 1.5 * h, softness: 0.45 + 0.55 * Math.min(1, h * 3), opacity: 0.7 * (1 - h) ** 1.7 };
}

/** One blended quad laid on the terrain. It also grounds Rudolf where real shadows are off to save the GPU. */
export class ContactShadow {
  public readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly up = new THREE.Vector3();
  private readonly side = new THREE.Vector3();
  private readonly ahead = new THREE.Vector3();
  private readonly basis = new THREE.Matrix4();

  constructor() {
    const material = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0x0c2452) },
        uOpacity: { value: 0 },
        uSoftness: { value: 0.45 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vPos;
        void main() {
          vPos = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uOpacity;
        uniform float uSoftness;
        varying vec2 vPos;
        void main() {
          float shade = uOpacity * (1.0 - smoothstep(1.0 - uSoftness, 1.0, length(vPos)));
          #ifdef TONE_MAPPING
            // Straight to the screen the blend works on encoded colours, where the same alpha looks much darker
            shade = 1.0 - pow(1.0 - shade, 0.5);
          #endif
          gl_FragColor = vec4(uColor, shade);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -8,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
    this.mesh.name = 'RiderContactShadow';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.visible = false;
  }

  public update(r: RiderState, ground: SurfaceSample): void {
    const { spread, softness, opacity } = contactShadowAt(r.position.y - ground.height);
    this.mesh.visible = opacity > 0.02 && !r.inLoop;
    if (!this.mesh.visible) return;

    this.up.set(ground.normal.x, ground.normal.y, ground.normal.z);
    this.ahead.set(r.heading.x, r.heading.y, r.heading.z);
    this.side.crossVectors(this.ahead, this.up).normalize();
    this.ahead.crossVectors(this.up, this.side);
    const [halfWidth, halfLength] = FOOTPRINT[r.gear];
    // The plane's own axes: X across the skis, Y along them, Z off the snow
    this.basis.makeBasis(this.side, this.ahead, this.up);
    this.mesh.quaternion.setFromRotationMatrix(this.basis);
    this.mesh.scale.set(halfWidth * spread, halfLength * spread, 1);
    this.mesh.position.set(r.position.x, ground.height, r.position.z).addScaledVector(this.up, 0.03);
    this.mesh.material.uniforms.uOpacity.value = opacity;
    this.mesh.material.uniforms.uSoftness.value = softness;
  }

  public hide(): void {
    this.mesh.visible = false;
  }

  public dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
