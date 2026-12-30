import type { GameMode, RiderState, TrackDifficulty, WeatherState } from '../core/Contracts';
import type { ChaletTrackId } from '../gameplay/GameSave';

export interface AudioUpdateContext {
  mode: GameMode;
  inMainMenu?: boolean;
  paused?: boolean;
  trackDifficulty?: TrackDifficulty;
  twilight?: boolean;
  isInsideChalet: boolean;
  weather: WeatherState;
  rider?: RiderState;
  /** Optional 0..2 fire strength multiplier (e.g. boosted when firewood is added) */
  fireplaceIntensity?: number;
}

// Cozy Alpine Lo-Fi progression @ 72 BPM: Fmaj7 - Dm7 - Gm7 - C9
const CHORDS: Array<{ rootHz: number; notesHz: number[] }> = [
  // Fmaj7: F3, A3, C4, E4, A4 | Bass F2
  { rootHz: 87.31, notesHz: [174.61, 220.0, 261.63, 329.63, 440.0] },
  // Dm7: D3, F3, A3, C4, E4 | Bass D2
  { rootHz: 73.42, notesHz: [146.83, 174.61, 220.0, 261.63, 329.63] },
  // Gm7: G3, Bb3, D4, F4, A4 | Bass G2
  { rootHz: 98.0, notesHz: [196.0, 233.08, 293.66, 349.23, 440.0] },
  // C9: C3, E3, Bb3, D4, G4 | Bass C2
  { rootHz: 65.41, notesHz: [130.81, 164.81, 233.08, 293.66, 392.0] },
];

export const CHALET_TRACKS: Record<
  ChaletTrackId,
  { title: string; chords: Array<{ rootHz: number; notesHz: number[] }> }
> = {
  hearth: { title: 'У камина', chords: CHORDS },
  // Am7 - Fmaj7 - Cmaj7 - G6
  snowfall: {
    title: 'Снегопад',
    chords: [
      { rootHz: 110.0, notesHz: [220.0, 261.63, 329.63, 392.0, 440.0] },
      { rootHz: 87.31, notesHz: [174.61, 220.0, 261.63, 329.63, 440.0] },
      { rootHz: 65.41, notesHz: [130.81, 164.81, 196.0, 246.94, 329.63] },
      { rootHz: 98.0, notesHz: [196.0, 246.94, 293.66, 329.63, 392.0] },
    ],
  },
  // Bbmaj7 - Am7 - Gm7 - Fmaj7
  starlight: {
    title: 'Звёздная ночь',
    chords: [
      { rootHz: 116.54, notesHz: [233.08, 293.66, 349.23, 440.0, 466.16] },
      { rootHz: 110.0, notesHz: [220.0, 261.63, 329.63, 392.0, 440.0] },
      { rootHz: 98.0, notesHz: [196.0, 233.08, 293.66, 349.23, 440.0] },
      { rootHz: 87.31, notesHz: [174.61, 220.0, 261.63, 329.63, 440.0] },
    ],
  },
};

type BgmTrackId = ChaletTrackId | 'menu' | 'slope_sunny' | 'slope_extreme';
type BgmVoice = { source: AudioBufferSourceNode; gain: GainNode };
const BGM_FADE = 1.1;
const BGM_URLS: Record<BgmTrackId, string> = {
  menu: './assets/audio/bgm-menu.mp3',
  hearth: './assets/audio/bgm-hearth.mp3',
  snowfall: './assets/audio/bgm-snowfall.mp3',
  starlight: './assets/audio/bgm-starlight.mp3',
  slope_sunny: './assets/audio/bgm-slope-sunny.mp3',
  slope_extreme: './assets/audio/bgm-slope-extreme.mp3',
};

const MUSIC_BUS_GAIN = 0.38;
const AMBIENT_BUS_GAIN = 0.85;
const SFX_BUS_GAIN = 0.9;

const BPM = 72;
const SIXTEENTH_DURATION = 60 / BPM / 4; // ~0.2083s

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

const PENTATONIC = [0, 2, 4, 7, 9];

/** Step 0 is C5. A gift streak climbs this scale for two octaves, so any run of pickups stays in tune. */
export function giftNoteHz(step: number): number {
  const s = clamp(Math.round(step), 0, 10);
  return 523.25 * 2 ** (PENTATONIC[s % 5] / 12 + Math.floor(s / 5));
}

export type FootstepSurface = 'snow' | 'cobble' | 'wood' | 'stone';

/** Every step is a filtered noise burst (the sole) over a short sine (the ground). */
interface FootstepVoice {
  noiseHz: readonly [number, number];
  noiseQ: number;
  noiseGain: number;
  noiseS: number;
  toneHz: readonly [number, number];
  toneEndHz: number;
  toneGain: number;
  toneS: number;
}

const FOOTSTEPS: Record<FootstepSurface, FootstepVoice> = {
  // Crunch over a soft low thump
  snow: {
    noiseHz: [1100, 1600], noiseQ: 0.9, noiseGain: 0.11, noiseS: 0.095,
    toneHz: [104, 116], toneEndHz: 72, toneGain: 0.07, toneS: 0.08,
  },
  // Muted click
  cobble: {
    noiseHz: [650, 900], noiseQ: 1.6, noiseGain: 0.12, noiseS: 0.035,
    toneHz: [190, 240], toneEndHz: 165, toneGain: 0.07, toneS: 0.055,
  },
  // Hollow plank with a faint knock
  wood: {
    noiseHz: [395, 445], noiseQ: 2.6, noiseGain: 0.09, noiseS: 0.028,
    toneHz: [125, 155], toneEndHz: 82, toneGain: 0.13, toneS: 0.08,
  },
  // Hard slap with a tight ping
  stone: {
    noiseHz: [850, 1200], noiseQ: 1.4, noiseGain: 0.12, noiseS: 0.03,
    toneHz: [272, 290], toneEndHz: 268, toneGain: 0.05, toneS: 0.05,
  },
};

/** Noise bands under the gear: `hiss` is the base running over snow, `edge` the steel biting into it. */
export interface SnowSound {
  hissHz: number;
  hissQ: number;
  hissGain: number;
  edgeHz: number;
  edgeQ: number;
  edgeGain: number;
}

/** Packed snow hisses and sharpens with the edge, powder stays a low soft whoosh, ice chatters metallically. */
export function snowSound(
  r: Pick<RiderState, 'speed' | 'edgeAngle' | 'lateralSkid' | 'snowType'>, time: number,
): SnowSound {
  const pace = clamp(r.speed / 28, 0, 1.2);
  const edge = clamp(Math.abs(r.edgeAngle) / 0.95, 0, 1.1);
  const skid = clamp(Math.abs(r.lateralSkid) / 8.5, 0, 1.2);
  const moving = clamp((r.speed - 0.6) / 1.5, 0, 1);
  if (r.snowType === 'powder') {
    return {
      hissHz: 420 + pace * 380 + edge * 160, hissQ: 0.5, hissGain: moving * (0.03 + pace * 0.15 + edge * pace * 0.07),
      edgeHz: 1100, edgeQ: 0.8, edgeGain: moving * skid * 0.05,
    };
  }
  if (r.snowType === 'ice') {
    const chatter = 0.65 + 0.35 * Math.sin(time * (56 + pace * 34));
    return {
      hissHz: 2100 + pace * 900, hissQ: 1.1, hissGain: moving * (0.008 + pace * 0.05),
      edgeHz: 2900 + edge * 800 + skid * 700, edgeQ: 7, edgeGain: moving * clamp(edge * pace * 0.13 + skid * 0.2, 0, 0.26) * chatter,
    };
  }
  return {
    hissHz: 1050 + pace * 950 + edge * 850, hissQ: 0.7 + edge * 0.4, hissGain: moving * (0.02 + pace * 0.12 + edge * pace * 0.06),
    edgeHz: 1800 + edge * 600 + skid * 750, edgeQ: 3.2, edgeGain: moving * clamp(skid * 0.16 + edge * pace * 0.045, 0, 0.24),
  };
}

/** Wind past the ears: weather, plus a rush that opens up with speed and once more in the air. */
export function windSound(weatherWind: number, speed: number, airTime: number): { hz: number; gain: number } {
  const blow = clamp((weatherWind + speed * 0.35) / 22, 0.08, 1);
  const rush = clamp((speed - 13) / 22, 0, 1);
  const air = clamp(airTime / 0.6, 0, 1) * clamp(speed / 16, 0, 1);
  return { hz: 650 + blow * 1550 + rush * 500 + air * 800, gain: 0.04 + blow * 0.18 + rush * 0.07 + air * 0.06 };
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private synthBus: GainNode | null = null;
  private bgmFilter: BiquadFilterNode | null = null;
  private bgmDuckGain: GainNode | null = null;
  private readonly bgmBuffers = new Map<BgmTrackId, AudioBuffer>();
  private readonly bgmLoads = new Map<BgmTrackId, AbortController>();
  private readonly bgmVoices = new Set<BgmVoice>();
  private desiredBgm: BgmTrackId | null = null;
  private activeBgm: (BgmVoice & { id: BgmTrackId }) | null = null;
  private ambientBus: GainNode | null = null;
  private sfxBus: GainNode | null = null;

  // Continuous procedural channels
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private fireRumbleGain: GainNode | null = null;
  private snowHissGain: GainNode | null = null;
  private snowHissFilter: BiquadFilterNode | null = null;
  private edgeScrapeGain: GainNode | null = null;
  private edgeScrapeFilter: BiquadFilterNode | null = null;
  private vinylGain: GainNode | null = null;

  private noiseBuffer: AudioBuffer | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;

  private muted = false;
  private unlocked = false;
  private disposed = false;

  private musicVolume = 1;
  private sfxVolume = 1;
  private chaletTrack: ChaletTrackId = 'hearth';
  /** Follows `chaletTrack` at the next bar line. */
  private playingTrack: ChaletTrackId = 'hearth';

  // Lo-fi scheduler state
  private schedulerId: number | null = null;
  private nextStepTime = 0;
  private stepIndex = 0;

  // Fireplace crackle timer
  private nextCrackleCooldown = 0.2;
  private firewoodBoostTimer = 0;
  private currentInsideChalet = true;
  private currentFireplaceLevel = 1.0;
  private readonly lastVariation = new Map<string, number>();
  private readonly lastSfxTime = new Map<string, number>();

  /** Pick a variation index in [0, count) that never repeats the immediately preceding call for `key` (B8.2). */
  public pickVariation(key: string, count: number): number {
    if (count <= 1) return 0;
    const prev = this.lastVariation.get(key) ?? -1;
    let next = Math.floor(Math.random() * count);
    if (next === prev) next = (prev + 1 + Math.floor(Math.random() * (count - 1))) % count;
    this.lastVariation.set(key, next);
    return next;
  }

  /** Simple voice/rate limiter per SFX channel to avoid stacked clipping bursts (B8.2). */
  private allowSfx(key: string, minGapMs: number): boolean {
    if (!this.ctx) return false;
    const nowMs = this.ctx.currentTime * 1000;
    const last = this.lastSfxTime.get(key) ?? -Infinity;
    const gap = nowMs - last;
    if (gap > 0 && gap < minGapMs) return false;
    this.lastSfxTime.set(key, nowMs);
    return true;
  }

  /** Subtle brief music ducking on heavy impacts so thuds read clearly over the soundtrack (B8.2). */
  private duckMusic(depth = 0.62, holdS = 0.28): void {
    if (!this.ctx || !this.bgmDuckGain) return;
    const now = this.ctx.currentTime;
    const g = this.bgmDuckGain.gain;
    g.cancelScheduledValues(now);
    g.setTargetAtTime(clamp(depth, 0.2, 1), now, 0.025);
    g.setTargetAtTime(1.0, now + holdS, 0.22);
  }

  /** Distance-based air absorption low-pass cutoff (Hz) for distant SFX (B8.2). */
  public static distanceLowpassHz(distanceM: number): number {
    return clamp(12000 * Math.exp(-Math.max(0, distanceM) / 28), 650, 12000);
  }

  private backgrounded = false;

  public setBackgrounded(hidden: boolean): void {
    this.backgrounded = hidden;
    if (!this.ctx || this.disposed) return;
    if (hidden) void this.ctx.suspend();
    else if (this.unlocked) void this.ctx.resume();
  }

  public unlock(): void {
    if (this.disposed || this.backgrounded) return;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.buildAudioGraph(this.ctx);
      this.startLoFiScheduler();
    }

    // iOS also parks the context as "interrupted" after a call or an app switch, and refuses until that is over.
    if (this.ctx.state !== 'running') {
      this.ctx.resume().catch(() => {});
    }

    this.unlocked = true;
  }

  public isUnlocked(): boolean {
    return this.unlocked;
  }

  /** False until a gesture has really started the context, however often `unlock` was called before it. */
  public isRunning(): boolean {
    return this.ctx?.state === 'running';
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.85, this.ctx.currentTime, 0.05);
    }
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  /** The music bus controls both the soundtrack and its synth fallback. */
  public setMusicVolume(v: number): void {
    if (!Number.isFinite(v)) return;
    this.musicVolume = clamp(v, 0, 1);
    if (this.ctx && this.musicBus) {
      this.musicBus.gain.setTargetAtTime(MUSIC_BUS_GAIN * this.musicVolume, this.ctx.currentTime, 0.05);
    }
  }

  public getMusicVolume(): number {
    return this.musicVolume;
  }

  /** Scales effects and ambience (wind, fire) together. */
  public setSfxVolume(v: number): void {
    if (!Number.isFinite(v)) return;
    this.sfxVolume = clamp(v, 0, 1);
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.sfxBus?.gain.setTargetAtTime(SFX_BUS_GAIN * this.sfxVolume, now, 0.05);
    this.ambientBus?.gain.setTargetAtTime(AMBIENT_BUS_GAIN * this.sfxVolume, now, 0.05);
  }

  public getSfxVolume(): number {
    return this.sfxVolume;
  }

  public setChaletTrack(id: ChaletTrackId): void {
    this.chaletTrack = id;
  }

  public getChaletTrack(): ChaletTrackId {
    return this.chaletTrack;
  }

  /**
   * Call when Rudolf tosses firewood into the fireplace.
   */
  public boostFirewood(): void {
    this.firewoodBoostTimer = 8.0;
    if (!this.ctx || !this.sfxBus) return;
    const now = this.ctx.currentTime;

    // Warm hollow wood thump
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(62, now + 0.14);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(gain);
    gain.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.2);

    // Burst of crisp sparks
    for (let i = 0; i < 4; i++) {
      this.scheduleFireCrackle(now + 0.08 + i * 0.09 + Math.random() * 0.06, 1.35);
    }
  }

  private lastDeliveryChime = -Infinity;

  public playDeliveryChime(): void {
    if (!this.ctx || this.ctx.currentTime - this.lastDeliveryChime < 0.09) return;
    this.lastDeliveryChime = this.ctx.currentTime;
    this.playGiftPickup(3);
  }

  /**
   * Sparkling winter bell chime on gift pickup; each gift of a streak rings one pentatonic step higher.
   */
  public playGiftPickup(streak: number, golden = false): void {
    if (!this.ctx || !this.sfxBus || this.muted) return;
    const now = this.ctx.currentTime;
    const freqs = (golden ? [0, 2, 3, 5] : [0, 3]).map((up) => giftNoteHz(Math.min(streak - 1, 7) + up));
    freqs.forEach((freq, idx) => {
      if (!this.ctx || !this.sfxBus) return;
      const start = now + idx * 0.045;
      const osc = this.ctx.createOscillator();
      const overtone = this.ctx.createOscillator();
      const gain = this.ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      overtone.type = 'triangle';
      overtone.frequency.setValueAtTime(freq * 2.01, start);

      const overtoneGain = this.ctx.createGain();
      overtoneGain.gain.value = 0.18;

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(golden ? 0.16 : 0.14, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + (golden ? 0.65 : 0.42));

      osc.connect(gain);
      overtone.connect(overtoneGain);
      overtoneGain.connect(gain);
      gain.connect(this.sfxBus);

      osc.start(start);
      overtone.start(start);
      osc.stop(start + 0.7);
      overtone.stop(start + 0.7);
    });
  }

  /** Alpine bell for a perfect landing; each one in a row rings a pentatonic step higher, eight steps at most. */
  public playPerfectStomp(streak: number): void {
    const hz = giftNoteHz(clamp(Math.floor(streak), 1, 8) - 1);
    // Partials of a struck bell: the upper ones are not harmonic and die away first.
    this.townNote(hz, hz, 0, 1.1, 0.15);
    this.townNote(hz * 2.76, hz * 2.76, 0, 0.45, 0.05);
    this.townNote(hz * 5.4, hz * 5.4, 0, 0.16, 0.025);
    this.townNote(hz * 1.5, hz * 1.5, 0.07, 0.8, 0.07);
  }

  private townNote(hz: number, target: number, delay: number, duration: number, level: number): void {
    if (!this.ctx || !this.sfxBus || this.muted) return;
    const start = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator(), gain = this.ctx.createGain();
    osc.frequency.setValueAtTime(hz, start);
    osc.frequency.exponentialRampToValueAtTime(target, start + duration * 0.55);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(level, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain).connect(this.sfxBus);
    osc.start(start);
    osc.stop(start + duration);
  }

  /** Rising hum for the magnet, icy shimmer for the shield. */
  public playPowerUp(kind: 'magnet' | 'shield'): void {
    if (kind === 'magnet') {
      this.townNote(196, 587, 0, 0.45, 0.12);
      this.townNote(294, 880, 0.09, 0.5, 0.09);
      this.townNote(1175, 1175, 0.24, 0.4, 0.06);
    } else {
      [1047, 1568, 2093].forEach((hz, i) => {
        this.townNote(hz, hz, i * 0.06, 0.7, 0.08);
        this.townNote(hz * 2.76, hz * 2.76, i * 0.06, 0.25, 0.025);
      });
    }
  }

  /** Ice cracks and its splinters ring down the scale. */
  public playShieldBreak(): void {
    this.townNote(220, 70, 0, 0.32, 0.18);
    [3136, 2637, 2093, 1760, 1319].forEach((hz, i) => this.townNote(hz, hz * 0.94, i * 0.045, 0.3, 0.07));
  }

  /** Each of the three stars starts a third higher than the one before. */
  public playStarCollect(index: number): void {
    const root = [523.25, 659.25, 783.99][clamp(Math.floor(index), 0, 2)];
    [1, 1.25, 1.5, 2].forEach((ratio, i) => {
      this.townNote(root * ratio, root * ratio, i * 0.08, 0.9, 0.12);
      this.townNote(root * ratio * 2.76, root * ratio * 2.76, i * 0.08, 0.3, 0.03);
    });
  }

  public playQuestComplete(): void {
    [392, 523.25, 659.25, 783.99, 1046.5].forEach((hz, i) => this.townNote(hz, hz, i * 0.1, i === 4 ? 1.3 : 0.5, 0.11));
  }

  /** Two coins and a small bell. */
  public playWardrobeBuy(): void {
    this.townNote(1319, 1319, 0, 0.16, 0.09);
    this.townNote(1760, 1760, 0.08, 0.4, 0.09);
    this.townNote(1047, 1047, 0.2, 0.8, 0.08);
    this.townNote(1568, 1568, 0.2, 0.8, 0.05);
  }

  public playClockChime(): void {
    [392, 523.25, 659.25, 784].forEach((hz, i) => {
      this.townNote(hz, hz, i * 0.21, 2.3, 0.16);
      this.townNote(hz * 2.71, hz * 2.71, i * 0.21, 0.8, 0.045);
    });
  }

  public playLoopBoost(): void {
    this.playTurboBoost();
    this.townNote(164, 1318, 0, 1.15, 0.09);
  }

  public playSkaterBoing(): void {
    this.townNote(140, 740, 0, 0.34, 0.16);
    this.townNote(988, 784, 0.13, 0.25, 0.1);
    this.townNote(1318, 1175, 0.25, 0.4, 0.08);
  }

  /** Electric whoosh and a two-note chime for a close call, panned to the side it went by on (-1 left .. 1 right). */
  public playNearMiss(pan: number): void {
    if (!this.ctx || !this.sfxBus || !this.noiseBuffer || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    let out: AudioNode = this.sfxBus;
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(pan * 0.7, now);
      panner.connect(this.sfxBus);
      out = panner;
    }

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = 1.8;
    band.frequency.setValueAtTime(700, now);
    band.frequency.exponentialRampToValueAtTime(3600, now + 0.09);
    band.frequency.exponentialRampToValueAtTime(600, now + 0.32);
    const air = ctx.createGain();
    air.gain.setValueAtTime(0.001, now);
    air.gain.linearRampToValueAtTime(0.3, now + 0.08);
    air.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    src.connect(band).connect(air).connect(out);
    src.start(now);
    src.stop(now + 0.36);

    const tone = (type: OscillatorType, from: number, to: number, delay: number, duration: number, level: number) => {
      const t = now + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(from, t);
      osc.frequency.exponentialRampToValueAtTime(to, t + duration * 0.4);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(level, t + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
      osc.connect(gain).connect(out);
      osc.start(t);
      osc.stop(t + duration + 0.02);
    };
    tone('sawtooth', 2600, 520, 0, 0.12, 0.05);
    tone('triangle', giftNoteHz(7), giftNoteHz(7), 0.05, 0.3, 0.1);
    tone('triangle', giftNoteHz(9), giftNoteHz(9), 0.11, 0.42, 0.1);
  }

  /** Low-end thump and a snow puff on touchdown. `strength` is 0..1. */
  public playLanding(strength: number): void {
    if (!this.ctx || !this.sfxBus || !this.pinkNoiseBuffer || this.muted) return;
    if (!this.allowSfx('landing', 70)) return;
    const now = this.ctx.currentTime;
    const s = clamp(strength, 0, 1);
    const v = this.pickVariation('landing', 4);
    const pitchJitter = 0.94 + v * 0.04;
    if (s > 0.6) this.duckMusic(0.72, 0.2);

    const thump = this.ctx.createOscillator();
    const thumpGain = this.ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime((96 - s * 14) * pitchJitter, now);
    thump.frequency.exponentialRampToValueAtTime(34, now + 0.16 + s * 0.08);
    thumpGain.gain.setValueAtTime(0.001, now);
    thumpGain.gain.linearRampToValueAtTime(0.08 + s * 0.34, now + 0.008);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.2 + s * 0.16);
    thump.connect(thumpGain).connect(this.sfxBus);
    thump.start(now);
    thump.stop(now + 0.4);

    const puff = this.ctx.createBufferSource();
    puff.buffer = this.pinkNoiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(900 + s * 900, now);
    lp.frequency.exponentialRampToValueAtTime(240, now + 0.3);
    const puffGain = this.ctx.createGain();
    puffGain.gain.setValueAtTime(0.001, now);
    puffGain.gain.linearRampToValueAtTime(0.06 + s * 0.16, now + 0.015);
    puffGain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    puff.connect(lp).connect(puffGain).connect(this.sfxBus);
    puff.start(now);
    puff.stop(now + 0.36);
  }

  public playJump(): void {
    if (!this.ctx || !this.sfxBus || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 1.6;
    filter.frequency.setValueAtTime(320, now);
    filter.frequency.exponentialRampToValueAtTime(1450, now + 0.22);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxBus);
    src.start(now);
    src.stop(now + 0.28);
  }

  private lastFootstep = -Infinity;

  /** One step in the hub. `strideIndex` alternates the feet: the odd one lands a touch higher and softer. */
  public playFootstep(surface: FootstepSurface, strideIndex = 0): void {
    if (!this.ctx || !this.sfxBus || !this.noiseBuffer || this.muted || !this.isRunning()) return;
    const now = this.ctx.currentTime;
    if (now - this.lastFootstep < 0.11) return;
    this.lastFootstep = now;

    const step = FOOTSTEPS[surface];
    const oddFoot = strideIndex % 2 !== 0;
    // Each foot keeps to its own half of the range, so left and right differ and no two steps match.
    const pitch = ([low, high]: readonly [number, number]) =>
      low + (high - low) * ((oddFoot ? 0.5 : 0) + Math.random() * 0.5);
    const level = (oddFoot ? 0.88 : 1) * (0.9 + Math.random() * 0.2);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const band = this.ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = step.noiseQ;
    band.frequency.setValueAtTime(pitch(step.noiseHz), now);
    const noiseGain = this.ctx.createGain();
    noiseGain.gain.setValueAtTime(0.001, now);
    noiseGain.gain.linearRampToValueAtTime(step.noiseGain * level, now + 0.004);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + step.noiseS);
    src.connect(band).connect(noiseGain).connect(this.sfxBus);
    src.start(now, Math.random() * 2);
    src.stop(now + step.noiseS + 0.01);

    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(pitch(step.toneHz), now);
    osc.frequency.exponentialRampToValueAtTime(step.toneEndHz, now + step.toneS);
    oscGain.gain.setValueAtTime(0.001, now);
    oscGain.gain.linearRampToValueAtTime(step.toneGain * level, now + 0.004);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + step.toneS);
    osc.connect(oscGain).connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + step.toneS + 0.01);
  }

  public playWipeout(): void {
    if (!this.ctx || !this.sfxBus || !this.pinkNoiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;

    // Soft snowy thud
    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.28);
    oscGain.gain.setValueAtTime(0.001, now);
    oscGain.gain.linearRampToValueAtTime(0.32, now + 0.015);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    osc.connect(oscGain);
    oscGain.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.34);

    // Muffled snow puff burst
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.pinkNoiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(750, now);
    filter.frequency.exponentialRampToValueAtTime(220, now + 0.4);
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.001, now);
    nGain.gain.linearRampToValueAtTime(0.22, now + 0.03);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.sfxBus);
    noise.start(now);
    noise.stop(now + 0.45);
  }

  public playFinish(): void {
    if (!this.ctx || !this.sfxBus || this.muted) return;
    const now = this.ctx.currentTime;
    // Warm Fmaj9 celebratory Alpine fanfare chord
    const notes = [349.23, 440.0, 523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      if (!this.ctx || !this.sfxBus) return;
      const t = now + i * 0.07;
      const osc = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(freq * 1.003, t);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2600, t);

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.11, t + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.45);

      osc.connect(filter);
      osc2.connect(filter);
      filter.connect(gain);
      gain.connect(this.sfxBus);

      osc.start(t);
      osc2.start(t);
      osc.stop(t + 1.5);
      osc2.stop(t + 1.5);
    });
  }

  public playUIClick(): void {
    if (!this.ctx || !this.sfxBus || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(640, now);
    osc.frequency.exponentialRampToValueAtTime(860, now + 0.045);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.075, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(gain);
    gain.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.065);
  }

  /** Crisp wooden/ice marimba tick for carousel slides and tab switches. */
  public playUITick(): void {
    if (!this.ctx || !this.sfxBus || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(920, now);
    osc.frequency.exponentialRampToValueAtTime(540, now + 0.028);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.045, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.036);
    osc.connect(gain);
    gain.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.04);
  }

  /** Sparkling rising holiday bell chime as each Finish star pops in (starIndex = 0, 1, 2). */
  public playStarChime(starIndex: number): void {
    if (!this.ctx || !this.sfxBus || this.muted) return;
    const now = this.ctx.currentTime;
    const freqs = [587.33, 783.99, 1046.5]; // D5 -> G5 -> C6 joyous holiday triad
    const base = freqs[Math.max(0, Math.min(2, starIndex))]!;
    const partials = starIndex === 2 ? [1, 1.5, 2] : [1, 2];
    for (const mult of partials) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = mult === 1 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(base * mult, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(mult === 1 ? 0.11 : 0.05, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0005, now + (starIndex === 2 ? 0.55 : 0.34));
      osc.connect(gain);
      gain.connect(this.sfxBus);
      osc.start(now);
      osc.stop(now + 0.58);
    }
  }

  /**
   * Deep woody trunk thud + heavy cascading snow-branch rustle when hitting a spruce tree.
   */
  public playTreeImpact(energy = 0.75, distanceM = 0): void {
    if (!this.ctx || !this.sfxBus || this.muted) return;
    if (!this.allowSfx('tree', 90)) return;
    const now = this.ctx.currentTime;
    const e = clamp(energy, 0.15, 1);
    const v = this.pickVariation('tree', 4);
    const pitchJitter = 0.92 + v * 0.055;
    if (e > 0.5 && distanceM < 12) this.duckMusic(0.62, 0.28);

    // 1. Woody trunk thump
    const thud = this.ctx.createOscillator();
    const thudGain = this.ctx.createGain();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(118 * pitchJitter, now);
    thud.frequency.exponentialRampToValueAtTime(42 * pitchJitter, now + 0.18);
    thudGain.gain.setValueAtTime(0.001, now);
    thudGain.gain.linearRampToValueAtTime(0.18 + e * 0.2, now + 0.012);
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    thud.connect(thudGain);
    thudGain.connect(this.sfxBus);
    thud.start(now);
    thud.stop(now + 0.26);

    // 2. Cascading pine bough rustle & falling snow dump
    if (this.pinkNoiseBuffer) {
      const rustle = this.ctx.createBufferSource();
      rustle.buffer = this.pinkNoiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      const lpCap = AudioEngine.distanceLowpassHz(distanceM);
      bp.frequency.setValueAtTime(Math.min(lpCap, 1250 * pitchJitter), now + 0.04);
      bp.frequency.exponentialRampToValueAtTime(Math.min(lpCap, 480), now + 0.85);
      bp.Q.value = 0.85;
      const rGain = this.ctx.createGain();
      rGain.gain.setValueAtTime(0.001, now);
      rGain.gain.linearRampToValueAtTime(0.12 + e * 0.16, now + 0.09);
      rGain.gain.exponentialRampToValueAtTime(0.001, now + 0.92);
      rustle.connect(bp);
      bp.connect(rGain);
      rGain.connect(this.sfxBus);
      rustle.start(now);
      rustle.stop(now + 0.96);
    }
  }

  /**
   * Elastic B-Net safety fence catch: stretched nylon tension snap + cushioned stop whoosh.
   */
  public playFenceCatch(energy = 0.7): void {
    if (!this.ctx || !this.sfxBus || this.muted) return;
    if (!this.allowSfx('fence', 90)) return;
    const now = this.ctx.currentTime;
    const e = clamp(energy, 0.2, 1);
    const v = this.pickVariation('fence', 3);
    const jitter = 0.93 + v * 0.07;

    // Elastic nylon stretch pitch bend
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(640 * jitter, now);
    lp.frequency.exponentialRampToValueAtTime(220, now + 0.42);
    osc.frequency.setValueAtTime(145 * jitter, now);
    osc.frequency.exponentialRampToValueAtTime(76, now + 0.24);
    osc.frequency.exponentialRampToValueAtTime(108 * jitter, now + 0.42);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.10 + e * 0.12, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.46);
    osc.connect(lp);
    lp.connect(gain);
    gain.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.48);

    if (this.pinkNoiseBuffer) {
      const whoosh = this.ctx.createBufferSource();
      whoosh.buffer = this.pinkNoiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(920, now);
      bp.frequency.exponentialRampToValueAtTime(340, now + 0.42);
      bp.Q.value = 1.2;
      const wGain = this.ctx.createGain();
      wGain.gain.setValueAtTime(0.001, now);
      wGain.gain.linearRampToValueAtTime(0.22, now + 0.04);
      wGain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
      whoosh.connect(bp);
      bp.connect(wGain);
      wGain.connect(this.sfxBus);
      whoosh.start(now);
      whoosh.stop(now + 0.5);
    }
  }

  /**
   * Crisp sparkling rising synth triad + snowy stomp punch when landing a spin or grab trick.
   */
  public playRailLand(exit = false): void {
    if (!this.ctx || !this.sfxBus || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    for (const ratio of [1, 2.73]) {
      const tone = ctx.createOscillator();
      const gain = ctx.createGain();
      tone.frequency.value = (exit ? 990 : 610) * ratio;
      gain.gain.setValueAtTime(0.085 / ratio, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + (exit ? 0.065 : 0.18));
      tone.connect(gain).connect(this.sfxBus);
      tone.start(now);
      tone.stop(now + 0.2);
    }
  }

  public playTrickStomp(bonus: number): void {
    if (!this.ctx || !this.sfxBus || this.muted) return;
    const now = this.ctx.currentTime;
    const intensity = clamp(bonus / 600, 0.5, 1.35);

    // 1. Snowy landing stomp punch (low thump + crisp snow crunch)
    const punchOsc = this.ctx.createOscillator();
    const punchGain = this.ctx.createGain();
    punchOsc.type = 'sine';
    punchOsc.frequency.setValueAtTime(135, now);
    punchOsc.frequency.exponentialRampToValueAtTime(46, now + 0.14);
    punchGain.gain.setValueAtTime(0.001, now);
    punchGain.gain.linearRampToValueAtTime(0.24 * Math.min(1.15, intensity), now + 0.01);
    punchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    punchOsc.connect(punchGain);
    punchGain.connect(this.sfxBus);
    punchOsc.start(now);
    punchOsc.stop(now + 0.2);

    if (this.pinkNoiseBuffer) {
      const snowSrc = this.ctx.createBufferSource();
      snowSrc.buffer = this.pinkNoiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1650, now);
      filter.Q.value = 1.1;
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.linearRampToValueAtTime(0.16, now + 0.015);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
      snowSrc.connect(filter);
      filter.connect(nGain);
      nGain.connect(this.sfxBus);
      snowSrc.start(now);
      snowSrc.stop(now + 0.21);
    }

    // 2. Sparkling rising major triad (adds high octave shimmer for huge tricks)
    const triad = bonus >= 550
      ? [523.25, 659.25, 783.99, 1046.5, 1318.51]
      : [523.25, 659.25, 783.99, 1046.5];

    triad.forEach((freq, idx) => {
      if (!this.ctx || !this.sfxBus) return;
      const start = now + 0.02 + idx * 0.048;
      const osc = this.ctx.createOscillator();
      const shimmer = this.ctx.createOscillator();
      const shimmerGain = this.ctx.createGain();
      const gain = this.ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);

      shimmer.type = 'sine';
      shimmer.frequency.setValueAtTime(freq * 2.0, start);
      shimmerGain.gain.value = 0.24;

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.13 * Math.min(1.2, intensity), start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.52);

      osc.connect(gain);
      shimmer.connect(shimmerGain);
      shimmerGain.connect(gain);
      gain.connect(this.sfxBus);

      osc.start(start);
      shimmer.start(start);
      osc.stop(start + 0.56);
      shimmer.stop(start + 0.56);
    });
  }

  /**
   * Arcade turbo gate whoosh: rising saw sweep + airy noise whoosh + two sparkle notes.
   */
  public playTurboBoost(): void {
    if (!this.ctx || !this.sfxBus || this.muted) return;
    const now = this.ctx.currentTime;

    // 1. Rising sawtooth sweep through an opening lowpass
    const saw = this.ctx.createOscillator();
    const lp = this.ctx.createBiquadFilter();
    const sawGain = this.ctx.createGain();
    saw.type = 'sawtooth';
    saw.frequency.setValueAtTime(180, now);
    saw.frequency.exponentialRampToValueAtTime(1200, now + 0.35);
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(600, now);
    lp.frequency.exponentialRampToValueAtTime(4000, now + 0.35);
    sawGain.gain.setValueAtTime(0.001, now);
    sawGain.gain.linearRampToValueAtTime(0.14, now + 0.06);
    sawGain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
    saw.connect(lp);
    lp.connect(sawGain);
    sawGain.connect(this.sfxBus);
    saw.start(now);
    saw.stop(now + 0.42);

    // 2. Bandpass noise whoosh
    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 1.2;
      bp.frequency.setValueAtTime(400, now);
      bp.frequency.exponentialRampToValueAtTime(2500, now + 0.45);
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.linearRampToValueAtTime(0.2, now + 0.08);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      src.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.sfxBus);
      src.start(now);
      src.stop(now + 0.47);
    }

    // 3. Two sparkle notes
    [1318.5, 1975.5].forEach((freq, idx) => {
      if (!this.ctx || !this.sfxBus) return;
      const start = now + 0.18 + idx * 0.06;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.1, start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.3);
      osc.connect(gain);
      gain.connect(this.sfxBus);
      osc.start(start);
      osc.stop(start + 0.32);
    });
  }

  /**
   * Bright slalom gate bell ding (pitch climbs with streak) + flag flap tick.
   */
  public playSlalomGate(streak: number): void {
    if (!this.ctx || !this.sfxBus || this.muted) return;
    const now = this.ctx.currentTime;
    const base = 880 * Math.pow(2, (Math.min(Math.max(streak, 1) - 1, 4) * 2) / 12);

    // 1. Bell: sine fundamental + triangle overtone
    const osc = this.ctx.createOscillator();
    const overtone = this.ctx.createOscillator();
    const overtoneGain = this.ctx.createGain();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(base, now);
    overtone.type = 'triangle';
    overtone.frequency.setValueAtTime(base * 2.01, now);
    overtoneGain.gain.value = 0.2;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.13, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    osc.connect(gain);
    overtone.connect(overtoneGain);
    overtoneGain.connect(gain);
    gain.connect(this.sfxBus);
    osc.start(now);
    overtone.start(now);
    osc.stop(now + 0.4);
    overtone.stop(now + 0.4);

    // 2. Flag flap tick
    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 3000;
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.linearRampToValueAtTime(0.08, now + 0.005);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
      src.connect(hp);
      hp.connect(nGain);
      nGain.connect(this.sfxBus);
      src.start(now);
      src.stop(now + 0.06);
    }
  }

  /**
   * Snowman encounter: soft smash with comedic boing, or a rising airy arpeggio when jumped over.
   */
  public playSnowmanPoof(cleared: boolean): void {
    if (!this.ctx || !this.sfxBus || this.muted) return;
    const now = this.ctx.currentTime;

    if (!cleared) {
      // Soft sine thump
      const thump = this.ctx.createOscillator();
      const thumpGain = this.ctx.createGain();
      thump.type = 'sine';
      thump.frequency.setValueAtTime(160, now);
      thump.frequency.exponentialRampToValueAtTime(55, now + 0.22);
      thumpGain.gain.setValueAtTime(0.001, now);
      thumpGain.gain.linearRampToValueAtTime(0.26, now + 0.012);
      thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      thump.connect(thumpGain);
      thumpGain.connect(this.sfxBus);
      thump.start(now);
      thump.stop(now + 0.26);

      // Descending comedic boing
      const boing = this.ctx.createOscillator();
      const boingGain = this.ctx.createGain();
      boing.type = 'triangle';
      boing.frequency.setValueAtTime(520, now);
      boing.frequency.exponentialRampToValueAtTime(180, now + 0.3);
      boingGain.gain.setValueAtTime(0.001, now);
      boingGain.gain.linearRampToValueAtTime(0.08, now + 0.02);
      boingGain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
      boing.connect(boingGain);
      boingGain.connect(this.sfxBus);
      boing.start(now);
      boing.stop(now + 0.34);

      // Snow burst
      if (this.pinkNoiseBuffer) {
        const src = this.ctx.createBufferSource();
        src.buffer = this.pinkNoiseBuffer;
        const lp = this.ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(1200, now);
        lp.frequency.exponentialRampToValueAtTime(300, now + 0.5);
        const nGain = this.ctx.createGain();
        nGain.gain.setValueAtTime(0.001, now);
        nGain.gain.linearRampToValueAtTime(0.24, now + 0.02);
        nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
        src.connect(lp);
        lp.connect(nGain);
        nGain.connect(this.sfxBus);
        src.start(now);
        src.stop(now + 0.52);
      }
      return;
    }

    // Cleared: rising triangle arpeggio
    [783.99, 987.77, 1174.66].forEach((freq, idx) => {
      if (!this.ctx || !this.sfxBus) return;
      const start = now + idx * 0.055;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.12, start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.35);
      osc.connect(gain);
      gain.connect(this.sfxBus);
      osc.start(start);
      osc.stop(start + 0.37);
    });

    // Cleared: airy whoosh
    if (this.pinkNoiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.pinkNoiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1600;
      bp.Q.value = 0.9;
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.linearRampToValueAtTime(0.1, now + 0.06);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      src.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.sfxBus);
      src.start(now);
      src.stop(now + 0.32);
    }
  }

  /**
   * Springy get-up boing + snow brush-off after a quick recovery.
   */
  public playQuickUp(): void {
    if (!this.ctx || !this.sfxBus || this.muted) return;
    const now = this.ctx.currentTime;

    // 1. Springy boing: sine sweep + triangle at double frequency
    const osc = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const gain2 = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(660, now + 0.18);
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(440, now);
    osc2.frequency.exponentialRampToValueAtTime(1320, now + 0.18);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    gain2.gain.setValueAtTime(0.001, now);
    gain2.gain.linearRampToValueAtTime(0.05, now + 0.02);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain);
    osc2.connect(gain2);
    gain.connect(this.sfxBus);
    gain2.connect(this.sfxBus);
    osc.start(now);
    osc2.start(now);
    osc.stop(now + 0.24);
    osc2.stop(now + 0.24);

    // 2. Snow brush-off
    if (this.pinkNoiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.pinkNoiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1800;
      bp.Q.value = 1.0;
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.linearRampToValueAtTime(0.12, now + 0.03);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
      src.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.sfxBus);
      src.start(now);
      src.stop(now + 0.22);
    }
  }

  /**
   * Cheerful comedic double-chirp when the skiing penguin squad swoops onto the slope.
   */
  public playPenguinChirp(): void {
    if (!this.ctx || !this.sfxBus || this.muted) return;
    const now = this.ctx.currentTime;
    const chirps = [
      { offset: 0, startHz: 460, peakHz: 780, endHz: 520, dur: 0.11 },
      { offset: 0.13, startHz: 520, peakHz: 910, endHz: 600, dur: 0.12 },
    ];
    for (const c of chirps) {
      const t0 = now + c.offset;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(c.startHz, t0);
      osc.frequency.exponentialRampToValueAtTime(c.peakHz, t0 + c.dur * 0.45);
      osc.frequency.exponentialRampToValueAtTime(c.endHz, t0 + c.dur);
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime(0.16, t0 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + c.dur);
      osc.connect(gain);
      gain.connect(this.sfxBus);
      osc.start(t0);
      osc.stop(t0 + c.dur + 0.02);
    }
  }

  /**
   * Festive distant booming pop + sparkling shimmer crackle for finish line fireworks.
   */
  public playFireworkPop(): void {
    if (!this.ctx || !this.sfxBus || this.muted) return;
    const now = this.ctx.currentTime;

    // 1. Distant booming burst thump
    const boomOsc = this.ctx.createOscillator();
    const boomGain = this.ctx.createGain();
    boomOsc.type = 'sine';
    boomOsc.frequency.setValueAtTime(118 + Math.random() * 28, now);
    boomOsc.frequency.exponentialRampToValueAtTime(34, now + 0.34);
    boomGain.gain.setValueAtTime(0.001, now);
    boomGain.gain.linearRampToValueAtTime(0.26, now + 0.015);
    boomGain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    boomOsc.connect(boomGain);
    boomGain.connect(this.sfxBus);
    boomOsc.start(now);
    boomOsc.stop(now + 0.45);

    if (this.pinkNoiseBuffer) {
      const blast = this.ctx.createBufferSource();
      blast.buffer = this.pinkNoiseBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(920, now);
      lp.frequency.exponentialRampToValueAtTime(190, now + 0.38);
      const bGain = this.ctx.createGain();
      bGain.gain.setValueAtTime(0.001, now);
      bGain.gain.linearRampToValueAtTime(0.18, now + 0.02);
      bGain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
      blast.connect(lp);
      lp.connect(bGain);
      bGain.connect(this.sfxBus);
      blast.start(now);
      blast.stop(now + 0.45);
    }

    // 2. Sparkling high-frequency shimmer crackle cascade
    if (this.noiseBuffer) {
      const crackleCount = 7;
      for (let i = 0; i < crackleCount; i++) {
        const t = now + 0.06 + i * 0.055 + Math.random() * 0.045;
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(3200 + Math.random() * 2800, t);
        bp.Q.value = 3.2;

        const cGain = this.ctx.createGain();
        const dur = 0.035 + Math.random() * 0.05;
        cGain.gain.setValueAtTime(0.0001, t);
        cGain.gain.linearRampToValueAtTime(0.075 + Math.random() * 0.04, t + 0.004);
        cGain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

        src.connect(bp);
        bp.connect(cGain);
        cGain.connect(this.sfxBus);
        src.start(t);
        src.stop(t + dur + 0.02);
      }
    }
  }

  /**
   * Gentle two-draw straw sipping sound + warm cozy harmonic bell chord when Rudolf drinks cocoa through a straw.
   */
  public playCocoaSip(): void {
    if (!this.ctx || !this.sfxBus || this.muted || this.disposed) return;
    const now = this.ctx.currentTime;

    // Two gentle straw-sipping draws synced with Rudolf's two sips (0.64s and 1.42s)
    if (this.pinkNoiseBuffer) {
      for (const delay of [0.64, 1.42]) {
        const t = now + delay;
        const src = this.ctx.createBufferSource();
        src.buffer = this.pinkNoiseBuffer;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = 3.2;
        bp.frequency.setValueAtTime(640, t);
        bp.frequency.exponentialRampToValueAtTime(1520, t + 0.34);
        bp.frequency.exponentialRampToValueAtTime(980, t + 0.44);

        const sGain = this.ctx.createGain();
        sGain.gain.setValueAtTime(0.0001, t);
        sGain.gain.linearRampToValueAtTime(0.14, t + 0.08);
        sGain.gain.setValueAtTime(0.13, t + 0.30);
        sGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.46);

        src.connect(bp);
        bp.connect(sGain);
        sGain.connect(this.sfxBus);
        src.start(t);
        src.stop(t + 0.48);
      }
    }

    // Warm cozy Fmaj9 bell arpeggio (F4, A4, C5, G5) after sipping
    const notes = [349.23, 440.0, 523.25, 783.99];
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2200, now);
    lp.connect(this.sfxBus);

    notes.forEach((freq, idx) => {
      if (!this.ctx) return;
      const t = now + 2.05 + idx * 0.08;
      const osc = this.ctx.createOscillator();
      const overtone = this.ctx.createOscillator();
      const ovGain = this.ctx.createGain();
      const gain = this.ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      overtone.type = 'triangle';
      overtone.frequency.setValueAtTime(freq * 2.0, t);
      ovGain.gain.value = 0.12;

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.11, t + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.05);

      osc.connect(gain);
      overtone.connect(ovGain);
      ovGain.connect(gain);
      gain.connect(lp);

      osc.start(t);
      overtone.start(t);
      osc.stop(t + 1.1);
      overtone.stop(t + 1.1);
    });
  }

  /**
   * 4 crisp tangerine peel tears + 3 juicy segment munches + sparkling festive chime.
   */
  public playEatTangerine(): void {
    const ctx = this.ctx;
    const bus = this.sfxBus;
    if (!ctx || !bus || this.muted || this.disposed) return;
    const now = ctx.currentTime;

    const tone = (delay: number, hz: number, endHz: number, duration: number, level: number) => {
      const t = now + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(hz, t);
      osc.frequency.exponentialRampToValueAtTime(endHz, t + duration * 0.55);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(level, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
      osc.connect(gain).connect(bus);
      osc.start(t);
      osc.stop(t + duration + 0.02);
    };

    // 4 crisp citrus peel-tear sounds synced with the 4 peeling petals
    if (this.noiseBuffer) {
      for (let i = 0; i < 4; i++) {
        const t = now + 0.58 + i * 0.26;
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const hp = ctx.createBiquadFilter();
        hp.type = 'bandpass';
        hp.frequency.setValueAtTime(2400 + i * 220, t);
        hp.frequency.exponentialRampToValueAtTime(950, t + 0.14);
        hp.Q.value = 1.6;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.11, t + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
        src.connect(hp).connect(g).connect(bus);
        src.start(t, i * 0.12, 0.18);
      }

      // 3 juicy segment munches synced with eating each долька (1.98s, 2.61s, 3.24s)
      for (const delay of [1.98, 2.61, 3.24]) {
        const t = now + delay;
        const noise = ctx.createBufferSource();
        noise.buffer = this.noiseBuffer;
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.Q.value = 0.9;
        filter.frequency.setValueAtTime(3200, t);
        filter.frequency.exponentialRampToValueAtTime(720, t + 0.13);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.linearRampToValueAtTime(0.19, t + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.04, t + 0.042);
        gain.gain.linearRampToValueAtTime(0.12, t + 0.068);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
        noise.connect(filter).connect(gain).connect(bus);
        noise.start(t, (delay * 0.3) % 0.5, 0.18);
      }
    }

    // Celebratory sparkling major chime after finishing the last segment
    tone(3.46, 659.25, 659.25, 0.55, 0.068);
    tone(3.55, 987.77, 987.77, 0.50, 0.048);
    tone(3.64, 1318.51, 1318.51, 0.48, 0.036);
  }

  /**
   * Continuously modulates wind, fireplace crackle, music mix, and snow carving/skidding SFX.
   */
  public update(dt: number, context: AudioUpdateContext): void {
    const safeDt = clamp(dt, 0.001, 0.1);
    if (this.firewoodBoostTimer > 0) {
      this.firewoodBoostTimer = Math.max(0, this.firewoodBoostTimer - safeDt);
    }

    this.currentInsideChalet = context.isInsideChalet;
    const fireBoost = this.firewoodBoostTimer > 0 ? 1 + (this.firewoodBoostTimer / 8) * 0.85 : 1;
    this.currentFireplaceLevel = (context.fireplaceIntensity ?? 1.0) * fireBoost;

    if (!this.ctx || !this.unlocked) return;
    const now = this.ctx.currentTime;

    this.updateBgm(context, now);

    if (this.vinylGain) {
      this.vinylGain.gain.setTargetAtTime(context.isInsideChalet ? 0.018 : 0.004, now, 0.3);
    }

    // 2. Alpine Wind — muffled through 350 Hz low-pass inside chalet!
    if (this.windGain && this.windFilter) {
      const windMag = Math.hypot(
        context.weather.wind.x,
        context.weather.wind.y,
        context.weather.wind.z
      );
      const riding = context.mode === 'RIDING' ? context.rider : undefined;
      const { hz, gain } = context.isInsideChalet
        ? { hz: 350, gain: 0.03 + clamp(windMag / 22, 0.08, 1) * 0.065 }
        : windSound(windMag, riding?.speed ?? 0, riding?.airborneTime ?? 0);

      this.windFilter.frequency.setTargetAtTime(hz, now, 0.18);
      this.windGain.gain.setTargetAtTime(gain, now, 0.18);
    }

    // 3. Fireplace Rumble & Organic Wood-Pop Crackles
    if (this.fireRumbleGain) {
      const fireGain = context.isInsideChalet
        ? clamp(0.11 * this.currentFireplaceLevel, 0, 0.28)
        : context.mode === 'YARD'
          ? 0.015
          : 0;
      this.fireRumbleGain.gain.setTargetAtTime(fireGain, now, 0.25);
    }

    if (context.isInsideChalet && !this.muted) {
      this.nextCrackleCooldown -= safeDt * this.currentFireplaceLevel;
      if (this.nextCrackleCooldown <= 0) {
        this.scheduleFireCrackle(now, this.currentFireplaceLevel);
        this.nextCrackleCooldown = 0.14 + Math.random() * 0.55;
      }
    }

    // 4. Snow Carving & Edge-Skid SFX (silent in air or off-slope)
    if (this.snowHissGain && this.snowHissFilter && this.edgeScrapeGain && this.edgeScrapeFilter) {
      const rider = context.rider;
      const onSnow =
        rider !== undefined &&
        (context.mode === 'RIDING' || context.mode === 'FINISH') &&
        rider.mode === 'ground';

      if (onSnow && rider?.grinding) {
        // Reuse the looping edge noise as a resonant metal scrape.
        this.edgeScrapeFilter.Q.setTargetAtTime(15, now, 0.025);
        this.snowHissGain.gain.setTargetAtTime(0, now, 0.03);
        this.edgeScrapeFilter.frequency.setTargetAtTime(1050 + rider.speed * 38, now, 0.04);
        this.edgeScrapeGain.gain.setTargetAtTime(0.19 + 0.035 * Math.sin(now * 52), now, 0.02);
      } else if (onSnow && rider) {
        const sound = snowSound(rider, now);
        this.snowHissFilter.frequency.setTargetAtTime(sound.hissHz, now, 0.06);
        this.snowHissFilter.Q.setTargetAtTime(sound.hissQ, now, 0.06);
        this.snowHissGain.gain.setTargetAtTime(sound.hissGain, now, 0.06);
        this.edgeScrapeFilter.frequency.setTargetAtTime(sound.edgeHz, now, 0.05);
        this.edgeScrapeFilter.Q.setTargetAtTime(sound.edgeQ, now, 0.05);
        // Quick enough to let the ice chatter through
        this.edgeScrapeGain.gain.setTargetAtTime(sound.edgeGain, now, 0.02);
      } else {
        this.snowHissGain.gain.setTargetAtTime(0, now, 0.06);
        this.edgeScrapeGain.gain.setTargetAtTime(0, now, 0.06);
      }
    }
  }

  private resolveDesiredBgm(ctx: AudioUpdateContext): BgmTrackId {
    if (ctx.inMainMenu || ctx.mode === 'FINISH') return 'menu';
    switch (ctx.mode) {
      case 'COUNTDOWN':
      case 'RIDING':
      case 'WIPEOUT':
      case 'RECOVERY':
        if (ctx.twilight) return 'starlight';
        return ctx.trackDifficulty === 'Red' || ctx.trackDifficulty === 'Black'
          ? 'slope_extreme' : 'slope_sunny';
      default:
        return this.chaletTrack;
    }
  }

  private updateBgm(context: AudioUpdateContext, now: number): void {
    const id = this.resolveDesiredBgm(context);
    const slope = id === 'slope_sunny' || id === 'slope_extreme';
    let cutoff = 18000;
    let gain = slope ? 1.08 : 1;
    if (context.paused) {
      cutoff = 780;
      gain = 0.48;
    } else if (slope && context.mode === 'WIPEOUT') {
      cutoff = 950;
    } else if (slope && context.rider?.mode === 'air') {
      cutoff = 1750;
    } else if (!context.inMainMenu && context.mode === 'YARD') {
      cutoff = 7200;
      gain = 0.72;
    }
    this.bgmFilter?.frequency.setTargetAtTime(cutoff, now, 0.055);
    this.bgmDuckGain?.gain.setTargetAtTime(gain, now, 0.08);

    // Retry a failed load on re-entry, never once per frame.
    if (id === this.desiredBgm) return;
    this.desiredBgm = id;
    // Direct slope starts can bypass the menu. Decode once while riding.
    if (slope && !this.bgmBuffers.has('menu') && !this.bgmLoads.has('menu')) void this.loadBgm('menu');
    if (this.activeBgm?.id !== id && !this.bgmLoads.has(id)) void this.loadBgm(id);
  }

  private async loadBgm(id: BgmTrackId): Promise<void> {
    const ctx = this.ctx;
    if (!ctx || !this.bgmFilter || !this.synthBus) return;
    try {
      let buffer = this.bgmBuffers.get(id);
      if (!buffer) {
        const controller = new AbortController();
        this.bgmLoads.set(id, controller);
        const response = await fetch(BGM_URLS[id], { signal: controller.signal });
        if (!response.ok) throw new Error('BGM unavailable');
        buffer = await ctx.decodeAudioData(await response.arrayBuffer());
        if (this.disposed) return;
        this.bgmBuffers.set(id, buffer);
      }
      // A settings change or a new scene may have overtaken the decode.
      if (this.desiredBgm !== id) return;
      const source = ctx.createBufferSource();
      const gain = ctx.createGain();
      const now = ctx.currentTime;
      source.buffer = buffer;
      source.loop = true;
      source.connect(gain);
      gain.connect(this.bgmFilter);
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(1, now + BGM_FADE);
      const voice = { id, source, gain };
      source.onended = () => this.disconnectBgm(voice);
      source.start(now);
      this.bgmVoices.add(voice);
      this.fadeOutBgm(now);
      this.activeBgm = voice;
      this.synthBus.gain.setTargetAtTime(0, now, 0.06);
      if (this.schedulerId !== null) {
        window.clearInterval(this.schedulerId);
        this.schedulerId = null;
      }
    } catch {
      if (!this.disposed && this.desiredBgm === id && this.activeBgm) {
        this.fadeOutBgm(ctx.currentTime);
        this.synthBus.gain.setTargetAtTime(1, ctx.currentTime, 0.3);
        this.startLoFiScheduler();
      }
    } finally {
      this.bgmLoads.delete(id);
    }
  }

  private fadeOutBgm(now: number): void {
    if (!this.activeBgm) return;
    const { source, gain } = this.activeBgm;
    // Preserve the current level even if a previous fade-in is still running.
    const level = gain.gain.value;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(level, now);
    gain.gain.linearRampToValueAtTime(0, now + BGM_FADE);
    source.stop(now + BGM_FADE);
    this.activeBgm = null;
  }

  private disconnectBgm(voice: BgmVoice): void {
    voice.source.onended = null;
    voice.source.disconnect();
    voice.gain.disconnect();
    this.bgmVoices.delete(voice);
  }

  public dispose(): void {
    this.disposed = true;
    for (const controller of this.bgmLoads.values()) controller.abort();
    this.bgmLoads.clear();
    this.bgmBuffers.clear();
    for (const voice of this.bgmVoices) {
      voice.source.stop();
      this.disconnectBgm(voice);
    }
    this.activeBgm = null;
    this.bgmFilter?.disconnect();
    this.bgmDuckGain?.disconnect();
    this.synthBus?.disconnect();
    if (this.schedulerId !== null) {
      window.clearInterval(this.schedulerId);
      this.schedulerId = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }

  private buildAudioGraph(ctx: AudioContext): void {
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.85;
    this.masterGain.connect(ctx.destination);

    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = MUSIC_BUS_GAIN * this.musicVolume;
    this.musicBus.connect(this.masterGain);

    this.bgmFilter = ctx.createBiquadFilter();
    this.bgmFilter.type = 'lowpass';
    this.bgmFilter.frequency.value = 18000;
    this.bgmDuckGain = ctx.createGain();
    this.bgmFilter.connect(this.bgmDuckGain);
    this.bgmDuckGain.connect(this.musicBus);
    this.synthBus = ctx.createGain();
    this.synthBus.connect(this.bgmFilter);

    this.ambientBus = ctx.createGain();
    this.ambientBus.gain.value = AMBIENT_BUS_GAIN * this.sfxVolume;
    this.ambientBus.connect(this.masterGain);

    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = SFX_BUS_GAIN * this.sfxVolume;
    this.sfxBus.connect(this.masterGain);

    this.noiseBuffer = this.createWhiteNoiseBuffer(ctx, 1.0);
    this.pinkNoiseBuffer = this.createPinkNoiseBuffer(ctx, 1.5);

    // Continuous Wind Loop
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = this.pinkNoiseBuffer;
    windSrc.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = 350;
    this.windFilter.Q.value = 0.9;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.05;
    windSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.ambientBus);
    windSrc.start();

    // Continuous Fireplace Low Rumble
    const fireSrc = ctx.createBufferSource();
    fireSrc.buffer = this.pinkNoiseBuffer;
    fireSrc.loop = true;
    const fireFilter = ctx.createBiquadFilter();
    fireFilter.type = 'lowpass';
    fireFilter.frequency.value = 125;
    this.fireRumbleGain = ctx.createGain();
    this.fireRumbleGain.gain.value = 0.1;
    fireSrc.connect(fireFilter);
    fireFilter.connect(this.fireRumbleGain);
    this.fireRumbleGain.connect(this.ambientBus);
    fireSrc.start();

    // Soft Vinyl Warmth
    const vinylSrc = ctx.createBufferSource();
    vinylSrc.buffer = this.pinkNoiseBuffer;
    vinylSrc.loop = true;
    const vinylFilter = ctx.createBiquadFilter();
    vinylFilter.type = 'bandpass';
    vinylFilter.frequency.value = 2600;
    vinylFilter.Q.value = 0.6;
    this.vinylGain = ctx.createGain();
    this.vinylGain.gain.value = 0.015;
    vinylSrc.connect(vinylFilter);
    vinylFilter.connect(this.vinylGain);
    this.vinylGain.connect(this.synthBus);
    vinylSrc.start();

    // Continuous Snow Hiss
    const snowSrc = ctx.createBufferSource();
    snowSrc.buffer = this.pinkNoiseBuffer;
    snowSrc.loop = true;
    this.snowHissFilter = ctx.createBiquadFilter();
    this.snowHissFilter.type = 'bandpass';
    this.snowHissFilter.frequency.value = 1300;
    this.snowHissFilter.Q.value = 0.7;
    this.snowHissGain = ctx.createGain();
    this.snowHissGain.gain.value = 0;
    snowSrc.connect(this.snowHissFilter);
    this.snowHissFilter.connect(this.snowHissGain);
    this.snowHissGain.connect(this.sfxBus);
    snowSrc.start();

    // Continuous Edge Scrape
    const edgeSrc = ctx.createBufferSource();
    edgeSrc.buffer = this.noiseBuffer;
    edgeSrc.loop = true;
    this.edgeScrapeFilter = ctx.createBiquadFilter();
    this.edgeScrapeFilter.type = 'bandpass';
    this.edgeScrapeFilter.frequency.value = 2200;
    this.edgeScrapeFilter.Q.value = 3.2;
    this.edgeScrapeGain = ctx.createGain();
    this.edgeScrapeGain.gain.value = 0;
    edgeSrc.connect(this.edgeScrapeFilter);
    this.edgeScrapeFilter.connect(this.edgeScrapeGain);
    this.edgeScrapeGain.connect(this.sfxBus);
    edgeSrc.start();
  }

  private startLoFiScheduler(): void {
    if (!this.ctx) return;
    this.nextStepTime = this.ctx.currentTime + 0.1;
    this.stepIndex = 0;

    this.schedulerId = window.setInterval(() => {
      if (!this.ctx || this.ctx.state !== 'running') return;
      const scheduleAhead = 0.18;
      while (this.nextStepTime < this.ctx.currentTime + scheduleAhead) {
        this.scheduleLoFiStep(this.stepIndex, this.nextStepTime);
        // Subtle lo-fi swing on odd 16ths
        const swing = this.stepIndex % 2 === 0 ? 1.07 : 0.93;
        this.nextStepTime += SIXTEENTH_DURATION * swing;
        this.stepIndex = (this.stepIndex + 1) % 64; // 4 bars * 16 steps
      }
    }, 50);
  }

  private scheduleLoFiStep(step: number, time: number): void {
    const bar = Math.floor(step / 16);
    const beatStep = step % 16;
    if (beatStep === 0) this.playingTrack = this.chaletTrack;
    const chords = CHALET_TRACKS[this.playingTrack].chords;
    const chord = chords[bar % chords.length];

    // Electric piano Rhodes chord on beat 1 (step 0) and gentle syncopated restrike on step 10
    if (beatStep === 0) {
      this.playRhodesChord(chord.notesHz, time, SIXTEENTH_DURATION * 11.5, 0.085);
      this.playSubBass(chord.rootHz, time, SIXTEENTH_DURATION * 14, 0.14);
    } else if (beatStep === 10) {
      // Soft top-voicing re-articulation for lazy jazz groove
      this.playRhodesChord(chord.notesHz.slice(2), time, SIXTEENTH_DURATION * 5.2, 0.048);
    }

    // Mellow brushed lo-fi drum groove
    if (beatStep === 0 || beatStep === 11) {
      this.playLoFiKick(time, beatStep === 0 ? 0.22 : 0.14);
    }
    if (beatStep === 4 || beatStep === 12) {
      this.playBrushedSnare(time, 0.085);
    }
    if (beatStep % 2 === 0) {
      const accent = beatStep % 4 === 2 ? 0.032 : 0.02;
      this.playBrushedHat(time, accent);
    }
  }

  private playRhodesChord(notesHz: number[], startTime: number, duration: number, level: number): void {
    if (!this.ctx || !this.synthBus) return;

    const chordFilter = this.ctx.createBiquadFilter();
    chordFilter.type = 'lowpass';
    chordFilter.frequency.setValueAtTime(1650, startTime);
    chordFilter.frequency.exponentialRampToValueAtTime(920, startTime + duration);
    chordFilter.connect(this.synthBus);

    notesHz.forEach((freq, idx) => {
      if (!this.ctx) return;
      const t = startTime + idx * 0.018; // gentle warm roll
      const osc = this.ctx.createOscillator();
      const tine = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      const tineGain = this.ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      osc.detune.setValueAtTime((idx - 2) * 2.5, t);

      tine.type = 'triangle';
      tine.frequency.setValueAtTime(freq * 2, t);
      tineGain.gain.setValueAtTime(0.14, t);
      tineGain.gain.exponentialRampToValueAtTime(0.01, t + 0.35);

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(level / Math.sqrt(notesHz.length), t + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);

      osc.connect(gain);
      tine.connect(tineGain);
      tineGain.connect(gain);
      gain.connect(chordFilter);

      osc.start(t);
      tine.start(t);
      osc.stop(t + duration + 0.05);
      tine.stop(t + duration + 0.05);
    });
  }

  private playSubBass(freq: number, startTime: number, duration: number, level: number): void {
    if (!this.ctx || !this.synthBus) return;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, startTime);

    filter.type = 'lowpass';
    filter.frequency.value = 260;

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(level, startTime + 0.06);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.synthBus);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.05);
  }

  private playLoFiKick(time: number, level: number): void {
    if (!this.ctx || !this.synthBus) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(108, time);
    osc.frequency.exponentialRampToValueAtTime(46, time + 0.12);
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(level, time + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.22);
    osc.connect(gain);
    gain.connect(this.synthBus);
    osc.start(time);
    osc.stop(time + 0.24);
  }

  private playBrushedSnare(time: number, level: number): void {
    if (!this.ctx || !this.synthBus || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1350;
    filter.Q.value = 0.9;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(level, time + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.16);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.synthBus);
    src.start(time);
    src.stop(time + 0.18);
  }

  private playBrushedHat(time: number, level: number): void {
    if (!this.ctx || !this.synthBus || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 5400;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(level, time + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.065);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.synthBus);
    src.start(time);
    src.stop(time + 0.075);
  }

  private scheduleFireCrackle(time: number, intensity: number): void {
    if (!this.ctx || !this.ambientBus || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1400 + Math.random() * 2400;
    filter.Q.value = 2.4 + Math.random() * 2.5;

    const dur = 0.014 + Math.random() * 0.028;
    const peak = clamp((0.06 + Math.random() * 0.09) * intensity, 0.02, 0.24);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(peak, time + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ambientBus);
    src.start(time);
    src.stop(time + dur + 0.01);
  }

  private createWhiteNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private createPinkNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.969 * b2 + white * 0.153852;
      b3 = 0.8665 * b3 + white * 0.3104856;
      b4 = 0.55 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.016898;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;
    }
    return buffer;
  }
}
