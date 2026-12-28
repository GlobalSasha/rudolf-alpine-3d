import * as THREE from 'three';

const vertexShader = `
  uniform float uTime;
  uniform vec3 uFocus;
  uniform vec3 uBox;
  attribute float aSeed;
  varying float vSeed;
  varying float vAlpha;

  void main() {
    float t = uTime * (0.32 + aSeed * 0.48);
    vec3 drift = vec3(t * 0.38 + sin(t + aSeed * 31.0) * 0.42,
                     -t * 0.23 + sin(t * 0.8 + aSeed * 12.0) * 0.18,
                      cos(t * 0.75 + aSeed * 19.0) * 0.48);
    // Keep motes in world space as the focus moves. Fade both sides of each wrap.
    vec3 halfBox = uBox * 0.5;
    vec3 offset = mod(position * uBox + drift - uFocus + halfBox, uBox) - halfBox;
    vec3 margin = halfBox - abs(offset);
    vec4 view = viewMatrix * vec4(uFocus + offset, 1.0);
    float d = length(view.xyz);
    vAlpha = smoothstep(0.6, 2.5, d) * (1.0 - smoothstep(13.0, 18.0, d))
           * smoothstep(0.0, 1.2, min(margin.x, min(margin.y, margin.z)));
    vSeed = aSeed;
    gl_PointSize = clamp((13.0 + aSeed * 18.0) / max(d, 1.0), 1.0, 7.0);
    gl_Position = projectionMatrix * view;
  }
`;

const fragmentShader = `
  uniform float uTime;
  uniform vec3 uTint;
  uniform float uStrength;
  varying float vSeed;
  varying float vAlpha;

  void main() {
    vec2 p = abs(gl_PointCoord * 2.0 - 1.0);
    float seed = vSeed;
    float speed = 1.6 + seed * 2.3;
    float glint = smoothstep(0.64, 0.96, sin(uTime * speed + seed * 17.3)
                                      * cos(uTime * 0.73 * speed + seed * 9.1));
    float core = 1.0 - smoothstep(0.08, 0.68, length(p));
    float diamond = 1.0 - smoothstep(0.12, 1.0, p.x + p.y);
    float sparkle = 0.32 * core + glint * (0.35 * core + 0.65 * diamond);
    gl_FragColor = vec4(uTint, vAlpha * uStrength * sparkle);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class DiamondDust extends THREE.Group {
  public readonly points: THREE.Points | null = null;

  constructor(enabled = true, count = 280) {
    super();
    this.name = 'DiamondDust';
    this.userData.__excludeAO = true;
    this.frustumCulled = false;
    if (!enabled || !Number.isFinite(count) || count < 1) {
      this.visible = false;
      return;
    }

    count = Math.floor(count);
    const positions = new Float32Array(count * 3);
    const seeds = new Float32Array(count);
    for (let i = 0; i < positions.length; i++) positions[i] = Math.random() - 0.5;
    for (let i = 0; i < count; i++) seeds[i] = Math.random();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
    const material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uFocus: { value: new THREE.Vector3() },
        uTint: { value: new THREE.Color(0xfff5dc) },
        uStrength: { value: 0.65 },
        uBox: { value: new THREE.Vector3(36, 11, 36) },
      },
      vertexShader, fragmentShader, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, toneMapped: true,
    });
    const points = this.points = new THREE.Points(geometry, material);
    points.userData.__excludeAO = true;
    points.frustumCulled = false;
    points.name = 'DiamondDustMotes';
    this.add(points);
  }

  public get moteCount(): number {
    return this.points ? this.points.geometry.getAttribute('position').count : 0;
  }

  public update(time: number, focus: THREE.Vector3, tintHex = 0xfff5dc, strength = 0.65): void {
    if (!this.points) return;
    const u = (this.points.material as THREE.ShaderMaterial).uniforms;
    u.uTime.value = Number.isFinite(time) ? time : 0;
    if (Number.isFinite(focus.x) && Number.isFinite(focus.y) && Number.isFinite(focus.z)) {
      u.uFocus.value.copy(focus);
    }
    u.uTint.value.setHex(tintHex);
    u.uStrength.value = Number.isFinite(strength) ? Math.max(0, strength) : 0;
  }

  public dispose(): void {
    if (!this.points) return;
    this.removeFromParent();
    this.points.removeFromParent();
    this.points.geometry.dispose();
    (this.points.material as THREE.ShaderMaterial).dispose();
  }
}
