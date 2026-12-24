import * as THREE from 'three';
import type { WeatherState } from '../core/Contracts';

const uniforms = {
  uRimSun: { value: new THREE.Vector3(0, 1, 0) },
  uRimWarm: { value: new THREE.Color(0xffe0ae) },
  uRimCool: { value: new THREE.Color(0x5f9bff) },
  uRimStrength: { value: 0 },
};

/**
 * Sets Rudolf off against bright snow: a thin warm edge on his sunlit side, a cobalt one in the shade and a
 * little fill on the side turned away from the sun, which is the one the chase camera sees. No extra light.
 */
export function applyHeroRim(model: THREE.Object3D): void {
  const seen = new Set<THREE.Material>();
  model.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    for (const mat of Array.isArray(obj.material) ? obj.material : [obj.material]) {
      if (!(mat instanceof THREE.MeshStandardMaterial) || seen.has(mat)) continue;
      seen.add(mat);
      mat.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, uniforms);
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', /* glsl */ `#include <common>
            uniform vec3 uRimSun;
            uniform vec3 uRimWarm;
            uniform vec3 uRimCool;
            uniform float uRimStrength;`)
          .replace('#include <emissivemap_fragment>', /* glsl */ `#include <emissivemap_fragment>
            float rimSun = dot(normal, normalize((viewMatrix * vec4(uRimSun, 0.0)).xyz));
            float rimEdge = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 4.0);
            vec3 rimTint = mix(uRimCool, uRimWarm, smoothstep(-0.25, 0.45, rimSun));
            totalEmissiveRadiance += rimTint * (rimEdge * uRimStrength)
              + diffuseColor.rgb * (0.24 * uRimStrength * smoothstep(0.2, -0.6, rimSun));`);
      };
      mat.customProgramCacheKey = () => 'hero-rim';
      mat.needsUpdate = true;
    }
  });
}

export function updateHeroRim(sunDir: THREE.Vector3, weather: WeatherState, indoors: boolean): void {
  uniforms.uRimSun.value.copy(sunDir);
  uniforms.uRimWarm.value.setHex(weather.sunColorHex);
  uniforms.uRimStrength.value = indoors ? 0 : 0.2 + 0.2 * weather.sunIntensity;
}
