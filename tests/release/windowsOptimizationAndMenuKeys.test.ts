import { describe, expect, it } from 'vitest';
import {
  classifyGpuRenderer,
  getRenderTuning,
  resolveQuality,
  stepDownQuality,
} from '../../src/render/Quality';

describe('Windows GPU auto-optimization & FPS step-down', () => {
  it('classifies Windows integrated, software, discrete, and Apple Silicon GPUs accurately', () => {
    expect(classifyGpuRenderer('ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0)', false)).toBe('integrated');
    expect(classifyGpuRenderer('ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11)', false)).toBe('integrated');
    expect(classifyGpuRenderer('ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11)', false)).toBe('integrated');
    expect(classifyGpuRenderer('ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11)', false)).toBe('software');
    expect(classifyGpuRenderer('Google SwiftShader', false)).toBe('software');
    expect(classifyGpuRenderer('ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11)', false)).toBe('discrete');
    expect(classifyGpuRenderer('ANGLE (AMD, AMD Radeon RX 7800 XT Direct3D11)', false)).toBe('discrete');
    expect(classifyGpuRenderer('Apple M3 Pro', true)).toBe('apple_silicon');
  });

  it('routes Windows integrated & software GPUs to fast Direct Render without heavy EffectComposer/GTAO', () => {
    const winIntegrated = resolveQuality('auto', { coarsePointer: false, cores: 12, gpuTier: 'integrated' });
    expect(winIntegrated).toBe('medium');
    const medTuning = getRenderTuning(winIntegrated, false);
    expect(medTuning.directRender).toBe(true);
    expect(medTuning.mobileSnowShader).toBe(true);
    expect(medTuning.maxPixelRatio).toBe(1.0);

    const winSoftware = resolveQuality('auto', { coarsePointer: false, cores: 8, gpuTier: 'software' });
    expect(winSoftware).toBe('low');
    expect(getRenderTuning(winSoftware, false).directRender).toBe(true);

    expect(resolveQuality('auto', { coarsePointer: false, cores: 12, gpuTier: 'discrete' })).toBe('high');
  });

  it('steps quality down cleanly for the live FPS watchdog', () => {
    expect(stepDownQuality('ultra')).toBe('high');
    expect(stepDownQuality('high')).toBe('medium');
    expect(stepDownQuality('medium')).toBe('low');
    expect(stepDownQuality('low')).toBe('low');
  });
});
