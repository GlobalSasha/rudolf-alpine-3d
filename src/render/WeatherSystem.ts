import * as THREE from 'three';
import type { Vec3, WeatherKind, WeatherState } from '../core/Contracts';
import type { AlpineSky } from './Sky';
import { updateSnowUniforms, type SnowUniforms } from './SnowMaterial';

export const WEATHER_PRESETS: Record<WeatherKind, WeatherState> = {
  sun: {
    kind: 'sun',
    sunIntensity: 1.0,
    snowfall: 0.0,
    fogDensity: 0.00010,
    wind: { x: 1.0, y: 0, z: 0.5 },
    sparkleStrength: 1.0,
    skyTopHex: 0x093b94,
    skyHorizonHex: 0x8fc8ff,
    sunColorHex: 0xfff2dc,
    ambientColorHex: 0x6ea8f0,
  },
  snow: {
    kind: 'snow',
    sunIntensity: 0.52,
    snowfall: 0.58,
    fogDensity: 0.0024,
    wind: { x: 4.5, y: 0, z: 2.2 },
    sparkleStrength: 0.40,
    skyTopHex: 0x45648a,
    skyHorizonHex: 0xc2d4e6,
    sunColorHex: 0xe6f0ff,
    ambientColorHex: 0x809cb8,
  },
  blizzard: {
    kind: 'blizzard',
    sunIntensity: 0.20,
    snowfall: 1.0,
    fogDensity: 0.0078,
    wind: { x: 13.5, y: -0.6, z: 6.8 },
    sparkleStrength: 0.12,
    skyTopHex: 0x222f42,
    skyHorizonHex: 0x8293a8,
    sunColorHex: 0xbccfe2,
    ambientColorHex: 0x5c718a,
  },
};

const SNOW_PARTICLE_COUNT = 12000;
const SHADOW_MAP_SIZE = 2048;
const SHADOW_HALF_EXTENT = 58;
const SHADOW_SUN_DISTANCE = 115;
const SHADOW_FORWARD_BIAS_OUTSIDE = 22;

/**
 * Exact chalet exterior shell & covered front porch bounds (matching art/blender/build_chalet.py)
 * with a small exterior buffer so snow/blizzard flakes never enter the 1st floor, stairs, 2nd floor loft,
 * rafters, window mullions, or covered wooden porch while still falling visibly outside every window.
 */
export const CHALET_SNOW_EXCLUSION = {
  halfX: 7.85,
  minZ: -6.9,
  maxZ: 6.9,
  minY: -0.5,
  ridgeY: 8.25,
  roofSlope: 0.32,
  porchHalfX: 2.95,
  porchMinZ: -9.25,
  porchMaxZ: -6.5,
  porchMaxY: 3.55,
} as const;

export function isInsideChaletSnowExclusion(x: number, y: number, z: number): boolean {
  const b = CHALET_SNOW_EXCLUSION;
  const ax = Math.abs(x);
  const insideMainShell =
    ax <= b.halfX &&
    z >= b.minZ &&
    z <= b.maxZ &&
    y >= b.minY &&
    y <= b.ridgeY - b.roofSlope * ax;
  if (insideMainShell) return true;
  return (
    ax <= b.porchHalfX &&
    z >= b.porchMinZ &&
    z <= b.porchMaxZ &&
    y >= b.minY &&
    y <= b.porchMaxY
  );
}

const SNOW_PARTICLES_VERT = /* glsl */ `
attribute vec3 aSeed;
attribute float aSize;

uniform float uTime;
uniform float uSnowfall;
uniform float uChaletExclude;
uniform vec3 uFocusPos;
uniform vec3 uWind;
uniform vec3 uBoxSize;
uniform float uPixelRatio;

varying float vAlpha;

void main() {
  // Deterministic drift + fall speed per flake
  float fallSpeed = mix(1.4, 4.8, aSeed.y) * mix(0.65, 1.45, uSnowfall);
  vec3 windDrift = uWind * mix(0.45, 1.25, aSeed.z);

  vec3 pos = position;
  pos.x += windDrift.x * uTime + sin(uTime * (1.1 + aSeed.x * 1.4) + aSeed.z * 6.2831) * 0.65;
  pos.y -= fallSpeed * uTime;
  pos.z += windDrift.z * uTime + cos(uTime * (0.9 + aSeed.y * 1.3) + aSeed.x * 6.2831) * 0.65;

  // Wrap continuously around focus position
  vec3 halfBox = uBoxSize * 0.5;
  vec3 rel = mod(pos - uFocusPos + halfBox, uBoxSize) - halfBox;
  vec3 worldPos = uFocusPos + rel;

  // Exclude full 2-story Chalet gable shell + covered front porch so snow/blizzard ONLY falls outdoors
  float absX = abs(worldPos.x);
  bool insideMainShell =
    absX <= ${CHALET_SNOW_EXCLUSION.halfX.toFixed(2)} &&
    worldPos.z >= ${CHALET_SNOW_EXCLUSION.minZ.toFixed(2)} &&
    worldPos.z <= ${CHALET_SNOW_EXCLUSION.maxZ.toFixed(2)} &&
    worldPos.y >= ${CHALET_SNOW_EXCLUSION.minY.toFixed(2)} &&
    worldPos.y <= (${CHALET_SNOW_EXCLUSION.ridgeY.toFixed(2)} - ${CHALET_SNOW_EXCLUSION.roofSlope.toFixed(2)} * absX);
  bool insidePorch =
    absX <= ${CHALET_SNOW_EXCLUSION.porchHalfX.toFixed(2)} &&
    worldPos.z >= ${CHALET_SNOW_EXCLUSION.porchMinZ.toFixed(2)} &&
    worldPos.z <= ${CHALET_SNOW_EXCLUSION.porchMaxZ.toFixed(2)} &&
    worldPos.y >= ${CHALET_SNOW_EXCLUSION.minY.toFixed(2)} &&
    worldPos.y <= ${CHALET_SNOW_EXCLUSION.porchMaxY.toFixed(2)};
  bool insideChalet = uChaletExclude > 0.5 && (insideMainShell || insidePorch);

  // Density gate so light sun flurries show fewer flakes than snow/blizzard
  float activeGate = step(aSeed.x, clamp(uSnowfall * 1.05, 0.0, 1.0));

  // Soft edge fade near volume boundaries
  vec3 edge = 1.0 - smoothstep(halfBox * 0.72, halfBox, abs(rel));
  float edgeFade = edge.x * edge.y * edge.z;

  vec4 mvPos = modelViewMatrix * vec4(worldPos, 1.0);
  float dist = max(-mvPos.z, 1.0);

  if (insideChalet || activeGate < 0.5) {
    vAlpha = 0.0;
    gl_PointSize = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vAlpha = edgeFade * mix(0.55, 0.92, uSnowfall);
  gl_PointSize = clamp((aSize * uPixelRatio * 175.0) / dist, 1.5, 16.0);
  gl_Position = projectionMatrix * mvPos;
}
`;

const SNOW_PARTICLES_FRAG = /* glsl */ `
varying float vAlpha;

void main() {
  if (vAlpha <= 0.01) discard;
  vec2 uv = gl_PointCoord - 0.5;
  float r2 = dot(uv, uv);
  if (r2 > 0.25) discard;
  float soft = smoothstep(0.25, 0.03, r2);
  gl_FragColor = vec4(0.95, 0.98, 1.0, soft * vAlpha);
}
`;

function cloneWeatherState(src: WeatherState): WeatherState {
  return {
    ...src,
    wind: { ...src.wind },
  };
}

export class WeatherSystem {
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly fog: THREE.FogExp2;
  public readonly snowPoints: THREE.Points;

  private readonly scene: THREE.Scene;
  private readonly snowMaterial: THREE.ShaderMaterial;
  private readonly current: WeatherState;
  private target: WeatherState;

  private readonly tmpColorA = new THREE.Color();
  private readonly tmpColorB = new THREE.Color();
  // Dramatic low-angle Alpine side-sun (~26 deg elevation, ~58 deg across valley)
  private readonly sunDir = new THREE.Vector3(0.76, 0.44, 0.48).normalize();
  private readonly worldUp = new THREE.Vector3(0, 1, 0);
  private readonly shadowRight = new THREE.Vector3();
  private readonly shadowUp = new THREE.Vector3();
  private readonly shadowCenter = new THREE.Vector3();
  private readonly clearGroundColor = new THREE.Color(0x466891);
  private readonly stormGroundColor = new THREE.Color(0x3a4d66);
  private twilight = false;
  private goldenHour = false;
  private chaletExclusionEnabled = true;
  private shadowTexelSize = (SHADOW_HALF_EXTENT * 2) / SHADOW_MAP_SIZE;
  private elapsedTime = 0;

  constructor(scene: THREE.Scene, initialWeather: WeatherKind = 'sun') {
    this.scene = scene;
    this.current = cloneWeatherState(WEATHER_PRESETS[initialWeather]);
    this.target = cloneWeatherState(WEATHER_PRESETS[initialWeather]);

    // Directional warm golden Alpine sun with 2048px extended, texel-snapped soft shadows
    this.sunLight = new THREE.DirectionalLight(this.current.sunColorHex, this.current.sunIntensity * 2.35);
    this.sunLight.position.copy(this.sunDir).multiplyScalar(SHADOW_SUN_DISTANCE);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 240;
    this.sunLight.shadow.camera.left = -SHADOW_HALF_EXTENT;
    this.sunLight.shadow.camera.right = SHADOW_HALF_EXTENT;
    this.sunLight.shadow.camera.top = SHADOW_HALF_EXTENT;
    this.sunLight.shadow.camera.bottom = -SHADOW_HALF_EXTENT;
    this.sunLight.shadow.camera.updateProjectionMatrix();
    this.sunLight.shadow.bias = -0.00035;
    this.sunLight.shadow.normalBias = 0.038;
    this.sunLight.shadow.radius = 2.4;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Deeper alpine-blue hemisphere fill for real sunlit-vs-shadow contrast
    this.hemiLight = new THREE.HemisphereLight(
      this.current.ambientColorHex,
      0x466891,
      THREE.MathUtils.lerp(0.56, 0.70, this.current.sunIntensity),
    );
    this.scene.add(this.hemiLight);

    // Exponential atmospheric fog
    this.fog = new THREE.FogExp2(this.current.skyHorizonHex, this.current.fogDensity);
    this.scene.fog = this.fog;

    // 6,000-particle GPU-animated falling snow volume
    const boxSize = new THREE.Vector3(64, 34, 64);
    const positions = new Float32Array(SNOW_PARTICLE_COUNT * 3);
    const seeds = new Float32Array(SNOW_PARTICLE_COUNT * 3);
    const sizes = new Float32Array(SNOW_PARTICLE_COUNT);

    for (let i = 0; i < SNOW_PARTICLE_COUNT; i++) {
      const i3 = i * 3;
      positions[i3] = (Math.random() - 0.5) * boxSize.x;
      positions[i3 + 1] = (Math.random() - 0.5) * boxSize.y;
      positions[i3 + 2] = (Math.random() - 0.5) * boxSize.z;

      seeds[i3] = Math.random();
      seeds[i3 + 1] = Math.random();
      seeds[i3 + 2] = Math.random();

      sizes[i] = 0.08 + Math.random() * 0.16;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));

    this.snowMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSnowfall: { value: this.current.snowfall },
        uChaletExclude: { value: 1.0 },
        uFocusPos: { value: new THREE.Vector3() },
        uWind: { value: new THREE.Vector3(this.current.wind.x, this.current.wind.y, this.current.wind.z) },
        uBoxSize: { value: boxSize },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.75) },
      },
      vertexShader: SNOW_PARTICLES_VERT,
      fragmentShader: SNOW_PARTICLES_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    this.snowPoints = new THREE.Points(geo, this.snowMaterial);
    this.snowPoints.name = 'WeatherSnowVolume';
    this.snowPoints.frustumCulled = false;
    this.snowPoints.renderOrder = 20;
    this.scene.add(this.snowPoints);
  }

  public setTwilight(enabled: boolean): void {
    if (this.twilight === enabled) return;
    this.twilight = enabled;
    this.setWeather(this.target.kind, true);
  }

  public setGoldenHour(enabled: boolean): void {
    if (this.goldenHour === enabled) return;
    this.goldenHour = enabled;
    this.setWeather(this.target.kind, true);
  }

  public setWeather(kind: WeatherKind, immediate = false): void {
    this.target = cloneWeatherState(WEATHER_PRESETS[kind]);
    if (this.twilight) {
      // Preserve wind and snowfall choices while keeping the night palette.
      this.target.skyTopHex = 0x16224a;
      this.target.skyHorizonHex = 0x7b8ec6;
      this.target.sunColorHex = 0xffd7a8;
      this.target.ambientColorHex = 0xa8c2eb;
      this.target.sunIntensity = 0.78;
      this.target.fogDensity = Math.max(0.0022, Math.min(this.target.fogDensity, 0.0028));
    } else if (this.goldenHour) {
      // Warm honey-amber Alpine golden-hour sunset casting long sapphire shadows across valley snow
      this.target.skyTopHex = 0x26528a;
      this.target.skyHorizonHex = 0xffcf99;
      this.target.sunColorHex = 0xffc878;
      this.target.ambientColorHex = 0x7aa4db;
      this.target.sunIntensity = Math.max(0.86, this.target.sunIntensity);
      this.target.fogDensity = Math.max(0.00046, Math.min(this.target.fogDensity, 0.0014));
      this.target.sparkleStrength = Math.max(0.85, this.target.sparkleStrength);
    }
    if (immediate) {
      Object.assign(this.current, cloneWeatherState(this.target));
    }
  }

  public getState(): WeatherState {
    return this.current;
  }

  public getTargetKind(): WeatherKind {
    return this.target.kind;
  }

  /** 0 turns sun shadows off; 4096 uses a tight 48m frustum for razor-sharp Apple Silicon shadows. */
  public setShadowQuality(size: 0 | 1024 | 2048 | 4096): void {
    this.sunLight.castShadow = size > 0;
    if (size === 0) return;
    const halfExtent = size <= 1024 ? 40 : size >= 4096 ? 48 : SHADOW_HALF_EXTENT;
    this.shadowTexelSize = (halfExtent * 2) / size;
    const shadow = this.sunLight.shadow;
    if (shadow.camera.right !== halfExtent) {
      shadow.camera.left = -halfExtent;
      shadow.camera.right = halfExtent;
      shadow.camera.top = halfExtent;
      shadow.camera.bottom = -halfExtent;
      shadow.camera.updateProjectionMatrix();
    }
    if (shadow.mapSize.x === size) return;
    shadow.mapSize.set(size, size);
    shadow.map?.dispose();
    shadow.map = null;
  }

  public setSnowParticleBudget(count: number): void {
    const clamped = Math.max(0, Math.min(SNOW_PARTICLE_COUNT, Math.floor(count)));
    this.snowPoints.geometry.setDrawRange(0, clamped);
  }

  public setChaletExclusion(enabled: boolean): void {
    this.chaletExclusionEnabled = enabled;
    this.snowMaterial.uniforms.uChaletExclude.value = enabled ? 1.0 : 0.0;
  }

  public update(
    dt: number,
    focusPos: THREE.Vector3 | Vec3,
    sky?: AlpineSky,
    snowUniforms?: SnowUniforms,
  ): WeatherState {
    const safeDt = Math.min(dt, 0.1);
    this.elapsedTime += safeDt;

    // Smooth exponential interpolation toward target preset
    const alpha = 1 - Math.exp(-safeDt * 1.8);
    this.current.kind = this.target.kind;
    this.current.sunIntensity = THREE.MathUtils.lerp(this.current.sunIntensity, this.target.sunIntensity, alpha);
    this.current.snowfall = THREE.MathUtils.lerp(this.current.snowfall, this.target.snowfall, alpha);
    this.current.fogDensity = THREE.MathUtils.lerp(this.current.fogDensity, this.target.fogDensity, alpha);
    this.current.sparkleStrength = THREE.MathUtils.lerp(this.current.sparkleStrength, this.target.sparkleStrength, alpha);

    this.current.wind.x = THREE.MathUtils.lerp(this.current.wind.x, this.target.wind.x, alpha);
    this.current.wind.y = THREE.MathUtils.lerp(this.current.wind.y, this.target.wind.y, alpha);
    this.current.wind.z = THREE.MathUtils.lerp(this.current.wind.z, this.target.wind.z, alpha);

    this.current.skyTopHex = this.lerpHex(this.current.skyTopHex, this.target.skyTopHex, alpha);
    this.current.skyHorizonHex = this.lerpHex(this.current.skyHorizonHex, this.target.skyHorizonHex, alpha);
    this.current.sunColorHex = this.lerpHex(this.current.sunColorHex, this.target.sunColorHex, alpha);
    this.current.ambientColorHex = this.lerpHex(this.current.ambientColorHex, this.target.ambientColorHex, alpha);

    // Update directional sun light & forward-biased 2048px texel-snapped shadow frustum
    if (sky) {
      sky.setTwilight(this.twilight);
      sky.setGoldenHour(this.goldenHour && !this.twilight);
      this.sunDir.copy(sky.getSunDirection());
    }
    this.sunLight.color.setHex(this.current.sunColorHex);
    this.sunLight.intensity = this.current.sunIntensity * 2.35;

    // Inside chalet interior -> 0m bias (symmetric ±58m); outside / on slope -> +22m along +Z (~80m down-slope coverage)
    const isInsideChalet =
      this.chaletExclusionEnabled &&
      isInsideChaletSnowExclusion(focusPos.x, focusPos.y, focusPos.z);
    const forwardBiasZ = isInsideChalet ? 0 : SHADOW_FORWARD_BIAS_OUTSIDE;

    // Light-space orthonormal basis matching DirectionalLight shadow camera (lookAt with world up)
    this.shadowRight.crossVectors(this.worldUp, this.sunDir);
    if (this.shadowRight.lengthSq() < 1e-6) {
      this.shadowRight.set(1, 0, 0);
    } else {
      this.shadowRight.normalize();
    }
    this.shadowUp.crossVectors(this.sunDir, this.shadowRight).normalize();

    // Snap shadow frustum center in light-space XY to exact texel-grid increments (eliminates shimmer at 85 km/h)
    this.shadowCenter.set(focusPos.x, focusPos.y, focusPos.z + forwardBiasZ);
    const texel = this.shadowTexelSize;
    const snappedLightX = Math.round(this.shadowCenter.dot(this.shadowRight) / texel) * texel;
    const snappedLightY = Math.round(this.shadowCenter.dot(this.shadowUp) / texel) * texel;
    const lightZ = this.shadowCenter.dot(this.sunDir);

    this.shadowCenter
      .set(0, 0, 0)
      .addScaledVector(this.shadowRight, snappedLightX)
      .addScaledVector(this.shadowUp, snappedLightY)
      .addScaledVector(this.sunDir, lightZ);

    this.sunLight.target.position.copy(this.shadowCenter);
    this.sunLight.position
      .copy(this.shadowCenter)
      .addScaledVector(this.sunDir, SHADOW_SUN_DISTANCE);
    this.sunLight.target.updateMatrixWorld();

    // Update deeper alpine-blue hemisphere fill light
    const storm = THREE.MathUtils.clamp((this.current.snowfall - 0.14) / 0.86, 0, 1);
    this.hemiLight.color.setHex(this.current.ambientColorHex);
    this.hemiLight.groundColor.copy(this.clearGroundColor).lerp(this.stormGroundColor, storm);
    this.hemiLight.intensity = THREE.MathUtils.lerp(0.56, 0.70, this.current.sunIntensity);

    if (this.twilight) {
      this.hemiLight.groundColor.setHex(0xffbf72);
      this.hemiLight.intensity = 0.90;
    } else if (this.goldenHour) {
      this.hemiLight.groundColor.setHex(0xffc98a);
      this.hemiLight.intensity = 0.76;
    }

    // Update scene fog
    this.fog.color.setHex(this.current.skyHorizonHex);
    this.fog.density = this.current.fogDensity;

    // Update GPU snow volume (skip drawing completely on clear sunny days)
    this.snowPoints.visible = this.current.snowfall > 0.01;
    if (this.snowPoints.visible) {
      const u = this.snowMaterial.uniforms;
      u.uTime.value = this.elapsedTime;
      u.uSnowfall.value = this.current.snowfall;
      u.uFocusPos.value.set(focusPos.x, focusPos.y + 4.0, focusPos.z);
      u.uWind.value.set(this.current.wind.x, this.current.wind.y, this.current.wind.z);
    }

    // Optional synced sky & snow shader uniforms
    if (sky) {
      const camVec = focusPos instanceof THREE.Vector3
        ? focusPos
        : new THREE.Vector3(focusPos.x, focusPos.y, focusPos.z);
      sky.update(safeDt, this.current, camVec);
    }

    if (snowUniforms) {
      updateSnowUniforms(snowUniforms, this.elapsedTime, this.current, this.sunDir);
    }

    return this.current;
  }

  private lerpHex(fromHex: number, toHex: number, t: number): number {
    this.tmpColorA.setHex(fromHex);
    this.tmpColorB.setHex(toHex);
    this.tmpColorA.lerp(this.tmpColorB, t);
    return this.tmpColorA.getHex();
  }

  public dispose(): void {
    this.scene.remove(this.sunLight);
    this.scene.remove(this.sunLight.target);
    this.scene.remove(this.hemiLight);
    this.scene.remove(this.snowPoints);
    this.snowPoints.geometry.dispose();
    this.snowMaterial.dispose();
  }
}
