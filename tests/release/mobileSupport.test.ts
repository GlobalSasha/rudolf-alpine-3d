import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { LandingEvent, RiderState } from '../../src/core/Contracts';
import { canGoFullscreen, getDeviceFormFactor, isIOSBrowserNotStandalone, isIOSDevice, isTouchDevice } from '../../src/core/Device';
import { TRACKS } from '../../src/data/tracks';
import { createInitialRiderState } from '../../src/physics/RiderPhysics';
import { CameraController, fitDistance, fitFov } from '../../src/player/CameraController';
import { getRenderTuning, resolveQuality } from '../../src/render/Quality';
import { TrackSurface } from '../../src/world/Surface';

const PORTRAIT = 390 / 844;
const LANDSCAPE = 844 / 390;
const DESKTOP = 16 / 9;

/** Horizontal field of view of a camera with this vertical FOV and aspect */
const across = (fov: number, aspect: number) =>
  2 * THREE.MathUtils.radToDeg(Math.atan(Math.tan(THREE.MathUtils.degToRad(fov / 2)) * aspect));

describe('portrait camera', () => {
  it('leaves widescreen phones and desktops exactly as they were while gently widening 4:3 tablets and foldables', () => {
    for (const aspect of [DESKTOP, LANDSCAPE, 21 / 9]) {
      for (const fov of [54, 58, 70]) expect(fitFov(fov, aspect)).toBe(fov);
      expect(fitDistance(aspect)).toBe(1);
    }
    expect(fitFov(58, 4 / 3)).toBeGreaterThan(58);
    expect(fitFov(58, 1)).toBeGreaterThan(fitFov(58, 4 / 3));
    expect(fitDistance(1)).toBe(1);
  });

  it('opens an upright phone to at least 40° across instead of 29°', () => {
    expect(across(58, PORTRAIT)).toBeLessThan(30);
    expect(across(fitFov(58, PORTRAIT), PORTRAIT)).toBeGreaterThan(40);
    expect(across(fitFov(56, 360 / 800), 360 / 800)).toBeGreaterThan(38);
  });

  it('widens smoothly as the screen narrows and never past 92°', () => {
    let fov = fitFov(58, 1);
    let distance = fitDistance(1);
    for (let aspect = 0.99; aspect > 0.4; aspect -= 0.01) {
      const next = fitFov(58, aspect);
      expect(next).toBeGreaterThan(fov);
      expect(next - fov).toBeLessThan(1);
      expect(fitDistance(aspect)).toBeGreaterThanOrEqual(distance);
      fov = next;
      distance = fitDistance(aspect);
    }
    expect(distance).toBeLessThan(1.34);
    expect(fitFov(85, 0.4)).toBe(92);
  });

  const surface = new TrackSurface(TRACKS.sunnegga);
  const ground = (x: number, z: number) => surface.sampleSurface(x, z).height;
  function follow(aspect: number, change: (r: RiderState) => void = () => {}, seconds = 2) {
    const camera = new THREE.PerspectiveCamera(58, aspect, 0.1, 2000);
    const ctrl = new CameraController(camera);
    const r = createInitialRiderState('ski', surface);
    r.position = { x: surface.sampleSurface(0, 60).centerX, y: 0, z: 60 };
    r.position.y = ground(r.position.x, 60);
    r.velocity = { x: 0, y: -2, z: 18 };
    r.speed = 18;
    ctrl.snapTo({ x: r.position.x, y: r.position.y + 4, z: 54 }, r.position, 58);
    const run = (s: number) => { for (let i = 0; i < s * 60; i++) ctrl.updateRiding(1 / 60, r, 'RIDING', ground); };
    change(r);
    run(seconds);
    const gap = () => Math.hypot(camera.position.x - r.position.x, camera.position.z - r.position.z);
    return { camera, ctrl, r, run, gap };
  }

  it('follows from further back in portrait and adapts when the phone is turned mid-run', () => {
    const upright = follow(PORTRAIT);
    const sideways = follow(LANDSCAPE);
    expect(upright.camera.fov).toBeCloseTo(fitFov(sideways.camera.fov, PORTRAIT), 1);
    expect(upright.gap()).toBeGreaterThan(sideways.gap() * 1.2);

    upright.camera.aspect = LANDSCAPE;
    upright.run(1.5);
    expect(upright.camera.fov).toBeCloseTo(sideways.camera.fov, 1);
    expect(upright.gap()).toBeCloseTo(sideways.gap(), 1);
  });

  const landing = (impact: number): LandingEvent =>
    ({ seq: 1, impact, airTime: 1.6, stomp: true, rail: false, x: 0, y: 0, z: 0 });

  it('punches in on a hard landing, scaled by the impact, and is back within half a second', () => {
    const dip = (impact: number, reduced = false) => {
      const { camera, ctrl, r, run } = follow(DESKTOP);
      ctrl.setReducedMotion(reduced);
      const rest = camera.position.y;
      const fov = camera.fov;
      r.lastLanding = landing(impact);
      let low = rest;
      let tight = fov;
      for (let i = 0; i < 30; i++) {
        run(1 / 60);
        low = Math.min(low, camera.position.y);
        tight = Math.min(tight, camera.fov);
      }
      expect(camera.position.y).toBeCloseTo(rest, 1);
      expect(low).toBeGreaterThan(ground(camera.position.x, camera.position.z) + 1);
      return { drop: rest - low, pinch: fov - tight };
    };
    const mega = dip(10.5);
    expect(mega.drop).toBeGreaterThan(0.2);
    expect(mega.drop).toBeLessThan(0.4);
    expect(mega.pinch).toBeGreaterThan(1.5);
    expect(dip(3).drop).toBeLessThan(mega.drop * 0.5);
    expect(dip(10.5, true).drop).toBeLessThan(mega.drop * 0.5);
  });

  it('films the loop with the lens it was staged for and surges only on the way out', () => {
    const looping = (r: RiderState) => { Object.assign(r, { inLoop: true, loopBoosted: true, loopProgress: 0.4, speed: 29 }); };
    const { camera, r, run } = follow(DESKTOP, looping);
    expect(camera.fov).toBeCloseTo(56 + 8 * 29 / 30, 1);
    // The lens of a portrait descent would leave Rudolf half the size at the top of the loop.
    expect(follow(PORTRAIT, looping).camera.fov).toBeLessThan(70);
    r.inLoop = false;
    run(0.4);
    expect(camera.fov).toBeGreaterThan(66);
  });

  it('surges the lens out of a turbo gate and lets go again', () => {
    const { camera, ctrl, r, run } = follow(DESKTOP);
    const calm = camera.fov;
    r.lastFeature = {
      seq: 1, featureId: 'g', kind: 'turbo_gate', cleared: false, points: 250, text: null,
      x: 0, y: 0, z: 0, dirX: 0, dirZ: 1, speed: 18,
    };
    run(0.4);
    expect(camera.fov).toBeGreaterThan(calm + 3);
    expect(ctrl.getSurge()).toBeGreaterThan(0.5);
    run(2);
    expect(camera.fov).toBeCloseTo(calm, 0);
    expect(ctrl.getSurge()).toBe(0);
  });
});

describe('touch and fullscreen detection', () => {
  function device(options: {
    coarse?: boolean; touch?: boolean; size?: [number, number]; standalone?: boolean; fullscreen?: boolean; native?: boolean;
  }): Window {
    const [innerWidth, innerHeight] = options.size ?? [1440, 900];
    return {
      innerWidth, innerHeight,
      matchMedia: (query: string) => ({ matches: query.includes('pointer') ? !!options.coarse : !!options.standalone }),
      navigator: { maxTouchPoints: options.touch ? 5 : 0 },
      ...(options.touch ? { ontouchstart: null } : {}),
      ...(options.native ? { Capacitor: { isNativePlatform: () => true } } : {}),
      document: { documentElement: options.fullscreen ? { requestFullscreen: () => Promise.resolve() } : {} },
    } as unknown as Window;
  }

  it('shows touch controls on phones and hybrids in phone size, never to a mouse on the desktop', () => {
    expect(isTouchDevice(device({ coarse: true, touch: true, size: [390, 844] }))).toBe(true);
    expect(isTouchDevice(device({ coarse: true, touch: true, size: [1180, 820] }))).toBe(true);
    // A phone or foldable with a mouse attached reports a fine pointer.
    expect(isTouchDevice(device({ touch: true, size: [844, 390] }))).toBe(true);
    expect(isTouchDevice(device({ touch: true, size: [1440, 900] }))).toBe(false);
    expect(isTouchDevice(device({ size: [390, 844] }))).toBe(false);
    expect(isTouchDevice(device({}))).toBe(false);
  });

  it('offers fullscreen only where the page can really have it', () => {
    expect(canGoFullscreen(device({ fullscreen: true }))).toBe(true);
    // iPhone Safari, an installed web app and the Android APK
    expect(canGoFullscreen(device({}))).toBe(false);
    expect(canGoFullscreen(device({ fullscreen: true, standalone: true }))).toBe(false);
    expect(canGoFullscreen(device({ fullscreen: true, native: true }))).toBe(false);
  });

  it('detects iPhone/iPad Safari browser mode for the fullscreen guide modal', () => {
    const iosBrowser = {
      navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', platform: 'iPhone', maxTouchPoints: 5, standalone: false },
      matchMedia: () => ({ matches: false }),
    } as unknown as Window;
    const iosStandalone = {
      navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', platform: 'iPhone', maxTouchPoints: 5, standalone: true },
      matchMedia: () => ({ matches: false }),
    } as unknown as Window;
    const iosDisplayMode = {
      navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', platform: 'iPhone', maxTouchPoints: 5 },
      matchMedia: (q: string) => ({ matches: q.includes('standalone') }),
    } as unknown as Window;
    const iosNative = {
      navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', platform: 'iPhone', maxTouchPoints: 5 },
      matchMedia: () => ({ matches: false }),
      Capacitor: { isNativePlatform: () => true },
    } as unknown as Window;
    const desktopChrome = {
      navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 0 },
      matchMedia: () => ({ matches: false }),
    } as unknown as Window;

    expect(isIOSBrowserNotStandalone(iosBrowser)).toBe(true);
    expect(isIOSBrowserNotStandalone(iosStandalone)).toBe(false);
    expect(isIOSBrowserNotStandalone(iosDisplayMode)).toBe(false);
    expect(isIOSBrowserNotStandalone(iosNative)).toBe(false);
    expect(isIOSBrowserNotStandalone(desktopChrome)).toBe(false);
  });

  it('declares the web-app tags and blocks pull-to-refresh and double-tap zoom', () => {
    const html = readFileSync(resolve(__dirname, '../../index.html'), 'utf8');
    for (const name of ['mobile-web-app-capable', 'apple-mobile-web-app-capable', 'apple-mobile-web-app-status-bar-style']) {
      expect(html).toContain(`<meta name="${name}"`);
    }
    const page = readFileSync(resolve(__dirname, '../../src/ui/styles.css'), 'utf8').match(/html,\s*body,\s*#app \{[^}]+\}/)![0];
    expect(page).toContain('overscroll-behavior: none');
    expect(page).toContain('touch-action: manipulation');
    expect(page).toContain('-webkit-touch-callout: none');
  });

  it('delivers thermal-safe HD mobile presets while preserving directRender', () => {
    const ultra = getRenderTuning('ultra', true);
    expect(ultra.directRender).toBe(true);
    expect(ultra.maxPixelRatio).toBe(1.75);
    expect(ultra.mobileSnowShader).toBe(true);
    expect(ultra.snowDeformation).toBe(true);
    expect(ultra.iceReflections).toBe(false);
    expect(ultra.shadowMapSize).toBe(1024);
    expect(ultra.targetFps).toBe(50);
    expect(ultra.secondaryPhysics).toBe(true);

    const high = getRenderTuning('high', true);
    expect(high.maxPixelRatio).toBe(1.5);
    expect(high.shadowMapSize).toBe(1024);
    expect(high.targetFps).toBe(45);
    expect(high.snowDeformation).toBe(false);
    expect(high.secondaryPhysics).toBe(true);

    const med = getRenderTuning('medium', true);
    expect(med.maxPixelRatio).toBe(1.35);
    expect(med.shadowMapSize).toBe(1024);
    expect(med.targetFps).toBe(45);
    expect(med.secondaryPhysics).toBe(true);
  });

  it('detects iPhone and iPadOS Safari without matching desktop macOS, and applies lean iOS VRAM/thermal tuning', () => {
    const iphone = {
      navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15', platform: 'iPhone', maxTouchPoints: 5 },
    } as unknown as Window;
    const ipadDesktopUa = {
      navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', platform: 'MacIntel', maxTouchPoints: 5 },
    } as unknown as Window;
    const macDesktop = {
      navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', platform: 'MacIntel', maxTouchPoints: 0 },
    } as unknown as Window;

    expect(isIOSDevice(iphone)).toBe(true);
    expect(isIOSDevice(ipadDesktopUa)).toBe(true);
    expect(isIOSDevice(macDesktop)).toBe(false);

    expect(resolveQuality('auto', { coarsePointer: true, isIOS: true, cores: 6 })).toBe('medium');
    expect(resolveQuality('auto', { coarsePointer: true, isIOS: true, cores: 2 })).toBe('low');

    const iosMed = getRenderTuning('medium', true, true);
    expect(iosMed.directRender).toBe(true);
    expect(iosMed.maxPixelRatio).toBe(1.5);
    expect(iosMed.mobileSnowShader).toBe(true);
    expect(iosMed.snowParticles).toBeLessThanOrEqual(1800);
    expect(iosMed.targetFps).toBe(60);

    const html = readFileSync(resolve(__dirname, '../../index.html'), 'utf8');
    expect(html).toContain('user-scalable=no');
    expect(html).toContain('apple-touch-icon');
    expect(html).toContain('apple-mobile-web-app-title');
  });

  it('classifies compact 5" phones, standard phones, 8" foldables/tablets, and desktop cleanly, and widens tablet FOV', () => {
    const mkWin = (w: number, h: number, coarse: boolean) =>
      ({
        innerWidth: w,
        innerHeight: h,
        visualViewport: { width: w, height: h },
        navigator: { userAgent: coarse ? 'Android' : 'Macintosh', platform: coarse ? 'Linux' : 'MacIntel', maxTouchPoints: coarse ? 5 : 0 },
        matchMedia: (q: string) => ({ matches: coarse && q.includes('coarse') }),
      }) as unknown as Window;

    expect(getDeviceFormFactor(mkWin(360, 640, true))).toBe('compact_phone');
    expect(getDeviceFormFactor(mkWin(640, 360, true))).toBe('compact_phone');
    expect(getDeviceFormFactor(mkWin(390, 844, true))).toBe('phone');
    expect(getDeviceFormFactor(mkWin(768, 840, true))).toBe('tablet');
    expect(getDeviceFormFactor(mkWin(1180, 820, true))).toBe('tablet');
    expect(getDeviceFormFactor(mkWin(1440, 900, false))).toBe('desktop');

    // Foldable / 4:3 tablet gets gentle FOV widen while 16:9 stays unchanged
    expect(fitFov(58, 1.0)).toBeGreaterThan(64);
    expect(fitFov(58, 1.33)).toBeGreaterThan(58);
    expect(fitFov(58, 16 / 9)).toBe(58);
  });
});
