import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { GearType } from '../core/Contracts';
import { isIOSDevice } from '../core/Device';
import { applyPBRTexturesToModel } from '../render/PBRTextures';

/** Pose of the stills. The live model starts from it as well, so one replaces the other without a jump. */
const HERO_YAW = 0.45;
const HERO_PITCH = 0.14;
/** Square on purpose: the camera fits gear to the shorter side, so a still lines up with a stage of any shape. */
const STILL_SIZE = 640;

/**
 * Compact interactive 3D turntable preview rendered directly inside the in-game
 * Gear & Track Selection modal. Uses the exact Blender GLB models from rudolf.glb
 * (Elan ACE skis, Burton snowboard, Alpine Davos sled, crimson snow saucer) and
 * only renders while the modal is visible (zero FPS cost during gameplay).
 */
export class GearPreview3D {
  private readonly host: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly pixelRatio: number;
  private readonly calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  private onStill: ((gear: GearType, url: string) => void) | null = null;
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
  private userYaw = HERO_YAW;
  private userPitch = HERO_PITCH;
  private dragVelocity = 0;
  private dragging = false;
  private dragLastX = 0;
  private dragLastY = 0;

  private readonly resizeObserver: ResizeObserver;

  constructor(host: HTMLElement, assetUrl = './assets/rudolf.glb?v=7') {
    this.host = host;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'default',
    });
    this.renderer.setClearColor(0x000000, 0);
    const isIOS = typeof window !== 'undefined' && isIOSDevice(window);
    const isCoarse =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches;
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, isIOS ? 1.5 : isCoarse ? 1.75 : 2);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.domElement.className = 'gear-3d-canvas';
    this.host.appendChild(this.renderer.domElement);

    // Warm festive spotlight studio lighting (golden key + bright glacier rim + snowy fill)
    const hemi = new THREE.HemisphereLight(0xeef6ff, 0x2a4572, 1.38);
    const keyLight = new THREE.DirectionalLight(0xfff4d6, 2.45);
    keyLight.position.set(2.6, 4.4, 3.2);
    const rimLight = new THREE.DirectionalLight(0x88d4ff, 1.75);
    rimLight.position.set(-3.2, 2.4, -2.4);
    const frontFill = new THREE.PointLight(0xffd27a, 1.35, 9, 1.4);
    frontFill.position.set(0.3, 1.1, 2.6);
    this.scene.add(hemi, keyLight, rimLight, frontFill);

    // Joyful golden-rimmed snow-capped showcase pedestal (matches the festive toy UI!)
    const pedestal = this.pedestal;
    const goldBase = new THREE.Mesh(
      new THREE.CylinderGeometry(1.02, 1.18, 0.22, 40),
      new THREE.MeshStandardMaterial({
        color: 0xf7b93c,
        emissive: new THREE.Color(0xb86e0c),
        emissiveIntensity: 0.28,
        roughness: 0.3,
        metalness: 0.58,
      }),
    );
    goldBase.position.y = -0.06;
    const snowCap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.95, 1.03, 0.1, 40),
      new THREE.MeshStandardMaterial({
        color: 0xf8fcff,
        emissive: new THREE.Color(0xcde7ff),
        emissiveIntensity: 0.18,
        roughness: 0.45,
        metalness: 0.05,
      }),
    );
    snowCap.position.y = 0.07;
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.98, 0.032, 12, 48),
      new THREE.MeshStandardMaterial({
        color: 0xffe68a,
        emissive: new THREE.Color(0xffb703),
        emissiveIntensity: 0.85,
        roughness: 0.22,
        metalness: 0.72,
      }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.04;
    pedestal.add(goldBase, snowCap, ring);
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
      if (this.onStill) this.captureThumbnails(this.onStill);
    }
  }

  public setGear(gear: GearType): void {
    if (gear !== this.activeGear) {
      this.userYaw = HERO_YAW;
      this.userPitch = HERO_PITCH;
    }
    this.activeGear = gear;
    this.show(gear);
    this.fitCamera();
    // Give a cheerful celebratory little spin impulse when switching gear!
    this.dragVelocity = this.calm ? 0 : 2.1;
    if (this.active) this.draw(performance.now());
  }

  private show(gear: GearType): void {
    for (const [k, node] of this.gearNodes.entries()) {
      node.visible = k === gear;
    }
  }

  /**
   * Renders every gear on its pedestal into a transparent still for the slides without the live canvas.
   * One per frame, so nothing stutters. Repeats by itself once the GLB has replaced the fallback meshes.
   */
  public captureThumbnails(onReady: (gear: GearType, url: string) => void): void {
    this.onStill = onReady;
    const queue = [...this.gearNodes.keys()];
    const next = (): void => {
      const gear = queue.shift();
      if (!gear || this.disposed) return;
      onReady(gear, this.renderStill(gear));
      requestAnimationFrame(next);
    };
    requestAnimationFrame(next);
  }

  private renderStill(gear: GearType): string {
    this.show(gear);
    this.camera.aspect = 1;
    this.fitCamera(gear);
    this.renderer.setDrawingBufferSize(STILL_SIZE, STILL_SIZE, 1);
    this.turntable.rotation.set(HERO_PITCH, HERO_YAW, 0);
    this.turntable.position.y = 0;
    this.renderer.render(this.scene, this.camera);
    const url = this.renderer.domElement.toDataURL('image/png');
    // Hand the canvas back within the same task, so a live view never shows the still.
    this.show(this.activeGear);
    this.resize();
    return url;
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
    this.renderer.setDrawingBufferSize(w, h, this.pixelRatio);
    // Resizing clears the canvas, and the loop may skip its next frame.
    this.draw(performance.now());
  }

  private fitCamera(gear = this.activeGear): void {
    const radius = this.radii.get(gear);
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
      this.userYaw += ((this.calm ? 0 : 0.58) + this.dragVelocity) * dt;
      this.dragVelocity *= Math.exp(-3.4 * dt);
      this.userPitch = THREE.MathUtils.lerp(this.userPitch, HERO_PITCH, 1 - Math.exp(-2.2 * dt));
    }

    this.draw(now);
  };

  private draw(now: number): void {
    this.turntable.rotation.set(this.userPitch, this.userYaw, 0);
    this.turntable.position.y = this.calm ? 0 : Math.sin(now * 0.0022) * 0.045;
    this.sparklePoints.rotation.y = this.calm ? 0 : now * 0.00028;
    this.renderer.render(this.scene, this.camera);
  }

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
