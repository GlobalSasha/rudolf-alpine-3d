import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import type { WeatherState } from '../core/Contracts';

const ALPINE_HDRI_URL = './assets/textures/alpine_env.hdr';

const WEATHER_ENV_INTENSITY: Record<WeatherState['kind'], number> = {
  sun: 0.48,
  snow: 0.56,
  blizzard: 0.42,
};

const SKY_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldDir;

void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldDir = normalize(position);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uTopColor;
uniform vec3 uHorizonColor;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform float uSunIntensity;
uniform float uCloudCoverage;
uniform float uStormFactor;
uniform float uTime;
uniform float uCloudTime;
uniform bool uTwilight;
uniform float uAurora;

varying vec3 vWorldDir;

float skyHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float skyNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  // Quintic Hermite curve eliminates grid-line artifacts in sculpted cumulus lobes
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(
    mix(skyHash(i), skyHash(i + vec2(1.0, 0.0)), u.x),
    mix(skyHash(i + vec2(0.0, 1.0)), skyHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float skyFbm3(vec2 p) {
  float v = 0.0;
  float a = 0.54;
  mat2 m = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 3; i++) {
    v += a * skyNoise(p);
    p = m * p * 2.03 + vec2(13.4, 7.2);
    a *= 0.48;
  }
  return v;
}

float skyFbm4(vec2 p) {
  float v = 0.0;
  float a = 0.52;
  mat2 m = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * skyNoise(p);
    p = m * p * 2.04 + vec2(11.7, 8.9);
    a *= 0.49;
  }
  return v;
}

// Coarse domain-warped volumetric density used for fast directional sun light-marching
float sampleCloudCoarse(vec2 p, vec2 warpOffset, float threshold, float softness) {
  float d = skyFbm3(p + warpOffset);
  return smoothstep(threshold, threshold + softness, d);
}

// Henyey-Greenstein forward-scattering phase function for sunlit cloud edges
float hgPhase(float cosTheta, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (4.0 * 3.14159265 * pow(max(1.0 + g2 - 2.0 * g * cosTheta, 0.05), 1.5));
}

// Stereographic cells avoid the seam and polar pinching of a longitude grid.
float winterStars(vec2 uv, float scale, float cutoff, float radius) {
  vec2 grid = uv * scale;
  vec2 cell = floor(grid);
  float seed = skyHash(cell);
  vec2 offset = vec2(fract(seed * 73.1), fract(seed * 137.4));
  float d = length(fract(grid) - (0.18 + 0.64 * offset));
  float pulse = 0.86 + 0.14 * sin(uTime * (0.7 + seed) + 52.0 * seed);
  return step(cutoff, seed) * (1.0 - smoothstep(0.0, radius, d)) * pulse;
}

vec3 twilightSky(vec3 dir) {
  float elev = max(0.0, dir.y);
  vec3 sky = mix(uHorizonColor, uTopColor, smoothstep(0.0, 0.39, elev));
  vec3 moonDir = normalize(vec3(-0.16, 0.255, 1.0));
  float separation = length(dir - moonDir);
  vec3 pearl = vec3(0.69, 0.83, 1.0);
  vec2 uv = dir.xz / (1.0 + elev);
  float starBoost = mix(1.0, 1.55, uAurora);
  float stars = (winterStars(uv, 116.0, 0.87, 0.112) * 0.8
              + winterStars(uv + 0.31, 48.0, 0.92, 0.085) * 2.3) * starBoost;
  sky += pearl * stars * smoothstep(0.05, 0.26, elev);

  // The lunar disc, forward scatter and 22-degree ice halo sit behind the cloud deck.
  float halo = 1.0 - smoothstep(0.0, 0.028, abs(separation - 0.382));
  float glow = 1.0 / (1.0 + 92.0 * separation * separation);
  sky += pearl * (glow * 0.43 + halo * 0.046 * smoothstep(0.0, 0.14, elev));
  if (separation < 0.045) {
    float maria = skyNoise(dir.xy * 82.0) * 0.32;
    sky += vec3(1.0, 0.97, 0.88) * (2.1 - maria) * (1.0 - smoothstep(0.037, 0.039, separation));
  }

  // Living Aurora Borealis curtains shimmering smoothly across the starry night sky
  if (uAurora > 0.01 && elev > 0.05) {
    vec2 ap = dir.xz / (elev + 0.32);
    float band1 = sin(ap.x * 1.45 + skyNoise(vec2(ap.x * 0.7, uTime * 0.04)) * 2.4 + uTime * 0.08);
    float dist1 = abs(ap.y - 1.15 - band1 * 0.55);
    float rays1 = 0.55 + 0.45 * sin(ap.x * 18.0 + uTime * 0.42 + skyNoise(ap * 2.2) * 5.5);
    float curtain1 = exp(-dist1 * dist1 * 5.2) * rays1 * smoothstep(0.06, 0.22, elev) * (1.0 - smoothstep(0.58, 0.85, elev));

    float band2 = sin(ap.x * 1.12 - skyNoise(vec2(ap.x * 0.55 + 4.1, uTime * 0.032)) * 2.1 - uTime * 0.06);
    float dist2 = abs(ap.y - 0.48 - band2 * 0.42);
    float rays2 = 0.50 + 0.50 * sin(ap.x * 14.0 - uTime * 0.35 + skyNoise(ap * 1.8 + 7.3) * 4.8);
    float curtain2 = exp(-dist2 * dist2 * 6.5) * rays2 * smoothstep(0.08, 0.28, elev) * (1.0 - smoothstep(0.62, 0.88, elev));

    float hGrad = smoothstep(0.08, 0.56, elev);
    vec3 emerald = vec3(0.14, 0.96, 0.68);
    vec3 azure = vec3(0.22, 0.62, 1.0);
    vec3 violet = vec3(0.68, 0.34, 0.96);
    vec3 aurCol1 = mix(emerald, mix(azure, violet, smoothstep(0.35, 1.0, hGrad)), hGrad);
    vec3 aurCol2 = mix(vec3(0.10, 0.86, 0.82), violet, smoothstep(0.15, 0.85, hGrad));
    sky += (aurCol1 * curtain1 * 0.78 + aurCol2 * curtain2 * 0.54) * uAurora;
  }

  if (elev > 0.012) {
    vec2 p = dir.xz / (elev + 0.20) * vec2(0.92, 1.42);
    p += vec2(0.006, -0.003) * uCloudTime;
    float density = skyFbm4(p);
    float cover = smoothstep(0.43 + 0.18 * uAurora, 0.69 + 0.16 * uAurora, density + 0.09 * uStormFactor);
    float rim = 4.0 * cover * (1.0 - cover);
    float sunset = max(0.0, dir.z * 0.66 + dir.x * 0.74) * (1.0 - smoothstep(0.06, 0.4, elev));
    vec3 belly = mix(vec3(0.028, 0.041, 0.095), uHorizonColor * 0.74, 1.0 - cover);
    vec3 lining = mix(pearl, vec3(1.0, 0.47, 0.29), sunset);
    vec3 cloud = belly + lining * (rim * (0.12 + glow * 0.60) + 0.18 * sunset);
    sky = mix(sky, cloud, cover * smoothstep(0.012, 0.15, elev) * (0.92 - 0.62 * glow));
  }
  return sky;
}

vec3 daylightSky(vec3 dir) {
  vec3 sunDir = normalize(uSunDir);

  float sunset = 1.0 - smoothstep(0.22, 0.39, sunDir.y);
  // Rich 3-stop Alpine atmospheric gradient: deep cobalt zenith -> cerulean mid -> luminous horizon
  float elev = clamp(dir.y, 0.0, 1.0);
  float midBlend = pow(1.0 - elev, 1.55);
  float horizonBlend = pow(1.0 - elev, 3.6);
  vec3 midSky = mix(uTopColor, uHorizonColor, 0.42 - 0.22 * sunset);
  vec3 skyCol = mix(uTopColor, midSky, midBlend);
  skyCol = mix(skyCol, uHorizonColor, horizonBlend);

  // Warm golden Alpine sunlit horizon scatter concentrated around the solar azimuth
  float sunAzimuth = max(dot(normalize(vec3(dir.x, 0.0, dir.z) + vec3(1e-5)), normalize(vec3(sunDir.x, 0.0, sunDir.z))), 0.0);
  float clearSun = clamp(uSunIntensity * (1.0 - uStormFactor * 0.82), 0.0, 1.0);
  float warmHorizonGlow = pow(sunAzimuth, 2.8) * pow(1.0 - elev, 3.6) * 0.18 * clearSun;
  skyCol += uSunColor * vec3(1.12, 0.96, 0.78) * warmHorizonGlow;

  // Below horizon crisp snowy alpine bounce
  if (dir.y < 0.0) {
    vec3 groundBounce = mix(uHorizonColor * 0.70, uTopColor * 0.45, 0.22);
    skyCol = mix(skyCol, groundBounce, clamp(-dir.y * 3.2, 0.0, 1.0));
  }

  // Sun disc + golden Mie scattering aureole
  float sunDot = max(dot(dir, sunDir), 0.0);
  float sunVisibility = clamp(uSunIntensity * (1.0 - uStormFactor * 0.78), 0.0, 1.0);
  float broadMie = pow(sunDot, 5.0) * 0.24;
  float tightMie = pow(sunDot, 28.0) * 0.52 + pow(sunDot, 140.0) * 0.85;
  float disc = smoothstep(0.9986, 0.99965, sunDot) * 2.8;
  vec3 goldenHalo = mix(uSunColor, uSunColor * vec3(1.12, 0.94, 0.72), 0.45);
  skyCol += goldenHalo * (broadMie + tightMie) * sunVisibility;
  skyCol += uSunColor * disc * sunVisibility;

  // Drifting Volumetric Sunlit Alpine Clouds projected softly onto the upper sky hemisphere
  if (dir.y > 0.012) {
    // Curved atmospheric shell projection prevents stretching near the alpine horizon
    float shellAlt = dir.y + 0.145 + 0.075 * (1.0 - elev) * (1.0 - elev);
    vec2 cloudUV = dir.xz / shellAlt;
    float horizonFade = smoothstep(0.012, 0.21, dir.y);
    float distanceHaze = smoothstep(0.02, 0.34, dir.y);

    // Layer 1: High-altitude domain-warped cirrus wisps catching crisp Alpine sunlight
    float cirrusStrength = (1.0 - uStormFactor * 0.84) * 0.44;
    if (cirrusStrength > 0.02) {
      vec2 cirrusUV = vec2(cloudUV.x * 0.72 + cloudUV.y * 0.32, cloudUV.y * 2.15 - cloudUV.x * 0.26);
      vec2 cirrusDrift = vec2(uCloudTime * 0.0052, uCloudTime * 0.0021);
      vec2 cirrusWarp = vec2(
        skyFbm3(cirrusUV * 0.55 + cirrusDrift * 0.6 + vec2(uTime * 0.0012, 0.0)),
        skyFbm3(cirrusUV * 0.55 + vec2(4.7, 2.3) - cirrusDrift * 0.4)
      ) - 0.5;
      float cirrusNoise = skyFbm4(cirrusUV * 0.88 + cirrusWarp * 0.85 + cirrusDrift);
      float cirrusMask = smoothstep(0.55, 0.82, cirrusNoise) * horizonFade * cirrusStrength;
      vec3 cirrusColor = mix(
        vec3(0.95, 0.97, 1.0),
        uSunColor * vec3(1.14, 1.02, 0.88),
        0.34 + pow(sunDot, 4.0) * 0.48
      );
      cirrusColor = mix(cirrusColor, vec3(1.0, 0.52, 0.32), sunset * (0.52 + 0.42 * sunDot));
      skyCol = mix(skyCol, cirrusColor, cirrusMask);
    }

    // Layer 2: Multi-octave volumetric Alpine cumulus (sun) -> soft overcast deck (snow) -> dense storm clouds (blizzard)
    vec2 windDrift = vec2(uCloudTime * 0.0085, uCloudTime * 0.0038);
    float threshold = mix(0.475, 0.19, uCloudCoverage);
    float softness = mix(0.215, 0.36, uStormFactor);
    vec2 mainP = cloudUV * mix(1.68, 0.98, uStormFactor) + windDrift + vec2(3.2, 1.7);

    // Domain-warped FBM shape with slow organic alpine turbulence
    vec2 warp = vec2(
      skyFbm3(mainP * 0.62 + vec2(3.1, 1.7) + vec2(uTime * 0.0018, uTime * 0.0009)),
      skyFbm3(mainP * 0.62 + vec2(8.4, 5.9) - vec2(uTime * 0.0014, uTime * 0.0011))
    ) - 0.5;
    vec2 warpOffset = warp * mix(0.68, 0.95, uStormFactor);

    float baseShape = skyFbm4(mainP + warpOffset);
    float wisps = skyFbm3(mainP * 2.35 - warp * 0.55 + windDrift * 0.65);
    float eroded = baseShape - (1.0 - wisps) * mix(0.16, 0.08, uStormFactor);
    float density = smoothstep(threshold, threshold + softness, eroded);

    if (density > 0.002) {
      // Two directional samples reusing warp field for volumetric self-shadowing
      vec2 sunStepDir = normalize(sunDir.xz + vec2(1e-5)) * (0.11 / (dir.y + 0.32));
      float d1 = sampleCloudCoarse(mainP + sunStepDir * 0.55, warpOffset, threshold, softness);
      float d2 = sampleCloudCoarse(mainP + sunStepDir * 1.85, warpOffset, threshold, softness);

      float opticalDepth = d1 * 0.68 + d2 * 0.47;
      float beer = exp(-opticalDepth * mix(1.85, 2.35, uStormFactor));
      // Powder multiple-scattering keeps fluffy cloud edges luminous rather than muddy
      float powder = mix(0.55, 1.0, 1.0 - exp(-density * 2.6));
      float sunFacing = clamp(beer * 0.85 + (density - d1) * 0.45 + 0.14, 0.0, 1.0);
      float topLight = clamp(sunFacing * mix(0.82, 1.12, powder), 0.0, 1.0);

      // Sunlit cumulus palette: warm golden-white tops facing uSunDir + soft cool slate-blue undersides
      vec3 sunlitTop = mix(vec3(0.99, 0.99, 1.0), uSunColor * vec3(1.10, 1.00, 0.88), 0.36);
      vec3 coolSlateBelly = mix(uTopColor * 0.68, vec3(0.47, 0.58, 0.73), 0.56);
      coolSlateBelly = mix(coolSlateBelly, vec3(0.19, 0.145, 0.265), sunset);
      sunlitTop = mix(sunlitTop, vec3(1.15, 0.63, 0.34), sunset);
      vec3 sunnyCloud = mix(coolSlateBelly, sunlitTop, smoothstep(0.08, 0.88, topLight));

      // Overcast snow deck: luminous silver-white veil with soft alpine slate undersides
      vec3 snowTop = mix(uHorizonColor * 0.96, vec3(0.90, 0.94, 0.99), 0.50);
      vec3 snowBelly = mix(uTopColor * 0.78, vec3(0.44, 0.53, 0.64), 0.55);
      vec3 overcastCloud = mix(snowBelly, snowTop, smoothstep(0.10, 0.90, topLight));

      // Dense dramatic blizzard storm clouds: brooding slate-indigo undersides & cold steel crests
      vec3 blizzardTop = mix(uHorizonColor * 0.72, vec3(0.52, 0.59, 0.68), 0.45);
      vec3 blizzardBelly = mix(uTopColor * 0.58, vec3(0.22, 0.28, 0.37), 0.58);
      vec3 blizzardCloud = mix(blizzardBelly, blizzardTop, smoothstep(0.12, 0.92, topLight));

      float stormSplit = smoothstep(0.38, 0.95, uStormFactor);
      vec3 stormCloud = mix(overcastCloud, blizzardCloud, stormSplit);
      vec3 cloudColor = mix(sunnyCloud, stormCloud, smoothstep(0.05, 0.72, uStormFactor));

      // Volumetric forward-scattering silver-gold rim lighting along sunlit cloud edges
      float forwardScatter = clamp(hgPhase(sunDot, 0.58) * 1.45, 0.0, 1.25);
      float rimMask = (1.0 - smoothstep(0.25, 0.85, density)) * (0.35 + 0.65 * beer);
      vec3 rimLight = uSunColor * vec3(1.16, 1.02, 0.84) * forwardScatter * (0.24 + rimMask * 0.62) * (1.0 - uStormFactor * 0.76);
      float edge = 4.0 * density * (1.0 - density) * beer;
      vec3 underside = mix(vec3(0.20, 0.23, 0.26), vec3(0.74, 0.26, 0.12), sunset);
      cloudColor += rimLight + underside * edge * (0.34 + 0.66 * sunDot) * (1.0 - uStormFactor);

      // Graceful aerial perspective blend into horizon haze near mountain ridges
      cloudColor = mix(uHorizonColor * mix(1.0, 0.88, uStormFactor), cloudColor, distanceHaze);

      float cloudOpacity = density * horizonFade * mix(0.84, 0.96, uStormFactor);
      skyCol = mix(skyCol, cloudColor, clamp(cloudOpacity, 0.0, 1.0));
    }
  }

  // Stormy horizon veil in snow/blizzard
  vec3 stormVeil = mix(uHorizonColor * 0.86, vec3(0.46, 0.54, 0.64), smoothstep(0.35, 1.0, uStormFactor) * 0.42);
  skyCol = mix(skyCol, stormVeil, uStormFactor * 0.38 * horizonBlend);

  return skyCol;
}

void main() {
  vec3 dir = normalize(vWorldDir);
  gl_FragColor = vec4(uTwilight ? twilightSky(dir) : daylightSky(dir), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export class AlpineSky {
  public readonly mesh: THREE.Mesh;
  private readonly scene: THREE.Scene;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly material: THREE.ShaderMaterial;
  // Dramatic low-angle Alpine side-sun (~26 deg elevation, ~58 deg across the valley)
  private readonly defaultSunDir = new THREE.Vector3(0.76, 0.44, 0.48).normalize();
  // Low golden-hour sunset sun (~12 deg elevation) for dramatic long spruce shadows & honey-lit snow
  private readonly goldenSunDir = new THREE.Vector3(0.84, 0.21, 0.50).normalize();
  private readonly sunDir = new THREE.Vector3(0.76, 0.44, 0.48).normalize();

  private readonly pmremGenerator: THREE.PMREMGenerator;
  private readonly envScene: THREE.Scene;
  private readonly envDome: THREE.Mesh;
  private readonly envMaterial: THREE.ShaderMaterial;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private hdrEnvRT: THREE.WebGLRenderTarget | null = null;
  private envIntensityScale = 1.0;
  private disposed = false;

  private lastEnvKind: WeatherState['kind'] | 'twilight' | null = null;
  private readonly envCache = new Map<WeatherState['kind'] | 'twilight', THREE.WebGLRenderTarget>();

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    this.scene = scene;
    this.renderer = renderer;

    const uniforms = {
      uTopColor: { value: new THREE.Color(0x0d3b82) },
      uHorizonColor: { value: new THREE.Color(0xd6eaff) },
      uSunColor: { value: new THREE.Color(0xfff0d2) },
      uSunDir: { value: this.sunDir.clone() },
      uSunIntensity: { value: 1.0 },
      uCloudCoverage: { value: 0.30 },
      uStormFactor: { value: 0.0 },
      uTime: { value: 0.0 },
      uCloudTime: { value: 0.0 },
      uTwilight: { value: false },
      uAurora: { value: 0.0 },
    };

    this.material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });

    const domeGeo = new THREE.SphereGeometry(2400, 32, 20);
    this.mesh = new THREE.Mesh(domeGeo, this.material);
    this.mesh.name = 'AlpineSkyDome';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1000;
    this.scene.add(this.mesh);

    // Lightweight mirror scene for PMREM environment generation
    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.pmremGenerator.compileEquirectangularShader();

    this.envScene = new THREE.Scene();
    this.envMaterial = this.material.clone();
    this.envDome = new THREE.Mesh(new THREE.SphereGeometry(40, 20, 12), this.envMaterial);
    this.envScene.add(this.envDome);

    // Cool crisp snow-bounce floor disc inside envScene for authentic alpine PBR reflections
    const snowBounceMat = new THREE.MeshBasicMaterial({ color: 0xa4c2e4 });
    const bouncePlane = new THREE.Mesh(new THREE.CircleGeometry(38, 16), snowBounceMat);
    bouncePlane.rotation.x = -Math.PI / 2;
    bouncePlane.position.y = -4;
    this.envScene.add(bouncePlane);

    this.regenerateEnvironment();
    this.scene.environmentIntensity = WEATHER_ENV_INTENSITY.snow;
    this.loadAlpineHDRI();
  }

  private loadAlpineHDRI(): void {
    if (typeof window === 'undefined') return;
    const loader = new RGBELoader();
    loader.load(
      ALPINE_HDRI_URL,
      (hdrTex) => {
        if (this.disposed) {
          hdrTex.dispose();
          return;
        }
        hdrTex.mapping = THREE.EquirectangularReflectionMapping;
        const pmremRT = this.pmremGenerator.fromEquirectangular(hdrTex);
        hdrTex.dispose();

        this.hdrEnvRT = pmremRT;
        if (this.lastEnvKind === 'twilight' || this.material.uniforms.uTwilight.value) {
          this.scene.environmentIntensity = 0.30 * this.envIntensityScale;
          return;
        }
        this.envRT = pmremRT;
        this.scene.environment = pmremRT.texture;
        const activeKind = this.lastEnvKind ?? 'snow';
        this.scene.environmentIntensity = WEATHER_ENV_INTENSITY[activeKind] * this.envIntensityScale;
      },
      undefined,
      () => {
        // Seamlessly keep procedural Alpine PMREM fallback if HDR fails to load
      },
    );
  }

  public setTwilight(enabled: boolean): void {
    this.material.uniforms.uTwilight.value = enabled;
  }

  public setAurora(strength: number): void {
    this.material.uniforms.uAurora.value = THREE.MathUtils.clamp(strength, 0, 1);
  }

  public setEnvIntensityScale(scale: number): void {
    this.envIntensityScale = THREE.MathUtils.clamp(scale, 0.1, 3.0);
  }

  public setGoldenHour(enabled: boolean): void {
    this.sunDir.copy(enabled ? this.goldenSunDir : this.defaultSunDir);
    this.material.uniforms.uSunDir.value.copy(this.sunDir);
  }

  public getSunDirection(): THREE.Vector3 {
    return this.sunDir;
  }

  public getEnvMap(): THREE.Texture | null {
    return this.envRT ? this.envRT.texture : null;
  }

  public update(
    dt: number,
    weather: WeatherState,
    cameraPosition?: THREE.Vector3,
  ): void {
    const u = this.material.uniforms;
    const storm = THREE.MathUtils.clamp((weather.snowfall - 0.14) / 0.86, 0, 1);
    const cloudCoverage = THREE.MathUtils.clamp(0.14 + weather.snowfall * 0.84, 0.14, 1.0);
    u.uTime.value += dt;
    u.uCloudTime.value += dt * THREE.MathUtils.lerp(1.0, 2.35, storm);
    u.uTopColor.value.setHex(weather.skyTopHex);
    u.uHorizonColor.value.setHex(weather.skyHorizonHex);
    u.uSunColor.value.setHex(weather.sunColorHex);
    u.uSunIntensity.value = weather.sunIntensity;
    u.uCloudCoverage.value = cloudCoverage;
    u.uStormFactor.value = storm;
    u.uSunDir.value.copy(this.sunDir);

    if (cameraPosition) {
      this.mesh.position.copy(cameraPosition);
    }

    // Dynamically tune IBL intensity by weather so real Alpine sky reflections match mood
    const isTwilight = Boolean(u.uTwilight.value);
    const targetEnvIntensity =
      (isTwilight ? 0.30 : WEATHER_ENV_INTENSITY[weather.kind]) * this.envIntensityScale;
    const intensityLerp = 1 - Math.exp(-Math.min(dt, 0.1) * 3.5);
    this.scene.environmentIntensity = THREE.MathUtils.lerp(
      this.scene.environmentIntensity,
      targetEnvIntensity,
      intensityLerp,
    );

    // On twilight/aurora tracks, never leak the daytime alpine_env.hdr onto night snow!
    if (isTwilight) {
      if (this.lastEnvKind !== 'twilight') {
        this.lastEnvKind = 'twilight';
        const cached = this.envCache.get('twilight');
        if (cached) {
          this.envRT = cached;
          this.scene.environment = cached.texture;
        } else {
          this.syncEnvUniforms();
          this.regenerateEnvironment('twilight');
        }
      }
      return;
    }

    if (this.hdrEnvRT) {
      this.lastEnvKind = weather.kind;
      if (this.scene.environment !== this.hdrEnvRT.texture) {
        this.envRT = this.hdrEnvRT;
        this.scene.environment = this.hdrEnvRT.texture;
      }
      return;
    }

    // Procedural PMREM fallback: cache per discrete weather kind (eliminates mid-frame stalls)
    if (weather.kind !== this.lastEnvKind) {
      this.lastEnvKind = weather.kind;
      const cached = this.envCache.get(weather.kind);
      if (cached) {
        this.envRT = cached;
        this.scene.environment = cached.texture;
      } else {
        this.syncEnvUniforms();
        this.regenerateEnvironment(weather.kind);
      }
    }
  }

  private syncEnvUniforms(): void {
    const src = this.material.uniforms;
    const dst = this.envMaterial.uniforms;
    dst.uTopColor.value.copy(src.uTopColor.value);
    dst.uHorizonColor.value.copy(src.uHorizonColor.value);
    dst.uSunColor.value.copy(src.uSunColor.value);
    dst.uSunDir.value.copy(src.uSunDir.value);
    dst.uSunIntensity.value = src.uSunIntensity.value;
    dst.uCloudCoverage.value = src.uCloudCoverage.value;
    dst.uStormFactor.value = src.uStormFactor.value;
    dst.uTime.value = src.uTime.value;
    dst.uCloudTime.value = src.uCloudTime.value;
    dst.uTwilight.value = src.uTwilight.value;
    dst.uAurora.value = src.uAurora.value;
  }

  private regenerateEnvironment(kind?: WeatherState['kind'] | 'twilight'): void {
    const rt = this.pmremGenerator.fromScene(this.envScene, 0.04);
    this.envRT = rt;
    this.scene.environment = rt.texture;
    if (kind) {
      this.envCache.set(kind, rt);
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.material.dispose();

    this.envDome.geometry.dispose();
    this.envMaterial.dispose();
    this.envScene.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj !== this.envDome) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });

    if (this.hdrEnvRT) {
      if (this.scene.environment === this.hdrEnvRT.texture) {
        this.scene.environment = null;
      }
      this.hdrEnvRT.dispose();
      this.hdrEnvRT = null;
    }
    for (const rt of this.envCache.values()) {
      if (this.scene.environment === rt.texture) {
        this.scene.environment = null;
      }
      rt.dispose();
    }
    this.envCache.clear();
    if (this.envRT) {
      if (this.scene.environment === this.envRT.texture) {
        this.scene.environment = null;
      }
      this.envRT = null;
    }
    this.pmremGenerator.dispose();
  }
}
