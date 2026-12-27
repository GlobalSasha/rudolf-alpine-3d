import type { ChaletBounds } from '../player/CameraController';

export const VILLAGE_ROOMS = {
  pub: { minX: -19.5, maxX: -8.5, minZ: -35, maxZ: -25, minY: 0.4, maxY: 4.2 },
  grumm: { minX: 10.5, maxX: 19.5, minZ: -32.25, maxZ: -23.75, minY: 0.4, maxY: 3.9 },
} as const;

export const VILLAGE_SNOW_EXCLUSIONS = [
  { minX: -19.8, maxX: -8.2, minZ: -35.3, maxZ: -24.7, minY: -0.5, maxY: 5.4 },
  { minX: 10.2, maxX: 19.8, minZ: -32.55, maxZ: -23.45, minY: -0.5, maxY: 5.1 },
] as const;

export function containsXZ(b: ChaletBounds, x: number, z: number, padding = 0): boolean {
  return x >= b.minX - padding && x <= b.maxX + padding && z >= b.minZ - padding && z <= b.maxZ + padding;
}

export function villageFloor(x: number, z: number, padding = 0): boolean {
  return containsXZ(VILLAGE_ROOMS.pub, x, z, padding) || containsXZ(VILLAGE_ROOMS.grumm, x, z, padding);
}
