import * as THREE from 'three';
import type { WeatherState } from '../core/Contracts';
import { isIOSDevice, isTouchDevice } from '../core/Device';

export interface SnowUniforms {
  uTime: { value: number };
  uSparkle: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uSunColor: { value: THREE.Color };
  uShadowTint: { value: THREE.Color };
  uSnowfall: { value: number };
  uSnowDiffMap: { value: THREE.Texture };
  uSnowNorMap: { value: THREE.Texture };
  uSnowRoughMap: { value: THREE.Texture };
  uHasSnowPhoto: { value: number };
  uSnowRippleNorMap: { value: THREE.Texture };
  uSnowDispMap: { value: THREE.Texture };
  uHasSnowRipple: { value: number };
  uHasSnowDisp: { value: number };
  uMobileFast: { value: number };
  uDeformMap: { value: THREE.Texture };
  uDeformOrigin: { value: THREE.Vector2 };
  uDeformSize: { value: number };
  uDeformEnabled: { value: number };
}

let sharedSnowDiffTex: THREE.Texture | null = null;
let sharedSnowNorTex: THREE.Texture | null = null;
let sharedSnowRoughTex: THREE.Texture | null = null;
let sharedSnowRippleNorTex: THREE.Texture | null = null;
let sharedSnowDispTex: THREE.Texture | null = null;
let sharedSnowPhotoReady = false;
let sharedSnowRippleReady = false;
let sharedSnowDispReady = false;
let sharedSnowPhotoStarted = false;
const snowUniformSubscribers = new Set<SnowUniforms>();

function makeFlatDataTex(r: number, g: number, b: number, srgb: boolean): THREE.DataTexture {
  const data = new Uint8Array([r, g, b, 255]);
  const tex = new THREE.DataTexture(data, 1, 1);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function applySharedMaps(uniforms: SnowUniforms): void {
  if (sharedSnowPhotoReady && sharedSnowDiffTex && sharedSnowNorTex && sharedSnowRoughTex) {
    uniforms.uSnowDiffMap.value = sharedSnowDiffTex;
    uniforms.uSnowNorMap.value = sharedSnowNorTex;
    uniforms.uSnowRoughMap.value = sharedSnowRoughTex;
    uniforms.uHasSnowPhoto.value = 1.0;
  }
  if (sharedSnowRippleReady && sharedSnowRippleNorTex) {
    uniforms.uSnowRippleNorMap.value = sharedSnowRippleNorTex;
    uniforms.uHasSnowRipple.value = 1.0;
  }
  if (sharedSnowDispReady && sharedSnowDispTex) {
    uniforms.uSnowDispMap.value = sharedSnowDispTex;
    uniforms.uHasSnowDisp.value = 1.0;
  }
}

function ensureSnowPhotoMaps(uniforms: SnowUniforms): void {
  snowUniformSubscribers.add(uniforms);
  applySharedMaps(uniforms);
  if (sharedSnowPhotoStarted || typeof window === 'undefined' || typeof Image === 'undefined') {
    return;
  }
  sharedSnowPhotoStarted = true;
  const loader = new THREE.TextureLoader();
  // Mobile & iOS Safari use crisp 1K snow textures (~1.6 MB download / ~21 MB VRAM instead of ~256 MB 4K VRAM)
  // to stay well within iOS Jetsam memory limits while looking razor-sharp on phone screens.
  const isIOS = isIOSDevice();
  const useMobile1k = isIOS || isTouchDevice();
  const suffix = useMobile1k ? '_1k' : '';
  const maxAniso = isIOS ? 4 : 8;
  const prep = (tex: THREE.Texture, srgb: boolean): THREE.Texture => {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = maxAniso;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  void Promise.all([
    loader.loadAsync(`./assets/textures/snow_diff${suffix}.jpg`),
    loader.loadAsync(`./assets/textures/snow_nor${suffix}.jpg`),
    loader.loadAsync(`./assets/textures/snow_rough${suffix}.jpg`),
  ])
    .then(([diff, nor, rough]) => {
      sharedSnowDiffTex = prep(diff, true);
      sharedSnowNorTex = prep(nor, false);
      sharedSnowRoughTex = prep(rough, false);
      sharedSnowPhotoReady = true;
      for (const sub of snowUniformSubscribers) {
        applySharedMaps(sub);
      }
    })
    .catch(() => {
      // Gracefully keep procedural snow if photographic maps are unavailable
    });

  void loader
    .loadAsync(`./assets/textures/snow_ripple_nor${suffix}.jpg`)
    .then((rippleNor) => {
      sharedSnowRippleNorTex = prep(rippleNor, false);
      sharedSnowRippleReady = true;
      for (const sub of snowUniformSubscribers) {
        applySharedMaps(sub);
      }
    })
    .catch(() => {
      // Optional complementary wind-rippled normal map
    });

  // Skip 2K snow_disp.jpg on mobile/iOS (unused by uMobileFast shader, saves ~21 MB VRAM)
  if (!useMobile1k) {
    void loader
      .loadAsync('./assets/textures/snow_disp.jpg')
      .then((disp) => {
        sharedSnowDispTex = prep(disp, false);
        sharedSnowDispReady = true;
        for (const sub of snowUniformSubscribers) {
          applySharedMaps(sub);
        }
      })
      .catch(() => {
        // Optional photographic height/cavity map
      });
  }
}

export function createSnowUniforms(): SnowUniforms {
  const uniforms: SnowUniforms = {
    uTime: { value: 0 },
    uSparkle: { value: 0.85 },
    uSunDir: { value: new THREE.Vector3(0.45, 0.72, 0.52).normalize() },
    uSunColor: { value: new THREE.Color(0xfff5e4) },
    uShadowTint: { value: new THREE.Color(0x7cb0eb) },
    uSnowfall: { value: 0.1 },
    uSnowDiffMap: { value: makeFlatDataTex(245, 248, 255, true) },
    uSnowNorMap: { value: makeFlatDataTex(128, 128, 255, false) },
    uSnowRoughMap: { value: makeFlatDataTex(180, 180, 180, false) },
    uHasSnowPhoto: { value: 0.0 },
    uSnowRippleNorMap: { value: makeFlatDataTex(128, 128, 255, false) },
    uSnowDispMap: { value: makeFlatDataTex(128, 128, 128, false) },
    uHasSnowRipple: { value: 0.0 },
    uHasSnowDisp: { value: 0.0 },
    uMobileFast: { value: 0.0 },
    uDeformMap: { value: makeFlatDataTex(0, 0, 0, false) },
    uDeformOrigin: { value: new THREE.Vector2(0, 0) },
    uDeformSize: { value: 76.8 },
    uDeformEnabled: { value: 0.0 },
  };
  ensureSnowPhotoMaps(uniforms);
  return uniforms;
}

export function updateSnowUniforms(
  uniforms: SnowUniforms,
  elapsedTime: number,
  weather: WeatherState,
  sunDirection?: THREE.Vector3,
): void {
  uniforms.uTime.value = elapsedTime;
  uniforms.uSparkle.value = weather.sparkleStrength;
  uniforms.uSunColor.value.setHex(weather.sunColorHex);
  uniforms.uSnowfall.value = weather.snowfall;

  // Deep cool sapphire-glacial shadow bounce in clear alpine sun; steel-blue in blizzard
  const storm = THREE.MathUtils.clamp(weather.snowfall, 0, 1);
  uniforms.uShadowTint.value.setRGB(
    THREE.MathUtils.lerp(0.44, 0.42, storm),
    THREE.MathUtils.lerp(0.66, 0.53, storm),
    THREE.MathUtils.lerp(0.95, 0.71, storm),
  );

  if (sunDirection) {
    uniforms.uSunDir.value.copy(sunDirection).normalize();
  }
}

const SNOW_NOISE_GLSL = /* glsl */ `
float snowHash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

vec2 snowHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

vec3 snowHash33(vec3 p3) {
  p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yxx) * p3.zyx);
}

float snowNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = snowHash21(i);
  float b = snowHash21(i + vec2(1.0, 0.0));
  float c = snowHash21(i + vec2(0.0, 1.0));
  float d = snowHash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float snowFbm(vec2 p) {
  float value = 0.0;
  float amp = 0.5;
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    value += amp * snowNoise2(p);
    p = rot * p * 2.03 + vec2(17.1, 31.7);
    amp *= 0.5;
  }
  return value;
}

// Asymmetric wind-sculpted sastrugi snow waves for off-piste deep powder
float snowSastrugi(vec2 xz) {
  vec2 w = mat2(0.82, 0.57, -0.57, 0.82) * xz;
  float warp = snowNoise2(w * 0.085) * 2.2 + snowNoise2(w * 0.21) * 0.65;
  vec2 p1 = vec2(w.x * 0.19 + warp * 0.35, w.y * 0.062 - warp * 0.18);
  vec2 p2 = vec2(w.x * 0.44 - warp * 0.28, w.y * 0.15 + warp * 0.22);
  float ridge1 = 1.0 - abs(2.0 * snowNoise2(p1) - 1.0);
  float ridge2 = 1.0 - abs(2.0 * snowNoise2(p2 + vec2(11.3, 5.7)) - 1.0);
  return pow(max(ridge1, 0.001), 1.45) * 0.68 + pow(max(ridge2, 0.001), 1.35) * 0.32;
}

// Exact Voronoi fracture distance + cell random + fracture edge normal for glacier ice
vec4 iceVoronoi(vec2 p) {
  vec2 n = floor(p);
  vec2 f = fract(p);

  vec2 mg = vec2(0.0);
  vec2 mr = vec2(0.0);
  float md = 8.0;
  vec2 bestId = n;

  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = snowHash22(n + g);
      vec2 r = g + (0.14 + 0.72 * o) - f;
      float d = dot(r, r);
      if (d < md) {
        md = d;
        mr = r;
        mg = g;
        bestId = n + g;
      }
    }
  }

  float edgeDist = 8.0;
  vec2 edgeDir = vec2(1.0, 0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = mg + vec2(float(i), float(j));
      vec2 o = snowHash22(n + g);
      vec2 r = g + (0.14 + 0.72 * o) - f;
      vec2 diff = r - mr;
      float diffLenSq = dot(diff, diff);
      if (diffLenSq > 0.0001) {
        vec2 dir = diff * inversesqrt(diffLenSq);
        float d = dot(0.5 * (mr + r), dir);
        if (d < edgeDist) {
          edgeDist = d;
          edgeDir = dir;
        }
      }
    }
  }

  return vec4(edgeDist, snowHash21(bestId), edgeDir.x, edgeDir.y);
}

float snowHeightField(vec2 xz, float pisteMask, float iceMask) {
  float powderMask = (1.0 - pisteMask) * (1.0 - iceMask);
  float packedMask = pisteMask * (1.0 - iceMask);
  // Broad organic wind-sculpted alpine drifts (world space, zero tiling)
  float drift = snowFbm(xz * 0.055) * 0.44 + snowFbm(xz * 0.19) * 0.24;
  // Wind-sculpted sastrugi waves + deep soft snow pillows on off-piste shoulders
  float sastrugi = snowSastrugi(xz) * 0.34 * powderMask;
  float powderPillows = snowFbm(xz * 0.52 + vec2(4.2, -7.8)) * 0.28 * powderMask;
  // Subtle natural snow grain inside groomed piste
  float packedGrain = snowFbm(xz * 1.35) * 0.055 * packedMask;
  // Subtle wind-scoured glaze ripples on ice
  float iceRipple = snowFbm(xz * 0.38) * 0.055 * iceMask;
  return drift * (1.0 - iceMask * 0.70) + sastrugi + powderPillows + packedGrain + iceRipple;
}

// Sparse anti-aliased pinpoint diamond-dust ice crystal sparkle
vec2 snowCrystalSparkle(
  vec3 worldPos,
  vec3 nW,
  vec3 halfW,
  float cellScale,
  float specExp,
  float densityThreshold
) {
  float fw = length(fwidth(worldPos * cellScale));
  float aaFilter = 1.0 - smoothstep(0.42, 1.35, fw);
  if (aaFilter <= 0.005) return vec2(0.0);

  vec3 scaledP = worldPos * cellScale;
  vec3 cellId = floor(scaledP);
  vec3 cellFrac = fract(scaledP);
  vec3 rnd = snowHash33(cellId);

  // Circular pinpoint crystal mask inside each cell (tiny round stars, zero blocky static)
  vec2 jitterPos = vec2(0.24) + rnd.xy * 0.52;
  float radialDist = length(cellFrac.xz - jitterPos);
  float pinMask = 1.0 - smoothstep(0.045, 0.20, radialDist);

  vec3 facetN = normalize(nW + (rnd - 0.5) * 1.35);
  float specAlign = max(dot(facetN, halfW), 0.0001);
  float glint = pow(specAlign, specExp);
  // Not rnd.z: that also tilts the facet, so every crystal kept would face downhill, away from the chase camera
  float densityGate = smoothstep(densityThreshold, 0.996, fract(rnd.x * 57.31 + rnd.y * 13.73));

  return vec2(glint * pinMask * densityGate * aaFilter, rnd.x);
}
`;

export function createSnowMaterial(
  weatherUniforms?: SnowUniforms,
): THREE.MeshStandardMaterial {
  const uniforms = weatherUniforms ?? createSnowUniforms();

  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xf6faff),
    roughness: 0.72,
    metalness: 0.02,
    vertexColors: true,
    envMapIntensity: 0.9,
  });

  const fastCompile = uniforms.uMobileFast.value > 0.5;
  material.userData.snowUniforms = uniforms;
  material.customProgramCacheKey = () =>
    fastCompile ? 'rudolf-alpine-snow-v4-fast' : 'rudolf-alpine-snow-v4-full';

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uSparkle = uniforms.uSparkle;
    shader.uniforms.uSunDir = uniforms.uSunDir;
    shader.uniforms.uSunColor = uniforms.uSunColor;
    shader.uniforms.uShadowTint = uniforms.uShadowTint;
    shader.uniforms.uSnowfall = uniforms.uSnowfall;
    shader.uniforms.uSnowDiffMap = uniforms.uSnowDiffMap;
    shader.uniforms.uSnowNorMap = uniforms.uSnowNorMap;
    shader.uniforms.uSnowRoughMap = uniforms.uSnowRoughMap;
    shader.uniforms.uHasSnowPhoto = uniforms.uHasSnowPhoto;
    shader.uniforms.uSnowRippleNorMap = uniforms.uSnowRippleNorMap;
    shader.uniforms.uSnowDispMap = uniforms.uSnowDispMap;
    shader.uniforms.uHasSnowRipple = uniforms.uHasSnowRipple;
    shader.uniforms.uHasSnowDisp = uniforms.uHasSnowDisp;
    shader.uniforms.uMobileFast = uniforms.uMobileFast;
    shader.uniforms.uDeformMap = uniforms.uDeformMap;
    shader.uniforms.uDeformOrigin = uniforms.uDeformOrigin;
    shader.uniforms.uDeformSize = uniforms.uDeformSize;
    shader.uniforms.uDeformEnabled = uniforms.uDeformEnabled;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform sampler2D uDeformMap;
        uniform vec2 uDeformOrigin;
        uniform float uDeformSize;
        uniform float uDeformEnabled;
        varying vec3 vSnowWorldPos;
        varying vec3 vSnowWorldNormal;
        varying vec2 vSnowUv;
        `,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        if (uDeformEnabled > 0.5) {
          vec4 deformWp = modelMatrix * vec4(transformed, 1.0);
          vec2 dUv = (deformWp.xz - uDeformOrigin) / max(uDeformSize, 1.0);
          if (dUv.x > 0.02 && dUv.x < 0.98 && dUv.y > 0.02 && dUv.y < 0.98) {
            float dEdge = smoothstep(0.02, 0.08, dUv.x) * smoothstep(0.98, 0.92, dUv.x)
              * smoothstep(0.02, 0.08, dUv.y) * smoothstep(0.98, 0.92, dUv.y);
            vec3 dSample = texture2D(uDeformMap, dUv).rgb;
            transformed.y += (dSample.g * 0.12 - dSample.r * 0.26) * dEdge;
          }
        }
        `,
      )
      .replace(
        '#include <worldpos_vertex>',
        /* glsl */ `
        #include <worldpos_vertex>
        vec4 snowWp = modelMatrix * vec4(transformed, 1.0);
        vSnowWorldPos = snowWp.xyz;
        vSnowWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
        vSnowUv = uv;
        `,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        ${fastCompile ? '#define SNOW_FAST_PATH 1' : ''}
        uniform float uTime;
        uniform float uSparkle;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uShadowTint;
        uniform float uSnowfall;
        uniform sampler2D uSnowDiffMap;
        uniform sampler2D uSnowNorMap;
        uniform sampler2D uSnowRoughMap;
        uniform float uHasSnowPhoto;
        uniform sampler2D uSnowRippleNorMap;
        uniform sampler2D uSnowDispMap;
        uniform float uHasSnowRipple;
        uniform float uHasSnowDisp;
        uniform float uMobileFast;
        uniform sampler2D uDeformMap;
        uniform vec2 uDeformOrigin;
        uniform float uDeformSize;
        uniform float uDeformEnabled;
        varying vec3 vSnowWorldPos;
        varying vec3 vSnowWorldNormal;
        varying vec2 vSnowUv;
        ${SNOW_NOISE_GLSL}
        `,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        // Decode vertex color channels instead of multiplying raw RGB into diffuseColor
        #ifdef USE_COLOR
          float pisteMask = clamp(vColor.r, 0.0, 1.0);
          float iceMask = clamp(vColor.g, 0.0, 1.0);
          float snowAO = clamp(vColor.b, 0.35, 1.0);
        #else
          float pisteMask = 0.5;
          float iceMask = 0.0;
          float snowAO = 1.0;
        #endif

        float packedMask = pisteMask * (1.0 - iceMask);
        float powderMask = (1.0 - pisteMask) * (1.0 - iceMask);

        vec3 sunDirW = normalize(uSunDir);
        vec3 nWorld = normalize(vSnowWorldNormal);
        vec3 viewDirW = normalize(cameraPosition - vSnowWorldPos);
        float viewDist = length(vViewPosition);
        float NdotV = clamp(dot(nWorld, viewDirW), 0.0, 1.0);
        float sunFacing = clamp(dot(nWorld, sunDirW) * 0.5 + 0.5, 0.0, 1.0);
        float snowStorm = clamp(uSnowfall, 0.0, 1.0);

        // Only lay PistenBully groomer corduroy on sloped ski pistes, not flat chalet yard paths
        float slopeFactor = smoothstep(0.045, 0.13, length(nWorld.xz));

        // Exact lateral distance from piste centerline in meters (matches SlopeWorld non-linear X grid)
        float uLat = vSnowUv.x * 2.0 - 1.0;
        float absU = abs(uLat);
        float pisteLatM = sign(uLat) * (absU * 0.42 + pow(max(absU, 0.00001), 2.3) * 0.58) * 115.0;

        // PistenBully groomer pass bands (~4.6m tiller width) + fine 0.22m parallel corduroy ribs
        float passPos = pisteLatM / 4.6;
        float passId = floor(passPos);
        float passFrac = fract(passPos);
        float passSeam = 1.0 - smoothstep(0.0, 0.058, min(passFrac, 1.0 - passFrac));
        float passAlt = mod(passId, 2.0);
        float passLaneTint = mix(0.978, 1.022, passAlt) * (1.0 - passSeam * 0.032);

        float cordWaver = (snowNoise2(vec2(pisteLatM * 0.15, vSnowWorldPos.z * 0.038)) - 0.5) * 0.075;
        float cordPhase = (pisteLatM + cordWaver + passId * 0.13) * (6.2831853 / 0.22);
        float cordFw = fwidth(cordPhase);
        float cordAA = (1.0 - smoothstep(1.15, 2.95, cordFw)) * (1.0 - smoothstep(20.0, 66.0, viewDist));

        // Realistic corduroy tooth profile: crisp narrow trough, rounded velvet ridge
        float cordHeight = cos(cordPhase) - 0.22 * cos(2.0 * cordPhase);
        float cordNormalTilt = sin(cordPhase) - 0.44 * sin(2.0 * cordPhase);

        // Subtle cross-groomed overlap (~7 deg) along tiller seams & piste edges
        float crossPhase = (pisteLatM * 0.992 + vSnowWorldPos.z * 0.125) * (6.2831853 / 0.235);
        float crossFw = fwidth(crossPhase);
        float crossAA = (1.0 - smoothstep(1.15, 2.95, crossFw)) * (1.0 - smoothstep(16.0, 52.0, viewDist));
        float crossMask = clamp(passSeam * 0.70 + smoothstep(0.70, 0.26, pisteMask) * 0.42, 0.0, 0.72);
        float crossNormalTilt = sin(crossPhase) - 0.36 * sin(2.0 * crossPhase);

        // Gentle natural wear variation so corduroy reads like a real skied Swiss/Austrian piste
        #ifdef SNOW_FAST_PATH
        float cordWear = mix(0.68, 1.0, snowNoise2(vec2(pisteLatM * 0.13, vSnowWorldPos.z * 0.052)));
        #else
        float cordWear = mix(0.64, 1.0, snowFbm(vec2(pisteLatM * 0.13, vSnowWorldPos.z * 0.052)));
        #endif
        float cordMask = smoothstep(0.24, 0.78, packedMask) * slopeFactor * cordWear;

        // Dual-scale rotated world-space UV sampling (zero tiling at 85 km/h)
        mat2 rotFar = mat2(0.80, -0.60, 0.60, 0.80);
        mat2 invRotFar = mat2(0.80, 0.60, -0.60, 0.80);
        mat2 rotRipA = mat2(0.94, 0.34, -0.34, 0.94);
        mat2 invRotRipA = mat2(0.94, -0.34, 0.34, 0.94);
        mat2 rotRipB = mat2(-0.52, 0.85, -0.85, -0.52);
        mat2 invRotRipB = mat2(-0.52, -0.85, 0.85, -0.52);

        vec2 uvSnowNear = vSnowWorldPos.xz * 0.24;
        vec2 uvSnowFar = rotFar * (vSnowWorldPos.xz * 0.062) + vec2(3.7, 1.9);
        float photoNearFade = 1.0 - smoothstep(28.0, 125.0, viewDist);

        // Photographic micro-height for cavity AO & sunlit crest lift
        float snowDisp = 0.5;
        if (uHasSnowDisp > 0.5) {
          if (uMobileFast > 0.5) {
            snowDisp = texture2D(uSnowDispMap, uvSnowNear).r;
          } else {
            float dispNear = texture2D(uSnowDispMap, uvSnowNear).r;
            float dispFar = texture2D(uSnowDispMap, uvSnowFar).r;
            snowDisp = mix(dispFar, dispNear, 0.64 * photoNearFade);
          }
        }

        // Subsurface glacial scattering: warm creamy-gold sunlit crests vs cool sapphire-glacial shadow troughs
        float forwardScatter = pow(max(dot(viewDirW, -sunDirW), 0.0001), 3.0);
        vec3 warmSnow = mix(vec3(0.96, 0.98, 1.0), uSunColor * 1.05, 0.28);
        warmSnow += uSunColor * (0.045 * forwardScatter * sunFacing * (1.0 - snowStorm * 0.7));
        vec3 coolShadow = mix(vec3(0.60, 0.78, 0.98), uShadowTint, 0.55);
        float sssWrap = smoothstep(0.16, 0.86, sunFacing + (snowDisp - 0.5) * 0.14);
        vec3 snowAlbedo = mix(coolShadow, warmSnow, sssWrap);

        // Broad wind-drift tonal relief + crisp groomed pass sheen
        #ifdef SNOW_FAST_PATH
        float driftShade = snowNoise2(vSnowWorldPos.xz * 0.13);
        #else
        float driftShade = uMobileFast > 0.5
          ? snowNoise2(vSnowWorldPos.xz * 0.13)
          : snowFbm(vSnowWorldPos.xz * 0.13);
        #endif
        snowAlbedo *= mix(0.92, 1.03, driftShade * (1.0 - packedMask * 0.45) + packedMask * 0.45);

        // Apply 4K Poly Haven snow_02 photographic micro-grain albedo + micro-cavity tint
        if (uHasSnowPhoto > 0.5) {
          vec3 pDiff = uMobileFast > 0.5
            ? texture2D(uSnowDiffMap, uvSnowNear).rgb
            : mix(texture2D(uSnowDiffMap, uvSnowFar).rgb, texture2D(uSnowDiffMap, uvSnowNear).rgb, 0.64 * photoNearFade);
          float grainLum = dot(pDiff, vec3(0.299, 0.587, 0.114));
          snowAlbedo *= mix(0.88, 1.055, clamp(grainLum * 1.08, 0.0, 1.0));
        }
        if (uHasSnowDisp > 0.5) {
          float cavity = clamp(snowDisp, 0.0, 1.0);
          // Cool sapphire micro-bounce in deep powder cavities, crisp highlight on crests
          vec3 cavityTint = mix(vec3(0.84, 0.91, 1.0), vec3(1.035, 1.03, 1.02), cavity);
          snowAlbedo *= mix(vec3(1.0), cavityTint, mix(0.62, 0.34, packedMask) * (1.0 - iceMask * 0.75));
        }

        // Apply corduroy trough ambient occlusion darkening + cool trough tint + 4.6m lane ribboning
        if (cordMask > 0.01) {
          float cordCrest = clamp(cordHeight * 0.42 + 0.52, 0.0, 1.0);
          float cordTroughAO = mix(0.895, 1.028, cordCrest);
          vec3 cordTroughTint = mix(vec3(0.88, 0.94, 1.02), vec3(1.02, 1.015, 1.0), cordCrest);
          snowAlbedo *= mix(vec3(1.0), cordTroughTint * cordTroughAO, cordMask * cordAA * 0.85);
          snowAlbedo *= mix(1.0, passLaneTint, smoothstep(0.35, 0.85, packedMask) * slopeFactor * 0.75);
        }

        // Crystalline glacier ice: translucent cyan-blue depth, Voronoi micro-fractures & ski-edge scrapes
        float iceCrack = 0.0;
        float iceScrape = 0.0;
        vec2 iceCrackGrad = vec2(0.0);
        vec2 iceFacetTilt = vec2(0.0);
        if (iceMask > 0.01) {
          #ifdef SNOW_FAST_PATH
          float iceNoiseA = snowNoise2(vSnowWorldPos.xz * 1.45);
          float iceNoiseB = snowNoise2(vSnowWorldPos.xz * 3.1 + vec2(4.2, 7.1));
          float c1 = 1.0 - smoothstep(0.0, 0.14, abs(iceNoiseA - 0.5));
          iceCrack = clamp(c1 * 0.85, 0.0, 1.0);
          iceCrackGrad = vec2(iceNoiseB - 0.5, iceNoiseA - 0.5) * c1 * 0.55;
          iceFacetTilt = (vec2(iceNoiseA, iceNoiseB) - 0.5) * 0.12;
          float iceCellRand = iceNoiseA;
          float iceEdgeDist = abs(iceNoiseA - 0.5) * 2.0;
          #else
          vec4 vIce1 = iceVoronoi(vSnowWorldPos.xz * 0.72);
          float c1 = 1.0 - smoothstep(0.012, 0.075, vIce1.x);
          if (uMobileFast > 0.5) {
            iceCrack = clamp(c1 * 0.92, 0.0, 1.0);
            iceCrackGrad = vIce1.zw * c1 * 0.68;
            iceFacetTilt = (vec2(vIce1.y, fract(vIce1.y * 7.3)) - 0.5) * 0.14;
          } else {
            vec4 vIce2 = iceVoronoi(rotFar * (vSnowWorldPos.xz * 2.05) + vec2(9.4, 3.1));
            float c2 = 1.0 - smoothstep(0.010, 0.060, vIce2.x);
            iceCrack = clamp(c1 * 0.90 + c2 * 0.55, 0.0, 1.0);
            vec2 dir2W = invRotFar * vIce2.zw;
            iceCrackGrad = vIce1.zw * c1 * 0.65 + dir2W * c2 * 0.40;
            iceFacetTilt = (vec2(vIce1.y, vIce2.y) - 0.5) * 0.16;
          }
          float iceCellRand = vIce1.y;
          float iceEdgeDist = vIce1.x;
          #endif

          // Skied-over longitudinal scratch streaks on blue ice
          iceScrape = smoothstep(0.56, 0.92, snowNoise2(vec2(pisteLatM * 4.2, vSnowWorldPos.z * 0.24)));

          // Layered glacier cyan-blue tint with crystal slab variation and frosted cracks
          vec3 deepGlacier = vec3(0.46, 0.75, 0.94);
          vec3 brightGlacier = vec3(0.68, 0.88, 0.98);
          vec3 frostCrackColor = vec3(0.88, 0.96, 1.0);
          vec3 iceColor = mix(deepGlacier, brightGlacier, clamp(0.35 + iceCellRand * 0.45 + (1.0 - iceEdgeDist) * 0.25, 0.0, 1.0));
          iceColor = mix(iceColor, frostCrackColor, clamp(iceCrack * 0.72 + iceScrape * 0.28, 0.0, 0.85));
          snowAlbedo = mix(snowAlbedo, iceColor, iceMask * 0.84);
        }

        // Sculpted piste-edge powder berm highlight & subtle bank shadow along groomer boundaries
        float bermBand = smoothstep(0.18, 0.52, pisteMask) * (1.0 - smoothstep(0.52, 0.88, pisteMask));
        #ifdef SNOW_FAST_PATH
        float bermWave = snowNoise2(vec2(pisteLatM * 0.45, vSnowWorldPos.z * 0.14));
        #else
        float bermWave = snowFbm(vec2(pisteLatM * 0.45, vSnowWorldPos.z * 0.14));
        #endif
        snowAlbedo *= mix(vec3(1.0), mix(vec3(0.92, 0.96, 1.02), vec3(1.04, 1.03, 1.01), bermWave), bermBand * 0.55 * (1.0 - iceMask));

        // Apply terrain snow ambient occlusion with cool glacial shadow preservation
        vec3 aoShadow = mix(vec3(0.58, 0.74, 0.94), uShadowTint, 0.42);
        snowAlbedo *= mix(aoShadow, vec3(1.0), snowAO);

        // Ultra 3D snow deformation: cool glacier cavity shadow inside carved trenches & warm crest on raised rims
        float deformDepth = 0.0;
        float deformRim = 0.0;
        float deformPack = 0.0;
        vec2 deformUv = vec2(-1.0);
        float deformEdge = 0.0;
        if (uDeformEnabled > 0.5) {
          deformUv = (vSnowWorldPos.xz - uDeformOrigin) / max(uDeformSize, 1.0);
          if (deformUv.x > 0.02 && deformUv.x < 0.98 && deformUv.y > 0.02 && deformUv.y < 0.98) {
            deformEdge = smoothstep(0.02, 0.08, deformUv.x) * smoothstep(0.98, 0.92, deformUv.x)
              * smoothstep(0.02, 0.08, deformUv.y) * smoothstep(0.98, 0.92, deformUv.y);
            vec3 dTex = texture2D(uDeformMap, deformUv).rgb * deformEdge;
            deformDepth = dTex.r;
            deformRim = dTex.g;
            deformPack = dTex.b;
            vec3 trenchTint = mix(vec3(0.68, 0.82, 0.98), uShadowTint * 1.15, 0.35);
            snowAlbedo = mix(snowAlbedo, snowAlbedo * trenchTint, deformDepth * 0.62 * (1.0 - iceMask));
            snowAlbedo *= 1.0 + deformRim * 0.075 * (1.0 - iceMask);
          }
        }

        diffuseColor.rgb *= snowAlbedo;
        `,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `
        #include <roughnessmap_fragment>
        // Velvety matte powder (0.84-0.92), crisp groomed piste (0.50-0.66), glossy glacier ice (0.14-0.24)
        float snowRough = mix(0.88, 0.56, packedMask);
        if (uHasSnowPhoto > 0.5) {
          float pRough = uMobileFast > 0.5
            ? texture2D(uSnowRoughMap, uvSnowNear).r
            : mix(texture2D(uSnowRoughMap, uvSnowFar).r, texture2D(uSnowRoughMap, uvSnowNear).r, 0.65 * photoNearFade);
          float roughDelta = (pRough - 0.55) * mix(0.24, 0.34, packedMask);
          snowRough = clamp(snowRough + roughDelta, mix(0.84, 0.44, packedMask), mix(0.92, 0.74, packedMask));
        }
        // Subtle groomer lane polish + slightly smoother corduroy crests
        if (cordMask > 0.01) {
          float cordRoughMod = mix(0.05, -0.04, clamp(cordHeight * 0.45 + 0.5, 0.0, 1.0)) * cordAA;
          snowRough = clamp(snowRough + cordRoughMod * cordMask + (passAlt - 0.5) * 0.04 * packedMask, 0.44, 0.86);
        }
        // Glossy glacier ice (0.14-0.24), roughened along frosted fracture veins & ski scrapes
        if (iceMask > 0.01) {
          float iceBaseRough = 0.17;
          if (uHasSnowPhoto > 0.5) {
            float pRoughIce = texture2D(uSnowRoughMap, uvSnowNear * 0.85).r;
            iceBaseRough = clamp(0.14 + pRoughIce * 0.10, 0.14, 0.24);
          }
          float iceRough = mix(iceBaseRough, 0.46, clamp(iceCrack * 0.75 + iceScrape * 0.35, 0.0, 0.85));
          snowRough = mix(snowRough, iceRough, iceMask);
        }
        roughnessFactor = clamp(snowRough, 0.10, 0.95);
        `,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `
        #include <normal_fragment_maps>
        // Procedural world-space macro drift + sastrugi normals (desktop full 3-tap FBM; fast/Windows/mobile relies on 4K photo normals)
        vec3 worldGrad = vec3(0.0);
        #ifndef SNOW_FAST_PATH
        if (uMobileFast < 0.5) {
          float eps = clamp(length(fwidth(vSnowWorldPos.xz)) * 0.75, 0.025, 0.35);
          float hC = snowHeightField(vSnowWorldPos.xz, pisteMask, iceMask);
          float hX = snowHeightField(vSnowWorldPos.xz + vec2(eps, 0.0), pisteMask, iceMask);
          float hZ = snowHeightField(vSnowWorldPos.xz + vec2(0.0, eps), pisteMask, iceMask);

          float bumpStrength = mix(0.44, 0.15, pisteMask) * (1.0 - iceMask * 0.55);
          float distFade = 1.0 - smoothstep(26.0, 148.0, viewDist);
          worldGrad = vec3((hC - hX) / eps, 0.0, (hC - hZ) / eps) * bumpStrength * distFade;
        }
        #endif

        // Crisp PistenBully corduroy normal ridges perpendicular to the local piste curve
        if (cordMask > 0.01 && (cordAA > 0.005 || crossAA > 0.005)) {
          vec2 dxW = dFdx(vSnowWorldPos.xz);
          vec2 dyW = dFdy(vSnowWorldPos.xz);
          vec2 dLat = vec2(dFdx(pisteLatM), dFdy(pisteLatM));
          float det = dxW.x * dyW.y - dxW.y * dyW.x;
          vec2 cordAxisXZ = vec2(1.0, 0.0);
          if (abs(det) > 0.000001) {
            vec2 gradLat = vec2(dyW.y * dLat.x - dxW.y * dLat.y, -dyW.x * dLat.x + dxW.x * dLat.y) / det;
            float gLen = length(gradLat);
            if (gLen > 0.01) cordAxisXZ = gradLat / gLen;
          }
          // Slightly angled cross-groomed overlap axis (~7 deg)
          vec2 crossAxisXZ = normalize(vec2(cordAxisXZ.x * 0.992 - cordAxisXZ.y * 0.125, cordAxisXZ.x * 0.125 + cordAxisXZ.y * 0.992));

          float primaryCord = cordNormalTilt * 0.44 * cordMask * cordAA;
          float overlapCord = crossNormalTilt * 0.16 * cordMask * crossMask * crossAA;
          vec2 cordGradXZ = cordAxisXZ * primaryCord + crossAxisXZ * overlapCord;
          worldGrad += vec3(cordGradXZ.x, 0.0, cordGradXZ.y);
        }

        // Dual-texture rotated photographic micro-normals (snow_02 fine frost + snow_03 wind-sculpted relief)
        float photoNormFade = 1.0 - smoothstep(22.0, 138.0, viewDist);
        if (uHasSnowPhoto > 0.5 && photoNormFade > 0.005) {
          vec2 nNear = texture2D(uSnowNorMap, uvSnowNear).xy * 2.0 - 1.0;
          vec2 nCombined = nNear;
          if (uMobileFast < 0.5) {
            vec2 nFarRot = texture2D(uSnowNorMap, uvSnowFar).xy * 2.0 - 1.0;
            vec2 nFar = invRotFar * nFarRot;
            vec2 nBase = nNear * 0.66 + nFar * 0.34;
            nCombined = nBase;
            if (uHasSnowRipple > 0.5) {
              vec2 uvRipA = rotRipA * (vSnowWorldPos.xz * 0.155) + vec2(1.4, -2.8);
              vec2 uvRipB = rotRipB * (vSnowWorldPos.xz * 0.048) + vec2(-5.1, 4.3);
              vec2 nRipA = invRotRipA * (texture2D(uSnowRippleNorMap, uvRipA).xy * 2.0 - 1.0);
              vec2 nRipB = invRotRipB * (texture2D(uSnowRippleNorMap, uvRipB).xy * 2.0 - 1.0);
              vec2 nRipple = nRipA * 0.65 + nRipB * 0.35;
              float rippleWeight = mix(0.56, 0.22, packedMask);
              nCombined = mix(nBase, nRipple, rippleWeight);
            }
          } else if (uHasSnowRipple > 0.5) {
            vec2 uvRipA = rotRipA * (vSnowWorldPos.xz * 0.155) + vec2(1.4, -2.8);
            vec2 nRipA = invRotRipA * (texture2D(uSnowRippleNorMap, uvRipA).xy * 2.0 - 1.0);
            nCombined = mix(nNear, nRipA, mix(0.45, 0.18, packedMask));
          }

          // Strong 0.86-1.02 effective normal relief on powder so low-angle Alpine sun carves every drift, crest & trough
          float crestBoost = mix(0.96, 1.18, snowDisp);
          float photoStrength = mix(0.92 * crestBoost, 0.54, packedMask) * (1.0 - iceMask * 0.76) * photoNormFade;
          worldGrad += vec3(nCombined.x, 0.0, nCombined.y) * photoStrength;
          // Fine wind-blown micro-frost frost-grain normal detail up close (< 28m) on desktop
          if (uMobileFast < 0.5) {
            float microFade = 1.0 - smoothstep(10.0, 32.0, viewDist);
            if (microFade > 0.01) {
              vec2 microN = texture2D(uSnowNorMap, vSnowWorldPos.xz * 0.88 + vec2(2.1, -1.7)).xy * 2.0 - 1.0;
              worldGrad += vec3(microN.x, 0.0, microN.y) * (0.28 * microFade * (1.0 - iceMask * 0.6));
            }
          }
        }

        // Crystalline glacier ice Voronoi fracture normals + facet slab tilt + ski-scrape grooves
        if (iceMask > 0.01) {
          float iceFade = 1.0 - smoothstep(18.0, 95.0, viewDist);
          float scrapeRipple = (snowNoise2(vec2(pisteLatM * 5.2, vSnowWorldPos.z * 0.28)) - 0.5) * 0.14;
          vec2 iceGradXZ = (iceCrackGrad * 0.58 + iceFacetTilt + vec2(scrapeRipple, 0.0)) * iceMask * iceFade;
          worldGrad += vec3(iceGradXZ.x, 0.0, iceGradXZ.y);
        }

        // Ultra 3D carved snow trench & pushed-up berm normal gradient
        #ifndef SNOW_FAST_PATH
        if (deformEdge > 0.01 && (deformDepth > 0.01 || deformRim > 0.01)) {
          float dStep = 1.0 / 256.0;
          vec2 dL = texture2D(uDeformMap, deformUv - vec2(dStep, 0.0)).rg;
          vec2 dR = texture2D(uDeformMap, deformUv + vec2(dStep, 0.0)).rg;
          vec2 dD = texture2D(uDeformMap, deformUv - vec2(0.0, dStep)).rg;
          vec2 dU = texture2D(uDeformMap, deformUv + vec2(0.0, dStep)).rg;
          float hL = dL.g * 0.14 - dL.r * 0.30;
          float hR = dR.g * 0.14 - dR.r * 0.30;
          float hD = dD.g * 0.14 - dD.r * 0.30;
          float hU = dU.g * 0.14 - dU.r * 0.30;
          vec2 deformGrad = vec2(hL - hR, hD - hU) * (3.8 * deformEdge * (1.0 - iceMask));
          worldGrad += vec3(deformGrad.x, 0.0, deformGrad.y);
        }
        #endif

        vec3 nWorldPerturbed = normalize(nWorld + worldGrad);
        vec3 viewPerturb = (viewMatrix * vec4(worldGrad, 0.0)).xyz;
        normal = normalize(normal + viewPerturb);
        `,
      )
      .replace(
        '#include <aomap_fragment>',
        /* glsl */ `
        #include <aomap_fragment>
        // Sky light alone reaches the shadows, so they turn cobalt while whatever the sun touches stays warm
        float sunShare = clamp(dot(reflectedLight.directDiffuse, vec3(0.3333)) / max(dot(diffuseColor.rgb, vec3(0.1)), 0.001), 0.0, 1.0);
        float clearSky = 1.0 - smoothstep(0.0, 0.9, snowStorm) * 0.7;
        reflectedLight.indirectDiffuse *= mix(vec3(1.0), vec3(0.60, 0.79, 1.10), (1.0 - sunShare) * clearSky);
        reflectedLight.directDiffuse *= mix(vec3(1.0), vec3(1.045, 1.0, 0.94), clearSky);
        `,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `
        #include <emissivemap_fragment>
        vec3 halfW = normalize(sunDirW + viewDirW);
        float NdotV_p = clamp(dot(nWorldPerturbed, viewDirW), 0.0, 1.0);
        float oneMinusNdotV = max(1.0 - NdotV_p, 0.0001);
        float NdotL_p = dot(nWorldPerturbed, sunDirW);
        float sunLit = smoothstep(0.02, 0.44, NdotL_p);
        float grazing = pow(oneMinusNdotV, 2.8);

        // Subsurface glacial bounce in shadow hollows + subtle warm forward-scatter crest glow
        float shadowCrease = (1.0 - smoothstep(-0.15, 0.55, NdotL_p)) * mix(1.0, 0.55, snowAO);
        vec3 sssShadowBounce = mix(vec3(0.28, 0.52, 0.88), uShadowTint, 0.5) * (shadowCrease * 0.042 * (1.0 - snowStorm * 0.55) * (1.0 - iceMask * 0.5));
        vec3 sssCrestGlow = uSunColor * (grazing * (0.28 + 0.72 * forwardScatter) * sunLit * (0.045 * (1.0 - snowStorm * 0.75)) * (1.0 - iceMask * 0.5));
        totalEmissiveRadiance += sssShadowBounce + sssCrestGlow;

        // Crystalline glacier ice vivid directional sun Fresnel sheen & specular gleam
        if (iceMask > 0.01) {
          float iceFresnel = pow(oneMinusNdotV, 3.6);
          float iceNdotH = max(dot(nWorldPerturbed, halfW), 0.0001);
          float iceSpecSharp = pow(iceNdotH, 84.0);
          float iceSpecBroad = pow(iceNdotH, 18.0);
          float iceGlaze = 1.0 - iceCrack * 0.52;
          float iceClearSky = 1.0 - snowStorm * 0.72;
          vec3 iceFresnelCol = mix(vec3(0.45, 0.80, 1.0), uSunColor, 0.32);
          vec3 iceSpecCol = mix(vec3(0.75, 0.94, 1.0), uSunColor, 0.55);
          totalEmissiveRadiance += iceFresnelCol * (iceFresnel * 0.24 * iceGlaze * iceClearSky * iceMask);
          totalEmissiveRadiance += iceSpecCol * ((iceSpecSharp * 0.75 + iceSpecBroad * 0.14) * sunLit * iceGlaze * iceClearSky * iceMask);
        }

        // Sparse, twinkling view-dependent diamond-dust ice crystal glints (zero TV static)
        float sparkleRangeNear = 1.0 - smoothstep(14.0, 42.0, viewDist);
        float sparkleRangeMid = (1.0 - smoothstep(22.0, 74.0, viewDist)) * smoothstep(5.0, 16.0, viewDist);
        if (uSparkle > 0.01 && (sparkleRangeNear > 0.01 || sparkleRangeMid > 0.01)) {
          float grazingBoost = mix(0.75, 1.72, pow(oneMinusNdotV, 1.65));
          // Crests catch the sun first
          float surfaceSparkleMask = mix(1.18, 0.96, packedMask) * (1.0 - iceMask * 0.20) * mix(0.7, 1.5, smoothstep(0.4, 0.7, snowDisp));

          // One coarser layer has to carry the whole effect on phones
          vec2 spNear = snowCrystalSparkle(vSnowWorldPos, nWorldPerturbed, halfW, uMobileFast > 0.5 ? 15.0 : 40.0, 80.0, 0.55);
          vec2 spMid = uMobileFast > 0.5
            ? vec2(0.0)
            : snowCrystalSparkle(vSnowWorldPos + vec3(13.7, 0.0, -7.3), nWorldPerturbed, halfW, 16.0, 80.0, 0.55);

          float sparkleSum =
            spNear.x * sparkleRangeNear * 1.15 +
            spMid.x * sparkleRangeMid * 0.85;
          float sparkle = sparkleSum * sunLit * grazingBoost * surfaceSparkleMask * uSparkle;

          // Subtle diamond-white / glacial-cyan / warm-gold prismatic crystal glint tint
          float prismPhase = mix(spMid.y, spNear.y, step(0.001, spNear.x));
          vec3 prismTint = mix(vec3(0.80, 0.94, 1.0), vec3(1.0, 0.97, 0.88), prismPhase);
          vec3 glintColor = mix(prismTint, uSunColor, 0.42);
          totalEmissiveRadiance += glintColor * (sparkle * 4.5);
        }
        `,
      );
  };

  return material;
}
