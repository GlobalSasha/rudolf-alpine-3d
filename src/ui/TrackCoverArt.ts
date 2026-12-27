import type { TrackDefinition, TrackDifficulty, TrackId } from '../core/Contracts';
import { spline } from '../world/Surface';

/*
 * Track covers: a relief model of the mountain seen at an angle, with the real piste laid over it.
 * Centre line and elevation come from the same splines the ride uses, so a cover never promises
 * a bend, a drop or a tunnel that the track does not have.
 *
 * Model axes: x across the slope, z down the piste (0 at the start, 1 at the finish),
 * height 1 at the start and 0 at the finish.
 */

type RGB = readonly [number, number, number];
type Point = readonly [number, number];
type Noise = (x: number, y: number) => number;

/** Points along the piste. */
const STEPS = 160;
/** Footprint of the model: half its width, the ground behind the start, the valley past the finish. */
const HALF = 0.56;
const BACK = -0.17;
const FRONT = 1.1;
const MID = (BACK + FRONT) / 2;
/** Height of the valley floor, and the plinth that shows below it. */
const FLOOR = 0.05;
const PLINTH = 0.045;
/** Cells of the height grid. */
const COLS = 120;
const ROWS = 136;
const STRIDE = COLS + 1;
/** Camera above the horizon, radians. */
const TILT = 0.52;
const CONTOUR_METRES = 40;
/** Towards the sun, as seen in the picture: right, up, out to the viewer. */
const SUN: RGB = [-0.66, 0.55, 0.51];
const INK: RGB = [26, 66, 132];
const DEEP: RGB = [18, 46, 96];
const GOLD = '#ffd24d';
const NAVY = '#12336a';
const NBSP = String.fromCharCode(160);

interface Mood {
  sky: readonly [string, string, string];
  lit: RGB;
  shade: RGB;
  rock: RGB;
  sun: string;
  tree: string;
  flakes: number;
}

const MOODS: Record<'sun' | 'snow' | 'blizzard' | 'golden' | 'twilight' | 'taiga', Mood> = {
  sun: {
    sky: ['#0d47a1', '#3b8fe0', '#bfe4ff'],
    lit: [255, 255, 255], shade: [88, 142, 214], rock: [92, 104, 134],
    sun: '255, 244, 205', tree: '#16594f', flakes: 0,
  },
  snow: {
    sky: ['#1c4585', '#5a8dc8', '#cfe3f6'],
    lit: [247, 251, 255], shade: [100, 144, 202], rock: [88, 100, 128],
    sun: '232, 243, 255', tree: '#1b5154', flakes: 70,
  },
  blizzard: {
    sky: ['#172b4e', '#42638f', '#9db4d0'],
    lit: [234, 241, 250], shade: [82, 116, 164], rock: [72, 84, 112],
    sun: '214, 228, 244', tree: '#234657', flakes: 150,
  },
  golden: {
    sky: ['#3a3f8a', '#b56a8d', '#ffc48c'],
    lit: [255, 238, 212], shade: [120, 114, 188], rock: [106, 88, 114],
    sun: '255, 206, 130', tree: '#2d584b', flakes: 0,
  },
  twilight: {
    sky: ['#0b1236', '#2b3a80', '#8a7fc4'],
    lit: [208, 224, 255], shade: [58, 80, 152], rock: [54, 62, 104],
    sun: '190, 205, 255', tree: '#1b4560', flakes: 45,
  },
  taiga: {
    sky: ['#1b3d6d', '#527fa9', '#cbdde8'],
    lit: [244, 250, 252], shade: [94, 134, 178], rock: [80, 94, 108],
    sun: '236, 246, 244', tree: '#15493b', flakes: 60,
  },
};

const PISTES: Record<TrackDifficulty, { line: string; deep: string; glow: string }> = {
  Green: { line: '#14cf8e', deep: '#04895f', glow: '#5dffc4' },
  Blue: { line: '#2a94ff', deep: '#0a52bd', glow: '#7cc4ff' },
  Red: { line: '#ff4254', deep: '#b3122f', glow: '#ff9aa2' },
  Black: { line: '#6a2bd0', deep: '#2a1157', glow: '#d08bff' },
};

/** Share of the slope under spruce. The definitions do not say, and high glaciers stay bare. */
const FOREST: Record<TrackId, number> = {
  sunnegga: 0.3, vallee_blanche: 0.1, golden_valley: 0.7, arlberg: 1,
  matterhorn: 0.12, bellunese: 0.3, saslong: 0.85, taiga_glade: 1.35,
  streif: 0.55, eiger: 0.2, lauberhorn: 0.45, le_tunnel: 0.12,
  mausefalle: 0.5, bellevarde: 0.25, aiguille_midi: 0.08, starspire: 0.35,
  cloud_freeride: 0.08, aurora_night: 0.65,
};

const clamp = (v: number, min = 0, max = 1): number => Math.max(min, Math.min(max, v));
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const smooth = (from: number, to: number, v: number): number => {
  const t = clamp((v - from) / (to - from));
  return t * t * (3 - 2 * t);
};
const bell = (v: number): number => Math.exp(-v * v);

function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** Smooth value noise, 0..1. */
function makeNoise(seed: number): Noise {
  const corner = (x: number, y: number): number => {
    let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ seed;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  return (x, y) => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const u = smooth(0, 1, x - x0);
    const v = smooth(0, 1, y - y0);
    return mix(
      mix(corner(x0, y0), corner(x0 + 1, y0), u),
      mix(corner(x0, y0 + 1), corner(x0 + 1, y0 + 1), u),
      v,
    );
  };
}

function moodOf(track: TrackDefinition): Mood {
  if (track.twilight) return MOODS.twilight;
  if (track.goldenHour) return MOODS.golden;
  if (track.theme === 'taiga_glade') return MOODS.taiga;
  return MOODS[track.defaultWeather];
}

interface Route {
  /** Centre line in model units. */
  x: number[];
  /** Elevation, 1 at the start and 0 at the finish. */
  e: number[];
  /** Gradient of every step, percent. */
  grade: number[];
}

function readRoute(track: TrackDefinition): Route {
  const { turns, length, verticalDrop } = track;
  const stations = turns.map((p) => p.t * length);
  // The relative grades are integrated exactly as TrackSurface does it.
  const fallen = [0];
  for (let i = 1; i < turns.length; i++) {
    const steepness = (turns[i - 1].steepness + turns[i].steepness) / 2;
    fallen.push(fallen[i - 1] + steepness * (stations[i] - stations[i - 1]));
  }
  const total = fallen[fallen.length - 1];
  const centre = spline(stations, turns.map((p) => p.x));
  const drop = spline(stations, fallen.map((d) => d / total));
  const lateral: number[] = [];
  const e: number[] = [];
  let knot = 0;
  for (let i = 0; i <= STEPS; i++) {
    const at = (i / STEPS) * length;
    while (knot < stations.length - 2 && stations[knot + 1] < at) knot++;
    lateral.push(centre.at(knot, at));
    e.push(1 - drop.at(knot, at));
  }
  // Bends are tens of metres wide on a run of two kilometres, so they are stretched until they read.
  const widest = Math.max(...lateral.map((v) => Math.abs(v)));
  const stretch = (0.15 + 0.11 * clamp(widest / 46)) / widest;
  return {
    x: lateral.map((v) => v * stretch),
    e,
    grade: e.slice(1).map((v, i) => ((e[i] - v) * verticalDrop * STEPS * 100) / length),
  };
}

interface Relief {
  heights: Float32Array;
  /** Distance of every node to the piste. */
  away: Float32Array;
  at(x: number, z: number): number;
  /** How far the ground rises above a ray that leaves (x, z, h) towards (dx, dz), climbing `slope` per unit. */
  rise(x: number, z: number, h: number, dx: number, dz: number, slope: number): number;
}

/** The mountain: a ridge that follows the piste down from a rocky summit, with a second crest behind it. */
function buildRelief(track: TrackDefinition, route: Route, noise: Noise, random: () => number): Relief {
  const heights = new Float32Array(STRIDE * (ROWS + 1));
  const away = new Float32Array(heights.length);
  const summitX = mix(0.1, 0.18, random());
  const summit = track.theme === 'magic_town' ? 0.2 : mix(0.56, 0.76, random());
  const tunnels = (track.tunnels ?? []).map((t) => [t.zStart / track.length, t.zEnd / track.length]);

  /** Sharp-crested noise that runs downhill: ribs and gullies. */
  const ribs = (x: number, z: number): number => {
    let sum = 0;
    let weight = 0.5;
    let f = 5;
    for (let octave = 0; octave < 4; octave++) {
      const crest = 1 - Math.abs(2 * noise(x * f * 1.4 + octave * 17, z * f * 0.8) - 1);
      sum += weight * crest * crest;
      weight /= 2;
      f *= 2.1;
    }
    return sum;
  };

  for (let row = 0, n = 0; row <= ROWS; row++) {
    const z = mix(BACK, FRONT, row / ROWS);
    const along = clamp(z) * STEPS;
    const i = Math.min(STEPS - 1, Math.floor(along));
    const e = mix(route.e[i], route.e[i + 1], along - i);
    const pisteX = mix(route.x[i], route.x[i + 1], along - i);
    const behindStart = 0.2 + 0.8 * smooth(BACK, -0.02, z);
    const first = Math.max(0, Math.floor((z - 0.3) * STEPS));
    const last = Math.min(STEPS, Math.ceil((z + 0.3) * STEPS));
    // A tunnel needs a mountain on top of it.
    const tunnel = tunnels.find(([from, to]) => z > from && z < to);
    const spur = tunnel
      ? 0.075 * Math.sqrt(Math.sin((Math.PI * (z - tunnel[0])) / (tunnel[1] - tunnel[0])))
      : 0;
    for (let col = 0; col <= COLS; col++, n++) {
      const x = mix(-HALF, HALF, col / COLS);
      let nearest = 1;
      for (let s = first; s <= last; s += 2) {
        const dx = x - route.x[s];
        const dz = z - s / STEPS;
        nearest = Math.min(nearest, dx * dx + dz * dz);
      }
      const d = Math.sqrt(nearest);
      const rim = 1 - smooth(0.78, 1, Math.abs(x) / HALF);
      const body = (1 - smooth(0.03, 0.36, d)) * rim;
      let h = FLOOR + e * behindStart * (0.14 + 0.86 * body);
      // The viewer looks from the -x side, so the second crest and the summit never hide the piste.
      h += 0.24 * e * rim * bell((x - 0.4) / 0.09);
      h += summit * Math.max(0, 1 - Math.hypot((x - summitX) / 0.25, (z + 0.07) / 0.15));
      h += 0.22 * (0.2 + 0.8 * e) * (ribs(x, z) - 0.46);
      // The groomed run keeps its surveyed height, whatever the rock around it does.
      h = mix(h, FLOOR + e, 1 - smooth(0.02, 0.09, d));
      h += spur * bell((x - pisteX) / 0.12);
      heights[n] = Math.max(0.012, h);
      away[n] = d;
    }
  }

  const at = (x: number, z: number): number => {
    const gx = clamp((x + HALF) / (2 * HALF)) * COLS;
    const gz = clamp((z - BACK) / (FRONT - BACK)) * ROWS;
    const col = Math.min(COLS - 1, Math.floor(gx));
    const row = Math.min(ROWS - 1, Math.floor(gz));
    const n = row * STRIDE + col;
    return mix(
      mix(heights[n], heights[n + 1], gx - col),
      mix(heights[n + STRIDE], heights[n + STRIDE + 1], gx - col),
      gz - row,
    );
  };
  const rise = (x: number, z: number, h: number, dx: number, dz: number, slope: number): number => {
    let most = 0;
    for (let s = 0.015; s < 0.34; s += 0.015) {
      const px = x + dx * s;
      const pz = z + dz * s;
      if (Math.abs(px) > HALF || pz < BACK || pz > FRONT) break;
      most = Math.max(most, at(px, pz) - h - slope * s);
    }
    return most;
  };
  return { heights, away, at, rise };
}

function paintSky(c: CanvasRenderingContext2D, W: number, H: number, mood: Mood, noise: Noise): void {
  const sky = c.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, mood.sky[0]);
  sky.addColorStop(0.42, mood.sky[1]);
  sky.addColorStop(0.78, mood.sky[2]);
  sky.addColorStop(1, mood.sky[1]);
  c.fillStyle = sky;
  c.fillRect(0, 0, W, H);

  const sun = c.createRadialGradient(W * 0.1, H * 0.06, 0, W * 0.1, H * 0.06, Math.max(W, H) * 0.6);
  sun.addColorStop(0, `rgba(${mood.sun}, 0.85)`);
  sun.addColorStop(0.18, `rgba(${mood.sun}, 0.34)`);
  sun.addColorStop(1, `rgba(${mood.sun}, 0)`);
  c.fillStyle = sun;
  c.fillRect(0, 0, W, H);

  // Two far ranges, the nearer one lower and darker
  for (const [base, tall, alpha] of [[0.5, 0.2, 0.3], [0.62, 0.17, 0.42]]) {
    c.beginPath();
    c.moveTo(0, H);
    for (let x = 0; x <= W + 8; x += 8) {
      const crest = 1 - Math.abs(2 * noise((x / W) * 6 + base * 40, 3.5) - 1);
      const detail = noise((x / W) * 26 + base * 90, 9.5);
      c.lineTo(x, H * (base - tall * (0.7 * crest + 0.3 * detail)));
    }
    c.lineTo(W + 8, H);
    c.closePath();
    c.fillStyle = `rgba(${mood.shade.join(', ')}, ${alpha})`;
    c.fill();
  }
}

function paintStarsAndAurora(c: CanvasRenderingContext2D, W: number, H: number, random: () => number): void {
  for (let i = 0; i < 70; i++) {
    const size = mix(0.6, 1.8, random() ** 3);
    c.fillStyle = `rgba(255, 252, 232, ${mix(0.35, 0.95, random())})`;
    c.fillRect(random() * W, random() * H * 0.45, size, size);
  }
  c.lineCap = 'round';
  c.strokeStyle = 'rgba(96, 240, 190, 0.06)';
  for (let band = 0; band < 6; band++) {
    c.lineWidth = H * (0.2 - band * 0.028);
    c.beginPath();
    c.moveTo(W * 0.24, H * 0.3);
    c.bezierCurveTo(W * 0.46, H * 0.02, W * 0.62, H * 0.34, W * 1.02, H * 0.06);
    c.stroke();
  }
}

function paintCover(c: CanvasRenderingContext2D, track: TrackDefinition, W: number, H: number, scale: number): void {
  const mood = moodOf(track);
  const piste = PISTES[track.difficulty];
  const castle = track.theme === 'magic_town';
  const random = seeded(track.seed);
  const noise = makeNoise(track.seed);
  const route = readRoute(track);
  const relief = buildRelief(track, route, noise, random);
  const { heights, away } = relief;

  // ---- View. A steeper run makes a taller model, a wider cover shows it more from the side. ----
  const strip = clamp(H * 0.17, 36, 60);
  const area = { x: W * 0.04, y: H * 0.05, w: W * 0.92, h: H * 0.95 - strip * 0.55 };
  const yaw = mix(0.34, 0.74, clamp((area.w / area.h - 0.8) / 1.1));
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const steepness = mix(0.34, 0.62, clamp((track.verticalDrop / track.length - 0.15) / 0.2));
  const flat = Math.sin(TILT);
  const tall = Math.cos(TILT) * steepness;
  const across = (x: number, z: number): number => x * cos + (z - MID) * sin;
  const towards = (x: number, z: number): number => (z - MID) * cos - x * sin;

  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (let row = 0, n = 0; row <= ROWS; row++) {
    const z = mix(BACK, FRONT, row / ROWS);
    for (let col = 0; col <= COLS; col++, n++) {
      const x = mix(-HALF, HALF, col / COLS);
      const ground = towards(x, z) * flat;
      left = Math.min(left, across(x, z));
      right = Math.max(right, across(x, z));
      top = Math.min(top, ground - heights[n] * tall);
      bottom = Math.max(bottom, ground + PLINTH);
    }
  }
  // Room above the summit for the start flag or the castle
  top -= castle ? 0.15 : 0.05;
  const S = Math.min(area.w / (right - left), area.h / (bottom - top));
  const ox = area.x + (area.w - S * (left + right)) / 2;
  const oy = area.y + area.h - S * bottom - (area.h - S * (bottom - top)) * 0.4;
  const project = (x: number, z: number, h: number): Point => [
    ox + S * across(x, z),
    oy + S * (towards(x, z) * flat - h * tall),
  ];

  paintSky(c, W, H, mood, noise);
  if (track.twilight) paintStarsAndAurora(c, W, H, random);

  // The model stands on a soft pool of shadow
  c.save();
  c.translate(ox, oy + S * PLINTH);
  c.scale(1, flat);
  const pool = c.createRadialGradient(0, 0, 0, 0, 0, S);
  pool.addColorStop(0, 'rgba(6, 22, 58, 0.62)');
  pool.addColorStop(0.62, 'rgba(6, 22, 58, 0.4)');
  pool.addColorStop(1, 'rgba(6, 22, 58, 0)');
  c.fillStyle = pool;
  c.fillRect(-S, -S, 2 * S, 2 * S);
  c.restore();

  // ---- Colour of every node: sun, cast shadow, sharp crests, bare rock on the steep parts ----
  const sunX = SUN[0] * cos - SUN[2] * sin;
  const sunZ = SUN[0] * sin + SUN[2] * cos;
  const sunReach = Math.hypot(sunX, sunZ);
  const cellX = (2 * HALF) / COLS;
  const cellZ = (FRONT - BACK) / ROWS;
  const rugged = { Green: 0.45, Blue: 0.7, Red: 1, Black: 1.15 }[track.difficulty];
  const tint = new Float32Array(heights.length * 3);
  for (let row = 0, n = 0; row <= ROWS; row++) {
    const z = mix(BACK, FRONT, row / ROWS);
    for (let col = 0; col <= COLS; col++, n++) {
      const x = mix(-HALF, HALF, col / COLS);
      const h = heights[n];
      const west = heights[col ? n - 1 : n];
      const east = heights[col < COLS ? n + 1 : n];
      const north = heights[row ? n - STRIDE : n];
      const south = heights[row < ROWS ? n + STRIDE : n];
      const gx = (east - west) / (2 * cellX);
      const gz = (south - north) / (2 * cellZ);
      // Lit as if half as steep again, the way relief maps are shaded
      const nx = -gx * steepness * 1.5;
      const nz = -gz * steepness * 1.5;
      const excess = relief.rise(x, z, h, sunX / sunReach, sunZ / sunReach, SUN[1] / sunReach / steepness);
      const shadow = clamp((excess * steepness) / 0.025);
      const facing = (nx * sunX + SUN[1] + nz * sunZ) / Math.sqrt(nx * nx + 1 + nz * nz);
      const lum = smooth(0.06, 0.84, facing * (1 - 0.7 * shadow));
      const hollow = (west + east + north + south) / 4 - h;
      const bare = smooth(0.85, 1.5, Math.sqrt(gx * gx + gz * gz) * steepness);
      const rock = clamp(bare * (0.35 + 0.65 * noise(x * 38, z * 38)) * rugged) * 0.85;
      const groomed = 0.45 * (1 - smooth(0.012, 0.03, away[n]));
      for (let k = 0; k < 3; k++) {
        let v = mix(mood.shade[k], mood.lit[k], lum);
        v = mix(v, mood.lit[k], 0.45 * clamp(-hollow * 60)) * (1 - 0.22 * clamp(hollow * 60));
        v = mix(v, mood.rock[k] * (0.55 + 0.75 * lum), rock);
        tint[n * 3 + k] = mix(v, mood.lit[k], groomed);
      }
    }
  }

  // ---- Relief, column by column from the front to the back. Whatever is already painted hides what follows. ----
  const pw = Math.round(W * scale);
  const ph = Math.round(H * scale);
  const image = new ImageData(pw, ph);
  const px = image.data;
  /** Fills a vertical run. Its ends may fall inside a pixel, which keeps every skyline smooth. */
  const fill = (col: number, from: number, to: number, r: number, g: number, b: number): void => {
    const end = Math.min(ph, Math.ceil(to));
    for (let y = Math.max(0, Math.floor(from)); y < end; y++) {
      const cover = Math.min(y + 1, to) - Math.max(y, from);
      const k = (y * pw + col) * 4;
      const had = px[k + 3] / 255;
      const share = had ? cover / (had + cover) : 1;
      px[k] += (r - px[k]) * share;
      px[k + 1] += (g - px[k + 1]) * share;
      px[k + 2] += (b - px[k + 2]) * share;
      px[k + 3] = (had + cover) * 255;
    }
  };
  /** One device pixel, in model units along the ground. */
  const pixel = 1 / (S * scale);
  const contours = track.verticalDrop / CONTOUR_METRES;
  for (let col = 0; col < pw; col++) {
    const sx = ((col + 0.5) / scale - ox) / S;
    // Where this column enters the footprint, through its long side or its front, and where it leaves
    const side = (sx * cos + HALF) / sin;
    const front = (FRONT - MID - sx * sin) / cos;
    const near = Math.min(side, front);
    const far = Math.max((sx * cos - HALF) / sin, (BACK - MID - sx * sin) / cos);
    let skyline = 0;
    let lastY = 0;
    let lastLevel = 0;
    for (let depth = near; depth > far; depth -= pixel / flat) {
      const gx = ((sx * cos - depth * sin + HALF) / (2 * HALF)) * COLS;
      const gz = ((MID + sx * sin + depth * cos - BACK) / (FRONT - BACK)) * ROWS;
      const q = clamp(Math.floor(gx), 0, COLS - 1);
      const r = clamp(Math.floor(gz), 0, ROWS - 1);
      const u = gx - q;
      const v = gz - r;
      const n = r * STRIDE + q;
      const h00 = heights[n];
      const h10 = heights[n + 1];
      const h01 = heights[n + STRIDE];
      const h = mix(mix(h00, h10, u), mix(h01, heights[n + STRIDE + 1], u), v);
      const y = (oy + S * (depth * flat - h * tall)) * scale;
      const level = (h - FLOOR) * contours;

      if (depth === near) {
        // The cut face of the model: a snow cap over layers of rock
        const foot = (oy + S * (depth * flat + PLINTH)) * scale;
        const light = side < front ? 1 : 0.72;
        for (let at = Math.floor(y); at < foot; at++) {
          const snow = at - y < 2.5 * scale;
          const down = 0.25 + 0.75 * clamp((at - y) / (foot - y));
          const layer = Math.sin((at / scale) * 0.85 + gx * 0.1 + gz * 0.07) > 0.75 ? 0.88 : 1;
          const face = (k: number): number =>
            (snow ? mood.lit[k] : mix(mood.shade[k], DEEP[k], down) * layer) * light;
          fill(col, Math.max(at, y), Math.min(at + 1, foot), face(0), face(1), face(2));
        }
        skyline = y;
      } else if (y < skyline) {
        // Contour line: how far this run is from the nearest level, measured on the screen, so that
        // a line stays equally thin on flats and on cliffs
        const upright = (level - lastLevel) / (y - lastY);
        const sideways = (((h10 - h00) / cellX) * cos + ((h01 - h00) / cellZ) * sin) * contours * pixel;
        const slant = sideways * (1 + (upright * tall) / (contours * pixel));
        const middle = (level + lastLevel) / 2;
        const nearestLine = Math.round(middle);
        const distance = Math.abs(middle - nearestLine) / (Math.sqrt(upright * upright + slant * slant) + 1e-6);
        const thick = (nearestLine % 5 ? 0.9 : 1.2) * scale;
        const run = Math.max(1, skyline - y);
        const ink = nearestLine < 1
          ? 0
          : (clamp((thick + run) / 2 - distance, 0, Math.min(thick, run)) / run) * (nearestLine % 5 ? 0.34 : 0.55);
        const a = n * 3;
        const b = a + STRIDE * 3;
        const w00 = (1 - u) * (1 - v);
        const w10 = u * (1 - v);
        const w01 = (1 - u) * v;
        const w11 = u * v;
        fill(
          col, y, skyline,
          mix(tint[a] * w00 + tint[a + 3] * w10 + tint[b] * w01 + tint[b + 3] * w11, INK[0], ink),
          mix(tint[a + 1] * w00 + tint[a + 4] * w10 + tint[b + 1] * w01 + tint[b + 4] * w11, INK[1], ink),
          mix(tint[a + 2] * w00 + tint[a + 5] * w10 + tint[b + 2] * w01 + tint[b + 5] * w11, INK[2], ink),
        );
        skyline = y;
      }
      lastY = y;
      lastLevel = level;
    }
  }
  const layer = document.createElement('canvas');
  layer.width = pw;
  layer.height = ph;
  layer.getContext('2d')?.putImageData(image, 0, 0);
  c.drawImage(layer, 0, 0, W, H);

  // ---- Everything below is drawn over the relief ----
  const line = route.x.map((x, i) => project(x, i / STEPS, FLOOR + route.e[i]));
  const ribbon = clamp(S * 0.023, 3.4, 7);
  const mark = clamp(S * 0.05, 8, 15);
  const step = (metres: number): number => Math.round(clamp(metres / track.length) * STEPS);
  const tunnels = (track.tunnels ?? []).map((t) => ({
    from: step(t.zStart),
    to: step(t.zEnd),
    ice: t.kind === 'ice',
  }));
  const stroke = (style: string | CanvasGradient, width: number): void => {
    c.strokeStyle = style;
    c.lineWidth = width;
    c.stroke();
  };
  const shape = (style: string, ...xy: number[]): void => {
    c.beginPath();
    for (let i = 0; i < xy.length; i += 2) c.lineTo(xy[i], xy[i + 1]);
    c.closePath();
    c.fillStyle = style;
    c.fill();
  };
  const lit = `rgb(${mood.lit.join(', ')})`;

  // Spruces and houses, far ones first
  const props: Array<{ depth: number; paint: () => void }> = [];
  const seen = (x: number, z: number): boolean =>
    relief.rise(x, z, relief.at(x, z), -sin, cos, flat / tall) < 0.012;
  const clear = (x: number, y: number, gap: number): boolean =>
    !line.some(([lx, ly]) => Math.hypot(lx - x, ly - y) < gap);
  const spruce = (x: number, y: number, s: number): void => {
    for (let tier = 0; tier < 3; tier++) {
      const tip = y - s * (1 - tier * 0.24);
      const half = s * (0.15 + tier * 0.075);
      const hem = tip + s * 0.42;
      shape(mood.tree, x, tip, x - half, hem, x + half, hem);
      shape(lit, x, tip, x - half, hem, x - half * 0.3, hem - s * 0.1);
    }
  };
  const chalet = (x: number, y: number, s: number, steeple: boolean): void => {
    if (steeple) {
      shape('#8a6a55', x + s * 0.5, y, x + s * 0.5, y - s * 1.7, x + s * 0.95, y - s * 1.7, x + s * 0.95, y);
      shape(NAVY, x + s * 0.4, y - s * 1.65, x + s * 0.72, y - s * 2.7, x + s * 1.05, y - s * 1.65);
    }
    shape('#7a4a35', x - s * 0.45, y, x - s * 0.45, y - s * 0.55, x, y - s, x + s * 0.45, y - s * 0.55, x + s * 0.45, y);
    c.beginPath();
    c.moveTo(x - s * 0.62, y - s * 0.46);
    c.lineTo(x, y - s * 1.06);
    c.lineTo(x + s * 0.62, y - s * 0.46);
    c.lineJoin = 'round';
    c.lineCap = 'round';
    stroke(lit, s * 0.2);
    c.fillStyle = '#ffd98a';
    c.fillRect(x - s * 0.15, y - s * 0.42, s * 0.3, s * 0.26);
  };

  const woods = FOREST[track.id];
  const treeline = FLOOR + mix(0.42, 1, clamp(woods));
  for (let i = 0; i < 420 * woods; i++) {
    const x = mix(-0.94, 0.94, random()) * HALF;
    const z = mix(-0.02, 1.07, random());
    const s = S * mix(0.034, 0.056, random());
    const h = relief.at(x, z);
    const sheer = Math.abs(relief.at(x + 0.02, z) - relief.at(x - 0.02, z)) * 25 * steepness;
    const [tx, ty] = project(x, z, h);
    if (h > treeline || sheer > 1.1 || !seen(x, z) || !clear(tx, ty - s * 0.5, s * 0.55 + ribbon)) continue;
    props.push({ depth: towards(x, z), paint: () => spruce(tx, ty, s) });
  }
  const isFreeride = track.theme === 'cloud_freeride';
  const isNightAurora = track.theme === 'night_aurora';
  const homes: Array<[number, number]> = isFreeride ? [] : [[0.13, 1.04], [0.2, 0.99], [-0.14, 1.05]];
  if (track.theme === 'golden_valley') {
    homes.push([0.28, 1.05], [0.3, 0.94], [-0.23, 1], [-0.29, 1.06], [0.37, 1.01], [-0.33, 0.93]);
  }
  if (castle) {
    for (let i = 16; i < STEPS; i += 8) homes.push([route.x[i] + (i % 16 ? 0.07 : -0.07), i / STEPS]);
  }
  if (isFreeride) {
    // Soft luminous sea of clouds hugging the flanks beneath the high mountain ridge
    for (let i = 0; i < 14; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const cx = side * mix(0.28, 0.52, random());
      const cz = mix(0.18, 1.08, random());
      const [px, py] = project(cx, cz, Math.max(0.02, relief.at(cx, cz) - 0.12));
      const r = S * mix(0.075, 0.14, random());
      props.push({
        depth: towards(cx, cz) - 0.2,
        paint: () => {
          const g = c.createRadialGradient(px, py, r * 0.15, px, py, r);
          g.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
          g.addColorStop(0.65, 'rgba(232, 244, 255, 0.62)');
          g.addColorStop(1, 'rgba(210, 232, 255, 0)');
          c.fillStyle = g;
          c.beginPath();
          c.ellipse(px, py, r * 1.45, r * 0.52, 0, 0, Math.PI * 2);
          c.fill();
        },
      });
    }
  }
  if (isNightAurora) {
    // Glowing golden lantern trail flanking the gentle night run
    for (let i = 10; i < STEPS - 6; i += 10) {
      for (const side of [-1, 1]) {
        const lx = route.x[i] + side * 0.055;
        const lz = i / STEPS;
        const [px, py] = project(lx, lz, relief.at(lx, lz) + 0.018);
        const r = Math.max(5, S * 0.032);
        props.push({
          depth: towards(lx, lz) + 0.02,
          paint: () => {
            const g = c.createRadialGradient(px, py, 0.5, px, py, r);
            g.addColorStop(0, 'rgba(255, 240, 175, 1)');
            g.addColorStop(0.32, 'rgba(255, 190, 88, 0.72)');
            g.addColorStop(1, 'rgba(255, 170, 64, 0)');
            c.fillStyle = g;
            c.beginPath();
            c.arc(px, py, r, 0, Math.PI * 2);
            c.fill();
          },
        });
      }
    }
  }
  homes.forEach(([x, z], i) => {
    const s = Math.max(6, S * 0.038);
    const [hx, hy] = project(x, z, relief.at(x, z));
    if (!seen(x, z) || !clear(hx, hy - s * 0.4, s * 0.5 + ribbon)) return;
    const steeple = track.theme === 'golden_valley' && i === 3;
    props.push({ depth: towards(x, z), paint: () => chalet(hx, hy, s, steeple) });
  });
  if (castle) {
    const [kx, ky] = project(0.05, -0.05, relief.at(0.05, -0.05));
    const s = S * 0.05;
    props.push({
      depth: -9,
      paint: () => {
        for (const [dx, w, h] of [[-0.95, 0.42, 1], [1.1, 0.4, 1.05], [-0.45, 0.5, 1.4], [0.65, 0.48, 1.5], [0.1, 0.62, 2]]) {
          const mid = kx + dx * s;
          const roof = ky - h * s;
          shape('#525b8c', mid - (w * s) / 2, ky, mid - (w * s) / 2, roof, mid + (w * s) / 2, roof, mid + (w * s) / 2, ky);
          shape('#2b3160', mid - w * s * 0.66, roof, mid, roof - s * 0.75, mid + w * s * 0.66, roof);
          c.fillStyle = '#ffd98a';
          c.fillRect(mid - w * s * 0.16, roof + s * 0.28, w * s * 0.32, s * 0.32);
        }
      },
    });
  }
  props.sort((a, b) => a.depth - b.depth).forEach((p) => p.paint());

  // ---- The piste ----
  c.lineJoin = 'round';
  c.lineCap = 'round';
  const trace = (from: number, to: number): void => {
    c.beginPath();
    for (let i = from; i <= to; i++) c.lineTo(line[i][0], line[i][1]);
  };
  const glow = (color: string, blur: number, dy = 0): void => {
    // Canvas shadows ignore the transform, hence the scale
    c.shadowColor = color;
    c.shadowBlur = blur * scale;
    c.shadowOffsetY = dy * scale;
  };
  const portal = (i: number, ice: boolean): void => {
    const [x, y] = line[i];
    const half = mark * 0.62;
    const spring = y + mark * 0.25 - mark * 0.62;
    c.beginPath();
    c.moveTo(x - half, y + mark * 0.25);
    c.lineTo(x - half, spring);
    c.arc(x, spring, half, Math.PI, 0);
    c.lineTo(x + half, y + mark * 0.25);
    c.closePath();
    c.fillStyle = '#0a1430';
    c.fill();
    stroke(ice ? '#8ff0ff' : '#ffc45a', 2);
  };

  for (const t of tunnels) {
    portal(t.from, t.ice);
    c.save();
    c.lineCap = 'butt';
    c.setLineDash([ribbon * 0.9, ribbon * 0.8]);
    trace(t.from, t.to);
    stroke('rgba(255, 255, 255, 0.82)', ribbon * 0.55);
    c.restore();
  }

  const paint = c.createLinearGradient(0, line[0][1], 0, line[STEPS][1]);
  paint.addColorStop(0, piste.line);
  paint.addColorStop(1, piste.deep);
  let open = 0;
  for (const until of [...tunnels.map((t) => t.from), STEPS]) {
    trace(open, until);
    c.save();
    glow('rgba(9, 30, 70, 0.6)', 4, 1.5);
    stroke('#ffffff', ribbon + 2.6);
    glow(piste.glow, 9);
    stroke(paint, ribbon);
    c.restore();
    stroke('rgba(255, 255, 255, 0.38)', ribbon * 0.22);
    open = tunnels.find((t) => t.from === until)?.to ?? STEPS;
  }
  for (const zone of track.iceZones) {
    trace(step(zone.zStart), step(zone.zEnd));
    stroke('#b8f6ff', ribbon * 0.46);
  }

  // Chevrons where the run drops away
  const average = (track.verticalDrop / track.length) * 100;
  const steepest = Math.max(...route.grade);
  const steepFrom = Math.max(average * 1.25, steepest * 0.8);
  const inTunnel = (i: number): boolean => tunnels.some((t) => i >= t.from && i <= t.to);
  for (let i = 2, previous = -9; i < STEPS - 2; i++) {
    if (route.grade[i] < steepFrom || i - previous < 4 || inTunnel(i)) continue;
    previous = i;
    const arm = ribbon * 0.34;
    c.save();
    c.translate(line[i][0], line[i][1]);
    c.rotate(Math.atan2(line[i + 1][1] - line[i - 1][1], line[i + 1][0] - line[i - 1][0]));
    c.beginPath();
    c.moveTo(-arm, -arm);
    c.lineTo(arm * 0.7, 0);
    c.lineTo(-arm, arm);
    stroke('#ffffff', 1.5);
    c.restore();
  }

  // Tunnel exits stand in front of the ribbon that leaves them
  for (const t of tunnels) portal(t.to, t.ice);

  // Jumps: a gold kicker and the flight over it
  for (const jump of track.jumps) {
    const i = step(jump.zPeak);
    const [x, y] = line[i];
    const way = line[Math.min(STEPS, i + 5)][0] >= x ? 1 : -1;
    shape(GOLD, x - way * mark * 0.6, y + 1, x + way * mark * 0.2, y + 1, x + way * mark * 0.2, y - mark * 0.45);
    stroke('#ffffff', 1.2);
    c.beginPath();
    c.moveTo(x + way * mark * 0.25, y - mark * 0.55);
    c.quadraticCurveTo(x + way * mark * 0.8, y - mark * 1.4, x + way * mark * 1.35, y - mark * 0.35);
    stroke('rgba(10, 32, 78, 0.6)', 3.4);
    stroke(GOLD, 1.8);
  }

  // Loops: a golden ring standing on the run
  for (const loop of track.loops ?? []) {
    const [x, y] = line[step(loop.zEntry)];
    c.save();
    glow('#ffd65d', 10);
    c.beginPath();
    c.ellipse(x, y - mark, mark * 0.82, mark, 0, 0, Math.PI * 2);
    stroke('rgba(10, 32, 78, 0.6)', 5.4);
    stroke(GOLD, 3.4);
    c.restore();
    stroke('#fff8da', 1);
  }

  // Start flag
  const [startX, startY] = line[0];
  c.beginPath();
  c.arc(startX, startY, ribbon * 0.75, 0, Math.PI * 2);
  c.fillStyle = '#ffffff';
  c.fill();
  stroke(piste.line, 2);
  c.beginPath();
  c.moveTo(startX, startY);
  c.lineTo(startX, startY - mark * 1.9);
  stroke('#ffffff', 3);
  stroke(NAVY, 1.4);
  c.save();
  glow(piste.glow, 7);
  shape(piste.line, startX, startY - mark * 1.9, startX + mark * 1.2, startY - mark * 1.5, startX, startY - mark * 1.1);
  c.restore();
  stroke('#ffffff', 1.2);

  // Finish arch
  const [endX, endY] = line[STEPS];
  const post = mark * 1.1;
  const beam = endY - mark * 1.3;
  c.save();
  glow(GOLD, 10);
  c.beginPath();
  c.moveTo(endX - post, endY + 2);
  c.lineTo(endX - post, beam);
  c.lineTo(endX + post, beam);
  c.lineTo(endX + post, endY + 2);
  stroke(NAVY, 4.4);
  c.restore();
  stroke('#ffffff', 2);
  const square = (2 * post) / 8;
  for (let i = 0; i < 16; i++) {
    c.fillStyle = (i + (i >> 3)) % 2 ? NAVY : '#ffffff';
    c.fillRect(endX - post + (i % 8) * square, beam - square + (i >> 3) * square, square, square);
  }
  c.beginPath();
  c.rect(endX - post, beam - square, 2 * post, 2 * square);
  stroke(GOLD, 1.2);

  // Weather in front of the model
  c.fillStyle = 'rgba(255, 255, 255, 0.78)';
  c.strokeStyle = 'rgba(255, 255, 255, 0.42)';
  for (let i = 0; i < mood.flakes; i++) {
    const x = random() * W;
    const y = random() * H;
    const size = mix(0.5, 1.7, random() ** 2);
    c.beginPath();
    if (track.defaultWeather === 'blizzard') {
      c.lineWidth = size * 0.7;
      c.moveTo(x, y);
      c.lineTo(x + size * 9, y + size * 3);
      c.stroke();
    } else {
      c.arc(x, y, size, 0, Math.PI * 2);
      c.fill();
    }
  }

  // ---- Elevation profile along the bottom edge, start on the left ----
  const veil = c.createLinearGradient(0, H - strip - 14, 0, H);
  veil.addColorStop(0, 'rgba(6, 18, 48, 0)');
  veil.addColorStop(0.42, 'rgba(6, 18, 48, 0.74)');
  veil.addColorStop(1, 'rgba(6, 18, 48, 0.92)');
  c.fillStyle = veil;
  c.fillRect(0, H - strip - 14, W, strip + 14);
  const profile = (i: number): Point => [mix(12, W - 12, i / STEPS), mix(H - 7, H - strip + 15, route.e[i])];
  const follow = (from: number, to: number): void => {
    c.beginPath();
    for (let i = from; i <= to; i++) c.lineTo(...profile(i));
  };
  follow(0, STEPS);
  c.lineTo(W - 12, H);
  c.lineTo(12, H);
  c.closePath();
  const wash = c.createLinearGradient(0, H - strip + 15, 0, H);
  wash.addColorStop(0, piste.glow);
  wash.addColorStop(1, piste.deep);
  c.save();
  c.globalAlpha = 0.42;
  c.fillStyle = wash;
  c.fill();
  c.restore();
  follow(0, STEPS);
  stroke('#ffffff', 1.8);
  for (let i = 0; i < STEPS; i++) {
    if (route.grade[i] < steepFrom) continue;
    follow(i, i + 1);
    stroke(GOLD, 2.8);
  }

  const label = (text: string, x: number, align: CanvasTextAlign, font: string): void => {
    c.font = `${font} Manrope, -apple-system, "Segoe UI", sans-serif`;
    c.textAlign = align;
    c.fillText(text, x, H - strip + 7);
  };
  c.save();
  glow('rgba(4, 14, 40, 0.95)', 4);
  c.fillStyle = '#ffffff';
  label(`↓ ${track.verticalDrop}${NBSP}м`, 12, 'left', '800 13px');
  label(`ср. ${Math.round(average)}% · макс. ${Math.round(steepest)}%`, W - 12, 'right', '700 11px');
  c.restore();
}

/** The last cover of every track. A stage of another size, after a rotation for example, replaces it. */
const cache = new Map<TrackId, { size: string; url: string }>();

/** Cover for a stage of `width` × `height` CSS pixels, as a data URL. */
export function trackCover(track: TrackDefinition, width: number, height: number): string {
  const size = `${width}x${height}`;
  const ready = cache.get(track.id);
  if (ready?.size === size) return ready.url;

  const scale = Math.min(Math.max(1, window.devicePixelRatio || 1), 2, Math.max(1, 960 / width));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const c = canvas.getContext('2d');
  if (!c) return '';
  c.scale(scale, scale);
  paintCover(c, track, width, height, scale);
  const url = canvas.toDataURL('image/jpeg', 0.9);
  cache.set(track.id, { size, url });
  return url;
}
