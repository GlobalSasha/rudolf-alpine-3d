import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { GearType } from '../core/Contracts';
import { applyPBRTexturesToModel } from '../render/PBRTextures';

/**
 * Compact interactive 3D turntable preview rendered directly inside the in-game
 * Gear & Track Selection modal. Uses the exact Blender GLB models from rudolf.glb
 * (Elan ACE skis, Burton snowboard, Alpine Davos sled, crimson snow saucer) and
 * only renders while the modal is visible (zero FPS cost during gameplay).
 */
export class GearPreview3D {
  private readonly host: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(34, 1.4, 0.1, 30);
  private readonly turntable = new THREE.Group();
  private readonly radii = new Map<GearType, number>();
  private readonly pedestal = new THREE.Group();
  private readonly gearNodes = new Map<GearType, THREE.Group>();
  private readonly sparklePoints: THREE.Points;

  private activeGear: GearType = 'ski';
  private active = false;
  private disposed = false;
  private rafId: number | null = null;
  private lastTime = 0;

  // Smooth interactive drag + auto-rotation state
  private userYaw = 0.45;
  private userPitch = 0.18;
  private dragVelocity = 0;
  private dragging = false;
  private dragLastX = 0;
  private dragLastY = 0;

  private readonly resizeObserver: ResizeObserver;

  constructor(host: HTMLElement, assetUrl = './assets/rudolf.glb?v=6') {
    this.host = host;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'default',
    });
    this.scene.background = new THREE.Color(0x164182);
    const isCoarse =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isCoarse ? 1.5 : 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.domElement.className = 'gear-3d-canvas';
    this.host.appendChild(this.renderer.domElement);

    // Crisp 3-point Alpine studio lighting (warm golden key + cool glacier rim + soft skylight)
    const hemi = new THREE.HemisphereLight(0xd9ecff, 0x263952, 1.25);
    const keyLight = new THREE.DirectionalLight(0xfff1d8, 2.2);
    keyLight.position.set(2.8, 4.2, 3.2);
    const rimLight = new THREE.DirectionalLight(0x7ac5ff, 1.6);
    rimLight.position.set(-3.2, 2.2, -2.6);
    const frontFill = new THREE.PointLight(0xffcf88, 1.1, 8, 1.5);
    frontFill.position.set(0.4, 1.0, 2.4);
    this.scene.add(hemi, keyLight, rimLight, frontFill);

    // Frosted crystalline Alpine turntable pedestal
    const pedestal = this.pedestal;
    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(0.96, 1.08, 0.12, 36),
      new THREE.MeshStandardMaterial({
        color: 0xdbeeff,
        roughness: 0.35,
        metalness: 0.12,
        transparent: true,
        opacity: 0.32,
      }),
    );
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.98, 0.016, 10, 48),
      new THREE.MeshStandardMaterial({
        color: 0xffd27d,
        emissive: new THREE.Color(0xf2a93b),
        emissiveIntensity: 0.65,
        roughness: 0.25,
        metalness: 0.75,
      }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.06;
    pedestal.add(disc, ring);
    this.scene.add(pedestal);

    // Subtle floating alpine snow motes around the gear
    const moteCount = 34;
    const motePos = new Float32Array(moteCount * 3);
    for (let i = 0; i < moteCount; i++) {
      const a = (i / moteCount) * Math.PI * 2;
      const r = 0.85 + (i % 5) * 0.18;
      motePos[i * 3] = Math.cos(a) * r;
      motePos[i * 3 + 1] = -0.45 + ((i * 37) % 100) * 0.014;
      motePos[i * 3 + 2] = Math.sin(a) * r;
    }
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
    const moteMat = new THREE.PointsMaterial({
      color: 0xeef7ff,
      size: 0.045,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
    });
    this.sparklePoints = new THREE.Points(moteGeo, moteMat);
    this.scene.add(this.sparklePoints);

    this.scene.add(this.turntable);
    this.buildFallbackGear();
    this.setGear('ski');

    // Load exact Blender GLB gear models asynchronously (already cached by browser!)
    void this.loadFromGlb(assetUrl);

    // Pointer drag (mouse + touch) to spin gear freely in 3D
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.host);
    this.resize();
  }

  private normalizeIntoSlot(gear: GearType, raw: THREE.Object3D, tiltX: number, tiltZ: number, targetSpan: number): void {
    const holder = new THREE.Group();
    holder.name = `Preview_${gear}`;

    const inner = raw.clone(true);
    inner.visible = true;
    inner.position.set(0, 0, 0);
    inner.rotation.set(0, 0, 0);
    inner.scale.setScalar(1);
    inner.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.visible = true;
      }
    });

    // Apply hero studio angle before computing tight normalized bounding box
    const orient = new THREE.Group();
    orient.rotation.set(tiltX, 0, tiltZ);
    orient.add(inner);
    orient.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(orient, true);
    if (!box.isEmpty()) {
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);
      const maxDim = Math.max(size.x, size.y, size.z, 0.1);
      const s = targetSpan / maxDim;
      orient.scale.setScalar(s);
      orient.position.set(-center.x * s, -center.y * s, -center.z * s);
    }

    holder.add(orient);
    // Measure vertices around the rotation pivot, before inheriting the turntable pose.
    holder.updateMatrixWorld(true);
    const point = new THREE.Vector3();
    let radiusSq = 0;
    holder.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      for (let i = 0; i < node.geometry.attributes.position.count; i++) {
        node.getVertexPosition(i, point).applyMatrix4(node.matrixWorld);
        radiusSq = Math.max(radiusSq, point.lengthSq());
      }
    });
    this.radii.set(gear, Math.sqrt(radiusSq) || targetSpan / 2);

    const prev = this.gearNodes.get(gear);
    if (prev) this.turntable.remove(prev);
    this.gearNodes.set(gear, holder);
    holder.visible = gear === this.activeGear;
    this.turntable.add(holder);
  }

  private buildFallbackGear(): void {
    // Immediate lightweight silhouettes while GLB resolves (replaced seamlessly within ~50ms)
    const skiGroup = new THREE.Group();
    const skiMat = new THREE.MeshStandardMaterial({ color: 0x16c29b, roughness: 0.25, metalness: 0.2 });
    const skiGeo = new THREE.BoxGeometry(0.11, 0.03, 1.55);
    for (const sx of [-0.14, 0.14]) {
      const m = new THREE.Mesh(skiGeo, skiMat);
      m.position.x = sx;
      skiGroup.add(m);
    }
    this.normalizeIntoSlot('ski', skiGroup, -0.58, 0.12, 1.72);

    const board = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.035, 1.48),
      new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.25, metalness: 0.15 }),
    );
    this.normalizeIntoSlot('snowboard', board, -0.58, 0.16, 1.66);

    const sled = new THREE.Mesh(
      new THREE.BoxGeometry(0.55, 0.26, 1.2),
      new THREE.MeshStandardMaterial({ color: 0xa46635, roughness: 0.6 }),
    );
    this.normalizeIntoSlot('sled', sled, 0.14, 0.0, 1.55);

    const saucer = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 0.36, 0.14, 24),
      new THREE.MeshStandardMaterial({ color: 0xd92638, roughness: 0.22, metalness: 0.15 }),
    );
    this.normalizeIntoSlot('saucer', saucer, 0.62, 0.0, 1.38);
  }

  private async loadFromGlb(url: string): Promise<void> {
    const loader = new GLTFLoader();
    try {
      const gltf = await loader.loadAsync(url);
      if (this.disposed) return;
      const root = gltf.scene;
      applyPBRTexturesToModel(root, 'rudolf');

      const skis = root.getObjectByName('SkisGroup');
      if (skis) this.normalizeIntoSlot('ski', skis, -0.78, 0.14, 1.76);

      const board = root.getObjectByName('SnowboardGroup');
      if (board) this.normalizeIntoSlot('snowboard', board, -0.74, 0.18, 1.70);

      const sled = root.getObjectByName('Rudolf_Sled');
      if (sled) this.normalizeIntoSlot('sled', sled, 0.16, 0.0, 1.62);

      const saucer = root.getObjectByName('Rudolf_Saucer');
      if (saucer) this.normalizeIntoSlot('saucer', saucer, 0.62, 0.0, 1.46);
    } catch {
      // Keep crisp fallback gear silently
    } finally {
      this.fitCamera();
    }
  }

  public setGear(gear: GearType): void {
    this.activeGear = gear;
    for (const [k, node] of this.gearNodes.entries()) {
      node.visible = k === gear;
    }
    // Give a cheerful celebratory little spin impulse when switching gear!
    this.fitCamera();
    this.dragVelocity = 2.1;
  }

  public setActive(visible: boolean): void {
    if (this.disposed) return;
    if (visible === this.active) return;
    this.active = visible;
    if (visible) {
      this.resize();
      this.lastTime = performance.now();
      this.rafId = requestAnimationFrame(this.loop);
    } else if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private resize(): void {
    if (!this.active) return;
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (w < 16 || h < 16) return;
    this.camera.aspect = w / h;
    this.fitCamera();
    this.renderer.setSize(w, h, false);
  }

  private fitCamera(): void {
    const radius = this.radii.get(this.activeGear);
    if (!radius) return;
    const vFov = THREE.MathUtils.degToRad(this.camera.fov);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * this.camera.aspect);
    const distance = 1.36 * (radius + 0.045) / Math.sin(Math.min(vFov, hFov) / 2);
    // Aim just below the pivot to lift the model in frame. CSS reserves the hint row.
    const targetY = -0.15 * radius;
    this.camera.position.set(0, targetY + distance * Math.sin(0.13), distance * Math.cos(0.13));
    this.camera.lookAt(0, targetY, 0);
    this.camera.updateProjectionMatrix();
    this.pedestal.scale.setScalar(radius * 0.88);
    this.pedestal.position.y = -radius - 0.12;
  }

  private readonly onPointerDown = (ev: PointerEvent): void => {
    this.dragging = true;
    this.dragLastX = ev.clientX;
    this.dragLastY = ev.clientY;
    this.dragVelocity = 0;
  };

  private readonly onPointerMove = (ev: PointerEvent): void => {
    if (!this.dragging) return;
    const dx = ev.clientX - this.dragLastX;
    const dy = ev.clientY - this.dragLastY;
    this.dragLastX = ev.clientX;
    this.dragLastY = ev.clientY;
    this.userYaw += dx * 0.012;
    this.userPitch = THREE.MathUtils.clamp(this.userPitch + dy * 0.008, -0.45, 0.55);
    this.dragVelocity = THREE.MathUtils.clamp(dx * 0.08, -3.5, 3.5);
  };

  private readonly onPointerUp = (): void => {
    this.dragging = false;
  };

  private readonly loop = (now: number): void => {
    if (!this.active || this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const elapsedMs = now - this.lastTime;
    if (elapsedMs < 24) return; // Cap 3D preview turntable to ~40 FPS to keep mobile devices cool
    const dt = Math.min(0.05, Math.max(0.001, elapsedMs / 1000));
    this.lastTime = now;

    if (!this.dragging) {
      this.userYaw += (0.58 + this.dragVelocity) * dt;
      this.dragVelocity *= Math.exp(-3.4 * dt);
      this.userPitch = THREE.MathUtils.lerp(this.userPitch, 0.14, 1 - Math.exp(-2.2 * dt));
    }

    this.turntable.rotation.y = this.userYaw;
    this.turntable.rotation.x = this.userPitch;
    this.turntable.position.y = Math.sin(now * 0.0022) * 0.045;
    this.sparklePoints.rotation.y = now * 0.00028;

    this.renderer.render(this.scene, this.camera);
  };

  public dispose(): void {
    this.disposed = true;
    this.setActive(false);
    this.resizeObserver.disconnect();
    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    this.renderer.dispose();
    dom.remove();
  }
}
