import type { QualityPreset } from '../gameplay/GameSave';

export interface QualityProfile {
  gtao: boolean;
  bloom: boolean;
  maxPixelRatio: number;
  shadowMapSize: 0 | 1024 | 2048;
}

export interface DeviceCaps {
  coarsePointer: boolean;
  cores?: number;
  memoryGb?: number;
}

export type ResolvedQuality = Exclude<QualityPreset, 'auto'>;

export interface RenderTuning {
  /** Bypass multi-pass EffectComposer and render straight to screen with native MSAA. */
  directRender: boolean;
  /** Effective max devicePixelRatio (higher when directRender saves TBDR bandwidth). */
  maxPixelRatio: number;
  /** Cap frame rate on mobile displays (0 = uncapped native refresh). */
  targetFps: number;
  /** Use the streamlined 4K-photo snow shader path instead of 45-tap procedural FBM. */
  mobileSnowShader: boolean;
  /** Falling snow particle draw budget. */
  snowParticles: number;
}

export const QUALITY_PROFILES: Record<ResolvedQuality, QualityProfile> = {
  high: { gtao: true, bloom: true, maxPixelRatio: 1.5, shadowMapSize: 2048 },
  medium: { gtao: false, bloom: true, maxPixelRatio: 1.25, shadowMapSize: 1024 },
  low: { gtao: false, bloom: false, maxPixelRatio: 1.0, shadowMapSize: 0 },
};

/**
 * Hardware-aware tuning layered on top of QualityProfile.
 * On mobile GPUs (TBDR Adreno/Mali), bypassing EffectComposer avoids 6-8 full-screen
 * tile-memory flushes per frame, re-enables hardware MSAA, cuts heat dramatically,
 * and frees enough budget for sharper resolution (1.5x DPR on medium).
 */
export function getRenderTuning(preset: ResolvedQuality, coarsePointer: boolean): RenderTuning {
  if (!coarsePointer) {
    if (preset === 'high') {
      return {
        directRender: false,
        maxPixelRatio: 1.5,
        targetFps: 0,
        mobileSnowShader: false,
        snowParticles: 6000,
      };
    }
    if (preset === 'medium') {
      return {
        directRender: false,
        maxPixelRatio: 1.25,
        targetFps: 0,
        mobileSnowShader: false,
        snowParticles: 3500,
      };
    }
    return {
      directRender: true,
      maxPixelRatio: 1.0,
      targetFps: 0,
      mobileSnowShader: true,
      snowParticles: 1800,
    };
  }

  // Mobile / tablet (touch) tuning: crisp hardware MSAA + cool thermals
  if (preset === 'high') {
    return {
      directRender: true,
      maxPixelRatio: 1.65,
      targetFps: 60,
      mobileSnowShader: true,
      snowParticles: 3200,
    };
  }
  if (preset === 'medium') {
    return {
      directRender: true,
      maxPixelRatio: 1.5,
      targetFps: 48,
      mobileSnowShader: true,
      snowParticles: 2200,
    };
  }
  return {
    directRender: true,
    maxPixelRatio: 1.25,
    targetFps: 36,
    mobileSnowShader: true,
    snowParticles: 1200,
  };
}

/** Unknown core or memory counts never downgrade. */
export function resolveQuality(p: QualityPreset, caps: DeviceCaps): ResolvedQuality {
  if (p !== 'auto') return p;
  const fewCores = caps.cores !== undefined && caps.cores <= 4;
  if (!caps.coarsePointer) return fewCores ? 'medium' : 'high';
  const lowMemory = caps.memoryGb !== undefined && caps.memoryGb <= 4;
  return fewCores || lowMemory ? 'low' : 'medium';
}
