import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Vec3 } from '../core/Contracts';

/**
 * Грумм — our own fir-forest elf, the grumbling but kind neighbour who loves snowball fights.
 * Spruce-green plush with a pale heart-shaped face, freckles, round ears and fir-needle brows, dressed in
 * a belted red velvet coat, a drooping hat with a fir sprig and curled suede boots with bells.
 *
 * Local frame: feet on y = 0, facing +Z, his left side is +X.
 * Consumer owns `root` position / rotation.y / scale; all animation happens on inner pivots.
 *
 * Every part is skinned from a surface function, and the details (eyes, brows, smile, trims) take their places
 * from that same function, so nothing floats off the body or sinks into it. Geometry, textures and materials
 * are built once per page and shared by every instance.
 */

export type FriendlyGrinchMode = 'sit_sofa' | 'slope_ambush' | 'yard_snowball';

export interface FriendlyGrinchUpdateOpts {
  /** World-space position Grinch looks at / reacts to (Rudolf). */
  playerPos?: Vec3;
  /** 0 = idle. 0→RELEASE_PHASE wind-up (snowball visible), then throw and follow-through up to 1. */
  throwPhase?: number;
  /** True while Грумм holds a freshly packed snowball visibly raised and aims before throwing. */
  holdingSnowball?: boolean;
  /** Seconds left of the dizzy flail/giggle wobble after being hit by a snowball. */
  hitReactTimer?: number;
  /** 0..1 belly-laugh intensity (after a throw). */
  laugh?: number;
  /** -1..1 lateral movement (his local X) for sidestep lean; yard mode. */
  sidestep?: number;
  /** Signed local velocity as a fraction of maximum yard speed. */
  moveForward?: number;
  moveRight?: number;
  /**
   * Normalized ground speed for callers without local velocity.
   * In 'slope_ambush' its presence means he is riding skis or a snowboard, so he takes an athletic stance.
   */
  energy?: number;
  /** Force a cheerful right-paw wave (standing modes). */
  wave?: boolean;
  /**
   * Height of the sofa seat top above root y for 'sit_sofa' (default 0.55).
   * Below 0.45 it is a sled or a saucer: he sits on the deck itself with his legs stretched out.
   */
  seatHeight?: number;
}

const HIP_Y = 0.64;
const THIGH = 0.30;
const SHIN = 0.31;
const SOLE_DEPTH = 0.036;
const UPPER_ARM = 0.31;
const FOREARM = 0.27;
const WAVE_RADIUS = 3.2;
const FOOT_SPLAY = 0.48;
const LOW_SEAT = 0.45;
const BALL_RADIUS = 0.138;
/** Eyelid tilt around the eye centres, rad. Shut, the upper lids meet the fixed lower ones. */
const LIDS_OPEN = -0.7;
const LIDS_SHUT = 0.6;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const seg = (p: number, a: number, b: number) => {
  const t = clamp((p - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

// ---------------------------------------------------------------------------------------
// Sculpting brushes
// ---------------------------------------------------------------------------------------

const TAU = Math.PI * 2;
const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Y = new THREE.Vector3(0, 1, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);
/** One repeat of the fur and velvet textures, m */
const TILE = 0.16;

/** Paints one vertex from its position and (u, v) */
type Tint = (out: THREE.Color, p: THREE.Vector3, u: number, v: number) => void;
/** x, y, z and radius of one control point of a tube */
type Knot = readonly [number, number, number, number];
type Table = readonly (readonly number[])[];

const even = (n: number): number[] => Array.from({ length: n + 1 }, (_, i) => i / n);
const ring = (n: number, at: (a: number) => Knot): Knot[] =>
  Array.from({ length: n }, (_, i) => at((i / n) * TAU));
const knot = (p: THREE.Vector3, r: number): Knot => [p.x, p.y, p.z, r];

/** Catmull-Rom through column `k` of a table: t = 0..1 from the first row to the last, or once round a loop. */
function sample(rows: Table, k: number, t: number, loop = false): number {
  const n = rows.length;
  const f = clamp(t, 0, 1) * (loop ? n : n - 1);
  const i = Math.min(Math.floor(f), loop ? n - 1 : n - 2);
  const w = f - i;
  const at = (j: number): number => {
    if (loop) return rows[(j + n) % n][k];
    if (j < 0) return 2 * rows[0][k] - rows[1][k];
    if (j >= n) return 2 * rows[n - 1][k] - rows[n - 2][k];
    return rows[j][k];
  };
  const a = at(i - 1);
  const b = at(i);
  const c = at(i + 1);
  const d = at(i + 2);
  return b + 0.5 * w * (c - a + w * (2 * a - 5 * b + 4 * c - d + w * (3 * (b - c) + d - a)));
}

/** Gives vertices standing on the same spot one common normal, so poles and wrap-around seams stay invisible. */
function shareNormals(geo: THREE.BufferGeometry): void {
  const p = geo.attributes.position;
  const n = geo.attributes.normal;
  const sums = new Map<string, THREE.Vector3>();
  const sumAt = (i: number): THREE.Vector3 => {
    const key = [p.getX(i), p.getY(i), p.getZ(i)].map((c) => Math.round(c * 1e5)).join();
    let sum = sums.get(key);
    if (!sum) {
      sum = new THREE.Vector3();
      sums.set(key, sum);
    }
    return sum;
  };
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) sumAt(i).add(v.fromBufferAttribute(n, i));
  for (let i = 0; i < p.count; i++) {
    v.copy(sumAt(i)).normalize();
    n.setXYZ(i, v.x, v.y, v.z);
  }
}

/**
 * Skins a (u, v) → point function over a grid of u and v lines. Faces are turned away from `inside`
 * (the middle of the part by default), and the texture repeats evenly whatever the size of the part.
 */
function skin(
  us: readonly number[],
  vs: readonly number[],
  at: (u: number, v: number, out: THREE.Vector3) => void,
  tint: Tint,
  inside?: THREE.Vector3,
): THREE.BufferGeometry {
  const cols = us.length;
  const pts: THREE.Vector3[] = [];
  const colors: number[] = [];
  const color = new THREE.Color();
  for (const v of vs) {
    for (const u of us) {
      const p = new THREE.Vector3();
      at(u, v, p);
      tint(color, p, u, v);
      pts.push(p);
      colors.push(color.r, color.g, color.b);
    }
  }

  const index: number[] = [];
  const tri = (a: number, b: number, c: number) => {
    // At a pole one triangle of each pair has no area
    const gap = Math.min(
      pts[a].distanceToSquared(pts[b]),
      pts[b].distanceToSquared(pts[c]),
      pts[c].distanceToSquared(pts[a]),
    );
    if (gap > 1e-12) index.push(a, b, c);
  };
  for (let j = 0; j < vs.length - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      const a = j * cols + i;
      tri(a, a + 1, a + cols + 1);
      tri(a, a + cols + 1, a + cols);
    }
  }

  const core = inside ?? pts.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(pts.length);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  let volume = 0;
  for (let i = 0; i < index.length; i += 3) {
    a.subVectors(pts[index[i]], core);
    b.subVectors(pts[index[i + 1]], core);
    c.subVectors(pts[index[i + 2]], core);
    volume += a.cross(b).dot(c);
  }
  if (volume < 0) index.reverse();

  const repeats = (from: number, step: number, count: number) => {
    let length = 0;
    for (let i = 1; i < count; i++) length += pts[from + i * step].distanceTo(pts[from + (i - 1) * step]);
    return Math.max(1, Math.round(length / TILE));
  };
  const ru = repeats((vs.length >> 1) * cols, 1, cols);
  const rv = repeats(cols >> 1, cols, vs.length);
  const uv: number[] = [];
  for (const v of vs) for (const u of us) uv.push(u * ru, v * rv);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts.flatMap((p) => [p.x, p.y, p.z]), 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  shareNormals(geo);
  return geo;
}

interface LoftOpts {
  tint: Tint;
  /** Reference direction for the cross-section. Must not run along the path. */
  up?: THREE.Vector3;
  /** Cross-section half-axes in radii: across `up`, then along it */
  squash?: readonly [number, number];
  loop?: boolean;
  /** Radius multiplier at (angle, along), both 0..1 */
  swell?: (a: number, t: number) => number;
  /** Nothing reaches below this height: flat soles */
  floor?: number;
}

/** A tapered tube through three or more knots: limbs, fingers, locks of fur, trims, the hat. */
function loft(knots: readonly Knot[], nu: number, nv: number, o: LoftOpts): THREE.BufferGeometry {
  const { up = AXIS_Y, squash = [1, 1], loop = false, floor = -Infinity } = o;
  const path = new THREE.CatmullRomCurve3(knots.map(([x, y, z]) => new THREE.Vector3(x, y, z)), loop);
  const along = new THREE.Vector3();
  const side = new THREE.Vector3();
  const rise = new THREE.Vector3();
  return skin(even(nu), even(nv), (u, v, out) => {
    const a = (u % 1) * TAU;
    const t = loop ? v % 1 : v;
    path.getTangent(t, along);
    side.crossVectors(along, up).normalize();
    rise.crossVectors(side, along);
    const r = Math.max(0, sample(knots, 3, t, loop)) * (o.swell?.(u % 1, t) ?? 1);
    path.getPoint(t, out)
      .addScaledVector(side, Math.cos(a) * r * squash[0])
      .addScaledVector(rise, Math.sin(a) * r * squash[1]);
    out.y = Math.max(out.y, floor);
  }, o.tint);
}

function blob(
  p: THREE.Vector3,
  [rx, ry, rz]: readonly [number, number, number],
  nu: number,
  nv: number,
  tint: Tint,
  swell?: (a: number, t: number) => number,
): THREE.BufferGeometry {
  return skin(even(nu), even(nv), (u, v, out) => {
    const a = (u % 1) * TAU;
    const b = v * Math.PI;
    const s = 1 + ((swell?.(u % 1, v) ?? 1) - 1) * Math.sin(b);
    out.set(rx * s * Math.sin(b) * Math.sin(a), ry * s * Math.cos(b), rz * s * Math.sin(b) * Math.cos(a)).add(p);
  }, tint);
}

/** A flat dot lying on a surface with the given normal */
function dot(p: THREE.Vector3, normal: THREE.Vector3, r: number, sides: number, tint: Tint): THREE.BufferGeometry {
  return skin(even(sides), [0, 1], (u, v, out) => {
    out.set(r * v * Math.sin((u % 1) * TAU), r * v * Math.cos((u % 1) * TAU), 0);
  }, tint, new THREE.Vector3(0, 0, -1))
    .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(AXIS_Z, normal))
    .translate(p.x, p.y, p.z);
}

/** Soft irregular lumps for fluffy trims. Whole numbers keep them seamless. */
const puffs = (n: number, depth: number, seed: number) => (a: number, t: number) =>
  1 + depth * (0.6 * Math.sin(TAU * (n * t + a) + seed) + 0.4 * Math.sin(TAU * ((n + 4) * t - 2 * a) + 2.3 * seed));

// ---------------------------------------------------------------------------------------
// Palette
// ---------------------------------------------------------------------------------------

const FUR = new THREE.Color(0x5fae44);
const FUR_DEEP = new THREE.Color(0x2c6a2c);
const FUR_LIME = new THREE.Color(0xa2da58);
const MINT = new THREE.Color(0xe6f5cb);
const BROW = new THREE.Color(0x2b4217);
const BROW_TIP = new THREE.Color(0x4c6d25);
const RED = new THREE.Color(0xc4262f);
const RED_DEEP = new THREE.Color(0x73111c);
const FLUFF = new THREE.Color(0xfffaf1);
const FLUFF_SHADE = new THREE.Color(0xc3cbda);
const SUEDE = new THREE.Color(0x8a5632);
const SUEDE_DEEP = new THREE.Color(0x4b2b19);
const LEATHER = new THREE.Color(0x2c1c16);
const SOLE = new THREE.Color(0x241914);
const NOSE = new THREE.Color(0x3c2421);
const INK = new THREE.Color(0x120b0a);
const SMILE = new THREE.Color(0x5e2622);
const MOUTH = new THREE.Color(0x4a1218);
const TONGUE = new THREE.Color(0xe5757f);
const BERRY = new THREE.Color(0xd81f2e);
const COCOA = new THREE.Color(0x5a3018);
const WHITE = new THREE.Color(0xffffff);

const flat = (c: THREE.Color): Tint => (out) => out.copy(c);
const fade = (from: THREE.Color, to: THREE.Color, a = 0, b = 1): Tint =>
  (out, _p, _u, v) => out.lerpColors(from, to, seg(v, a, b));
/** Plush is never one flat colour: slow patches a few centimetres across */
const patchy = (out: THREE.Color, p: THREE.Vector3) =>
  out.multiplyScalar(1 + 0.07 * Math.sin(p.x * 47 + p.y * 31) * Math.sin(p.z * 43 - p.y * 37));
/** White faux fur, bluish underneath. On a loop u = 0.25 points up. */
const fluff: Tint = (c, p, u) => {
  c.lerpColors(FLUFF, FLUFF_SHADE, 0.5 - 0.5 * Math.sin(u * TAU));
  patchy(c, p);
};

/** A soft curved lock of fur: rooted in the body, plump in the middle, lighter at the tip */
const lock = (knots: readonly Knot[], up: THREE.Vector3, from: THREE.Color, to: THREE.Color, thickness = 0.55) =>
  loft(knots, 5, knots.length - 1, { tint: fade(from, to, 0.3, 1), up, squash: [1, thickness] });

// ---------------------------------------------------------------------------------------
// Head
// ---------------------------------------------------------------------------------------

/** Directions the head is skinned along, degrees: dense across the face, sparse at the back and under the hat */
const FACE_COLUMNS = [0, 7, 14, 21, 28, 35, 43, 52, 62, 74, 88, 104, 122, 140, 160, 180];
const FACE_ROWS = [0, 22, 40, 52, 60, 68, 76, 84, 92, 100, 108, 116, 124, 133, 143, 155, 168, 180];
const HEAD_MID = 0.2;
const EYE = new THREE.Vector3(0.08, 0.262, 0.112);
const EYE_R = 0.064;
/** How far round the eyeball the iris texture reaches, rad */
const EYE_REACH = 1.4;
const SMILE_W = 0.15;
const MOUTH_W = 0.105;

/** Distance to an ellipsoid, close enough for blending */
function oval(
  x: number, y: number, z: number, cx: number, cy: number, cz: number, rx: number, ry: number, rz: number,
): number {
  const a = (x - cx) / rx;
  const b = (y - cy) / ry;
  const c = (z - cz) / rz;
  const k = Math.hypot(a, b, c);
  return (k * (k - 1)) / Math.max(1e-6, Math.hypot(a / rx, b / ry, c / rz));
}

/** Union of two volumes with a fillet about `k` wide */
function melt(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/** The whole head as one blended volume: negative inside, zero on the skin */
function headField(x: number, y: number, z: number): number {
  const ax = Math.abs(x);
  let d = oval(ax, y, z, 0, 0.3, -0.01, 0.18, 0.18, 0.178);                        // cranium, tapering into the hat
  d = melt(d, oval(ax, y, z, 0, 0.15, 0, 0.225, 0.15, 0.18), 0.08);                // jowls
  d = melt(d, oval(ax, y, z, 0.15, 0.14, 0.055, 0.118, 0.098, 0.112), 0.06);       // cheeks
  d = melt(d, oval(ax, y, z, 0, 0.342, 0.105, 0.13, 0.036, 0.062), 0.04);          // brow ridge
  d = -melt(-d, Math.hypot(ax - 0.084, y - 0.265, z - 0.205) - 0.085, 0.03);       // hollowed eye sockets
  d = melt(d, oval(ax, y, z, 0, 0.262, 0.14, 0.026, 0.062, 0.05), 0.03);           // bridge of the nose
  d = melt(d, oval(ax, y, z, 0, 0.15, 0.12, 0.12, 0.078, 0.1), 0.05);              // muzzle
  return melt(d, oval(ax, y, z, 0, 0.05, 0.09, 0.085, 0.052, 0.078), 0.03);        // chin
}

/** Distance from a point inside the head to its skin along a unit direction */
function reach(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): number {
  const outside = (r: number) => headField(ox + dx * r, oy + dy * r, oz + dz * r) > 0;
  let near = 0.6;
  while (near > 0 && outside(near)) near -= 0.02;
  let far = near + 0.02;
  for (let i = 0; i < 14; i++) {
    const r = (near + far) / 2;
    if (outside(r)) far = r;
    else near = r;
  }
  return (near + far) / 2;
}

/** Point on the front of the face at (x, y), lifted off the skin along its normal */
function onFace(x: number, y: number, lift: number, normal = new THREE.Vector3()): THREE.Vector3 {
  const p = new THREE.Vector3(x, y, reach(x, y, 0, 0, 0, 1));
  const e = 0.002;
  normal.set(
    headField(p.x + e, p.y, p.z) - headField(p.x - e, p.y, p.z),
    headField(p.x, p.y + e, p.z) - headField(p.x, p.y - e, p.z),
    headField(p.x, p.y, p.z + e) - headField(p.x, p.y, p.z - e),
  ).normalize();
  return p.addScaledVector(normal, lift);
}

/** The grin runs along the fold between muzzle and chin and climbs into the cheeks, a touch higher on his left. */
const smileY = (x: number) => 0.084 + 0.078 * Math.abs(x / SMILE_W) ** 1.9 + 0.045 * x;

/** Point on the hat line: it sits lower at the back of the head. */
function onHatLine(a: number, lift: number): THREE.Vector3 {
  const y = 0.405 + 0.032 * Math.cos(a);
  const r = reach(0, y, -0.012, Math.sin(a), 0, Math.cos(a)) + lift;
  return new THREE.Vector3(r * Math.sin(a), y, r * Math.cos(a) - 0.012);
}

function sculptHead() {
  const soft: THREE.BufferGeometry[] = [];
  const shiny: THREE.BufferGeometry[] = [];
  const eyes: THREE.BufferGeometry[] = [];
  const glints: THREE.BufferGeometry[] = [];
  const lids: THREE.BufferGeometry[] = [];
  const brows: THREE.BufferGeometry[] = [];

  // One continuous skin from the crown to the chin with a pale heart-shaped face
  const columns = [...FACE_COLUMNS.slice(1).reverse().map((d) => -d), ...FACE_COLUMNS];
  soft.push(skin(
    columns.map((d) => d / 360 + 0.5),
    FACE_ROWS.map((d) => d / 180),
    (u, v, out) => {
      const a = ((u % 1) - 0.5) * TAU;
      const b = v * Math.PI;
      out.set(Math.sin(b) * Math.sin(a), Math.cos(b), Math.sin(b) * Math.cos(a));
      out.multiplyScalar(reach(0, HEAD_MID, 0, out.x, out.y, out.z));
      out.y += HEAD_MID;
    },
    (c, p) => {
      const ax = Math.abs(p.x);
      const muzzle = Math.hypot(ax / 0.175, (p.y - 0.118) / 0.105, (p.z - 0.175) / 0.13);
      const sockets = Math.hypot((ax - 0.086) / 0.09, (p.y - 0.262) / 0.088, (p.z - 0.165) / 0.085);
      c.lerpColors(MINT, FUR, seg(Math.min(muzzle, sockets), 0.72, 1.08));
      // Shade under the brim and under the chin
      c.multiplyScalar(1 - 0.4 * seg(p.y, 0.35, 0.41) - 0.3 * seg(0.07 - p.y, 0, 0.09));
      patchy(c, p);
    },
  ));

  /** Shell round an eyeball: rows of [degrees from its crown, radius], hinged on the eye centre */
  const eyelid = (degrees: readonly number[], rows: readonly (readonly [number, number])[], flip: number) =>
    skin(degrees.map((d) => d / 360), even(rows.length - 1), (u, v, out) => {
      const [deg, r] = rows[Math.round(v * (rows.length - 1))];
      const a = u * TAU;
      const b = THREE.MathUtils.degToRad(deg);
      out.set(r * Math.sin(b) * Math.sin(a), flip * r * Math.cos(b), r * Math.sin(b) * Math.cos(a));
    }, (c, _p, _u, v) => {
      // The last two rows are the rim: a dark lash line on the upper lid
      if (flip > 0 && v > 0.7) c.copy(BROW);
      else c.lerpColors(FUR, MINT, flip > 0 ? 0.3 : 0.7);
    }, new THREE.Vector3());

  for (const side of [-1, 1]) {
    // Round ears, hollow in front, tucked under the brim
    soft.push(skin(
      even(9),
      [0, 38, 66, 95, 135, 180].map((d) => d / 180),
      (u, v, out) => {
        const a = (u % 1) * TAU;
        const b = v * Math.PI;
        const cup = Math.max(0, 1 - v / 0.37);
        out.set(
          0.066 * Math.sin(b) * Math.sin(a),
          0.068 * Math.sin(b) * Math.cos(a),
          0.032 * (Math.cos(b) - 1.1 * cup),
        );
      },
      (c, p, _u, v) => {
        c.lerpColors(MINT, FUR, seg(v, 0.2, 0.36));
        patchy(c, p);
      },
    ).rotateY(side * 0.5).translate(side * 0.214, 0.3, -0.018));

    // Fluffy cheeks: three locks that leave the skin and curl down
    ([[0.19, 0.02], [0.14, 0.03], [0.09, 0.02]] as const).forEach(([y, z], i) => {
      const x = reach(0, y, z, side, 0, 0);
      const at = (dx: number, dy: number, dz: number, r: number): Knot => [side * (x + dx), y + dy, z + dz, r];
      soft.push(lock([
        at(-0.03, 0.004, 0, 0.026),
        at(0.016, -0.004, -0.004, 0.03 - i * 0.003),
        at(0.044, -0.026, -0.01, 0.019),
        at(0.058, -0.056, -0.014, 0),
      ], AXIS_Z, FUR, FUR_LIME));
    });

    // Freckles
    for (const [x, y] of [[0.08, 0.15], [0.104, 0.166], [0.116, 0.151]]) {
      const normal = new THREE.Vector3();
      soft.push(dot(onFace(side * x, y, 0.0015, normal), normal, 0.0052, 5, flat(FUR_DEEP)));
    }

    // Eyeball with the iris texture unrolled outward from the pupil
    const eyeball = skin(even(10), even(4), (u, v, out) => {
      const a = (u % 1) * TAU;
      const b = v * EYE_REACH;
      out.set(Math.sin(b) * Math.sin(a), Math.sin(b) * Math.cos(a), Math.cos(b)).multiplyScalar(EYE_R);
    }, flat(WHITE), new THREE.Vector3());
    const p = eyeball.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const r = Math.acos(clamp(p.getZ(i) / EYE_R, -1, 1)) / EYE_REACH / 2;
      const a = Math.atan2(p.getX(i), p.getY(i));
      eyeball.attributes.uv.setXY(i, 0.5 + r * Math.sin(a), 0.5 + r * Math.cos(a));
    }
    // Turned in a little: he looks at whoever stands in front of him
    eyes.push(eyeball.rotateY(side * -0.03).translate(side * EYE.x, EYE.y, EYE.z));

    // Catchlights: the same window in both eyes
    for (const [x, y, r] of [[0.24, 0.34, 0.0105], [-0.28, -0.26, 0.0055]]) {
      const dir = new THREE.Vector3(x, y, 0.92).normalize();
      const at = dir.clone().multiplyScalar(EYE_R + 0.0012);
      glints.push(dot(at.add(new THREE.Vector3(side * EYE.x, EYE.y, EYE.z)), dir, r, 6, flat(WHITE)));
    }

    // Both upper lids hinge on one line through the eye centres, so they share a pivot. The lower ones never move.
    lids.push(eyelid(
      [-180, -90, -60, -36, -12, 12, 36, 60, 90, 180],
      [[0, 0.0685], [32, 0.0685], [60, 0.0685], [83, 0.0685], [87, 0.072], [93, 0.0645]],
      1,
    ).translate(side * EYE.x, 0, 0));
    soft.push(eyelid(
      [-100, -66, -33, 0, 33, 66, 100],
      [[40, 0.0685], [64, 0.0685], [86, 0.069], [94, 0.0645]],
      -1,
    ).rotateX(0.7).translate(side * EYE.x, EYE.y, EYE.z));

    // Bushy brows rooted in the brow ridge, forked at the outer end like a fir twig
    const browKnot = (x: number, y: number, lift: number, r: number) => knot(onFace(side * x, y, lift), r);
    brows.push(
      loft([
        browKnot(0.012, 0.324, 0.002, 0),
        browKnot(0.03, 0.338, 0.004, 0.014),
        browKnot(0.068, 0.356, 0.005, 0.019),
        browKnot(0.106, 0.359, 0.005, 0.017),
        browKnot(0.14, 0.345, 0.004, 0.011),
        browKnot(0.166, 0.322, 0.004, 0),
      ], 5, 5, { tint: fade(BROW, BROW_TIP, 0.5, 1), squash: [0.75, 1] }),
      lock([
        browKnot(0.106, 0.35, 0.002, 0.01),
        browKnot(0.134, 0.334, 0.005, 0.0115),
        browKnot(0.152, 0.318, 0.005, 0.008),
        browKnot(0.163, 0.302, 0.004, 0),
      ], AXIS_Y, BROW, BROW_TIP, 0.8),
    );
  }

  // Button nose, wider on top, with two nostrils
  const nose = onFace(0, 0.196, 0.01);
  shiny.push(blob(nose, [0.036, 0.027, 0.025], 10, 6, flat(NOSE), (_a, t) => 1 + 0.2 * Math.cos(Math.PI * t)));
  for (const side of [-1, 1]) {
    const at = nose.clone().add(new THREE.Vector3(side * 0.0145, -0.012, 0.0175));
    shiny.push(blob(at, [0.0065, 0.0045, 0.005], 5, 3, flat(INK)));
  }

  shiny.push(loft(even(8).map((t) => {
    const x = mix(-SMILE_W, SMILE_W, t);
    return knot(onFace(x, smileY(x), 0.001), 0.0072 * (1 - 0.6 * (x / SMILE_W) ** 2));
  }), 4, 14, { tint: flat(SMILE) }));

  // Laughing mouth. It is modelled open, and the morph target folds it back up into the line of the grin.
  const mouthAt = (u: number, v: number, open: number) => {
    const x = mix(-MOUTH_W, MOUTH_W, u);
    const gape = open * Math.sqrt(Math.max(0, 1 - (x / MOUTH_W) ** 2));
    return onFace(x, smileY(x) - 0.062 * v * gape, 0.003 + 0.006 * Math.sin(Math.PI * v) * gape);
  };
  const mouthCols = even(12);
  const mouthRows = [0, 0.35, 0.7, 1];
  const mouth = skin(mouthCols, mouthRows, (u, v, out) => out.copy(mouthAt(u, v, 1)), (c, _p, u, v) => {
    c.lerpColors(MOUTH, TONGUE, seg(v, 0.4, 0.75) * (1 - seg(Math.abs(u - 0.5), 0.2, 0.36)));
  }, new THREE.Vector3(0, 0.1, 0));
  const shut = mouthRows.flatMap((v, j) => mouthCols.flatMap((u, i) => {
    const p = mouthAt(u, v, 0).sub(new THREE.Vector3().fromBufferAttribute(mouth.attributes.position, j * mouthCols.length + i));
    return [p.x, p.y, p.z];
  }));
  mouth.morphAttributes.position = [new THREE.Float32BufferAttribute(shut, 3)];
  mouth.morphTargetsRelative = true;

  // Hat: plush brim on the hat line, a crown that leans over his right side, a tail that swings from its end
  soft.push(loft(ring(12, (a) => knot(onHatLine(a, 0.016), 0.045)), 6, 20, {
    tint: fluff, loop: true, swell: puffs(8, 0.13, 0.7),
  }));
  const crown = loft([
    [0, 0.392, -0.022, 0.158],
    [0.004, 0.455, -0.036, 0.147],
    [0.004, 0.52, -0.05, 0.118],
    [-0.022, 0.582, -0.06, 0.087],
    [-0.072, 0.622, -0.06, 0.067],
    [-0.128, 0.618, -0.05, 0.058],
    [-0.165, 0.604, -0.044, 0.041],
    [-0.181, 0.597, -0.041, 0],
  ], 14, 7, {
    tint: (c, p) => c.lerpColors(RED, RED_DEEP, 0.6 * (1 - seg(p.y, 0.43, 0.5))),
    up: AXIS_Z,
    swell: (a, t) => 1 + 0.035 * Math.sin(TAU * 3 * a + 5 * t) * seg(t, 0.1, 0.45),
  });
  const tail = loft([
    [0.054, 0.01, -0.002, 0],
    [0.038, 0.006, -0.001, 0.042],
    [0, 0, 0, 0.058],
    [-0.056, -0.024, 0.004, 0.051],
    [-0.106, -0.068, 0.007, 0.042],
    [-0.143, -0.124, 0.009, 0.033],
    [-0.166, -0.172, 0.01, 0.026],
  ], 9, 6, { tint: flat(RED), up: AXIS_Z });
  const pom = blob(new THREE.Vector3(-0.178, -0.198, 0.01), [0.061, 0.06, 0.061], 10, 7, (c, p, _u, v) => {
    c.lerpColors(FLUFF, FLUFF_SHADE, seg(v, 0.35, 1));
    patchy(c, p);
  }, puffs(2, 0.12, 1.4));

  // Fir sprig with two berries on his left temple
  const a = 0.7;
  const root = onHatLine(a, 0.052);
  const out = new THREE.Vector3(Math.sin(a), 0, Math.cos(a));
  const across = new THREE.Vector3().crossVectors(AXIS_Y, out);
  for (const angle of [-0.5, 0.25, 0.95, 1.65, 2.4, 3.3]) {
    const along = (d: number, lift: number) => root.clone()
      .addScaledVector(across, Math.cos(angle) * d)
      .addScaledVector(AXIS_Y, Math.sin(angle) * d)
      .addScaledVector(out, lift);
    soft.push(loft([knot(along(0.004, 0), 0.005), knot(along(0.038, 0.008), 0.0105), knot(along(0.078, 0.004), 0)], 4, 2, {
      tint: fade(FUR_DEEP, FUR), up: out, squash: [1, 0.45],
    }));
  }
  for (const side of [-1, 1]) {
    const at = root.clone().addScaledVector(out, 0.012).addScaledVector(across, side * 0.012);
    shiny.push(blob(at, [0.0135, 0.0135, 0.0135], 5, 3, flat(BERRY)));
  }

  return {
    headSoft: mergeGeometries(soft),
    headShiny: mergeGeometries(shiny),
    eyes: mergeGeometries(eyes),
    glints: mergeGeometries(glints),
    lids: mergeGeometries(lids),
    brows: mergeGeometries(brows),
    mouth,
    crown,
    tail,
    pom,
  };
}

// ---------------------------------------------------------------------------------------
// Coat and haunches
// ---------------------------------------------------------------------------------------

const COAT_HEM = 0.04;
const COAT_NECK = 0.82;
/** Half-width, half-depth and forward shift of the coat, every 78 mm from hem to neck */
const COAT: Table = [
  [0.286, 0.258, 0.004],
  [0.267, 0.243, 0.007],
  [0.243, 0.224, 0.010],
  [0.219, 0.204, 0.012],
  [0.213, 0.198, 0.013],
  [0.214, 0.194, 0.012],
  [0.210, 0.184, 0.008],
  [0.202, 0.170, 0.003],
  [0.188, 0.152, -0.002],
  [0.156, 0.124, -0.005],
  [0.092, 0.082, -0.002],
];
/** Height, half-width and half-depth of the furry haunches */
const HAUNCH: Table = [
  [0.09, 0.200, 0.184],
  [0.02, 0.234, 0.214],
  [-0.05, 0.232, 0.210],
  [-0.11, 0.192, 0.172],
  [-0.155, 0.112, 0.100],
  [-0.172, 0, 0],
];

/** Point on the coat at an angle from the front. Seven soft pleats open up from the belt down to the hem. */
function onCoat(a: number, y: number, lift: number): THREE.Vector3 {
  const t = (y - COAT_HEM) / (COAT_NECK - COAT_HEM);
  const pleat = 1 + 0.05 * Math.cos(7 * a) * Math.max(0, 1 - t / 0.34) ** 1.3;
  return new THREE.Vector3(
    (sample(COAT, 0, t) * pleat + lift) * Math.sin(a),
    y,
    sample(COAT, 2, t) + (sample(COAT, 1, t) * pleat + lift) * Math.cos(a),
  );
}

function sculptBody() {
  const spine = new THREE.Vector3(0, 0.4, 0);

  const coat = skin(even(28), even(10), (u, v, out) => {
    out.copy(onCoat((u % 1) * TAU, mix(COAT_HEM, COAT_NECK, v), 0));
  }, (c, p, u) => {
    const folds = 0.35 * (0.5 - 0.5 * Math.cos(7 * u * TAU)) * (1 - seg(p.y, 0.04, 0.3));
    const belt = 0.3 * (seg(p.y, 0.2, 0.27) - seg(p.y, 0.3, 0.36));
    c.lerpColors(RED, RED_DEEP, clamp(folds + belt + 0.45 * seg(p.y, 0.7, 0.8), 0, 1));
  }, spine);

  const soft = [
    // Haunches
    skin(even(16), even(HAUNCH.length - 1), (u, v, out) => {
      const a = (u % 1) * TAU;
      out.set(sample(HAUNCH, 1, v) * Math.sin(a), sample(HAUNCH, 0, v), sample(HAUNCH, 2, v) * Math.cos(a));
    }, (c, p) => {
      c.lerpColors(FUR, FUR_DEEP, clamp(0.8 * seg(p.y, -0.06, 0.05) + 0.4 * seg(-p.y, 0.1, 0.17), 0, 1));
      patchy(c, p);
    }),
    // Neck
    skin(even(10), even(2), (u, v, out) => {
      const a = (u % 1) * TAU;
      out.set(0.07 * Math.sin(a), mix(0.8, 0.975, v), 0.07 * Math.cos(a) + 0.005);
    }, fade(FUR_DEEP, FUR)),
    // Hem on the pleats, thick shawl collar dipping at the throat
    loft(ring(28, (a) => knot(onCoat(a, 0.048, -0.006), 0.046)), 5, 28, {
      tint: fluff, loop: true, swell: puffs(9, 0.13, 1),
    }),
    loft(ring(10, (a) => [
      0.126 * Math.sin(a), 0.842 - 0.022 * Math.cos(a), 0.002 + 0.106 * Math.cos(a), 0.05 + 0.006 * Math.cos(a),
    ]), 6, 16, { tint: fluff, loop: true, swell: puffs(7, 0.13, 2) }),
    // Fur placket down the front: rounded towards the middle, pressed flat under the belt. Its v is the height itself.
    skin([0, 0.5, 1], [0.8, 0.7, 0.6, 0.5, 0.42, 0.345, 0.305, 0.265, 0.18, 0.085], (u, y, out) => {
      const plump = seg(Math.abs(y - 0.305), 0.035, 0.09) * (1 - Math.abs(2 * u - 1));
      out.copy(onCoat((u - 0.5) * 0.31, y, 0.001 + 0.01 * plump));
    }, (c, p) => {
      c.copy(FLUFF);
      patchy(c, p);
    }, spine),
  ];
  // Overlapping locks of fur that hide the tops of the legs in any stride
  soft.push(...ring(8, (a) => [Math.sin(a + 0.39), 0, Math.cos(a + 0.39), 0]).map(([sx, , cz]) => lock([
    [0.205 * sx, -0.03, 0.188 * cz, 0.04],
    [0.222 * sx, -0.098, 0.203 * cz, 0.062],
    [0.204 * sx, -0.156, 0.186 * cz, 0.046],
    [0.174 * sx, -0.206, 0.158 * cz, 0],
  ], new THREE.Vector3(sx, 0, cz), FUR, FUR_LIME, 0.42)));

  const belt = skin(even(28), [0, 0.5, 1], (u, v, out) => {
    out.copy(onCoat((u % 1) * TAU, mix(0.278, 0.332, v), 0.003 + 0.011 * (1 - Math.abs(2 * v - 1))));
  }, flat(LEATHER), spine);

  // Bevelled buckle with a prong, and four domed coat buttons
  const z = onCoat(0, 0.305, 0.018).z;
  const corners = [[0.042, 0.021], [0.027, 0.036], [-0.027, 0.036], [-0.042, 0.021], [-0.042, -0.021], [-0.027, -0.036], [0.027, -0.036], [0.042, -0.021]];
  const brass = [
    loft(corners.map(([x, y]): Knot => [x, 0.305 + y, z, 0.0085]), 4, 8, { tint: flat(WHITE), up: AXIS_Z, loop: true }),
    loft([[-0.042, 0.305, z, 0.006], [-0.015, 0.305, z + 0.003, 0.006], [0.012, 0.305, z + 0.001, 0]], 4, 2, { tint: flat(WHITE), up: AXIS_Z }),
    ...[0.17, 0.46, 0.57, 0.68].map((y) => {
      const p = onCoat(0, y, 0.012);
      return skin(even(6), [0, 0.5, 1], (u, v, out) => {
        const a = (u % 1) * TAU;
        const b = v * Math.PI * 0.5;
        out.set(0.0155 * Math.sin(b) * Math.sin(a), 0.0155 * Math.sin(b) * Math.cos(a), 0.009 * Math.cos(b)).add(p);
      }, flat(WHITE), new THREE.Vector3(0, y, 0));
    }),
  ];

  return { coat, bodySoft: mergeGeometries(soft), belt, bodyBrass: mergeGeometries(brass) };
}

// ---------------------------------------------------------------------------------------
// Limbs
// ---------------------------------------------------------------------------------------

/** Rings of the boot sole: height and size */
const SOLE_RINGS = [[-0.014, 0.93], [-0.018, 1.06], [-SOLE_DEPTH, 1.04], [-SOLE_DEPTH, 0]] as const;

function sculptLimbs() {
  /** Rows of [height, radius] down a limb. Both bones end in a ball on the joint, so a bent joint never opens. */
  const limb = (rows: readonly (readonly [number, number])[], nu: number, tint: Tint) =>
    loft(rows.map(([y, r]): Knot => [0, y, 0, r]), nu, rows.length - 1, { tint, up: AXIS_Z });
  const velvet: Tint = (c, p) => c.lerpColors(RED, RED_DEEP, 0.4 * seg(-p.y, 0.2, 0.27));
  const fur: Tint = (c, p) => {
    c.copy(FUR);
    patchy(c, p);
  };

  /** Palm towards the midline, thumb forward. `curl` is how far the fingertips bend into the palm. */
  const hand = (side: number, curl: number) => {
    const m = -side;
    const palm: Tint = (c, p) => {
      c.lerpColors(FUR, FUR_LIME, seg(-p.y, 0.02, 0.1));
      patchy(c, p);
    };
    const parts = [
      loft(ring(8, (a) => [0.05 * Math.sin(a), 0.01, 0.05 * Math.cos(a), 0.034]), 5, 9, {
        tint: fluff, loop: true, swell: puffs(4, 0.12, 2),
      }),
      loft([
        [0, 0.03, 0, 0.026], [0, -0.015, 0, 0.031], [0, -0.06, 0.001, 0.043], [0, -0.098, 0.002, 0.042], [0, -0.122, 0.002, 0],
      ], 8, 4, { tint: palm, up: AXIS_Z, squash: [0.62, 1] }),
      loft([
        [m * 0.002, -0.03, 0.026, 0.018], [m * 0.012, -0.058, 0.054, 0.0175], [m * 0.024, -0.088, 0.068, 0.0145], [m * 0.034, -0.108, 0.066, 0],
      ], 5, 3, { tint: palm, up: AXIS_X }),
    ];
    // Root and tip of each finger across the palm, and its length
    for (const [z0, z1, length] of [[0.031, 0.054, 0.07], [0.0105, 0.019, 0.08], [-0.0105, -0.017, 0.074], [-0.03, -0.05, 0.058]]) {
      parts.push(loft([
        [0, -0.088, z0, 0.015],
        [m * curl * 0.25, -0.098 - length * 0.45, mix(z0, z1, 0.5), 0.0145],
        [m * curl * 0.62, -0.098 - length * 0.85, mix(z0, z1, 0.88), 0.0125],
        [m * curl, -0.098 - length * 1.02, z1, 0],
      ], 5, 3, { tint: palm, up: AXIS_Z }));
    }
    return mergeGeometries(parts);
  };

  const cuff = loft(ring(8, (a) => [0.052 * Math.sin(a), -0.178, 0.052 * Math.cos(a), 0.033]), 5, 9, {
    tint: fluff, loop: true, swell: puffs(4, 0.12, 3),
  });
  // One tube from the ankle round the heel to the curled toe, on a separate lugged sole
  const boot = loft([
    [0, 0.112, -0.016, 0.052], [0, 0.07, -0.018, 0.056], [0, 0.026, -0.01, 0.064], [0, 0.004, 0.038, 0.06], [0, -0.002, 0.095, 0.056],
    [0, -0.004, 0.145, 0.048], [0, 0.006, 0.188, 0.035], [0, 0.034, 0.216, 0.022], [0, 0.064, 0.21, 0.013], [0, 0.076, 0.192, 0],
  ], 9, 9, {
    tint: (c, p) => c.lerpColors(SUEDE, SUEDE_DEEP, 0.75 * seg(0.02 - p.y, 0, 0.05)),
    up: AXIS_X, squash: [1, 0.96], floor: -0.03,
  });
  const sole = skin(even(12), even(3), (u, v, out) => {
    const a = (u % 1) * TAU;
    const [y, size] = SOLE_RINGS[Math.round(v * 3)];
    const lug = y === -SOLE_DEPTH ? 1 + 0.03 * Math.cos(6 * a) : 1;
    out.set(0.054 * Math.sin(a) * (1 + 0.12 * Math.cos(a)) * size * lug, y, 0.058 + 0.128 * Math.cos(a) * size * lug);
    // Thread and leather take turns round the welt: big hand stitches
  }, (c, _p, u, v) => c.copy(v < 0.5 && Math.round(u * 12) % 2 === 0 ? FLUFF : SOLE));

  return {
    upperArm: limb([[0.078, 0], [0.062, 0.05], [0.012, 0.081], [-0.075, 0.077], [-0.185, 0.063], [-0.29, 0.058], [-0.345, 0.046], [-0.368, 0]], 9, velvet),
    forearm: limb([[0.06, 0], [0.044, 0.041], [0, 0.06], [-0.095, 0.057], [-0.19, 0.061], [-0.262, 0.067]], 9, velvet),
    leftHand: hand(1, 0.056),
    rightHand: hand(-1, 0.036),
    thigh: limb([[0.055, 0.062], [-0.005, 0.09], [-0.1, 0.086], [-0.2, 0.071], [-0.295, 0.064], [-0.342, 0.048], [-0.364, 0]], 9, fur),
    shin: mergeGeometries([
      limb([[0.066, 0], [0.048, 0.045], [0, 0.066], [-0.08, 0.063], [-0.155, 0.054], [-0.225, 0.046]], 9, fur),
      cuff,
    ]),
    boot: mergeGeometries([boot, sole]),
    bell: blob(new THREE.Vector3(0, 0.084, 0.184), [0.0155, 0.0155, 0.0155], 6, 4, flat(WHITE)),
  };
}

function sculptProps() {
  // Mug profile from the foot, over the rim and down to the cocoa
  const profile = [[0, -0.056], [0.045, -0.056], [0.049, -0.03], [0.054, 0.015], [0.057, 0.054], [0.052, 0.057], [0.049, 0.046], [0, 0.046]];
  const glaze = [RED, RED, RED, RED, WHITE, WHITE, COCOA, COCOA];
  const rowOf = (v: number) => Math.round(v * (profile.length - 1));
  const mug = mergeGeometries([
    skin(even(14), even(profile.length - 1), (u, v, out) => {
      const a = (u % 1) * TAU;
      const [r, y] = profile[rowOf(v)];
      out.set(r * Math.sin(a), y, r * Math.cos(a));
    }, (c, _p, _u, v) => c.copy(glaze[rowOf(v)])),
    // The palm holds the other side
    loft([[-0.048, 0.028, 0, 0.008], [-0.08, 0.025, 0, 0.0085], [-0.091, 0, 0, 0.0085], [-0.079, -0.024, 0, 0.0085], [-0.046, -0.03, 0, 0.008]], 5, 8, {
      tint: flat(RED), up: AXIS_Z,
    }),
    ...[0, 2.1, 4.2].map((a) => blob(
      new THREE.Vector3(0.021 * Math.sin(a), 0.05, 0.021 * Math.cos(a)), [0.015, 0.011, 0.015], 5, 3, flat(FLUFF),
    )),
  ]);
  const snowball = blob(new THREE.Vector3(), [1, 1, 1], 12, 9, flat(WHITE), puffs(3, 0.045, 0.4));
  const wisp = blob(new THREE.Vector3(), [1, 1, 1], 8, 5, flat(WHITE));
  return { mug, snowball, wisp };
}

// ---------------------------------------------------------------------------------------
// Fur, velvet and eye textures
// ---------------------------------------------------------------------------------------

const MAP = 256;
type ClothMaps = Pick<THREE.MeshStandardMaterialParameters, 'map' | 'normalMap' | 'roughnessMap'>;

/** Small seeded generator: the same fur on every load */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Height field of combed fur: overlapping strands that wrap round the tile */
function furRelief(): Float32Array {
  const h = new Float32Array(MAP * MAP).fill(0.2);
  const random = seeded(5);
  for (let n = 0; n < 1700; n++) {
    let x = random() * MAP;
    const y = random() * MAP;
    const length = 20 + random() * 30;
    const lean = (random() - 0.5) * 0.7;
    const curl = (random() - 0.5) * 0.03;
    const crest = 0.5 + random() * 0.5;
    for (let s = 0; s < length; s++) {
      x += lean + curl * s;
      const t = s / length;
      const lift = crest * (0.4 + 0.6 * t) * (1 - t ** 5);
      for (let d = -1; d <= 1; d++) {
        const i = ((y - s) & (MAP - 1)) * MAP + ((x + d) & (MAP - 1));
        h[i] = Math.max(h[i], d === 0 ? lift : lift * 0.7);
      }
    }
  }
  return h;
}

/** Height field of brushed velvet: fine pile under broad strokes of nap */
function velvetRelief(): Float32Array {
  const random = seeded(9);
  const pile = new Float32Array(MAP * MAP).map(() => random());
  return pile.map((p, i) => {
    const x = (i % MAP) / MAP;
    const y = Math.floor(i / MAP) / MAP;
    const nap = Math.sin(TAU * (2 * x + y) + 1.3 * Math.sin(TAU * 2 * y)) * Math.sin(TAU * (3 * y - x) + Math.sin(TAU * x));
    return 0.5 + 0.22 * nap + 0.16 * (p + pile[(i + MAP) % pile.length] - 1);
  });
}

/** Colour, normal and roughness maps from one height field, so the strands line up in all three */
function bakeMaps(h: Float32Array, relief: number, darkest: number, smoothest: number): ClothMaps {
  const texture = (srgb: boolean, shade: (i: number) => readonly [number, number, number]) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = MAP;
    const ctx = canvas.getContext('2d')!;
    const image = ctx.createImageData(MAP, MAP);
    for (let i = 0; i < h.length; i++) {
      image.data.set(shade(i), i * 4);
      image.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };
  const grey = (v: number) => [v * 255, v * 255, v * 255] as const;
  return {
    map: texture(true, (i) => grey(mix(darkest, 1, h[i]))),
    roughnessMap: texture(false, (i) => grey(mix(smoothest, 1, h[i]))),
    normalMap: texture(false, (i) => {
      const x = i % MAP;
      const y = Math.floor(i / MAP);
      const at = (dx: number, dy: number) => h[((y + dy) & (MAP - 1)) * MAP + ((x + dx) & (MAP - 1))];
      const nx = (at(-1, 0) - at(1, 0)) * relief;
      // Canvas rows run down while v runs up
      const ny = (at(0, 1) - at(0, -1)) * relief;
      const k = 127.5 / Math.hypot(nx, ny, 1);
      return [127.5 + nx * k, 127.5 + ny * k, 127.5 + k];
    }),
  };
}

/** Whole eye seen from the pupil outward: amber iris with a fir-green rim and radial fibres on a soft white */
function paintEye(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = MAP;
  const g = canvas.getContext('2d')!;
  const mid = MAP / 2;
  const iris = 54;
  const fill = (r: number, inner: number, stops: readonly (readonly [number, string])[]) => {
    const gradient = g.createRadialGradient(mid, mid, inner, mid, mid, r);
    for (const [at, color] of stops) gradient.addColorStop(at, color);
    g.fillStyle = gradient;
    g.beginPath();
    g.arc(mid, mid, r, 0, TAU);
    g.fill();
  };
  g.fillStyle = '#cfd3c4';
  g.fillRect(0, 0, MAP, MAP);
  fill(mid, iris, [[0, '#ffffff'], [0.45, '#f7f7f0'], [1, '#cfd3c4']]);
  fill(iris, 20, [[0, '#ffe58a'], [0.45, '#efc246'], [0.78, '#a9b235'], [1, '#33501b']]);
  const random = seeded(3);
  const fibres = 84;
  for (let i = 0; i < fibres; i++) {
    const a = ((i + random() * 0.8) / fibres) * TAU;
    const from = 25 + random() * 9;
    const to = iris - 4 - random() * 9;
    g.strokeStyle = i % 3 === 0 ? 'rgba(74, 84, 20, 0.45)' : 'rgba(255, 244, 178, 0.4)';
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(mid + Math.cos(a) * from, mid + Math.sin(a) * from);
    g.lineTo(mid + Math.cos(a) * to, mid + Math.sin(a) * to);
    g.stroke();
  }
  fill(25, 19, [[0, '#0f120a'], [0.8, '#0f120a'], [1, 'rgba(15, 18, 10, 0)']]);
  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildMaterials() {
  // Tests build him in Node, where there is no canvas to paint on
  const canPaint = typeof document !== 'undefined';
  /** The sheen gives cloth the pale glow plush has at the edges */
  const cloth = (maps: ClothMaps, relief: number, sheenColor: number, sheen: number) => new THREE.MeshPhysicalMaterial({
    vertexColors: true, roughness: 1, sheen, sheenColor, sheenRoughness: 0.5, normalScale: new THREE.Vector2(relief, relief), ...maps,
  });
  return {
    plush: cloth(canPaint ? bakeMaps(furRelief(), 1.5, 0.78, 0.82) : {}, 0.65, 0xf3ffdf, 0.45),
    velvet: cloth(canPaint ? bakeMaps(velvetRelief(), 1.2, 0.84, 0.66) : {}, 0.5, 0xffc9b8, 0.6),
    gloss: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32 }),
    // The only morphing mesh. With its own material the others never switch shader programs.
    mouth: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 }),
    brass: new THREE.MeshStandardMaterial({ color: 0xe3ad3f, roughness: 0.3, metalness: 0.85 }),
    eye: new THREE.MeshStandardMaterial({ roughness: 0.1, ...(canPaint ? { map: paintEye() } : {}) }),
    glint: new THREE.MeshBasicMaterial({ color: 0xffffff }),
    snow: new THREE.MeshStandardMaterial({ color: 0xf7fbff, roughness: 0.56, emissive: 0x76c4ff, emissiveIntensity: 0.30 }),
    steam: new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.28, depthWrite: false }),
  };
}

const buildKit = () => ({ ...sculptHead(), ...sculptBody(), ...sculptLimbs(), ...sculptProps(), mat: buildMaterials() });
/** Built with the first instance and kept for the life of the page. Instances never free it. */
let sharedKit: ReturnType<typeof buildKit> | null = null;

// ---------------------------------------------------------------------------------------
// Rig
// ---------------------------------------------------------------------------------------

export class FriendlyGrinchRig {
  /** Throw phase at which the snowball leaves the hand on slope ambushes. */
  static readonly RELEASE_PHASE = 0.6;
  /** Throw phase at which Грумм finishes scooping + packing in the yard and switches to holding. */
  static readonly YARD_CRAFT_END_PHASE = 0.56;
  /** Throw phase at which the snowball leaves the hand after full yard scoop + pack. */
  static readonly YARD_RELEASE_PHASE = 0.82;

  readonly root = new THREE.Group();
  readonly torso = new THREE.Group();
  readonly head = new THREE.Group();
  readonly leftArm = new THREE.Group();
  readonly rightArm = new THREE.Group();
  readonly leftLeg = new THREE.Group();
  readonly rightLeg = new THREE.Group();
  readonly hatTip = new THREE.Group();
  readonly scarfTail = new THREE.Group();
  readonly heldSnowball: THREE.Mesh;
  readonly heldMug = new THREE.Group();

  private readonly hips = new THREE.Group();
  private readonly leftForearm = new THREE.Group();
  private readonly rightForearm = new THREE.Group();
  private readonly leftHand = new THREE.Group();
  private readonly rightHand = new THREE.Group();
  private readonly leftShin = new THREE.Group();
  private readonly rightShin = new THREE.Group();
  private readonly leftFoot = new THREE.Group();
  private readonly rightFoot = new THREE.Group();
  private readonly lids: THREE.Mesh;
  private readonly brows: THREE.Mesh;
  private readonly mouthOpen: THREE.Mesh;
  private readonly steam: THREE.Mesh[] = [];

  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  private readonly phaseOffset = Math.random() * 10;
  private walkPhase = 0;
  private waveAmount = 0;
  private hitAmount = 0;
  private laughAmount = 0;
  private eyeOpen = 1;
  private mouthAmount = 0;

  constructor() {
    this.root.name = 'FriendlyGrinch';
    this.torso.rotation.order = 'YXZ';
    this.head.rotation.order = 'YXZ';

    const kit = (sharedKit ??= buildKit());
    const mat = kit.mat;
    /** Small hard details are not worth a second draw in the shadow pass */
    const put = (parent: THREE.Object3D, shape: THREE.BufferGeometry, material: THREE.Material, castShadow = false): THREE.Mesh => {
      const mesh = new THREE.Mesh(shape, material);
      mesh.castShadow = castShadow;
      // The hat would keep the eyes in the dark
      mesh.receiveShadow = material !== mat.eye;
      parent.add(mesh);
      return mesh;
    };

    this.hips.position.y = HIP_Y;
    this.root.add(this.hips);
    this.hips.add(this.torso);
    put(this.torso, kit.bodySoft, mat.plush, true);
    put(this.torso, kit.coat, mat.velvet, true);
    put(this.torso, kit.belt, mat.gloss);
    put(this.torso, kit.bodyBrass, mat.brass);

    // Empty mount at the back of the collar, kept for the public API
    this.scarfTail.position.set(0, 0.84, -0.1);
    this.torso.add(this.scarfTail);

    this.head.position.set(0, 0.94, 0.015);
    this.torso.add(this.head);
    put(this.head, kit.headSoft, mat.plush, true);
    put(this.head, kit.crown, mat.velvet, true);
    put(this.head, kit.headShiny, mat.gloss);
    put(this.head, kit.eyes, mat.eye);
    put(this.head, kit.glints, mat.glint);
    this.brows = put(this.head, kit.brows, mat.plush);
    this.lids = put(this.head, kit.lids, mat.plush);
    this.lids.position.set(0, EYE.y, EYE.z);
    this.lids.rotation.x = LIDS_OPEN;
    this.mouthOpen = put(this.head, kit.mouth, mat.mouth);
    this.mouthOpen.visible = false;

    this.hatTip.position.set(-0.128, 0.618, -0.05);
    this.head.add(this.hatTip);
    put(this.hatTip, kit.tail, mat.velvet, true);
    put(this.hatTip, kit.pom, mat.plush, true);

    const buildArm = (arm: THREE.Group, forearm: THREE.Group, hand: THREE.Group, side: number) => {
      arm.position.set(side * 0.165, 0.72, 0);
      forearm.position.y = -UPPER_ARM;
      hand.position.y = -FOREARM;
      this.torso.add(arm);
      arm.add(forearm);
      forearm.add(hand);
      put(arm, kit.upperArm, mat.velvet, true);
      put(forearm, kit.forearm, mat.velvet, true);
      put(hand, side > 0 ? kit.leftHand : kit.rightHand, mat.plush, true);
    };
    buildArm(this.leftArm, this.leftForearm, this.leftHand, 1);
    buildArm(this.rightArm, this.rightForearm, this.rightHand, -1);

    // The ball sits clearly out on the right palm, visible from both front and back angles
    this.heldSnowball = put(this.rightHand, kit.snowball, mat.snow, true);
    this.heldSnowball.position.set(0.118, -0.115, 0.045);
    this.heldSnowball.scale.setScalar(BALL_RADIUS);
    this.heldSnowball.visible = false;

    // Cocoa for the sofa: upright when the forearm is level, wrapped by the fingers of the left hand
    this.heldMug.position.set(-0.074, -0.098, -0.004);
    this.heldMug.rotation.x = Math.PI / 2;
    this.heldMug.visible = false;
    this.leftHand.add(this.heldMug);
    put(this.heldMug, kit.mug, mat.gloss, true);
    for (let i = 0; i < 3; i++) this.steam.push(put(this.heldMug, kit.wisp, mat.steam));

    const buildLeg = (leg: THREE.Group, shin: THREE.Group, foot: THREE.Group, side: number) => {
      leg.position.set(side * 0.095, -0.03, 0);
      shin.position.y = -THIGH;
      foot.position.set(0, -SHIN + 0.032, 0.02);
      foot.rotation.y = side * FOOT_SPLAY;
      this.hips.add(leg);
      leg.add(shin);
      shin.add(foot);
      put(leg, kit.thigh, mat.plush, true);
      put(shin, kit.shin, mat.plush, true);
      put(foot, kit.boot, mat.velvet, true);
      put(foot, kit.bell, mat.brass);
    };
    buildLeg(this.leftLeg, this.leftShin, this.leftFoot, 1);
    buildLeg(this.rightLeg, this.rightShin, this.rightFoot, -1);
  }

  private plantFoot(leg: THREE.Group, shin: THREE.Group, foot: THREE.Group, yaw: number): number {
    this.tmp.copy(foot.position).applyQuaternion(shin.quaternion)
      .add(shin.position).applyQuaternion(leg.quaternion).add(leg.position);
    // Cancel thigh and knee rotation while retaining the toes' outward angle.
    foot.quaternion.multiplyQuaternions(leg.quaternion, shin.quaternion).invert();
    foot.rotateY(yaw);
    return SOLE_DEPTH - this.tmp.y;
  }

  /** World position of the right hand (snowball spawn point). Valid after scene matrices update. */
  getThrowHandWorldPosition(target: THREE.Vector3): THREE.Vector3 {
    return this.heldSnowball.getWorldPosition(target);
  }

  getSnowballWorldPosition(target: THREE.Vector3): THREE.Vector3 {
    return this.getThrowHandWorldPosition(target);
  }

  update(dt: number, elapsedTime: number, mode: FriendlyGrinchMode, opts?: FriendlyGrinchUpdateOpts): void {
    this.root.rotation.x = this.root.rotation.z = 0;
    const t = elapsedTime + this.phaseOffset;
    const k = 1 - Math.exp(-dt * 12);
    const throwPhase = clamp(opts?.throwPhase ?? 0, 0, 1);
    const hitTarget =
      (opts?.hitReactTimer ?? 0) > 0 && mode !== 'sit_sofa'
        ? Math.min(1, (opts?.hitReactTimer ?? 0) / 0.35)
        : 0;
    this.hitAmount += (hitTarget - this.hitAmount) * (1 - Math.exp(-dt * 14));
    this.laughAmount += (clamp(opts?.laugh ?? 0, 0, 1) - this.laughAmount) * (1 - Math.exp(-dt * 8));
    const hit = this.hitAmount;

    // ---- Look at Rudolf ----
    let lookYaw = 0;
    let lookPitch = 0;
    let dist = Infinity;
    const p = opts?.playerPos;
    if (p) {
      this.root.getWorldPosition(this.tmp2);
      dist = Math.hypot(p.x - this.tmp2.x, p.z - this.tmp2.z);
      this.tmp.set(p.x, p.y + 1.0, p.z);
      this.root.worldToLocal(this.tmp);
      const headY = this.hips.position.y + 1.1;
      lookYaw = clamp(Math.atan2(this.tmp.x, this.tmp.z), -1.25, 1.25);
      lookPitch = clamp(-Math.atan2(this.tmp.y - headY, Math.hypot(this.tmp.x, this.tmp.z)), -0.5, 0.5);
    }

    // ---- Base pose per mode ----
    const seat = opts?.seatHeight ?? 0.55;
    const lowSeat = mode === 'sit_sofa' && seat < LOW_SEAT;
    const riding = mode === 'slope_ambush' && opts?.energy !== undefined;
    const breathe = Math.sin(t * 1.9);
    const chuckleEnv = Math.pow(Math.max(0, Math.sin(t * 0.55)), 8);
    let laugh = this.laughAmount;
    let hipsY = HIP_Y;
    let hipsX = 0;
    let torsoX = 0;
    let torsoY = 0;
    let torsoZ = 0;
    let headX = lookPitch;
    let headY = lookYaw * 0.75;
    let headZ = 0;
    // Hanging arms clear the flared hem
    let lArmX = 0.05;
    let lArmZ = 0.34;
    let lElbow = -0.25;
    let rArmX = 0.05;
    let rArmZ = -0.34;
    let rElbow = -0.25;
    let rForeZ = 0;
    // Palms rest facing the thighs. Positive on the left and negative on the right opens them forward.
    let lTwist = 0.3;
    let rTwist = -0.3;
    let lLegX = 0;
    let rLegX = 0;
    let lKnee = 0;
    let rKnee = 0;
    let lLegZ = 0.02;
    let rLegZ = -0.02;
    let wantWave = !!opts?.wave;
    let mug = false;

    if (mode === 'sit_sofa') {
      mug = true;
      laugh = Math.max(laugh, chuckleEnv * 0.55);
      if (lowSeat) {
        // Sled or saucer: haunches on the deck, legs stretched ahead with the boots braced flat
        hipsY = seat - 0.09;
        torsoX = -0.04 + breathe * 0.012;
        lLegX = rLegX = -1.74;
        lKnee = rKnee = 0.585;
        lLegZ = 0.14;
        rLegZ = -0.14;
      } else {
        hipsY = seat + 0.18;
        torsoX = -0.10 + breathe * 0.012;
        // Legs stretch clearly forward over the sofa edge with dangling kicking feet!
        lLegX = -1.48 + Math.sin(t * 1.4) * 0.04;
        rLegX = -1.48 + Math.sin(t * 1.4 + 1.8) * 0.04;
        lLegZ = 0.10;
        rLegZ = -0.10;
        lKnee = 1.24 + Math.sin(t * 1.9) * 0.14;
        rKnee = 1.24 + Math.sin(t * 1.9 + 2.2) * 0.14;
      }
      const sip = Math.pow(Math.max(0, Math.sin(t * 0.37 + 1)), 14);
      lArmX = -0.35 - sip * 0.55;
      lArmZ = 0.14;
      lElbow = -1.28 - sip * 0.62;
      lTwist = 0;
      headX += sip * 0.16;
      rArmX = -0.52;
      rArmZ = -0.16;
      rElbow = -0.82;
      wantWave = wantWave || dist < WAVE_RADIUS;
      if (dist >= WAVE_RADIUS) {
        headY = Math.sin(t * 0.3) * 0.14;
        headX = 0.04;
      }
    } else if (riding) {
      // Duel on skis or a snowboard: crouched over his boots, which stand 0.2 m either side of the middle
      torsoX = 0.26;
      torsoY = lookYaw * 0.15;
      headX -= 0.2;
      lKnee = rKnee = 0.86 + breathe * 0.03;
      lLegX = rLegX = -0.47;
      lLegZ = 0.21;
      rLegZ = -0.21;
      lArmX = rArmX = -0.5;
      lArmZ = 0.62;
      rArmZ = -0.62;
      lElbow = rElbow = -0.62;
    } else if (mode === 'slope_ambush') {
      hipsY = HIP_Y + breathe * 0.006 - 0.01;
      torsoY = lookYaw * 0.3;
      torsoX = 0.04;
      // Expressive open welcoming gesture while waiting!
      lArmX = -0.12;
      lArmZ = 0.62 + Math.sin(t * 2.2) * 0.08;
      lElbow = -0.58;
      lTwist = 0.8;
      lKnee = 0.06;
      rKnee = 0.06;
      lLegX = -0.03;
      rLegX = -0.03;
    } else {
      const right = clamp(opts?.moveRight ?? opts?.sidestep ?? 0, -1, 1);
      const forward = clamp(opts?.moveForward ?? (right === 0 ? opts?.energy ?? 0 : 0), -1, 1);
      const moveMag = clamp(Math.hypot(forward, right), 0, 1);
      this.walkPhase += dt * (2.5 + moveMag * 6.5);
      const moving = moveMag >= 0.04 ? 1 - hit : 0;
      const swing = Math.sin(this.walkPhase) * moving;
      const lift = Math.cos(this.walkPhase) * moving * moveMag;
      const stride = swing * forward * 0.32;
      torsoX = 0.05 * forward * moving;
      torsoZ = -right * 0.08 * moving;
      torsoY = lookYaw * 0.3;
      lKnee = 0.08 + Math.max(0, lift) * 0.46;
      rKnee = 0.08 + Math.max(0, -lift) * 0.46;
      lLegX = -lKnee * 0.5 - stride;
      rLegX = -rKnee * 0.5 + stride;
      lLegZ = swing * right * 0.14;
      rLegZ = -lLegZ;
      // Playful wide welcoming arms, palms open
      lArmX = -0.35 - stride * 0.45;
      lArmZ = 0.78;
      lElbow = -0.68;
      lTwist = 0.8;
      rArmX = -0.35 + stride * 0.45;
      rArmZ = -0.78;
      rElbow = -0.68;
      rTwist = -0.8;
    }

    // ---- Cheerful wave (right hand, palm to the front) ----
    this.waveAmount +=
      ((wantWave && throwPhase <= 0 && !opts?.holdingSnowball && hit < 0.1 ? 1 : 0) - this.waveAmount) * (1 - Math.exp(-dt * 7));
    const wave = this.waveAmount;
    if (wave > 0.001) {
      rArmX += (-0.25 - rArmX) * wave;
      rArmZ += (-2.25 - rArmZ) * wave;
      rElbow += (-0.38 - rElbow) * wave;
      rTwist += (-1.5 - rTwist) * wave;
      rForeZ = Math.sin(t * 9.5) * 0.48 * wave;
      headZ += Math.sin(t * 4.75) * 0.05 * wave;
    }

    // ---- Scoop -> Pack -> Wind-up -> Throw -> Follow-through ----
    let ballScaleX = 1;
    let ballScaleY = 1;
    let ballScaleZ = 1;
    let ballRotX = 0;
    let ballRotY = 0;
    let ballRotZ = 0;
    let showBall = false;

    if (throwPhase > 0) {
      if (mode === 'yard_snowball') {
        // 1) Bend down & scoop snow with both hands (0.00 .. 0.30)
        const bend = seg(throwPhase, 0.0, 0.15) * (1 - seg(throwPhase, 0.28, 0.42));
        const gather = seg(throwPhase, 0.10, 0.27) * (1 - seg(throwPhase, 0.32, 0.42));
        // 2) Stand up & pat/roll a round snowball between both palms (0.28 .. 0.62)
        const pack = seg(throwPhase, 0.26, 0.36) * (1 - seg(throwPhase, 0.58, 0.66));
        const packU = clamp((throwPhase - 0.30) / 0.30, 0, 1);
        const patWave = Math.sin(packU * Math.PI * 8);
        const squeeze = Math.abs(Math.sin(packU * Math.PI * 4));
        // 3) Wind-up -> overhand whip -> follow-through (0.60 .. 1.00, release at 0.82)
        const throwEnv = seg(throwPhase, 0.58, 0.66) * (1 - seg(throwPhase, 0.88, 1.0));
        const wind = seg(throwPhase, 0.60, 0.74);
        const whip = seg(throwPhase, 0.75, 0.85);
        const active = Math.max(bend, pack, throwEnv);
        // Palms turn to face each other around the snow
        lTwist *= 1 - active;
        rTwist *= 1 - active;

        // Deep grounded squat while scooping snow from the ground
        lKnee += (0.96 - lKnee) * bend;
        rKnee += (0.96 - rKnee) * bend;
        lLegX += (-0.58 - lLegX) * bend;
        rLegX += (-0.58 - rLegX) * bend;
        torsoX += (0.94 - torsoX) * bend;
        headX += (0.34 - headX) * bend;

        // Both arms reach down into the snow and close in until the lump sits between the palms
        const scoopArmX = -1.06 - 0.12 * gather;
        const scoopArmZ = 0.36 - 0.42 * gather;
        lArmX += (scoopArmX - lArmX) * bend;
        rArmX += (scoopArmX - rArmX) * bend;
        lElbow += (-0.36 - lElbow) * bend;
        rElbow += (-0.36 - rElbow) * bend;
        lArmZ += (scoopArmZ - lArmZ) * bend;
        rArmZ += (-scoopArmZ - rArmZ) * bend;

        // Stand up & pack/compress the snow between both palms in front of chest
        if (pack > 0.001) {
          torsoX += (0.16 + 0.05 * squeeze - torsoX) * pack;
          headX += (0.28 + 0.04 * squeeze - headX) * pack;
          headY *= 1 - 0.65 * pack;
          const lPackX = -0.82 + 0.14 * patWave;
          const rPackX = -0.82 - 0.14 * patWave;
          // At this angle the palms are one snowball apart, and a squeeze presses them in
          const packInward = -0.115 - 0.03 * squeeze;
          lArmX += (lPackX - lArmX) * pack;
          rArmX += (rPackX - rArmX) * pack;
          lElbow += (-1.18 - 0.14 * patWave - lElbow) * pack;
          rElbow += (-1.18 + 0.14 * patWave - rElbow) * pack;
          lArmZ += (packInward - lArmZ) * pack;
          rArmZ += (-packInward - rArmZ) * pack;
          rForeZ += 0.1 * patWave * pack;
        }

        // Overhand wind-up and throw with right hand
        if (throwEnv > 0.001) {
          const armX = -3.35 * wind + 2.38 * whip;
          rArmX += (armX - rArmX) * throwEnv;
          rArmZ += (-0.30 + 0.34 * whip - rArmZ) * throwEnv;
          rElbow += (-1.28 * wind + 1.18 * whip - rElbow) * throwEnv;
          rForeZ *= 1 - throwEnv;
          torsoY += (-0.52 * wind + 0.90 * whip) * throwEnv;
          torsoX += (-0.14 * wind + 0.40 * whip) * throwEnv;
          lArmX += (-1.18 * wind + 1.35 * whip - lArmX) * throwEnv;
          lArmZ += (0.34 * wind - lArmZ) * throwEnv;
          lLegX += -0.30 * whip * throwEnv;
          rLegX += 0.18 * whip * throwEnv;
        }

        // Held snowball appears during scoop as a loose lump, compacts round during packing
        showBall = throwPhase > 0.14 && throwPhase < FriendlyGrinchRig.YARD_RELEASE_PHASE && hit < 0.1;
        if (showBall) {
          const grow = seg(throwPhase, 0.14, 0.29);
          const round = seg(throwPhase, 0.30, 0.60);
          const squish = pack * 0.11 * patWave;
          ballScaleX = grow * (1.36 - 0.36 * round - squish * 0.6);
          ballScaleY = grow * (0.56 + 0.44 * round + squish);
          ballScaleZ = grow * (1.24 - 0.24 * round - squish * 0.6);
          ballRotX = packU * 7.2;
          ballRotY = packU * 4.6;
          ballRotZ = packU * 2.8;
        }
        if (active > 0.001) {
          hipsY += (-0.025 * wind + 0.02 * whip) * throwEnv;
        }
      } else {
        const wind = seg(throwPhase, 0, 0.5);
        const whip = seg(throwPhase, 0.54, 0.68);
        const relax = seg(throwPhase, 0.76, 1);
        const active = 1 - relax;
        const armX = -3.45 * wind + 2.45 * whip;
        rArmX += (armX - rArmX) * active;
        rArmZ += (-0.32 + 0.35 * whip - rArmZ) * active;
        rElbow += (-1.30 * wind + 1.20 * whip - rElbow) * active;
        rForeZ *= relax;
        rTwist *= relax;
        torsoY += (-0.5 * wind + 0.92 * whip) * active;
        torsoX += (-0.15 * wind + 0.42 * whip) * active;
        lArmX += (-1.2 * wind + 1.4 * whip) * active;
        lArmZ += 0.32 * wind * active;
        lLegX += -0.32 * whip * active;
        rLegX += 0.20 * whip * active;
        hipsY += (-0.025 * wind + 0.02 * whip) * active;
        showBall = throwPhase > 0.04 && throwPhase < FriendlyGrinchRig.RELEASE_PHASE && hit < 0.1;
      }
    } else if (mode === 'yard_snowball' && opts?.holdingSnowball && hit < 0.1) {
      // Ready-aim stance: right hand raised clearly to the side/front holding the frosty snowball!
      const bob = Math.sin(t * 3.4) * 0.05;
      rArmX += (-1.18 + bob - rArmX) * 0.9;
      rArmZ += (-0.42 - rArmZ) * 0.9;
      rElbow += (-0.85 - rElbow) * 0.9;
      rForeZ *= 0.2;
      rTwist *= 0.2;
      torsoY += -0.16;
      lArmX += (-0.32 - lArmX) * 0.5;
      lArmZ += (0.22 - lArmZ) * 0.5;
      showBall = true;
    }
    this.heldSnowball.visible = showBall;
    this.heldSnowball.scale.set(
      BALL_RADIUS * ballScaleX,
      BALL_RADIUS * ballScaleY,
      BALL_RADIUS * ballScaleZ,
    );
    this.heldSnowball.rotation.set(ballRotX, ballRotY, ballRotZ);

    // ---- Happy belly laugh ----
    if (laugh > 0.001) {
      const shake = Math.sin(t * 17);
      hipsY += shake * 0.012 * laugh;
      torsoX += (-0.11 + shake * 0.03) * laugh;
      headX += (-0.20 + shake * 0.05) * laugh;
      if (mode !== 'sit_sofa') {
        lArmX += (-0.42 - lArmX) * laugh * 0.7;
        lElbow += (-1.65 - lElbow) * laugh * 0.7;
        lArmZ += (0.35 - lArmZ) * laugh * 0.7;
      }
    }

    // ---- Dizzy flail / giggle wobble when hit ----
    if (hit > 0.001) {
      const w = t * 13;
      torsoZ += Math.sin(w) * 0.28 * hit;
      torsoX += (-0.28 + Math.cos(w * 0.5) * 0.12) * hit;
      torsoY += Math.sin(w * 0.35) * 0.48 * hit;
      headX += Math.sin(w * 0.7) * 0.26 * hit;
      headZ += Math.cos(w * 0.7) * 0.32 * hit;
      headY += Math.sin(w * 0.45) * 0.38 * hit;
      lArmZ += (2.25 + Math.sin(w * 1.5) * 0.55 - lArmZ) * hit;
      rArmZ += (-2.25 + Math.sin(w * 1.5 + 1.2) * 0.55 - rArmZ) * hit;
      lArmX += (Math.cos(w * 1.5) * 0.55 - lArmX) * hit;
      rArmX += (Math.cos(w * 1.5 + 1.2) * 0.55 - rArmX) * hit;
      lElbow += (-0.45 - lElbow) * hit;
      rElbow += (-0.45 - rElbow) * hit;
      lLegX += Math.sin(w) * 0.32 * hit;
      rLegX -= Math.sin(w) * 0.32 * hit;
      lLegZ += 0.18 * hit;
      rLegZ -= 0.18 * hit;
      hipsX = Math.sin(w * 0.5) * 0.08 * hit;
      laugh = Math.max(laugh, hit * 0.8);
    }

    // ---- Apply critically damped transforms ----
    const planted = mode === 'yard_snowball' || riding;
    if (mode === 'yard_snowball') {
      torsoZ = clamp(torsoZ, -0.09, 0.09);
      lLegZ = clamp(lLegZ, -0.14, 0.14);
      rLegZ = clamp(rLegZ, -0.14, 0.14);
    }
    if (!planted) this.hips.position.y += (hipsY - this.hips.position.y) * k;
    if (!planted && !lowSeat) {
      this.leftFoot.rotation.set(0, FOOT_SPLAY, 0);
      this.rightFoot.rotation.set(0, -FOOT_SPLAY, 0);
    }
    this.hips.position.x += (hipsX - this.hips.position.x) * k;
    const breath = 1 + breathe * 0.012;
    this.torso.scale.set(breath, 1, breath);
    damp(this.torso.rotation, torsoX, torsoY, torsoZ, k);
    damp(this.head.rotation, headX, headY - torsoY, headZ - torsoZ * 0.5, k);
    damp(this.leftArm.rotation, lArmX, 0, lArmZ, k);
    damp(this.rightArm.rotation, rArmX, 0, rArmZ, k);
    damp(this.leftForearm.rotation, lElbow, 0, 0, k);
    damp(this.rightForearm.rotation, rElbow, 0, rForeZ, k);
    damp(this.leftHand.rotation, 0, lTwist, 0, k);
    damp(this.rightHand.rotation, 0, rTwist, 0, k);
    damp(this.leftLeg.rotation, lLegX, 0, lLegZ, k);
    damp(this.rightLeg.rotation, rLegX, 0, rLegZ, k);
    damp(this.leftShin.rotation, lKnee, 0, 0, k);
    damp(this.rightShin.rotation, rKnee, 0, 0, k);

    if (planted || lowSeat) {
      // Use the damped pose so the soles stay level, and the lower one on the ground, even during transitions.
      const yaw = mode === 'yard_snowball' ? FOOT_SPLAY : 0.12;
      const standing = Math.max(
        this.plantFoot(this.leftLeg, this.leftShin, this.leftFoot, yaw),
        this.plantFoot(this.rightLeg, this.rightShin, this.rightFoot, -yaw),
      );
      if (planted) this.hips.position.y = standing;
    }

    // Face: blink, happy squint, expressive arched brows, laughing mouth
    const blink = t % 3.7 < 0.11 ? 0 : 1;
    const eyeOpen = Math.min(blink, 1 - 0.45 * laugh, 1 - 0.7 * hit);
    this.eyeOpen += (eyeOpen - this.eyeOpen) * Math.min(1, k * 2.5);
    this.lids.rotation.x = mix(LIDS_SHUT, LIDS_OPEN, this.eyeOpen);
    const browLift =
      0.014 * Math.max(wave, laugh, hit) +
      0.012 * seg(throwPhase, 0, 0.5) * (1 - seg(throwPhase, 0.8, 1));
    this.brows.position.y += (browLift - this.brows.position.y) * k;
    const mouth = Math.max(laugh * (0.75 + 0.25 * Math.sin(t * 17)), wave * 0.42);
    this.mouthAmount += (mouth - this.mouthAmount) * k;
    this.mouthOpen.visible = this.mouthAmount > 0.03;
    this.mouthOpen.morphTargetInfluences![0] = 1 - Math.min(1, this.mouthAmount);

    // Secondary motion: the tail of the hat gently bobs beside his temple
    const flap = 1 + hit * 3.5 + laugh * 1.4;
    this.hatTip.rotation.z = Math.sin(t * 2.3) * 0.08 * flap + this.torso.rotation.z * 0.55;
    this.hatTip.rotation.x = Math.sin(t * 1.7 + 0.6) * 0.06 * flap - this.torso.rotation.x * 0.45;

    // Cocoa mug + rising steam
    this.heldMug.visible = mug;
    if (mug) {
      for (let i = 0; i < this.steam.length; i++) {
        const u = (t * 0.45 + i / this.steam.length) % 1;
        const s = this.steam[i]!;
        s.position.set(
          Math.sin(t * 1.3 + i * 2.1) * 0.015 * (1 + u),
          0.085 + u * 0.16,
          Math.cos(t * 1.1 + i) * 0.012,
        );
        const sc = (0.5 + u) * Math.sin(u * Math.PI);
        s.scale.set(0.022 * sc, 0.034 * sc, 0.022 * sc);
      }
    }
  }

  /** Detaches the instance. Its geometry, textures and materials belong to all of them and stay alive. */
  dispose(): void {
    this.root.removeFromParent();
  }
}

function damp(r: THREE.Euler, x: number, y: number, z: number, k: number): void {
  r.set(r.x + (x - r.x) * k, r.y + (y - r.y) * k, r.z + (z - r.z) * k);
}
