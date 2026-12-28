import * as THREE from 'three';

export interface LightBeamSpec {
  x: number;
  y: number;
  z: number;
  height?: number;
  topRadius?: number;
  bottomRadius?: number;
  color?: number;
  opacity?: number;
  yaw?: number;
  pitch?: number;
}

const vertexShader = `
  attribute vec3 aRadiiHeight;
  attribute float aOpacity;
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;
  varying vec3 vToLight;
  varying vec4 vTint;
  varying float vDistanceFade;

  void main() {
    float radius = mix(aRadiiHeight.y, aRadiiHeight.x, uv.y);
    vec3 local = position * vec3(radius, aRadiiHeight.z, radius);
    mat4 toView = modelViewMatrix * instanceMatrix;
    vec4 view = toView * vec4(local, 1.0);
    vec3 axis = toView[1].xyz;
    vToLight = normalize(axis);
    float along = clamp(dot(toView[3].xyz, axis) / dot(axis, axis), 0.0, aRadiiHeight.z);
    float distanceToAxis = length(toView[3].xyz - axis * along);
    vDistanceFade = smoothstep(1.8, 3.8, distanceToAxis)
                  * (1.0 - smoothstep(140.0, 175.0, distanceToAxis));
    vec3 surfaceNormal = vec3(position.x, (aRadiiHeight.y - aRadiiHeight.x) / aRadiiHeight.z, position.z);
    vNormalView = normalMatrix * mat3(instanceMatrix) * surfaceNormal;
    vViewDir = -view.xyz;
    vUv = uv;
    vTint = vec4(instanceColor, aOpacity);
    gl_Position = projectionMatrix * view;
  }
`;

const fragmentShader = `
  uniform float uTime;
  uniform float uStrength;
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;
  varying vec3 vToLight;
  varying vec4 vTint;
  varying float vDistanceFade;

  void main() {
    vec3 toCamera = normalize(vViewDir);
    float edge = pow(abs(dot(normalize(vNormalView), toCamera)), 1.75);
    // Forward scattering peaks when the view ray points up the beam toward the lamp.
    const float g = 0.35;
    float cosTheta = clamp(dot(-toCamera, vToLight), -1.0, 1.0);
    float denom = max(1.0 + g * g - 2.0 * g * cosTheta, 0.05);
    float phase = (1.0 - g * g) / pow(denom, 1.5);
    float scatter = mix(0.75, 1.45, clamp(phase / 3.2, 0.0, 1.0));
    float vertical = smoothstep(0.0, 0.22, vUv.y) * (1.0 - smoothstep(0.88, 1.0, vUv.y));
    vertical *= mix(0.14, 1.0, vUv.y * vUv.y);
    float mist = 0.95 + 0.05 * sin(vUv.y * 13.0 + uTime * 0.65
               + 1.4 * sin(vUv.x * 12.56637 - uTime * 0.35));
    float alpha = vTint.a * uStrength * edge * vertical * mist * vDistanceFade * scatter;
    gl_FragColor = vec4(vTint.rgb, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class LightBeams extends THREE.Group {
  public readonly mesh: THREE.InstancedMesh | null = null;

  constructor(specs: LightBeamSpec[], enabled = true) {
    super();
    this.name = 'LightBeams';
    this.userData.__excludeAO = true;
    this.frustumCulled = false;
    if (!enabled || !specs.length) {
      this.visible = false;
      return;
    }

    const geometry = new THREE.CylinderGeometry(1, 1, 1, 16, 1, true).translate(0, -0.5, 0);
    const dimensions = new THREE.InstancedBufferAttribute(new Float32Array(specs.length * 3), 3);
    const opacity = new THREE.InstancedBufferAttribute(new Float32Array(specs.length), 1);
    geometry.setAttribute('aRadiiHeight', dimensions);
    geometry.setAttribute('aOpacity', opacity);
    const material = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uStrength: { value: 1 } },
      vertexShader, fragmentShader, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: true,
    });
    material.forceSinglePass = true;
    const mesh = this.mesh = new THREE.InstancedMesh(geometry, material, specs.length);
    mesh.name = 'Lantern light beams';
    mesh.userData.__excludeAO = true;
    mesh.frustumCulled = false;
    const transform = new THREE.Matrix4();
    const rotation = new THREE.Euler(0, 0, 0, 'YXZ');
    const color = new THREE.Color();
    specs.forEach((spec, index) => {
      const bottom = spec.bottomRadius ?? 1.2;
      dimensions.setXYZ(index, spec.topRadius ?? bottom * 0.18, bottom, Math.max(0.001, spec.height ?? 3));
      opacity.setX(index, spec.opacity ?? 0.16);
      rotation.set(spec.pitch ?? 0, spec.yaw ?? 0, 0);
      transform.makeRotationFromEuler(rotation).setPosition(spec.x, spec.y, spec.z);
      mesh.setMatrixAt(index, transform);
      mesh.setColorAt(index, color.setHex(spec.color ?? 0xffcf80));
    });
    this.add(mesh);
  }

  public get beamCount(): number { return this.mesh?.count ?? 0; }

  public update(time: number, strength = 1): void {
    if (!this.mesh) return;
    const uniforms = (this.mesh.material as THREE.ShaderMaterial).uniforms;
    uniforms.uTime.value = time;
    uniforms.uStrength.value = Math.max(0, strength);
  }

  public dispose(): void {
    if (!this.mesh) return;
    this.mesh.removeFromParent();
    this.mesh.dispose();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.ShaderMaterial).dispose();
  }
}
