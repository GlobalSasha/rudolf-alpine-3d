import * as THREE from 'three';
import type { Vec3 } from '../core/Contracts';

const up = new THREE.Vector3(0, 1, 0);
const gold = new THREE.Color(0xffbb27),
  ice = new THREE.Color(0x32f6ff);

/** Camera-facing pinpricks with a soft corona. One draw call, no per-frame allocations. */
export class StarPool {
  private readonly particles;
  private readonly matrix = new THREE.Matrix4();
  private cursor = 0;
  readonly mesh: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;

  constructor(count: number, goldenOnly = false) {
    this.particles = Array.from({ length: count }, () => ({
      pos: new THREE.Vector3(),
      velocity: new THREE.Vector3(),
      life: 0,
      duration: 0,
      size: 0,
    }));
    this.mesh = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(),
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
        vertexShader: `
        varying vec2 vUv;
        varying vec3 tint;
        void main(){
          vUv = uv * 2. - 1.;
          tint = instanceColor;
          vec4 p = modelViewMatrix * instanceMatrix[3];
          p.xy += position.xy * instanceMatrix[0].x;
          gl_Position = projectionMatrix * p;
        }`,
        fragmentShader: `
        varying vec2 vUv;
        varying vec3 tint;
        void main(){
          vec2 d = abs(vUv);
          float r = length(d);
          float rays = exp(-24. * min(d.x,d.y)) * (1.-smoothstep(.0,1.,r));
          float glow = exp(-5.*r) * (1.-smoothstep(.72,1.,r));
          gl_FragColor = vec4(tint * 1.4 + glow, rays + .55 * glow);
        }`,
      }),
      count,
    );
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < count; i++) this.mesh.setColorAt(i, goldenOnly || i % 4 ? gold : ice);
    this.mesh.frustumCulled = false;
    this.mesh.userData.__excludeAO = true;
    this.reset();
  }

  emit(p: Vec3, spread: number, vx: number, vy: number, vz: number, duration: number, size: number): void {
    const star = this.particles[this.cursor];
    this.cursor = (this.cursor + 1) % this.particles.length;
    star.pos.set(p.x + spread, p.y + 0.14, p.z);
    star.velocity.set(vx, vy, vz);
    star.life = star.duration = duration;
    star.size = size;
  }

  update(dt: number, gravity = 0): void {
    let count = 0;
    for (const star of this.particles) {
      if (star.life <= 0 || (star.life -= dt) <= 0) continue;
      star.velocity.y -= gravity * dt;
      star.pos.addScaledVector(star.velocity, dt);
      const size = star.size * Math.sqrt(star.life / star.duration);
      this.mesh.setMatrixAt(count++, this.matrix.makeScale(size, size, size).setPosition(star.pos));
    }
    this.mesh.count = count;
    this.mesh.visible = count > 0;
    if (count) this.mesh.instanceMatrix.needsUpdate = true;
  }

  reset(): void {
    for (const star of this.particles) star.life = 0;
    this.mesh.visible = false;
    this.cursor = this.mesh.count = 0;
  }

  dispose(): void {
    this.mesh.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

function luminousRing(frosted = false) {
  const ring = new THREE.Mesh(
    new THREE.PlaneGeometry(2.4, 2.4),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
      uniforms: { strength: { value: 1 }, frost: { value: frosted ? 1 : 0 } },
      vertexShader: `
      varying vec2 coord;
      void main(){
        coord = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
      fragmentShader: `
      varying vec2 coord;
      uniform float strength, frost;
      void main(){
        float r = length(coord);
        float a = atan(coord.y, coord.x);
        float d = abs(r - .94 - .008*sin(12.*a));
        float glow = exp(-14.*d);
        float edge = 1.-smoothstep(.005,.035,d);
        vec3 color = mix(vec3(.04,.77,1.),vec3(1.,.51,.02),.58+.42*cos(3.*a));
        color = mix(color, mix(vec3(1.,.51,.02),vec3(1.,.97,.73),edge), frost);
        gl_FragColor = vec4(color + .48*edge, strength*(.62*glow+.45*edge));
        #include <colorspace_fragment>
      }`,
    }),
  );
  ring.material.forceSinglePass = true;
  ring.rotation.x = -Math.PI / 2;
  return ring;
}

/** Two tapered ski traces sampled in world space so the wake bends through a turn. */
class AuroraWake {
  private readonly history = Array.from({ length: 14 }, () => new THREE.Vector3());
  private readonly vertices = new THREE.BufferAttribute(new Float32Array(14 * 4 * 3), 3);
  readonly mesh = new THREE.Mesh(
    new THREE.BufferGeometry(),
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.84,
      depthWrite: false,
      fog: false,
      side: THREE.DoubleSide,
    }),
  );
  private elapsed = 0;

  constructor() {
    const indices: number[] = [],
      colors: number[] = [];
    for (let i = 0; i < this.history.length; i++) {
      const t = i / (this.history.length - 1);
      const c = gold.clone().lerp(ice, t);
      for (let j = 0; j < 4; j++) colors.push(c.r, c.g, c.b, (1 - t) * (j === 1 || j === 2 ? 1 : 0.15));
      if (i) for (const k of [4 * i, 4 * i + 2]) indices.push(k - 4, k - 3, k, k, k - 3, k + 1);
    }
    this.mesh.geometry.setIndex(indices);
    this.mesh.geometry.setAttribute('position', this.vertices.setUsage(THREE.DynamicDrawUsage));
    this.mesh.geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
    this.mesh.frustumCulled = false;
    this.mesh.material.forceSinglePass = true;
    this.mesh.visible = false;
  }

  update(dt: number, p: Vec3, active: boolean): void {
    if (!active && !this.mesh.visible) return;
    if (!this.mesh.visible) for (const v of this.history) v.copy(p);
    this.mesh.visible = true;
    const mat = this.mesh.material;
    mat.opacity = active ? 0.84 : Math.max(0, mat.opacity - dt * 5);
    this.mesh.visible = mat.opacity > 0;
    this.elapsed += dt;
    if (this.elapsed >= 0.016) {
      this.elapsed %= 0.016;
      for (let i = this.history.length - 1; i > 0; i--) this.history[i].copy(this.history[i - 1]);
    }
    this.history[0].copy(p);
    for (let i = 0; i < this.history.length; i++) {
      const v = this.history[i];
      const w = 1 - i / (this.history.length - 1),
        x = 0.19 + 0.18 * (1 - w),
        y = v.y + 0.09 + 0.24 * (1 - w);
      this.vertices.setXYZ(4 * i, v.x - x - 0.15 * w, y, v.z);
      this.vertices.setXYZ(4 * i + 1, v.x - x, y, v.z);
      this.vertices.setXYZ(4 * i + 2, v.x + x, y, v.z);
      this.vertices.setXYZ(4 * i + 3, v.x + x + 0.15 * w, y, v.z);
    }
    this.vertices.needsUpdate = true;
  }
}

export class BoostEffects {
  readonly root = new THREE.Group();
  private readonly trail = new StarPool(36);
  private readonly fountain = new StarPool(18, true);
  private readonly wake = new AuroraWake();
  private readonly halo = luminousRing();
  private readonly shock = luminousRing(true);
  private readonly surfaceUp = new THREE.Vector3();
  private age = 0;
  private clock = 0;
  private emission = 0;

  constructor() {
    this.root.add(this.halo, this.shock, this.trail.mesh, this.fountain.mesh, this.wake.mesh);
    this.root.traverse((obj) => {
      obj.userData.__excludeAO = true;
    });
    this.reset();
  }

  stomp(p: Vec3, normal: Vec3, streak: number): void {
    this.age = 0;
    this.shock.visible = true;
    this.surfaceUp.copy(normal).normalize();
    this.shock.position.copy(p).addScaledVector(this.surfaceUp, 0.08);
    this.shock.quaternion.setFromUnitVectors(up, this.surfaceUp).multiply(this.halo.quaternion);
    const power = 1 + 0.055 * Math.min(5, streak - 1);
    for (let i = 0; i < 18; i++) {
      const a = (i * Math.PI) / 9,
        speed = (2 + Math.random() * 3) * power;
      this.fountain.emit(
        p,
        0,
        Math.cos(a) * speed,
        (2.5 + Math.random() * 3) * power,
        Math.sin(a) * speed,
        0.4 + Math.random() * 0.24,
        0.45 * power,
      );
    }
  }

  update(dt: number, p: Vec3, active: boolean): void {
    this.clock += dt;
    this.wake.update(dt, p, active);
    this.halo.visible = active;
    if (active) {
      this.halo.position.copy(p);
      this.halo.position.y += 0.56 + 0.09 * Math.sin(this.clock * 9);
      this.halo.scale.setScalar(0.85 + 0.09 * Math.sin(this.clock * 12));
      this.halo.material.uniforms.strength.value = 0.58 + 0.17 * Math.cos(this.clock * 12);
      this.emission += dt * 74;
      while (this.emission >= 1) {
        this.emission--;
        const side = Math.random() < 0.5 ? -1 : 1;
        this.trail.emit(
          p,
          side * 0.24,
          side * Math.random() * 2,
          Math.random() * 2.6,
          -2,
          0.24 + Math.random() * 0.2,
          0.22 + Math.random() * 0.35,
        );
      }
    }
    if (this.shock.visible) {
      this.age += dt;
      const t = Math.min(1, this.age / 0.45);
      this.shock.scale.setScalar(0.5 + 3.7 * t * (2 - t));
      this.shock.material.uniforms.strength.value = 1 - t * t;
      this.shock.visible = t < 1;
    }
    this.trail.update(dt);
    this.fountain.update(dt, 10);
  }

  reset(): void {
    this.emission = this.clock = this.age = 0;
    this.halo.visible = this.shock.visible = this.wake.mesh.visible = false;
    this.fountain.reset();
    this.trail.reset();
  }

  dispose(): void {
    this.root.removeFromParent();
    this.fountain.dispose();
    this.trail.dispose();
    for (const mesh of [this.shock, this.halo, this.wake.mesh]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
}
