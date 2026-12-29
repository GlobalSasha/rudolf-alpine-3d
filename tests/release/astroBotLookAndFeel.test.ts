import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioEngine, type FootstepSurface } from '../../src/audio/AudioEngine';
import type { WeatherState } from '../../src/core/Contracts';
import {
  HAPTIC_PATTERNS,
  HAPTIC_STORAGE_KEY,
  isHapticsEnabled,
  resetHapticsCacheForTests,
  setHapticsEnabled,
  triggerHaptic,
} from '../../src/core/Haptics';
import { DiamondDust } from '../../src/render/DiamondDust';
import { ImpactFlashLight } from '../../src/render/ImpactFlashLight';
import { LightBeams, type LightBeamSpec } from '../../src/render/LightBeams';
import { SnowSpraySystem } from '../../src/render/SnowTrails';
import { applyTreeWindMaterial, updateTreeWind } from '../../src/render/TreeWind';
import { TRACKS } from '../../src/data/tracks';
import { createInitialRiderState } from '../../src/physics/RiderPhysics';
import { RudolfController } from '../../src/player/RudolfController';
import { TrackSurface } from '../../src/world/Surface';

const LANTERNS: LightBeamSpec[] = [
  { x: -4, y: 3.2, z: -20 },
  { x: 4, y: 3.2, z: -24, height: 3, topRadius: 0.1, bottomRadius: 1.2 },
  { x: -6, y: 3.4, z: -30, color: 0xffb060, opacity: 0.2 },
  { x: 6, y: 3.4, z: -34, yaw: 0.6, pitch: 0.2 },
];

function instancedMeshes(root: THREE.Object3D): THREE.InstancedMesh[] {
  const found: THREE.InstancedMesh[] = [];
  root.traverse(obj => { if (obj instanceof THREE.InstancedMesh) found.push(obj); });
  return found;
}

function pointLights(root: THREE.Object3D): THREE.PointLight[] {
  return root.children.filter((obj): obj is THREE.PointLight => obj instanceof THREE.PointLight);
}

function expectFiniteBeams(mesh: THREE.InstancedMesh) {
  expect(Array.from(mesh.instanceMatrix.array).every(Number.isFinite)).toBe(true);
  if (mesh.instanceColor) expect(Array.from(mesh.instanceColor.array).every(Number.isFinite)).toBe(true);
  const material = mesh.material as THREE.Material & { uniforms?: Record<string, THREE.IUniform> };
  expect(Number.isFinite(material.opacity)).toBe(true);
  for (const [name, { value }] of Object.entries(material.uniforms ?? {})) {
    if (typeof value === 'number') expect(Number.isFinite(value), name).toBe(true);
  }
}

describe('LightBeams', () => {
  it('builds nothing when disabled for mobileLite', () => {
    const beams = new LightBeams(LANTERNS, false);
    expect(beams.mesh).toBeNull();
    expect(beams.beamCount).toBe(0);
    expect(beams.visible).toBe(false);
    expect(instancedMeshes(beams)).toHaveLength(0);
    expect(() => { beams.update(1.5, 0.8); beams.dispose(); }).not.toThrow();
  });

  it('builds nothing for an empty lantern list', () => {
    const beams = new LightBeams([]);
    expect(beams.mesh).toBeNull();
    expect(beams.beamCount).toBe(0);
    expect(() => { beams.update(1.5, 0.8); beams.dispose(); }).not.toThrow();
  });

  it('batches four lanterns into one additive instanced mesh', () => {
    const beams = new LightBeams(LANTERNS);
    const mesh = beams.mesh!;
    expect(instancedMeshes(beams)).toEqual([mesh]);
    expect(mesh.count).toBe(4);
    expect(beams.beamCount).toBe(4);
    const material = mesh.material as THREE.Material;
    expect(material.blending).toBe(THREE.AdditiveBlending);
    expect(material.depthWrite).toBe(false);
    expect(mesh.userData.__excludeAO).toBe(true);
    beams.dispose();
  });

  it('stays finite while animating', () => {
    const beams = new LightBeams(LANTERNS);
    expectFiniteBeams(beams.mesh!);
    beams.update(1.5, 0.8);
    expectFiniteBeams(beams.mesh!);
    beams.dispose();
  });

  it('frees its geometry and material on dispose', () => {
    const beams = new LightBeams(LANTERNS);
    const mesh = beams.mesh!;
    const geometryFreed = vi.fn(), materialFreed = vi.fn();
    mesh.geometry.addEventListener('dispose', geometryFreed);
    (mesh.material as THREE.Material).addEventListener('dispose', materialFreed);
    expect(() => beams.dispose()).not.toThrow();
    expect(geometryFreed).toHaveBeenCalled();
    expect(materialFreed).toHaveBeenCalled();
  });
});

describe('ImpactFlashLight', () => {
  const at = { x: 1, y: 2, z: 3 };

  it('adds no light when disabled for mobileLite', () => {
    const parent = new THREE.Group();
    const flash = new ImpactFlashLight(parent, false);
    expect(pointLights(parent)).toHaveLength(0);
    expect(flash.isEnabled).toBe(false);
    flash.trigger(at, 0xffaa33, 6, 0.15);
    expect(flash.intensity).toBe(0);
    expect(() => { flash.update(0.05); flash.dispose(); }).not.toThrow();
    expect(flash.intensity).toBe(0);
    expect(parent.children).toHaveLength(0);
  });

  it('lights up on trigger with a single shadowless point light', () => {
    const parent = new THREE.Group();
    const flash = new ImpactFlashLight(parent);
    expect(flash.isEnabled).toBe(true);
    expect(pointLights(parent)).toHaveLength(1);
    const [light] = pointLights(parent);
    expect(light.castShadow).toBe(false);
    expect(flash.intensity).toBe(0);

    flash.trigger(at, 0xffaa33, 6, 0.15);
    expect(Number.isFinite(flash.intensity)).toBe(true);
    expect(flash.intensity).toBeGreaterThan(0);
    expect(light.intensity).toBe(flash.intensity);
    expect(light.color.getHex()).toBe(0xffaa33);
    expect(pointLights(parent)).toHaveLength(1);
    flash.dispose();
  });

  it('decays on every frame and is fully dark by the end of its duration', () => {
    const flash = new ImpactFlashLight(new THREE.Group());
    flash.trigger(at, 0xffaa33, 6, 0.15);
    let previous = flash.intensity;
    for (let i = 0; i < 4; i++) {
      flash.update(0.03);
      expect(flash.intensity).toBeLessThan(previous);
      expect(flash.intensity).toBeGreaterThan(0);
      previous = flash.intensity;
    }
    flash.update(0.031);
    expect(flash.intensity).toBe(0);
    flash.update(0.05);
    expect(flash.intensity).toBe(0);
    flash.dispose();
  });

  it('lets a stronger hit take over a weaker flash', () => {
    const parent = new THREE.Group();
    const flash = new ImpactFlashLight(parent);
    flash.trigger(at, 0xff0000, 2, 0.15);
    flash.update(0.05);
    const weak = flash.intensity;
    flash.trigger({ x: -4, y: 1, z: 8 }, 0x3366ff, 8, 0.15);
    expect(flash.intensity).toBeGreaterThan(weak);
    expect(pointLights(parent)).toHaveLength(1);
    expect(pointLights(parent)[0].color.getHex()).toBe(0x3366ff);
    // The weak flash would have ended here; the strong one is still running on its own clock.
    flash.update(0.11);
    expect(flash.intensity).toBeGreaterThan(0);
    flash.update(0.05);
    expect(flash.intensity).toBe(0);
    flash.dispose();
  });

  it('removes its light from the parent on dispose', () => {
    const parent = new THREE.Group();
    const flash = new ImpactFlashLight(parent);
    flash.trigger(at, 0xffaa33, 6, 0.15);
    flash.dispose();
    expect(pointLights(parent)).toHaveLength(0);
  });
});

describe('Haptics', () => {
  const store = new Map<string, string>();
  const vibrate = vi.fn((_pattern: number | number[]): boolean => true);
  let reducedMotion = false;
  let now = 1000;

  const stubBrowser = () => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
      },
      matchMedia: (query: string) => ({ matches: reducedMotion && query.includes('reduce') }),
    });
    vi.stubGlobal('navigator', { vibrate });
    vi.spyOn(performance, 'now').mockImplementation(() => now);
  };

  beforeEach(() => {
    store.clear();
    vibrate.mockClear();
    reducedMotion = false;
    now = 1000;
    resetHapticsCacheForTests();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    resetHapticsCacheForTests();
  });

  it('is a safe no-op without a browser', () => {
    vi.stubGlobal('window', undefined);
    vi.stubGlobal('navigator', undefined);
    vi.stubGlobal('localStorage', undefined);
    expect(isHapticsEnabled()).toBe(true);
    expect(triggerHaptic('tap')).toBe(false);
    expect(() => setHapticsEnabled(false)).not.toThrow();
    expect(isHapticsEnabled()).toBe(false);
  });

  it('is on by default and remembers the switch across sessions', () => {
    stubBrowser();
    expect(isHapticsEnabled()).toBe(true);
    setHapticsEnabled(false);
    expect(store.get(HAPTIC_STORAGE_KEY)).toBe('false');
    resetHapticsCacheForTests();
    expect(isHapticsEnabled()).toBe(false);
    setHapticsEnabled(true);
    resetHapticsCacheForTests();
    expect(isHapticsEnabled()).toBe(true);
  });

  it('survives blocked storage', () => {
    vi.stubGlobal('window', { get localStorage() { throw new Error('blocked'); } });
    expect(isHapticsEnabled()).toBe(true);
    expect(() => setHapticsEnabled(false)).not.toThrow();
    expect(isHapticsEnabled()).toBe(false);
  });

  it('plays the pattern when on and stays silent when off', () => {
    stubBrowser();
    expect(triggerHaptic('victory')).toBe(true);
    expect(vibrate).toHaveBeenLastCalledWith(HAPTIC_PATTERNS.victory);
    setHapticsEnabled(false);
    now += 1000;
    expect(triggerHaptic('victory')).toBe(false);
    expect(vibrate).toHaveBeenCalledTimes(1);
  });

  it('stays silent under prefers-reduced-motion', () => {
    stubBrowser();
    reducedMotion = true;
    expect(triggerHaptic('tap')).toBe(false);
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('reports a pattern that the browser refused', () => {
    stubBrowser();
    vibrate.mockReturnValueOnce(false);
    expect(triggerHaptic('tap')).toBe(false);
    // A refused pattern must not hold back the next one.
    expect(triggerHaptic('tap')).toBe(true);
  });

  it('drops repeats closer than 35 ms but lets another pattern through', () => {
    stubBrowser();
    expect(triggerHaptic('tap')).toBe(true);
    now += 34;
    expect(triggerHaptic('tap')).toBe(false);
    expect(triggerHaptic('jump')).toBe(true);
    now += 1;
    expect(triggerHaptic('tap')).toBe(true);
    expect(vibrate).toHaveBeenCalledTimes(3);
  });

  it('scales pulses by clamped energy and leaves pauses and fixed patterns alone', () => {
    stubBrowser();
    const play = (...args: Parameters<typeof triggerHaptic>) => {
      now += 1000;
      expect(triggerHaptic(...args)).toBe(true);
      return vibrate.mock.lastCall![0];
    };
    expect(play('land')).toBe(22);
    expect(play('land', 0)).toBe(8); // 22 * 0.35
    expect(play('impact', 99)).toEqual([38, 20, 24]); // pulses * 1.35
    expect(play('gift', Number.NaN)).toEqual(HAPTIC_PATTERNS.gift);
    expect(play('jump', 99)).toBe(HAPTIC_PATTERNS.jump);
  });

  it('prefers the Capacitor plugin and keeps the rhythm there', () => {
    stubBrowser();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const native = vi.fn(async (_options: { duration: number }) => {});
    vi.stubGlobal('Capacitor', { Plugins: { Haptics: { vibrate: native } } });
    expect(triggerHaptic('gift')).toBe(true);
    vi.advanceTimersByTime(31);
    expect(native.mock.calls).toEqual([[{ duration: 10 }]]);
    vi.advanceTimersByTime(1);
    expect(native.mock.calls).toEqual([[{ duration: 10 }], [{ duration: 16 }]]);
    expect(vibrate).not.toHaveBeenCalled();
  });
});

describe('AudioEngine.playFootstep', () => {
  const SURFACES: FootstepSurface[] = ['snow', 'cobble', 'wood', 'stone'];

  const param = () => ({
    value: 0, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(),
    cancelScheduledValues: vi.fn(), setTargetAtTime: vi.fn(),
  });
  const node = () => ({
    gain: param(), frequency: param(), detune: param(), Q: param(), type: '', buffer: null, loop: false,
    connect: vi.fn((to: unknown) => to), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn(),
  });

  /** Just enough Web Audio to unlock the engine and see which voices a step starts. */
  class FakeContext {
    static last: FakeContext;
    static allowed = true;
    state = 'suspended';
    currentTime = 1;
    sampleRate = 100;
    destination = {};
    oscillators: ReturnType<typeof node>[] = [];
    sources: ReturnType<typeof node>[] = [];
    constructor() { FakeContext.last = this; }
    resume = async () => { if (FakeContext.allowed) this.state = 'running'; };
    createGain = node;
    createBiquadFilter = node;
    createOscillator = () => { const n = node(); this.oscillators.push(n); return n; };
    createBufferSource = () => { const n = node(); this.sources.push(n); return n; };
    createBuffer = (_: number, length: number) => ({ getChannelData: () => new Float32Array(length) });
  }

  const unlocked = () => {
    vi.stubGlobal('window', { AudioContext: FakeContext, setInterval: () => 1, clearInterval: () => {} });
    const audio = new AudioEngine();
    audio.unlock();
    const ctx = FakeContext.last;
    ctx.oscillators = [];
    ctx.sources = [];
    return { audio, ctx };
  };

  beforeEach(() => { FakeContext.allowed = true; });
  afterEach(() => vi.unstubAllGlobals());

  it('is a safe no-op without Web Audio', () => {
    expect(typeof AudioEngine.prototype.playFootstep).toBe('function');
    const audio = new AudioEngine();
    for (const surface of SURFACES) {
      expect(() => { audio.playFootstep(surface); audio.playFootstep(surface, 1); }).not.toThrow();
    }
  });

  it('stays silent while the context is locked or the game is muted', () => {
    FakeContext.allowed = false;
    const locked = unlocked();
    locked.audio.playFootstep('snow');
    expect(locked.ctx.sources).toHaveLength(0);

    FakeContext.allowed = true;
    const muted = unlocked();
    muted.audio.setMuted(true);
    muted.audio.playFootstep('snow');
    expect(muted.ctx.sources).toHaveLength(0);
  });

  it('gives each surface its own ground tone and alternates the feet', () => {
    const ranges: Record<FootstepSurface, [number, number]> = {
      snow: [104, 116], cobble: [190, 240], wood: [125, 155], stone: [272, 290],
    };
    const { audio, ctx } = unlocked();
    for (const surface of SURFACES) {
      const [low, high] = ranges[surface];
      const middle = (low + high) / 2;
      const tone = (strideIndex: number): number => {
        ctx.currentTime += 0.3;
        audio.playFootstep(surface, strideIndex);
        return ctx.oscillators.at(-1)!.frequency.setValueAtTime.mock.calls[0][0];
      };
      const even = tone(0), odd = tone(1);
      expect(even, surface).toBeGreaterThanOrEqual(low);
      expect(even, surface).toBeLessThanOrEqual(middle);
      expect(odd, surface).toBeGreaterThanOrEqual(middle);
      expect(odd, surface).toBeLessThanOrEqual(high);
    }
    expect(ctx.oscillators).toHaveLength(SURFACES.length * 2);
    expect(ctx.sources).toHaveLength(SURFACES.length * 2);
  });

  it('skips a step that comes within 110 ms of the last one', () => {
    const { audio, ctx } = unlocked();
    audio.playFootstep('wood', 0);
    audio.playFootstep('wood', 1);
    ctx.currentTime += 0.1;
    audio.playFootstep('stone', 2);
    expect(ctx.sources).toHaveLength(1);
    ctx.currentTime += 0.02;
    audio.playFootstep('stone', 3);
    expect(ctx.sources).toHaveLength(2);
  });
});

function expectFiniteUniforms(uniforms: Record<string, THREE.IUniform>) {
  for (const [name, { value }] of Object.entries(uniforms)) {
    if (typeof value === 'number') expect(Number.isFinite(value), name).toBe(true);
    else if (typeof value?.toArray === 'function') expect(value.toArray().every(Number.isFinite), name).toBe(true);
  }
}

describe('TreeWind', () => {
  const weather = (kind: WeatherState['kind']): WeatherState => ({
    kind, sunIntensity: 0.8, snowfall: 0.3, fogDensity: 0.002, wind: { x: 3, y: 0, z: -2 }, sparkleStrength: 0.5,
    skyTopHex: 0x3a78c8, skyHorizonHex: 0xcfe4f5, sunColorHex: 0xfff0d0, ambientColorHex: 0x9fb8d8,
  });

  /** Runs the material hook on the few chunks it patches, without a GL context. */
  const compile = (isFrond: boolean) => {
    const material = new THREE.MeshStandardMaterial();
    applyTreeWindMaterial(material, isFrond);
    const shader = {
      uniforms: {} as Record<string, THREE.IUniform>,
      vertexShader: '#include <common>\nvoid main() {\n#include <begin_vertex>\n}',
      fragmentShader: '#include <common>\nvoid main() {\n#include <emissivemap_fragment>\n}',
    };
    material.onBeforeCompile(
      shader as unknown as Parameters<THREE.Material['onBeforeCompile']>[0],
      {} as THREE.WebGLRenderer,
    );
    return shader;
  };

  afterEach(() => updateTreeWind(0, weather('sun'), new THREE.Vector3(0, 1, 0)));

  it.each([
    [true, 'alpine-frond-wind-v1'],
    [false, 'alpine-tree-wind-v1'],
  ])('flags the material and shares one program key (frond: %s)', (isFrond, key) => {
    const first = new THREE.MeshStandardMaterial(), second = new THREE.MeshStandardMaterial();
    applyTreeWindMaterial(first, isFrond);
    applyTreeWindMaterial(second, isFrond);
    for (const material of [first, second]) {
      expect(material.userData.__treeWindApplied).toBe(true);
      expect(material.userData.__treeWindFrond).toBe(isFrond);
      expect(material.customProgramCacheKey()).toBe(key);
    }
  });

  it.each([true, false])('keeps the same hook when applied twice (frond: %s)', isFrond => {
    const material = new THREE.MeshStandardMaterial();
    const untouched = material.onBeforeCompile;
    applyTreeWindMaterial(material, isFrond);
    const hook = material.onBeforeCompile, key = material.customProgramCacheKey();
    expect(hook).not.toBe(untouched);
    expect(() => applyTreeWindMaterial(material, isFrond)).not.toThrow();
    expect(material.onBeforeCompile).toBe(hook);
    expect(material.customProgramCacheKey()).toBe(key);
    expect(material.userData.__treeWindApplied).toBe(true);
    expect(material.userData.__treeWindFrond).toBe(isFrond);
  });

  it.each([true, false])('injects the wind uniforms into the vertex shader (frond: %s)', isFrond => {
    const { uniforms, vertexShader } = compile(isFrond);
    expect(uniforms).toHaveProperty('uWindTime');
    expect(uniforms).toHaveProperty('uWindStrength');
    expect(vertexShader).toContain('uWindTime');
    expect(vertexShader).toContain('uWindStrength');
    expectFiniteUniforms(uniforms);
  });

  it('drives compiled materials with the wind strength of each weather', () => {
    const { uniforms } = compile(true);
    const sunDir = new THREE.Vector3(0.4, 0.8, 0.2).normalize();
    const strengths = [['sun', 0.11], ['snow', 0.24], ['blizzard', 0.42]] as const;
    strengths.forEach(([kind, strength], i) => {
      updateTreeWind(i + 1.5, weather(kind), sunDir);
      expect(uniforms.uWindTime.value).toBeCloseTo(i + 1.5);
      expect(uniforms.uWindStrength.value, kind).toBeCloseTo(strength);
      expectFiniteUniforms(uniforms);
    });
  });

  it('never leaks NaN into the wind uniforms', () => {
    const { uniforms } = compile(true);
    const calm = weather('snow');
    const broken: WeatherState = { ...calm, sunIntensity: NaN, wind: { x: NaN, y: NaN, z: NaN } };
    const up = new THREE.Vector3(0, 1, 0);
    const calls: Parameters<typeof updateTreeWind>[] = [
      [1.5],
      [NaN, calm, up],
      [Infinity, calm, up],
      [1.5, calm, new THREE.Vector3(0, 0, 0)],
      [1.5, calm, new THREE.Vector3(NaN, NaN, NaN)],
      [1.5, broken, up],
    ];
    for (const args of calls) {
      expect(() => updateTreeWind(...args)).not.toThrow();
      expectFiniteUniforms(uniforms);
    }
  });
});

describe('DiamondDust', () => {
  const focus = new THREE.Vector3(3, 12, -40);
  const uniformsOf = (dust: DiamondDust) => (dust.points!.material as THREE.ShaderMaterial).uniforms;

  it('builds no motes when disabled for mobileLite', () => {
    const dust = new DiamondDust(false, 280);
    expect(dust.points).toBeNull();
    expect(dust.moteCount).toBe(0);
    expect(dust.visible).toBe(false);
    expect(dust.children).toHaveLength(0);
    expect(() => { dust.update(1.5, focus, 0xffe0b0, 0.8); dust.dispose(); dust.dispose(); }).not.toThrow();
  });

  it('batches every mote into one additive points cloud', () => {
    const dust = new DiamondDust(true, 160);
    const points = dust.points!;
    expect(points).toBeInstanceOf(THREE.Points);
    expect(dust.children).toHaveLength(1);
    expect(dust.children[0]).toBe(points);
    expect(dust.moteCount).toBe(160);
    expect(dust.userData.__excludeAO).toBe(true);
    expect(points.userData.__excludeAO).toBe(true);
    expect(points.frustumCulled).toBe(false);
    const material = points.material as THREE.Material;
    expect(material.transparent).toBe(true);
    expect(material.depthWrite).toBe(false);
    expect(material.blending).toBe(THREE.AdditiveBlending);
    dust.dispose();
  });

  it('is enabled with 280 motes by default', () => {
    const dust = new DiamondDust();
    expect(dust.points).not.toBeNull();
    expect(dust.moteCount).toBe(280);
    dust.dispose();
  });

  it('passes time, focus, tint and strength to the shader', () => {
    const dust = new DiamondDust(true, 160);
    dust.update(1.5, focus, 0xffe0b0, 0.8);
    const { uTime, uFocus, uTint, uStrength } = uniformsOf(dust);
    expect(uTime.value).toBeCloseTo(1.5);
    expect(uFocus.value.toArray()).toEqual([3, 12, -40]);
    expect((uTint.value as THREE.Color).getHex()).toBe(0xffe0b0);
    expect(uStrength.value).toBeCloseTo(0.8);
    dust.dispose();
  });

  it('keeps its uniforms finite when fed broken numbers', () => {
    const dust = new DiamondDust(true, 160);
    const calls: Parameters<DiamondDust['update']>[] = [
      [NaN, focus, 0xffe0b0, 0.8],
      [Infinity, focus, 0xffe0b0, 0.8],
      [1.5, focus, 0xffe0b0, NaN],
      [1.5, focus, 0xffe0b0, Infinity],
      [1.5, new THREE.Vector3(NaN, 12, -40), 0xffe0b0, 0.8],
      [1.5, focus, NaN, 0.8],
    ];
    for (const args of calls) {
      expect(() => dust.update(...args)).not.toThrow();
      expectFiniteUniforms(uniformsOf(dust));
    }
    dust.dispose();
  });

  it('detaches its points on dispose and tolerates a second call', () => {
    const dust = new DiamondDust(true, 160);
    const points = dust.points!;
    const geometryFreed = vi.fn(), materialFreed = vi.fn();
    points.geometry.addEventListener('dispose', geometryFreed);
    (points.material as THREE.Material).addEventListener('dispose', materialFreed);
    expect(() => dust.dispose()).not.toThrow();
    expect(points.parent).toBeNull();
    expect(dust.children).toHaveLength(0);
    expect(geometryFreed).toHaveBeenCalled();
    expect(materialFreed).toHaveBeenCalled();
    expect(() => dust.dispose()).not.toThrow();
  });
});

describe('Carving biomechanics & phase-locked snow fan', () => {
  it('extends knees on fast edge switch and squats/angulates inside deep carve apex', () => {
    const surface = new TrackSurface(TRACKS.sunnegga);
    const ctrl = new RudolfController();
    const torso = new THREE.Object3D();
    torso.name = 'Torso';
    const internal = ctrl as unknown as {
      parts: Record<string, THREE.Object3D | null>;
      restPose: Map<string, { position: THREE.Vector3; rotation: THREE.Euler; scale: THREE.Vector3 }>;
      activeGear: string;
    };
    internal.activeGear = 'ski';
    internal.parts.Torso = torso;
    internal.restPose.set('Torso', {
      position: new THREE.Vector3(0, 0.85, 0),
      rotation: new THREE.Euler(),
      scale: new THREE.Vector3(1, 1, 1),
    });

    const state = createInitialRiderState('ski', surface);
    state.speed = 20;
    state.tuck = 0;

    // 1. Deep high-speed carve apex
    state.edgeAngle = 0.78;
    state.carveFlow = 0.9;
    for (let i = 0; i < 40; i++) ctrl.updateRiding(0.016, state);
    const apexY = torso.position.y;
    const apexX = torso.position.x;

    // 2. Fast edge-to-edge switch crossing through flat
    state.carveFlow = 0.0;
    state.edgeAngle = -0.78;
    let maxSwitchY = apexY;
    for (let i = 0; i < 20; i++) {
      ctrl.updateRiding(0.016, state);
      if (torso.position.y > maxSwitchY) maxSwitchY = torso.position.y;
    }

    expect(apexX).toBeGreaterThan(0.18);
    expect(maxSwitchY).toBeGreaterThan(apexY + 0.04);
  });

  it('bursts more spray on sharp edge bite than during a flat straight cruise', () => {
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    (globalThis as unknown as { window: unknown }).window = { devicePixelRatio: 1 };
    (globalThis as unknown as { document: unknown }).document = {
      createElement: () => ({
        width: 128,
        height: 128,
        getContext: () => ({
          createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
          putImageData: () => {},
          createRadialGradient: () => ({ addColorStop: () => {} }),
          fillRect: () => {},
          clearRect: () => {},
          set fillStyle(_v: unknown) {},
        }),
      }),
    };
    try {
      const surface = new TrackSurface(TRACKS.sunnegga);
      const countActive = (spray: SnowSpraySystem): number => {
        const alphas = (spray.mesh.geometry.getAttribute('aAlpha') as THREE.BufferAttribute).array as Float32Array;
        let n = 0;
        for (let i = 0; i < alphas.length; i++) if (alphas[i] > 0.001) n++;
        return n;
      };

      const flatSpray = new SnowSpraySystem();
      const flatRider = createInitialRiderState('ski', surface);
      flatRider.speed = 20;
      flatRider.edgeAngle = 0;
      flatRider.lateralSkid = 0;
      flatRider.carveFlow = 0;
      for (let i = 0; i < 12; i++) {
        flatSpray.emitCarveAndWake(flatRider, 0.016);
        flatSpray.update(0.016, { x: 0, y: 0, z: 0 });
      }
      const flatActive = countActive(flatSpray);

      const carveSpray = new SnowSpraySystem();
      const carveRider = createInitialRiderState('ski', surface);
      carveRider.speed = 20;
      carveRider.edgeAngle = 0;
      carveRider.lateralSkid = 0.2;
      carveRider.carveFlow = 0.85;
      carveSpray.emitCarveAndWake(carveRider, 0.016);
      carveRider.edgeAngle = 0.72;
      for (let i = 0; i < 12; i++) {
        carveSpray.emitCarveAndWake(carveRider, 0.016);
        carveSpray.update(0.016, { x: 0, y: 0, z: 0 });
      }
      const carveActive = countActive(carveSpray);

      expect(carveActive).toBeGreaterThan(flatActive * 2.5);
      flatSpray.dispose();
      carveSpray.dispose();
    } finally {
      (globalThis as unknown as { document: unknown }).document = prevDoc;
      (globalThis as unknown as { window: unknown }).window = prevWin;
    }
  });
});
