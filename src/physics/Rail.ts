import type { SlopeRail } from '../core/Contracts';

// Four metres of packed snow before the first steel segment.
export const APPROACH = 4;
export const railX = (rail: SlopeRail, z: number) => rail.x + rail.dxDz * (z - rail.zStart);

export function railProfile(rail: SlopeRail, z: number) {
  const ys = rail.elevations;
  const step = (rail.zEnd - rail.zStart) / (ys.length - 2);
  const u = z < rail.zStart ? 1 + (z - rail.zStart) / APPROACH : 1 + (z - rail.zStart) / step;
  const i = Math.max(0, Math.min(ys.length - 2, Math.floor(u)));
  const dy = ys[i + 1] - ys[i];
  return { y: ys[i] + dy * (u - i), slope: dy / (i ? step : APPROACH) };
}
