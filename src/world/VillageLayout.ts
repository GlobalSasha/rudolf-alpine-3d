import type { ChaletBounds } from '../player/CameraController';

export const SAVOYARD_FLOOR_Y = 1.35;

export const VILLAGE_ROOMS = {
  pub: { minX: -19.5, maxX: -8.5, minZ: -35, maxZ: -25, minY: 0.4, maxY: 4.2 },
  grumm: { minX: 10.5, maxX: 19.5, minZ: -32.25, maxZ: -23.75, minY: 0.4, maxY: 3.9 },
  savoyard: { minX: 11.5, maxX: 20.5, minZ: -54.0, maxZ: -46.0, minY: SAVOYARD_FLOOR_Y + 0.45, maxY: SAVOYARD_FLOOR_Y + 3.45 },
} as const;

export const SAVOYARD_PORCH = { minX: 14.1, maxX: 17.5, minZ: -46.0, maxZ: -44.2 } as const;
export const SAVOYARD_STAIRS = { minX: 14.4, maxX: 17.2, topZ: -44.2, bottomZ: -41.2 } as const;

export const VILLAGE_SNOW_EXCLUSIONS = [
  { minX: -19.8, maxX: -8.2, minZ: -35.3, maxZ: -24.7, minY: -0.5, maxY: 5.4 },
  { minX: 10.2, maxX: 19.8, minZ: -32.55, maxZ: -23.45, minY: -0.5, maxY: 5.1 },
  { minX: 11.2, maxX: 20.8, minZ: -54.3, maxZ: -45.7, minY: SAVOYARD_FLOOR_Y - 0.55, maxY: SAVOYARD_FLOOR_Y + 5.05 },
] as const;

export function containsXZ(b: ChaletBounds, x: number, z: number, padding = 0): boolean {
  return x >= b.minX - padding && x <= b.maxX + padding && z >= b.minZ - padding && z <= b.maxZ + padding;
}

export function villageFloor(x: number, z: number, padding = 0): boolean {
  return (
    containsXZ(VILLAGE_ROOMS.pub, x, z, padding) ||
    containsXZ(VILLAGE_ROOMS.grumm, x, z, padding) ||
    containsXZ(VILLAGE_ROOMS.savoyard, x, z, padding)
  );
}

/**
 * Exact walkable floor elevation (Y) across village interiors, the raised Savoyard porch,
 * and its grand exterior staircase. Returns `null` when standing on outdoor snow/cobbles.
 */
export function villageWalkHeight(x: number, z: number): number | null {
  if (containsXZ(VILLAGE_ROOMS.pub, x, z, 0.1) || containsXZ(VILLAGE_ROOMS.grumm, x, z, 0.1)) {
    return 0;
  }
  if (containsXZ(VILLAGE_ROOMS.savoyard, x, z, 0.1) || containsXZ(SAVOYARD_PORCH, x, z, 0.05)) {
    return SAVOYARD_FLOOR_Y;
  }
  if (
    x >= SAVOYARD_STAIRS.minX &&
    x <= SAVOYARD_STAIRS.maxX &&
    z >= SAVOYARD_STAIRS.topZ &&
    z <= SAVOYARD_STAIRS.bottomZ
  ) {
    const t = (SAVOYARD_STAIRS.bottomZ - z) / (SAVOYARD_STAIRS.bottomZ - SAVOYARD_STAIRS.topZ);
    return SAVOYARD_FLOOR_Y * Math.max(0, Math.min(1, t));
  }
  return null;
}
