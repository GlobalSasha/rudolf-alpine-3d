import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SnowType } from '../../src/core/Contracts';
import { AudioEngine, snowSound, windSound } from '../../src/audio/AudioEngine';
import { createInitialRiderState } from '../../src/physics/RiderPhysics';
import { TRACKS } from '../../src/data/tracks';
import { WEATHER_PRESETS } from '../../src/render/WeatherSystem';
import { TrackSurface } from '../../src/world/Surface';

/** Just enough Web Audio to run the engine: every node accepts connections, every param records its targets. */
class FakeContext {
  static last: FakeContext;
  /** What the browser does with resume(): iOS only honours it inside a finished tap. */
  static allowed = true;
  state = 'suspended';
  currentTime = 1;
  sampleRate = 8000;
  destination = {};
  started = 0;
  constructor() { FakeContext.last = this; }
  resume = vi.fn(async () => { if (FakeContext.allowed) this.state = 'running'; });
  suspend = vi.fn(async () => { this.state = 'suspended'; });
  close = vi.fn(async () => {});
  private param = () => {
    const p = { value: 0, target: NaN } as Record<string, unknown>;
    for (const m of ['setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime', 'cancelScheduledValues']) p[m] = vi.fn();
    p.setTargetAtTime = vi.fn((v: number) => { p.target = v; });
    return p;
  };
  private node = () => {
    const n = {
      gain: this.param(), frequency: this.param(), detune: this.param(), Q: this.param(), pan: this.param(),
      type: '', buffer: null, loop: false,
      connect: vi.fn((to: unknown) => to), disconnect: vi.fn(), start: vi.fn(() => { this.started++; }), stop: vi.fn(),
    };
    return n;
  };
  createGain = this.node;
  createBiquadFilter = this.node;
  createBufferSource = this.node;
  createOscillator = this.node;
  createStereoPanner = this.node;
  createBuffer = (_: number, length: number) => ({ getChannelData: () => new Float32Array(length) });
}

beforeEach(() => {
  FakeContext.allowed = true;
  vi.stubGlobal('window', { AudioContext: FakeContext, setInterval: () => 1, clearInterval: () => {} });
  vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
});
afterEach(() => vi.unstubAllGlobals());

describe('snow under the gear', () => {
  const at = (snowType: SnowType, edgeAngle: number, lateralSkid: number, speed = 20, time = 0) =>
    snowSound({ snowType, edgeAngle, lateralSkid, speed }, time);

  it('gives every snow its own voice', () => {
    const [packed, powder, ice] = (['packed', 'powder', 'ice'] as const).map(s => at(s, 0.9, 1.5));
    // Powder: low and broad, hardly any edge. Ice: a thin, high, resonant ring over almost no hiss.
    expect(powder.hissHz).toBeLessThan(packed.hissHz * 0.5);
    expect(powder.edgeGain).toBeLessThan(packed.edgeGain * 0.3);
    expect(ice.edgeHz).toBeGreaterThan(packed.edgeHz * 1.2);
    expect(ice.edgeQ).toBeGreaterThan(packed.edgeQ * 2);
    expect(ice.hissGain).toBeLessThan(packed.hissGain * 0.4);
  });

  it('sharpens and grows with the edge and the speed, and is silent at rest', () => {
    for (const snow of ['packed', 'powder', 'ice'] as const) {
      const flat = at(snow, 0, 0);
      const carved = at(snow, 0.95, 0);
      const faster = at(snow, 0.95, 0, 28);
      expect(carved.hissGain + carved.edgeGain, snow).toBeGreaterThan(flat.hissGain + flat.edgeGain);
      expect(faster.hissHz, snow).toBeGreaterThan(carved.hissHz);
      expect(faster.hissGain, snow).toBeGreaterThan(carved.hissGain);
      const still = at(snow, 0.95, 3, 0.2);
      expect(still.hissGain + still.edgeGain, snow).toBe(0);
    }
  });

  it('chatters on ice only, and stays within safe levels at any extreme', () => {
    const wobble = (snow: SnowType) => {
      const gains = Array.from({ length: 40 }, (_, i) => at(snow, 0.9, 2, 20, i / 60).edgeGain);
      return Math.max(...gains) / Math.min(...gains);
    };
    expect(wobble('ice')).toBeGreaterThan(2);
    expect(wobble('packed')).toBe(1);
    for (const snow of ['packed', 'powder', 'ice'] as const) {
      const loud = at(snow, 1.2, 30, 60);
      expect(loud.hissGain).toBeLessThan(0.32);
      expect(loud.edgeGain).toBeLessThan(0.27);
    }
  });
});

it('opens the wind up with speed and again in the air', () => {
  const slow = windSound(2, 6, 0);
  const fast = windSound(2, 30, 0);
  const flying = windSound(2, 30, 0.8);
  expect(fast.gain).toBeGreaterThan(slow.gain * 1.5);
  expect(fast.hz).toBeGreaterThan(slow.hz);
  expect(flying.gain).toBeGreaterThan(fast.gain);
  expect(flying.hz).toBeGreaterThan(fast.hz);
  expect(windSound(2, 0, 3)).toEqual(windSound(2, 0, 0));
  expect(windSound(20, 60, 5).gain).toBeLessThan(0.4);
});

describe('audio engine', () => {
  it('keeps trying to start until the browser lets it, and again after iOS has interrupted it', async () => {
    const audio = new AudioEngine();
    FakeContext.allowed = false;
    audio.unlock();
    await Promise.resolve();
    expect(audio.isUnlocked()).toBe(true);
    expect(audio.isRunning()).toBe(false);
    FakeContext.allowed = true;
    audio.unlock();
    await Promise.resolve();
    expect(audio.isRunning()).toBe(true);
    FakeContext.last.state = 'interrupted';
    expect(audio.isRunning()).toBe(false);
    audio.unlock();
    await Promise.resolve();
    expect(audio.isRunning()).toBe(true);
    audio.dispose();
  });

  it('plays the near miss, the landing and a long gift streak, and none of them while muted', () => {
    const audio = new AudioEngine();
    audio.unlock();
    const ctx = FakeContext.last;
    const sounds: Array<() => void> = [
      () => audio.playNearMiss(-1), () => audio.playLanding(1), () => audio.playLanding(-0.2), () => audio.playGiftPickup(1),
      () => audio.playGiftPickup(40, true),
    ];
    for (const play of sounds) {
      const before = ctx.started;
      play();
      expect(ctx.started).toBeGreaterThan(before);
    }
    audio.setMuted(true);
    const before = ctx.started;
    for (const play of sounds) play();
    expect(ctx.started).toBe(before);
    audio.dispose();
  });

  it('runs its frame update through every rider state', () => {
    const audio = new AudioEngine();
    audio.unlock();
    const rider = createInitialRiderState('ski', new TrackSurface(TRACKS.sunnegga));
    const frame = () => audio.update(1 / 60, { mode: 'RIDING', isInsideChalet: false, weather: WEATHER_PRESETS.sun, rider });
    for (const snowType of ['packed', 'powder', 'ice'] as const) {
      Object.assign(rider, { snowType, speed: 22, edgeAngle: 0.8, lateralSkid: 2 });
      expect(frame).not.toThrow();
    }
    Object.assign(rider, { mode: 'air', airborneTime: 0.7 });
    expect(frame).not.toThrow();
    Object.assign(rider, { mode: 'ground', grinding: true });
    expect(frame).not.toThrow();
    audio.dispose();
  });
});
