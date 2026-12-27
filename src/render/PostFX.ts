import * as THREE from 'three';
import type { QualityProfile } from './Quality';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

export interface PostFXOptions {
  bloomThreshold?: number;
  bloomStrength?: number;
  bloomRadius?: number;
  maxPixelRatio?: number;
  exposure?: number;
  /** When true, skip allocating offscreen EffectComposer/GTAO/Bloom FBOs (~70-100 MB VRAM saved on iOS/mobile). */
  directRender?: boolean;
}

const ALPINE_GRADE_SHADER = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTexelSize: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
    uContrast: { value: 1.09 },
    uClarity: { value: 0.22 },
    uShadowDepth: { value: 0.55 },
    uVibrance: { value: 0.10 },
    uVignette: { value: 0.14 },
    uSunScreenPos: { value: new THREE.Vector2(0.5, 0.8) },
    uGodRaysStrength: { value: 0.0 },
    uGodRaysColor: { value: new THREE.Color(0xffe6b8) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uTexelSize;
    uniform float uContrast;
    uniform float uClarity;
    uniform float uShadowDepth;
    uniform float uVibrance;
    uniform float uVignette;
    uniform vec2 uSunScreenPos;
    uniform float uGodRaysStrength;
    uniform vec3 uGodRaysColor;

    varying vec2 vUv;

    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      vec3 col = max(texel.rgb, vec3(0.0));

      // Linear luminance and perceptual tonal range [0, 1) for HDR-safe grading
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float toneLum = lum / (1.0 + lum);

      // 1. Subtle crisp spatial micro-contrast + gentle midtone clarity lift (highlight-safe so snow never blows out)
      vec3 nL = max(texture2D(tDiffuse, vUv - vec2(uTexelSize.x, 0.0)).rgb, vec3(0.0));
      vec3 nR = max(texture2D(tDiffuse, vUv + vec2(uTexelSize.x, 0.0)).rgb, vec3(0.0));
      vec3 nD = max(texture2D(tDiffuse, vUv - vec2(0.0, uTexelSize.y)).rgb, vec3(0.0));
      vec3 nU = max(texture2D(tDiffuse, vUv + vec2(0.0, uTexelSize.y)).rgb, vec3(0.0));
      float avgNeighborLum = dot((nL + nR + nD + nU) * 0.25, vec3(0.2126, 0.7152, 0.0722));
      float midtoneMask = smoothstep(0.06, 0.28, toneLum) * (1.0 - smoothstep(0.56, 0.84, toneLum));
      float detailDelta = clamp(lum - avgNeighborLum, -0.045, 0.045);
      float clarityScale = 1.0
        + clamp(detailDelta / max(lum, 0.08), -0.14, 0.14) * uClarity * midtoneMask
        + 0.032 * midtoneMask;
      col *= clarityScale;

      // 2. Filmic Alpine split-toning + natural glacial shadow depth (crisp cool glacier-blue shadows, warm golden highlights)
      float shadowMask = pow(clamp(1.0 - toneLum * 1.85, 0.0, 1.0), 1.55);
      float deepShadowMask = pow(clamp(1.0 - toneLum * 2.15, 0.0, 1.0), 1.90);
      float highlightMask = smoothstep(0.30, 0.78, toneLum);
      vec3 shadowTint = mix(vec3(1.0), vec3(0.955, 0.988, 1.052), shadowMask);
      vec3 glacialDepth = mix(vec3(1.0), vec3(0.915, 0.962, 1.045), deepShadowMask * uShadowDepth);
      vec3 highlightTint = mix(vec3(1.0), vec3(1.035, 1.008, 0.966), highlightMask);
      col *= shadowTint * glacialDepth * highlightTint;

      // 3. Gentle micro-contrast around linear mid-grey (0.18), preserving HDR bloom shoulder & bright snow highlights
      float contrastExp = mix(uContrast, 1.015, smoothstep(1.0, 2.9, lum));
      col = pow(max(col / 0.18, vec3(1e-5)), vec3(contrastExp)) * 0.18;

      // 4. Smart +10% vibrance boost (enriches pines, red scarf/gifts, nets, sky & chalet wood
      //    while keeping bright snow highlights neutral and clean)
      float newLum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float maxC = max(col.r, max(col.g, col.b));
      float minC = min(col.r, min(col.g, col.b));
      float sat = (maxC - minC) / max(maxC, 0.001);
      float highlightProtect = 1.0 - smoothstep(1.15, 2.6, newLum);
      float vibBoost = uVibrance * (1.0 - sat * 0.52) * highlightProtect;
      col = max(mix(vec3(newLum), col, 1.0 + vibBoost), vec3(0.0));

      // 5. Ultra Volumetric Sun Shafts (screen-space radial scattering toward sun/moon)
      if (uGodRaysStrength > 0.005) {
        vec2 delta = (vUv - uSunScreenPos) * (0.68 / 6.0);
        vec2 sampleUv = vUv;
        float illumination = 0.0;
        float decay = 1.0;
        for (int i = 0; i < 6; i++) {
          sampleUv -= delta;
          vec2 clampedUv = clamp(sampleUv, vec2(0.002), vec2(0.998));
          vec3 sCol = max(texture2D(tDiffuse, clampedUv).rgb, vec3(0.0));
          float sLum = dot(sCol, vec3(0.2126, 0.7152, 0.0722));
          float skyMask = smoothstep(1.1, 2.1, sLum);
          illumination += skyMask * decay;
          decay *= 0.80;
        }
        float radialFade = 1.0 - smoothstep(0.18, 1.15, length(vUv - uSunScreenPos));
        col += uGodRaysColor * (illumination * 0.038 * radialFade * uGodRaysStrength);
      }

      // 6. Subtle natural optical vignette (0.14 edge darkening) that frames the alpine vista cleanly
      vec2 centered = (vUv - 0.5) * vec2(1.0, 0.92);
      float r2 = dot(centered, centered);
      float vig = 1.0 - smoothstep(0.18, 0.72, r2) * uVignette;
      col *= vig;

      gl_FragColor = vec4(col, texel.a);
    }
  `,
};

/**
 * GTAOPass wrapper that excludes transparent panes (chalet panoramic glass,
 * fireplace glass, brass halos, flames, steam), alpha-cutout needle cards,
 * and the BackSide sky dome from the opaque normal/depth G-buffer so they
 * never cast false dark occlusion halos.
 */
class AlpineGTAOPass extends GTAOPass {
  private readonly excludedCandidates: THREE.Object3D[] = [];
  private readonly hiddenMeshes: THREE.Object3D[] = [];
  private cacheDirty = true;

  public invalidateCache(): void {
    this.cacheDirty = true;
  }

  private shouldExcludeFromAO(obj: THREE.Object3D): boolean {
    if (obj.userData.__excludeAO === true) return true;
    if (obj instanceof THREE.Sprite || obj instanceof THREE.Points || obj instanceof THREE.Line) {
      return true;
    }
    if (!(obj instanceof THREE.Mesh)) return false;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (let i = 0; i < mats.length; i++) {
      const m = mats[i];
      if (!m) continue;
      if (m.transparent || m.depthWrite === false || m.alphaTest > 0 || m.side === THREE.BackSide) {
        return true;
      }
    }
    return false;
  }

  private rebuildCache(): void {
    this.excludedCandidates.length = 0;
    this.scene.traverse((obj) => {
      if (this.shouldExcludeFromAO(obj)) {
        this.excludedCandidates.push(obj);
      }
    });
    this.cacheDirty = false;
  }

  public override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
    deltaTime?: number,
    maskActive?: boolean,
  ): void {
    if (this.cacheDirty) this.rebuildCache();
    const hidden = this.hiddenMeshes;
    hidden.length = 0;
    for (let i = 0; i < this.excludedCandidates.length; i++) {
      const obj = this.excludedCandidates[i]!;
      if (obj.visible) {
        obj.visible = false;
        hidden.push(obj);
      }
    }
    try {
      super.render(renderer, writeBuffer, readBuffer, deltaTime ?? 0, maskActive ?? false);
    } finally {
      for (let i = 0; i < hidden.length; i++) {
        hidden[i]!.visible = true;
      }
      hidden.length = 0;
    }
  }
}

export class PostFXPipeline {
  public composer: EffectComposer | null = null;
  public renderPass: RenderPass | null = null;
  public gtaoPass: AlpineGTAOPass | null = null;
  public bloomPass: UnrealBloomPass | null = null;
  public colorGradePass: ShaderPass | null = null;
  public outputPass: OutputPass | null = null;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly options: PostFXOptions;
  private camera: THREE.Camera;
  private maxPixelRatio: number;
  private directRender: boolean;
  private lastSceneCalls = 0;
  private lastSceneTriangles = 0;
  private profileGtao = false;
  private sceneGtaoEnabled = true;
  private readonly sunProj = new THREE.Vector3();
  private readonly sunWorld = new THREE.Vector3();
  private readonly camForward = new THREE.Vector3();

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    options: PostFXOptions = {},
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.options = options;
    this.maxPixelRatio = options.maxPixelRatio ?? 1.5;
    this.directRender = options.directRender ?? false;

    const pixelRatio = Math.min(window.devicePixelRatio || 1, this.maxPixelRatio);
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = options.exposure ?? 1.04;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    if (!this.directRender) {
      this.ensureComposer();
    }
  }

  /** Lazily allocate EffectComposer/GTAO/Bloom only when post-processing is actually needed. */
  private ensureComposer(): void {
    if (this.composer) return;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, this.maxPixelRatio);
    const size = new THREE.Vector2();
    this.renderer.getSize(size);
    const width = Math.max(1, size.x || window.innerWidth);
    const height = Math.max(1, size.y || window.innerHeight);

    this.composer = new EffectComposer(this.renderer);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);

    this.renderPass = new RenderPass(this.scene, this.camera);
    const origRender = this.renderPass.render.bind(this.renderPass);
    this.renderPass.render = (renderer, writeBuffer, readBuffer, deltaTime, maskActive) => {
      origRender(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
      this.lastSceneCalls = renderer.info.render.calls;
      this.lastSceneTriangles = renderer.info.render.triangles;
    };
    this.composer.addPass(this.renderPass);

    // Real-time GTAO ambient occlusion at quarter resolution for fast 60 FPS Retina contact shadows
    this.gtaoPass = new AlpineGTAOPass(this.scene, this.camera, Math.max(1, width >> 2), Math.max(1, height >> 2));
    this.gtaoPass.output = GTAOPass.OUTPUT.Default;
    this.gtaoPass.blendIntensity = 0.58;
    this.gtaoPass.updateGtaoMaterial({
      radius: 0.62,
      distanceExponent: 1.75,
      thickness: 1.1,
      scale: 1.15,
      samples: 6,
      distanceFallOff: 1.0,
    });
    this.gtaoPass.updatePdMaterial({
      lumaPhi: 10,
      depthPhi: 2,
      normalPhi: 3,
      radius: 4,
      radiusExponent: 1,
      rings: 1,
      samples: 4,
    });
    this.composer.addPass(this.gtaoPass);

    // Extract HDR highlights before ACES. Keep diffuse daylight snow below the knee.
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, width >> 1), Math.max(1, height >> 1)),
      this.options.bloomStrength ?? 0.18,
      this.options.bloomRadius ?? 0.30,
      this.options.bloomThreshold ?? 1.35,
    );
    this.composer.addPass(this.bloomPass);
    // EffectComposer sizes new passes at full device resolution, overriding their constructors.
    this.gtaoPass.setSize(Math.max(1, width >> 2), Math.max(1, height >> 2));
    this.bloomPass.setSize(Math.max(1, width >> 1), Math.max(1, height >> 1));

    this.colorGradePass = new ShaderPass(ALPINE_GRADE_SHADER);
    const effW = Math.max(1, Math.floor(width * pixelRatio));
    const effH = Math.max(1, Math.floor(height * pixelRatio));
    this.colorGradePass.uniforms.uTexelSize.value.set(1 / effW, 1 / effH);
    this.composer.addPass(this.colorGradePass);

    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);
  }

  public setCamera(camera: THREE.Camera): void {
    this.camera = camera;
    if (this.renderPass) this.renderPass.camera = camera;
    if (this.gtaoPass) this.gtaoPass.camera = camera;
  }

  public setDirectRender(enabled: boolean): void {
    this.directRender = enabled;
    if (!enabled) this.ensureComposer();
  }

  public isDirectRender(): boolean {
    return this.directRender;
  }

  public invalidateSceneCache(): void {
    this.gtaoPass?.invalidateCache();
  }

  public setGtaoSceneEnabled(enabled: boolean): void {
    this.sceneGtaoEnabled = enabled;
    if (this.gtaoPass) {
      this.gtaoPass.enabled = this.profileGtao && this.sceneGtaoEnabled && !this.directRender;
    }
  }

  public applyQuality(profile: QualityProfile, overrideMaxPixelRatio?: number): void {
    this.profileGtao = profile.gtao;
    if (!this.directRender) {
      this.ensureComposer();
    }
    if (this.gtaoPass) {
      this.gtaoPass.enabled = this.profileGtao && this.sceneGtaoEnabled && !this.directRender;
      if (this.profileGtao && !this.directRender) {
        this.gtaoPass.updateGtaoMaterial({ samples: profile.shadowMapSize >= 2048 ? 6 : 4 });
      }
    }
    if (this.bloomPass) {
      this.bloomPass.enabled = profile.bloom && !this.directRender;
    }
    const nextDpr = overrideMaxPixelRatio ?? profile.maxPixelRatio;
    if (nextDpr !== this.maxPixelRatio) {
      this.maxPixelRatio = nextDpr;
      const w = window.visualViewport?.width || window.innerWidth;
      const h = window.visualViewport?.height || window.innerHeight;
      this.resize(w, h);
    }
  }

  /** Project the alpine sun/moon into screen space for Ultra volumetric light shafts. */
  public updateGodRays(
    sunDir: THREE.Vector3,
    enabled: boolean,
    intensity: number,
    colorHex: number,
  ): void {
    if (!this.colorGradePass) return;
    const uniforms = this.colorGradePass.uniforms;
    if (!enabled || this.directRender || intensity <= 0.02) {
      uniforms.uGodRaysStrength.value = 0.0;
      return;
    }
    this.camera.getWorldDirection(this.camForward);
    const facing = this.camForward.dot(sunDir);
    if (facing <= 0.05) {
      uniforms.uGodRaysStrength.value = 0.0;
      return;
    }
    this.sunWorld.copy(this.camera.position).addScaledVector(sunDir, 500);
    this.sunProj.copy(this.sunWorld).project(this.camera);
    uniforms.uSunScreenPos.value.set(
      this.sunProj.x * 0.5 + 0.5,
      this.sunProj.y * 0.5 + 0.5,
    );
    const align = THREE.MathUtils.smoothstep(facing, 0.08, 0.65);
    const offscreen = Math.max(Math.abs(this.sunProj.x), Math.abs(this.sunProj.y));
    uniforms.uGodRaysStrength.value = intensity * align * (1 - THREE.MathUtils.smoothstep(offscreen, 1, 1.35));
    uniforms.uGodRaysColor.value.setHex(colorHex);
  }

  public setBloomEnabled(enabled: boolean): void {
    if (this.bloomPass) this.bloomPass.enabled = enabled;
  }

  public setBloomParams(strength?: number, threshold?: number, radius?: number): void {
    if (!this.bloomPass) return;
    if (strength !== undefined) this.bloomPass.strength = strength;
    if (threshold !== undefined) this.bloomPass.threshold = threshold;
    if (radius !== undefined) this.bloomPass.radius = radius;
  }

  public resize(width: number, height: number): void {
    const safeW = Math.max(1, Math.floor(width));
    const safeH = Math.max(1, Math.floor(height));
    const pixelRatio = Math.min(window.devicePixelRatio || 1, this.maxPixelRatio);

    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(safeW, safeH, false);
    if (!this.directRender && this.composer && this.gtaoPass && this.bloomPass && this.colorGradePass) {
      this.composer.setPixelRatio(pixelRatio);
      this.composer.setSize(safeW, safeH);
      this.gtaoPass.setSize(Math.max(1, safeW >> 2), Math.max(1, safeH >> 2));
      this.bloomPass.setSize(Math.max(1, safeW >> 1), Math.max(1, safeH >> 1));
      const effW = Math.max(1, Math.floor(safeW * pixelRatio));
      const effH = Math.max(1, Math.floor(safeH * pixelRatio));
      this.colorGradePass.uniforms.uTexelSize.value.set(1 / effW, 1 / effH);
    }
  }

  public getSceneStats(): { calls: number; triangles: number } {
    if (this.directRender || !this.composer) {
      return { calls: this.renderer.info.render.calls, triangles: this.renderer.info.render.triangles };
    }
    return { calls: this.lastSceneCalls, triangles: this.lastSceneTriangles };
  }

  public render(): void {
    if (this.directRender || !this.composer) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    this.composer.render();
  }

  public dispose(): void {
    this.gtaoPass?.dispose();
    this.bloomPass?.dispose();
    this.colorGradePass?.dispose();
    this.outputPass?.dispose();
    this.composer?.dispose();
  }
}
