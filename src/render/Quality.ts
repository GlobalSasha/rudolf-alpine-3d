import type * as THREE from 'three';
import type { QualityPreset } from '../gameplay/GameSave';

export interface QualityProfile {
  gtao: boolean;
  bloom: boolean;
  maxPixelRatio: number;
  shadowMapSize: 0 | 1024 | 2048 | 4096;
}

export interface DeviceCaps {
  coarsePointer: boolean;
  cores?: number;
  memoryGb?: number;
  appleSilicon?: boolean;
}

export type ResolvedQuality = Exclude<QualityPreset, 'auto'>;

export interface RenderTuning {
  /** Bypass multi-pass EffectComposer and render straight to screen with native MSAA. */
  directRender: boolean;
  /** Effective max devicePixelRatio (higher when directRender saves TBDR bandwidth). */
  maxPixelRatio: number;
  /** Cap frame rate on mobile displays (0 = uncapped native refresh / ProMotion 120 Hz). */
  targetFps: number;
  /** Use the streamlined 4K-photo snow shader path instead of 45-tap procedural FBM. */
  mobileSnowShader: boolean;
  /** Falling snow particle draw budget. */
  snowParticles: number;
  /** Enable real 3D GPU snow deformation heightmap (deep carved trenches & rims). */
  snowDeformation: boolean;
  /** Enable planar mirror reflections on icy rinks & glacier zones. */
  iceReflections: boolean;
  /** Enable screen-space volumetric sun shafts (God Rays) & enhanced GTAO. */
  godRays: boolean;
  /** Enable Verlet scarf/hat spring physics, elastic B-Net ripple waves & tumbling debris. */
  secondaryPhysics: boolean;
}

export const QUALITY_PROFILES: Record<ResolvedQuality, QualityProfile> = {
  ultra: { gtao: true, bloom: true, maxPixelRatio: 2.0, shadowMapSize: 4096 },
  high: { gtao: true, bloom: true, maxPixelRatio: 1.5, shadowMapSize: 2048 },
  medium: { gtao: false, bloom: true, maxPixelRatio: 1.25, shadowMapSize: 1024 },
  low: { gtao: false, bloom: false, maxPixelRatio: 1.0, shadowMapSize: 0 },
};

/** Detect Apple M-series GPU cleanly via WebGL debug renderer string on desktop macOS. */
export function detectAppleSilicon(renderer?: THREE.WebGLRenderer): boolean {
  try {
    if (typeof navigator === 'undefined') return false;
    const isMac = /Macintosh|MacIntel|Mac OS X/i.test(navigator.userAgent || navigator.platform || '');
    if (!isMac) return false;
    if (renderer) {
      const gl = renderer.getContext();
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      if (dbg) {
        const name = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '');
        if (/Apple M\d|Apple GPU/i.test(name)) return true;
        if (/Intel|AMD|Radeon|NVIDIA/i.test(name)) return false;
      }
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Hardware-aware tuning layered on top of QualityProfile.
 * On Apple Silicon (M1/M2/M3/M4) Ultra unlocks Retina 2x, 120 Hz ProMotion,
 * 4096px tight shadows, 3D snow deformation, ice reflections, God Rays & rich physics.
 */
export function getRenderTuning(preset: ResolvedQuality, coarsePointer: boolean): RenderTuning {
  if (!coarsePointer) {
    if (preset === 'ultra') {
      return {
        directRender: false,
        maxPixelRatio: 2.0,
        targetFps: 0,
        mobileSnowShader: false,
        snowParticles: 12000,
        snowDeformation: true,
        iceReflections: true,
        godRays: true,
        secondaryPhysics: true,
      };
    }
    if (preset === 'high') {
      return {
        directRender: false,
        maxPixelRatio: 1.5,
        targetFps: 0,
        mobileSnowShader: false,
        snowParticles: 6000,
        snowDeformation: false,
        iceReflections: false,
        godRays: false,
        secondaryPhysics: true,
      };
    }
    if (preset === 'medium') {
      return {
        directRender: false,
        maxPixelRatio: 1.25,
        targetFps: 0,
        mobileSnowShader: false,
        snowParticles: 3500,
        snowDeformation: false,
        iceReflections: false,
        godRays: false,
        secondaryPhysics: false,
      };
    }
    return {
      directRender: true,
      maxPixelRatio: 1.0,
      targetFps: 0,
      mobileSnowShader: true,
      snowParticles: 1800,
      snowDeformation: false,
      iceReflections: false,
      godRays: false,
      secondaryPhysics: false,
    };
  }

  // Mobile / tablet (touch) tuning: crisp hardware MSAA + cool thermals
  if (preset === 'ultra' || preset === 'high') {
    return {
      directRender: true,
      maxPixelRatio: 1.65,
      targetFps: 60,
      mobileSnowShader: true,
      snowParticles: 3200,
      snowDeformation: false,
      iceReflections: false,
      godRays: false,
      secondaryPhysics: false,
    };
  }
  if (preset === 'medium') {
    return {
      directRender: true,
      maxPixelRatio: 1.5,
      targetFps: 48,
      mobileSnowShader: true,
      snowParticles: 2200,
      snowDeformation: false,
      iceReflections: false,
      godRays: false,
      secondaryPhysics: false,
    };
  }
  return {
    directRender: true,
    maxPixelRatio: 1.25,
    targetFps: 36,
    mobileSnowShader: true,
    snowParticles: 1200,
    snowDeformation: false,
    iceReflections: false,
    godRays: false,
    secondaryPhysics: false,
  };
}

/** Unknown core or memory counts never downgrade. */
export function resolveQuality(p: QualityPreset, caps: DeviceCaps): ResolvedQuality {
  if (p !== 'auto') return p;
  if (!caps.coarsePointer && caps.appleSilicon) return 'ultra';
  const fewCores = caps.cores !== undefined && caps.cores <= 4;
  if (!caps.coarsePointer) return fewCores ? 'medium' : 'high';
  const lowMemory = caps.memoryGb !== undefined && caps.memoryGb <= 4;
  return fewCores || lowMemory ? 'low' : 'medium';
}
