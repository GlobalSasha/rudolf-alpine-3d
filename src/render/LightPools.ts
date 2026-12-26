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
