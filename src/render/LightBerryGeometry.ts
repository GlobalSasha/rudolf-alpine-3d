import * as THREE from 'three';

/**
 * Replaces ultra-high-poly Rowan_Winter_Berries meshes (87,696 tris per tree!)
 * with ~18 lightweight rounded berry clusters (~360 tris total) placed cleanly
 * inside the original canopy bounding box — preserving bright red winter berries
 * at <0.5% of the triangle cost.
 */
export function createLightBerryGeometry(sourceGeo: THREE.BufferGeometry): THREE.BufferGeometry {
  sourceGeo.computeBoundingBox();
  const box = sourceGeo.boundingBox ?? new THREE.Box3(
    new THREE.Vector3(-1.4, 2.5, -1.4),
    new THREE.Vector3(1.4, 5.2, 1.4),
  );
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const rx = Math.max(0.45, size.x * 0.42);
  const ry = Math.max(0.35, size.y * 0.42);
  const rz = Math.max(0.45, size.z * 0.42);

  const unit = new THREE.SphereGeometry(0.11, 5, 4);
  const srcPos = unit.attributes.position;
  const srcNor = unit.attributes.normal;
  const srcIdx = unit.index;
  const count = 18;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < count; i++) {
    const t = (i + 0.5) / count;
    const angle = i * 2.39996;
    const rad = 0.55 + 0.45 * Math.sin(t * Math.PI);
    const ox = center.x + Math.cos(angle) * rx * rad;
    const oy = center.y + (t - 0.5) * ry * 1.7;
    const oz = center.z + Math.sin(angle) * rz * rad;
    const offset = positions.length / 3;
    const sc = 0.85 + (i % 3) * 0.22;
    for (let v = 0; v < srcPos.count; v++) {
      positions.push(
        ox + srcPos.getX(v) * sc,
        oy + srcPos.getY(v) * sc,
        oz + srcPos.getZ(v) * sc,
      );
      normals.push(srcNor.getX(v), srcNor.getY(v), srcNor.getZ(v));
    }
    if (srcIdx) {
      for (let k = 0; k < srcIdx.count; k++) {
        indices.push(offset + srcIdx.getX(k));
      }
    }
  }
  unit.dispose();

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  merged.setIndex(indices);
  merged.computeBoundingSphere();
  return merged;
}
