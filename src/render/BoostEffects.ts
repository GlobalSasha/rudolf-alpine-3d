import * as THREE from 'three';
import type { TrailId, Vec3 } from '../core/Contracts';

const up = new THREE.Vector3(0, 1, 0);
const gold = new THREE.Color(0xffbb27),
  ice = new THREE.Color(0x32f6ff);
const trailColors: Record<Exclude<TrailId, 'snow_classic'>, readonly THREE.Color[]> = {
  aurora: [0x33eacb, 0x36d897, 0x9b83e9].map((c) => new THREE.Color(c)),
  gold_stars: [0xffeaaa, 0xffc441, 0xfff4ce].map((c) => new THREE.Color(c)),
  candy_cane: [0xc7fff1, 0xbe304d, 0xc7fff1, 0xbe304d].map((c) => new THREE.Color(c)),
  frost_crystal: [0xe8faff, 0x88dcff, 0xc5efff].map((c) => new THREE.Color(c)),
  rainbow_comet: [0xff82c0, 0xffd66d, 0x8cf5cb, 0x82c9ff].map((c) => new THREE.Color(c)),
};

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
      tint: -1,
    }));
    this.mesh = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(),
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
        uniforms: { shape: { value: 0 } },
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
        uniform float shape;
        void main(){
          vec2 d = abs(vUv);
          float r = length(d);
          float rays = exp(-24. * min(d.x,d.y)) * (1.-smoothstep(.0,1.,r));
          float glow = exp(-5.*r) * (1.-smoothstep(.72,1.,r));
          float a = rays + .55 * glow;
          if (shape > .5) {
            float angle = atan(vUv.y, vUv.x);
            float n = shape < 1.5 ? 5. : 6.;
            float radius = shape < 1.5 ? .29 + .34*pow(.5+.5*cos(n*angle), 5.) : .39 + .09*cos(n*angle);
            float crystal = 1.-smoothstep(radius-.08,radius+.035,r);
            a = crystal * .72 + .37*glow + (shape > 1.5 ? .3*rays : 0.);
          }
          gl_FragColor = vec4(tint * 1.35 + glow*.45, a);
        }`,
      }),
      count,
    );
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < count; i++) this.mesh.setColorAt(i, goldenOnly || i % 4 ? gold : ice);
    this.mesh.instanceColor?.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.userData.__excludeAO = true;
    this.reset();
  }

  emit(p: Vec3, spread: number, vx: number, vy: number, vz: number, duration: number, size: number, tint = -1): void {
    const star = this.particles[this.cursor];
    this.cursor = (this.cursor + 1) % this.particles.length;
    star.pos.set(p.x + spread, p.y + 0.14, p.z);
    star.velocity.set(vx, vy, vz);
    star.life = star.duration = duration;
    star.size = size;
    star.tint = tint;
  }

  update(dt: number, gravity = 0): void {
    let count = 0;
    for (let i = 0; i < this.particles.length; i++) {
      const star = this.particles[i];
      if (star.life <= 0 || (star.life -= dt) <= 0) continue;
      star.velocity.y -= gravity * dt;
      star.pos.addScaledVector(star.velocity, dt);
      const size = star.size * Math.sqrt(star.life / star.duration);
      this.mesh.setMatrixAt(count, this.matrix.makeScale(size, size, size).setPosition(star.pos));
      if (star.tint >= 0) this.mesh.setColorAt(count, this.palette![star.tint]);
      count++;
    }
    this.mesh.count = count;
    this.mesh.visible = count > 0;
    if (count) this.mesh.instanceMatrix.needsUpdate = true;
    if (count && this.palette && this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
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

  private palette?: readonly THREE.Color[];

  setPalette(colors: readonly THREE.Color[], shape = 0): void {
    this.palette = colors;
    this.mesh.material.uniforms.shape.value = shape;
  }

  /** Recolor the alternating default sparks; useful for a ghost's own palette. */
  setColors(primary: number, accent: number): void {
    const a = new THREE.Color(primary), b = new THREE.Color(accent);
    for (let i = 0; i < this.particles.length; i++) this.mesh.setColorAt(i, i % 4 ? a : b);
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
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
    this.mesh.userData.__excludeAO = true;
  }

  reset(): void {
    this.elapsed = 0;
    this.mesh.visible = false;
  }

  setStyle(style: TrailId): void {
    const palette = style === 'snow_classic' ? [gold, ice] : trailColors[style];
    const attribute = this.mesh.geometry.getAttribute('color') as THREE.BufferAttribute;
    for (let i = 0; i < this.history.length; i++) {
      const t = i / (this.history.length - 1);
      const scaled = t * (palette.length - 1);
      const lo = Math.floor(scaled), hi = Math.min(palette.length - 1, lo + 1);
      const blend = style === 'candy_cane' ? (Math.sin(i * 2.5) > 0 ? 1 : 0) : scaled - lo;
      const a = style === 'candy_cane' ? palette[0] : palette[lo];
      const b = style === 'candy_cane' ? palette[1] : palette[hi];
      for (let j = 0; j < 4; j++) {
        const k = 4 * i + j;
        attribute.setXYZW(k,
          a.r + (b.r - a.r) * blend,
          a.g + (b.g - a.g) * blend,
          a.b + (b.b - a.b) * blend,
          (1 - t) * (j === 1 || j === 2 ? 1 : style === 'snow_classic' ? 0.15 : 0));
      }
    }
    attribute.needsUpdate = true;
    this.mesh.visible = false;
  }

  update(dt: number, p: Vec3, active: boolean, custom = false, boosted = false): void {
    if (!active && !this.mesh.visible) return;
    if (!this.mesh.visible) for (let i = 0; i < this.history.length; i++) this.history[i].copy(p);
    this.mesh.visible = true;
    const mat = this.mesh.material;
    mat.opacity = active ? (custom ? (boosted ? .9 : .55) : .84) : Math.max(0, mat.opacity - dt * 5);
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
        x = (0.19 + 0.18 * (1 - w)) * (custom ? 1.16 : 1),
        y = v.y + 0.09 + 0.24 * (1 - w);
      this.vertices.setXYZ(4 * i, v.x - x - 0.15 * w, y, v.z);
      this.vertices.setXYZ(4 * i + 1, v.x - x, y, v.z);
      this.vertices.setXYZ(4 * i + 2, v.x + x, y, v.z);
      this.vertices.setXYZ(4 * i + 3, v.x + x + 0.15 * w, y, v.z);
    }
    this.vertices.needsUpdate = true;
  }
}

function shieldSphere(): THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial> {
  return new THREE.Mesh(
    new THREE.SphereGeometry(1.26, 32, 20),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
      uniforms: { pulse: { value: 0 } },
      vertexShader: `
        varying vec3 vNormal;
        varying vec3 vEye;
        void main() {
          vec4 view = modelViewMatrix * vec4(position, 1.);
          vNormal = normalize(normalMatrix * normal);
          vEye = normalize(-view.xyz);
          gl_Position = projectionMatrix * view;
        }`,
      fragmentShader: `
        varying vec3 vNormal;
        varying vec3 vEye;
        uniform float pulse;
        void main() {
          float fresnel = clamp(1. - abs(dot(normalize(vNormal), normalize(vEye))), 0., 1.);
          float rim = pow(fresnel, 2.4);
          float glint = pow(fresnel, 6.);
          float alpha = (.035 + .28*rim + .14*glint) * pulse;
          gl_FragColor = vec4(mix(vec3(.26,.66,.82), vec3(.79,.96,1.), glint), alpha);
          #include <colorspace_fragment>
        }`,
    }),
  );
}

function goldenMagnet(): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2.4, 2.4),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
      uniforms: { pulse: { value: 0 } },
      vertexShader: `varying vec2 vUv; void main(){vUv=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `
        varying vec2 vUv;
        uniform float pulse;
        void main(){
          float a=atan(vUv.y,vUv.x);
          float r=length(vUv);
          float d=abs(r-(.72+.025*sin(6.*a)));
          float core=exp(-85.*d*d);
          float bloom=exp(-15.*d);
          float alpha=(.27*core+.13*bloom)*pulse;
          gl_FragColor=vec4(mix(vec3(.87,.41,.07),vec3(1.,.84,.39),.5+.5*cos(3.*a)),alpha);
          #include <colorspace_fragment>
        }`,
    }),
  );
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

function iceBurstRing(): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2.4, 2.4),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
      uniforms: { strength: { value: 0 } },
      vertexShader: `varying vec2 vUv; void main(){vUv=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `
        varying vec2 vUv;
        uniform float strength;
        void main(){
          float d=abs(length(vUv)-.76);
          float alpha=(.42*exp(-90.*d*d)+.18*exp(-14.*d))*strength;
          gl_FragColor=vec4(.55,.86,1.,alpha);
          #include <colorspace_fragment>
        }`,
    }),
  );
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

export interface BoostEffectOptions {
  /** m/s */
  speed?: number;
  shieldActive?: boolean;
  magnetActive?: boolean;
}

export class BoostEffects {
  readonly root = new THREE.Group();
  private readonly trail = new StarPool(36);
  private readonly fountain = new StarPool(18, true);
  private readonly customTrail = new StarPool(72);
  private readonly shieldShards = new StarPool(24);
  private readonly wake = new AuroraWake();
  private readonly halo = luminousRing();
  private readonly shock = luminousRing(true);
  private readonly shield = shieldSphere();
  private readonly magnet = goldenMagnet();
  private readonly shieldBurst = iceBurstRing();
  private readonly surfaceUp = new THREE.Vector3();
  private readonly shatterOrigin = new THREE.Vector3();
  private age = 0;
  private clock = 0;
  private emission = 0;
  private burstAge = 0;
  private customEmission = 0;
  private customTint = 0;
  private trailStyle: TrailId = 'snow_classic';

  constructor() {
    this.shieldShards.setPalette([new THREE.Color(0xe8faff), new THREE.Color(0x82d6ff)], 2);
    this.root.add(this.halo, this.shock, this.trail.mesh, this.fountain.mesh, this.wake.mesh,
      this.customTrail.mesh, this.shieldShards.mesh, this.shield, this.magnet, this.shieldBurst);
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

  setTrailStyle(trailId: TrailId): void {
    if (this.trailStyle === trailId) return;
    this.trailStyle = trailId;
    this.wake.setStyle(trailId);
    this.customEmission = this.customTint = 0;
    this.customTrail.reset();
    if (trailId !== 'snow_classic') {
      this.customTrail.setPalette(trailColors[trailId], trailId === 'gold_stars' ? 1 : trailId === 'frost_crystal' ? 2 : 0);
    }
  }

  getTrailStyle(): TrailId {
    return this.trailStyle;
  }

  /** A burst of sparks where the shield broke. */
  shatterShield(pos: Vec3): void {
    this.shield.visible = false;
    this.burstAge = 0;
    this.shieldBurst.visible = true;
    this.shieldBurst.position.set(pos.x, pos.y + 1.04, pos.z);
    this.shatterOrigin.set(pos.x, pos.y + .9, pos.z);
    for (let i = 0; i < 24; i++) {
      const a = (i * Math.PI * 2) / 24;
      const spread = 3.2 + Math.random() * 2;
      this.shieldShards.emit(
        this.shatterOrigin,
        0, Math.cos(a) * spread, (Math.random() - .28) * 4,
        Math.sin(a) * spread, 0.34 + Math.random() * 0.26,
        0.21 + Math.random() * 0.22, i % 2,
      );
    }
  }

  /** Advance the boost, equipped trail, shield, and magnet. */
  update(dt: number, p: Vec3, active: boolean, options?: BoostEffectOptions): void {
    this.clock += dt;
    const classic = this.trailStyle === 'snow_classic';
    const customMoving = !classic && (active || (options?.speed ?? 0) > 9);
    this.wake.update(dt, p, classic ? active : customMoving, !classic, active);
    this.halo.visible = classic && active;
    if (classic && active) {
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
    if (customMoving) {
      const colors = trailColors[this.trailStyle as Exclude<TrailId, 'snow_classic'>];
      this.customEmission += dt * (active ? 75 : 30);
      while (this.customEmission >= 1) {
        this.customEmission--;
        const side = this.customTint % 2 ? -1 : 1;
        const tint = this.customTint++ % colors.length;
        this.customTrail.emit(p, side * (0.18 + Math.random() * .18),
          side * Math.random() * 1.25, 0.3 + Math.random() * 1.5,
          -1.6 - Math.random() * 1.3, active ? .52 : .38,
          (active ? .4 : .26) + Math.random() * .17, tint);
      }
    } else this.customEmission = 0;
    this.shield.visible = options?.shieldActive === true;
    if (this.shield.visible) {
      this.shield.position.set(p.x, p.y + 1.04, p.z);
      const breathe = .96 + .025 * Math.sin(this.clock * 3.2);
      this.shield.scale.setScalar(breathe);
      this.shield.material.uniforms.pulse.value = .84 + .12 * Math.sin(this.clock * 3.2);
    }
    this.magnet.visible = options?.magnetActive === true;
    if (this.magnet.visible) {
      this.magnet.position.set(p.x, p.y + .35, p.z);
      this.magnet.rotation.z = this.clock * 1.8;
      this.magnet.material.uniforms.pulse.value = .79 + .18 * Math.sin(this.clock * 4.5);
    }
    if (this.shieldBurst.visible) {
      this.burstAge += dt;
      const t = Math.min(1, this.burstAge / .32);
      this.shieldBurst.scale.setScalar(.42 + 1.5 * t);
      this.shieldBurst.material.uniforms.strength.value = (1 - t) * (1 - t);
      this.shieldBurst.visible = t < 1;
    }
    if (this.shock.visible) {
      this.age += dt;
      const t = Math.min(1, this.age / 0.45);
      this.shock.scale.setScalar(0.5 + 3.7 * t * (2 - t));
      this.shock.material.uniforms.strength.value = 1 - t * t;
      this.shock.visible = t < 1;
    }
    this.trail.update(dt);
    this.customTrail.update(dt);
    this.shieldShards.update(dt, 7);
    this.fountain.update(dt, 10);
  }

  reset(): void {
    this.emission = this.customEmission = this.clock = this.age = this.burstAge = this.customTint = 0;
    this.wake.reset();
    this.halo.visible = this.shock.visible = false;
    this.shield.visible = this.magnet.visible = this.shieldBurst.visible = false;
    this.fountain.reset();
    this.trail.reset();
    this.customTrail.reset();
    this.shieldShards.reset();
  }

  dispose(): void {
    this.root.removeFromParent();
    this.fountain.dispose();
    this.trail.dispose();
    this.customTrail.dispose();
    this.shieldShards.dispose();
    for (const mesh of [this.shock, this.halo, this.wake.mesh, this.shield, this.magnet, this.shieldBurst]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
}
