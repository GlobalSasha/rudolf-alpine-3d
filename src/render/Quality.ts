import type * as THREE from 'three';
import { isIOSDevice } from '../core/Device';
import type { QualityPreset } from '../gameplay/GameSave';

export interface QualityProfile {
  gtao: boolean;
  bloom: boolean;
  maxPixelRatio: number;
  shadowMapSize: 0 | 1024 | 2048 | 4096;
}

export type GpuTier = 'software' | 'integrated' | 'discrete' | 'apple_silicon';

export interface DeviceCaps {
  coarsePointer: boolean;
  isIOS?: boolean;
  cores?: number;
  memoryGb?: number;
  appleSilicon?: boolean;
  gpuTier?: GpuTier;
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
  /** Optional mobile shadow map cap (overrides profile.shadowMapSize). */
  shadowMapSize?: 0 | 1024 | 2048 | 4096;
}

export const QUALITY_PROFILES: Record<ResolvedQuality, QualityProfile> = {
  ultra: { gtao: true, bloom: true, maxPixelRatio: 1.5, shadowMapSize: 2048 },
  high: { gtao: true, bloom: true, maxPixelRatio: 1.5, shadowMapSize: 2048 },
  medium: { gtao: false, bloom: false, maxPixelRatio: 1.0, shadowMapSize: 1024 },
  low: { gtao: false, bloom: false, maxPixelRatio: 1.0, shadowMapSize: 0 },
};

/** Classify WebGL renderer string into a performance tier (handles Windows integrated/WARP GPUs cleanly). */
export function classifyGpuRenderer(rendererName: string, isMac = false): GpuTier {
  const s = rendererName || '';
  if (/SwiftShader|llvmpipe|WARP|Microsoft Basic Render|Software|Basic Render Driver/i.test(s)) {
    return 'software';
  }
  if (isMac && /Apple M\d|Apple GPU/i.test(s)) {
    return 'apple_silicon';
  }
  // High-throughput discrete desktop GPUs (NVIDIA RTX/GTX 16+, AMD RX 5xxx/6xxx/7xxx/9xxx, Arc A/B)
  if (/(RTX|GTX\s*(16|20|30|40|50)|Radeon\s+RX\s*[56789]\d{2,3}|Radeon\s+Pro\s+W|Arc\s+[AB]\d)/i.test(s)) {
    return 'discrete';
  }
  // Integrated laptop GPUs (Intel UHD/Iris/HD, AMD Radeon(TM) Graphics / Vega, older GTX/MX)
  if (/(Intel|UHD|Iris|HD Graphics|Vega|Radeon\(TM\)\s+Graphics|MX\d{3}|Mali|Adreno|PowerVR|Maleoon)/i.test(s)) {
    return 'integrated';
  }
  // Unknown Windows WebGL renderer: default conservatively to fast integrated directRender path
  if (!isMac && s.length > 0) {
    return 'integrated';
  }
  return 'discrete';
}

/** Inspect the active WebGL context to classify GPU tier cleanly across macOS, Windows, and Android. */
export function detectGpuTier(renderer?: THREE.WebGLRenderer): GpuTier | undefined {
  try {
    if (typeof navigator === 'undefined' || !renderer) return undefined;
    // Never misclassify iPadOS ("MacIntel" + touch) as desktop Apple Silicon
    const isIOS = typeof window !== 'undefined' && isIOSDevice(window);
    const isMac = !isIOS && /Macintosh|MacIntel|Mac OS X/i.test(navigator.userAgent || navigator.platform || '');
    const gl = renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const name = dbg
      ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '')
      : String(gl.getParameter(gl.RENDERER) || '');
    if (!name) return undefined;
    return classifyGpuRenderer(name, isMac);
  } catch {
    return undefined;
  }
}

/** Detect Apple M-series GPU cleanly via WebGL debug renderer string on desktop macOS. */
export function detectAppleSilicon(renderer?: THREE.WebGLRenderer): boolean {
  return detectGpuTier(renderer) === 'apple_silicon';
}

/**
 * Hardware-aware tuning layered on top of QualityProfile.
 * Desktop Medium uses directRender (native MSAA, zero EffectComposer/GTAO overhead) +
 * fast 4K-photo snow shader so Windows laptops & integrated GPUs stay locked at 60 FPS
 * and compile D3D11 ANGLE shaders almost instantaneously.
 */
export function getRenderTuning(preset: ResolvedQuality, coarsePointer: boolean, isIOS = false): RenderTuning {
  if (!coarsePointer && !isIOS) {
    if (preset === 'ultra') {
      return {
        directRender: false,
        maxPixelRatio: 1.5,
        targetFps: 0,
        mobileSnowShader: false,
        snowParticles: 9000,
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
        directRender: true,
        maxPixelRatio: 1.0,
        targetFps: 0,
        mobileSnowShader: true,
        snowParticles: 2400,
        snowDeformation: false,
        iceReflections: false,
        godRays: false,
        secondaryPhysics: true,
      };
    }
    return {
      directRender: true,
      maxPixelRatio: 1.0,
      targetFps: 0,
      mobileSnowShader: true,
      snowParticles: 1200,
      snowDeformation: false,
      iceReflections: false,
      godRays: false,
      secondaryPhysics: false,
    };
  }

  // iOS Safari / WebKit tuning: stays comfortably inside Safari's strict ~350-450 MB Jetsam
  // memory cap and iPhone thermal envelope while keeping sharp Retina MSAA visuals at 60 FPS.
  if (isIOS) {
    if (preset === 'ultra') {
      return {
        directRender: true,
        maxPixelRatio: 2.0,
        targetFps: 60,
        mobileSnowShader: true,
        snowParticles: 4000,
        snowDeformation: true,
        iceReflections: false,
        godRays: false,
        secondaryPhysics: true,
        shadowMapSize: 1024,
      };
    }
    if (preset === 'high') {
      return {
        directRender: true,
        maxPixelRatio: 1.75,
        targetFps: 60,
        mobileSnowShader: true,
        snowParticles: 2800,
        snowDeformation: false,
        iceReflections: false,
        godRays: false,
        secondaryPhysics: true,
        shadowMapSize: 1024,
      };
    }
    if (preset === 'medium') {
      return {
        directRender: true,
        maxPixelRatio: 1.5,
        targetFps: 60,
        mobileSnowShader: true,
        snowParticles: 1600,
        snowDeformation: false,
        iceReflections: false,
        godRays: false,
        secondaryPhysics: true,
        shadowMapSize: 1024,
      };
    }
    return {
      directRender: true,
      maxPixelRatio: 1.25,
      targetFps: 60,
      mobileSnowShader: true,
      snowParticles: 900,
      snowDeformation: false,
      iceReflections: false,
      godRays: false,
      secondaryPhysics: false,
      shadowMapSize: 0,
    };
  }

  // Android / touch tablet tuning: balanced Full HD-class hardware MSAA, capped 1024 shadows,
  // fast photo snow shader & thermal-safe frame pacing to prevent sustained phone overheating.
  if (preset === 'ultra') {
    return {
      directRender: true,
      maxPixelRatio: 1.75,
      targetFps: 50,
      mobileSnowShader: true,
      snowParticles: 3200,
      snowDeformation: true,
      iceReflections: false,
      godRays: false,
      secondaryPhysics: true,
      shadowMapSize: 1024,
    };
  }
  if (preset === 'high') {
    return {
      directRender: true,
      maxPixelRatio: 1.5,
      targetFps: 45,
      mobileSnowShader: true,
      snowParticles: 2400,
      snowDeformation: false,
      iceReflections: false,
      godRays: false,
      secondaryPhysics: true,
      shadowMapSize: 1024,
    };
  }
  if (preset === 'medium') {
    return {
      directRender: true,
      maxPixelRatio: 1.35,
      targetFps: 45,
      mobileSnowShader: true,
      snowParticles: 1500,
      snowDeformation: false,
      iceReflections: false,
      godRays: false,
      secondaryPhysics: true,
      shadowMapSize: 1024,
    };
  }
  return {
    directRender: true,
    maxPixelRatio: 1.1,
    targetFps: 30,
    mobileSnowShader: true,
    snowParticles: 800,
    snowDeformation: false,
    iceReflections: false,
    godRays: false,
    secondaryPhysics: false,
    shadowMapSize: 0,
  };
}

/** Step down one quality level (used by the live FPS watchdog on slow PCs). */
export function stepDownQuality(preset: ResolvedQuality): ResolvedQuality {
  if (preset === 'ultra') return 'high';
  if (preset === 'high') return 'medium';
  return 'low';
}

/** Unknown core or memory counts never downgrade. */
export function resolveQuality(p: QualityPreset, caps: DeviceCaps): ResolvedQuality {
  if (p !== 'auto') return p;
  if (!caps.coarsePointer && !caps.isIOS) {
    if (caps.gpuTier === 'software') return 'low';
    if (caps.gpuTier === 'apple_silicon' || caps.appleSilicon) return 'ultra';
    if (caps.gpuTier === 'integrated') return 'medium';
    const fewCores = caps.cores !== undefined && caps.cores <= 4;
    return fewCores ? 'medium' : 'high';
  }
  if (caps.isIOS) {
    // Safari hides navigator.deviceMemory; default to balanced medium (1.5x Retina, directRender)
    // and let the live FPS watchdog step down cleanly on older iPhones.
    const fewCores = caps.cores !== undefined && caps.cores <= 2;
    return fewCores ? 'low' : 'medium';
  }
  const fewCores = caps.cores !== undefined && caps.cores <= 4;
  const lowMemory = caps.memoryGb !== undefined && caps.memoryGb <= 4;
  if (fewCores || lowMemory) return 'low';
  // Keep Android/touch auto-quality on balanced thermal-safe medium; players can opt into high/ultra in Settings.
  return 'medium';
}
