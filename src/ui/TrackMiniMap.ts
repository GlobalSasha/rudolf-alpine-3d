import { spline } from '../world/Surface';
import type { RunTelemetryPoint, RunTelemetryEvent, GearType, RiderState, TrackDefinition, TrackDifficulty } from '../core/Contracts';

const SVG_NS = 'http://www.w3.org/2000/svg';
const VIEW_W = 320;
const VIEW_H = 46;
const X_START = 16;
const X_END = 294;
const Y_MID = 24;
const Y_AMP = 10.5;
const SAMPLE_COUNT = 128;

interface CurveSample {
  t: number;
  x: number;
  y: number;
  angleDeg: number;
  cumLen: number;
}

const GRADIENT_STOPS: Record<TrackDifficulty, [string, string, string]> = {
  Green: ['#34d399', '#8cefd0', '#ffd478'],
  Blue: ['#4fb8ff', '#8ee2ff', '#f5bc62'],
  Red: ['#ff5c52', '#ff9b5e', '#ffd56a'],
  Black: ['#a855f7', '#ec4899', '#ffd56a'],
};

// A side-view loop icon identifies the vertical section on the top-down route.
export const LOOP_ICON = 'M-8 0 C5 0 7 -12 0 -12 C-7 -12 -5 0 8 0';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function el<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

/**
 * Interactive curved ski-piste progress widget for the riding HUD.
 * Renders the active track's real turns spline, ice patches, jumps, finish flag,
 * glowing skied trail, and an animated miniature Rudolf gliding along the bends.
 */
export class TrackMiniMap {
  public readonly svg: SVGSVGElement;

  private readonly gradStop0: SVGStopElement;
  private readonly gradStop1: SVGStopElement;
  private readonly gradStop2: SVGStopElement;

  private readonly bedPath: SVGPathElement;
  private readonly rimPath: SVGPathElement;
  private readonly groovePath: SVGPathElement;
  private readonly iceGroup: SVGGElement;
  private readonly tunnelGroup: SVGGElement;
  private readonly trailGlowPath: SVGPathElement;
  private readonly trailPath: SVGPathElement;
  private readonly jumpsGroup: SVGGElement;
  private readonly startDot: SVGCircleElement;
  private readonly finishGroup: SVGGElement;

  private readonly rudolfRoot: SVGGElement;
  private readonly rudolfShadow: SVGEllipseElement;
  private readonly rudolfSprite: SVGGElement;
  private readonly rudolfSkis: SVGGElement;
  private readonly rudolfBoard: SVGGElement;
  private readonly rudolfSled: SVGGElement;
  private readonly rudolfSaucer: SVGGElement;
  private readonly grinchRoot: SVGGElement;

  private activeTrackId: string | null = null;
  private samples: CurveSample[] = [];
  private totalLength = 280;
  private jumpNodes: Array<{ t: number; node: SVGGElement }> = [];
  private lastGear: GearType | null = null;
  private lastMode: RiderState['mode'] | null = null;
  private lastQProgress = -1;
  private lastQDuel = -1;
  private lastQEdge = 999;
  private lastUpdateAt = 0;
  private reducedMotion = false;

  constructor() {
    this.reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    this.svg = el('svg', {
      class: 'alpine-track-svg',
      viewBox: `0 0 ${VIEW_W} ${VIEW_H}`,
      preserveAspectRatio: 'xMidYMid meet',
      'aria-hidden': 'true',
    });

    const defs = el('defs');
    const grad = el('linearGradient', {
      id: 'alpine-track-grad',
      x1: '0%',
      y1: '0%',
      x2: '100%',
      y2: '0%',
    });
    this.gradStop0 = el('stop', { offset: '0%', 'stop-color': '#4fb8ff' });
    this.gradStop1 = el('stop', { offset: '55%', 'stop-color': '#8ee2ff' });
    this.gradStop2 = el('stop', { offset: '100%', 'stop-color': '#f5bc62' });
    grad.append(this.gradStop0, this.gradStop1, this.gradStop2);
    defs.appendChild(grad);
    this.svg.appendChild(defs);

    // 1. Frosty snowy piste bed + subtle outer outline
    this.rimPath = el('path', {
      class: 'alpine-track-rim',
      fill: 'none',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    });
    this.bedPath = el('path', {
      class: 'alpine-track-bed',
      fill: 'none',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    });

    // 2. Unskied dashed ski-line groove
    this.groovePath = el('path', {
      class: 'alpine-track-groove',
      fill: 'none',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    });

    // 3. Ice zones & mountain tunnel segments
    this.iceGroup = el('g', { class: 'alpine-track-ice-group' });
    this.tunnelGroup = el('g', { class: 'alpine-track-tunnel-group' });

    // 4. Skied progress trail (soft glow + crisp filled ribbon)
    this.trailGlowPath = el('path', {
      class: 'alpine-track-trail-glow',
      fill: 'none',
      stroke: 'url(#alpine-track-grad)',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    });
    this.trailPath = el('path', {
      class: 'alpine-track-trail',
      fill: 'none',
      stroke: 'url(#alpine-track-grad)',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    });

    // 5. Jump markers along the curve
    this.jumpsGroup = el('g', { class: 'alpine-track-jumps' });

    // 6. Start gate marker
    this.startDot = el('circle', {
      class: 'alpine-track-start',
      cx: X_START,
      cy: Y_MID,
      r: 3.4,
    });

    // 7. Miniature checkered finish flag at the right end of the track
    this.finishGroup = this.buildFinishFlag();

    // 8. Miniature Rudolf riding along the curve
    const { root, shadow, sprite, skis, board, sled, saucer } = this.buildRudolfToken();
    this.rudolfRoot = root;
    this.rudolfShadow = shadow;
    this.rudolfSprite = sprite;
    this.rudolfSkis = skis;
    this.rudolfBoard = board;
    this.rudolfSled = sled;
    this.rudolfSaucer = saucer;

    // 9. Miniature Grinch rival marker (shown in Duel mode)
    this.grinchRoot = this.buildGrinchToken();
    this.grinchRoot.style.display = 'none';

    this.svg.append(
      this.rimPath,
      this.bedPath,
      this.tunnelGroup,
      this.iceGroup,
      this.groovePath,
      this.trailGlowPath,
      this.trailPath,
      this.jumpsGroup,
      this.startDot,
      this.finishGroup,
      this.grinchRoot,
      this.rudolfRoot,
    );
  }

  private buildGrinchToken(): SVGGElement {
    const g = el('g', { class: 'alpine-track-grinch' });
    g.append(
      el('circle', { cx: 0, cy: -1, r: 5.2, fill: '#0b2410', opacity: '0.42' }),
      el('circle', { cx: 0, cy: -2, r: 4.5, fill: '#88d42c', stroke: '#ffffff', 'stroke-width': 1.4 }),
      el('path', { d: 'M -3.5 -4.6 Q 0 -9.2 3.8 -4.4 Z', fill: '#e11d48' }),
      el('circle', { cx: 3.8, cy: -4.8, r: 1.3, fill: '#ffffff' }),
      el('circle', { cx: -1.4, cy: -2.4, r: 0.75, fill: '#122208' }),
      el('circle', { cx: 1.4, cy: -2.4, r: 0.75, fill: '#122208' }),
    );
    return g;
  }

  public setTrack(track: TrackDefinition): void {
    if (this.activeTrackId === track.id) return;
    this.activeTrackId = track.id;

    // Update difficulty gradient colors
    const [c0, c1, c2] = GRADIENT_STOPS[track.difficulty];
    this.gradStop0.setAttribute('stop-color', c0);
    this.gradStop1.setAttribute('stop-color', c1);
    this.gradStop2.setAttribute('stop-color', c2);

    // Build smooth Catmull-Rom curve from the track's real turns
    const turns = track.turns;
    const maxAbsX = Math.max(14, ...turns.map((p) => Math.abs(p.x)));
    const pts = turns.map((p) => ({
      t: p.t,
      x: X_START + p.t * (X_END - X_START),
      y: Y_MID - (p.x / maxAbsX) * Y_AMP,
    }));

    const pathD = this.buildCatmullRomPath(pts);
    this.rimPath.setAttribute('d', pathD);
    this.bedPath.setAttribute('d', pathD);
    this.groovePath.setAttribute('d', pathD);
    this.trailGlowPath.setAttribute('d', pathD);
    this.trailPath.setAttribute('d', pathD);

    // Pre-sample curve into a fast 128-point lookup table (zero DOM layout calls at 60 FPS)
    this.samples = this.sampleCatmullRom(pts, SAMPLE_COUNT);
    const actualLen = this.getMeasuredLength();
    this.totalLength = actualLen;

    // Scale sample cumulative lengths to match exact SVG stroke-dasharray length
    const sampledTotal = this.samples[this.samples.length - 1]?.cumLen || 1;
    const scale = actualLen / sampledTotal;
    for (let i = 0; i < this.samples.length; i++) {
      this.samples[i]!.cumLen *= scale;
    }

    const dash = actualLen.toFixed(1);
    this.trailGlowPath.setAttribute('stroke-dasharray', dash);
    this.trailPath.setAttribute('stroke-dasharray', dash);
    this.trailGlowPath.setAttribute('stroke-dashoffset', dash);
    this.trailPath.setAttribute('stroke-dashoffset', dash);

    // Position start dot and finish flag at exact curve endpoints
    const first = this.samples[0]!;
    const last = this.samples[this.samples.length - 1]!;
    this.startDot.setAttribute('cx', first.x.toFixed(1));
    this.startDot.setAttribute('cy', first.y.toFixed(1));
    this.finishGroup.setAttribute('transform', `translate(${last.x.toFixed(1)}, ${last.y.toFixed(1)})`);

    // Render mountain & ice tunnel corridors along the exact curve
    this.tunnelGroup.innerHTML = '';
    for (const tunnel of track.tunnels ?? []) {
      const t0 = clamp(tunnel.zStart / track.length, 0, 1);
      const t1 = clamp(tunnel.zEnd / track.length, 0, 1);
      const subD = this.buildSubPolyline(t0, t1);
      if (subD) {
        this.tunnelGroup.appendChild(
          el('path', {
            class: `alpine-track-tunnel-seg ${tunnel.kind}`,
            d: subD,
            fill: 'none',
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
          }),
        );
      }
    }

    // Render ice zone highlights along the exact curve
    this.iceGroup.innerHTML = '';
    for (const zone of track.iceZones) {
      const t0 = clamp(zone.zStart / track.length, 0, 1);
      const t1 = clamp(zone.zEnd / track.length, 0, 1);
      const subD = this.buildSubPolyline(t0, t1);
      if (subD) {
        this.iceGroup.appendChild(
          el('path', {
            class: 'alpine-track-ice-seg',
            d: subD,
            fill: 'none',
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
          }),
        );
      }
    }

    // Render miniature jump markers along the curve
    this.jumpsGroup.innerHTML = '';
    this.jumpNodes = [];
    for (const loop of track.loops ?? []) {
      const { x, y } = this.evaluate(loop.zEntry / track.length);
      this.jumpsGroup.appendChild(el('path', {
        d: LOOP_ICON, transform: `translate(${x},${y})`,
        fill: 'none', stroke: '#ffdf64', 'stroke-width': 2,
      }));
    }
    for (const jump of track.jumps) {
      const jt = clamp(jump.zPeak / track.length, 0.03, 0.97);
      const s = this.evaluate(jt);
      const g = el('g', {
        class: 'alpine-track-jump-tick',
        transform: `translate(${s.x.toFixed(1)}, ${(s.y - 6.8).toFixed(1)})`,
      });
      g.appendChild(
        el('path', {
          d: 'M -3.2 2.4 L 0 -1.2 L 3.2 2.4',
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': '1.6',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        }),
      );
      this.jumpsGroup.appendChild(g);
      this.jumpNodes.push({ t: jt, node: g });
    }
  }

  public update(rider: RiderState, grinchProgress?: number): void {
    if (!this.samples.length) return;

    const progress = clamp(rider.progress, 0, 1);
    const qProgress = Math.round(progress * 2000);
    const qDuel = typeof grinchProgress === 'number' && Number.isFinite(grinchProgress)
      ? Math.round(clamp(grinchProgress, 0, 1) * 1000)
      : -1;
    const qEdge = Math.round(rider.edgeAngle * 20);
    const stateChanged =
      this.lastGear !== rider.gear ||
      this.lastMode !== rider.mode ||
      (qDuel === -1) !== (this.lastQDuel === -1);

    const now = typeof performance !== 'undefined' ? performance.now() : 0;
    if (
      !stateChanged &&
      qProgress === this.lastQProgress &&
      qDuel === this.lastQDuel &&
      qEdge === this.lastQEdge
    ) {
      return;
    }
    if (!stateChanged && now > 0 && this.lastUpdateAt > 0 && now - this.lastUpdateAt < 45) {
      return;
    }
    this.lastUpdateAt = now;
    this.lastQProgress = qProgress;
    this.lastQDuel = qDuel;
    this.lastQEdge = qEdge;
    this.lastMode = rider.mode;

    const sample = this.evaluate(progress);

    if (typeof grinchProgress === 'number' && Number.isFinite(grinchProgress)) {
      const gs = this.evaluate(clamp(grinchProgress, 0, 1));
      this.grinchRoot.style.display = '';
      this.grinchRoot.setAttribute('transform', `translate(${gs.x.toFixed(1)}, ${(gs.y - 3.2).toFixed(1)})`);
    } else {
      this.grinchRoot.style.display = 'none';
    }

    // Reveal the glowing skied ribbon strictly behind Rudolf
    const dashOffset = Math.max(0, this.totalLength - sample.cumLen);
    const offsetStr = dashOffset.toFixed(1);
    this.trailPath.setAttribute('stroke-dashoffset', offsetStr);
    this.trailGlowPath.setAttribute('stroke-dashoffset', offsetStr);

    // Swap mini skis / snowboard / sled / saucer under Rudolf when gear changes
    if (this.lastGear !== rider.gear) {
      this.lastGear = rider.gear;
      this.rudolfSkis.style.display = rider.gear === 'ski' ? '' : 'none';
      this.rudolfBoard.style.display = rider.gear === 'snowboard' ? '' : 'none';
      this.rudolfSled.style.display = rider.gear === 'sled' ? '' : 'none';
      this.rudolfSaucer.style.display = rider.gear === 'saucer' ? '' : 'none';
    }

    // Position Rudolf along the curved track
    this.rudolfRoot.setAttribute(
      'transform',
      `translate(${sample.x.toFixed(1)}, ${sample.y.toFixed(1)})`,
    );

    // Subtle dynamic motion: bend lean, air jump lift, wipeout tumble
    let liftY = 0;
    let tiltDeg = this.reducedMotion ? 0 : clamp(sample.angleDeg * 0.42 - rider.edgeAngle * 9, -20, 20);
    let scale = 1;
    let shadowScale = 1;
    let shadowOpacity = 0.48;

    if (rider.mode === 'air') {
      const airLift = this.reducedMotion ? 2.5 : clamp(3.2 + rider.airborneTime * 3.4, 3.2, 6.2);
      liftY = -airLift;
      scale = 1.1;
      shadowScale = 0.68;
      shadowOpacity = 0.24;
    } else if (rider.mode === 'wipeout') {
      tiltDeg = this.reducedMotion ? 18 : 28;
      liftY = 1.2;
      shadowOpacity = 0.6;
    } else if (!this.reducedMotion && rider.speed > 4) {
      // Gentle speed bobbing while gliding
      liftY = Math.sin(progress * 95) * 0.55;
    }

    this.rudolfSprite.setAttribute(
      'transform',
      `translate(0, ${liftY.toFixed(2)}) rotate(${tiltDeg.toFixed(1)}) scale(${scale.toFixed(2)})`,
    );
    this.rudolfShadow.setAttribute(
      'transform',
      `scale(${shadowScale.toFixed(2)}, ${shadowScale.toFixed(2)})`,
    );
    this.rudolfShadow.setAttribute('opacity', shadowOpacity.toFixed(2));
    this.rudolfRoot.classList.toggle('is-airborne', rider.mode === 'air');
    this.rudolfRoot.classList.toggle('is-wipeout', rider.mode === 'wipeout');

    // Dim passed jump chevrons so upcoming jumps stand out
    for (let i = 0; i < this.jumpNodes.length; i++) {
      const item = this.jumpNodes[i]!;
      item.node.classList.toggle('passed', progress > item.t + 0.015);
    }
  }

  private getMeasuredLength(): number {
    try {
      const len = this.trailPath.getTotalLength();
      if (Number.isFinite(len) && len > 10) return len;
    } catch {
      // Fallback for non-browser/JSDOM environments
    }
    return this.samples[this.samples.length - 1]?.cumLen ?? 280;
  }

  private buildCatmullRomPath(pts: Array<{ x: number; y: number }>): string {
    if (pts.length < 2) return `M ${X_START} ${Y_MID} L ${X_END} ${Y_MID}`;
    const tension = 0.44;
    const parts: string[] = [`M ${pts[0]!.x.toFixed(2)} ${pts[0]!.y.toFixed(2)}`];

    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)]!;
      const p1 = pts[i]!;
      const p2 = pts[i + 1]!;
      const p3 = pts[Math.min(pts.length - 1, i + 2)]!;

      const cp1x = p1.x + ((p2.x - p0.x) / 6) * tension * 2;
      const cp1y = clamp(p1.y + ((p2.y - p0.y) / 6) * tension * 2, 7, VIEW_H - 7);
      const cp2x = p2.x - ((p3.x - p1.x) / 6) * tension * 2;
      const cp2y = clamp(p2.y - ((p3.y - p1.y) / 6) * tension * 2, 7, VIEW_H - 7);

      parts.push(
        `C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`,
      );
    }
    return parts.join(' ');
  }

  private sampleCatmullRom(
    pts: Array<{ t: number; x: number; y: number }>,
    count: number,
  ): CurveSample[] {
    const out: CurveSample[] = [];
    const tension = 0.44;
    let cumLen = 0;

    for (let s = 0; s <= count; s++) {
      const globalT = s / count;

      // Locate enclosing segment by track t
      let seg = 0;
      while (seg < pts.length - 2 && pts[seg + 1]!.t < globalT) {
        seg++;
      }

      const p0 = pts[Math.max(0, seg - 1)]!;
      const p1 = pts[seg]!;
      const p2 = pts[seg + 1]!;
      const p3 = pts[Math.min(pts.length - 1, seg + 2)]!;

      const span = Math.max(1e-5, p2.t - p1.t);
      const u = clamp((globalT - p1.t) / span, 0, 1);

      const cp1x = p1.x + ((p2.x - p0.x) / 6) * tension * 2;
      const cp1y = clamp(p1.y + ((p2.y - p0.y) / 6) * tension * 2, 7, VIEW_H - 7);
      const cp2x = p2.x - ((p3.x - p1.x) / 6) * tension * 2;
      const cp2y = clamp(p2.y - ((p3.y - p1.y) / 6) * tension * 2, 7, VIEW_H - 7);

      const inv = 1 - u;
      const b0 = inv * inv * inv;
      const b1 = 3 * inv * inv * u;
      const b2 = 3 * inv * u * u;
      const b3 = u * u * u;

      const x = b0 * p1.x + b1 * cp1x + b2 * cp2x + b3 * p2.x;
      const y = b0 * p1.y + b1 * cp1y + b2 * cp2y + b3 * p2.y;

      // Analytic derivative for smooth tangent angle
      const dx =
        3 * inv * inv * (cp1x - p1.x) +
        6 * inv * u * (cp2x - cp1x) +
        3 * u * u * (p2.x - cp2x);
      const dy =
        3 * inv * inv * (cp1y - p1.y) +
        6 * inv * u * (cp2y - cp1y) +
        3 * u * u * (p2.y - cp2y);
      const angleDeg = (Math.atan2(dy, Math.max(0.001, dx)) * 180) / Math.PI;

      if (s > 0) {
        const prev = out[s - 1]!;
        cumLen += Math.hypot(x - prev.x, y - prev.y);
      }

      out.push({ t: globalT, x, y, angleDeg, cumLen });
    }

    return out;
  }

  private evaluate(t: number): CurveSample {
    const clamped = clamp(t, 0, 1);
    const maxIdx = this.samples.length - 1;
    const f = clamped * maxIdx;
    const i0 = Math.floor(f);
    const i1 = Math.min(maxIdx, i0 + 1);
    const frac = f - i0;
    const a = this.samples[i0]!;
    const b = this.samples[i1]!;
    return {
      t: clamped,
      x: a.x + (b.x - a.x) * frac,
      y: a.y + (b.y - a.y) * frac,
      angleDeg: a.angleDeg + (b.angleDeg - a.angleDeg) * frac,
      cumLen: a.cumLen + (b.cumLen - a.cumLen) * frac,
    };
  }

  private buildSubPolyline(t0: number, t1: number): string {
    const steps = 10;
    const pts: string[] = [];
    for (let i = 0; i <= steps; i++) {
      const s = this.evaluate(t0 + ((t1 - t0) * i) / steps);
      pts.push(`${i === 0 ? 'M' : 'L'} ${s.x.toFixed(1)} ${s.y.toFixed(1)}`);
    }
    return pts.join(' ');
  }

  private buildFinishFlag(): SVGGElement {
    const g = el('g', { class: 'alpine-track-finish' });
    // Finish dot on the piste
    g.appendChild(el('circle', { cx: 0, cy: 0, r: 3.2, fill: '#ffd48a' }));
    // Tilted white flagpole
    g.appendChild(
      el('line', {
        x1: 0,
        y1: 0,
        x2: 2.2,
        y2: -13.5,
        stroke: '#f7f4ee',
        'stroke-width': '1.6',
        'stroke-linecap': 'round',
      }),
    );
    // Crisp 2x2 checkered flag banner
    const flag = el('g', { transform: 'translate(2.2, -13.5) rotate(8)' });
    flag.appendChild(el('rect', { x: 0, y: 0, width: 9, height: 6.2, rx: 1, fill: '#ffffff' }));
    flag.appendChild(el('rect', { x: 0, y: 0, width: 3, height: 3.1, fill: '#152030' }));
    flag.appendChild(el('rect', { x: 6, y: 0, width: 3, height: 3.1, fill: '#152030' }));
    flag.appendChild(el('rect', { x: 3, y: 3.1, width: 3, height: 3.1, fill: '#152030' }));
    g.appendChild(flag);
    return g;
  }

  private buildRudolfToken(): {
    root: SVGGElement;
    shadow: SVGEllipseElement;
    sprite: SVGGElement;
    skis: SVGGElement;
    board: SVGGElement;
    sled: SVGGElement;
    saucer: SVGGElement;
  } {
    const root = el('g', {
      class: 'alpine-track-rudolf',
      transform: `translate(${X_START}, ${Y_MID})`,
    });

    // Ground contact shadow right on the snow track
    const shadow = el('ellipse', {
      cx: 0,
      cy: 6.2,
      rx: 6.8,
      ry: 2.3,
      fill: '#070c14',
      opacity: '0.48',
    });

    const sprite = el('g', { class: 'alpine-track-rudolf-sprite' });

    // Miniature Elan ACE green-blue skis
    const skis = el('g', { class: 'rudolf-mini-skis' });
    skis.appendChild(
      el('path', {
        d: 'M -8.5 5.4 L 6.5 5.4 Q 9.2 5.4 10.2 3.1',
        fill: 'none',
        stroke: '#58b4ff',
        'stroke-width': '2',
        'stroke-linecap': 'round',
      }),
    );
    skis.appendChild(
      el('path', {
        d: 'M -4.2 5.4 L 6.2 5.4 Q 8.8 5.4 9.8 3.4',
        fill: 'none',
        stroke: '#a6eb42',
        'stroke-width': '1.2',
        'stroke-linecap': 'round',
      }),
    );

    // Miniature Burton turquoise snowboard
    const board = el('g', { class: 'rudolf-mini-board', style: 'display:none' });
    board.appendChild(
      el('path', {
        d: 'M -9.2 4.2 Q -7.2 6.0 -4.8 6.0 L 5.6 6.0 Q 8.4 6.0 9.8 3.8',
        fill: 'none',
        stroke: '#3ad4e6',
        'stroke-width': '2.6',
        'stroke-linecap': 'round',
      }),
    );
    board.appendChild(
      el('circle', { cx: 3.4, cy: 5.8, r: 1.1, fill: '#ff6f69' }),
    );

    // Miniature wooden Alpine sled
    const sled = el('g', { class: 'rudolf-mini-sled', style: 'display:none' });
    sled.appendChild(
      el('path', {
        d: 'M -8.6 5.8 L 6.6 5.8 Q 9.8 5.8 9.8 2.4',
        fill: 'none',
        stroke: '#c98a4a',
        'stroke-width': '2.2',
        'stroke-linecap': 'round',
      }),
    );
    sled.appendChild(
      el('line', { x1: -6.2, y1: 3.4, x2: 5.8, y2: 3.4, stroke: '#e03c48', 'stroke-width': '2.1', 'stroke-linecap': 'round' }),
    );

    // Miniature crimson-gold round snow saucer
    const saucer = el('g', { class: 'rudolf-mini-saucer', style: 'display:none' });
    saucer.appendChild(
      el('ellipse', {
        cx: 0,
        cy: 5.2,
        rx: 9.2,
        ry: 2.8,
        fill: '#e23645',
        stroke: '#f7c954',
        'stroke-width': '1.2',
      }),
    );

    // Festive red Nordic sweater body with white trim
    sprite.appendChild(
      el('path', {
        d: 'M -4.8 4.6 C -5.4 -0.4 -3.2 -2.6 0 -2.6 C 3.4 -2.6 5.2 -0.2 4.8 4.6 Z',
        fill: '#d6323e',
        stroke: '#16202e',
        'stroke-width': '0.9',
      }),
    );
    // White fluffy coat hem dots
    sprite.appendChild(el('circle', { cx: -3.2, cy: 4.3, r: 1.3, fill: '#f7f4ee' }));
    sprite.appendChild(el('circle', { cx: 0, cy: 4.5, r: 1.35, fill: '#f7f4ee' }));
    sprite.appendChild(el('circle', { cx: 3.2, cy: 4.3, r: 1.3, fill: '#f7f4ee' }));
    // Trailing green-red scarf tail
    sprite.appendChild(
      el('path', {
        d: 'M -3.5 -0.8 Q -8.2 -2.2 -10.8 0.2',
        fill: 'none',
        stroke: '#2ba854',
        'stroke-width': '2',
        'stroke-linecap': 'round',
      }),
    );

    // Antlers with warm highlight so they pop against dark frosted HUD glass
    sprite.appendChild(
      el('path', {
        d: 'M -2.2 -9.4 L -5.4 -14.8 M -4.1 -12.6 L -6.8 -12.2 M 2.4 -9.6 L 5.6 -14.8 M 4.2 -12.6 L 7.0 -12.0',
        fill: 'none',
        stroke: '#c9a07c',
        'stroke-width': '2.4',
        'stroke-linecap': 'round',
      }),
    );
    sprite.appendChild(
      el('path', {
        d: 'M -2.2 -9.4 L -5.4 -14.8 M -4.1 -12.6 L -6.8 -12.2 M 2.4 -9.6 L 5.6 -14.8 M 4.2 -12.6 L 7.0 -12.0',
        fill: 'none',
        stroke: '#593924',
        'stroke-width': '1.35',
        'stroke-linecap': 'round',
      }),
    );

    // Pointy striped elf hat trailing back with white pom-pom
    sprite.appendChild(
      el('path', {
        d: 'M -3.6 -9.4 Q -5.8 -15.6 -12.2 -13.4 Q -6.8 -10.6 -0.2 -9.6 Z',
        fill: '#d9323e',
        stroke: '#16202e',
        'stroke-width': '0.7',
      }),
    );
    sprite.appendChild(
      el('path', {
        d: 'M -4.2 -11.4 L -1.8 -10.4 M -7.4 -12.8 L -5.4 -11.4',
        stroke: '#30ad58',
        'stroke-width': '1.6',
        'stroke-linecap': 'round',
      }),
    );
    sprite.appendChild(
      el('circle', {
        cx: -12.4,
        cy: -13.3,
        r: 2.0,
        fill: '#ffffff',
        stroke: '#16202e',
        'stroke-width': '0.55',
      }),
    );

    // Plush tan Rudolf head + big rounded snout facing right (downhill direction)
    sprite.appendChild(
      el('ellipse', {
        cx: 1.0,
        cy: -5.6,
        rx: 5.8,
        ry: 4.5,
        fill: '#d59d70',
        stroke: '#16202e',
        'stroke-width': '0.9',
      }),
    );

    // Bright cartoon eyes looking forward
    sprite.appendChild(el('circle', { cx: 0.6, cy: -8.1, r: 1.55, fill: '#ffffff' }));
    sprite.appendChild(el('circle', { cx: 3.1, cy: -8.0, r: 1.55, fill: '#ffffff' }));
    sprite.appendChild(el('circle', { cx: 1.1, cy: -8.1, r: 0.72, fill: '#121822' }));
    sprite.appendChild(el('circle', { cx: 3.6, cy: -8.0, r: 0.72, fill: '#121822' }));

    // Signature bright red glowing Rudolph nose
    sprite.appendChild(
      el('circle', {
        cx: 6.4,
        cy: -5.6,
        r: 1.85,
        fill: '#ff4747',
        stroke: '#ffe3e3',
        'stroke-width': '0.5',
      }),
    );

    sprite.append(skis, board, sled, saucer);
    root.append(shadow, sprite);
    return { root, shadow, sprite, skis, board, sled, saucer };
  }
}


export function renderRunReplaySvg(track: TrackDefinition, telemetry: RunTelemetryPoint[] = [], events: RunTelemetryEvent[] = []): string {
  const turns = track.turns;
  const center = spline(turns.map(p => p.t), turns.map(p => p.x));
  const at = (t: number) => {
    let i = 0;
    while (i < turns.length - 2 && turns[i + 1].t < t) i++;
    return center.at(i, t);
  };
  const samples = Array.from({ length: 161 }, (_, i) => at(i / 160));
  const lo = Math.min(...samples), hi = Math.max(...samples);
  const scale = 76 / Math.max(hi - lo, 12);
  const xy = (progress: number, lateral = 0) => {
    const t = clamp(progress, 0, 1);
    const slope = (at(t + 0.001) - at(t - 0.001)) * scale / 0.644;
    const dy = 8 * clamp(lateral, -1.5, 1.5) / Math.hypot(1, slope);
    return [(19 + t * 322 - dy * slope).toFixed(2), (66 + (at(t) - (lo + hi) / 2) * scale + dy).toFixed(2)];
  };
  const line = (a: number, b: number, n: number) => 'M' + Array.from({length:n+1}, (_,i) => xy(a+(b-a)*i/n).join(',')).join('L');
  const bed = line(0,1,160);
  const points = telemetry.map(p => xy(p.progress,p.lateral).join(','));
  const route = points.length > 1 ? 'M'+points.join('L') : bed;
  const color = (speed: number) => {
    const t = clamp(speed / 95,0,1)*2;
    const [a,b] = t < 1 ? [[45,103,255],[0,238,240]] : [[0,238,240],[255,197,47]];
    return 'rgb('+a.map((v,i) => Math.round(v+(b[i]-v)*(t < 1 ? t : t-1))).join(',')+')';
  };
  const trail = points.length > 1 ? points.slice(1).map((p,i) =>
    `<path d="M${points[i]}L${p}" stroke="${color(telemetry[i+1].speedKmh)}"/>`).join('') :
    `<path d="${bed}" stroke="#68ecff"/>`;
  const icons = {
    gift: '<circle r="3.3" fill="#ffcf42"/>',
    trick: '<path d="M0-6 2-2 6-2 3 1 4 5 0 3-4 5-3 1-6-2-2-2Z" fill="white"/>',
    rail: '<path d="M0-6 2-2 6 0 2 2 0 6-2 2-6 0-2-2Z" fill="#94ffed"/>',
    wipeout: '<path d="M-4-4 4 4M4-4-4 4" stroke="#ff6964" stroke-width="3"/>',
    peak: '<circle r="8" fill="#133b80"/><path d="M1-6-4 1H0L-1 6 5-1H1Z" stroke="none" fill="#ffe346"/>',
  };
  return `<svg viewBox="0 0 360 132" role="img" aria-label="Маршрут спуска от старта до финиша" fill="none" stroke-linecap="round" stroke-linejoin="round">
    <path d="${bed}" stroke="#92dbff" stroke-width="25"/>
    <path d="${bed}" stroke="#2668a6" stroke-width="22"/>
    ${(track.tunnels ?? []).map(t => `<path d="${line(t.zStart/track.length,t.zEnd/track.length,12)}" stroke="#142f67" stroke-width="21" stroke-linecap="butt"/>`).join('')}
    ${track.twilight ? track.iceZones.map(zone => `<path d="${line(zone.zStart/track.length,zone.zEnd/track.length,12)}" stroke="#52cafa" stroke-width="20"/>`).join('') : ''}
    ${(track.loops ?? []).map(loop => `<path transform="translate(${xy(loop.zEntry/track.length)})" d="${LOOP_ICON}" stroke="#ffdf64" stroke-width="2.5"/>`).join('')}
    ${track.jumps.map(j => `<path transform="translate(${xy(j.zPeak/track.length)})" d="M-3-9 2-5-3-1" stroke="white" stroke-width="2"/>`).join('')}
    <mask id="delivery-route" maskUnits="userSpaceOnUse" x="0" y="0" width="360" height="132"><path class="delivery-draw" pathLength="1" d="${route}" stroke="white" stroke-width="7"/></mask>
    <g mask="url(#delivery-route)" stroke-width="3.8">${trail}</g>
    <circle transform="translate(${xy(0)})" r="4" fill="white"/>
    <g transform="translate(${xy(1)})" fill="#fff394"><circle r="11" opacity=".32"/><circle r="5" stroke="white" stroke-width="2"/></g>
    ${events.map(e => `<g data-event="${e.kind}" transform="translate(${xy(e.progress,e.lateral)})" stroke="#103364" stroke-width="1.2">${icons[e.kind]}</g>`).join('')}
  </svg>`;
}
