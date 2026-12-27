import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { GhostPose } from '../gameplay/GhostSystem';
import { StarPool } from '../render/BoostEffects';

/** Bake the coat, fur, twin skis and branching antlers into a single draw. */
function silhouette() {
  const parts: THREE.BufferGeometry[] = [];
  function add(g: THREE.BufferGeometry, color: number) {
    const tint = new THREE.Color(color);
    const rgb = new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3), 3);
    for (let i = 0; i < rgb.count; i++) rgb.setXYZ(i, tint.r, tint.g, tint.b);
    parts.push(g.setAttribute('color', rgb));
  }
  const honey = 0xffae24,
    snow = 0xfff1a2,
    teal = 0x008998,
    cyan = 0x39faff;
  function oval(x: number, y: number, z: number, w: number, h: number, d: number, color: number, tilt = 0) {
    add(new THREE.SphereGeometry(1, 16, 10).scale(w, h, d).rotateZ(tilt).translate(x, y, z), color);
  }
  for (const s of [-1, 1]) {
    const branch = (points: number[][], width: number, color: number) => {
      const curve = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(s * x, y, z)));
      add(new THREE.TubeGeometry(curve, 12, width, 7), color);
      const tip = curve.getPoint(1);
      oval(tip.x, tip.y, tip.z, width, width, width, color);
    };
    oval(0.2 * s, 0.085, 0, 0.108, 0.053, 1.03, teal);
    oval(0.2 * s, 0.122, 0, 0.095, 0.03, 1.02, snow);
    branch(
      [
        [0.2, 0.11, 0.73],
        [0.2, 0.13, 0.94],
        [0.2, 0.22, 1.09],
      ],
      0.063,
      honey,
    );
    oval(0.2 * s, 0.24, 0.055, 0.14, 0.17, 0.24, teal);
    oval(0.19 * s, 0.44, 0.03, 0.13, 0.24, 0.14, honey);
    oval(0.42 * s, 0.87, 0, 0.126, 0.31, 0.14, honey, 0.68 * s);
    oval(0.61 * s, 0.65, 0.06, 0.135, 0.14, 0.15, cyan);
    oval(0.36 * s, 1.64, 0.08, 0.105, 0.224, 0.098, honey, -1.02 * s);
    oval(0.37 * s, 1.64, 0.03, 0.063, 0.17, 0.07, snow, -1.02 * s);
    branch(
      [
        [0.15, 1.74, 0.07],
        [0.29, 1.98, 0.02],
        [0.57, 2.1, 0],
        [0.7, 2.33, 0.03],
      ],
      0.049,
      honey,
    );
    branch(
      [
        [0.31, 1.99, 0.02],
        [0.35, 2.16, 0.03],
        [0.32, 2.31, 0.08],
      ],
      0.037,
      snow,
    );
    branch(
      [
        [0.54, 2.09, 0],
        [0.56, 2.23, 0],
        [0.53, 2.43, 0.04],
      ],
      0.036,
      snow,
    );
    oval(s * 0.147, 1.57, 0.393, 0.04, 0.063, 0.032, 0x093649);
  }
  oval(0, 0.84, 0, 0.39, 0.472, 0.32, teal);
  oval(0, 0.55, 0, 0.398, 0.098, 0.328, snow);
  oval(0, 1.22, 0.04, 0.363, 0.118, 0.316, cyan);
  oval(-0.18, 1.025, -0.32, 0.081, 0.237, 0.045, cyan, -0.43);
  oval(0, 1.56, 0.106, 0.363, 0.354, 0.334, honey);
  oval(0, 1.45, 0.36, 0.25, 0.159, 0.178, snow);
  oval(0, 1.49, 0.532, 0.108, 0.097, 0.083, 0xff6827);
  const geometry = mergeGeometries(parts);
  for (const g of parts) g.dispose();
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthTest: true,
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth,
    opacity: 0.48,
    fog: false,
    vertexColors: true,
    uniforms: {
      time: { value: 0 }, opacity: { value: 0.48 }, family: { value: false },
      pink: { value: new THREE.Color(0xff7ac6) }, violet: { value: new THREE.Color(0xb78bfa) },
    },
    vertexShader: `
      varying vec3 tint;
      varying float rim, height;
      void main(){
        vec4 p = modelViewMatrix * vec4(position,1.);
        rim = pow(1.-clamp(dot(normalize(normalMatrix*normal),normalize(-p.xyz)),0.,1.),2.);
        height = position.y;
        tint = color;
        gl_Position = projectionMatrix * p;
      }`,
    fragmentShader: `
      uniform float time, opacity;
      uniform bool family;
      uniform vec3 pink, violet;
      varying vec3 tint;
      varying float rim, height;
      void main(){
        float shine = pow(.5+.5*cos(height*7.-time*3.),12.);
        vec3 edge = mix(vec3(.1,1.,1.),vec3(1.,.8,.22),smoothstep(.6,1.9,height));
        vec3 coat = tint;
        if (family) {
          edge = mix(violet, pink, smoothstep(.6,1.9,height));
          coat = mix(violet, pink, tint.r) * (.15 + .85 * max(tint.r, tint.g));
          coat = mix(coat, vec3(1.,.79,.93), tint.r*tint.g);
        }
        gl_FragColor = vec4(coat*(.8+.38*shine)+edge*(rim*1.9+.11*shine),opacity+.38*rim);
        #include <colorspace_fragment>
      }`,
  });
  return new THREE.Mesh(geometry, material);
}

function createSoftContactTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (!ctx || typeof ctx.createRadialGradient !== 'function') return null;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
  g.addColorStop(0, 'rgba(255,255,255,0.65)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.32)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class GhostRivalMesh {
  readonly root = new THREE.Group();
  private readonly body = silhouette();
  private readonly bodyDepth = new THREE.Mesh(
    this.body.geometry,
    new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true }),
  );
  private readonly contactTex = createSoftContactTexture();
  private readonly contactRing = new THREE.Mesh(
    new THREE.PlaneGeometry(1.85, 1.85).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      color: 0x1fb8c9,
      map: this.contactTex,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  private readonly stars = new StarPool(16);
  private readonly canvas = document.createElement('canvas');
  private readonly map = new THREE.CanvasTexture(this.canvas);
  private readonly badge = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: this.map,
      transparent: true,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    }),
  );
  private label: string | null = null;
  private family = false;
  private emission = 0;

  constructor() {
    this.canvas.width = 384;
    this.canvas.height = 96;
    this.map.colorSpace = THREE.SRGBColorSpace;
    this.badge.scale.set(1.48, 0.37, 1);
    this.bodyDepth.renderOrder = 1;
    this.body.renderOrder = 2;
    this.contactRing.renderOrder = 0;
    this.root.add(this.bodyDepth, this.body, this.contactRing, this.badge, this.stars.mesh);
    this.root.traverse((obj) => {
      obj.userData.__excludeAO = true;
    });
    this.reset();
  }

  private paintLabel(label: string, family: boolean): void {
    if (family !== this.family) {
      this.family = family;
      this.body.material.uniforms.family.value = family;
      this.stars.setColors(family ? 0xff7ac6 : 0xffbb27, family ? 0xffdc85 : 0x32f6ff);
      (this.contactRing.material as THREE.MeshBasicMaterial).color.setHex(family ? 0xff7ac6 : 0x39faff);
    }
    this.label = label;
    const c = this.canvas.getContext('2d')!;
    c.clearRect(0, 0, 384, 96);
    c.beginPath();
    c.roundRect(3, 3, 378, 90, 45);
    c.fillStyle = '#082a40';
    c.fill();
    c.lineWidth = 5;
    if (family) {
      const border = c.createLinearGradient(0, 0, 384, 0);
      border.addColorStop(0, '#ff7ac6');
      border.addColorStop(1, '#b78bfa');
      c.strokeStyle = border;
    } else c.strokeStyle = '#ffdc85';
    c.stroke();
    c.textAlign = 'center';
    c.fillStyle = family ? '#ff7ac6' : '#74f6ff';
    c.font = 'bold 53px sans-serif';
    c.fillText(family ? '◆' : '✦', 53, 67);
    c.fillStyle = family ? '#ffe4f7' : '#fff2c3';
    c.fillText(label, 215, 66, 270);
    this.map.needsUpdate = true;
  }

  update(dt: number, pose: GhostPose | null): void {
    if (!pose) {
      this.reset();
      return;
    }
    this.root.visible = true;
    const family = pose.isFamilyGhost === true;
    if (pose.label !== this.label || family !== this.family) this.paintLabel(pose.label, family);
    this.body.material.uniforms.time.value += dt;
    this.body.position.copy(pose);
    this.body.rotation.set(pose.inAir ? -0.14 : 0.12, pose.yaw, 0, 'YXZ');
    this.bodyDepth.position.copy(this.body.position);
    this.bodyDepth.rotation.copy(this.body.rotation);
    this.contactRing.position.set(pose.x, pose.y + 0.04, pose.z);
    (this.contactRing.material as THREE.MeshBasicMaterial).opacity = pose.inAir ? 0.14 : 0.55;
    this.badge.position.set(pose.x, pose.y + 2.78, pose.z);
    this.emission += dt * 38;
    while (this.emission >= 1) {
      this.emission--;
      const x = Math.random() - 0.5;
      this.stars.emit(pose, x * 0.8, x, Math.random() * 1.8, -1.5, 0.4, 0.18 + Math.random() * 0.22);
    }
    this.stars.update(dt);
  }

  reset(): void {
    this.root.visible = false;
    this.emission = 0;
    this.stars.reset();
  }

  dispose(): void {
    this.root.removeFromParent();
    this.stars.dispose();
    this.body.geometry.dispose();
    this.body.material.dispose();
    (this.bodyDepth.material as THREE.Material).dispose();
    this.contactRing.geometry.dispose();
    (this.contactRing.material as THREE.Material).dispose();
    this.contactTex?.dispose();
    this.badge.material.dispose();
    this.map.dispose();
  }
}
