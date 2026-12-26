import * as THREE from 'three';
import type { Vec3 } from '../core/Contracts';

export interface LightPool extends Vec3 {
  radius: number;
  radiusZ?: number;
  normal?: Vec3;
}

export function radialTexture(size: number, stops: Array<[number, string]>): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const half = size / 2;
    const gradient = ctx.createRadialGradient(half, half, 0, half, half, half);
    for (const [offset, color] of stops) gradient.addColorStop(offset, color);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
  }
  return new THREE.CanvasTexture(canvas);
}

/** Static decals share one mesh per world, including the tilted streets of Alpine town. */
export class LightPools extends THREE.InstancedMesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> {
  constructor(pools: LightPool[]) {
    const map = typeof document === 'undefined' ? null : radialTexture(64, [
      [0, 'rgba(255,255,255,1)'],
      [0.26, 'rgba(255,255,255,0.73)'],
      [0.60, 'rgba(255,255,255,0.22)'],
      [1, 'rgba(255,255,255,0)'],
    ]);
    const material = new THREE.MeshBasicMaterial({
      map, color: 0xffae50, transparent: true, opacity: 0.24,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
      fog: false,
    });
    super(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), material, pools.length);
    this.name = 'LanternLightPools';
    this.userData.__excludeAO = true;
    const up = new THREE.Vector3(0, 1, 0);
    const normal = new THREE.Vector3();
    const transform = new THREE.Object3D();
    pools.forEach((pool, i) => {
      transform.position.set(pool.x, pool.y, pool.z);
      transform.quaternion.setFromUnitVectors(up, normal.copy(pool.normal ?? up).normalize());
      transform.scale.set(pool.radius, 1, pool.radiusZ ?? pool.radius);
      transform.updateMatrix();
      this.setMatrixAt(i, transform.matrix);
    });
  }

  override dispose(): this {
    this.material.map?.dispose();
    this.material.dispose();
    this.geometry.dispose();
    super.dispose();
    return this;
  }
}

/** One billboard batch per world. Only the clock changes after construction. */
export class ChimneySmoke extends THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  constructor(origins: THREE.Vector3[]) {
    const stacks = Math.min(16, origins.length);
    const perStack = stacks <= 6 ? 16 : 8;
    const map = typeof document === 'undefined' ? null : radialTexture(64, [
      [0, 'rgba(255,255,255,1)'], [0.38, 'rgba(255,255,255,0.64)'],
      [0.76, 'rgba(255,255,255,0.11)'], [1, 'rgba(255,255,255,0)'],
    ]);
    const material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uTime: { value: 0 }, uPuff: { value: map } },
      vertexShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv;
        varying float vFade;
        void main() {
          float id = float(gl_InstanceID);
          float stack = floor(id / ${perStack}.0);
          float seed = fract(stack * 0.618);
          float age = fract(id / ${perStack}.0 + seed + uTime * (0.112 + 0.025 * seed));
          float turn = age * 6.8 - uTime * 0.68 + seed * 12.0;
          vec3 center = instanceMatrix[3].xyz;
          center += age * vec3(3.2 * age + 0.85 * sin(turn), 7.6 + seed, 1.1 + 0.58 * cos(turn));
          vec4 eye = modelViewMatrix * vec4(center, 1.0);
          eye.xy += position.xy * (0.96 + 3.5 * age);
          gl_Position = projectionMatrix * eye;
          vUv = uv;
          vFade = smoothstep(0.0, 0.09, age) * (1.0 - smoothstep(0.18, 1.0, age))
                * (1.0 - smoothstep(140.0, 440.0, -eye.z));
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uPuff;
        varying vec2 vUv;
        varying float vFade;
        void main() {
          gl_FragColor = vec4(0.64, 0.68, 0.77, texture2D(uPuff, vUv).a * vFade * ${perStack === 8 ? '0.34' : '0.19'});
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    super(new THREE.PlaneGeometry(), material, stacks * perStack);
    this.name = 'Smoke_ChimneyWisp';
    this.userData.__excludeAO = true;
    this.frustumCulled = false;
    const transform = new THREE.Matrix4();
    for (let i = 0; i < stacks; i++) {
      transform.makeTranslation(origins[Math.floor(i * origins.length / stacks)]);
      for (let j = 0; j < perStack; j++) this.setMatrixAt(i * perStack + j, transform);
    }
  }

  update(time: number): void {
    this.material.uniforms.uTime.value = time;
  }

  override dispose(): this {
    this.material.uniforms.uPuff.value?.dispose();
    this.material.dispose();
    this.geometry.dispose();
    super.dispose();
    return this;
  }
}
