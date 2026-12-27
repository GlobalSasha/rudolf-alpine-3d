/**
 * Unified surface × impact energy table (B6.4, B7.1).
 * One normalized energy scalar (0..1) drives camera trauma, audio gain/pitch,
 * snow spray burst scale, and optional visual micro hit-stop together.
 */
export type SurfaceImpactKind = 'packed' | 'powder' | 'ice' | 'tree' | 'fence' | 'snowman' | 'rail';

export interface SurfaceImpactSpec {
  sprayCount: number;
  spraySpeed: number;
  traumaScale: number;
  hitStopMs: number;
  /** Speed (m/s) producing minimum vs saturated impact energy */
  minSpeed: number;
  maxSpeed: number;
  /** Small random pitch/level jitter spread for repeated hits */
  audioJitter: number;
}

export const SURFACE_IMPACTS: Record<SurfaceImpactKind, SurfaceImpactSpec> = {
  packed: { sprayCount: 10, spraySpeed: 3.4, traumaScale: 0.36, hitStopMs: 0, minSpeed: 2, maxSpeed: 14, audioJitter: 0.08 },
  powder: { sprayCount: 18, spraySpeed: 4.2, traumaScale: 0.24, hitStopMs: 0, minSpeed: 2, maxSpeed: 14, audioJitter: 0.06 },
  ice: { sprayCount: 8, spraySpeed: 2.8, traumaScale: 0.52, hitStopMs: 0, minSpeed: 2, maxSpeed: 12, audioJitter: 0.1 },
  tree: { sprayCount: 22, spraySpeed: 5.5, traumaScale: 0.85, hitStopMs: 42, minSpeed: 4, maxSpeed: 28, audioJitter: 0.1 },
  fence: { sprayCount: 12, spraySpeed: 3.6, traumaScale: 0.48, hitStopMs: 0, minSpeed: 4, maxSpeed: 26, audioJitter: 0.09 },
  snowman: { sprayCount: 18, spraySpeed: 4.8, traumaScale: 0.55, hitStopMs: 32, minSpeed: 4, maxSpeed: 24, audioJitter: 0.11 },
  rail: { sprayCount: 6, spraySpeed: 2.2, traumaScale: 0.22, hitStopMs: 0, minSpeed: 3, maxSpeed: 20, audioJitter: 0.07 },
};

export function computeImpactEnergy(speedMs: number, kind: SurfaceImpactKind): number {
  const spec = SURFACE_IMPACTS[kind];
  if (!Number.isFinite(speedMs) || speedMs <= spec.minSpeed) return 0;
  const span = Math.max(0.001, spec.maxSpeed - spec.minSpeed);
  return Math.max(0, Math.min(1, (speedMs - spec.minSpeed) / span));
}
