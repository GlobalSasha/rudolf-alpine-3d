import type { RiderState, SurfaceSampler, Vec3 } from '../core/Contracts';

export const NEAR_MISS_POINTS = 150;
/** A snowball flying by this close (m, centre to centre) counts as a near miss on top of the dodge. */
export const SNOWBALL_NEAR_MISS = 2;
const GIFT_PICKUP_RADIUS = 2.05;

const RIDER_RADIUS = 0.36;
const RIDER_HEIGHT = 1.74;
/** Widest gap between Rudolf and the obstacle that still counts, m */
const MARGIN = 1.05;
const MIN_SPEED = 12.5;
/** Seconds between two callouts, however dense the forest is */
const PAUSE = 0.5;
/** Seconds before the same fence or penguin can count again. Trees, rocks and snowmen pay once a run. */
const REPEAT = 4;

/** Something that moves along with the rider. `radius` is the distance at which it would bump into Rudolf. */
export interface MovingObstacle extends Vec3 {
  id: string;
  radius: number;
  halfLength: number;
}

export interface NearMissEvent extends Vec3 {
  /** Side the obstacle went by on, along world X */
  side: -1 | 1;
}

/** Closest approach so far to a fence or a penguin */
interface Brush {
  gap: number;
  rest: number;
}

/** Spots fast, close passes that end without contact. */
export class NearMissTracker {
  private readonly paid = new Set<string>();
  private readonly brushes = new Map<string, Brush>();
  private last: Vec3 | null = null;
  private pause = 0;

  public reset(): void {
    this.paid.clear();
    this.brushes.clear();
    this.last = null;
    this.pause = 0;
  }

  public update(
    dt: number, r: RiderState, surface: SurfaceSampler, movers: readonly MovingObstacle[] = [],
  ): NearMissEvent | null {
    const from = this.last;
    this.last = { ...r.position };
    this.pause = Math.max(0, this.pause - dt);
    for (const b of this.brushes.values()) b.rest = Math.max(0, b.rest - dt);

    const riding = r.mode === 'ground' || r.mode === 'air';
    if (!from || !riding || r.inLoop || r.protectTimer > 0 || r.speed < MIN_SPEED) {
      for (const b of this.brushes.values()) b.gap = Infinity;
      return null;
    }
    const event = this.passed(from, r, surface) ?? this.brushedFence(r, surface) ?? this.brushedMover(r, movers);
    if (!event || this.pause > 0) return null;
    this.pause = PAUSE;
    return event;
  }

  /** Trees, rocks, poles and snowmen are judged as the rider crosses their station. */
  private passed(from: Vec3, r: RiderState, surface: SurfaceSampler): NearMissEvent | null {
    const to = r.position;
    const dz = to.z - from.z;
    if (dz <= 0 || dz > 8) return null;
    const snowmen = (surface.getFeatures?.() ?? []).filter(f => f.kind === 'snowman' || f.kind === 'ice_block');
    // Features carry the air needed to clear them, not their full height.
    const obstacles = [
      ...surface.getObstaclesNear(from.z + dz / 2, dz / 2),
      ...snowmen.map(f => ({ ...f, height: 1.5 })),
    ];
    for (const o of obstacles) {
      if (o.z <= from.z || o.z > to.z || this.paid.has(o.id)) continue;
      if (r.lastImpact?.obstacleId === o.id || r.lastFeature?.featureId === o.id) continue;
      const t = (o.z - from.z) / dz;
      const x = from.x + (to.x - from.x) * t;
      const y = from.y + (to.y - from.y) * t;
      const aside = Math.max(0, Math.abs(x - o.x) - o.radius);
      const above = Math.max(0, y - (o.y + o.height), o.y - (y + RIDER_HEIGHT));
      const gap = Math.hypot(aside, above) - RIDER_RADIUS;
      if (gap <= 0 || gap > MARGIN) continue;
      this.paid.add(o.id);
      const side = o.x >= x ? 1 : -1;
      return { side, x: x + side * RIDER_RADIUS, y: y + 0.5, z: to.z };
    }
    return null;
  }

  private brushedFence(r: RiderState, surface: SurfaceSampler): NearMissEvent | null {
    const p = r.position;
    const segments = surface.getFenceSegments?.() ?? [];
    for (let i = 0; i < segments.length; i++) {
      const { zStart, zEnd, outerSide: side, margin } = segments[i];
      const near = p.z >= zStart && p.z <= zEnd;
      if (!near && !this.brushes.has('fence-' + i)) continue;
      const s = surface.sampleSurface(p.x, p.z);
      const gap = near && p.y - s.height < 2.1
        ? side * (s.centerX + side * (s.trackHalfWidth + margin) - p.x) - RIDER_RADIUS
        : Infinity;
      if (this.brushed('fence-' + i, gap)) return { side, x: p.x + side * RIDER_RADIUS, y: p.y + 0.5, z: p.z };
    }
    return null;
  }

  private brushedMover(r: RiderState, movers: readonly MovingObstacle[]): NearMissEvent | null {
    const p = r.position;
    for (const m of movers) {
      const dx = m.x - p.x;
      const dz = Math.max(0, Math.abs(m.z - p.z) - m.halfLength);
      const gap = Math.abs(m.y - p.y) < 1.8 ? Math.hypot(dx, dz) - m.radius : Infinity;
      if (this.brushed(m.id, gap)) {
        const side = dx >= 0 ? 1 : -1;
        return { side, x: p.x + side * RIDER_RADIUS, y: p.y + 0.5, z: p.z };
      }
    }
    return null;
  }

  /** True once a close approach is over: the gap has opened again and there was no contact. */
  private brushed(id: string, gap: number): boolean {
    let b = this.brushes.get(id);
    if (!b) {
      if (gap > MARGIN) return false;
      this.brushes.set(id, b = { gap: Infinity, rest: 0 });
    }
    if (gap <= 0) b.rest = REPEAT;
    if (b.rest > 0) {
      b.gap = Infinity;
      return false;
    }
    b.gap = Math.min(b.gap, gap);
    if (b.gap > MARGIN || gap < b.gap + 0.3) return false;
    b.rest = REPEAT;
    return true;
  }
}

/** Pickup reach. A committed carve at speed earns up to 0.9 m, so a good line is not lost by centimetres. */
export function giftReach(r: Pick<RiderState, 'speed' | 'carveFlow'>): number {
  const pace = Math.max(0, Math.min(1, (r.speed - 10) / 12));
  return GIFT_PICKUP_RADIUS + 0.9 * pace * r.carveFlow;
}

/** Strength of the speed streaks, 0..1: from ~85 km/h upwards, or at once out of a turbo gate and in the loop. */
export function speedRush(speed: number, surge: number): number {
  return Math.max(Math.min(0.8, Math.max(0, (speed - 23.5) / 14)), surge * 0.9);
}

/** Points for a straight landing out of big air without a trick: 150 after one second, up to 350. */
export function stompPoints(airTime: number): number {
  return Math.round(Math.min(3, airTime) * 10) * 10 + 50;
}
