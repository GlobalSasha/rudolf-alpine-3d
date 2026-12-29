import * as THREE from 'three';
import type { GearType, RiderState, SnowType, Vec3, WeatherState } from '../core/Contracts';

// ============================================================================
// Procedural feathery alpine snow-cloud sprite texture (128x128, soft wisps)
// ============================================================================

function createSnowCloudTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const img = ctx.createImageData(size, size);
    const data = img.data;

    // Deterministic value noise for organic billowy powder puffs
    const hash = (ix: number, iy: number): number => {
      const n = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453;
      return n - Math.floor(n);
    };
    const noise = (x: number, y: number): number => {
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      const fx = x - ix;
      const fy = y - iy;
      const ux = fx * fx * (3 - 2 * fx);
      const uy = fy * fy * (3 - 2 * fy);
      const a = hash(ix, iy);
      const b = hash(ix + 1, iy);
      const c = hash(ix, iy + 1);
      const d = hash(ix + 1, iy + 1);
      return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
    };
    const fbm = (x: number, y: number): number =>
      noise(x, y) * 0.55 + noise(x * 2.1 + 7.3, y * 2.1 - 4.1) * 0.30 + noise(x * 4.3 - 2.7, y * 4.3 + 9.2) * 0.15;

    for (let y = 0; y < size; y++) {
      const ny = (y / (size - 1)) * 2 - 1;
      for (let x = 0; x < size; x++) {
        const nx = (x / (size - 1)) * 2 - 1;
        const r = Math.hypot(nx, ny);
        const cloudNoise = fbm(nx * 2.4 + 4.0, ny * 2.4 + 4.0);

        // Soft multi-lobe cloud silhouette with completely feathered zero-alpha border
        const warpedR = r + (cloudNoise - 0.5) * 0.34;
        const radial = THREE.MathUtils.clamp(1.0 - warpedR, 0, 1);
        const alpha = Math.pow(radial, 1.55) * (0.72 + cloudNoise * 0.38);

        // Internal fluffy density shading stored in RGB
        const density = THREE.MathUtils.clamp(0.84 + cloudNoise * 0.16, 0, 1);
        const idx = (y * size + x) * 4;
        data[idx] = Math.round(density * 255);
        data[idx + 1] = Math.round(density * 255);
        data[idx + 2] = Math.round(density * 255);
        data[idx + 3] = Math.round(THREE.MathUtils.clamp(alpha, 0, 1) * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// ============================================================================
// Layer A & C: Sun-lit Volumetric Powder Plume & Spindrift Mist (900 sprites)
// ============================================================================

const PLUME_VERT = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
attribute float aRot;
attribute float aDensity;

uniform float uPixelRatio;

varying float vAlpha;
varying float vRot;
varying float vDensity;
varying vec3 vWorldPos;

void main() {
  vAlpha = aAlpha;
  vRot = aRot;
  vDensity = aDensity;

  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vec4 mvPos = viewMatrix * wp;

  if (aAlpha <= 0.004 || mvPos.z > -0.2) {
    gl_PointSize = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  float dist = max(-mvPos.z, 0.5);
  gl_PointSize = clamp((aSize * uPixelRatio * 420.0) / dist, 2.0, 190.0);
  gl_Position = projectionMatrix * mvPos;
}
`;

const PLUME_FRAG = /* glsl */ `
uniform sampler2D uCloudMap;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uShadowColor;
uniform float uSunIntensity;

varying float vAlpha;
varying float vRot;
varying float vDensity;
varying vec3 vWorldPos;

void main() {
  if (vAlpha <= 0.004) discard;

  // Rotate sprite UV per particle so billowing puffs look organic and unique
  vec2 centered = gl_PointCoord - 0.5;
  float c = cos(vRot);
  float s = sin(vRot);
  vec2 rotUV = vec2(centered.x * c - centered.y * s, centered.x * s + centered.y * c) + 0.5;

  vec4 tex = texture2D(uCloudMap, rotUV);
  float alpha = tex.a * vAlpha;
  if (alpha <= 0.008) discard;

  // Pseudo-3D spherical cloud shading: warm sunlit top-side vs cool alpine glacier-blue underside
  vec2 sp = centered * 2.0;
  float r2 = dot(sp, sp);
  float nz = sqrt(max(0.0, 1.0 - min(r2, 1.0)));
  // Note: gl_PointCoord.y grows downward, so -sp.y points UP toward the sky/sun
  vec3 pseudoN = normalize(vec3(sp.x, -sp.y, nz));
  vec3 sunView = normalize((viewMatrix * vec4(normalize(uSunDir), 0.0)).xyz);

  float sunWrap = clamp(dot(pseudoN, sunView) * 0.5 + 0.55, 0.0, 1.0);
  float topGrad = clamp(0.55 - centered.y * 0.9, 0.0, 1.0);
  float litFactor = clamp(mix(topGrad, sunWrap, 0.65), 0.0, 1.0);

  // Subtle sunlit backlit silver rim when viewing through spray toward the sun
  vec3 viewDir = normalize(vWorldPos - cameraPosition);
  float forwardScatter = pow(max(dot(viewDir, normalize(uSunDir)), 0.0), 3.0) * 0.25 * uSunIntensity;

  vec3 warmLit = mix(vec3(0.95, 0.98, 1.0), uSunColor * 1.08, 0.26) * (0.88 + 0.22 * uSunIntensity);
  vec3 coolUnder = mix(uShadowColor, vec3(0.62, 0.77, 0.96), 0.55);
  vec3 cloudCol = mix(coolUnder, warmLit, smoothstep(0.15, 0.88, litFactor));

  // Dense core spray has slightly richer blue shadow contrast; fine spindrift mist is airy & bright
  cloudCol = mix(warmLit * 0.96, cloudCol, 0.6 + 0.4 * vDensity);
  cloudCol *= (0.90 + 0.14 * tex.r) + forwardScatter;

  // Colours above are picked as seen on screen. Go through linear light so that the direct phone path and the
  // desktop HDR pipeline show the same blue-shaded puff instead of a white one lost against the snow.
  gl_FragColor = vec4(pow(cloudCol, vec3(2.2)) * 1.12, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

interface PlumeParticle {
  active: boolean;
  age: number;
  life: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  startSize: number;
  endSize: number;
  peakAlpha: number;
  rot: number;
  rotSpeed: number;
  drag: number;
  gravityScale: number;
  density: number;
  // Aerodynamic vortex curl parameters for dramatic swirling high-speed carving plumes
  vortexStrength: number;
  vortexAxisX: number;
  vortexAxisZ: number;
  vortexPhase: number;
  vortexSign: number;
}

interface ChipParticle {
  active: boolean;
  age: number;
  life: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  scale: number;
  rot: THREE.Vector3;
  rotSpeed: THREE.Vector3;
  icy: boolean;
}

const MAX_PLUMES = 1600;
const MAX_CHIPS = 420;

/**
 * How each snow leaves the edge: powder billows up in big slow puffs, groomed snow throws a flat fast sheet of
 * crystals, ice only sheds fine glitter. Big puffs come in smaller numbers, so none costs a phone more fill.
 */
const SPRAY: Record<SnowType, {
  drive: number; plumes: number; chips: number; out: number; up: number;
  size: number; swell: number; life: number; alpha: number; chip: number; icy: number;
}> = {
  packed: {
    drive: 1.1, plumes: 1, chips: 1.8, out: 1.15, up: 0.9, size: 1, swell: 0.75, life: 0.9, alpha: 1.5, chip: 0.5, icy: 0.5,
  },
  powder: {
    drive: 1.35, plumes: 0.75, chips: 0.5, out: 0.95, up: 1.5, size: 1.45, swell: 1.1, life: 1.3, alpha: 1.1, chip: 0.75, icy: 0,
  },
  ice: {
    drive: 0.8, plumes: 0.35, chips: 2.4, out: 1.35, up: 0.7, size: 0.6, swell: 0.7, life: 0.65, alpha: 0.9, chip: 0.32, icy: 1,
  },
};

/** Spray at full force, 0..2.2, from the harder of three things: an edge at speed, a skid or the brakes. */
export function sprayPower(r: Pick<RiderState, 'speed' | 'edgeAngle' | 'lateralSkid' | 'brake' | 'grinding'>, snow: SnowType): number {
  const pace = THREE.MathUtils.clamp(r.speed / 18, 0.15, 1.55);
  const drive = Math.max(
    Math.abs(r.edgeAngle) * pace * 0.95,
    r.grinding ? 0.68 : Math.abs(r.lateralSkid) / 4.8,
    r.brake * pace * 1.65,
  );
  return THREE.MathUtils.clamp(drive * SPRAY[snow].drive, 0, 2.2);
}

export class SnowSpraySystem {
  public readonly group: THREE.Group;
  public readonly mesh: THREE.Points; // exposed for compatibility

  private readonly plumes: PlumeParticle[] = [];
  private readonly plumePositions: Float32Array;
  private readonly plumeSizes: Float32Array;
  private readonly plumeAlphas: Float32Array;
  private readonly plumeRots: Float32Array;
  private readonly plumeDensities: Float32Array;
  private readonly plumeGeo: THREE.BufferGeometry;
  private readonly plumeMat: THREE.ShaderMaterial;
  private readonly cloudTex: THREE.CanvasTexture;
  private plumeCursor = 0;

  private readonly chips: ChipParticle[] = [];
  private readonly chipMesh: THREE.InstancedMesh;
  private readonly chipDummy = new THREE.Object3D();
  private readonly chipColor = new THREE.Color();
  private chipCursor = 0;

  private readonly tmpWind = new THREE.Vector3();
  private readonly tmpSunColor = new THREE.Color(0xfff4df);
  private readonly tmpShadowColor = new THREE.Color(0x6e95c4);
  private prevEdgeAngle = 0;
  private prevEdgeValid = false;

  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'SnowSprayVFXGroup';

    // --- Layer A & C: Sun-lit Volumetric Powder Plumes ---
    this.cloudTex = createSnowCloudTexture();
    this.plumePositions = new Float32Array(MAX_PLUMES * 3);
    this.plumeSizes = new Float32Array(MAX_PLUMES);
    this.plumeAlphas = new Float32Array(MAX_PLUMES);
    this.plumeRots = new Float32Array(MAX_PLUMES);
    this.plumeDensities = new Float32Array(MAX_PLUMES);

    for (let i = 0; i < MAX_PLUMES; i++) {
      this.plumes.push({
        active: false,
        age: 0,
        life: 0.7,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        startSize: 0.35,
        endSize: 1.5,
        peakAlpha: 0.65,
        rot: 0,
        rotSpeed: 0,
        drag: 2.6,
        gravityScale: 0.55,
        density: 0.8,
        vortexStrength: 0,
        vortexAxisX: 0,
        vortexAxisZ: 1,
        vortexPhase: 0,
        vortexSign: 1,
      });
    }

    this.plumeGeo = new THREE.BufferGeometry();
    this.plumeGeo.setAttribute('position', new THREE.BufferAttribute(this.plumePositions, 3));
    this.plumeGeo.setAttribute('aSize', new THREE.BufferAttribute(this.plumeSizes, 1));
    this.plumeGeo.setAttribute('aAlpha', new THREE.BufferAttribute(this.plumeAlphas, 1));
    this.plumeGeo.setAttribute('aRot', new THREE.BufferAttribute(this.plumeRots, 1));
    this.plumeGeo.setAttribute('aDensity', new THREE.BufferAttribute(this.plumeDensities, 1));

    this.plumeMat = new THREE.ShaderMaterial({
      uniforms: {
        uCloudMap: { value: this.cloudTex },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.5) },
        uSunDir: { value: new THREE.Vector3(0.76, 0.44, 0.48).normalize() },
        uSunColor: { value: this.tmpSunColor.clone() },
        uShadowColor: { value: this.tmpShadowColor.clone() },
        uSunIntensity: { value: 1.0 },
      },
      vertexShader: PLUME_VERT,
      fragmentShader: PLUME_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    this.mesh = new THREE.Points(this.plumeGeo, this.plumeMat);
    this.mesh.name = 'SnowPowderPlumes';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 14;
    this.group.add(this.mesh);

    // --- Layer B: Ballistic Faceted Snow Clumps & Sparkling Ice Chips ---
    const chipGeo = new THREE.DodecahedronGeometry(0.065, 0);
    // Lit from within, or the shaded side of a crystal reads as a pebble against the snow
    const chipMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xa9cdf5,
      emissiveIntensity: 0.5,
      roughness: 0.3,
      metalness: 0.05,
    });
    this.chipMesh = new THREE.InstancedMesh(chipGeo, chipMat, MAX_CHIPS);
    this.chipMesh.name = 'SnowIceChips';
    this.chipMesh.frustumCulled = false;
    this.chipMesh.castShadow = false;
    this.chipMesh.receiveShadow = true;

    const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < MAX_CHIPS; i++) {
      this.chips.push({
        active: false,
        age: 0,
        life: 0.55,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        scale: 1,
        rot: new THREE.Vector3(),
        rotSpeed: new THREE.Vector3(),
        icy: false,
      });
      this.chipMesh.setMatrixAt(i, zeroMat);
      this.chipMesh.setColorAt(i, this.chipColor.setHex(0xf4f9ff));
    }
    this.chipMesh.instanceMatrix.needsUpdate = true;
    if (this.chipMesh.instanceColor) this.chipMesh.instanceColor.needsUpdate = true;
    this.group.add(this.chipMesh);
  }

  private spawnPlume(
    px: number,
    py: number,
    pz: number,
    vx: number,
    vy: number,
    vz: number,
    startSize: number,
    endSize: number,
    life: number,
    peakAlpha: number,
    drag: number,
    gravityScale: number,
    density: number,
    vortexStrength = 0,
    vortexAxisX = 0,
    vortexAxisZ = 1,
    vortexSign = 1,
  ): void {
    const p = this.plumes[this.plumeCursor];
    this.plumeCursor = (this.plumeCursor + 1) % MAX_PLUMES;
    p.active = true;
    p.age = 0;
    p.life = life;
    p.pos.set(px, py, pz);
    p.vel.set(vx, vy, vz);
    p.startSize = startSize;
    p.endSize = endSize;
    p.peakAlpha = peakAlpha;
    p.rot = Math.random() * Math.PI * 2;
    p.rotSpeed = (Math.random() - 0.5) * (2.6 + vortexStrength * 1.4);
    p.drag = drag;
    p.gravityScale = gravityScale;
    p.density = density;
    p.vortexStrength = vortexStrength;
    p.vortexAxisX = vortexAxisX;
    p.vortexAxisZ = vortexAxisZ;
    p.vortexPhase = Math.random() * Math.PI * 2;
    p.vortexSign = vortexSign;
  }

  private spawnChip(
    px: number,
    py: number,
    pz: number,
    vx: number,
    vy: number,
    vz: number,
    scale: number,
    life: number,
    icy: boolean,
  ): void {
    const idx = this.chipCursor;
    const c = this.chips[idx];
    this.chipCursor = (this.chipCursor + 1) % MAX_CHIPS;
    c.active = true;
    c.age = 0;
    c.life = life;
    c.pos.set(px, py, pz);
    c.vel.set(vx, vy, vz);
    c.scale = scale;
    c.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    c.rotSpeed.set((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14);
    c.icy = icy;

    this.chipColor.setHex(icy ? 0xd2ecff : 0xf7fbff);
    this.chipMesh.setColorAt(idx, this.chipColor);
    if (this.chipMesh.instanceColor) this.chipMesh.instanceColor.needsUpdate = true;
  }

  /**
   * Emits physically accurate directional carve rooster-tails, braking snow walls,
   * sparkling ice chips, and high-speed powder tail spindrift off the exact carving edge.
   */
  public emitCarveAndWake(rider: RiderState, dt: number): void {
    const speed = rider.speed;
    if (speed < 1.8) return;

    const h = rider.heading;
    const n = rider.surfaceNormal;
    // right = normal x heading (matches RiderPhysics rightOf! Points +X when heading=+Z, normal=+Y)
    const rx0 = n.y * h.z - n.z * h.y;
    const ry0 = n.z * h.x - n.x * h.z;
    const rz0 = n.x * h.y - n.y * h.x;
    const rLen = Math.hypot(rx0, ry0, rz0) || 1;
    const rightX = rx0 / rLen;
    const rightY = ry0 / rLen;
    const rightZ = rz0 / rLen;

    const absSkid = Math.abs(rider.lateralSkid);
    const absEdge = Math.abs(rider.edgeAngle);
    const snow = rider.offPiste ? 'powder' : rider.snowType;
    const look = SPRAY[snow];
    const isPowder = snow === 'powder';
    const isBoard = rider.gear === 'snowboard';
    const isSled = rider.gear === 'sled';
    const isSaucer = rider.gear === 'saucer';
    const edgeDelta = this.prevEdgeValid && dt > 1e-4 ? Math.max(0, absEdge - Math.abs(this.prevEdgeAngle)) : 0;
    const edgeSignFlip = this.prevEdgeValid && this.prevEdgeAngle * rider.edgeAngle < 0 && absEdge > 0.12;
    const edgeBite = THREE.MathUtils.clamp((edgeDelta / Math.max(dt, 0.008)) / 3.2 + (edgeSignFlip ? 0.35 : 0), 0, 1.35);
    this.prevEdgeAngle = rider.edgeAngle;
    this.prevEdgeValid = true;
    const highSpeedCarve = THREE.MathUtils.clamp((speed - 8.5) / 14.0, 0, 1.35) * THREE.MathUtils.clamp(absEdge * 1.45 + absSkid / 5.5, 0, 1.45);
    const carveFlow = THREE.MathUtils.clamp(rider.carveFlow ?? 0, 0, 1);
    const quietFlatSwitch = !isSaucer && absEdge < 0.14 && absSkid < 0.75 && rider.brake < 0.15;
    const phaseScale = quietFlatSwitch ? 0.28 : (1 + edgeBite * 0.65 + carveFlow * 0.35);

    // Determine true outward spray direction (opposite to turn lean / along lateral snow push)
    let spraySign: number;
    if (absSkid > 0.65) {
      spraySign = rider.lateralSkid >= 0 ? 1 : -1;
    } else if (absEdge > 0.08) {
      // Carving toward +X (edgeAngle > 0) pushes snow outward toward -X (spraySign = -1)
      spraySign = rider.edgeAngle > 0 ? -1 : 1;
    } else {
      spraySign = isBoard ? -1 : 1;
    }

    const intensity = sprayPower(rider, snow);

    // 1. Directional Edge Carve Plume & Rolling Aerodynamic Snow Vortex (вихрь при закантовке!)
    if (intensity > 0.14) {
      const rate = (isBoard ? 245 : isSaucer ? 210 : isSled ? 195 : 215) * look.plumes * intensity * (1 + highSpeedCarve * 0.45) * phaseScale;
      const fCount = rate * dt;
      let count = Math.floor(fCount);
      if (Math.random() < fCount - count) count++;
      count = Math.min(count, 36);

      for (let i = 0; i < count; i++) {
        // Spawn directly along the biting edge / runners / spinning saucer rim!
        let edgeOffsetX: number;
        let alongEdge: number;
        if (isBoard) {
          alongEdge = (Math.random() - 0.52) * 1.25;
          edgeOffsetX = spraySign * 0.14;
        } else if (isSled) {
          const runnerSide = i % 2 === 0 ? -0.24 : 0.24;
          edgeOffsetX = runnerSide + spraySign * 0.05;
          alongEdge = -0.62 + Math.random() * 0.96;
        } else if (isSaucer) {
          const rimAng = Math.random() * Math.PI * 2;
          edgeOffsetX = Math.cos(rimAng) * 0.36;
          alongEdge = Math.sin(rimAng) * 0.36;
        } else {
          // Bias 78% of the snow fan onto the loaded outside ski during active carving
          const useOutside = absEdge > 0.16 ? Math.random() < 0.78 : (i % 2 === 0);
          const skiSide = absEdge > 0.16 ? (useOutside ? spraySign * 0.145 : -spraySign * 0.145) : (useOutside ? -0.145 : 0.145);
          edgeOffsetX = skiSide + spraySign * 0.045;
          alongEdge = -0.58 + Math.random() * 0.92;
        }

        const px = rider.position.x + rightX * edgeOffsetX + h.x * alongEdge + n.x * 0.07;
        const py = rider.position.y + rightY * edgeOffsetX + h.y * alongEdge + n.y * 0.07;
        const pz = rider.position.z + rightZ * edgeOffsetX + h.z * alongEdge + n.z * 0.07;

        // Fan-shaped high-speed rooster-tail sheet + billowing vortex curl back behind the carving arc!
        const speedBoost = 1.0 + highSpeedCarve * 0.55;
        const curtainFocus = 1.0 + carveFlow * 0.22 + edgeBite * 0.15;
        // One draw decides both throw and loft, which lines the puffs up into a sheet from the edge to its crest
        const reach = Math.random() ** (0.8 - carveFlow * 0.14);
        const fanOut = (0.9 + reach * 6.2) * Math.min(1.9, 0.55 + intensity * 0.72) * speedBoost * curtainFocus * look.out * spraySign;
        const fanUp = (0.7 + reach * 4.1 + Math.random() * (0.8 - carveFlow * 0.3)) * Math.min(1.9, 0.55 + intensity * 0.72) * speedBoost * look.up;
        const carryFwd = speed * (0.3 + Math.random() * 0.32);

        const spreadJitter = 0.95 - carveFlow * 0.32;
        const vx = rightX * fanOut + n.x * fanUp + h.x * carryFwd + (Math.random() - 0.5) * spreadJitter;
        const vy = rightY * fanOut + n.y * fanUp + h.y * carryFwd + (Math.random() - 0.15) * 0.65;
        const vz = rightZ * fanOut + n.z * fanUp + h.z * carryFwd + (Math.random() - 0.5) * spreadJitter;

        const isDenseCore = Math.random() < 0.52;
        const startSize = (isDenseCore ? 0.26 : 0.38) * (0.78 + Math.random() * 0.58) * look.size;
        const endSize = startSize * (2.8 + Math.random() * 2.4 + highSpeedCarve * 1.4) * look.swell;
        const life = (0.56 + Math.random() * 0.64 + highSpeedCarve * 0.28) * look.life;
        const peakAlpha = THREE.MathUtils.clamp((isDenseCore ? 0.60 : 0.38) * (0.68 + intensity * 0.36) * look.alpha, 0.20, 0.95);
        const vortexStr = highSpeedCarve > 0.18 ? (1.4 + Math.random() * 2.4) * Math.min(1.6, highSpeedCarve) : 0.35;

        this.spawnPlume(
          px, py, pz,
          vx, vy, vz,
          startSize, endSize, life, peakAlpha,
          isDenseCore ? 2.15 : 2.95,
          isDenseCore ? 0.52 : 0.20,
          isDenseCore ? 0.92 : 0.38,
          vortexStr,
          h.x,
          h.z,
          spraySign,
        );
      }

      // 2. Ballistic Sparkling Ice Chips & Snow Clumps off the steel edge!
      const chipRate = 72 * look.chips * intensity * (1 + highSpeedCarve * 0.45) * phaseScale;
      const cFloat = chipRate * dt;
      let cCount = Math.floor(cFloat);
      if (Math.random() < cFloat - cCount) cCount++;
      cCount = Math.min(cCount, 12);

      for (let i = 0; i < cCount; i++) {
        const along = (Math.random() - 0.55) * (isBoard ? 1.1 : 0.85);
        const useOutside = absEdge > 0.16 ? Math.random() < 0.78 : (i % 2 === 0);
        const lat = isBoard
          ? spraySign * 0.13
          : (absEdge > 0.16 ? (useOutside ? spraySign * 0.145 : -spraySign * 0.145) : (useOutside ? -0.145 : 0.145)) + spraySign * 0.05;
        const px = rider.position.x + rightX * lat + h.x * along + n.x * 0.08;
        const py = rider.position.y + rightY * lat + h.y * along + n.y * 0.08;
        const pz = rider.position.z + rightZ * lat + h.z * along + n.z * 0.08;

        const outSpd = (3.2 + Math.random() * 5.2) * Math.min(1.6, 0.6 + intensity * 0.65) * look.out * spraySign;
        const upSpd = (2.4 + Math.random() * 3.8) * Math.min(1.5, 0.6 + intensity * 0.55) * look.up;
        const fwdSpd = speed * (0.28 + Math.random() * 0.24);

        this.spawnChip(
          px, py, pz,
          rightX * outSpd + n.x * upSpd + h.x * fwdSpd + (Math.random() - 0.5) * 1.1,
          rightY * outSpd + n.y * upSpd + h.y * fwdSpd,
          rightZ * outSpd + n.z * upSpd + h.z * fwdSpd + (Math.random() - 0.5) * 1.1,
          (0.55 + Math.random() * 0.95) * look.chip,
          0.42 + Math.random() * 0.42,
          Math.random() < look.icy,
        );
      }
    }

    // 3. High-Speed Counter-Rotating Wake Vortices (twin swirling spindrift ribbons trailing behind rider!)
    if (speed > 6.5) {
      const wakeDrive = THREE.MathUtils.clamp((speed - 6.5) / 16.0, 0.12, 1.65) * (isPowder ? 1.85 : 1.0);
      const wFloat = (68 + highSpeedCarve * 45) * wakeDrive * dt;
      let wCount = Math.floor(wFloat);
      if (Math.random() < wFloat - wCount) wCount++;
      wCount = Math.min(wCount, 10);

      for (let i = 0; i < wCount; i++) {
        const wakeSide = i % 2 === 0 ? -1 : 1;
        const tailSide = wakeSide * (isBoard ? 0.24 : isSled ? 0.30 : 0.22);
        const tailBack = -0.72 - Math.random() * 0.32;
        const px = rider.position.x + rightX * tailSide + h.x * tailBack + n.x * 0.14;
        const py = rider.position.y + rightY * tailSide + h.y * tailBack + n.y * 0.14;
        const pz = rider.position.z + rightZ * tailSide + h.z * tailBack + n.z * 0.14;

        const up = (0.85 + Math.random() * 1.85) * wakeDrive;
        const sideSpread = wakeSide * (0.75 + Math.random() * 1.45 * wakeDrive);
        const carry = speed * 0.18;

        this.spawnPlume(
          px, py, pz,
          rightX * sideSpread + n.x * up + h.x * carry,
          rightY * sideSpread + n.y * up + h.y * carry,
          rightZ * sideSpread + n.z * up + h.z * carry,
          0.32 + Math.random() * 0.24,
          1.55 + Math.random() * 1.45 * wakeDrive,
          0.58 + Math.random() * 0.48,
          THREE.MathUtils.clamp(0.20 + wakeDrive * 0.20, 0.16, 0.46),
          3.1,
          0.12,
          0.34,
          (1.25 + wakeDrive * 1.45),
          h.x,
          h.z,
          -wakeSide,
        );
      }
    }
  }

  /**
   * Radial billowing snow cloud + snow chunks on jump landing or wipeout impact! Part of the rider's `velocity`
   * carries over, otherwise the chase camera would be through the ring before it has opened.
   */
  public emitLandingBurst(position: Vec3, normal: Vec3, intensity = 1.0, velocity?: Vec3, snow: SnowType = 'packed'): void {
    const look = SPRAY[snow];
    const carryX = (velocity?.x ?? 0) * 0.45;
    const carryZ = (velocity?.z ?? 0) * 0.45;
    const travel = velocity && Math.atan2(velocity.z, velocity.x);
    const plumeCount = Math.min(46, Math.max(8, Math.round(28 * intensity)));
    for (let i = 0; i < plumeCount; i++) {
      const ang = (i / plumeCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      // Billows to both sides. Snow thrown up along the line of travel would hang between Rudolf and the camera.
      const side = travel === undefined ? 1 : Math.abs(Math.sin(ang - travel));
      const radSpd = (2.2 + Math.random() * 4.4) * intensity;
      const upSpd = (1.6 + Math.random() * 3.2) * intensity * (0.2 + 0.8 * side);

      this.spawnPlume(
        position.x + Math.cos(ang) * 0.35 + normal.x * 0.14,
        position.y + normal.y * 0.14,
        position.z + Math.sin(ang) * 0.35 + normal.z * 0.14,
        Math.cos(ang) * radSpd + normal.x * upSpd + carryX,
        normal.y * upSpd * look.up + 0.55,
        Math.sin(ang) * radSpd + normal.z * upSpd + carryZ,
        (0.38 + Math.random() * 0.28) * look.size,
        (1.65 + Math.random() * 1.35 * intensity) * look.size * (0.55 + 0.45 * side),
        (0.55 + Math.random() * 0.55) * look.life,
        THREE.MathUtils.clamp(0.42 + intensity * 0.20, 0.35, 0.72),
        2.6,
        0.42,
        0.85,
      );
    }

    const chipCount = Math.min(24, Math.round(14 * intensity));
    for (let i = 0; i < chipCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (2.8 + Math.random() * 4.8) * intensity;
      const up = (2.6 + Math.random() * 4.2) * intensity;
      this.spawnChip(
        position.x + Math.cos(ang) * 0.25,
        position.y + 0.15,
        position.z + Math.sin(ang) * 0.25,
        Math.cos(ang) * spd + carryX,
        up,
        Math.sin(ang) * spd + carryZ,
        (0.65 + Math.random() * 0.9) * look.chip,
        0.5 + Math.random() * 0.45,
        Math.random() < look.icy,
      );
    }
  }

  /**
   * Dramatic canopy snow-avalanche burst shaking down off pine boughs when Rudolf hits a tree!
   */
  public emitTreeSnowfall(treeBasePos: Vec3, impactSpeed = 14): void {
    const power = THREE.MathUtils.clamp(impactSpeed / 15, 0.75, 1.65);

    // 44 billowing canopy powder plumes cascading down from Y+1.5m .. Y+5.5m
    const plumeCount = Math.round(36 * Math.min(1.35, power));
    for (let i = 0; i < plumeCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const heightOff = 1.45 + Math.random() * 4.1;
      const canopyR = (0.35 + Math.random() * 1.45) * (1.15 - heightOff * 0.11);
      const outSpd = (0.8 + Math.random() * 2.4) * power;

      this.spawnPlume(
        treeBasePos.x + Math.cos(ang) * canopyR,
        treeBasePos.y + heightOff,
        treeBasePos.z + Math.sin(ang) * canopyR,
        Math.cos(ang) * outSpd + (Math.random() - 0.5) * 0.8,
        0.25 + Math.random() * 1.15 - 0.8,
        Math.sin(ang) * outSpd + (Math.random() - 0.5) * 0.8,
        0.36 + Math.random() * 0.28,
        1.55 + Math.random() * 1.25,
        0.85 + Math.random() * 0.75,
        THREE.MathUtils.clamp(0.45 + power * 0.18, 0.42, 0.76),
        1.65,
        0.52,
        0.88,
      );
    }

    // 32 heavy snow clumps shaken off upper boughs and tumbling onto Rudolf!
    const clumpCount = Math.round(26 * Math.min(1.35, power));
    for (let i = 0; i < clumpCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const heightOff = 1.8 + Math.random() * 4.4;
      const canopyR = (0.3 + Math.random() * 1.35) * (1.15 - heightOff * 0.10);
      const outSpd = (0.9 + Math.random() * 2.6) * power;

      this.spawnChip(
        treeBasePos.x + Math.cos(ang) * canopyR,
        treeBasePos.y + heightOff,
        treeBasePos.z + Math.sin(ang) * canopyR,
        Math.cos(ang) * outSpd,
        0.6 + Math.random() * 1.4,
        Math.sin(ang) * outSpd,
        0.95 + Math.random() * 1.15,
        0.85 + Math.random() * 0.65,
        false,
      );
    }
  }

  public update(dt: number, wind?: Vec3, weather?: WeatherState, sunDir?: THREE.Vector3): void {
    const safeDt = Math.min(dt, 0.05);
    if (wind) {
      this.tmpWind.set(wind.x, wind.y, wind.z);
    } else {
      this.tmpWind.set(0, 0, 0);
    }

    // Sync real-time Alpine sun & shadow lighting onto the volumetric spray plumes
    if (weather) {
      this.plumeMat.uniforms.uSunColor.value.setHex(weather.sunColorHex);
      this.plumeMat.uniforms.uSunIntensity.value = weather.sunIntensity;
      this.plumeMat.uniforms.uShadowColor.value.setHex(weather.ambientColorHex).multiplyScalar(0.86);
    }
    if (sunDir) {
      this.plumeMat.uniforms.uSunDir.value.copy(sunDir).normalize();
    }

    // Update billowing powder plumes
    let plumesDirty = false;
    for (let i = 0; i < MAX_PLUMES; i++) {
      const p = this.plumes[i];
      if (!p.active) {
        if (this.plumeAlphas[i] !== 0) {
          this.plumeAlphas[i] = 0;
          plumesDirty = true;
        }
        continue;
      }

      plumesDirty = true;
      p.age += safeDt;
      if (p.age >= p.life) {
        p.active = false;
        this.plumeAlphas[i] = 0;
        continue;
      }

      const t = p.age / p.life;
      const dragFactor = Math.exp(-p.drag * safeDt);
      p.vel.y -= 9.81 * p.gravityScale * safeDt;
      p.vel.x = p.vel.x * dragFactor + this.tmpWind.x * 0.32 * safeDt;
      p.vel.z = p.vel.z * dragFactor + this.tmpWind.z * 0.32 * safeDt;

      // Aerodynamic swirling vortex curl: rolls outward carving sheets upward & curling inward into a powder vortex!
      if (p.vortexStrength > 0.05) {
        const swirlEnv = Math.sin(t * Math.PI) * p.vortexStrength;
        const theta = p.age * (4.8 + p.vortexStrength * 1.6) + p.vortexPhase;
        // Lateral vector perpendicular to travel axis (vortexAxisX, vortexAxisZ)
        const latX = p.vortexAxisZ;
        const latZ = -p.vortexAxisX;
        const curlLat = -p.vortexSign * Math.sin(theta) * swirlEnv * 3.1;
        const curlUp = Math.cos(theta * 0.85) * swirlEnv * 2.1 + swirlEnv * 0.95;
        p.vel.x += latX * curlLat * safeDt;
        p.vel.z += latZ * curlLat * safeDt;
        p.vel.y += curlUp * safeDt;
        p.rot += p.vortexSign * swirlEnv * 1.8 * safeDt;
      }

      p.pos.addScaledVector(p.vel, safeDt);
      p.rot += p.rotSpeed * safeDt;

      // Smooth billowy expansion + crisp fade-in and graceful cubic dissolve
      const growT = 1.0 - Math.pow(1.0 - t, 2.2);
      const size = THREE.MathUtils.lerp(p.startSize, p.endSize, growT);
      const fadeIn = THREE.MathUtils.smoothstep(t, 0.0, 0.05);
      const fadeOut = Math.pow(1.0 - THREE.MathUtils.smoothstep(t, 0.22, 1.0), 1.65);

      const i3 = i * 3;
      this.plumePositions[i3] = p.pos.x;
      this.plumePositions[i3 + 1] = p.pos.y;
      this.plumePositions[i3 + 2] = p.pos.z;
      this.plumeSizes[i] = size;
      this.plumeAlphas[i] = p.peakAlpha * fadeIn * fadeOut;
      this.plumeRots[i] = p.rot;
      this.plumeDensities[i] = p.density;
    }

    if (plumesDirty) {
      (this.plumeGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (this.plumeGeo.getAttribute('aSize') as THREE.BufferAttribute).needsUpdate = true;
      (this.plumeGeo.getAttribute('aAlpha') as THREE.BufferAttribute).needsUpdate = true;
      (this.plumeGeo.getAttribute('aRot') as THREE.BufferAttribute).needsUpdate = true;
      (this.plumeGeo.getAttribute('aDensity') as THREE.BufferAttribute).needsUpdate = true;
    }

    // Update tumbling ballistic snow & ice chips
    let chipsDirty = false;
    for (let i = 0; i < MAX_CHIPS; i++) {
      const c = this.chips[i];
      if (!c.active) continue;

      chipsDirty = true;
      c.age += safeDt;
      if (c.age >= c.life) {
        c.active = false;
        this.chipDummy.position.set(0, -9999, 0);
        this.chipDummy.scale.set(0, 0, 0);
        this.chipDummy.updateMatrix();
        this.chipMesh.setMatrixAt(i, this.chipDummy.matrix);
        continue;
      }

      const t = c.age / c.life;
      c.vel.y -= 9.81 * safeDt;
      c.vel.x += this.tmpWind.x * 0.12 * safeDt;
      c.vel.z += this.tmpWind.z * 0.12 * safeDt;
      c.pos.addScaledVector(c.vel, safeDt);
      c.rot.addScaledVector(c.rotSpeed, safeDt);

      const s = Math.max(0.001, c.scale * (1.0 - t * t));
      this.chipDummy.position.copy(c.pos);
      this.chipDummy.rotation.set(c.rot.x, c.rot.y, c.rot.z);
      this.chipDummy.scale.set(s * 1.15, s * 0.82, s);
      this.chipDummy.updateMatrix();
      this.chipMesh.setMatrixAt(i, this.chipDummy.matrix);
    }

    if (chipsDirty) {
      this.chipMesh.instanceMatrix.needsUpdate = true;
    }
  }

  public reset(): void {
    this.prevEdgeAngle = 0;
    this.prevEdgeValid = false;
    for (let i = 0; i < MAX_PLUMES; i++) {
      this.plumes[i].active = false;
      this.plumeAlphas[i] = 0;
    }
    (this.plumeGeo.getAttribute('aAlpha') as THREE.BufferAttribute).needsUpdate = true;

    const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < MAX_CHIPS; i++) {
      this.chips[i].active = false;
      this.chipMesh.setMatrixAt(i, zeroMat);
    }
    this.chipMesh.instanceMatrix.needsUpdate = true;
  }

  public dispose(): void {
    this.plumeGeo.dispose();
    this.plumeMat.dispose();
    this.cloudTex.dispose();
    this.chipMesh.geometry.dispose();
    if (Array.isArray(this.chipMesh.material)) {
      this.chipMesh.material.forEach((m) => m.dispose());
    } else {
      this.chipMesh.material.dispose();
    }
  }
}

// ============================================================================
// Dynamic 3D Carved Snow Tracks (5-vertex sculpted groove with tilted wall normals
// & smooth tail fade-out!)
// ============================================================================

interface RibbonStrip {
  mesh: THREE.Mesh;
  geometry: THREE.BufferGeometry;
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  baseAlphas: Float32Array;
  segmentCount: number;
  writeIndex: number;
  hasPrev: boolean;
  lastPoint: THREE.Vector3;
}

const MAX_RIBBON_SEGMENTS = 340;
// 5 vertices across groove: outer-left lip (alpha 0) -> left wall -> deep trough -> right wall -> outer-right lip (alpha 0)
const VERTS_PER_ROW = 5;
const INDICES_PER_SEGMENT = (VERTS_PER_ROW - 1) * 6; // 24

export class SnowTrails {
  public readonly group: THREE.Group;
  public readonly spray: SnowSpraySystem;

  private readonly ribbons: [RibbonStrip, RibbonStrip];
  private readonly ribbonMaterial: THREE.MeshStandardMaterial;
  private lastGear: GearType = 'ski';
  private lastLandingSeq = 0;
  private wasWipeout = false;

  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpHeading = new THREE.Vector3();
  private readonly tmpNormal = new THREE.Vector3();
  private readonly tmpCenter = new THREE.Vector3();
  private readonly tmpWallNorm = new THREE.Vector3();

  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'SnowTrailsGroup';

    this.ribbonMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.0,
      envMapIntensity: 0.22,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -6,
    });

    this.ribbons = [
      this.createRibbon('SnowTrailRibbon_0'),
      this.createRibbon('SnowTrailRibbon_1'),
    ];
    this.group.add(this.ribbons[0].mesh);
    this.group.add(this.ribbons[1].mesh);

    this.spray = new SnowSpraySystem();
    this.group.add(this.spray.group);
  }

  private createRibbon(name: string): RibbonStrip {
    const maxRows = MAX_RIBBON_SEGMENTS;
    const vertCount = maxRows * VERTS_PER_ROW;
    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const colors = new Float32Array(vertCount * 4);
    const baseAlphas = new Float32Array(vertCount);

    const indices = new Uint32Array((maxRows - 1) * INDICES_PER_SEGMENT);
    let ptr = 0;
    for (let r = 0; r < maxRows - 1; r++) {
      const a = r * VERTS_PER_ROW;
      const b = (r + 1) * VERTS_PER_ROW;
      for (let c = 0; c < VERTS_PER_ROW - 1; c++) {
        const i0 = a + c;
        const i1 = a + c + 1;
        const i2 = b + c;
        const i3 = b + c + 1;
        indices[ptr++] = i0;
        indices[ptr++] = i2;
        indices[ptr++] = i1;
        indices[ptr++] = i1;
        indices[ptr++] = i2;
        indices[ptr++] = i3;
      }
    }

    for (let i = 0; i < vertCount; i++) {
      normals[i * 3 + 1] = 1;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.setDrawRange(0, 0);

    const mesh = new THREE.Mesh(geometry, this.ribbonMaterial);
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;

    return {
      mesh,
      geometry,
      positions,
      normals,
      colors,
      baseAlphas,
      segmentCount: 0,
      writeIndex: 0,
      hasPrev: false,
      lastPoint: new THREE.Vector3(),
    };
  }

  public update(
    dt: number,
    riderState: RiderState,
    wind?: Vec3,
    weather?: WeatherState,
    sunDir?: THREE.Vector3,
    sampleGroundY?: (x: number, z: number) => number,
  ): void {
    if (riderState.gear !== this.lastGear) {
      this.lastGear = riderState.gear;
      this.breakAllRibbons();
    }

    const onGround = riderState.mode === 'ground' && !riderState.inLoop;

    // Snow burst on touchdown, from a light puff after a hop to an explosion under a mega kicker
    const landing = riderState.lastLanding;
    if (landing && landing.seq !== this.lastLandingSeq) {
      this.lastLandingSeq = landing.seq;
      if (!landing.rail && landing.airTime > 0.18) {
        const force = THREE.MathUtils.clamp(landing.impact / 5.5, 0.4, 1.9);
        this.spray.emitLandingBurst(landing, riderState.surfaceNormal, force, riderState.velocity, riderState.snowType);
      }
    }

    // Snow-bomb burst when wiping out!
    if (riderState.mode === 'wipeout' && !this.wasWipeout) {
      this.spray.emitLandingBurst(riderState.position, riderState.surfaceNormal, 1.45);
    }
    this.wasWipeout = riderState.mode === 'wipeout';

    if (riderState.grinding) {
      this.breakAllRibbons();
      this.spray.emitCarveAndWake(riderState, dt);
    } else if (onGround && riderState.speed > 0.6) {
      this.tmpHeading.set(riderState.heading.x, riderState.heading.y, riderState.heading.z).normalize();
      this.tmpNormal.set(riderState.surfaceNormal.x, riderState.surfaceNormal.y, riderState.surfaceNormal.z).normalize();
      // right = normal x heading (+X when heading=+Z)
      this.tmpRight.crossVectors(this.tmpNormal, this.tmpHeading).normalize();

      const absSkid = Math.abs(riderState.lateralSkid);
      const absEdge = Math.abs(riderState.edgeAngle);
      const isPowder = riderState.offPiste || riderState.snowType === 'powder';
      const stormFactor = weather ? THREE.MathUtils.clamp(weather.snowfall, 0, 1) : 0.2;
      const depthFactor = THREE.MathUtils.clamp(
        0.55 + absEdge * 0.45 + absSkid * 0.08 + (isPowder ? 0.45 : 0) + riderState.brake * 0.35,
        0.45,
        1.65,
      );
      // Push-up snow lip tilts onto the outside (pushed) side of the carving edge!
      const edgePushSign = absSkid > 0.5 ? Math.sign(riderState.lateralSkid) : -Math.sign(riderState.edgeAngle);

      if (riderState.gear === 'ski' || riderState.gear === 'sled') {
        const isSled = riderState.gear === 'sled';
        const stance = isSled ? 0.255 : 0.145;
        // Narrow razor-sharp carved grooves for skis / classic twin steel runner grooves for sled
        const skidWiden = Math.min(isSled ? 0.065 : 0.085, absSkid * 0.011 + riderState.brake * 0.06);
        const halfWidth = (isSled ? 0.044 : 0.052) + skidWiden;
        const backOffset = isSled ? -0.32 : -0.22;

        this.tmpCenter
          .set(riderState.position.x, riderState.position.y, riderState.position.z)
          .addScaledVector(this.tmpHeading, backOffset)
          .addScaledVector(this.tmpRight, -stance);
        this.appendRibbonSample(
          this.ribbons[0],
          this.tmpCenter,
          this.tmpRight,
          this.tmpNormal,
          halfWidth,
          depthFactor,
          edgePushSign,
          stormFactor,
          sampleGroundY,
        );

        this.tmpCenter
          .set(riderState.position.x, riderState.position.y, riderState.position.z)
          .addScaledVector(this.tmpHeading, backOffset)
          .addScaledVector(this.tmpRight, stance);
        this.appendRibbonSample(
          this.ribbons[1],
          this.tmpCenter,
          this.tmpRight,
          this.tmpNormal,
          halfWidth,
          depthFactor,
          edgePushSign,
          stormFactor,
          sampleGroundY,
        );
      } else if (riderState.gear === 'saucer') {
        // Wide scooped snow-saucer trough curving playfully down the slope!
        const saucerHalfWidth = 0.36 + Math.min(0.10, absSkid * 0.012);
        this.tmpCenter
          .set(riderState.position.x, riderState.position.y, riderState.position.z)
          .addScaledVector(this.tmpHeading, -0.18);
        this.appendRibbonSample(
          this.ribbons[0],
          this.tmpCenter,
          this.tmpRight,
          this.tmpNormal,
          saucerHalfWidth,
          depthFactor * 1.1,
          edgePushSign,
          stormFactor,
          sampleGroundY,
        );
      } else {
        // Snowboard: single razor-sharp carved arc groove when high on edge, widening dramatically into
        // a broad scraped snow-plow wake during sideways braking or powder drifts!
        const cleanCarveNarrow = 0.065 + (1.0 - Math.min(1, absEdge)) * 0.055;
        const skidSwath = Math.min(0.28, absSkid * 0.032 + riderState.brake * 0.22);
        const boardHalfWidth = cleanCarveNarrow + skidSwath;
        // Offset groove slightly toward the biting toe/heel edge
        const edgeOffset = -Math.sign(riderState.edgeAngle) * Math.min(0.10, absEdge * 0.11);

        this.tmpCenter
          .set(riderState.position.x, riderState.position.y, riderState.position.z)
          .addScaledVector(this.tmpHeading, -0.18)
          .addScaledVector(this.tmpRight, edgeOffset);
        this.appendRibbonSample(
          this.ribbons[0],
          this.tmpCenter,
          this.tmpRight,
          this.tmpNormal,
          boardHalfWidth,
          depthFactor * 1.15,
          edgePushSign,
          stormFactor,
          sampleGroundY,
        );
        this.ribbons[1].hasPrev = false;
      }

      // Emit 3-layer directional carve spray, ice chips & speed wake!
      this.spray.emitCarveAndWake(riderState, dt);
    } else {
      this.breakAllRibbons();
    }

    this.spray.update(dt, wind, weather, sunDir);
  }

  private breakAllRibbons(): void {
    this.ribbons[0].hasPrev = false;
    this.ribbons[1].hasPrev = false;
  }

  private appendRibbonSample(
    ribbon: RibbonStrip,
    center: THREE.Vector3,
    right: THREE.Vector3,
    normal: THREE.Vector3,
    halfWidth: number,
    depthFactor: number,
    edgePushSign: number,
    stormFactor: number,
    sampleGroundY?: (x: number, z: number) => number,
  ): void {
    const minStep = 0.28;
    if (ribbon.hasPrev && ribbon.lastPoint.distanceToSquared(center) < minStep * minStep) {
      return;
    }

    // Insert zero-alpha degenerate bridge row after jump/airtime break
    if (!ribbon.hasPrev && ribbon.segmentCount > 0) {
      this.pushRow(ribbon, center, right, normal, 0.001, 0, 0, stormFactor, sampleGroundY);
    }

    this.pushRow(ribbon, center, right, normal, halfWidth, depthFactor, edgePushSign, stormFactor, sampleGroundY);
    ribbon.lastPoint.copy(center);
    ribbon.hasPrev = true;
  }

  private pushRow(
    ribbon: RibbonStrip,
    center: THREE.Vector3,
    right: THREE.Vector3,
    normal: THREE.Vector3,
    halfWidth: number,
    depthFactor: number,
    edgePushSign: number,
    stormFactor: number,
    sampleGroundY?: (x: number, z: number) => number,
  ): void {
    if (ribbon.segmentCount >= MAX_RIBBON_SEGMENTS) {
      const stride3 = VERTS_PER_ROW * 3;
      const stride4 = VERTS_PER_ROW * 4;
      ribbon.positions.copyWithin(0, stride3);
      ribbon.normals.copyWithin(0, stride3);
      ribbon.colors.copyWithin(0, stride4);
      ribbon.baseAlphas.copyWithin(0, VERTS_PER_ROW);
      ribbon.writeIndex = MAX_RIBBON_SEGMENTS - 1;
    } else {
      ribbon.writeIndex = ribbon.segmentCount;
      ribbon.segmentCount += 1;
    }

    const rowOffset = ribbon.writeIndex * VERTS_PER_ROW;
    const offsets = [
      -halfWidth * 1.45,
      -halfWidth * 0.68,
      0,
      halfWidth * 0.68,
      halfWidth * 1.45,
    ];

    // Flush conformal placement directly on top of the terrain mesh (5-7mm + polygonOffset)
    // so tracks NEVER float above the snow surface even across banked turns or steep rollers!
    const lifts = [0.005, 0.007, 0.006, 0.007, 0.005];

    // CONCAVE groove-wall normals: left inner wall tilts INWARD (+right), right inner wall tilts INWARD (-right),
    // shading an authentic pressed-in ski channel (лыжня) instead of a raised floating rail!
    const leftWallWeight = edgePushSign < 0 ? 1.15 : 0.85;
    const rightWallWeight = edgePushSign > 0 ? 1.15 : 0.85;
    const wallTilt = Math.min(0.62, 0.34 + depthFactor * 0.22);
    const normTilts = [0, wallTilt * leftWallWeight, 0, -wallTilt * rightWallWeight, 0];

    const grooveAlpha = depthFactor <= 0.01 ? 0 : THREE.MathUtils.clamp(0.56 + depthFactor * 0.24, 0.48, 0.84);
    const wallAlpha = depthFactor <= 0.01 ? 0 : grooveAlpha * 0.62;

    // Pressed-snow recessed AO colors: darker cool glacier-blue in the trough, muted compressed snow on walls
    // (never brighter than the ambient snow so tracks never look like glowing white rails!)
    const troughDark = THREE.MathUtils.clamp(0.62 - depthFactor * 0.10, 0.44, 0.62);
    const wallShade = THREE.MathUtils.lerp(0.84, 0.74, stormFactor);
    const troughR = troughDark * THREE.MathUtils.lerp(0.80, 0.86, stormFactor);
    const troughG = troughDark * THREE.MathUtils.lerp(0.92, 0.93, stormFactor);
    const troughB = Math.min(0.86, troughDark * THREE.MathUtils.lerp(1.16, 1.06, stormFactor));

    const wallR = wallShade * 0.90;
    const wallG = wallShade * 0.95;
    const wallB = Math.min(0.94, wallShade * 1.03);

    const colR = [wallR, wallR, troughR, wallR, wallR];
    const colG = [wallG, wallG, troughG, wallG, wallG];
    const colB = [wallB, wallB, troughB, wallB, wallB];
    const colA = [0.0, wallAlpha, grooveAlpha, wallAlpha, 0.0];

    for (let c = 0; c < VERTS_PER_ROW; c++) {
      const idx3 = (rowOffset + c) * 3;
      const idx4 = (rowOffset + c) * 4;
      const lat = offsets[c];
      const lift = lifts[c];

      const vx = center.x + right.x * lat + normal.x * lift;
      const vz = center.z + right.z * lat + normal.z * lift;
      const vy = sampleGroundY
        ? sampleGroundY(vx, vz) + lift
        : center.y + right.y * lat + normal.y * lift;

      ribbon.positions[idx3] = vx;
      ribbon.positions[idx3 + 1] = vy;
      ribbon.positions[idx3 + 2] = vz;

      this.tmpWallNorm.copy(normal).addScaledVector(right, normTilts[c]).normalize();
      ribbon.normals[idx3] = this.tmpWallNorm.x;
      ribbon.normals[idx3 + 1] = this.tmpWallNorm.y;
      ribbon.normals[idx3 + 2] = this.tmpWallNorm.z;

      ribbon.colors[idx4] = colR[c];
      ribbon.colors[idx4 + 1] = colG[c];
      ribbon.colors[idx4 + 2] = colB[c];
      ribbon.colors[idx4 + 3] = colA[c];
      ribbon.baseAlphas[rowOffset + c] = colA[c];
    }

    // Smoothly fade out the oldest 36 tail segments so tracks dissolve gently into the snow
    const fadeRows = Math.min(36, ribbon.segmentCount);
    for (let r = 0; r < fadeRows; r++) {
      const fade = r / fadeRows;
      const rOff = r * VERTS_PER_ROW;
      for (let c = 0; c < VERTS_PER_ROW; c++) {
        ribbon.colors[(rOff + c) * 4 + 3] = ribbon.baseAlphas[rOff + c] * fade;
      }
    }

    const posAttr = ribbon.geometry.getAttribute('position') as THREE.BufferAttribute;
    const normAttr = ribbon.geometry.getAttribute('normal') as THREE.BufferAttribute;
    const colAttr = ribbon.geometry.getAttribute('color') as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
    normAttr.needsUpdate = true;
    colAttr.needsUpdate = true;

    const drawSegments = Math.max(0, ribbon.segmentCount - 1);
    ribbon.geometry.setDrawRange(0, drawSegments * INDICES_PER_SEGMENT);
  }

  public reset(): void {
    for (const ribbon of this.ribbons) {
      ribbon.segmentCount = 0;
      ribbon.writeIndex = 0;
      ribbon.hasPrev = false;
      ribbon.geometry.setDrawRange(0, 0);
    }
    this.lastLandingSeq = 0;
    this.wasWipeout = false;
    this.spray.reset();
  }

  public dispose(): void {
    for (const ribbon of this.ribbons) {
      ribbon.geometry.dispose();
    }
    this.ribbonMaterial.dispose();
    this.spray.dispose();
  }
}
