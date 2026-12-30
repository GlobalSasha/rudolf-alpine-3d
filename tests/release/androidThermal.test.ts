import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getRenderTuning, resolveQuality } from '../../src/render/Quality';
import { ChaletWorld } from '../../src/world/ChaletWorld';

const ROOT = resolve(__dirname, '../..');

describe('Android thermal optimization invariants', () => {
  it('defaults Android auto-quality to thermal-safe medium even on 8-core / 8 GB phones', () => {
    const preset = resolveQuality('auto', { coarsePointer: true, cores: 8, memoryGb: 8 });
    expect(preset).toBe('medium');
    const tuning = getRenderTuning(preset, true);
    expect(tuning.directRender).toBe(true);
    expect(tuning.maxPixelRatio).toBeLessThanOrEqual(1.35);
    expect(tuning.shadowMapSize).toBeLessThanOrEqual(1024);
    expect(tuning.snowParticles).toBeLessThanOrEqual(1600);
    expect(tuning.targetFps).toBeLessThanOrEqual(45);
    expect(tuning.mobileSnowShader).toBe(true);
  });

  it('caps shadows, FPS, directRender, and photo snow shader on every Android preset', () => {
    for (const preset of ['low', 'medium', 'high', 'ultra'] as const) {
      const tuning = getRenderTuning(preset, true);
      expect(tuning.shadowMapSize).toBeLessThanOrEqual(1024);
      expect(tuning.targetFps).toBeLessThanOrEqual(50);
      expect(tuning.directRender).toBe(true);
      expect(tuning.mobileSnowShader).toBe(true);
    }
  });

  it('reduces PointLight count in ChaletWorld when mobileLiteLights is enabled', () => {
    const desktop = new ChaletWorld();
    const mobile = new ChaletWorld({ mobileLiteLights: true });
    const dSpy = vi.spyOn(desktop as unknown as { createSoftRadialTexture(): THREE.CanvasTexture }, 'createSoftRadialTexture')
      .mockReturnValue(new THREE.CanvasTexture());
    const mSpy = vi.spyOn(mobile as unknown as { createSoftRadialTexture(): THREE.CanvasTexture }, 'createSoftRadialTexture')
      .mockReturnValue(new THREE.CanvasTexture());
    desktop['buildExteriorChaletLighting']();
    mobile['buildExteriorChaletLighting']();
    dSpy.mockRestore();
    mSpy.mockRestore();
    const desktopLights = desktop.group.getObjectsByProperty('type', 'PointLight');
    const mobileLights = mobile.group.getObjectsByProperty('type', 'PointLight');
    expect(desktopLights.length).toBeGreaterThanOrEqual(5);
    expect(mobileLights.length).toBeLessThanOrEqual(3);
    expect(mobileLights.length).toBeLessThan(desktopLights.length);
    desktop.dispose();
    mobile.dispose();
  });

  it('gates powerPreference, shadows, preload, chess rendering, and touch backdrop blurs cleanly', () => {
    const gameSrc = readFileSync(resolve(ROOT, 'src/core/Game.ts'), 'utf8');
    expect(gameSrc).toMatch(/powerPreference:\s*isMobile\s*\?\s*'default'\s*:\s*'high-performance'/);
    expect(gameSrc).toMatch(/shadowMap\.type\s*=\s*(?:isMobile\s*\?\s*THREE\.PCFShadowMap\s*:\s*THREE\.PCFSoftShadowMap|THREE\.PCFShadowMap)/);
    expect(gameSrc).toMatch(/if\s*\(!this\.isIOS\s*&&\s*!this\.isTouch\)\s*\{\s*window\.setTimeout\(\(\)\s*=>\s*\{?[\s\S]{0,140}?SlopeWorld\.preloadAssets/);
    expect(gameSrc).toMatch(/!this\.chessModal\.isOpen\(\)\s*&&\s*!this\.contextLost/);

    const cssSrc = readFileSync(resolve(ROOT, 'src/ui/styles.css'), 'utf8');
    expect(cssSrc).toMatch(/\.touch-ui \*,[\s\S]*?backdrop-filter:\s*none\s*!important;/);
  });
});
