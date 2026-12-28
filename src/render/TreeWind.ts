import * as THREE from 'three';
import type { WeatherState } from '../core/Contracts';

export const treeWindUniforms = {
  uWindTime: { value: 0 },
  uWindStrength: { value: 0.20 },
  uSunDir: { value: new THREE.Vector3(0.45, 0.72, 0.52).normalize() },
  uSunColor: { value: new THREE.Color(0xffedcd) },
  uSunIntensity: { value: 0.85 },
};

export function updateTreeWind(elapsedTime: number, weather?: WeatherState, sunDir?: THREE.Vector3): void {
  const u = treeWindUniforms;
  u.uWindTime.value = Number.isFinite(elapsedTime) ? elapsedTime : 0;
  const kind = weather?.kind;
  u.uWindStrength.value = kind === 'sun' ? 0.11 : kind === 'snow' ? 0.24 : kind === 'blizzard' ? 0.42 : 0.20;
  const lengthSq = sunDir?.lengthSq() ?? 0;
  if (sunDir && Number.isFinite(lengthSq) && lengthSq > 0) {
    u.uSunDir.value.copy(sunDir).multiplyScalar(1 / Math.sqrt(lengthSq));
  } else {
    u.uSunDir.value.set(0.45, 0.72, 0.52).normalize();
  }
  const tint = weather?.sunColorHex ?? 0xffedcd;
  u.uSunColor.value.setHex(Number.isFinite(tint) ? tint : 0xffedcd);
  const intensity = weather?.sunIntensity ?? 0.85;
  u.uSunIntensity.value = Number.isFinite(intensity) ? THREE.MathUtils.clamp(intensity, 0, 1.5) : 0.85;
}

const windHeader = `
  uniform float uWindTime;
  uniform float uWindStrength;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uSunIntensity;
`;

const windVertex = `
  #include <begin_vertex>
  #ifdef USE_INSTANCING
    vec2 treeXZ = instanceMatrix[3].xz;
  #else
    vec2 treeXZ = modelMatrix[3].xz;
  #endif
  float hMask = pow(clamp(position.y / 8.0, 0.0, 1.4), 1.65);
  float phase = dot(treeXZ, vec2(0.31, 0.17));
  float gust = sin(uWindTime * 1.17 + phase) + 0.38 * sin(uWindTime * 2.43 + phase * 1.71);
  float flutter = sin(uWindTime * 4.7 + phase + position.y * 1.8);
  transformed.xz += uWindStrength * hMask * (vec2(0.85, 0.46) * gust + vec2(-0.04, 0.07) * flutter);
`;

const frondFlutter = `
  // The glTF exporter flips V, so the stem is at 1 and the free tip at 0.
  float tip = 1.0 - clamp(uv.y, 0.0, 1.0);
  float ripple = sin(uWindTime * 6.2 + phase + dot(position, vec3(2.1, 1.3, 1.7)));
  transformed.y += uWindStrength * hMask * 0.09 * tip * ripple;
`;

const frondLight = `
  #include <emissivemap_fragment>
  vec3 sunView = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
  // vViewPosition points toward the camera. Backlight follows the opposite ray.
  float back = pow(clamp(dot(normalize(-vViewPosition), sunView), 0.0, 1.0), 3.0);
  float wrap = 0.35 + 0.65 * clamp(dot(normal, sunView) * 0.5 + 0.5, 0.0, 1.0);
  totalEmissiveRadiance += uSunColor * (uSunIntensity * 0.26 * back * wrap);
`;

export function applyTreeWindMaterial(mat: THREE.MeshStandardMaterial, isFrond: boolean): void {
  if (mat.userData.__treeWindApplied === true) return;
  mat.userData.__treeWindApplied = true;
  mat.userData.__treeWindFrond = isFrond;
  const previous = mat.onBeforeCompile;
  mat.onBeforeCompile = function (shader, renderer) {
    previous?.call(this, shader, renderer);
    Object.assign(shader.uniforms, treeWindUniforms);
    shader.vertexShader = windHeader + shader.vertexShader.replace(
      '#include <begin_vertex>', isFrond ? windVertex + frondFlutter : windVertex,
    );
    shader.fragmentShader = windHeader + shader.fragmentShader;
    if (isFrond) {
      shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', frondLight);
    }
  };
  mat.customProgramCacheKey = () => (isFrond ? 'alpine-frond-wind-v1' : 'alpine-tree-wind-v1');
  mat.needsUpdate = true;
}
