import * as THREE from 'three';
import type { WeatherState } from '../core/Contracts';

export interface AlpineMountainOptions {
  length: number;
  verticalDrop: number;
  seed: number;
  valleyHalfWidth?: number;
  sampleCenterX?: (z: number) => number;
  sampleBaseY?: (z: number) => number;
  forChaletBackdrop?: boolean;
}

interface PeakSpec {
  u: number;
  v: number;
  height: number;
  radiusU: number;
  radiusV: number;
  ribs: number;
  phase: number;
  sharpness: number;
  hornBendX: number;
  hornBendZ: number;
}

// ---------------------------------------------------------------------------
// Deterministic seeded noise & ridged multifractal terrain helpers (CPU)
// ---------------------------------------------------------------------------

function hash2(ix: number, iz: number, seed: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function quintic(t: number): number {
  return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}

function valueNoise2(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = quintic(fx);
  const uz = quintic(fz);

  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);

  const ab = a + (b - a) * ux;
  const cd = c + (d - c) * ux;
  return ab + (cd - ab) * uz;
}

function fbm2(x: number, z: number, seed: number, octaves = 5): number {
  let sum = 0.0;
  let amp = 0.5;
  let norm = 0.0;
  let px = x;
  let pz = z;

  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2(px, pz, seed + i * 17.31);
    norm += amp;
    // Domain rotation eliminates axis-aligned artifacts
    const nx = (0.8 * px - 0.6 * pz) * 2.03 + 11.7;
    const nz = (0.6 * px + 0.8 * pz) * 2.03 - 7.3;
    px = nx;
    pz = nz;
    amp *= 0.5;
  }
  return sum / Math.max(norm, 1e-5);
}

/**
 * Musgrave-style ridged multifractal fBM:
 * `1 - |noise|` sharpened and weighted by previous octave for razor-sharp Alpine arêtes.
 */
function ridgedMultifractal(x: number, z: number, seed: number, octaves = 6): number {
  let sum = 0.0;
  let amp = 0.52;
  let weight = 1.0;
  let norm = 0.0;
  let px = x;
  let pz = z;

  for (let i = 0; i < octaves; i++) {
    const n = valueNoise2(px, pz, seed + i * 29.13) * 2.0 - 1.0;
    let r = 1.0 - Math.abs(n);
    r = r * r;
    r *= weight;
    weight = THREE.MathUtils.clamp(r * 1.9, 0.18, 1.0);

    sum += r * amp;
    norm += amp;

    const nx = (0.8 * px - 0.6 * pz) * 2.07 + 19.4;
    const nz = (0.6 * px + 0.8 * pz) * 2.07 + 13.1;
    px = nx;
    pz = nz;
    amp *= 0.48;
  }

  return sum / Math.max(norm, 1e-5);
}

/**
 * Smooth glacial cirque bowl mask (0..1) carved into upper mountain flanks.
 */
function sampleCirqueBowl(x: number, z: number, seed: number): number {
  const wx = x + (fbm2(x * 0.55, z * 0.55, seed + 51.2, 3) - 0.5) * 0.8;
  const wz = z + (fbm2(x * 0.55 + 4.3, z * 0.55 - 2.1, seed + 83.7, 3) - 0.5) * 0.8;
  const n = valueNoise2(wx, wz, seed + 109.4);
  return THREE.MathUtils.smoothstep(0.42 - n, 0.0, 0.34);
}

function smooth01(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3.0 - 2.0 * t);
}

// ---------------------------------------------------------------------------
// Custom GLSL Alpine Mountain Geology + Snow + Aerial Perspective Shader
// ---------------------------------------------------------------------------

const MOUNTAIN_VERTEX_SHADER = /* glsl */ `
attribute vec3 aRidgeData; // x = ridgeCrest, y = cirqueBowl, z = relAltitude (0..1)

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vRidgeData;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vRidgeData = aRidgeData;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const MOUNTAIN_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform vec3 uSkyTopColor;
uniform vec3 uHorizonColor;
uniform vec3 uAmbientColor;
uniform float uFogDensity;
uniform float uMistTime;
uniform float uStormFactor;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vRidgeData;

float mHash2(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float mNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mHash2(i), mHash2(i + vec2(1.0, 0.0)), u.x),
    mix(mHash2(i + vec2(0.0, 1.0)), mHash2(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float mFbm2(vec2 p) {
  float v = mNoise2(p) * 0.65;
  v += mNoise2(p * 2.13 + vec2(13.7, -9.2)) * 0.35;
  return v;
}

void main() {
  vec3 baseN = normalize(vWorldNormal);
  vec3 viewVec = cameraPosition - vWorldPos;
  float camDist = length(viewVec);
  vec3 viewDir = viewVec / max(camDist, 0.001);
  vec3 sunDir = normalize(uSunDir);

  float ridgeCrest = clamp(vRidgeData.x, 0.0, 1.0);
  float cirqueBowl = clamp(vRidgeData.y, 0.0, 1.0);
  float relAlt = clamp(vRidgeData.z, 0.0, 1.0);

  // Fast 2D triplanar-blended strata & fracture (18x faster than 300-hash 3D finite diff!)
  vec2 triUV = abs(baseN.x) > abs(baseN.z) ? vWorldPos.zy : vWorldPos.xy;
  float strataWarp = mFbm2(triUV * 0.012) * 5.5;
  float strataBand = sin((vWorldPos.y * 0.135 + vWorldPos.x * 0.028 - vWorldPos.z * 0.022) + strataWarp);
  float strataMask = smoothstep(-0.35, 0.65, strataBand);
  float fracture = mFbm2(vec2(triUV.x * 0.048, vWorldPos.y * 0.014));
  float rockGrain = mNoise2(triUV * 0.085);

  // Ultra-fast screen-space derivative micro-normal perturbation (zero extra noise loops!)
  float detailFade = 1.0 - smoothstep(260.0, 1200.0, camDist);
  vec3 N = baseN;
  if (detailFade > 0.01) {
    float h = abs(strataBand) * 0.45 + fracture * 0.40 + rockGrain * 0.15;
    vec3 dPosX = dFdx(vWorldPos);
    vec3 dPosY = dFdy(vWorldPos);
    float dHX = dFdx(h);
    float dHY = dFdy(h);
    vec3 surfGrad = dPosX * dHX + dPosY * dHY;
    float gradLen = length(surfGrad);
    if (gradLen > 1e-5) {
      float cliffRoughness = 1.0 - smoothstep(0.44, 0.78, baseN.y);
      float bumpAmp = mix(0.10, 0.42, cliffRoughness) * detailFade;
      N = normalize(baseN - (surfGrad / gradLen) * clamp(gradLen * 0.35, 0.0, 1.0) * bumpAmp);
    }
  }

  vec3 darkSlate = vec3(0.028, 0.040, 0.065);
  vec3 alpineGranite = vec3(0.102, 0.122, 0.162);
  vec3 weatheredGneiss = vec3(0.145, 0.138, 0.148);

  vec3 rockAlbedo = mix(darkSlate, alpineGranite, strataMask * 0.58 + rockGrain * 0.42);
  rockAlbedo = mix(rockAlbedo, weatheredGneiss, smoothstep(0.68, 0.96, strataBand) * (0.14 + 0.34 * fracture));
  rockAlbedo *= mix(0.62, 1.12, smoothstep(0.22, 0.72, fracture));

  // Snow deposition: flatter ridges, glacial bowls, wind-packed shelves & valley aprons
  float slopeNoise = (fracture - 0.5) * 0.15;
  float ledgeSnow = smoothstep(0.66, 0.86, strataBand) * 0.09 * smoothstep(0.32, 0.72, N.y);

  // Steep faces (normal.y < 0.72) expose dark alpine granite cliffs; flatter faces hold snow
  float snowThreshold = 0.72
    - cirqueBowl * 0.13
    - ridgeCrest * 0.04
    - (1.0 - smoothstep(0.0, 0.22, relAlt)) * 0.16 // snowy lower valley apron
    + slopeNoise
    - ledgeSnow;

  float snowMask = smoothstep(snowThreshold - 0.065, snowThreshold + 0.085, N.y);
  // Subtle wind-scoured exposed rock on razor-steep high faces
  snowMask *= 1.0 - (1.0 - smoothstep(0.36, 0.58, baseN.y)) * smoothstep(0.35, 0.85, relAlt) * 0.85;
  // Ragged granite crevices trap snow below the main snowline without smooth contour ribbons.
  float channel = (1.0 - smoothstep(0.010, 0.048, abs(fracture - 0.46))) * smoothstep(0.32, 0.72, rockGrain);
  float deposit = smoothstep(0.28, 0.62, baseN.y) * (0.36 + 0.54 * cirqueBowl);
  snowMask = max(snowMask, channel * deposit * 0.72 * (1.0 - ridgeCrest * 0.55));

  // Crisp alpine snow albedo with subtle glacial blue tint inside deep cirques
  vec3 freshSnow = vec3(0.88, 0.92, 0.98);
  vec3 glacierIceTint = vec3(0.64, 0.80, 0.96);
  vec3 snowAlbedo = mix(freshSnow, glacierIceTint, cirqueBowl * 0.24 * smoothstep(0.25, 0.75, relAlt));
  snowAlbedo *= mix(0.93, 1.04, rockGrain);

  vec3 albedo = mix(rockAlbedo, snowAlbedo, snowMask);

  // -------------------------------------------------------------------------
  // High-contrast Alpine Lighting (warm sunlit faces vs cool cobalt shadows)
  // -------------------------------------------------------------------------
  float ndlRaw = dot(N, sunDir);
  float ndlRock = max(ndlRaw, 0.0);
  // Soft subsurface scattering wrap on snow only
  float ndlSnow = smoothstep(-0.14, 0.86, ndlRaw) * 0.32 + max(ndlRaw, 0.0) * 0.82;
  float ndl = mix(ndlRock, ndlSnow, snowMask);

  // Self-shadowing hint for valley bases & deep glacial hollows
  float cavityAO = mix(0.76, 1.0, smoothstep(0.0, 0.35, relAlt)) * mix(1.0, 0.84, cirqueBowl * (1.0 - ndlRaw * 0.5));
  float skyVis = clamp(N.y * 0.55 + 0.45, 0.22, 1.0);

  // Warm golden sunlit radiance
  float sunScale = mix(0.32, 2.35, uSunIntensity) * (1.0 - uStormFactor * 0.58);
  vec3 warmSunLight = uSunColor * vec3(1.08, 0.99, 0.89) * ndl * sunScale;

  // Deep rich cool cobalt-blue ambient shadow fill (strong sunlit/shadow contrast!)
  vec3 cobaltShadowSky = mix(uHorizonColor, uAmbientColor, 0.55) * vec3(0.95, 0.96, 1.0);
  vec3 stormAmbient = mix(uAmbientColor, uHorizonColor, 0.38) * 0.75;
  vec3 shadowFillColor = mix(cobaltShadowSky, stormAmbient, uStormFactor);

  float shadowBounce = mix(0.76, 0.58, snowMask);
  vec3 ambientLight = shadowFillColor * mix(0.36, 1.0, skyVis) * cavityAO * shadowBounce;

  // Subtle upward snow-valley bounce light on steep shaded rock overhangs
  float groundBounceMask = clamp(-N.y * 0.5 + 0.35, 0.0, 1.0) * (1.0 - ndlRock);
  vec3 valleyBounce = mix(uHorizonColor, vec3(0.45, 0.62, 0.88), 0.5) * groundBounceMask * 0.18 * (1.0 - uStormFactor * 0.5);

  // Grazing golden alpine ridge rim sheen on high snow crests
  float fresnel = pow(1.0 - max(dot(N, viewDir), 0.0), 3.6);
  float sunRimAlign = pow(max(dot(-viewDir, sunDir), 0.0), 2.5) * 0.55 + max(ndlRaw, 0.0) * 0.45;
  vec3 rimGlow = uSunColor * fresnel * sunRimAlign * snowMask * (0.28 + ridgeCrest * 0.28) * uSunIntensity * (1.0 - uStormFactor * 0.7);

  float sunset = 1.0 - smoothstep(0.22, 0.39, sunDir.y);
  // A sapphire zenith with a bright blue ambient distinguishes dusk from a blizzard.
  float dusk = (1.0 - smoothstep(0.06, 0.16, uSkyTopColor.b)) * smoothstep(0.42, 0.77, uAmbientColor.b);
  float crest = smoothstep(0.35, 0.84, relAlt) * (0.42 + 0.58 * ridgeCrest);
  float sheen = crest * snowMask * (1.0 - 0.65 * uStormFactor);
  warmSunLight *= mix(vec3(1.0), vec3(1.12, 0.74, 0.68), sunset * sheen);
  ambientLight *= mix(vec3(1.0), vec3(0.66, 0.76, 1.08), (1.0 - ndlRock) * (0.35 + 0.55 * cirqueBowl));
  rimGlow += sheen * (vec3(0.99, 0.37, 0.22) * sunset * ndlRock * 0.46
           + vec3(0.42, 0.62, 1.0) * dusk * fresnel * 0.78);

  vec3 litColor = albedo * (warmSunLight + ambientLight + valleyBounce) + rimGlow;

  // -------------------------------------------------------------------------
  // Built-in Atmospheric Aerial Perspective (distance + altitude aware)
  // -------------------------------------------------------------------------
  float altAboveCam = max(0.0, vWorldPos.y - cameraPosition.y);
  // Lower valley haze is denser; high towering summits pierce into crisper alpine air
  float altitudeClear = exp(-altAboveCam * 0.0024);
  float effectiveFog = max(uFogDensity, 0.00007) * mix(0.50, 1.18, altitudeClear);

  // Exponential distance haze: crystal-clear Alpine visibility on sunny days, dense mist in snow/blizzard
  float hazeArg = camDist * effectiveFog * mix(0.68, 1.14, uStormFactor);
  float aerialFactor = 1.0 - exp(-hazeArg * hazeArg * 0.72 - camDist * effectiveFog * mix(0.20, 0.50, uStormFactor));
  aerialFactor = clamp(aerialFactor, 0.0, mix(0.36, 0.94, uStormFactor));

  // Sunlit blue-gold alpine aerial haze vs stormy mist
  float sunForward = pow(max(dot(-viewDir, sunDir), 0.0), 4.0);
  vec3 clearBlueHaze = mix(uHorizonColor, mix(uSkyTopColor, uHorizonColor, 0.62), 0.32);
  vec3 goldenMist = mix(clearBlueHaze, uSunColor * vec3(1.06, 0.98, 0.88), sunForward * 0.36 * uSunIntensity);
  vec3 stormMist = mix(uHorizonColor * 0.94, uAmbientColor * 0.88, 0.25);
  vec3 aerialColor = mix(goldenMist, stormMist, uStormFactor);

  // Slightly deeper blue aerial tint for upper distant peaks against the sky
  aerialColor = mix(aerialColor, mix(uSkyTopColor, uHorizonColor, 0.55), smoothstep(80.0, 420.0, altAboveCam) * 0.22 * (1.0 - uStormFactor));

  // Ground fog plus a broken inversion layer. Both use a single drifting 2D sample.
  float veil = 0.0;
  if (relAlt < 0.52) {
    float billow = mNoise2(vWorldPos.xz * 0.0036 + vec2(0.005, -0.002) * uMistTime);
    float height = relAlt + (billow - 0.5) * 0.13;
    float ground = 1.0 - smoothstep(0.02, 0.27, height);
    float bank = 1.0 - smoothstep(0.02, 0.145, abs(height - 0.29));
    veil = (ground * 0.49 + bank * billow * 0.31) * smoothstep(115.0, 680.0, camDist)
         * (0.72 + cirqueBowl * 0.28);
  }
  vec3 mist = mix(aerialColor, vec3(0.60, 0.72, 0.92), 0.32 - 0.18 * dusk);
  vec3 finalColor = mix(mix(litColor, aerialColor, aerialFactor), mist, veil);

  gl_FragColor = vec4(finalColor, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export class AlpineMountainRange {
  public readonly group: THREE.Group;

  private readonly material: THREE.ShaderMaterial;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly uniforms: {
    uSunDir: { value: THREE.Vector3 };
    uSunColor: { value: THREE.Color };
    uSunIntensity: { value: number };
    uSkyTopColor: { value: THREE.Color };
    uHorizonColor: { value: THREE.Color };
    uAmbientColor: { value: THREE.Color };
    uFogDensity: { value: number };
    uMistTime: { value: number };
    uStormFactor: { value: number };
  };

  constructor(options: AlpineMountainOptions) {
    this.group = new THREE.Group();
    this.group.name = options.forChaletBackdrop
      ? 'AlpineMountainAmphitheater'
      : 'AlpineMountainRange';

    this.uniforms = {
      uSunDir: { value: new THREE.Vector3(0.76, 0.44, 0.48).normalize() },
      uSunColor: { value: new THREE.Color(0xfff0d2) },
      uSunIntensity: { value: 1.0 },
      uSkyTopColor: { value: new THREE.Color(0x0d3b82) },
      uHorizonColor: { value: new THREE.Color(0xd6eaff) },
      uAmbientColor: { value: new THREE.Color(0x7db2f0) },
      uFogDensity: { value: 0.00048 },
      uMistTime: { value: 0 },
      uStormFactor: { value: 0.0 },
    };

    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: MOUNTAIN_VERTEX_SHADER,
      fragmentShader: MOUNTAIN_FRAGMENT_SHADER,
      side: THREE.FrontSide,
      depthWrite: true,
      fog: false,
    });

    if (options.forChaletBackdrop) {
      this.buildChaletAmphitheater(options);
    } else {
      this.buildValleyMassifs(options);
    }
  }

  private buildValleyMassifs(options: AlpineMountainOptions): void {
    const length = Math.max(200, options.length);
    const verticalDrop = options.verticalDrop;
    const seed = options.seed;
    const valleyHalfWidth = options.valleyHalfWidth ?? 98;

    const sampleCenterX = options.sampleCenterX ?? (() => 0);
    const sampleBaseY =
      options.sampleBaseY ??
      ((z: number) => {
        const t = THREE.MathUtils.clamp(z / length, 0, 1);
        return -t * verticalDrop;
      });

    // Left (-1) and Right (+1) continuous flanking Alpine massifs
    for (const side of [-1, 1] as const) {
      const geo = this.createFlankingMassifGeometry(
        side,
        length,
        seed,
        valleyHalfWidth,
        sampleCenterX,
        sampleBaseY,
      );
      this.geometries.push(geo);
      const mesh = new THREE.Mesh(geo, this.material);
      mesh.name = side < 0 ? 'AlpineFlankLeft' : 'AlpineFlankRight';
      mesh.frustumCulled = true;
      this.group.add(mesh);
    }

    // Far horizon cathedral massif closing the valley at Z = length + 260..950
    const horizonGeo = this.createHorizonMassifGeometry(
      length,
      seed,
      sampleCenterX,
      sampleBaseY,
    );
    this.geometries.push(horizonGeo);
    const horizonMesh = new THREE.Mesh(horizonGeo, this.material);
    horizonMesh.name = 'AlpineHorizonMassif';
    horizonMesh.frustumCulled = true;
    this.group.add(horizonMesh);
  }

  private createFlankingMassifGeometry(
    side: -1 | 1,
    length: number,
    seed: number,
    valleyHalfWidth: number,
    sampleCenterX: (z: number) => number,
    sampleBaseY: (z: number) => number,
  ): THREE.BufferGeometry {
    const segZ = 96;
    const segU = 28;
    const zMin = -240;
    const zMax = length + 340;
    const zSpan = zMax - zMin;
    const lateralSpan = 560;

    // Deterministic cathedral Matterhorn/Eiger peak complexes along the flank
    const peakCount = 7;
    const peaks: PeakSpec[] = [];
    for (let i = 0; i < peakCount; i++) {
      const frac = (i + 0.5) / peakCount;
      const r1 = hash2(i, side + 3, seed + 11.3);
      const r2 = hash2(i + 17, side + 9, seed + 27.9);
      const r3 = hash2(i + 41, side + 5, seed + 63.1);

      peaks.push({
        u: 0.34 + r1 * 0.42,
        v: THREE.MathUtils.clamp(frac + (r2 - 0.5) * 0.11, 0.06, 0.94),
        height: 250 + r3 * 225, // Dramatic 250–475m cathedral peaks above valley
        radiusU: 0.24 + r2 * 0.14,
        radiusV: 0.085 + r1 * 0.045,
        ribs: i % 2 === 0 ? 3 : 4,
        phase: r3 * Math.PI * 2.0,
        sharpness: 1.25 + r2 * 0.55,
        hornBendX: (r1 - 0.5) * 28 * side,
        hornBendZ: (r2 - 0.5) * 24,
      });
    }

    // Secondary lower foothills closer to the valley edge for multi-layered depth
    const foothillCount = 6;
    const foothills: PeakSpec[] = [];
    for (let i = 0; i < foothillCount; i++) {
      const r1 = hash2(i + 73, side + 1, seed + 91.4);
      const r2 = hash2(i + 97, side + 4, seed + 14.2);
      foothills.push({
        u: 0.15 + r1 * 0.15,
        v: (i + 0.4 + r2 * 0.3) / foothillCount,
        height: 85 + r2 * 85,
        radiusU: 0.14 + r1 * 0.07,
        radiusV: 0.07 + r2 * 0.04,
        ribs: 3,
        phase: r1 * Math.PI * 2.0,
        sharpness: 1.05,
        hornBendX: 0,
        hornBendZ: 0,
      });
    }

    const vertCount = (segU + 1) * (segZ + 1);
    const positions = new Float32Array(vertCount * 3);
    const ridgeData = new Float32Array(vertCount * 3);

    const sideSeed = seed + (side < 0 ? 37.1 : 113.7);
    let ptr = 0;

    for (let iz = 0; iz <= segZ; iz++) {
      const v = iz / segZ;
      const z = zMin + v * zSpan;
      const clampedZ = THREE.MathUtils.clamp(z, 0, length);
      const centerX = sampleCenterX(clampedZ);
      const baseY = sampleBaseY(clampedZ);

      for (let iu = 0; iu <= segU; iu++) {
        const u = iu / segU;
        // Denser sampling closer to valley foothills, expanding toward distant summit ridges
        const distFromToe = Math.pow(u, 1.18) * lateralSpan;
        let wx = centerX + side * (valleyHalfWidth - 6.0 + distFromToe);
        let wz = z;

        // Smooth rise from tucked valley toe (u=0 -> -26m below edge) up into mountain wall
        const toeBlend = smooth01(0.0, 0.14, u);
        const crestEnvelope = smooth01(0.04, 0.34, u) * (1.0 - smooth01(0.84, 1.0, u) * 0.42);
        const endFade = smooth01(0.0, 0.06, v) * (1.0 - smooth01(0.95, 1.0, v) * 0.35);

        // Multi-octave ridged multifractal alpine mass
        const nx = wx * 0.0029;
        const nz = wz * 0.0029;
        const majorRidge = ridgedMultifractal(nx, nz, sideSeed, 6);
        const secondaryArete = ridgedMultifractal(nx * 2.35 + 4.1, nz * 2.35 - 3.7, sideSeed + 41.3, 4);
        const broadMass = fbm2(nx * 0.72 - 2.3, nz * 0.72 + 5.1, sideSeed + 79.6, 4);

        // Glacial cirque bowl carving on upper-mid valley flanks
        const cirque = sampleCirqueBowl(nx * 1.45, nz * 1.45, sideSeed) * smooth01(0.16, 0.46, u) * (1.0 - smooth01(0.70, 0.92, u));

        let elev =
          (majorRidge * 195.0 + secondaryArete * 68.0 + broadMass * 92.0) * crestEnvelope * (0.65 + 0.35 * endFade);
        elev -= cirque * 52.0 * crestEnvelope;

        // Sculpt cathedral Matterhorn/Eiger summits with sharp star-arête ridges
        let hornInfluence = 0.0;
        let bendX = 0.0;
        let bendZ = 0.0;
        for (const p of peaks) {
          const du = (u - p.u) / p.radiusU;
          const dv = (v - p.v) / p.radiusV;
          const d2 = du * du + dv * dv;
          if (d2 < 2.2) {
            const dist = Math.sqrt(d2);
            const ang = Math.atan2(dv, du);
            const starArete = 0.78 + 0.22 * Math.pow(Math.abs(Math.cos(ang * p.ribs * 0.5 + p.phase)), 0.75);
            const falloff = Math.pow(Math.max(0.0, 1.0 - dist / 1.42), p.sharpness);
            const contrib = p.height * falloff * starArete * (0.76 + 0.38 * majorRidge);
            if (contrib > hornInfluence) {
              hornInfluence = contrib;
            }
            const summitWeight = Math.pow(falloff, 2.2);
            bendX += p.hornBendX * summitWeight;
            bendZ += p.hornBendZ * summitWeight;
          }
        }

        // Blend secondary valley foothills
        let footBoost = 0.0;
        for (const f of foothills) {
          const du = (u - f.u) / f.radiusU;
          const dv = (v - f.v) / f.radiusV;
          const d2 = du * du + dv * dv;
          if (d2 < 1.8) {
            const dist = Math.sqrt(d2);
            const falloff = Math.pow(Math.max(0.0, 1.0 - dist / 1.32), 1.35);
            footBoost = Math.max(footBoost, f.height * falloff * (0.72 + 0.42 * secondaryArete));
          }
        }

        elev = Math.max(elev, elev * 0.45 + hornInfluence) + footBoost * 0.55;
        // Crisp high-frequency crag detail near ridges
        elev += (secondaryArete - 0.45) * 26.0 * smooth01(0.18, 0.55, u);

        // Tuck toe cleanly under the terrain skirt so no gap ever appears
        const tuckedY = THREE.MathUtils.lerp(baseY - 26.0, baseY - 4.0 + elev, toeBlend);

        wx += bendX;
        wz += bendZ;

        positions[ptr] = wx;
        positions[ptr + 1] = tuckedY;
        positions[ptr + 2] = wz;

        // Ridge / cirque / relative altitude attributes for fragment shader
        const ridgeCrest = THREE.MathUtils.clamp(majorRidge * 0.72 + secondaryArete * 0.42 - cirque * 0.3, 0, 1);
        const relAlt = THREE.MathUtils.clamp((tuckedY - (baseY - 10.0)) / 420.0, 0, 1);
        ridgeData[ptr] = ridgeCrest;
        ridgeData[ptr + 1] = cirque;
        ridgeData[ptr + 2] = relAlt;

        ptr += 3;
      }
    }

    return this.buildVerifiedGridGeometry(positions, ridgeData, segU, segZ);
  }

  private createHorizonMassifGeometry(
    length: number,
    seed: number,
    sampleCenterX: (z: number) => number,
    sampleBaseY: (z: number) => number,
  ): THREE.BufferGeometry {
    const segU = 76; // lateral X
    const segV = 26; // depth Z
    const endCenterX = sampleCenterX(length);
    const endBaseY = sampleBaseY(length);

    const halfWidthX = 960;
    const zNear = length + 115;
    const zFar = length + 935;
    const zSpan = zFar - zNear;

    // Iconic multi-peak skyline closing the far valley at Z = length + 260..935
    const horizonPeaks: PeakSpec[] = [
      { u: 0.14, v: 0.42, height: 340, radiusU: 0.15, radiusV: 0.28, ribs: 4, phase: 0.6, sharpness: 1.35, hornBendX: -16, hornBendZ: 10 },
      { u: 0.32, v: 0.54, height: 425, radiusU: 0.14, radiusV: 0.32, ribs: 3, phase: 1.4, sharpness: 1.5, hornBendX: 18, hornBendZ: -8 },
      { u: 0.51, v: 0.66, height: 510, radiusU: 0.16, radiusV: 0.34, ribs: 4, phase: 2.1, sharpness: 1.55, hornBendX: -22, hornBendZ: 12 }, // Central cathedral Matterhorn
      { u: 0.69, v: 0.52, height: 440, radiusU: 0.15, radiusV: 0.30, ribs: 3, phase: 0.9, sharpness: 1.45, hornBendX: 14, hornBendZ: 8 },
      { u: 0.87, v: 0.44, height: 355, radiusU: 0.16, radiusV: 0.28, ribs: 4, phase: 2.7, sharpness: 1.35, hornBendX: 16, hornBendZ: -10 },
      // Closer layered foothill spurs at Z ≈ length + 260..420 for clear depth separation
      { u: 0.24, v: 0.24, height: 185, radiusU: 0.12, radiusV: 0.18, ribs: 3, phase: 1.9, sharpness: 1.2, hornBendX: 0, hornBendZ: 0 },
      { u: 0.62, v: 0.26, height: 205, radiusU: 0.13, radiusV: 0.19, ribs: 3, phase: 0.3, sharpness: 1.2, hornBendX: 0, hornBendZ: 0 },
      { u: 0.44, v: 0.20, height: 140, radiusU: 0.11, radiusV: 0.16, ribs: 3, phase: 2.8, sharpness: 1.15, hornBendX: 0, hornBendZ: 0 },
    ];

    const vertCount = (segU + 1) * (segV + 1);
    const positions = new Float32Array(vertCount * 3);
    const ridgeData = new Float32Array(vertCount * 3);
    const hSeed = seed + 211.9;
    let ptr = 0;

    for (let iv = 0; iv <= segV; iv++) {
      const v = iv / segV;
      // Gentle forward-curving amphitheater arc so horizon wraps naturally into flanks
      const zLinear = zNear + Math.pow(v, 1.08) * zSpan;

      for (let iu = 0; iu <= segU; iu++) {
        const u = iu / segU;
        const centeredU = u * 2.0 - 1.0; // -1..1
        let wx = endCenterX + centeredU * halfWidthX;
        let wz = zLinear - centeredU * centeredU * 145.0 * smooth01(0.1, 0.9, v);

        const toeBlend = smooth01(0.0, 0.14, v);
        const depthEnv = smooth01(0.05, 0.32, v) * (1.0 - smooth01(0.86, 1.0, v) * 0.45);

        const nx = wx * 0.0024;
        const nz = wz * 0.0024;
        const majorRidge = ridgedMultifractal(nx, nz, hSeed, 6);
        const secRidge = ridgedMultifractal(nx * 2.4 + 7.2, nz * 2.4 - 5.1, hSeed + 31.7, 4);
        const broad = fbm2(nx * 0.65, nz * 0.65, hSeed + 67.3, 4);
        const cirque = sampleCirqueBowl(nx * 1.35, nz * 1.35, hSeed) * smooth01(0.18, 0.55, v);

        let elev = (majorRidge * 210.0 + secRidge * 72.0 + broad * 95.0) * depthEnv;
        elev -= cirque * 55.0 * depthEnv;

        let peakBoost = 0.0;
        let bendX = 0.0;
        let bendZ = 0.0;
        for (const p of horizonPeaks) {
          const du = (u - p.u) / p.radiusU;
          const dv = (v - p.v) / p.radiusV;
          const d2 = du * du + dv * dv;
          if (d2 < 2.2) {
            const dist = Math.sqrt(d2);
            const ang = Math.atan2(dv, du);
            const starArete = 0.76 + 0.24 * Math.pow(Math.abs(Math.cos(ang * p.ribs * 0.5 + p.phase)), 0.75);
            const falloff = Math.pow(Math.max(0.0, 1.0 - dist / 1.42), p.sharpness);
            const contrib = p.height * falloff * starArete * (0.76 + 0.38 * majorRidge);
            if (contrib > peakBoost) {
              peakBoost = contrib;
            }
            const sw = Math.pow(falloff, 2.2);
            bendX += p.hornBendX * sw;
            bendZ += p.hornBendZ * sw;
          }
        }

        elev = Math.max(elev, elev * 0.42 + peakBoost);
        elev += (secRidge - 0.42) * 28.0 * smooth01(0.15, 0.5, v);

        const wy = THREE.MathUtils.lerp(endBaseY - 38.0, endBaseY - 18.0 + elev, toeBlend);
        wx += bendX;
        wz += bendZ;

        positions[ptr] = wx;
        positions[ptr + 1] = wy;
        positions[ptr + 2] = wz;

        ridgeData[ptr] = THREE.MathUtils.clamp(majorRidge * 0.72 + secRidge * 0.42 - cirque * 0.28, 0, 1);
        ridgeData[ptr + 1] = cirque;
        ridgeData[ptr + 2] = THREE.MathUtils.clamp((wy - (endBaseY - 20.0)) / 480.0, 0, 1);

        ptr += 3;
      }
    }

    return this.buildVerifiedGridGeometry(positions, ridgeData, segU, segV);
  }

  /**
   * Dramatic 180-degree Matterhorn/Eiger Alpine amphitheater at Z = 140..720
   * framed directly through the chalet's giant panoramic window (+Z).
   */
  private buildChaletAmphitheater(options: AlpineMountainOptions): void {
    const segTheta = 96;
    const segR = 30;
    const seed = options.seed + 307.5;
    const baseY = options.sampleBaseY ? options.sampleBaseY(0) : -24.0;
    const centerX = options.sampleCenterX ? options.sampleCenterX(0) : 0.0;

    const rNear = 135.0;
    const rFar = 735.0;
    const rSpan = rFar - rNear;
    const halfArc = Math.PI * 0.56; // >180 deg panorama filling entire window & flanks

    // Hero Matterhorn + Eiger + Mönch cathedral composition framed cleanly inside the chalet window
    const amphPeaks: PeakSpec[] = [
      // Central-left iconic Matterhorn pyramidal horn framed right in the panoramic window
      { u: 0.47, v: 0.58, height: 265, radiusU: 0.11, radiusV: 0.30, ribs: 4, phase: 0.85, sharpness: 1.55, hornBendX: -22, hornBendZ: 10 },
      // Towering Eiger east-flank massif
      { u: 0.63, v: 0.54, height: 235, radiusU: 0.12, radiusV: 0.28, ribs: 3, phase: 2.05, sharpness: 1.42, hornBendX: 16, hornBendZ: -8 },
      // Majestic Western Glacier peak
      { u: 0.31, v: 0.52, height: 225, radiusU: 0.12, radiusV: 0.28, ribs: 3, phase: 1.35, sharpness: 1.45, hornBendX: -14, hornBendZ: 6 },
      // Distant high cathedral backdrop summits peeking behind the cols (strong aerial perspective)
      { u: 0.55, v: 0.82, height: 320, radiusU: 0.14, radiusV: 0.26, ribs: 4, phase: 1.7, sharpness: 1.48, hornBendX: 12, hornBendZ: 14 },
      { u: 0.38, v: 0.80, height: 295, radiusU: 0.14, radiusV: 0.25, ribs: 3, phase: 0.4, sharpness: 1.40, hornBendX: -18, hornBendZ: 10 },
      // Far left & right 180-degree amphitheater wings
      { u: 0.15, v: 0.54, height: 225, radiusU: 0.13, radiusV: 0.30, ribs: 4, phase: 2.5, sharpness: 1.35, hornBendX: -12, hornBendZ: -12 },
      { u: 0.82, v: 0.56, height: 235, radiusU: 0.13, radiusV: 0.30, ribs: 4, phase: 0.6, sharpness: 1.35, hornBendX: 14, hornBendZ: -10 },
      { u: 0.04, v: 0.46, height: 195, radiusU: 0.11, radiusV: 0.28, ribs: 3, phase: 1.1, sharpness: 1.25, hornBendX: 0, hornBendZ: 0 },
      { u: 0.95, v: 0.48, height: 200, radiusU: 0.11, radiusV: 0.28, ribs: 3, phase: 2.9, sharpness: 1.25, hornBendX: 0, hornBendZ: 0 },
      // Foreground valley framing foothills (R = 160..270) leaving a scenic V-notch right at u=0.5
      { u: 0.36, v: 0.18, height: 92, radiusU: 0.10, radiusV: 0.17, ribs: 3, phase: 0.7, sharpness: 1.15, hornBendX: 0, hornBendZ: 0 },
      { u: 0.65, v: 0.20, height: 100, radiusU: 0.11, radiusV: 0.18, ribs: 3, phase: 2.2, sharpness: 1.15, hornBendX: 0, hornBendZ: 0 },
      { u: 0.20, v: 0.22, height: 112, radiusU: 0.10, radiusV: 0.18, ribs: 3, phase: 1.5, sharpness: 1.18, hornBendX: 0, hornBendZ: 0 },
      { u: 0.80, v: 0.22, height: 116, radiusU: 0.10, radiusV: 0.18, ribs: 3, phase: 0.2, sharpness: 1.18, hornBendX: 0, hornBendZ: 0 },
    ];

    const vertCount = (segTheta + 1) * (segR + 1);
    const positions = new Float32Array(vertCount * 3);
    const ridgeData = new Float32Array(vertCount * 3);
    let ptr = 0;

    for (let ir = 0; ir <= segR; ir++) {
      const v = ir / segR;
      const radius = rNear + Math.pow(v, 1.12) * rSpan;

      for (let it = 0; it <= segTheta; it++) {
        const u = it / segTheta;
        const theta = (u * 2.0 - 1.0) * halfArc;

        let wx = centerX + Math.sin(theta) * radius;
        let wz = Math.cos(theta) * radius;

        const toeBlend = smooth01(0.0, 0.12, v);
        const radialEnv = smooth01(0.04, 0.32, v) * (1.0 - smooth01(0.88, 1.0, v) * 0.38);

        // Gently carve a foreground glacial valley sightline directly in front of the window
        const centerSightline = Math.exp(-Math.pow((u - 0.5) / 0.11, 2.0)) * (1.0 - smooth01(0.18, 0.42, v));

        const nx = wx * 0.0031;
        const nz = wz * 0.0031;
        const majorRidge = ridgedMultifractal(nx, nz, seed, 6);
        const secRidge = ridgedMultifractal(nx * 2.3 + 5.7, nz * 2.3 - 3.9, seed + 43.1, 4);
        const broad = fbm2(nx * 0.7, nz * 0.7, seed + 88.4, 4);
        const cirque = sampleCirqueBowl(nx * 1.4, nz * 1.4, seed) * smooth01(0.16, 0.58, v);

        let elev = (majorRidge * 150.0 + secRidge * 54.0 + broad * 68.0) * radialEnv;
        elev -= cirque * 42.0 * radialEnv;
        elev *= 1.0 - centerSightline * 0.62;

        let peakBoost = 0.0;
        let bendX = 0.0;
        let bendZ = 0.0;
        for (const p of amphPeaks) {
          const du = (u - p.u) / p.radiusU;
          const dv = (v - p.v) / p.radiusV;
          const d2 = du * du + dv * dv;
          if (d2 < 2.2) {
            const dist = Math.sqrt(d2);
            const ang = Math.atan2(dv, du);
            const starArete = 0.75 + 0.25 * Math.pow(Math.abs(Math.cos(ang * p.ribs * 0.5 + p.phase)), 0.72);
            const falloff = Math.pow(Math.max(0.0, 1.0 - dist / 1.42), p.sharpness);
            const contrib = p.height * falloff * starArete * (0.76 + 0.38 * majorRidge);
            if (contrib > peakBoost) {
              peakBoost = contrib;
            }
            const sw = Math.pow(falloff, 2.2);
            bendX += p.hornBendX * sw;
            bendZ += p.hornBendZ * sw;
          }
        }

        elev = Math.max(elev, elev * 0.40 + peakBoost);
        elev += (secRidge - 0.44) * 20.0 * smooth01(0.14, 0.55, v);

        const wy = THREE.MathUtils.lerp(baseY - 14.0, baseY + elev, toeBlend);
        wx += bendX;
        wz += bendZ;

        positions[ptr] = wx;
        positions[ptr + 1] = wy;
        positions[ptr + 2] = wz;

        ridgeData[ptr] = THREE.MathUtils.clamp(majorRidge * 0.72 + secRidge * 0.42 - cirque * 0.28, 0, 1);
        ridgeData[ptr + 1] = cirque;
        ridgeData[ptr + 2] = THREE.MathUtils.clamp((wy - baseY) / 360.0, 0, 1);

        ptr += 3;
      }
    }

    const geo = this.buildVerifiedGridGeometry(positions, ridgeData, segTheta, segR);
    this.geometries.push(geo);

    const mesh = new THREE.Mesh(geo, this.material);
    mesh.name = 'ChaletAlpineAmphitheaterMesh';
    mesh.frustumCulled = false;
    this.group.add(mesh);
  }

  /**
   * Builds an indexed BufferGeometry from a `(segU+1) x (segV+1)` surface grid and verifies
   * triangle winding so front faces (`THREE.FrontSide`) always point skyward (+Y).
   */
  private buildVerifiedGridGeometry(
    positions: Float32Array,
    ridgeData: Float32Array,
    segU: number,
    segV: number,
  ): THREE.BufferGeometry {
    const rowStride = segU + 1;
    const indices = new Uint32Array(segU * segV * 6);
    let idx = 0;

    for (let iv = 0; iv < segV; iv++) {
      for (let iu = 0; iu < segU; iu++) {
        const a = iv * rowStride + iu;
        const b = a + 1;
        const c = a + rowStride;
        const d = c + 1;
        indices[idx++] = a;
        indices[idx++] = b;
        indices[idx++] = c;
        indices[idx++] = b;
        indices[idx++] = d;
        indices[idx++] = c;
      }
    }

    // Verify average face normal Y sign so FrontSide is guaranteed upward-facing
    let nySum = 0;
    const sampleStep = Math.max(1, Math.floor((indices.length / 3) / 120)) * 3;
    for (let i = 0; i < indices.length; i += sampleStep) {
      const i0 = indices[i] * 3;
      const i1 = indices[i + 1] * 3;
      const i2 = indices[i + 2] * 3;

      const e1x = positions[i1] - positions[i0];
      const e1z = positions[i1 + 2] - positions[i0 + 2];
      const e2x = positions[i2] - positions[i0];
      const e2z = positions[i2 + 2] - positions[i0 + 2];

      // Y component of (e1 x e2) = e1.z * e2.x - e1.x * e2.z
      nySum += e1z * e2x - e1x * e2z;
    }

    if (nySum < 0) {
      for (let i = 0; i < indices.length; i += 3) {
        const tmp = indices[i + 1];
        indices[i + 1] = indices[i + 2];
        indices[i + 2] = tmp;
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aRidgeData', new THREE.BufferAttribute(ridgeData, 3));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
  }

  public update(weather: WeatherState, sunDir: THREE.Vector3): void {
    this.uniforms.uMistTime.value = performance.now() * 0.001;
    this.uniforms.uSunDir.value.copy(sunDir).normalize();
    this.uniforms.uSunColor.value.setHex(weather.sunColorHex);
    this.uniforms.uSunIntensity.value = weather.sunIntensity;
    this.uniforms.uSkyTopColor.value.setHex(weather.skyTopHex);
    this.uniforms.uHorizonColor.value.setHex(weather.skyHorizonHex);
    this.uniforms.uAmbientColor.value.setHex(weather.ambientColorHex);
    this.uniforms.uFogDensity.value = weather.fogDensity;
    this.uniforms.uStormFactor.value = THREE.MathUtils.clamp((weather.snowfall - 0.12) / 0.88, 0, 1);
  }

  public dispose(): void {
    for (const geo of this.geometries) {
      geo.dispose();
    }
    this.geometries.length = 0;
    this.material.dispose();
    this.group.clear();
  }
}
