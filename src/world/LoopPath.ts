import type { SurfaceSampler, TrackDefinition } from '../core/Contracts';

export type Loop = NonNullable<TrackDefinition['loops']>[number];

/** The road and the rider use the same helix. The zero-slope lateral easing
 * joins both ends parallel to the street, even on a banked downhill grade. */
export function sampleLoop(surface: SurfaceSampler, loop: Loop, t: number) {
  const { zEntry, radius, shift } = loop;
  const cx = surface.sampleSurface(0, zEntry).centerX;
  const angle = 2 * Math.PI * t;
  const x = cx + shift * (t * t * (3 - 2 * t) - 0.5);
  const z = zEntry + radius * Math.sin(angle);
  const snow = surface.sampleSurface(x, z);
  const y = snow.height + radius * (1 - Math.cos(angle));
  // Differentiate the heightfield as well as the circle for a tangent join.
  const dx = 6 * shift * t * (1 - t);
  const dz = radius * 2 * Math.PI * Math.cos(angle);
  const n = snow.normal;
  const dy = radius * 2 * Math.PI * Math.sin(angle) - (n.x * dx + n.z * dz) / n.y;
  return { x, y, z, angle, dx, dy, dz };
}
