import * as THREE from 'three';
import { applyTreeWindMaterial } from './TreeWind';

export interface PBRTextureSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
}

export interface PineFrondTextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
}

export type PBRMaterialKind =
  | 'woodLog'
  | 'stoneMasonry'
  | 'ashlarBrick'
  | 'roofShingle'
  | 'treeBark'
  | 'pineNeedles'
  | 'graniteRock'
  | 'reindeerFur'
  | 'knittedWool'
  | 'wovenFabric'
  | 'plasterWall';

export type PBRModelContext = 'chalet' | 'rudolf' | 'tree' | 'props' | 'town' | 'chalets';

const TEX_SIZE = 256;
const TEX_MASK = TEX_SIZE - 1;
const ANISOTROPY = 8;

const textureCache = new Map<PBRMaterialKind, PBRTextureSet>();
let pineFrondCache: PineFrondTextureSet | null = null;
let leadedWindowCache: THREE.CanvasTexture | null = null;
let glowingGlassCache: THREE.CanvasTexture | null = null;

interface RealPBRPaths {
  diff: string;
  nor: string;
  rough: string;
  /** When true, keep the model's painted base color intact and apply real photographic normal + roughness relief */
  normalRoughOnly?: boolean;
}

const REAL_PBR_PATHS: Partial<Record<PBRMaterialKind, RealPBRPaths>> = {
  woodLog: {
    diff: './assets/textures/wood_diff.jpg',
    nor: './assets/textures/wood_nor.jpg',
    rough: './assets/textures/wood_rough.jpg',
  },
  stoneMasonry: {
    diff: './assets/textures/stone_diff.jpg',
    nor: './assets/textures/stone_nor.jpg',
    rough: './assets/textures/stone_rough.jpg',
  },
  treeBark: {
    diff: './assets/textures/bark_diff.jpg',
    nor: './assets/textures/bark_nor.jpg',
    rough: './assets/textures/bark_rough.jpg',
  },
  graniteRock: {
    diff: './assets/textures/rock_diff.jpg',
    nor: './assets/textures/rock_nor.jpg',
    rough: './assets/textures/rock_rough.jpg',
  },
  knittedWool: {
    diff: './assets/textures/wool_diff.jpg',
    nor: './assets/textures/wool_nor.jpg',
    rough: './assets/textures/wool_rough.jpg',
    normalRoughOnly: true,
  },
  wovenFabric: {
    diff: './assets/textures/fabric_diff.jpg',
    nor: './assets/textures/fabric_nor.jpg',
    rough: './assets/textures/fabric_rough.jpg',
    normalRoughOnly: true,
  },
  plasterWall: {
    diff: './assets/textures/plaster_diff.jpg',
    nor: './assets/textures/plaster_nor.jpg',
    rough: './assets/textures/plaster_rough.jpg',
    normalRoughOnly: true,
  },
};

const realLoadedKinds = new Set<PBRMaterialKind>();
const realUpgradeStarted = new Set<PBRMaterialKind>();
const liveMaterialsByKind = new Map<PBRMaterialKind, Set<THREE.MeshStandardMaterial>>();
const retiredTextures: THREE.Texture[] = [];
let sharedTextureLoader: THREE.TextureLoader | null = null;
let disposeGeneration = 0;
const NEUTRAL_WHITE = new THREE.Color(0xffffff);

interface MaterialTuning {
  normalScale: number;
  uvScale: number;
  meanRoughness: number;
}

const MATERIAL_TUNING: Record<PBRMaterialKind, MaterialTuning> = {
  woodLog: { normalScale: 0.68, uvScale: 0.65, meanRoughness: 0.62 },
  stoneMasonry: { normalScale: 1.15, uvScale: 0.85, meanRoughness: 0.74 },
  ashlarBrick: { normalScale: 1.35, uvScale: 0.42, meanRoughness: 0.78 },
  roofShingle: { normalScale: 1.25, uvScale: 0.55, meanRoughness: 0.64 },
  treeBark: { normalScale: 1.1, uvScale: 0.9, meanRoughness: 0.91 },
  pineNeedles: { normalScale: 0.95, uvScale: 1.35, meanRoughness: 0.84 },
  graniteRock: { normalScale: 1.05, uvScale: 0.55, meanRoughness: 0.76 },
  reindeerFur: { normalScale: 0.16, uvScale: 2.8, meanRoughness: 0.90 },
  knittedWool: { normalScale: 0.88, uvScale: 4.2, meanRoughness: 0.94 },
  wovenFabric: { normalScale: 0.56, uvScale: 2.2, meanRoughness: 0.94 },
  plasterWall: { normalScale: 0.42, uvScale: 0.52, meanRoughness: 0.86 },
};

// ---------------------------------------------------------------------------
// Fast deterministic periodic noise & cellular primitives (100% seamless)
// ---------------------------------------------------------------------------

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampByte(v: number): number {
  const n = (v + 0.5) | 0;
  return n < 0 ? 0 : n > 255 ? 255 : n;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function hash2i(ix: number, iy: number, seed: number): number {
  let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) * (1 / 4294967295);
}

/**
 * Periodic 2D value noise. `px` and `py` MUST be powers of two for fast masking.
 */
function periodicNoisePow2(u: number, v: number, px: number, py: number, seed: number): number {
  const gx = u * px;
  const gy = v * py;
  const x0 = gx | 0;
  const y0 = gy | 0;
  const fx = gx - x0;
  const fy = gy - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const mx = px - 1;
  const my = py - 1;
  const ix0 = x0 & mx;
  const iy0 = y0 & my;
  const ix1 = (x0 + 1) & mx;
  const iy1 = (y0 + 1) & my;

  const n00 = hash2i(ix0, iy0, seed);
  const n10 = hash2i(ix1, iy0, seed);
  const n01 = hash2i(ix0, iy1, seed);
  const n11 = hash2i(ix1, iy1, seed);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function periodicFbm(
  u: number,
  v: number,
  basePx: number,
  basePy: number,
  octaves: number,
  seed: number,
  gain = 0.5,
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let px = basePx;
  let py = basePy;
  for (let i = 0; i < octaves; i++) {
    sum += amp * periodicNoisePow2(u, v, px, py, seed + i * 97);
    norm += amp;
    px <<= 1;
    py <<= 1;
    amp *= gain;
  }
  return sum / norm;
}

function periodicRidgedFbm(
  u: number,
  v: number,
  basePx: number,
  basePy: number,
  octaves: number,
  seed: number,
  gain = 0.52,
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let px = basePx;
  let py = basePy;
  for (let i = 0; i < octaves; i++) {
    const n = periodicNoisePow2(u, v, px, py, seed + i * 131);
    const r = 1 - Math.abs(2 * n - 1);
    sum += amp * r * r;
    norm += amp;
    px <<= 1;
    py <<= 1;
    amp *= gain;
  }
  return sum / norm;
}

interface WorleyGrid {
  cellsX: number;
  cellsY: number;
  px: Float32Array;
  py: Float32Array;
  id: Float32Array;
}

function createWorleyGrid(
  cellsX: number,
  cellsY: number,
  seed: number,
  jitter = 0.82,
  rowStagger = 0,
): WorleyGrid {
  const count = cellsX * cellsY;
  const px = new Float32Array(count);
  const py = new Float32Array(count);
  const id = new Float32Array(count);

  for (let y = 0; y < cellsY; y++) {
    const stagger = (y & 1) === 1 ? rowStagger : 0;
    for (let x = 0; x < cellsX; x++) {
      const idx = y * cellsX + x;
      px[idx] = (hash2i(x, y, seed) - 0.5) * jitter + 0.5 + stagger;
      py[idx] = (hash2i(x, y, seed + 53) - 0.5) * jitter + 0.5;
      id[idx] = hash2i(x, y, seed + 193);
    }
  }

  return { cellsX, cellsY, px, py, id };
}

interface WorleyOut {
  f1: number;
  f2: number;
  cellId: number;
}

function sampleWorley(grid: WorleyGrid, u: number, v: number, out: WorleyOut): void {
  const { cellsX, cellsY, px, py, id } = grid;
  const gx = u * cellsX;
  const gy = v * cellsY;
  const cx = gx | 0;
  const cy = gy | 0;
  const fx = gx - cx;
  const fy = gy - cy;

  let d1Sq = 1e9;
  let d2Sq = 1e9;
  let bestId = 0;

  for (let dy = -1; dy <= 1; dy++) {
    let ny = cy + dy;
    if (ny < 0) ny += cellsY;
    else if (ny >= cellsY) ny -= cellsY;
    const rowOff = ny * cellsX;

    for (let dx = -1; dx <= 1; dx++) {
      let nx = cx + dx;
      if (nx < 0) nx += cellsX;
      else if (nx >= cellsX) nx -= cellsX;
      const cIdx = rowOff + nx;

      let rx = dx + px[cIdx] - fx;
      if (rx > 1.5) rx -= cellsX;
      else if (rx < -1.5) rx += cellsX;
      const ry = dy + py[cIdx] - fy;

      const distSq = rx * rx + ry * ry;
      if (distSq < d1Sq) {
        d2Sq = d1Sq;
        d1Sq = distSq;
        bestId = id[cIdx];
      } else if (distSq < d2Sq) {
        d2Sq = distSq;
      }
    }
  }

  out.f1 = Math.sqrt(d1Sq);
  out.f2 = Math.sqrt(d2Sq);
  out.cellId = bestId;
}

// ---------------------------------------------------------------------------
// Canvas & Texture creation helpers
// ---------------------------------------------------------------------------

function createCanvasFromPixels(data: Uint8ClampedArray, size: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(size, size);
    img.data.set(data);
    ctx.putImageData(img, 0, 0);
  }
  return canvas;
}

function finalizeTexture(canvas: HTMLCanvasElement, srgb: boolean): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = ANISOTROPY;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Compute seamless OpenGL tangent-space normal map (+X right, +Y up, +Z out)
 * from a periodic heightfield using a 3x3 Sobel filter.
 */
function buildNormalPixelsFromHeight(
  height: Float32Array,
  size: number,
  strength: number,
  flipY = true,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(size * size * 4);
  const mask = size - 1;
  const ySign = flipY ? 1 : -1;

  for (let y = 0; y < size; y++) {
    const rowM = ((y - 1) & mask) * size;
    const row0 = y * size;
    const rowP = ((y + 1) & mask) * size;

    for (let x = 0; x < size; x++) {
      const xm = (x - 1) & mask;
      const xp = (x + 1) & mask;

      const tl = height[rowM + xm];
      const t = height[rowM + x];
      const tr = height[rowM + xp];
      const l = height[row0 + xm];
      const r = height[row0 + xp];
      const bl = height[rowP + xm];
      const b = height[rowP + x];
      const br = height[rowP + xp];

      // +u is +x; with flipY = true, +v is -y; with flipY = false (glTF UV space), +v is +y.
      const dX = tr + 2 * r + br - (tl + 2 * l + bl);
      const dY = (tl + 2 * t + tr - (bl + 2 * b + br)) * ySign;

      const nx0 = -dX * strength;
      const ny0 = -dY * strength;
      const invLen = 1 / Math.sqrt(nx0 * nx0 + ny0 * ny0 + 1);

      const idx = (row0 + x) * 4;
      out[idx] = clampByte((nx0 * invLen * 0.5 + 0.5) * 255);
      out[idx + 1] = clampByte((ny0 * invLen * 0.5 + 0.5) * 255);
      out[idx + 2] = clampByte((invLen * 0.5 + 0.5) * 255);
      out[idx + 3] = 255;
    }
  }

  return out;
}

function buildGrayscalePixels(values: Float32Array, size: number, normalPixels?: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(size * size * 4);
  const count = size * size;
  const mask = size - 1;
  for (let i = 0; i < count; i++) {
    let r = values[i];
    // Lightweight Toksvig normal-variance roughness compensation (B3.5): reduces grazing specular shimmer
    if (normalPixels) {
      const y = (i / size) | 0;
      const x = i & mask;
      let ax = 0, ay = 0, az = 0;
      for (let dy = -1; dy <= 1; dy += 2) {
        const ny = ((y + dy) & mask) * size;
        for (let dx = -1; dx <= 1; dx += 2) {
          const ni = (ny + ((x + dx) & mask)) * 4;
          ax += normalPixels[ni] / 127.5 - 1;
          ay += normalPixels[ni + 1] / 127.5 - 1;
          az += normalPixels[ni + 2] / 127.5 - 1;
        }
      }
      const avgLen = Math.min(1, Math.hypot(ax, ay, az) * 0.25);
      const variance = Math.max(0, 1 - avgLen);
      r = Math.min(1, Math.sqrt(r * r + 0.35 * variance));
    }
    const b = clampByte(r * 255);
    const idx = i * 4;
    out[idx] = b;
    out[idx + 1] = b;
    out[idx + 2] = b;
    out[idx + 3] = 255;
  }
  return out;
}

function makeTextureFromPixels(data: Uint8ClampedArray, size: number, srgb: boolean): THREE.Texture {
  if (typeof document === 'undefined') {
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  }
  return finalizeTexture(createCanvasFromPixels(data, size), srgb);
}

function assembleTextureSet(
  albedoPixels: Uint8ClampedArray,
  heightField: Float32Array,
  roughField: Float32Array,
  normalStrength: number,
): PBRTextureSet {
  const normalPixels = buildNormalPixelsFromHeight(heightField, TEX_SIZE, normalStrength);
  const roughPixels = buildGrayscalePixels(roughField, TEX_SIZE, normalPixels);

  return {
    map: makeTextureFromPixels(albedoPixels, TEX_SIZE, true),
    normalMap: makeTextureFromPixels(normalPixels, TEX_SIZE, false),
    roughnessMap: makeTextureFromPixels(roughPixels, TEX_SIZE, false),
  };
}

// ---------------------------------------------------------------------------
// 1. woodLog: Alpine cedar/pine wood grain, knots, annual rings, plank grooves
// ---------------------------------------------------------------------------

function generateWoodLog(): PBRTextureSet {
  const size = TEX_SIZE;
  const invSize = 1 / size;
  const albedo = new Uint8ClampedArray(size * size * 4);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  const planks = 4;
  const knots = [
    { u: 0.24, v: 0.13, invRx: 1 / 0.095, invRy: 1 / 0.042 },
    { u: 0.72, v: 0.39, invRx: 1 / 0.08, invRy: 1 / 0.036 },
    { u: 0.48, v: 0.86, invRx: 1 / 0.105, invRy: 1 / 0.045 },
  ];

  for (let y = 0; y < size; y++) {
    const v = y * invSize;
    const plankF = v * planks;
    const plankIdx = plankF | 0;
    const plankLocalV = plankF - plankIdx;
    const plankTone = (hash2i(plankIdx, 7, 101) - 0.5) * 0.09;
    const plankShiftU = hash2i(plankIdx, 19, 109) * 0.65;
    const seamU = (hash2i(plankIdx, 41, 137) * 0.8 + 0.1) % 1;

    const edgeDist = Math.min(plankLocalV, 1 - plankLocalV);
    const grooveMask = smoothstep(0.0, 0.068, edgeDist);
    const crown = Math.sin(plankLocalV * Math.PI);

    for (let x = 0; x < size; x++) {
      const u = x * invSize;
      const idx = y * size + x;
      const uShifted = u + plankShiftU >= 1 ? u + plankShiftU - 1 : u + plankShiftU;

      let duSeam = Math.abs(u - seamU);
      if (duSeam > 0.5) duSeam = 1 - duSeam;
      const buttSeam = smoothstep(0.0, 0.012, duSeam);

      let knotDeflect = 0;
      let knotDark = 0;
      for (let k = 0; k < knots.length; k++) {
        const kn = knots[k];
        let dv = Math.abs(v - kn.v);
        if (dv > 0.5) dv = 1 - dv;
        if (dv > 0.11) continue;
        let du = Math.abs(u - kn.u);
        if (du > 0.5) du = 1 - du;
        if (du > 0.24) continue;
        const sx = du * kn.invRx;
        const sy = dv * kn.invRy;
        const dSq = sx * sx + sy * sy;
        if (dSq < 4.84) {
          const d = Math.sqrt(dSq);
          knotDeflect += smoothstep(2.2, 0.0, d) * 1.45;
          knotDark = Math.max(knotDark, smoothstep(1.15, 0.18, d));
        }
      }

      const warp = periodicFbm(uShifted, v, 4, 8, 3, 211) * 0.42;
      const ringWave = 0.5 + 0.5 * Math.sin((v * 18 + plankIdx * 2.7 + warp * 5.2 + knotDeflect * 2.8) * Math.PI);
      const latewood = smoothstep(0.25, 0.85, ringWave);

      const fiber = periodicFbm(uShifted, v, 4, 32, 3, 277);
      const pores = periodicNoisePow2(uShifted, v, 16, 64, 313);

      const jointMask = grooveMask * (0.3 + 0.7 * buttSeam);

      const h =
        (0.32 + crown * 0.34 + latewood * 0.12 + fiber * 0.1 + pores * 0.04 - knotDark * 0.16) *
        (0.18 + 0.82 * jointMask);
      height[idx] = clamp01(h);

      // White-centered warm alpine cedar albedo (~0.88 mean sRGB)
      const lum =
        (0.98 + plankTone - latewood * 0.155 + (fiber - 0.5) * 0.105 - knotDark * 0.22) *
        (0.62 + 0.38 * jointMask);

      const p = idx * 4;
      albedo[p] = clampByte(lum * 255 * 1.015);
      albedo[p + 1] = clampByte(lum * 255 * 0.99);
      albedo[p + 2] = clampByte(lum * 255 * 0.95);
      albedo[p + 3] = 255;

      const rVal =
        0.74 +
        latewood * 0.1 +
        (1 - fiber) * 0.07 +
        knotDark * 0.12 +
        (1 - jointMask) * 0.24;
      rough[idx] = clamp01(rVal);
    }
  }

  return assembleTextureSet(albedo, height, rough, 3.6);
}

// ---------------------------------------------------------------------------
// 2. stoneMasonry: Alpine fireplace cobblestone masonry with deep mortar joints
// ---------------------------------------------------------------------------

function generateStoneMasonry(): PBRTextureSet {
  const size = TEX_SIZE;
  const invSize = 1 / size;
  const albedo = new Uint8ClampedArray(size * size * 4);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  const grid = createWorleyGrid(5, 5, 503, 0.72, 0.48);
  const cell: WorleyOut = { f1: 0, f2: 0, cellId: 0 };

  for (let y = 0; y < size; y++) {
    const v = y * invSize;
    for (let x = 0; x < size; x++) {
      const u = x * invSize;
      const idx = y * size + x;

      // Smooth organic domain warp so cobblestones look rounded & hand-laid
      const wx = (periodicFbm(u, v, 4, 4, 2, 401) - 0.5) * 0.044;
      const wy = (periodicFbm(u, v, 4, 4, 2, 449) - 0.5) * 0.044;
      let wu = u + wx;
      if (wu < 0) wu += 1;
      else if (wu >= 1) wu -= 1;
      let wv = v + wy;
      if (wv < 0) wv += 1;
      else if (wv >= 1) wv -= 1;

      sampleWorley(grid, wu, wv, cell);
      const border = cell.f2 - cell.f1;

      const stoneMask = smoothstep(0.055, 0.155, border);
      const stoneDome = smoothstep(0.05, 0.42, border);

      const stoneElev = 0.62 + cell.cellId * 0.24;
      const chipNoise = periodicFbm(u, v, 8, 8, 3, 541);
      const speckle = periodicNoisePow2(u, v, 64, 64, 607);
      const mortarGrit = periodicNoisePow2(u, v, 32, 32, 641);

      const hStone = stoneElev * (0.68 + 0.32 * stoneDome) + (chipNoise - 0.5) * 0.16 + (speckle - 0.5) * 0.045;
      const hMortar = 0.08 + mortarGrit * 0.08;
      height[idx] = clamp01(lerp(hMortar, hStone, stoneMask));

      // Per-stone warm grey / slate / ochre mineral tint (white-centered ~0.86 mean sRGB)
      let rTint = 1.0;
      let gTint = 0.995;
      let bTint = 0.98;
      if (cell.cellId < 0.33) {
        rTint = 1.03;
        gTint = 0.99;
        bTint = 0.92;
      } else if (cell.cellId > 0.68) {
        rTint = 0.96;
        gTint = 0.98;
        bTint = 1.02;
      }

      const stoneLum =
        0.92 +
        (cell.cellId - 0.5) * 0.13 +
        (chipNoise - 0.5) * 0.1 +
        (speckle > 0.88 ? 0.07 : speckle < 0.1 ? -0.1 : 0);
      const mortarLum = 0.59 + mortarGrit * 0.11;

      const finalLum = lerp(mortarLum, stoneLum, stoneMask);
      const p = idx * 4;
      albedo[p] = clampByte(finalLum * lerp(0.99, rTint, stoneMask) * 255);
      albedo[p + 1] = clampByte(finalLum * lerp(0.98, gTint, stoneMask) * 255);
      albedo[p + 2] = clampByte(finalLum * lerp(0.95, bTint, stoneMask) * 255);
      albedo[p + 3] = 255;

      const quartzGlint = speckle > 0.92 ? -0.14 : 0;
      const rStone = 0.82 + (1 - chipNoise) * 0.12 + quartzGlint;
      rough[idx] = clamp01(lerp(0.98, rStone, stoneMask));
    }
  }

  return assembleTextureSet(albedo, height, rough, 5.2);
}

// ---------------------------------------------------------------------------
// 3. treeBark: Deeply furrowed vertical conifer bark + alpine lichen flecks
// ---------------------------------------------------------------------------

function generateTreeBark(): PBRTextureSet {
  const size = TEX_SIZE;
  const invSize = 1 / size;
  const albedo = new Uint8ClampedArray(size * size * 4);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y * invSize;
    for (let x = 0; x < size; x++) {
      const u = x * invSize;
      const idx = y * size + x;

      const warpU = (periodicFbm(u, v, 4, 4, 2, 701) - 0.5) * 0.078;
      let wu = u + warpU;
      if (wu < 0) wu += 1;
      else if (wu >= 1) wu -= 1;

      const primaryRidge = periodicRidgedFbm(wu, v, 16, 4, 3, 733);
      const plateBreak = periodicRidgedFbm(u, v, 8, 16, 2, 809);
      const fineRough = periodicNoisePow2(u, v, 64, 32, 853);

      const fissure = smoothstep(0.16, 0.72, primaryRidge);
      const flake = smoothstep(0.12, 0.45, plateBreak);
      const h = fissure * (0.74 + 0.26 * flake) + (fineRough - 0.5) * 0.08;
      height[idx] = clamp01(h);

      // Pale alpine lichen flecks mostly on raised bark plates
      const lichenField = periodicFbm(u, v, 8, 8, 2, 887);
      const lichenMask = smoothstep(0.68, 0.78, lichenField) * smoothstep(0.45, 0.75, fissure);

      // White-centered bark albedo (~0.85 mean sRGB) so dark spruce bark stays legible
      const barkLum = 0.67 + fissure * 0.3 + (flake - 0.5) * 0.07 + (fineRough - 0.5) * 0.06;
      const r = lerp(barkLum * 1.02, 0.94, lichenMask * 0.52);
      const g = lerp(barkLum * 0.99, 0.99, lichenMask * 0.52);
      const b = lerp(barkLum * 0.95, 0.92, lichenMask * 0.52);

      const p = idx * 4;
      albedo[p] = clampByte(r * 255);
      albedo[p + 1] = clampByte(g * 255);
      albedo[p + 2] = clampByte(b * 255);
      albedo[p + 3] = 255;

      rough[idx] = clamp01(0.98 - fissure * 0.09 + (1 - fineRough) * 0.05);
    }
  }

  return assembleTextureSet(albedo, height, rough, 4.9);
}

// ---------------------------------------------------------------------------
// 4. pineNeedles: Dense overlapping conifer needle tufts with crisp normals
// ---------------------------------------------------------------------------

function generatePineNeedles(): PBRTextureSet {
  const size = TEX_SIZE;
  const invSize = 1 / size;
  const albedo = new Uint8ClampedArray(size * size * 4);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  // Shadowed canopy understory baseline
  for (let y = 0; y < size; y++) {
    const v = y * invSize;
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const baseN = periodicFbm(x * invSize, v, 8, 8, 2, 919);
      height[i] = 0.08 + baseN * 0.14;
      rough[i] = 0.96;
      const p = i * 4;
      const lum = (0.68 + baseN * 0.13) * 255;
      albedo[p] = clampByte(lum * 0.93);
      albedo[p + 1] = clampByte(lum * 1.0);
      albedo[p + 2] = clampByte(lum * 0.96);
      albedo[p + 3] = 255;
    }
  }

  // Stamp 3 depth layers of dense overlapping periodic conifer needle tufts
  const tuftCount = 320;
  for (let t = 0; t < tuftCount; t++) {
    const layer = t / tuftCount;
    const cx = hash2i(t, 1, 971) * size;
    const cy = hash2i(t, 2, 997) * size;
    const baseAngle = hash2i(t, 3, 1019) * Math.PI * 2;
    const needlesInTuft = 9 + ((hash2i(t, 4, 1039) * 6) | 0);
    const toneSeed = hash2i(t, 5, 1063);

    // Subtle dark / emerald / frosty blue-green micro-variation (white-centered ~0.86 mean)
    let tintR = 0.95;
    let tintG = 1.02;
    let tintB = 0.96;
    if (toneSeed < 0.34) {
      tintR = 0.91;
      tintG = 1.0;
      tintB = 1.03;
    } else if (toneSeed > 0.72) {
      tintR = 0.99;
      tintG = 1.03;
      tintB = 0.92;
    }

    const baseHeight = 0.24 + layer * 0.68;
    const baseLum = 0.77 + layer * 0.24;
    const baseRough = lerp(0.94, 0.72, layer);

    for (let n = 0; n < needlesInTuft; n++) {
      const fanFrac = needlesInTuft > 1 ? n / (needlesInTuft - 1) - 0.5 : 0;
      const jitter = (hash2i(t * 17 + n, 9, 1091) - 0.5) * 0.22;
      const angle = baseAngle + fanFrac * 1.55 + jitter;
      const len = 10 + hash2i(t * 17 + n, 13, 1117) * 11;
      const dx = Math.cos(angle);
      const dy = Math.sin(angle);
      const pxPerp = -dy * 0.65;
      const pyPerp = dx * 0.65;

      const steps = Math.ceil(len * 1.25);
      const invSteps = 1 / steps;
      for (let s = 0; s <= steps; s++) {
        const frac = s * invSteps;
        const fx = cx + dx * (frac * len);
        const fy = cy + dy * (frac * len);

        const spineH = baseHeight + Math.sin(frac * Math.PI) * 0.14 + frac * 0.06;
        const needleLum = baseLum * (0.88 + frac * 0.17);

        for (let w = -1; w <= 1; w++) {
          const sx = Math.round(fx + pxPerp * w) & TEX_MASK;
          const sy = Math.round(fy + pyPerp * w) & TEX_MASK;
          const idx = sy * size + sx;
          const hVal = clamp01(spineH - (w === 0 ? 0 : 0.09));

          if (hVal >= height[idx] - 0.04) {
            height[idx] = Math.max(height[idx], hVal);
            rough[idx] = clamp01(baseRough + (w === 0 ? 0 : 0.06));
            const p = idx * 4;
            const shade = w === 0 ? 1.0 : 0.92;
            albedo[p] = clampByte(needleLum * shade * tintR * 255);
            albedo[p + 1] = clampByte(needleLum * shade * tintG * 255);
            albedo[p + 2] = clampByte(needleLum * shade * tintB * 255);
            albedo[p + 3] = 255;
          }
        }
      }
    }
  }

  return assembleTextureSet(albedo, height, rough, 4.7);
}

// ---------------------------------------------------------------------------
// 5. graniteRock: Fractured alpine granite, sharp cracks, quartz, frost crevices
// ---------------------------------------------------------------------------

function generateGraniteRock(): PBRTextureSet {
  const size = TEX_SIZE;
  const invSize = 1 / size;
  const albedo = new Uint8ClampedArray(size * size * 4);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  const majorGrid = createWorleyGrid(4, 4, 1277, 0.88);
  const minorGrid = createWorleyGrid(8, 8, 1303, 0.85);
  const majorCell: WorleyOut = { f1: 0, f2: 0, cellId: 0 };
  const minorCell: WorleyOut = { f1: 0, f2: 0, cellId: 0 };

  for (let y = 0; y < size; y++) {
    const v = y * invSize;
    for (let x = 0; x < size; x++) {
      const u = x * invSize;
      const idx = y * size + x;

      const wx = (periodicFbm(u, v, 4, 4, 2, 1201) - 0.5) * 0.075;
      const wy = (periodicFbm(u, v, 4, 4, 2, 1237) - 0.5) * 0.075;
      let wu = u + wx;
      if (wu < 0) wu += 1;
      else if (wu >= 1) wu -= 1;
      let wv = v + wy;
      if (wv < 0) wv += 1;
      else if (wv >= 1) wv -= 1;

      sampleWorley(majorGrid, wu, wv, majorCell);
      sampleWorley(minorGrid, wu, wv, minorCell);

      const majorEdge = majorCell.f2 - majorCell.f1;
      const majorCrack = smoothstep(0.012, 0.075, majorEdge);
      const minorCrack = smoothstep(0.015, 0.09, minorCell.f2 - minorCell.f1);

      const rockMacro = periodicFbm(u, v, 8, 8, 3, 1361);
      const crystalA = periodicNoisePow2(u, v, 64, 64, 1451);
      const crystalB = periodicNoisePow2(u, v, 128, 128, 1489);

      const facetHeight =
        (0.48 + majorCell.cellId * 0.25 + rockMacro * 0.26) *
        (0.24 + 0.76 * majorCrack) *
        (0.64 + 0.36 * minorCrack);
      const crystalMicro = (crystalA - 0.5) * 0.08 + (crystalB - 0.5) * 0.04;
      height[idx] = clamp01(facetHeight + crystalMicro);

      const quartz = crystalA > 0.85 && crystalB > 0.65 ? 1 : 0;
      const mica = crystalA < 0.14 ? 1 : 0;

      // Frost-dusted crevices along crack edges
      const crackRim = (1 - majorCrack) * smoothstep(0.0, 0.045, majorEdge);
      const frostMask = clamp01((crackRim * 1.45 + (1 - minorCrack) * 0.42) * smoothstep(0.36, 0.72, rockMacro));

      const crackAO = (0.64 + 0.36 * majorCrack) * (0.84 + 0.16 * minorCrack);
      const rockLum =
        (0.91 + (majorCell.cellId - 0.5) * 0.12 + (rockMacro - 0.5) * 0.12 + quartz * 0.13 - mica * 0.15) *
        crackAO;

      const r = lerp(rockLum * 0.99, 0.98, frostMask * 0.8);
      const g = lerp(rockLum * 1.0, 0.995, frostMask * 0.8);
      const b = lerp(rockLum * 1.02, 1.0, frostMask * 0.8);

      const p = idx * 4;
      albedo[p] = clampByte(r * 255);
      albedo[p + 1] = clampByte(g * 255);
      albedo[p + 2] = clampByte(b * 255);
      albedo[p + 3] = 255;

      const baseRough = 0.88 + (1 - majorCrack) * 0.1 - quartz * 0.26 + mica * 0.06;
      rough[idx] = clamp01(lerp(baseRough, 0.68, frostMask * 0.65));
    }
  }

  return assembleTextureSet(albedo, height, rough, 4.6);
}

// ---------------------------------------------------------------------------
// 5b. ashlarBrick: Staggered running-bond cut stone blocks / alpine brickwork
// ---------------------------------------------------------------------------

function generateAshlarBrick(): PBRTextureSet {
  const size = TEX_SIZE;
  const invSize = 1 / size;
  const albedo = new Uint8ClampedArray(size * size * 4);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  const courses = 8;
  const cols = 4;

  for (let y = 0; y < size; y++) {
    const v = y * invSize;
    const rowF = v * courses;
    const rowIdx = rowF | 0;
    const rowLocal = rowF - rowIdx;
    const stagger = (rowIdx & 1) === 1 ? 0.5 : 0.0;

    // Slight organic horizontal mortar wobble
    const dyEdge = Math.min(rowLocal, 1 - rowLocal);

    for (let x = 0; x < size; x++) {
      const u = x * invSize;
      const idx = y * size + x;

      const wobble = (periodicNoisePow2(u, v, 16, 16, 2111) - 0.5) * 0.018;
      const colF = (u + stagger / cols) * cols;
      const colIdx = (colF | 0) % cols;
      const colLocal = colF - Math.floor(colF);
      const dxEdge = Math.min(colLocal, 1 - colLocal);

      // Account for 2:1 block aspect ratio so vertical & horizontal joints match visually
      const distMortar = Math.min(dyEdge + wobble, (dxEdge + wobble) * 1.9);
      const blockMask = smoothstep(0.055, 0.145, distMortar);
      const bevelMask = smoothstep(0.055, 0.24, distMortar);

      const id = hash2i(colIdx, rowIdx, 2203);
      const id2 = hash2i(colIdx + 17, rowIdx + 31, 2237);
      const chisel = periodicFbm(u, v, 16, 16, 3, 2281);
      const grit = periodicNoisePow2(u, v, 64, 64, 2311);
      const pit = periodicNoisePow2(u, v, 32, 32, 2351);
      const microPit = pit < 0.08 ? -0.14 : 0;

      const blockElev = 0.64 + (id - 0.5) * 0.16;
      const hStone = blockElev * (0.72 + 0.28 * bevelMask) + (chisel - 0.5) * 0.14 + (grit - 0.5) * 0.05 + microPit;
      const hMortar = 0.12 + grit * 0.08;
      height[idx] = clamp01(lerp(hMortar, hStone, blockMask));

      // White-centered (~0.88 sRGB) mineral variation so material color tints cleanly
      let rTint = 1.0;
      let gTint = 0.995;
      let bTint = 0.985;
      if (id2 < 0.34) {
        rTint = 1.04;
        gTint = 0.99;
        bTint = 0.93;
      } else if (id2 > 0.68) {
        rTint = 0.95;
        gTint = 0.98;
        bTint = 1.03;
      }

      const stoneLum = 0.93 + (id - 0.5) * 0.215 + (chisel - 0.5) * 0.14 + (grit - 0.5) * 0.06 + microPit * 0.6;
      const mortarLum = 0.53 + grit * 0.10;
      const lum = lerp(mortarLum, stoneLum, blockMask);

      const p = idx * 4;
      albedo[p] = clampByte(lum * lerp(0.98, rTint, blockMask) * 255);
      albedo[p + 1] = clampByte(lum * lerp(0.98, gTint, blockMask) * 255);
      albedo[p + 2] = clampByte(lum * lerp(0.96, bTint, blockMask) * 255);
      albedo[p + 3] = 255;

      const rStone = 0.78 + (1 - chisel) * 0.14 + (microPit < 0 ? 0.08 : 0);
      rough[idx] = clamp01(lerp(0.98, rStone, blockMask));
    }
  }

  return assembleTextureSet(albedo, height, rough, 6.2);
}

// ---------------------------------------------------------------------------
// 5c. roofShingle: Overlapping scalloped beaver-tail Alpine roof tiles
// ---------------------------------------------------------------------------

function generateRoofShingle(): PBRTextureSet {
  const size = TEX_SIZE;
  const invSize = 1 / size;
  const albedo = new Uint8ClampedArray(size * size * 4);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  const courses = 8;
  const cols = 8;

  for (let y = 0; y < size; y++) {
    const v = y * invSize;
    const rowF = v * courses;
    const rowIdx = rowF | 0;
    const rowLocal = rowF - rowIdx; // 0 = bottom drip edge, 1 = under upper tile
    const stagger = (rowIdx & 1) === 1 ? 0.5 : 0.0;

    for (let x = 0; x < size; x++) {
      const u = x * invSize;
      const idx = y * size + x;

      const colF = u * cols + stagger;
      const colIdx = (colF | 0) % cols;
      const colLocal = colF - Math.floor(colF); // 0..1 across tile width

      // Check overlap with scalloped curve from upper row
      const xCenter = (colLocal - 0.5) * 2.0; // -1..1
      const scallopBottom = 0.24 * (1 - xCenter * xCenter); // rounded beaver-tail tip
      const sideGap = smoothstep(0.015, 0.09, Math.min(colLocal, 1 - colLocal));

      // Shingle ramp (higher toward drip tip so overlapping edge catches crisp shadow & highlight)
      const inTile = rowLocal >= scallopBottom ? 1.0 : 0.0;
      const effectiveRow = inTile > 0.5 ? rowIdx : (rowIdx + courses - 1) % courses;
      const effectiveCol = inTile > 0.5 ? colIdx : (Math.floor(u * cols + ((effectiveRow & 1) === 1 ? 0.5 : 0.0))) % cols;
      const localV = inTile > 0.5 ? rowLocal - scallopBottom : 1.0 + rowLocal - scallopBottom;

      const tileId = hash2i(effectiveCol, effectiveRow, 2411);
      const grain = periodicNoisePow2(u, v, 32, 16, 2467);
      const ridge = Math.sin(colLocal * Math.PI) * 0.1;
      const dripShadow = smoothstep(0.0, 0.16, Math.max(0, rowLocal - scallopBottom));
      const underShadow = inTile > 0.5 ? 1.0 : 0.72 + localV * 0.12;

      const h = clamp01((0.36 + (1 - Math.min(1, localV)) * 0.42 + ridge + (grain - 0.5) * 0.08) * (0.65 + 0.35 * sideGap));
      height[idx] = h;

      // Fine lichen in damp overlap seams, tinted by the underlying slate.
      const lum =
        (0.92 + (tileId - 0.5) * 0.18 + (grain - 0.5) * 0.08) *
        (0.76 + 0.24 * sideGap) *
        (0.74 + 0.26 * (inTile > 0.5 ? dripShadow : underShadow));

      const p = idx * 4;
      const moss = smoothstep(0.55, 0.89, grain) * (1 - 0.7 * dripShadow);
      albedo[p] = clampByte(lum * 255 * (1 - 0.13 * moss));
      albedo[p + 1] = clampByte(lum * 255);
      albedo[p + 2] = clampByte(lum * 255 * (1 - 0.22 * moss));
      albedo[p + 3] = 255;

      rough[idx] = clamp01(0.58 + (tileId * 0.16) + (1 - sideGap) * 0.12 + (1 - grain) * 0.06);
    }
  }

  return assembleTextureSet(albedo, height, rough, 5.4);
}

// ---------------------------------------------------------------------------
// 5d. plasterWall: Hand-troweled European lime stucco
// ---------------------------------------------------------------------------

function generatePlasterWall(): PBRTextureSet {
  const size = TEX_SIZE;
  const invSize = 1 / size;
  const albedo = new Uint8ClampedArray(size * size * 4);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y * invSize;
    for (let x = 0; x < size; x++) {
      const u = x * invSize;
      const idx = y * size + x;

      const sweep = periodicFbm(u, v, 4, 4, 3, 2617);
      const trowel = periodicRidgedFbm(u, v, 8, 4, 2, 2671);
      const sand = periodicNoisePow2(u, v, 64, 64, 2713);

      const h = 0.48 + (sweep - 0.5) * 0.22 + (trowel - 0.5) * 0.12 + (sand - 0.5) * 0.06;
      height[idx] = clamp01(h);

      const lum = 0.94 + (sweep - 0.5) * 0.07 + (sand - 0.5) * 0.04;
      const p = idx * 4;
      albedo[p] = clampByte(lum * 1.01 * 255);
      albedo[p + 1] = clampByte(lum * 1.0 * 255);
      albedo[p + 2] = clampByte(lum * 0.98 * 255);
      albedo[p + 3] = 255;

      rough[idx] = clamp01(0.84 + (1 - trowel) * 0.08 + sand * 0.05);
    }
  }

  return assembleTextureSet(albedo, height, rough, 2.2);
}

// ---------------------------------------------------------------------------
// 6. reindeerFur: Directional fine brushed fur strands + warm tonal softness
// ---------------------------------------------------------------------------

function generateReindeerFur(): PBRTextureSet {
  const size = TEX_SIZE;
  const invSize = 1 / size;
  const albedo = new Uint8ClampedArray(size * size * 4);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y * invSize;
    for (let x = 0; x < size; x++) {
      const u = x * invSize;
      const idx = y * size + x;
      const clump = periodicFbm(u, v, 8, 4, 2, 1601);
      const fine = periodicNoisePow2(u, v, 32, 8, 1637);
      height[idx] = 0.28 + clump * 0.24 + fine * 0.18;
      rough[idx] = 0.92;
      const lum = 0.87 + (clump - 0.5) * 0.09 + (fine - 0.5) * 0.06;
      const p = idx * 4;
      albedo[p] = clampByte(lum * 1.02 * 255);
      albedo[p + 1] = clampByte(lum * 0.99 * 255);
      albedo[p + 2] = clampByte(lum * 0.955 * 255);
      albedo[p + 3] = 255;
    }
  }

  const strandCount = 1500;
  for (let s = 0; s < strandCount; s++) {
    const layer = s / strandCount;
    const su = hash2i(s, 1, 1709);
    const sv = hash2i(s, 2, 1741);
    const flow = (periodicNoisePow2(su, sv, 4, 4, 1777) - 0.5) * 0.36;
    const len = 9 + hash2i(s, 3, 1811) * 11;
    const dx = Math.sin(flow);
    const dy = Math.cos(flow);
    const toneVar = (hash2i(s, 4, 1847) - 0.5) * 0.12;

    const x0 = su * size;
    const y0 = sv * size;
    const steps = Math.ceil(len * 1.2);
    const invSteps = 1 / steps;

    for (let k = 0; k <= steps; k++) {
      const t = k * invSteps;
      const arch = Math.sin(t * Math.PI);
      const sx = Math.round(x0 + dx * t * len) & TEX_MASK;
      const sy = Math.round(y0 + dy * t * len) & TEX_MASK;
      const idx = sy * size + sx;

      const strandH = clamp01(0.38 + layer * 0.44 + arch * 0.16);
      if (strandH >= height[idx] - 0.05) {
        height[idx] = lerp(height[idx], strandH, 0.72);
        rough[idx] = clamp01(lerp(0.92, 0.78, arch * 0.7 + layer * 0.3));

        const lum = clamp01(0.86 + layer * 0.09 + arch * 0.05 + toneVar);
        const p = idx * 4;
        albedo[p] = clampByte(lum * 1.02 * 255);
        albedo[p + 1] = clampByte(lum * 0.99 * 255);
        albedo[p + 2] = clampByte(lum * 0.95 * 255);
        albedo[p + 3] = 255;
      }
    }
  }

  return assembleTextureSet(albedo, height, rough, 2.5);
}

// ---------------------------------------------------------------------------
// 7. knittedWool: Cozy ribbed/cable-knit wool stitch pattern
// ---------------------------------------------------------------------------

function generateKnittedWool(): PBRTextureSet {
  const size = TEX_SIZE;
  const invSize = 1 / size;
  const albedo = new Uint8ClampedArray(size * size * 4);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  const cols = 16;
  const rows = 24;

  for (let y = 0; y < size; y++) {
    const v = y * invSize;
    for (let x = 0; x < size; x++) {
      const u = x * invSize;
      const idx = y * size + x;

      const colPos = u * cols;
      const colIdx = colPos | 0;
      const cx = colPos - colIdx;
      const isPurlRib = (colIdx & 3) === 3;

      const rowPos = v * rows + (isPurlRib ? 0.5 : 0);
      const cy = rowPos - (rowPos | 0);

      const halfX = cx < 0.5 ? cx * 2 : (1 - cx) * 2;
      const stitchDiag = (cy + halfX * 0.55) % 1;
      const yarnCross = Math.sin(halfX * Math.PI);
      const yarnLoop = Math.sin(stitchDiag * Math.PI);

      const plyTwist = 0.5 + 0.5 * Math.sin((cx * 4 + cy * 3) * Math.PI * 2);
      const woolFuzz = periodicFbm(u, v, 32, 32, 2, 1907);

      let stitchHeight: number;
      if (isPurlRib) {
        const purlBump = Math.sin(cy * Math.PI) * Math.sin(cx * Math.PI);
        stitchHeight = 0.14 + purlBump * 0.34 + (woolFuzz - 0.5) * 0.08;
      } else {
        const centerBoost = (colIdx & 3) === 1 ? 0.14 : 0.04;
        const vGroove = smoothstep(0.0, 0.14, Math.abs(cx - 0.5));
        const colEdge = smoothstep(0.0, 0.12, Math.min(cx, 1 - cx));
        stitchHeight =
          (0.32 + centerBoost + yarnCross * yarnLoop * 0.48 + plyTwist * 0.05) *
            (0.45 + 0.55 * vGroove) *
            (0.5 + 0.5 * colEdge) +
          (woolFuzz - 0.5) * 0.07;
      }

      height[idx] = clamp01(stitchHeight);

      const lum = clamp01(0.76 + stitchHeight * 0.23 + (woolFuzz - 0.5) * 0.06);
      const p = idx * 4;
      albedo[p] = clampByte(lum * 1.01 * 255);
      albedo[p + 1] = clampByte(lum * 1.0 * 255);
      albedo[p + 2] = clampByte(lum * 0.98 * 255);
      albedo[p + 3] = 255;

      rough[idx] = clamp01(0.99 - stitchHeight * 0.11 + (woolFuzz - 0.5) * 0.05);
    }
  }

  return assembleTextureSet(albedo, height, rough, 3.9);
}

// ---------------------------------------------------------------------------
// 8. wovenFabric: Soft alpine plaid/linen weave for cushions, pillows, rugs
// ---------------------------------------------------------------------------

function generateWovenFabric(): PBRTextureSet {
  const size = TEX_SIZE;
  const invSize = 1 / size;
  const albedo = new Uint8ClampedArray(size * size * 4);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  const threads = 32;

  for (let y = 0; y < size; y++) {
    const v = y * invSize;
    const ty = v * threads;
    const iy = ty | 0;
    const fy = ty - iy;
    const weftProfile = Math.sin(fy * Math.PI);
    const bandV = Math.abs(Math.sin(v * Math.PI * 4)) > 0.86 ? 1 : 0;
    const fineV = Math.abs(Math.sin(v * Math.PI * 8)) > 0.95 ? 1 : 0;

    for (let x = 0; x < size; x++) {
      const u = x * invSize;
      const idx = y * size + x;
      const tx = u * threads;
      const ix = tx | 0;
      const fx = tx - ix;

      const warpOver = ((ix + iy) & 1) === 0;
      const warpProfile = Math.sin(fx * Math.PI);

      const overHeight = warpOver
        ? warpProfile * (0.72 + 0.28 * weftProfile)
        : weftProfile * (0.72 + 0.28 * warpProfile);

      const slub = periodicFbm(u, v, 16, 16, 2, 2017);
      const microFiber = periodicNoisePow2(u, v, 64, 64, 2053);

      const h = 0.22 + overHeight * 0.64 + (slub - 0.5) * 0.1 + (microFiber - 0.5) * 0.05;
      height[idx] = clamp01(h);

      const bandU = Math.abs(Math.sin(u * Math.PI * 4)) > 0.86 ? 1 : 0;
      const fineStripe = fineV || (Math.abs(Math.sin(u * Math.PI * 8)) > 0.95 ? 1 : 0);

      const plaidMod = (bandU + bandV) * -0.045 + fineStripe * 0.045;
      const threadShade = warpOver ? 0.025 : -0.025;
      const lum = clamp01(0.84 + overHeight * 0.13 + plaidMod + threadShade + (slub - 0.5) * 0.06);

      const p = idx * 4;
      albedo[p] = clampByte(lum * 1.01 * 255);
      albedo[p + 1] = clampByte(lum * 1.0 * 255);
      albedo[p + 2] = clampByte(lum * 0.985 * 255);
      albedo[p + 3] = 255;

      rough[idx] = clamp01(0.97 - overHeight * 0.09 + (1 - microFiber) * 0.04);
    }
  }

  return assembleTextureSet(albedo, height, rough, 2.9);
}

// ---------------------------------------------------------------------------
// 9. Alpha-cutout Pine-Needle Frond Texture (512x512 Albedo+Alpha + Normal)
//    glTF UV space (flipY = false): base stem at bottom (y=H-1, v=1), tip at top (y=0, v=0)
// ---------------------------------------------------------------------------

function generatePineFrondTexture(): PineFrondTextureSet {
  const size = 512;
  const count = size * size;
  const albedo = new Uint8ClampedArray(count * 4);
  const height = new Float32Array(count);

  // Pre-fill transparent background with spruce-green RGB so mipmap/linear filtering never shows black edges
  for (let i = 0; i < count; i++) {
    const p = i * 4;
    albedo[p] = 36;
    albedo[p + 1] = 74;
    albedo[p + 2] = 48;
    albedo[p + 3] = 0;
  }

  const stampPixel = (
    px: number,
    py: number,
    h: number,
    r: number,
    g: number,
    b: number,
    a: number,
  ): void => {
    if (px < 1 || px >= size - 1 || py < 1 || py >= size - 1) return;
    const idx = py * size + px;
    const prevH = height[idx];
    const p = idx * 4;
    const prevA = albedo[p + 3] / 255;

    if (h >= prevH - 0.03 || prevA < 0.15) {
      const blend = h >= prevH ? a : a * 0.55;
      const outA = Math.max(prevA, a);
      if (prevA < 0.05) {
        albedo[p] = clampByte(r);
        albedo[p + 1] = clampByte(g);
        albedo[p + 2] = clampByte(b);
      } else {
        albedo[p] = clampByte(lerp(albedo[p], r, blend));
        albedo[p + 1] = clampByte(lerp(albedo[p + 1], g, blend));
        albedo[p + 2] = clampByte(lerp(albedo[p + 2], b, blend));
      }
      albedo[p + 3] = clampByte(outA * 255);
      if (h > prevH) height[idx] = h;
    }
  };

  interface TwigSegment {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    cx: number;
    cy: number;
    r0: number;
    r1: number;
    needleLen: number;
    needleCount: number;
    depthBias: number;
    seed: number;
  }

  const twigs: TwigSegment[] = [];

  // Central spruce rachis from bottom stem (256, 496) to pointed apex (256, 36)
  twigs.push({
    x0: 256,
    y0: 496,
    x1: 254,
    y1: 38,
    cx: 263,
    cy: 268,
    r0: 5.2,
    r1: 1.5,
    needleLen: 26,
    needleCount: 150,
    depthBias: 0.42,
    seed: 3101,
  });

  // 14 paired/alternating lateral shoots forming a rich alpine conifer spray
  const pairSpecs = [
    { t: 0.13, len: 146, spread: 0.88, lift: 0.58, nLen: 27, nCnt: 68 },
    { t: 0.24, len: 178, spread: 0.94, lift: 0.64, nLen: 28, nCnt: 76 },
    { t: 0.36, len: 168, spread: 0.90, lift: 0.68, nLen: 26, nCnt: 72 },
    { t: 0.49, len: 148, spread: 0.84, lift: 0.72, nLen: 25, nCnt: 64 },
    { t: 0.62, len: 122, spread: 0.76, lift: 0.76, nLen: 23, nCnt: 54 },
    { t: 0.75, len: 92, spread: 0.66, lift: 0.80, nLen: 20, nCnt: 44 },
    { t: 0.87, len: 56, spread: 0.54, lift: 0.86, nLen: 17, nCnt: 30 },
  ];

  const evalMain = (t: number): { x: number; y: number } => {
    const mt = 1 - t;
    return {
      x: mt * mt * 256 + 2 * mt * t * 263 + t * t * 254,
      y: mt * mt * 496 + 2 * mt * t * 268 + t * t * 38,
    };
  };

  for (let i = 0; i < pairSpecs.length; i++) {
    const sp = pairSpecs[i];
    for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
      const side = sideIdx === 0 ? -1 : 1;
      const seed = 3300 + i * 97 + sideIdx * 43;
      const tJitter = sp.t + (hash2i(i, sideIdx, 3203) - 0.5) * 0.045;
      const p0 = evalMain(clamp01(tJitter));
      const len = sp.len * (0.91 + hash2i(i, sideIdx, 3229) * 0.18);
      const dx = side * sp.spread;
      const dy = -sp.lift;
      const invD = 1 / Math.hypot(dx, dy);
      const ux = dx * invD;
      const uy = dy * invD;

      const x1 = Math.max(24, Math.min(size - 24, p0.x + ux * len));
      const y1 = Math.max(24, Math.min(size - 24, p0.y + uy * len));
      const cx = (p0.x + x1) * 0.5 + side * len * 0.06;
      const cy = (p0.y + y1) * 0.5 + len * 0.08;

      twigs.push({
        x0: p0.x,
        y0: p0.y,
        x1,
        y1,
        cx,
        cy,
        r0: lerp(3.4, 1.8, sp.t),
        r1: 1.1,
        needleLen: sp.nLen,
        needleCount: sp.nCnt,
        depthBias: 0.34 + (1 - sp.t) * 0.14,
        seed,
      });

      // Secondary forklets on lower & mid shoots for full feathery alpine boughs
      if (i <= 4) {
        const subT = 0.42 + hash2i(i, sideIdx, 3251) * 0.16;
        const smt = 1 - subT;
        const sx0 = smt * smt * p0.x + 2 * smt * subT * cx + subT * subT * x1;
        const sy0 = smt * smt * p0.y + 2 * smt * subT * cy + subT * subT * y1;
        const subLen = len * (0.44 + hash2i(i, sideIdx, 3271) * 0.12);
        const subAng = Math.atan2(uy, ux) + side * 0.42;
        const sx1 = Math.max(20, Math.min(size - 20, sx0 + Math.cos(subAng) * subLen));
        const sy1 = Math.max(20, Math.min(size - 20, sy0 + Math.sin(subAng) * subLen));
        twigs.push({
          x0: sx0,
          y0: sy0,
          x1: sx1,
          y1: sy1,
          cx: (sx0 + sx1) * 0.5,
          cy: (sy0 + sy1) * 0.5 + subLen * 0.05,
          r0: 1.9,
          r1: 0.9,
          needleLen: sp.nLen * 0.82,
          needleCount: Math.round(sp.nCnt * 0.52),
          depthBias: 0.30,
          seed: seed + 509,
        });
      }
    }
  }

  // Helper to evaluate a quadratic Bezier twig and its tangent
  const evalTwig = (
    tw: TwigSegment,
    t: number,
  ): { x: number; y: number; tx: number; ty: number } => {
    const mt = 1 - t;
    const x = mt * mt * tw.x0 + 2 * mt * t * tw.cx + t * t * tw.x1;
    const y = mt * mt * tw.y0 + 2 * mt * t * tw.cy + t * t * tw.y1;
    const dtx = 2 * mt * (tw.cx - tw.x0) + 2 * t * (tw.x1 - tw.cx);
    const dty = 2 * mt * (tw.cy - tw.y0) + 2 * t * (tw.y1 - tw.cy);
    const invL = 1 / Math.max(1e-4, Math.hypot(dtx, dty));
    return { x, y, tx: dtx * invL, ty: dty * invL };
  };

  const paintNeedle = (
    ox: number,
    oy: number,
    ang: number,
    len: number,
    halfW: number,
    baseH: number,
    rBase: number,
    gBase: number,
    bBase: number,
    frostAmount: number,
  ): void => {
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    const nx = -dy;
    const ny = dx;
    const steps = Math.ceil(len * 1.45);
    const invSteps = 1 / Math.max(1, steps);

    for (let s = 0; s <= steps; s++) {
      const f = s * invSteps;
      // Gently curved tapered conifer needle profile
      const bend = f * f * 2.2 * (ang > -Math.PI * 0.5 ? 1 : -1);
      const px = ox + dx * (f * len) + nx * bend;
      const py = oy + dy * (f * len) + ny * bend;

      const widthProfile = Math.sin(Math.pow(f, 0.65) * Math.PI * 0.92 + 0.14);
      const curW = Math.max(0.55, halfW * widthProfile);
      const iSpan = Math.ceil(curW);

      // Natural needle shading: darker at stem attachment, luminous along body, frost at tip
      const alongShade = 0.72 + f * 0.36;
      const tipFrost = frostAmount > 0 ? smoothstep(0.54, 0.95, f) * frostAmount : 0;

      const nr = lerp(rBase * alongShade, 232, tipFrost);
      const ng = lerp(gBase * alongShade, 243, tipFrost);
      const nb = lerp(bBase * alongShade, 254, tipFrost);
      const spineH = clamp01(baseH + Math.sin(f * Math.PI) * 0.16 + tipFrost * 0.12);

      for (let w = -iSpan; w <= iSpan; w++) {
        const dist = Math.abs(w) / curW;
        if (dist > 1.05) continue;
        const edgeAlpha = clamp01(1.12 - dist * dist);
        const ridge = 1.0 - dist * 0.24;
        stampPixel(
          Math.round(px + nx * w),
          Math.round(py + ny * w),
          clamp01(spineH - dist * 0.11),
          nr * ridge,
          ng * ridge,
          nb * ridge,
          edgeAlpha,
        );
      }
    }
  };

  // Pass 1: Back shadowed understory needles (gives rich canopy depth)
  for (let ti = 0; ti < twigs.length; ti++) {
    const tw = twigs[ti];
    const backCount = Math.round(tw.needleCount * 0.45);
    for (let ni = 0; ni < backCount; ni++) {
      const frac = (ni + hash2i(ni, 1, tw.seed)) / Math.max(1, backCount);
      const pt = evalTwig(tw, frac);
      const baseAng = Math.atan2(pt.ty, pt.tx);
      const side = (ni & 1) === 0 ? -1 : 1;
      const spread = (0.52 + hash2i(ni, 2, tw.seed + 13) * 0.62) * side;
      const len = tw.needleLen * (0.72 + hash2i(ni, 3, tw.seed + 29) * 0.48) * (1.0 - frac * 0.28);
      paintNeedle(
        pt.x,
        pt.y,
        baseAng + spread,
        len,
        1.55,
        0.16 + tw.depthBias * 0.35,
        34 + hash2i(ni, 4, tw.seed) * 18,
        74 + hash2i(ni, 5, tw.seed) * 24,
        46 + hash2i(ni, 6, tw.seed) * 22,
        0,
      );
    }
  }

  // Pass 2: Woody alpine spruce stems & sub-twigs
  for (let ti = 0; ti < twigs.length; ti++) {
    const tw = twigs[ti];
    const lenEst = Math.hypot(tw.x1 - tw.x0, tw.y1 - tw.y0);
    const steps = Math.ceil(lenEst * 1.4);
    for (let s = 0; s <= steps; s++) {
      const f = s / Math.max(1, steps);
      const pt = evalTwig(tw, f);
      const rad = lerp(tw.r0, tw.r1, f);
      const span = Math.ceil(rad);
      const barkVar = (hash2i(s, ti, 3701) - 0.5) * 18;
      for (let dy = -span; dy <= span; dy++) {
        for (let dx = -span; dx <= span; dx++) {
          const d = Math.hypot(dx, dy) / Math.max(0.5, rad);
          if (d > 1.0) continue;
          const dome = Math.sqrt(Math.max(0, 1 - d * d));
          const h = clamp01(0.45 + dome * 0.22);
          const shade = 0.68 + dome * 0.38;
          stampPixel(
            Math.round(pt.x + dx),
            Math.round(pt.y + dy),
            h,
            (96 + barkVar) * shade,
            (70 + barkVar * 0.7) * shade,
            (48 + barkVar * 0.5) * shade,
            1.0,
          );
        }
      }
    }
  }

  // Pass 3: Front lush spruce/silver-fir needles + crystalline alpine frost tips
  for (let ti = 0; ti < twigs.length; ti++) {
    const tw = twigs[ti];
    for (let ni = 0; ni < tw.needleCount; ni++) {
      const frac = (ni + hash2i(ni, 11, tw.seed + 71)) / Math.max(1, tw.needleCount);
      const pt = evalTwig(tw, frac);
      const baseAng = Math.atan2(pt.ty, pt.tx);
      const side = (ni & 1) === 0 ? -1 : 1;
      const spread = (0.34 + hash2i(ni, 12, tw.seed + 83) * 0.78) * side;
      const len = tw.needleLen * (0.78 + hash2i(ni, 13, tw.seed + 97) * 0.52) * (1.0 - frac * 0.32);

      // Rich alpine spruce / emerald / silvery blue-green palette
      const huePick = hash2i(ni, 14, tw.seed + 113);
      let rC = 54;
      let gC = 118;
      let bC = 68;
      if (huePick < 0.33) {
        // Silvery blue-green alpine fir needle
        rC = 68;
        gC = 128;
        bC = 104;
      } else if (huePick > 0.72) {
        // Sunlit warm emerald spruce needle
        rC = 76;
        gC = 136;
        bC = 66;
      }

      // Frost-dusted tips concentrated on outer needles & upper-frond half
      const frostRoll = hash2i(ni, 15, tw.seed + 139);
      const outerBoost = frac * 0.45 + (1 - pt.y / size) * 0.35;
      const frostAmount = frostRoll < 0.30 + outerBoost * 0.22 ? 0.55 + frostRoll * 0.65 : 0;

      paintNeedle(
        pt.x,
        pt.y,
        baseAng + spread,
        len,
        1.7,
        0.48 + tw.depthBias * 0.42 + frac * 0.14,
        rC,
        gC,
        bC,
        clamp01(frostAmount),
      );
    }

    // Add a delicate terminal bud rosette at the tip of every twig
    const tip = evalTwig(tw, 1.0);
    const tipAng = Math.atan2(tip.ty, tip.tx);
    for (let k = -2; k <= 2; k++) {
      paintNeedle(
        tip.x,
        tip.y,
        tipAng + k * 0.24,
        tw.needleLen * 0.72,
        1.55,
        0.78,
        74,
        134,
        92,
        0.65,
      );
    }
  }

  // Pass 4: Delicate frost/snow rime tufts clinging along upper twig clusters
  for (let ti = 0; ti < twigs.length; ti++) {
    const tw = twigs[ti];
    const tufts = ti === 0 ? 5 : 3;
    for (let k = 0; k < tufts; k++) {
      const f = 0.28 + (k / Math.max(1, tufts)) * 0.62;
      const pt = evalTwig(tw, f);
      const rx = 5 + hash2i(ti, k, 4111) * 7;
      const ry = 3.5 + hash2i(ti, k, 4129) * 4.5;
      const ox = pt.x + (hash2i(ti, k, 4153) - 0.5) * 10;
      const oy = pt.y - 3 - hash2i(ti, k, 4177) * 5;

      for (let dy = -Math.ceil(ry); dy <= Math.ceil(ry); dy++) {
        for (let dx = -Math.ceil(rx); dx <= Math.ceil(rx); dx++) {
          const d = Math.hypot(dx / rx, dy / ry);
          if (d > 1.0) continue;
          const jitter = hash2i(Math.round(ox + dx), Math.round(oy + dy), 4211);
          const puff = smoothstep(1.0, 0.25, d) * (0.72 + jitter * 0.28);
          if (puff < 0.25) continue;
          const dome = Math.sqrt(Math.max(0, 1 - d * d));
          stampPixel(
            Math.round(ox + dx),
            Math.round(oy + dy),
            clamp01(0.76 + dome * 0.22),
            228 + dome * 24,
            238 + dome * 16,
            250 + dome * 5,
            clamp01(puff * 0.85),
          );
        }
      }
    }
  }

  // Pass 5: 2-pass RGB edge dilation into transparent pixels for halo-free mipmaps
  const dilateRGB = new Uint8ClampedArray(albedo);
  for (let pass = 0; pass < 2; pass++) {
    const src = pass === 0 ? albedo : dilateRGB;
    const dst = pass === 0 ? dilateRGB : albedo;
    for (let y = 1; y < size - 1; y++) {
      for (let x = 1; x < size - 1; x++) {
        const idx = (y * size + x) * 4;
        if (src[idx + 3] > 20) continue;
        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let hits = 0;
        const offsets = [-4, 4, -size * 4, size * 4];
        for (let oi = 0; oi < 4; oi++) {
          const nIdx = idx + offsets[oi];
          if (src[nIdx + 3] > 40) {
            rSum += src[nIdx];
            gSum += src[nIdx + 1];
            bSum += src[nIdx + 2];
            hits++;
          }
        }
        if (hits > 0) {
          dst[idx] = clampByte(rSum / hits);
          dst[idx + 1] = clampByte(gSum / hits);
          dst[idx + 2] = clampByte(bSum / hits);
        }
      }
    }
  }

  const normalPixels = buildNormalPixelsFromHeight(height, size, 4.2, false);

  const map = new THREE.CanvasTexture(createCanvasFromPixels(albedo, size));
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.anisotropy = ANISOTROPY;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.colorSpace = THREE.SRGBColorSpace;
  map.flipY = false;
  map.needsUpdate = true;

  const normalMap = new THREE.CanvasTexture(createCanvasFromPixels(normalPixels, size));
  normalMap.wrapS = THREE.ClampToEdgeWrapping;
  normalMap.wrapT = THREE.ClampToEdgeWrapping;
  normalMap.anisotropy = ANISOTROPY;
  normalMap.generateMipmaps = true;
  normalMap.minFilter = THREE.LinearMipmapLinearFilter;
  normalMap.magFilter = THREE.LinearFilter;
  normalMap.colorSpace = THREE.NoColorSpace;
  normalMap.flipY = false;
  normalMap.needsUpdate = true;

  return { map, normalMap };
}

export function getPineFrondTexture(): PineFrondTextureSet {
  if (!pineFrondCache) {
    pineFrondCache = generatePineFrondTexture();
  }
  return pineFrondCache;
}

/** Two cached 256px variants. GLB panes already have a modeled timber frame. */
function paintCandlelight(framed: boolean): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const glass = ctx.createLinearGradient(0, 0, 0, 256);
  glass.addColorStop(0, '#583747');
  glass.addColorStop(0.26, '#c57841');
  glass.addColorStop(0.55, '#ffdc89');
  glass.addColorStop(0.77, '#ffae48');
  glass.addColorStop(1, '#ac481c');
  ctx.fillStyle = glass;
  ctx.fillRect(0, 0, 256, 256);

  // Shelves, uneven book spines and a pool of firelight behind the sash.
  ctx.fillStyle = 'rgba(58,27,34,0.36)';
  for (const y of [100, 147, 195]) {
    ctx.fillRect(154, y, 92, 5);
    for (let i = 0; i < 9; i++) ctx.fillRect(162 + i * 9, y, 7, -13 - (i * 13 + y) % 23);
  }
  for (const [x, y] of [[65, 175], [88, 186], [186, 208]]) {
    const halo = ctx.createRadialGradient(x, y, 1, x, y, 42);
    halo.addColorStop(0, '#ffffed');
    halo.addColorStop(0.28, 'rgba(255,235,153,0.76)');
    halo.addColorStop(1, 'rgba(255,156,47,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(x - 42, y - 42, 84, 84);
    ctx.fillStyle = '#fffce5';
    ctx.beginPath();
    ctx.ellipse(x, y, 2.8, 7.5, 0.17, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffdb91';
    ctx.fillRect(x - 3, y + 8, 6, 226 - y);
  }

  for (const edge of [0, 256]) {
    const side = edge ? -1 : 1;
    for (const fold of [78, 56, 35]) {
      ctx.fillStyle = 'rgba(57,18,40,0.37)';
      ctx.beginPath();
      ctx.moveTo(edge, 0);
      ctx.lineTo(edge + side * fold, 0);
      ctx.quadraticCurveTo(edge + side * fold * 0.88, 76, edge + side * fold * 0.29, 150);
      ctx.lineTo(edge + side * fold * 0.58, 256);
      ctx.lineTo(edge, 256);
      ctx.fill();
    }
  }

  // Branching ice needles at the cold edges, behind the lead strips.
  ctx.strokeStyle = 'rgba(205,228,245,0.54)';
  ctx.lineWidth = 1.15;
  ctx.beginPath();
  for (let i = 0; i < 78; i++) {
    const x = (i * 97) % 256;
    const bottom = i < 58;
    const y = bottom ? 256 : 0;
    const h = (bottom ? -1 : 0.57) * (6 + (i * 31) % 32) * (0.32 + Math.abs(x - 128) / 128);
    const dx = Math.sin(i * 7) * h * 0.5;
    ctx.moveTo(x, y);
    ctx.lineTo(x + dx, y + h);
    for (const sign of [-1, 1]) {
      ctx.moveTo(x + dx * 0.55, y + h * 0.55);
      ctx.lineTo(x + dx * 0.75 + sign * 4, y + h * 0.82);
    }
  }
  ctx.stroke();

  ctx.strokeStyle = 'rgba(45,28,30,0.78)';
  ctx.lineWidth = 2.35;
  ctx.beginPath();
  for (let x = -192; x <= 448; x += 64) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 192, 256);
    ctx.moveTo(x, 0);
    ctx.lineTo(x - 192, 256);
  }
  ctx.stroke();
  ctx.strokeStyle = '#352126';
  ctx.lineWidth = framed ? 6 : 4;
  ctx.beginPath();
  for (const x of [0, 128]) {
    ctx.moveTo(x, 87);
    ctx.quadraticCurveTo(x + 4, 33, x + 64, 5);
    ctx.quadraticCurveTo(x + 124, 33, x + 128, 87);
  }
  ctx.stroke();
  ctx.lineWidth = framed ? 19 : 6;
  ctx.strokeRect(0, 0, 256, 256);
  ctx.fillStyle = '#301e1b';
  const bar = framed ? 10 : 5;
  ctx.fillRect(128 - bar / 2, 0, bar, 256);
  ctx.fillRect(0, 85, 256, bar * 0.73);
  ctx.fillStyle = 'rgba(255,222,145,0.42)';
  ctx.fillRect(128 - bar / 2, 0, 1.5, 256);
  ctx.fillRect(0, 85, 256, 1.5);

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = ANISOTROPY;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function getLeadedWindowTexture(): THREE.CanvasTexture | null {
  return leadedWindowCache ??= paintCandlelight(true);
}

export function getGlowingGlassPattern(): THREE.CanvasTexture | null {
  return glowingGlassCache ??= paintCandlelight(false);
}

// ---------------------------------------------------------------------------
// Async upgrade pipeline: real CC0 Poly Haven 1K JPG PBR maps
// ---------------------------------------------------------------------------

function configurePhotoTexture(tex: THREE.Texture, srgb: boolean): THREE.Texture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = ANISOTROPY;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function lightenMaterialForPhotoDiffuse(mat: THREE.MeshStandardMaterial): void {
  if (mat.userData.__realDiffuseLightened || mat.userData.__preserveColorTint) return;
  mat.color.lerp(NEUTRAL_WHITE, 0.72);
  mat.userData.__realDiffuseLightened = true;
}

const photoUpgradeQueue: Array<() => void> = [];
let photoUpgradeRaf: number | null = null;

function flushNextPhotoUpgrade(): void {
  photoUpgradeRaf = null;
  const next = photoUpgradeQueue.shift();
  if (next) next();
  if (photoUpgradeQueue.length > 0 && typeof requestAnimationFrame === 'function') {
    photoUpgradeRaf = requestAnimationFrame(flushNextPhotoUpgrade);
  }
}

function enqueuePhotoUpgrade(fn: () => void): void {
  if (typeof requestAnimationFrame !== 'function') {
    fn();
    return;
  }
  photoUpgradeQueue.push(fn);
  if (photoUpgradeRaf === null) {
    photoUpgradeRaf = requestAnimationFrame(flushNextPhotoUpgrade);
  }
}

function triggerRealTextureUpgrade(kind: PBRMaterialKind): void {
  const paths = REAL_PBR_PATHS[kind];
  if (!paths || realUpgradeStarted.has(kind)) return;
  if (typeof window === 'undefined' || typeof Image === 'undefined') return;

  realUpgradeStarted.add(kind);
  const myGen = disposeGeneration;
  if (!sharedTextureLoader) {
    sharedTextureLoader = new THREE.TextureLoader();
  }
  const loader = sharedTextureLoader;

  const loadDiffPromise = paths.normalRoughOnly
    ? Promise.resolve<THREE.Texture | null>(null)
    : loader.loadAsync(paths.diff);

  void Promise.all([
    loadDiffPromise,
    loader.loadAsync(paths.nor),
    loader.loadAsync(paths.rough),
  ])
    .then(([diffTex, norTex, roughTex]) => {
      const applyUpgrade = () => {
        if (myGen !== disposeGeneration) {
          diffTex?.dispose();
          norTex.dispose();
          roughTex.dispose();
          return;
        }

        if (diffTex) configurePhotoTexture(diffTex, true);
        configurePhotoTexture(norTex, false);
        configurePhotoTexture(roughTex, false);

        // Also upgrade placeholder Texture images in-place so any cloned materials
        // created before async load completed immediately inherit the 1K JPGs.
        const prevSet = textureCache.get(kind);
        if (prevSet) {
          // WebGL2 texture storage is immutable. Release the smaller procedural
          // allocation before uploading a photo through the same Texture handle.
          prevSet.normalMap.dispose();
          prevSet.roughnessMap.dispose();
          if (diffTex && !paths.normalRoughOnly) {
            prevSet.map.dispose();
            prevSet.map.image = diffTex.image;
            prevSet.map.needsUpdate = true;
            retiredTextures.push(prevSet.map);
          }
          prevSet.normalMap.image = norTex.image;
          prevSet.normalMap.needsUpdate = true;
          prevSet.roughnessMap.image = roughTex.image;
          prevSet.roughnessMap.needsUpdate = true;
          retiredTextures.push(prevSet.normalMap, prevSet.roughnessMap);
        }

        const realSet: PBRTextureSet = {
          map: diffTex && !paths.normalRoughOnly ? diffTex : (prevSet?.map ?? norTex),
          normalMap: norTex,
          roughnessMap: roughTex,
        };
        textureCache.set(kind, realSet);
        realLoadedKinds.add(kind);

        const tracked = liveMaterialsByKind.get(kind);
        if (tracked) {
          for (const mat of tracked) {
            const hadMap = Boolean(mat.map);
            const hadNor = Boolean(mat.normalMap);
            const hadRough = Boolean(mat.roughnessMap);
            if (!paths.normalRoughOnly && diffTex && !mat.userData.__preserveColorTint) {
              mat.map = realSet.map;
              lightenMaterialForPhotoDiffuse(mat);
            }
            mat.normalMap = realSet.normalMap;
            mat.roughnessMap = realSet.roughnessMap;
            const tuning = MATERIAL_TUNING[kind];
            if (tuning && !mat.userData.__preserveRoughness) {
              mat.roughness = Math.min(1.0, Math.max(0.55, tuning.meanRoughness / 0.85));
            }
            if (
              (!hadMap && Boolean(mat.map)) ||
              (!hadNor && Boolean(mat.normalMap)) ||
              (!hadRough && Boolean(mat.roughnessMap))
            ) {
              mat.needsUpdate = true;
            }
          }
        }
      };

      enqueuePhotoUpgrade(applyUpgrade);
    })
    .catch(() => {
      // Gracefully keep instant procedural PBR textures if any JPG fails to load
    });
}

// ---------------------------------------------------------------------------
// Public API: singleton texture cache & disposal
// ---------------------------------------------------------------------------

function buildTextureSet(kind: PBRMaterialKind): PBRTextureSet {
  switch (kind) {
    case 'woodLog':
      return generateWoodLog();
    case 'stoneMasonry':
      return generateStoneMasonry();
    case 'ashlarBrick':
      return generateAshlarBrick();
    case 'roofShingle':
      return generateRoofShingle();
    case 'treeBark':
      return generateTreeBark();
    case 'pineNeedles':
      return generatePineNeedles();
    case 'graniteRock':
      return generateGraniteRock();
    case 'reindeerFur':
      return generateReindeerFur();
    case 'knittedWool':
      return generateKnittedWool();
    case 'wovenFabric':
      return generateWovenFabric();
    case 'plasterWall':
      return generatePlasterWall();
  }
}

export function getPBRTextureSet(kind: PBRMaterialKind): PBRTextureSet {
  let cached = textureCache.get(kind);
  if (!cached) {
    cached = buildTextureSet(kind);
    textureCache.set(kind, cached);
  }
  triggerRealTextureUpgrade(kind);
  return cached;
}

export function disposePBRTextures(): void {
  disposeGeneration++;
  photoUpgradeQueue.length = 0;
  if (photoUpgradeRaf !== null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(photoUpgradeRaf);
    photoUpgradeRaf = null;
  }
  for (const set of textureCache.values()) {
    set.map.dispose();
    set.normalMap.dispose();
    set.roughnessMap.dispose();
  }
  textureCache.clear();
  for (const tex of retiredTextures) {
    tex.dispose();
  }
  retiredTextures.length = 0;
  realLoadedKinds.clear();
  realUpgradeStarted.clear();
  liveMaterialsByKind.clear();
  if (pineFrondCache) {
    pineFrondCache.map.dispose();
    pineFrondCache.normalMap.dispose();
    pineFrondCache = null;
  }
  if (leadedWindowCache) {
    leadedWindowCache.dispose();
    leadedWindowCache = null;
  }
  if (glowingGlassCache) {
    glowingGlassCache.dispose();
    glowingGlassCache = null;
  }
}

// ---------------------------------------------------------------------------
// Triplanar / box UV projection helper
// ---------------------------------------------------------------------------

function hasDegenerateUVs(uv: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): boolean {
  if (uv.count === 0) return true;
  const u0 = uv.getX(0);
  const v0 = uv.getY(0);
  const step = Math.max(1, Math.floor(uv.count / 64));
  for (let i = step; i < uv.count; i += step) {
    if (Math.abs(uv.getX(i) - u0) > 1e-4 || Math.abs(uv.getY(i) - v0) > 1e-4) {
      return false;
    }
  }
  return true;
}

/** Meshopt-quantized GLBs carry the original size in the mesh transform. */
export function ensureModelUVs(mesh: THREE.Mesh, repeatsPerMeter: number, force = false): void {
  const size = mesh.geometry.attributes.position?.normalized ? Math.abs(mesh.scale.x) : 1;
  ensureBoxUVs(mesh.geometry, repeatsPerMeter * size, force);
}

/**
 * Ensures a BufferGeometry has crisp non-stretched UVs by generating box/triplanar
 * projected UVs from vertex positions and normals when UVs are absent, degenerate,
 * or when `force` is true.
 *
 * @param geometry Target BufferGeometry
 * @param worldScale UV scale multiplier (repeats per geometry unit, default 1.0)
 * @param force Re-project UVs even if a valid UV attribute already exists
 */
export function ensureBoxUVs(
  geometry: THREE.BufferGeometry,
  worldScale = 1.0,
  force = false,
): void {
  const pos = geometry.attributes.position;
  if (!pos || pos.count === 0) return;

  const existingUv = geometry.attributes.uv;
  if (existingUv && !force && !hasDegenerateUVs(existingUv)) {
    return;
  }

  if (!geometry.attributes.normal) {
    geometry.computeVertexNormals();
  }
  const norm = geometry.attributes.normal;
  const scale = Number.isFinite(worldScale) && worldScale > 0 ? worldScale : 1.0;

  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);

    const nx = norm ? Math.abs(norm.getX(i)) : 0;
    const ny = norm ? Math.abs(norm.getY(i)) : 1;
    const nz = norm ? Math.abs(norm.getZ(i)) : 0;

    let u: number;
    let v: number;
    if (ny >= nx && ny >= nz) {
      // Top / bottom surfaces -> XZ plane
      u = x * scale;
      v = z * scale;
    } else if (nx >= nz) {
      // X-facing walls/sides -> Z horizontal, Y vertical
      u = z * scale;
      v = y * scale;
    } else {
      // Z-facing walls/fronts -> X horizontal, Y vertical
      u = x * scale;
      v = y * scale;
    }

    uvs[i * 2] = u;
    uvs[i * 2 + 1] = v;
  }

  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
}

// ---------------------------------------------------------------------------
// Automatic PBR texture assignment for loaded GLTF models
// ---------------------------------------------------------------------------

const SKIP_NAME_RE =
  /snow|frost|hoarfrost|glass|stained|ember|fairy|steam|glow|lantern|lamp|(?:^|[_\-\s])eye|nose|ornament|brass|ceramic|cocoa|berry|birchwhite|birchband|sled_steel|sled_cushion|sled_rope|saucer_|(?:^|[_\-\s])ski(?:[_\-\s]|red|blue|teal|orange|white|gold|pole|s|elan|sidewall|binding|$)|snowboard|burton|elan|rack_board|rack_ski|board_(?:teal|accent)|binding|hoof|gift|ribbon|iron|gate_red|gate_blue|star_glow/;

const BARK_RE = /bark|trunk/;
const KNIT_RE = /sweater|scarf|mitten|knit|beanie|wool|coat|hat|nordic/;
const FABRIC_RE = /sofa|cushion|pillow|rug|carpet|blanket|curtain|fabric|linen|plaid|banner|flag/;
const PINE_RE =
  /bough|foliage|needle|canopy|pine|spruce|(?:^|[_\-\s])fir(?:[_\-\s]|silver|$)|mugo|larch|xmastree|bush|wreath|garland/;
const WOOD_RE =
  /wood|timber|log|plank|floor|beam|wall|table|rack|door|roof|(?:^|[_\-\s])arch|post|chair|bench|mantel|shelf|sign|fence|deck|porch|railing/;
const MASONRY_RE = /fireplace|hearth|chimney|masonry|cobble|brick|ashlar|plinth|footing|foundation/;
const ROCK_RE = /granite|boulder|cliff|rock|stone|crag/;
const FUR_RE = /fur|torso|head|leg|arm|ear|body|snout|muzzle|tail|cheek|belly|cream|reindeer/;

function shouldSkipMaterial(
  mat: THREE.MeshStandardMaterial,
  matName: string,
  meshName: string,
  context: PBRModelContext,
): boolean {
  // Never re-process materials already upgraded by a specific PBR context (e.g. 'chalets' before 'props')
  if (mat.userData.__pbrKind || mat.userData.__windowTexApplied || mat.userData.__chaletGlass) {
    return true;
  }

  // Preserve custom embedded GLB diffuse artwork (Burton/Elan gear, painted trail signs, etc.)
  if (mat.map && !mat.userData.__pbrKind) return true;

  if (mat.transparent && mat.opacity < 0.85) return true;

  // In 'town' / 'chalets' contexts, glowing windows, panoramic glass & warm interiors are handled specially below
  if (context === 'town' && (matName === 'windowgold' || matName === 'windowivory')) {
    return false;
  }
  if (
    context === 'chalets' &&
    (matName === 'windowwarm' || matName === 'glasspanoramic' || matName === 'interiorwarm')
  ) {
    return false;
  }

  const emissiveSum = mat.emissive.r + mat.emissive.g + mat.emissive.b;
  if (mat.emissiveIntensity > 0.35 && emissiveSum > 0.15) return true;

  // Preserve shiny metallic & glossy clearcoat surfaces (ornaments, brass, skis, iron)
  if (mat.metalness > 0.65 && mat.roughness < 0.45) return true;

  if (matName && SKIP_NAME_RE.test(matName)) return true;
  if (!matName && meshName && SKIP_NAME_RE.test(meshName)) return true;

  return false;
}

function classifyByName(
  name: string,
  context: PBRModelContext,
): PBRMaterialKind | null {
  if (!name) return null;

  // Dedicated high-detail architectural material mapping for 'alpine_chalets.glb'
  if (context === 'chalets') {
    if (/stoneslate/.test(name)) return 'stoneMasonry';
    if (/stonebase|stonedark/.test(name)) return 'ashlarBrick';
    if (/woodtimber|timberdark|balconywood|interiorwarm/.test(name)) return 'woodLog';
    if (/stuccocream/.test(name)) return 'plasterWall';
    if (/roofslate|roofshingle/.test(name)) return 'roofShingle';
    if (/pinegarland/.test(name)) return 'pineNeedles';
    return null;
  }

  // Dedicated high-detail architectural material mapping for 'magic_town.glb'
  if (context === 'town') {
    if (/walltint/.test(name)) return 'plasterWall';
    if (/roofslate|roofred|roofplum/.test(name)) return 'roofShingle';
    if (/stonebase|stonedark|cobble/.test(name)) return 'ashlarBrick';
    if (/timber|timberdark|shutterpine|shutterred/.test(name)) return 'woodLog';
    if (/awningred|awningpine|awningcream|coattint/.test(name)) return 'wovenFabric';
    if (/pineleaf/.test(name)) return 'pineNeedles';
  }

  // 1. Bark before conifer foliage (e.g., "Bark_Spruce", "Bark_SwissPine", "Bark_WinterLarch")
  if (BARK_RE.test(name)) return 'treeBark';

  // 2. Wood before fireplace/sofa so "Fireplace_Wood" and "Sofa_BaseWood" get woodLog
  if (WOOD_RE.test(name)) return 'woodLog';

  // 3. Woven fabric before wool so "Sofa_Wool" gets wovenFabric in chalet
  if (FABRIC_RE.test(name)) return 'wovenFabric';

  // 4. Knitted wool (sweater, scarf, mitten, knit)
  if (KNIT_RE.test(name)) {
    return context === 'chalet' ? 'wovenFabric' : 'knittedWool';
  }

  // 5. Pine needles & alpine conifer foliage (word-bounded "fir" avoids "fireplace")
  if (PINE_RE.test(name)) return 'pineNeedles';

  // 6. Masonry / brick plinths, footings, chimneys vs outdoor alpine granite rocks
  if (MASONRY_RE.test(name)) {
    return context === 'props' ? 'ashlarBrick' : 'stoneMasonry';
  }
  if (ROCK_RE.test(name)) {
    return context === 'chalet' ? 'stoneMasonry' : 'graniteRock';
  }

  // 7. Rudolf fur & body parts
  if (FUR_RE.test(name)) {
    if (context === 'rudolf' || /fur|reindeer/.test(name)) {
      return 'reindeerFur';
    }
  }

  return null;
}

function resolveMaterialKind(
  mat: THREE.MeshStandardMaterial,
  matName: string,
  meshName: string,
  context: PBRModelContext,
): PBRMaterialKind | null {
  const fromMat = classifyByName(matName, context);
  if (fromMat) return fromMat;

  const fromMesh = classifyByName(meshName, context);
  if (fromMesh) return fromMesh;

  if (context === 'tree') {
    const { r, g, b } = mat.color;
    if (g > r * 1.15 && g > b * 1.05) return 'pineNeedles';
    if (r >= g && r >= b && r < 0.75) return 'treeBark';
  }

  return null;
}

const macroRockNoise = `
  varying vec3 vMacroWorldPos;

  // Hash all four corners of an XY slice together, then interpolate between slices.
  vec4 rockCorners(float base) {
    vec4 h = fract((base + vec4(0.0, 1.0, 57.0, 58.0)) * 0.1031);
    h *= h + 33.33;
    return fract(h * (h + h));
  }

  float rockNoise(vec3 p) {
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float base = dot(floor(p), vec3(1.0, 57.0, 113.0));
    vec4 corners = mix(rockCorners(base), rockCorners(base + 113.0), f.z);
    vec2 rows = mix(corners.xz, corners.yw, f.x);
    return mix(rows.x, rows.y, f.y);
  }
`;

export function applyMacroRockVariation(mat: THREE.MeshStandardMaterial): void {
  if (mat.userData.__macroRockApplied === true) return;
  mat.userData.__macroRockApplied = true;
  const previous = mat.onBeforeCompile;
  mat.onBeforeCompile = function (shader, renderer) {
    previous?.call(this, shader, renderer);
    shader.vertexShader = 'varying vec3 vMacroWorldPos;\n' + shader.vertexShader.replace(
      '#include <project_vertex>', `
        #include <project_vertex>
        vec4 rockPosition = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          rockPosition = instanceMatrix * rockPosition;
        #endif
        vMacroWorldPos = (modelMatrix * rockPosition).xyz;
      `,
    );
    shader.fragmentShader = macroRockNoise + shader.fragmentShader.replace(
      '#include <color_fragment>', `
        #include <color_fragment>
        float n = rockNoise(vMacroWorldPos / 14.0);
        float mineral = rockNoise(vMacroWorldPos / 4.5) * 2.0 - 1.0;
        diffuseColor.rgb *= 1.0 + (n * 2.0 - 1.0) * 0.13;
        diffuseColor.rgb *= vec3(1.0) + mineral * vec3(0.038, 0.013, -0.024);
      `,
    );
  };
  mat.customProgramCacheKey = () => 'alpine-macro-rock-v1';
  mat.needsUpdate = true;
}

const FROND_RE = /frond|needlecard|needle_card/;

export function applyPBRTexturesToModel(
  root: THREE.Object3D,
  context: PBRModelContext,
): void {
  const processedMaterials = new Set<THREE.Material>();
  const processedGeometries = new Set<THREE.BufferGeometry>();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;

    const meshName = (obj.name || '').toLowerCase();
    const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
    let resolvedUvScale: number | null = null;
    let isFrondObject = false;

    for (const rawMat of materials) {
      if (!(rawMat instanceof THREE.MeshStandardMaterial)) continue;

      const matName = (rawMat.name || '').toLowerCase();

      // Alpha-cutout conifer needle frond cards on tree models (preserve crafted [0..1] UVs!)
      if (context === 'tree' && (FROND_RE.test(meshName) || FROND_RE.test(matName))) {
        isFrondObject = true;
        // Never cast flat rectangular shadows from alpha-cutout branch cards; solid 3D trunks & foliage cast organic shadows!
        obj.castShadow = false;
        applyTreeWindMaterial(rawMat, true);
        if (processedMaterials.has(rawMat) || rawMat.userData.__frondApplied) {
          continue;
        }
        processedMaterials.add(rawMat);
        const frondTex = getPineFrondTexture();
        rawMat.map = frondTex.map;
        rawMat.normalMap = frondTex.normalMap;
        rawMat.normalScale.set(0.85, 0.85);
        rawMat.alphaTest = 0.42;
        rawMat.transparent = false;
        rawMat.side = THREE.DoubleSide;
        rawMat.roughness = 0.78;
        rawMat.color.lerp(NEUTRAL_WHITE, 0.72);
        rawMat.userData.__frondApplied = true;
        rawMat.needsUpdate = true;
        continue;
      }

      if (shouldSkipMaterial(rawMat, matName, meshName, context)) {
        if (context === 'tree' && /birchwhite|birchband/.test(matName)) {
          applyTreeWindMaterial(rawMat, false);
        }
        continue;
      }

      // Leaded-glass glowing windows, transparent panoramic glass & warm lit interiors for 'alpine_chalets.glb'
      if (context === 'chalets' && matName === 'windowwarm') {
        if (resolvedUvScale === null) resolvedUvScale = 0.75;
        if (!processedMaterials.has(rawMat) && !rawMat.userData.__windowTexApplied) {
          processedMaterials.add(rawMat);
          const glassTex = getGlowingGlassPattern();
          if (glassTex) {
            rawMat.color.setHex(0xffffff);
            rawMat.map = glassTex;
            rawMat.emissiveMap = glassTex;
            rawMat.emissive.setHex(0xffdfac);
            rawMat.emissiveIntensity = 1.75;
            rawMat.roughness = 0.2;
            rawMat.userData.__windowTexApplied = true;
            rawMat.needsUpdate = true;
          }
        }
        continue;
      }

      if (context === 'chalets' && matName === 'glasspanoramic') {
        if (!processedMaterials.has(rawMat) && !rawMat.userData.__chaletGlass) {
          processedMaterials.add(rawMat);
          rawMat.color.setHex(0xd8ecff);
          rawMat.transparent = true;
          rawMat.opacity = 0.28;
          rawMat.roughness = 0.08;
          rawMat.metalness = 0.25;
          rawMat.depthWrite = false;
          rawMat.side = THREE.DoubleSide;
          rawMat.userData.__chaletGlass = true;
          rawMat.needsUpdate = true;
        }
        continue;
      }

      // Leaded-glass glowing windows & streetlamp lanterns for 'magic_town.glb'
      if (context === 'town' && (matName === 'windowgold' || matName === 'windowivory')) {
        if (resolvedUvScale === null) resolvedUvScale = 0.85;
        if (!processedMaterials.has(rawMat) && !rawMat.userData.__windowTexApplied) {
          processedMaterials.add(rawMat);
          const glassTex = getGlowingGlassPattern();
          if (glassTex) {
            rawMat.color.setHex(0xffffff);
            rawMat.map = glassTex;
            rawMat.emissiveMap = glassTex;
            rawMat.emissive.setHex(matName === 'windowgold' ? 0xffdba0 : 0xffecd0);
            rawMat.emissiveIntensity = 1.9;
            rawMat.roughness = 0.2;
            rawMat.userData.__windowTexApplied = true;
            rawMat.needsUpdate = true;
          }
        }
        continue;
      }

      const kind = resolveMaterialKind(rawMat, matName, meshName, context);
      if (!kind) continue;

      const tuning = MATERIAL_TUNING[kind];
      if (resolvedUvScale === null) {
        resolvedUvScale = tuning.uvScale;
      }

      if (processedMaterials.has(rawMat) || rawMat.userData.__pbrKind === kind) {
        continue;
      }
      processedMaterials.add(rawMat);

      const texSet = getPBRTextureSet(kind);
      const isTownPaintedShutter =
        (context === 'town' && /shutterpine|shutterred|awningred|awningpine|awningcream/.test(matName)) ||
        (context === 'chalets' && /timberdark|balconywood|interiorwarm/.test(matName));
      const architecturalOak = (context === 'town' || context === 'chalets') && kind === 'woodLog';
      const preserveColorTint =
        (context === 'town' &&
          /walltint|coattint|roofslate|roofred|roofplum|shutterpine|shutterred|awningred|awningpine|awningcream/.test(matName)) ||
        (context === 'chalets' &&
          /timberdark|balconywood|interiorwarm|stuccocream|roofslate|roofshingle/.test(matName));
      if (architecturalOak && !isTownPaintedShutter) {
        // Keep the walnut tint when the asynchronous wood photograph arrives.
        rawMat.color.lerp(NEUTRAL_WHITE, matName === 'timberdark' ? 0.14 : 0.30);
      }
      if (preserveColorTint || architecturalOak) {
        rawMat.userData.__preserveColorTint = true;
      }
      if (context === 'chalets' && matName === 'interiorwarm') {
        rawMat.emissive.setHex(0xffa648);
        rawMat.emissiveIntensity = 0.68;
      }

      // Preserve base material color & emissive; white-centered procedural maps (shingles, plaster) multiply cleanly,
      // while dark photo diffuse maps are skipped on painted shutters & awnings.
      if (!rawMat.map && !isTownPaintedShutter) {
        rawMat.map = texSet.map;
      }
      if (!rawMat.normalMap) {
        rawMat.normalMap = texSet.normalMap;
        rawMat.normalScale.set(tuning.normalScale, tuning.normalScale);
      }
      if (!rawMat.roughnessMap) {
        rawMat.roughnessMap = texSet.roughnessMap;
        rawMat.roughness = THREE.MathUtils.clamp(rawMat.roughness / tuning.meanRoughness, 0.15, 1.0);
      }

      if (REAL_PBR_PATHS[kind]) {
        let bucket = liveMaterialsByKind.get(kind);
        if (!bucket) {
          bucket = new Set();
          liveMaterialsByKind.set(kind, bucket);
        }
        bucket.add(rawMat);

        if (realLoadedKinds.has(kind) && !REAL_PBR_PATHS[kind]?.normalRoughOnly && !preserveColorTint) {
          lightenMaterialForPhotoDiffuse(rawMat);
        }
      }

      rawMat.userData.__pbrKind = kind;
      if (context === 'tree' && (kind === 'pineNeedles' || kind === 'treeBark')) {
        applyTreeWindMaterial(rawMat, false);
      }
      rawMat.needsUpdate = true;
    }

    if (!isFrondObject && resolvedUvScale !== null && obj.geometry instanceof THREE.BufferGeometry) {
      if (!processedGeometries.has(obj.geometry)) {
        processedGeometries.add(obj.geometry);
        const forceBoxUV = context === 'chalets' || context === 'town' || context === 'tree';
        ensureModelUVs(obj, resolvedUvScale, forceBoxUV);
      }
    }
  });
}
