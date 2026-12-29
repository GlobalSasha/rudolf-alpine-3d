import * as THREE from 'three';
import { createGltfLoader } from '../core/GltfLoader';
import type { GearType, GrabKind, HatId, RiderState, Vec3, WeatherState } from '../core/Contracts';
import { applyHeroRim } from '../render/HeroRim';
import { applyPBRTexturesToModel } from '../render/PBRTextures';

export type RudolfChaletActivity = 'idle' | 'walk' | 'sit_sofa' | 'add_firewood' | 'drink_cocoa' | 'eat_tangerine';

export const TANGERINE_EAT_DURATION = 3.85;
export const COCOA_SIP_DURATION = 2.85;
export const SNOWBALL_CRAFT_DURATION = 1.15;
export const SNOWBALL_QUICK_THROW_DURATION = 0.54;
export const SNOWBALL_FULL_THROW_DURATION = 1.92;
export const SNOWBALL_QUICK_RELEASE_TIME = 0.24;
export const SNOWBALL_FULL_RELEASE_TIME = 1.60;

export type RudolfSnowballMode = 'none' | 'craft' | 'quick_throw' | 'full_throw';
export type RudolfSnowballStage = 'idle' | 'scoop' | 'pack' | 'windup' | 'follow' | 'holding';

export interface RudolfChaletUpdate {
  position: Vec3;
  yaw: number;
  speed: number;
  activity: RudolfChaletActivity;
  weather?: WeatherState;
}

interface NodeRest {
  position: THREE.Vector3;
  rotation: THREE.Euler;
}

interface RigParts {
  Torso: THREE.Object3D | null;
  Head: THREE.Object3D | null;
  Antlers: THREE.Object3D | null;
  Hat: THREE.Object3D | null;
  HatTip: THREE.Object3D | null;
  Nose: THREE.Object3D | null;
  Scarf: THREE.Object3D | null;
  ScarfTail: THREE.Object3D | null;
  LeftArm: THREE.Object3D | null;
  RightArm: THREE.Object3D | null;
  LeftLeg: THREE.Object3D | null;
  RightLeg: THREE.Object3D | null;
  LeftKnee: THREE.Object3D | null;
  RightKnee: THREE.Object3D | null;
  LeftFoot: THREE.Object3D | null;
  RightFoot: THREE.Object3D | null;
  Tail: THREE.Object3D | null;
  SkisGroup: THREE.Object3D | null;
  SkiLeft: THREE.Object3D | null;
  SkiRight: THREE.Object3D | null;
  SkiPoleLeft: THREE.Object3D | null;
  SkiPoleRight: THREE.Object3D | null;
  SnowboardGroup: THREE.Object3D | null;
  Rudolf_Sled: THREE.Object3D | null;
  Rudolf_Saucer: THREE.Object3D | null;
}

const RIG_NODE_NAMES: Array<keyof RigParts> = [
  'Torso',
  'Head',
  'Antlers',
  'Hat',
  'HatTip',
  'Nose',
  'Scarf',
  'ScarfTail',
  'LeftArm',
  'RightArm',
  'LeftLeg',
  'RightLeg',
  'LeftKnee',
  'RightKnee',
  'LeftFoot',
  'RightFoot',
  'Tail',
  'SkisGroup',
  'SkiLeft',
  'SkiRight',
  'SkiPoleLeft',
  'SkiPoleRight',
  'SnowboardGroup',
  'Rudolf_Sled',
  'Rudolf_Saucer',
];

interface SnowPuffParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  baseScale: number;
}

const GRAB_KINDS = ['mute', 'indy', 'method', 'tail', 'superman', 'hands_up'] as const;
/** RiderPhysics' quick get-up reset time (s) */
const QUICK_RESET = 0.35;
const DODGE_TIME = 0.5;
const CHEER_TIME = 0.75;
/** Lowest the hips can go before the leg IK runs out of knee bend */
const DEEPEST_SQUAT = -0.4;

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function damp(current: number, target: number, lambda: number, dt: number): number {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}

export class RudolfController {
  public readonly root = new THREE.Group();
  public readonly noseLight: THREE.PointLight;

  private readonly modelPivot = new THREE.Group();
  private readonly snowPuffGroup = new THREE.Group();
  private readonly snowPuffs: SnowPuffParticle[] = [];

  private currentModel: THREE.Object3D;
  private parts: RigParts;
  private restPose = new Map<keyof RigParts, NodeRest>();
  private noseMaterial: THREE.MeshStandardMaterial | null = null;

  private activeGear: GearType | null = null;
  private equippedHat: HatId = 'classic';
  private readonly customHats = new Map<Exclude<HatId, 'classic'>, THREE.Group>();
  private animTime = 0;
  private squashY = 1;
  private squashVel = 0;
  private walkPhase = 0;
  private walkAmount = 0;
  private firewoodTimer = 0;
  private cocoaSipTimer = 0;
  private eatTimer = 0;
  private wasEating = false;
  private wasDrinkingCocoa = false;
  private hasSnowball = false;
  private snowballMode: RudolfSnowballMode = 'none';
  private snowballAnimTime = 0;
  private snowballReleased = false;
  private snowballReleaseQueued = false;
  private snowballScoopPuffDone = false;
  private snowballPackPuffsDone = 0;

  // Frosty 3D snowball carried & thrown by Rudolf's right paw in the yard
  private readonly heldSnowballMesh: THREE.Mesh;
  // Ground-to-chest 3D snow lump that Rudolf scoops & packs round between BOTH paws
  private readonly craftingSnowballMesh: THREE.Mesh;

  // Multi-stage tangerine peeling & segment-eating 3D props
  private readonly heldTangerineGroup = new THREE.Group();
  private readonly peelPetals: THREE.Group[] = [];
  private readonly coreWedges: THREE.Mesh[] = [];
  private readonly rightSegmentMesh: THREE.Mesh;

  // Held hot cocoa mug with candy-striped drinking straw
  private readonly heldCocoaGroup = new THREE.Group();
  private readonly cocoaSteamWisps: THREE.Mesh[] = [];

  private readonly rightPawDirection = new THREE.Vector3();
  private readonly leftPawDirection = new THREE.Vector3();
  private readonly aimTarget = new THREE.Vector3();
  private readonly leftAimTarget = new THREE.Vector3();
  private wipeoutRoll = 0;
  private wipeoutPitch = 0;
  private wasWipeout = false;
  private wasInAir = false;
  private smoothedLean = 0;
  private smoothedYawOffset = 0;
  private smoothedCrouch = 0;
  private smoothedBoardStance = 0;
  private smoothedAirSpin = 0;
  private smoothedGrab = 0;
  private smoothedFlipAngle = 0;
  private smoothedFlipTuck = 0;
  private prevSmoothedLean = 0;
  private carveTransitionLift = 0;
  private carveApexSquat = 0;
  private lastFlipKind: RiderState['flipKind'] = 'none';
  private dodgeTimer = 0;
  private dodgeSide = 1;
  private cheerTimer = 0;
  /** Smoothed 0..1 blend of each grab style, so the pose morphs instead of snapping */
  private readonly grabWeights: Record<GrabKind, number> = {
    none: 0, mute: 0, indy: 0, method: 0, tail: 0, superman: 0, hands_up: 0,
  };
  private tumbleSide = 1;
  private tumbleContacts = 0;
  private tumbleSettled = false;

  // Spring-damper secondary physics for scarf & hat pom-pom inertia during carving and jumps
  private scarfPitch = 0.35;
  private scarfPitchVel = 0;
  private scarfRoll = 0;
  private scarfRollVel = 0;
  private scarfYaw = 0;
  private scarfYawVel = 0;

  // Scratch math objects
  private readonly worldUp = new THREE.Vector3(0, 1, 0);
  private readonly basisUp = new THREE.Vector3(0, 1, 0);
  private readonly basisForward = new THREE.Vector3(0, 0, 1);
  private readonly basisRight = new THREE.Vector3(1, 0, 0);
  private readonly basisMat = new THREE.Matrix4();
  private readonly targetQuat = new THREE.Quaternion();
  private readonly torsoInvMat = new THREE.Matrix4();
  private readonly rollAxis = new THREE.Vector3(0, 0, 1);
  private readonly rollQuat = new THREE.Quaternion();
  private readonly ikTargetLocal = new THREE.Vector3();

  constructor(assetUrl = './assets/rudolf.glb?v=8') {
    this.root.name = 'RudolfRoot';
    this.modelPivot.name = 'RudolfModelPivot';
    this.root.add(this.modelPivot);

    this.snowPuffGroup.name = 'RudolfWipeoutPuff';
    this.root.add(this.snowPuffGroup);
    this.initSnowPuffs();

    this.noseLight = new THREE.PointLight(0xff2b1c, 1.35, 6.5, 1.8);
    this.noseLight.castShadow = false;

    this.rightSegmentMesh = this.buildTangerineProps();
    this.heldSnowballMesh = this.buildHeldSnowballProp();
    this.craftingSnowballMesh = this.buildHeldSnowballProp();
    this.craftingSnowballMesh.name = 'RudolfCraftingSnowball';
    this.modelPivot.add(this.craftingSnowballMesh);
    this.buildCocoaMugProp();

    // Build stylized fallback deer immediately so frame 1 is always populated
    this.currentModel = this.createFallbackRudolf();
    this.modelPivot.add(this.currentModel);
    this.parts = this.bindParts(this.currentModel);
    this.attachAccessories();
    this.setGear(null);
    this.setHat(this.equippedHat);

    // Load Blender-exported GLB asynchronously
    void this.loadModel(assetUrl);
  }

  public async loadModel(url = './assets/rudolf.glb?v=8'): Promise<boolean> {
    const loader = createGltfLoader();
    try {
      const gltf = await loader.loadAsync(url);
      const scene = gltf.scene;
      applyPBRTexturesToModel(scene, 'rudolf');
      applyHeroRim(scene);
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
        }
      });

      this.modelPivot.remove(this.currentModel);
      this.currentModel = scene;
      this.modelPivot.add(this.currentModel);
      this.parts = this.bindParts(this.currentModel);
      this.attachAccessories();
      this.setGear(this.activeGear);
      this.setHat(this.equippedHat);
      return true;
    } catch {
      // Keep stylized fallback deer silently if GLB is unavailable
      return false;
    }
  }

  public setHat(hatId: HatId): void {
    this.equippedHat = hatId;
    if (this.parts.Hat) this.parts.Hat.visible = hatId === 'classic';
    if (this.parts.HatTip) this.parts.HatTip.visible = hatId === 'classic';

    if (hatId !== 'classic' && !this.customHats.has(hatId)) {
      this.customHats.set(hatId, this.buildCustomHat(hatId));
    }
    const anchor = this.parts.Head ?? this.modelPivot;
    // The exported Hat pivot is at eye level (0.255). Its own brim rises to 0.354.
    // Our pieces start at the brim, just above the eyelids (0.315).
    const brimY = this.currentModel.name === 'FallbackRudolf' ? 0.19 : 0.335;
    for (const [id, hat] of this.customHats) {
      if (hat.parent !== anchor) anchor.add(hat);
      hat.position.set(0, this.parts.Head ? brimY : 1.82, this.parts.Head ? -0.01 : 0);
      hat.visible = id === hatId;
    }
  }

  public getHat(): HatId {
    return this.equippedHat;
  }

  private buildCustomHat(id: Exclude<HatId, 'classic'>): THREE.Group {
    const hat = new THREE.Group();
    hat.name = `RudolfHat_${id}`;
    const mat = (color: number, roughness = 0.75, metalness = 0, emissive = 0x000000) =>
      new THREE.MeshStandardMaterial({ color, roughness, metalness, emissive, emissiveIntensity: emissive ? 0.65 : 0 });
    const gold = mat(0xeebd54, 0.27, 0.78);
    const darkGold = mat(0x9d6723, 0.4, 0.65);
    const cream = mat(0xffefd7, 0.96);
    const red = mat(0x8e1728, 0.94);
    const leather = mat(0x59311f, 0.91);
    const ruby = mat(0xd32247, 0.15, 0.15, 0x7d0015);
    const turquoise = mat(0x35d7d0, 0.19, 0.22, 0x0b4d50);
    const blue = mat(0x7cd9ed, 0.12, 0.12, 0x163c50);
    blue.transparent = true;
    blue.opacity = 0.84;
    blue.depthWrite = false;
    const night = mat(0x182548, 0.78);
    const litGold = mat(0xffd66b, 0.32, 0.35, 0xeda92e);
    const add = (geometry: THREE.BufferGeometry, material: THREE.MeshStandardMaterial,
      x: number, y: number, z: number, sx = 1, sy = 1, sz = 1) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, y, z);
      mesh.scale.set(sx, sy, sz);
      mesh.castShadow = true;
      hat.add(mesh);
      return mesh;
    };
    const ball = (material: THREE.MeshStandardMaterial, x: number, y: number, z: number,
      sx: number, sy: number, sz: number) =>
      add(new THREE.SphereGeometry(1, 16, 10), material, x, y, z, sx, sy, sz);
    const band = (material: THREE.MeshStandardMaterial, radius: number, tube: number, y: number, z = 0) => {
      const mesh = add(new THREE.TorusGeometry(radius, tube, 8, 32), material, 0, y, z);
      mesh.rotation.x = Math.PI / 2;
      return mesh;
    };
    const star = (material: THREE.MeshStandardMaterial, x: number, y: number, z: number, radius: number) => {
      const shape = new THREE.Shape();
      for (let i = 0; i < 10; i++) {
        const angle = Math.PI / 2 + i * Math.PI / 5;
        const r = i % 2 ? radius * 0.44 : radius;
        const px = Math.cos(angle) * r;
        const py = Math.sin(angle) * r;
        if (i === 0) shape.moveTo(px, py); else shape.lineTo(px, py);
      }
      shape.closePath();
      const mesh = add(new THREE.ExtrudeGeometry(shape, { depth: 0.007, bevelEnabled: true, bevelSize: 0.002, bevelThickness: 0.002, bevelSegments: 1 }), material, x, y, z);
      return mesh;
    };

    if (id === 'santa_gold') {
      // Short, swept velvet cap keeps the silhouette within the antlers.
      ball(red, 0, 0.075, 0, 0.128, 0.135, 0.123);
      const tip = add(new THREE.ConeGeometry(0.103, 0.235, 20, 1), red, 0.055, 0.204, -0.02);
      tip.rotation.z = -0.4;
      band(gold, 0.13, 0.012, 0.031);
      band(cream, 0.135, 0.029, -0.004);
      for (let i = 0; i < 14; i++) {
        const a = i * Math.PI * 2 / 14;
        ball(cream, Math.sin(a) * 0.139, -0.005, Math.cos(a) * 0.139, 0.032, 0.031, 0.032);
      }
      ball(gold, 0.115, 0.306, -0.044, 0.068, 0.068, 0.068);
      for (let i = 0; i < 10; i++) {
        const a = i * Math.PI * 2 / 10;
        ball(litGold, 0.115 + Math.cos(a) * 0.055, 0.306 + Math.sin(a) * 0.055, -0.044, 0.013, 0.013, 0.013);
      }
    } else if (id === 'ushanka') {
      ball(leather, 0, 0.073, 0, 0.14, 0.124, 0.125);
      ball(mat(0x9f6534, 0.99), 0, 0.14, -0.01, 0.125, 0.075, 0.115);
      ball(cream, 0, 0.037, 0.112, 0.121, 0.045, 0.035);
      for (const side of [-1, 1]) {
        const flap = ball(leather, side * 0.149, -0.03, 0.079, 0.042, 0.105, 0.072);
        flap.rotation.z = side * 0.18;
        ball(cream, side * 0.155, -0.047, 0.124, 0.026, 0.069, 0.025);
        ball(gold, side * 0.154, -0.097, 0.143, 0.012, 0.012, 0.012);
      }
      star(ruby, 0, 0.067, 0.151, 0.044);
    } else if (id === 'crown') {
      const shell = add(new THREE.CylinderGeometry(0.126, 0.134, 0.095, 32, 1, true), gold, 0, 0.065, 0);
      shell.material.side = THREE.DoubleSide;
      band(darkGold, 0.132, 0.014, 0.014);
      band(gold, 0.128, 0.012, 0.111);
      for (let i = 0; i < 5; i++) {
        const a = -Math.PI * 0.45 + i * Math.PI * 0.225;
        const x = Math.sin(a) * 0.119;
        const z = Math.cos(a) * 0.119;
        add(new THREE.ConeGeometry(0.033, i === 2 ? 0.105 : 0.078, 8), gold, x, i === 2 ? 0.163 : 0.152, z);
        ball(i % 2 ? turquoise : ruby, x, 0.073, z * 1.12, 0.018, 0.025, 0.011);
        ball(litGold, x, i === 2 ? 0.218 : 0.191, z, 0.011, 0.011, 0.011);
      }
    } else if (id === 'aviator') {
      ball(leather, 0, 0.067, 0, 0.139, 0.126, 0.13);
      band(cream, 0.132, 0.021, 0.018);
      for (const side of [-1, 1]) {
        ball(leather, side * 0.144, -0.024, 0.078, 0.042, 0.082, 0.069);
        ball(cream, side * 0.149, -0.026, 0.112, 0.025, 0.063, 0.043);
        ball(darkGold, side * 0.059, 0.047, 0.133, 0.061, 0.046, 0.014);
        const lens = ball(blue, side * 0.059, 0.047, 0.148, 0.049, 0.034, 0.009);
        lens.userData.__excludeAO = true;
        lens.castShadow = false;
        ball(cream, side * 0.046, 0.061, 0.159, 0.012, 0.006, 0.003);
      }
      ball(darkGold, 0, 0.046, 0.128, 0.017, 0.018, 0.018);
    } else {
      // Midnight felt: a tilted crown, with stars on its camera-facing side.
      ball(night, 0, 0.029, 0, 0.13, 0.052, 0.122);
      const cone = add(new THREE.ConeGeometry(0.125, 0.36, 24), night, 0.048, 0.203, -0.012);
      cone.rotation.z = -0.29;
      band(gold, 0.136, 0.014, 0.016);
      band(darkGold, 0.133, 0.007, 0.034);
      for (const [x, y, size] of [[-0.048, 0.09, 0.025], [0.048, 0.14, 0.02], [0.015, 0.23, 0.024], [0.095, 0.065, 0.016]] as const) {
        star(litGold, x, y, 0.122 - y * 0.18, size);
      }
      ball(litGold, 0.105, 0.362, -0.012, 0.02, 0.02, 0.02);
    }
    applyHeroRim(hat);
    return hat;
  }

  public setGear(gear: GearType | null): void {
    this.activeGear = gear;
    if (this.parts.SkisGroup) {
      this.parts.SkisGroup.visible = gear === 'ski';
    }
    if (this.parts.SkiPoleLeft) {
      this.parts.SkiPoleLeft.visible = gear === 'ski';
    }
    if (this.parts.SkiPoleRight) {
      this.parts.SkiPoleRight.visible = gear === 'ski';
    }
    if (this.parts.SnowboardGroup) {
      this.parts.SnowboardGroup.visible = gear === 'snowboard';
    }
    if (this.parts.Rudolf_Sled) {
      this.parts.Rudolf_Sled.visible = gear === 'sled';
    }
    if (this.parts.Rudolf_Saucer) {
      this.parts.Rudolf_Saucer.visible = gear === 'saucer';
    }
  }

  public setTransform(position: Vec3, yaw: number): void {
    this.root.position.set(position.x, position.y, position.z);
    this.root.quaternion.setFromAxisAngle(this.worldUp, yaw);
    this.resetWalkPivot();
    this.resetSquash();
    this.walkAmount = 0;
  }

  public resetSquash(): void {
    this.squashY = 1;
    this.squashVel = 0;
    this.modelPivot.scale.setScalar(1);
  }

  public triggerSquash(targetScaleY: number): void {
    if (!Number.isFinite(targetScaleY)) return;
    const target = THREE.MathUtils.clamp(targetScaleY, 0.78, 1.24);
    // A small pickup on the same frame must not erase a harder landing.
    if (Math.abs(target - 1) < Math.abs(this.squashY - 1)) return;
    this.squashY = target;
    this.squashVel = (1 - target) * 4;
    this.applySquash();
  }

  public getVisualScale(): { x: number; y: number; z: number } {
    const { x, y, z } = this.modelPivot.scale;
    return { x, y, z };
  }

  private updateSquash(dt: number): void {
    if (this.squashY === 1 && this.squashVel === 0) return;
    let remaining = Number.isFinite(dt) ? clamp(dt, 0, 0.05) : 0;
    while (remaining > 0) {
      const step = Math.min(remaining, 1 / 120);
      this.squashVel += (190 * (1 - this.squashY) - 16 * this.squashVel) * step;
      this.squashY += this.squashVel * step;
      remaining -= step;
    }
    if (Math.abs(this.squashY - 1) < 0.0001 && Math.abs(this.squashVel) < 0.001) {
      this.resetSquash();
      return;
    }
    this.applySquash();
  }

  private applySquash(): void {
    // The pivot's origin is at the soles. Keep the rider root and snow effects unscaled.
    const sy = THREE.MathUtils.clamp(this.squashY, 0.78, 1.24);
    const sXZ = 1 / Math.sqrt(sy);
    this.modelPivot.scale.set(sXZ, sy, sXZ);
  }

  private resetWalkPivot(): void {
    this.modelPivot.position.set(0, 0, 0);
    this.modelPivot.rotation.set(0, 0, 0, 'XYZ');
  }

  private horizontalYaw(): number {
    this.basisForward.set(0, 0, 1).applyQuaternion(this.root.quaternion);
    return Math.atan2(this.basisForward.x, this.basisForward.z);
  }

  public triggerFirewoodGesture(): void {
    this.firewoodTimer = 0.85;
  }

  public triggerEatTangerine(): void {
    this.eatTimer = TANGERINE_EAT_DURATION;
    this.cocoaSipTimer = 0;
    this.firewoodTimer = 0;
  }

  public triggerCocoaSip(): void {
    this.cocoaSipTimer = COCOA_SIP_DURATION;
    this.eatTimer = 0;
    this.firewoodTimer = 0;
  }

  public isHoldingCocoaMug(): boolean {
    return this.cocoaSipTimer > 0.05;
  }

  public triggerSnowballPickup(): void {
    this.snowballMode = 'craft';
    this.snowballAnimTime = 0;
    this.snowballReleased = false;
    this.snowballReleaseQueued = false;
    this.snowballScoopPuffDone = false;
    this.snowballPackPuffsDone = 0;
    this.eatTimer = 0;
    this.cocoaSipTimer = 0;
    this.firewoodTimer = 0;
  }

  /**
   * Two-step snowball action for the yard:
   *  - 1st press (empty-handed): scoops & packs a snowball with both hands and keeps holding it.
   *  - 2nd press (holding): throws the held snowball toward Грумм!
   */
  public triggerSnowballAction(): 'picked_up' | 'thrown' | 'busy' {
    if (this.snowballMode !== 'none') {
      return 'busy';
    }
    if (!this.hasSnowball) {
      this.triggerSnowballPickup();
      return 'picked_up';
    }
    this.triggerSnowballThrow();
    return 'thrown';
  }

  public triggerSnowballThrow(): boolean {
    if (this.snowballMode === 'quick_throw' || this.snowballMode === 'full_throw') {
      return false;
    }
    this.snowballMode = this.hasSnowball ? 'quick_throw' : 'full_throw';
    this.snowballAnimTime = 0;
    this.snowballReleased = false;
    this.snowballReleaseQueued = false;
    this.snowballScoopPuffDone = false;
    this.snowballPackPuffsDone = 0;
    this.eatTimer = 0;
    this.cocoaSipTimer = 0;
    this.firewoodTimer = 0;
    return true;
  }

  public isHoldingSnowball(): boolean {
    return this.hasSnowball;
  }

  public isCraftingOrThrowingSnowball(): boolean {
    return this.snowballMode !== 'none';
  }

  public consumeSnowballRelease(): boolean {
    if (!this.snowballReleaseQueued) return false;
    this.snowballReleaseQueued = false;
    return true;
  }

  public getThrowHandWorldPosition(target: THREE.Vector3): THREE.Vector3 {
    this.root.updateMatrixWorld(true);
    this.heldSnowballMesh.getWorldPosition(target);
    // Keep the projectile's launch point independent of the cosmetic spring.
    if (this.modelPivot.scale.y !== 1) {
      this.modelPivot.worldToLocal(target);
      target.applyQuaternion(this.modelPivot.quaternion).add(this.modelPivot.position);
      this.root.localToWorld(target);
    }
    return target;
  }

  public getSnowballStage(): RudolfSnowballStage {
    if (this.snowballMode === 'craft') {
      return this.snowballAnimTime < 0.56 ? 'scoop' : 'pack';
    }
    if (this.snowballMode === 'full_throw') {
      if (this.snowballAnimTime < 0.56) return 'scoop';
      if (this.snowballAnimTime < 1.32) return 'pack';
      return this.snowballAnimTime < SNOWBALL_FULL_RELEASE_TIME ? 'windup' : 'follow';
    }
    if (this.snowballMode === 'quick_throw') {
      return this.snowballAnimTime < SNOWBALL_QUICK_RELEASE_TIME ? 'windup' : 'follow';
    }
    return this.hasSnowball ? 'holding' : 'idle';
  }

  /** Whips the body away from something brushed past on `side` (world X), eyes still on it. */
  public dodge(side: -1 | 1): void {
    this.dodgeTimer = DODGE_TIME;
    this.dodgeSide = side;
  }

  /** Fist pump after a clean stomp. */
  public celebrateStomp(): void {
    this.cheerTimer = CHEER_TIME;
  }

  public clearSnowball(): void {
    this.hasSnowball = false;
    this.snowballMode = 'none';
    this.snowballAnimTime = 0;
    this.snowballReleased = false;
    this.snowballReleaseQueued = false;
    this.heldSnowballMesh.visible = false;
    this.craftingSnowballMesh.visible = false;
  }

  /**
   * Procedural animation for Chalet & Yard modes (idle, walk, sit on sofa, add firewood).
   */
  public updateChalet(dt: number, options: RudolfChaletUpdate): void {
    this.updateSquash(dt);
    const safeDt = Number.isFinite(dt) ? clamp(dt, 0.001, 0.1) : 0;
    this.modelPivot.visible = true;
    this.animTime += safeDt;

    if (this.activeGear !== null) {
      this.setGear(null);
    }

    this.root.position.set(options.position.x, options.position.y, options.position.z);
    // Remove any residual bank before interpolating between two upright headings.
    this.root.quaternion.setFromAxisAngle(this.worldUp, this.horizontalYaw());
    this.targetQuat.setFromAxisAngle(this.worldUp, options.yaw);
    this.root.quaternion.slerp(this.targetQuat, 1 - Math.exp(-14 * safeDt));

    this.resetWalkPivot();
    this.wasWipeout = false;
    this.wasInAir = false;
    this.smoothedAirSpin = 0;
    this.smoothedGrab = 0;
    this.smoothedFlipAngle = 0;
    this.smoothedFlipTuck = 0;
    this.lastFlipKind = 'none';

    if (options.speed > 0.28) {
      // Cancel eating/drinking smoothly if player starts walking
      this.eatTimer = 0;
      this.cocoaSipTimer = 0;
      // Allow dodging out of full_throw scoop/pack if the player starts walking away;
      // keep explicit 'craft' going so slight movement never drops a freshly picked snowball!
      const stage = this.getSnowballStage();
      if (this.snowballMode === 'full_throw' && (stage === 'scoop' || stage === 'pack')) {
        this.snowballMode = 'none';
        this.snowballAnimTime = 0;
      }
    }

    if (this.firewoodTimer > 0) {
      this.firewoodTimer = Math.max(0, this.firewoodTimer - safeDt);
    }
    if (this.snowballMode !== 'none') {
      this.snowballAnimTime += safeDt;
      if (this.snowballMode === 'craft' && this.snowballAnimTime >= SNOWBALL_CRAFT_DURATION) {
        this.hasSnowball = true;
        this.snowballMode = 'none';
        this.snowballAnimTime = 0;
      } else if (this.snowballMode === 'quick_throw') {
        if (!this.snowballReleased && this.snowballAnimTime >= SNOWBALL_QUICK_RELEASE_TIME) {
          this.snowballReleased = true;
          this.snowballReleaseQueued = true;
          this.hasSnowball = false;
        }
        if (this.snowballAnimTime >= SNOWBALL_QUICK_THROW_DURATION) {
          this.snowballMode = 'none';
          this.snowballAnimTime = 0;
        }
      } else if (this.snowballMode === 'full_throw') {
        if (!this.snowballReleased && this.snowballAnimTime >= SNOWBALL_FULL_RELEASE_TIME) {
          this.snowballReleased = true;
          this.snowballReleaseQueued = true;
          this.hasSnowball = false;
        }
        if (this.snowballAnimTime >= SNOWBALL_FULL_THROW_DURATION) {
          this.snowballMode = 'none';
          this.snowballAnimTime = 0;
        }
      }
    }

    const eating = options.activity === 'eat_tangerine';
    if (eating && !this.wasEating && this.eatTimer === 0) this.triggerEatTangerine();
    this.wasEating = eating;
    this.eatTimer = Math.max(0, this.eatTimer - safeDt);

    const drinking = options.activity === 'drink_cocoa';
    if (drinking && !this.wasDrinkingCocoa && this.cocoaSipTimer === 0) this.triggerCocoaSip();
    this.wasDrinkingCocoa = drinking;
    this.cocoaSipTimer = Math.max(0, this.cocoaSipTimer - safeDt);

    this.heldTangerineGroup.visible = false;
    this.rightSegmentMesh.visible = false;
    this.heldCocoaGroup.visible = false;
    this.heldSnowballMesh.visible = false;
    this.craftingSnowballMesh.visible = false;

    const activeFirewood = options.activity === 'add_firewood' || this.firewoodTimer > 0;
    const activeCocoa = this.cocoaSipTimer > 0;
    const breath = Math.sin(this.animTime * 2.3);

    if (options.activity === 'sit_sofa') {
      // Relaxed seated posture facing fireplace & panoramic window
      this.setOffset('Torso', 0, -0.34 + breath * 0.012, 0.04, -0.1, 0, 0);
      this.setOffset(
        'Head',
        0,
        0,
        0,
        0.04 + Math.sin(this.animTime * 0.85) * 0.04,
        Math.sin(this.animTime * 0.42) * 0.24,
        Math.sin(this.animTime * 0.65) * 0.04
      );
      this.setOffset('Antlers', 0, 0, 0, 0, 0, Math.sin(this.animTime * 0.9) * 0.02);
      this.setOffset('LeftLeg', 0, -0.06, 0.12, -1.32, 0.08, 0);
      this.setOffset('RightLeg', 0, -0.06, 0.12, -1.32, -0.08, 0);
      this.setOffset('LeftKnee', 0, 0, 0, 1.32, 0, 0);
      this.setOffset('RightKnee', 0, 0, 0, 1.32, 0, 0);
      this.setOffset('LeftFoot', 0, 0, 0, 0, 0, 0);
      this.setOffset('RightFoot', 0, 0, 0, 0, 0, 0);
      this.setOffset('LeftArm', 0, -0.04, 0.05, -0.42, 0, 0.16);
      this.setOffset('RightArm', 0, -0.04, 0.05, -0.42, 0, -0.16);
      this.setOffset('ScarfTail', 0, 0, 0, 0.12 + breath * 0.04, 0, 0);
      this.setOffset('Tail', 0, 0, 0, 0.1, Math.sin(this.animTime * 1.4) * 0.08, 0);
    } else if (this.eatTimer > 0) {
      this.animateTangerinePeelAndEat(TANGERINE_EAT_DURATION - this.eatTimer);
    } else if (activeFirewood) {
      // Quick joyful firewood toss gesture
      const p = 1 - this.firewoodTimer / 0.85;
      const tossArc = Math.sin(clamp(p, 0, 1) * Math.PI);
      const bounce = Math.sin(clamp(p, 0, 1) * Math.PI * 2) * 0.04;

      this.setOffset('Torso', 0, tossArc * 0.06 + bounce, 0, 0.18 * tossArc, 0, 0);
      this.setOffset('Head', 0, 0, 0, -0.16 * tossArc, 0, 0.06 * tossArc);
      this.setOffset('LeftArm', 0, 0, 0, -1.35 * tossArc, 0, 0.22 * tossArc);
      this.setOffset('RightArm', 0, 0, 0, -1.45 * tossArc, 0, -0.22 * tossArc);
      this.setOffset('LeftLeg', 0, 0, 0, 0.12 * tossArc, 0, 0);
      this.setOffset('RightLeg', 0, 0, 0, -0.12 * tossArc, 0, 0);
      this.setOffset('LeftKnee', 0, 0, 0, 0.18 * tossArc, 0, 0);
      this.setOffset('RightKnee', 0, 0, 0, 0.18 * tossArc, 0, 0);
      this.setOffset('LeftFoot', 0, 0, 0, -0.15 * tossArc, 0, 0);
      this.setOffset('RightFoot', 0, 0, 0, -0.15 * tossArc, 0, 0);
      this.setOffset('ScarfTail', 0, 0, 0, -0.35 * tossArc, 0, 0);
      this.setOffset('Tail', 0, 0, 0, 0.2, Math.sin(this.animTime * 14) * 0.25, 0);
    } else if (activeCocoa) {
      this.animateCocoaStrawSip(COCOA_SIP_DURATION - this.cocoaSipTimer, breath);
    } else {
      // Natural walking gait / relaxed idle
      const targetMove = options.speed < 0.05 ? 0 : clamp(options.speed / 3.2, 0, 1);
      this.walkAmount = damp(this.walkAmount, targetMove, 20, safeDt);
      if (!targetMove && this.walkAmount < 0.001) this.walkAmount = 0;
      const moveFactor = this.walkAmount;
      this.walkPhase += safeDt * (2.6 + moveFactor * 7.2);

      const stride = Math.sin(this.walkPhase) * 0.58 * moveFactor;
      const bob = Math.abs(Math.cos(this.walkPhase)) * 0.055 * moveFactor + breath * 0.012 * (1 - moveFactor);
      const earWiggle = Math.sin(this.animTime * 4.5) * 0.025 * (1 - moveFactor * 0.5);

      let torsoPitch = 0.05 * moveFactor;
      let torsoTwist = Math.sin(this.walkPhase) * 0.04 * moveFactor;
      let leftKnee = Math.max(0, -stride) * 0.72;
      let rightKnee = Math.max(0, stride) * 0.72;
      this.setOffset('Torso', 0, bob, 0, torsoPitch, torsoTwist, 0);
      this.setOffset(
        'Head',
        0,
        bob * 0.35,
        0,
        -0.04 * moveFactor + Math.sin(this.animTime * 1.7) * 0.03,
        Math.sin(this.animTime * 0.9) * 0.08 * (1 - moveFactor),
        earWiggle
      );
      this.setOffset('Antlers', 0, 0, 0, 0, 0, earWiggle * 0.8);
      this.setOffset(
        'HatTip',
        0,
        0,
        0,
        -0.06 * moveFactor + Math.sin(this.walkPhase * 2) * 0.08 * moveFactor + breath * 0.03,
        Math.sin(this.walkPhase) * 0.09 * moveFactor,
        Math.cos(this.walkPhase) * 0.07 * moveFactor,
      );
      this.setOffset('LeftArm', 0, 0, 0, -stride * 0.85, 0, 0.08 + moveFactor * 0.05);
      this.setOffset('RightArm', 0, 0, 0, stride * 0.85, 0, -0.08 - moveFactor * 0.05);

      // Overlay Rudolf's realistic two-handed snowball scoop -> pack -> throw sequence!
      const sbMode = this.snowballMode;
      const sbStage = this.getSnowballStage();
      let aimCraftingPaws = false;
      let craftBallX = 0;
      let craftBallY = 0.08;
      let craftBallZ = 0.44;
      let craftPawSpread = 0.075;
      let craftPatOffset = 0;
      let craftAimWeight = 0;

      if (sbMode === 'craft' || (sbMode === 'full_throw' && (sbStage === 'scoop' || sbStage === 'pack'))) {
        const t = this.snowballAnimTime;
        const smooth = THREE.MathUtils.smoothstep;
        const packEnd = sbMode === 'craft' ? SNOWBALL_CRAFT_DURATION : 1.32;

        // 1) Bend deeply & scoop loose snow from the ground with BOTH paws (0.00 .. 0.56s)
        const bend = smooth(t, 0.0, 0.24) * (1 - smooth(t, 0.46, 0.72));
        const gather = smooth(t, 0.16, 0.48);
        // 2) Stand up & pat/roll a round snowball between BOTH paws (0.52 .. packEnd)
        const pack = smooth(t, 0.48, 0.68) * (1 - smooth(t, packEnd - 0.14, packEnd));
        const packU = clamp((t - 0.56) / Math.max(0.1, packEnd - 0.56), 0, 1);
        const patWave = Math.sin(packU * Math.PI * 8);
        const squeeze = Math.abs(Math.sin(packU * Math.PI * 4));

        // Ground scoop puff right as paws dig into snow
        if (!this.snowballScoopPuffDone && t >= 0.26) {
          this.snowballScoopPuffDone = true;
          this.spawnLocalSnowPuff(0, 0.08, 0.44, 6, 0.14);
        }
        // Subtle snow crumb puffs as Rudolf compresses the snowball between his paws
        if (this.snowballPackPuffsDone < 2 && t >= 0.74 + this.snowballPackPuffsDone * 0.24) {
          this.snowballPackPuffsDone++;
          this.spawnLocalSnowPuff(0, 0.92, 0.43, 3, 0.08);
        }

        torsoPitch = 0.58 * bend + (0.16 + 0.04 * squeeze) * pack;
        torsoTwist = 0.05 * patWave * pack;
        const crouchDrop = -0.22 * bend;
        leftKnee = rightKnee = 0.92 * bend;
        this.setOffset('Torso', 0, crouchDrop + bob * (1 - bend), 0.06 * bend, torsoPitch, torsoTwist, 0.025 * patWave * pack);
        this.setOffset('Head', 0, bob * 0.2, 0, 0.34 * bend + (0.28 + 0.04 * squeeze) * pack, 0.04 * patWave * pack, 0.04 * pack);
        this.setOffset('HatTip', 0, 0, 0, -0.18 * bend - 0.08 * squeeze * pack, 0, 0.08 * patWave * pack);

        // Snow lump rises from ground snow (0.08) to chest height (0.96) and compacts into a smooth sphere
        const lift = smooth(t, 0.42, 0.74);
        craftBallX = 0;
        craftBallY = lerp(0.08, 0.96, lift) + 0.025 * squeeze * pack;
        craftBallZ = lerp(0.46, 0.48, lift);
        craftPawSpread = lerp(0.16, 0.074, gather) - 0.016 * squeeze * pack;
        craftPatOffset = 0.036 * patWave * pack;
        craftAimWeight = smooth(t, 0.04, 0.18) * (1 - smooth(t, packEnd - 0.10, packEnd));
        aimCraftingPaws = craftAimWeight > 0.01;

        const showCraftBall = t >= 0.20 && t < packEnd - 0.04;
        this.craftingSnowballMesh.visible = showCraftBall;
        if (showCraftBall) {
          const grow = smooth(t, 0.20, 0.46);
          const round = smooth(t, 0.54, packEnd - 0.12);
          const squish = pack * 0.12 * patWave;
          this.craftingSnowballMesh.position.set(craftBallX, craftBallY, craftBallZ);
          this.craftingSnowballMesh.scale.set(
            grow * (1.36 - 0.36 * round - squish * 0.65),
            grow * (0.52 + 0.48 * round + squish),
            grow * (1.24 - 0.24 * round - squish * 0.65),
          );
          this.craftingSnowballMesh.rotation.set(packU * 7.5, packU * 4.5, packU * 2.8);
        }
        this.heldSnowballMesh.visible = t >= packEnd - 0.06;
        this.heldSnowballMesh.scale.setScalar(1);
      } else if (sbMode === 'quick_throw' || sbMode === 'full_throw') {
        const throwStart = sbMode === 'full_throw' ? 1.32 : 0;
        const throwDur = sbMode === 'full_throw'
          ? SNOWBALL_FULL_THROW_DURATION - 1.32
          : SNOWBALL_QUICK_THROW_DURATION;
        const relFrac = sbMode === 'full_throw'
          ? (SNOWBALL_FULL_RELEASE_TIME - 1.32) / throwDur
          : SNOWBALL_QUICK_RELEASE_TIME / throwDur;
        const p = clamp((this.snowballAnimTime - throwStart) / throwDur, 0, 1);

        let armRx: number;
        let armRz: number;
        let leftArmRx: number;
        let torsoRy: number;
        if (p < relFrac * 0.72) {
          const u = p / (relFrac * 0.72);
          armRx = lerp(-0.85, -2.55, u);
          armRz = lerp(-0.18, -0.48, u);
          leftArmRx = lerp(-0.85, -1.12, u);
          torsoRy = lerp(0, -0.40, u);
        } else if (p < relFrac + 0.22) {
          const u = (p - relFrac * 0.72) / (relFrac * 0.28 + 0.22);
          armRx = lerp(-2.55, -0.22, u * u);
          armRz = lerp(-0.48, 0.12, u);
          leftArmRx = lerp(-1.12, 0.35, u);
          torsoRy = lerp(-0.40, 0.34, u);
        } else {
          const u = (p - (relFrac + 0.22)) / Math.max(0.05, 1 - (relFrac + 0.22));
          armRx = lerp(-0.22, stride * 0.85, u);
          armRz = lerp(0.12, -0.08, u);
          leftArmRx = lerp(0.35, -stride * 0.85, u);
          torsoRy = lerp(0.34, 0, u);
        }
        torsoPitch += p > relFrac * 0.65 && p < relFrac + 0.3 ? 0.18 : -0.06 * (1 - p);
        torsoTwist = torsoRy;
        this.setOffset('Torso', 0, bob, 0, torsoPitch, torsoTwist, 0);
        this.setOffset('LeftArm', 0, 0, 0, leftArmRx, 0, 0.18);
        this.setOffset('RightArm', 0, 0, 0, armRx, 0, armRz);
        this.heldSnowballMesh.visible = !this.snowballReleased;
        this.heldSnowballMesh.scale.setScalar(1);
      } else if (this.hasSnowball) {
        // Carry the large frosty snowball clearly raised out to the side/front in Rudolf's right paw!
        this.setOffset(
          'RightArm',
          0,
          0,
          0,
          -1.12 + Math.sin(this.walkPhase) * 0.12 * moveFactor,
          0.22,
          -0.58,
        );
        this.setOffset('LeftArm', 0, 0, 0, -0.22 - stride * 0.45, 0, 0.14);
        this.heldSnowballMesh.visible = true;
        this.heldSnowballMesh.scale.setScalar(1);
      }

      this.setOffset(
        'ScarfTail',
        0,
        0,
        0,
        0.15 * moveFactor + Math.abs(Math.sin(this.walkPhase)) * 0.2 * moveFactor + breath * 0.04,
        Math.sin(this.walkPhase * 0.5) * 0.14 * moveFactor,
        0
      );
      // Undo the parent's XYZ pitch/twist in reverse order, then swing in the forward plane.
      this.setOffset('LeftLeg', 0, 0, 0, stride - torsoPitch, -torsoTwist, 0, 'YXZ');
      this.setOffset('RightLeg', 0, 0, 0, -stride - torsoPitch, -torsoTwist, 0, 'YXZ');
      this.setOffset('LeftKnee', 0, 0, 0, leftKnee, 0, 0);
      this.setOffset('RightKnee', 0, 0, 0, rightKnee, 0, 0);
      this.setOffset('LeftFoot', 0, 0, 0, -stride - leftKnee, 0, 0);
      this.setOffset('RightFoot', 0, 0, 0, stride - rightKnee, 0, 0);
      this.setOffset('Tail', 0, 0, 0, 0.08, Math.sin(this.animTime * (2.2 + moveFactor * 5)) * 0.18, 0);

      if (aimCraftingPaws) {
        this.setOffset('LeftArm', 0, 0, 0, 0, 0, 0);
        this.setOffset('RightArm', 0, 0, 0, 0, 0, 0);
        this.root.updateMatrixWorld(true);

        const leftTarget = this.leftAimTarget.set(
          craftBallX + craftPawSpread,
          craftBallY + craftPatOffset,
          craftBallZ + craftPatOffset * 0.55,
        );
        this.modelPivot.localToWorld(leftTarget);
        this.aimArmAtWorld(this.parts.LeftArm, this.leftPawDirection, leftTarget, craftAimWeight);

        const rightTarget = this.aimTarget.set(
          craftBallX - craftPawSpread,
          craftBallY - craftPatOffset,
          craftBallZ - craftPatOffset * 0.55,
        );
        this.modelPivot.localToWorld(rightTarget);
        this.aimArmAtWorld(this.parts.RightArm, this.rightPawDirection, rightTarget, craftAimWeight);
      }
    }

    this.updateNoseLight(options.weather);
    this.updateSnowPuffs(safeDt);
  }

  private buildTangerineProps(): THREE.Mesh {
    this.heldTangerineGroup.name = 'HeldTangerineGroup';
    this.heldTangerineGroup.visible = false;

    const peelMat = new THREE.MeshStandardMaterial({
      color: 0xff7508,
      roughness: 0.34,
      emissive: 0x3b1000,
    });
    const innerPithMat = new THREE.MeshStandardMaterial({
      color: 0xffa630,
      roughness: 0.45,
      emissive: 0x3d1900,
    });
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x4ea826, roughness: 0.55 });

    // 6 juicy bright-orange crescent tangerine segments forming the peeled inner fruit
    const wedgeGeo = new THREE.SphereGeometry(0.052, 10, 10, 0, Math.PI / 3);
    this.coreWedges.length = 0;
    for (let i = 0; i < 6; i++) {
      const wedge = new THREE.Mesh(wedgeGeo, innerPithMat);
      wedge.rotation.y = (i * Math.PI) / 3;
      wedge.scale.set(0.95, 0.88, 0.95);
      this.heldTangerineGroup.add(wedge);
      this.coreWedges.push(wedge);
    }

    // 4 curved outer tangerine peel petals that visibly curl back & drop off during peeling
    const petalGeo = new THREE.SphereGeometry(0.060, 10, 8, -Math.PI * 0.26, Math.PI * 0.52, 0.15, Math.PI * 0.78);
    this.peelPetals.length = 0;
    for (let i = 0; i < 4; i++) {
      const pivot = new THREE.Group();
      pivot.rotation.y = (i * Math.PI) / 2;
      const petal = new THREE.Mesh(petalGeo, peelMat);
      petal.scale.set(1, 0.9, 1);
      pivot.add(petal);
      if (i === 0) {
        const leaf = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 6), leafMat);
        leaf.scale.set(0.028, 0.005, 0.013);
        leaf.position.set(0.018, 0.056, 0.008);
        leaf.rotation.z = 0.35;
        pivot.add(leaf);
      }
      this.heldTangerineGroup.add(pivot);
      this.peelPetals.push(pivot);
    }

    // Single crescent segment (долька) carried by Rudolf's right paw to his snout
    const segGeo = new THREE.TorusGeometry(0.030, 0.014, 8, 12, Math.PI * 0.85);
    const rightSeg = new THREE.Mesh(segGeo, innerPithMat);
    rightSeg.name = 'RightPawTangerineSegment';
    rightSeg.visible = false;
    rightSeg.rotation.z = -Math.PI * 0.42;
    return rightSeg;
  }

  private buildHeldSnowballProp(): THREE.Mesh {
    const geo = new THREE.SphereGeometry(0.138, 16, 12);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xf7fbff,
      emissive: 0x76c4ff,
      emissiveIntensity: 0.34,
      roughness: 0.52,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'RudolfHeldSnowball';
    mesh.castShadow = true;
    mesh.visible = false;
    return mesh;
  }

  private buildCocoaMugProp(): void {
    this.heldCocoaGroup.name = 'HeldCocoaMugProp';
    this.heldCocoaGroup.visible = false;

    const ceramicMat = new THREE.MeshStandardMaterial({
      color: 0xf7efe4,
      roughness: 0.28,
      metalness: 0.04,
    });
    const bandMat = new THREE.MeshStandardMaterial({
      color: 0xb92c2c,
      roughness: 0.42,
    });
    const cocoaMat = new THREE.MeshStandardMaterial({
      color: 0x3b1f12,
      roughness: 0.22,
    });
    const marshMat = new THREE.MeshStandardMaterial({
      color: 0xfff8ee,
      roughness: 0.85,
    });
    const strawWhiteMat = new THREE.MeshStandardMaterial({
      color: 0xfcfaf6,
      roughness: 0.35,
    });
    const strawRedMat = new THREE.MeshStandardMaterial({
      color: 0xd93030,
      roughness: 0.35,
    });

    // Mug body + festive red holiday stripe
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.066, 0.058, 0.132, 18), ceramicMat);
    this.heldCocoaGroup.add(body);

    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.067, 0.064, 0.026, 18), bandMat);
    band.position.y = 0.016;
    this.heldCocoaGroup.add(band);

    // Side handle
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.034, 0.0085, 8, 14, Math.PI * 1.15), ceramicMat);
    handle.position.set(0.062, 0.0, 0);
    handle.rotation.z = -Math.PI * 0.56;
    this.heldCocoaGroup.add(handle);

    // Hot chocolate liquid surface + floating marshmallows
    const fill = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.058, 0.01, 16), cocoaMat);
    fill.position.y = 0.056;
    this.heldCocoaGroup.add(fill);

    const marshGeo = new THREE.CylinderGeometry(0.013, 0.013, 0.014, 10);
    for (const [mx, mz] of [[-0.02, 0.012], [0.018, 0.018], [-0.004, -0.022]]) {
      const m = new THREE.Mesh(marshGeo, marshMat);
      m.position.set(mx, 0.064, mz);
      this.heldCocoaGroup.add(m);
    }

    // Festive red-and-white striped bendy drinking straw angling back toward Rudolf's snout (-Z)
    const strawGroup = new THREE.Group();
    strawGroup.position.set(0.008, 0.055, -0.008);
    const segGeo = new THREE.CylinderGeometry(0.0065, 0.0065, 0.024, 10);
    for (let i = 0; i < 4; i++) {
      const seg = new THREE.Mesh(segGeo, i % 2 === 0 ? strawRedMat : strawWhiteMat);
      seg.position.y = 0.012 + i * 0.024;
      strawGroup.add(seg);
    }
    // Bent upper straw tip pointing cleanly toward Rudolf's muzzle (-Z)
    const tipGroup = new THREE.Group();
    tipGroup.position.set(0, 0.098, 0);
    tipGroup.rotation.x = -0.78;
    for (let i = 0; i < 3; i++) {
      const seg = new THREE.Mesh(segGeo, i % 2 === 0 ? strawWhiteMat : strawRedMat);
      seg.position.y = 0.012 + i * 0.022;
      tipGroup.add(seg);
    }
    strawGroup.add(tipGroup);
    this.heldCocoaGroup.add(strawGroup);

    // Soft rising steam wisps above mug
    const steamMat = new THREE.MeshBasicMaterial({
      color: 0xfff7ec,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    });
    this.cocoaSteamWisps.length = 0;
    for (let i = 0; i < 3; i++) {
      const wisp = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 6), steamMat);
      wisp.position.set((i - 1) * 0.018, 0.11 + i * 0.04, 0);
      this.heldCocoaGroup.add(wisp);
      this.cocoaSteamWisps.push(wisp);
    }
  }

  private aimArmAtWorld(
    arm: THREE.Object3D | null,
    pawDir: THREE.Vector3,
    worldPoint: THREE.Vector3,
    weight: number,
  ): void {
    if (!arm?.parent || weight <= 0.001) return;
    this.aimTarget.copy(worldPoint);
    arm.parent.worldToLocal(this.aimTarget).sub(arm.position);
    if (this.aimTarget.lengthSq() < 1e-6) return;
    this.aimTarget.normalize();
    this.targetQuat.setFromUnitVectors(pawDir, this.aimTarget);
    arm.quaternion.slerp(this.targetQuat, clamp(weight, 0, 1));
  }

  /**
   * 3-phase animation:
   * 1) Pick up whole tangerine in both paws (0.0 .. 0.55s)
   * 2) Peel off 4 curved orange peel petals one by one (0.55 .. 1.65s)
   * 3) Pluck & eat 3 juicy segments (дольки) one by one with happy chewing bobs (1.65 .. 3.85s)
   */
  private animateTangerinePeelAndEat(t: number): void {
    const smooth = THREE.MathUtils.smoothstep;
    const holdWeight = smooth(t, 0.0, 0.42) * (1 - smooth(t, 3.48, TANGERINE_EAT_DURATION));

    // Phase 2: 4 peel petals curl outward & fall off at t = 0.62, 0.88, 1.14, 1.40s
    let peelMotion = 0;
    for (let i = 0; i < this.peelPetals.length; i++) {
      const start = 0.58 + i * 0.26;
      const p = clamp((t - start) / 0.34, 0, 1);
      const petal = this.peelPetals[i];
      if (p <= 0) {
        petal.visible = true;
        petal.position.set(0, 0, 0);
        petal.rotation.set(0, (i * Math.PI) / 2, 0);
        petal.scale.setScalar(1);
      } else if (p < 1) {
        petal.visible = true;
        const ang = (i * Math.PI) / 2;
        const curlOut = p * p * 0.095;
        const dropY = -p * p * 0.24;
        petal.position.set(Math.cos(ang) * curlOut, dropY, Math.sin(ang) * curlOut);
        petal.rotation.set(p * 1.4, ang, p * 0.9);
        petal.scale.setScalar(1 - p * 0.55);
        peelMotion += Math.sin(p * Math.PI);
      } else {
        petal.visible = false;
      }
    }

    // Phase 3: 3 segment-eating cycles (1.65..2.28, 2.28..2.91, 2.91..3.54)
    let segCycleLift = 0;
    let chewBob = 0;
    let remainingWedges = 6;
    let showRightSegment = false;
    let rightSegScale = 1;

    if (t >= 1.65 && t < 3.56) {
      const cycleLen = 0.63;
      const cycleIdx = Math.min(2, Math.floor((t - 1.65) / cycleLen));
      const ct = (t - (1.65 + cycleIdx * cycleLen)) / cycleLen; // 0..1 inside one долька cycle

      // Pluck segment from left core at ct = 0.16, lift to snout by ct = 0.50, chew ct = 0.52..0.84
      remainingWedges = Math.max(0, 6 - cycleIdx * 2 - (ct > 0.18 ? 2 : 0));
      segCycleLift = smooth(ct, 0.14, 0.48) * (1 - smooth(ct, 0.78, 0.98));
      const bite1 = 1 - smooth(Math.abs(ct - 0.56), 0, 0.11);
      const bite2 = 1 - smooth(Math.abs(ct - 0.72), 0, 0.11);
      chewBob = bite1 + bite2 * 0.85;
      showRightSegment = ct > 0.16 && ct < 0.72;
      rightSegScale = smooth(ct, 0.16, 0.26) * (1 - smooth(ct, 0.54, 0.70));
    } else if (t >= 3.56) {
      remainingWedges = 0;
    }

    for (let i = 0; i < this.coreWedges.length; i++) {
      this.coreWedges[i].visible = i < remainingWedges;
    }

    this.heldTangerineGroup.visible = holdWeight > 0.02 && (remainingWedges > 0 || t < 1.65);
    this.heldTangerineGroup.scale.setScalar(Math.max(0.01, holdWeight));
    this.rightSegmentMesh.visible = showRightSegment && rightSegScale > 0.04;
    this.rightSegmentMesh.scale.setScalar(Math.max(0.01, rightSegScale));

    // Joyful celebratory finish hop at the end
    const hop = Math.sin(Math.PI * smooth(t, 3.45, TANGERINE_EAT_DURATION));
    const headLookDown = smooth(t, 0.45, 0.75) * (1 - smooth(t, 1.55, 1.85)) * 0.22;
    const joy = Math.sin((Math.PI * t) / TANGERINE_EAT_DURATION);

    this.modelPivot.position.y = hop * 0.075;
    this.setOffset('Torso', 0, -0.012 * chewBob + Math.sin(t * 2.5) * 0.008, 0, 0.06 * headLookDown - 0.05 * hop, 0, 0.035 * Math.sin(t * 3.2));
    this.setOffset(
      'Head',
      0,
      -0.022 * chewBob,
      0,
      headLookDown + 0.12 * segCycleLift + 0.11 * chewBob - 0.14 * hop,
      0.06 * Math.sin(t * 4.5) * (peelMotion > 0.05 ? 1 : 0.3),
      0.06 * joy,
    );
    this.setOffset('Antlers', 0, 0, 0, 0, 0, 0.03 * chewBob);
    this.setOffset('HatTip', 0, 0, 0, -0.16 * hop - 0.06 * chewBob, 0, 0.12 * chewBob);

    // Reset arms to rest before aiming both paws accurately in world space
    this.setOffset('LeftArm', 0, 0, 0, 0, 0, 0);
    this.setOffset('RightArm', 0, 0, 0, 0, 0, 0);
    this.root.updateMatrixWorld(true);

    const torso = this.parts.Torso;
    const nose = this.parts.Nose;
    if (torso && nose) {
      // Left paw holds the tangerine cleanly in front of Rudolf's chest
      const chestWorld = this.leftAimTarget.set(0.06, 0.05, 0.38);
      torso.localToWorld(chestWorld);
      this.aimArmAtWorld(this.parts.LeftArm, this.leftPawDirection, chestWorld, holdWeight);

      // Right paw either peels at chest fruit (with flicks) or lifts a долька straight up to muzzle!
      const muzzleWorld = new THREE.Vector3(0, -0.125, 0.055);
      nose.localToWorld(muzzleWorld);

      const peelSpot = new THREE.Vector3(
        -0.02 + Math.sin(t * 22) * 0.045 * peelMotion,
        0.07 - 0.055 * peelMotion,
        0.40 + 0.02 * peelMotion,
      );
      torso.localToWorld(peelSpot);

      const rightTarget = peelSpot.lerp(muzzleWorld, segCycleLift);
      this.aimArmAtWorld(this.parts.RightArm, this.rightPawDirection, rightTarget, holdWeight);
    }

    for (const leg of ['LeftLeg', 'RightLeg', 'LeftKnee', 'RightKnee', 'LeftFoot', 'RightFoot'] as const) {
      this.setOffset(leg, 0, 0, 0, 0, 0, 0);
    }
    this.setOffset('ScarfTail', 0, 0, 0, -0.22 * hop + 0.06 * peelMotion, 0, 0.06 * joy);
    this.setOffset('Tail', 0, 0, 0, 0.18 * joy, Math.sin(t * 16) * 0.42 * joy, 0);
  }

  /**
   * 3-phase animation:
   * 1) Clasp warm cocoa mug in BOTH paws and lift to chest (0.0 .. 0.48s)
   * 2) Take 2 cozy sips through the striped straw (0.48 .. 2.25s)
   * 3) Warm satisfied nod & lower mug smoothly (2.25 .. 2.85s)
   */
  private animateCocoaStrawSip(t: number, breath: number): void {
    const smooth = THREE.MathUtils.smoothstep;
    const hold = smooth(t, 0.0, 0.46) * (1 - smooth(t, 2.32, COCOA_SIP_DURATION));

    // Two cozy sipping draws through the straw
    const sip1 = smooth(t, 0.62, 0.85) * (1 - smooth(t, 1.08, 1.28));
    const sip2 = smooth(t, 1.40, 1.62) * (1 - smooth(t, 1.88, 2.12));
    const sip = Math.max(sip1, sip2);
    const cozyNod = Math.sin(Math.PI * smooth(t, 2.18, 2.65)) * 0.11;

    this.heldCocoaGroup.visible = hold > 0.02;
    this.heldCocoaGroup.position.set(
      0,
      0.04 + hold * 0.14 + sip * 0.045,
      0.30 + hold * 0.09 - sip * 0.025,
    );
    this.heldCocoaGroup.rotation.set(-0.08 * sip, 0, 0);
    this.heldCocoaGroup.scale.setScalar(Math.max(0.01, hold));

    // Gentle rising steam wisps above mug
    for (let i = 0; i < this.cocoaSteamWisps.length; i++) {
      const phase = (this.animTime * 0.85 + i * 0.33) % 1;
      const wisp = this.cocoaSteamWisps[i];
      wisp.position.set(Math.sin(this.animTime * 2.4 + i * 2) * 0.022, 0.09 + phase * 0.14, 0);
      const s = 0.55 + Math.sin(phase * Math.PI) * 0.85;
      wisp.scale.setScalar(s);
    }

    this.setOffset('Torso', 0, breath * 0.01 + sip * 0.016, 0, 0.05 * sip - 0.04 * cozyNod, 0, 0.02 * Math.sin(t * 2.2));
    this.setOffset(
      'Head',
      0,
      -0.018 * sip,
      0,
      0.22 * hold + 0.14 * sip + cozyNod,
      0.04 * Math.sin(t * 1.9),
      0.05 * sip,
    );
    this.setOffset('Antlers', 0, 0, 0, 0, 0, 0.025 * sip);
    this.setOffset('HatTip', 0, 0, 0, -0.08 * sip + 0.09 * cozyNod, 0, 0.06 * sip);

    // Aim BOTH paws cleanly onto the left & right sides of the held ceramic mug!
    this.setOffset('LeftArm', 0, 0, 0, 0, 0, 0);
    this.setOffset('RightArm', 0, 0, 0, 0, 0, 0);
    this.root.updateMatrixWorld(true);

    const mugLeftWorld = new THREE.Vector3(0.072, -0.01, 0.0);
    const mugRightWorld = new THREE.Vector3(-0.072, -0.01, 0.0);
    this.heldCocoaGroup.localToWorld(mugLeftWorld);
    this.heldCocoaGroup.localToWorld(mugRightWorld);

    this.aimArmAtWorld(this.parts.LeftArm, this.leftPawDirection, mugLeftWorld, hold);
    this.aimArmAtWorld(this.parts.RightArm, this.rightPawDirection, mugRightWorld, hold);

    for (const leg of ['LeftLeg', 'RightLeg', 'LeftKnee', 'RightKnee', 'LeftFoot', 'RightFoot'] as const) {
      this.setOffset(leg, 0, 0, 0, 0, 0, 0);
    }
    this.setOffset('ScarfTail', 0, 0, 0, 0.08 * hold + breath * 0.04, 0, 0);
    this.setOffset('Tail', 0, 0, 0, 0.14, Math.sin(t * 9.5) * 0.24 * hold, 0);
  }

  /**
   * Procedural skiing, snowboarding, airborne, wipeout, recover & finish animations.
   */
  public updateRiding(dt: number, state: RiderState, weather?: WeatherState): void {
    this.updateSquash(dt);
    this.heldTangerineGroup.visible = false;
    this.rightSegmentMesh.visible = false;
    this.heldCocoaGroup.visible = false;
    this.eatTimer = 0;
    this.cocoaSipTimer = 0;
    this.wasEating = false;
    this.wasDrinkingCocoa = false;
    const safeDt = Number.isFinite(dt) ? clamp(dt, 0.001, 0.1) : 0;
    this.animTime += safeDt;

    if (this.activeGear !== state.gear) {
      this.setGear(state.gear);
    }

    // Align root with slope normal & downhill heading
    this.root.position.set(state.position.x, state.position.y, state.position.z);

    this.basisUp.set(state.surfaceNormal.x, state.surfaceNormal.y, state.surfaceNormal.z);
    if (state.finished || state.mode === 'air' || this.basisUp.lengthSq() < 1e-4) {
      this.basisUp.copy(this.worldUp);
    } else this.basisUp.normalize();

    this.basisForward.set(state.heading.x, state.heading.y, state.heading.z);
    if (this.basisForward.lengthSq() < 1e-4) this.basisForward.set(0, 0, 1);
    else this.basisForward.normalize();

    // Re-orthogonalize basis (right = up x forward) so det = +1
    this.basisRight.crossVectors(this.basisUp, this.basisForward);
    if (this.basisRight.lengthSq() < 1e-4) {
      this.basisRight.set(1, 0, 0);
    } else {
      this.basisRight.normalize();
    }
    this.basisForward.crossVectors(this.basisRight, this.basisUp).normalize();

    this.basisMat.makeBasis(this.basisRight, this.basisUp, this.basisForward);
    this.targetQuat.setFromRotationMatrix(this.basisMat);
    // Tightly hug the slope normal so skis stay planted on snow with zero floating lag
    // The loop already supplies a continuous moving frame. Lag would sink
    // the tips of the skis into the road on the vertical sections.
    if (state.inLoop) this.root.quaternion.copy(this.targetQuat);
    else this.root.quaternion.slerp(this.targetQuat, 1 - Math.exp(-32 * safeDt));

    if (state.finished) {
      this.modelPivot.visible = true;
      this.wasWipeout = false;
      this.wasInAir = false;
      this.smoothedAirSpin = 0;
      this.smoothedGrab = 0;
      this.smoothedFlipAngle = 0;
      this.smoothedFlipTuck = 0;
      this.prevSmoothedLean = 0;
      this.carveTransitionLift = 0;
      this.carveApexSquat = 0;
      this.lastFlipKind = 'none';
      this.animateFinish(safeDt);
      this.updateNoseLight(weather);
      this.updateSnowPuffs(safeDt);
      return;
    }

    if (state.mode === 'wipeout') {
      if (!this.wasWipeout) {
        this.wasWipeout = true;
        this.dodgeTimer = this.cheerTimer = 0;
        this.wasInAir = false;
        this.smoothedAirSpin = 0;
        this.smoothedGrab = 0;
        this.smoothedFlipAngle = 0;
        this.smoothedFlipTuck = 0;
        this.prevSmoothedLean = 0;
        this.carveTransitionLift = 0;
        this.carveApexSquat = 0;
        this.lastFlipKind = 'none';
        this.wipeoutRoll = 0;
        this.wipeoutPitch = 0;
        this.tumbleContacts = 0;
        this.tumbleSettled = false;
        const side = state.lastImpact?.dirX ?? state.edgeAngle;
        this.tumbleSide = side < 0 ? -1 : 1;
        this.spawnWipeoutPuff();
      }
      this.modelPivot.visible = true;
      this.animateWipeout(safeDt, state.speed, state.modeTimer);
      this.updateNoseLight(weather);
      this.updateSnowPuffs(safeDt);
      return;
    }

    if (state.mode === 'recover') {
      this.wasWipeout = false;
      this.wasInAir = false;
      this.smoothedAirSpin = 0;
      this.smoothedGrab = 0;
      this.smoothedFlipAngle = 0;
      this.smoothedFlipTuck = 0;
      this.prevSmoothedLean = 0;
      this.carveTransitionLift = 0;
      this.carveApexSquat = 0;
      this.lastFlipKind = 'none';
      this.modelPivot.visible = true;
      this.animateRecover(safeDt, state.modeTimer, state.protectTimer > 0);
      this.updateNoseLight(weather);
      this.updateSnowPuffs(safeDt);
      return;
    }

    this.wasWipeout = false;
    // Arcade shield blink while the quick get-up protection lasts
    this.modelPivot.visible = !(state.protectTimer > 0 && Math.floor(this.animTime * 15) % 3 === 0);

    const windMag = weather
      ? Math.hypot(weather.wind.x, weather.wind.y, weather.wind.z)
      : 3;
    const airSpeedFactor = clamp((state.speed + windMag * 0.5) / 28, 0, 1.3);
    const scarfFlutter = Math.sin(this.animTime * (12 + airSpeedFactor * 14)) * (0.14 + airSpeedFactor * 0.18);

    // Smooth core kinematic channels
    const targetBoardStance = state.gear === 'snowboard' ? 1 : 0;
    this.smoothedBoardStance = damp(this.smoothedBoardStance, targetBoardStance, 12, safeDt);
    this.smoothedLean = damp(this.smoothedLean, clamp(state.edgeAngle, -1.1, 1.1), 14, safeDt);
    const rawEdgeRate = safeDt > 1e-4 ? clamp((this.smoothedLean - this.prevSmoothedLean) / safeDt, -7, 7) : 0;
    this.prevSmoothedLean = this.smoothedLean;
    this.smoothedCrouch = damp(this.smoothedCrouch, state.grinding ? 0.83 : state.tuck * 0.8, 14, safeDt);
    // The knee spring is already smooth. Damping it again would swallow the landing.
    const squat = clamp(state.landingCompression, -0.15, 1);
    const crouchFactor = clamp(this.smoothedCrouch + squat * 0.7, -0.15, 1.15);
    this.dodgeTimer = Math.max(0, this.dodgeTimer - safeDt);
    this.cheerTimer = Math.max(0, this.cheerTimer - safeDt);
    const sway = -this.dodgeSide * Math.sin(Math.PI * this.dodgeTimer / DODGE_TIME);

    const hockeyYaw = state.gear === 'ski' ? state.brake * (this.smoothedLean >= 0 ? 0.42 : -0.42) : 0;
    const slide = state.grinding && state.railStyle === 'boardslide';
    this.smoothedYawOffset = damp(this.smoothedYawOffset, slide ? Math.PI / 2 : hockeyYaw, 14, safeDt);

    const inAir = state.mode === 'air';
    const flipAngleTarget = state.flipAngle ?? 0;
    const flipKind = state.flipKind ?? 'none';
    const flipping = inAir && (flipKind !== 'none' || Math.abs(flipAngleTarget) > 0.01);

    // Airborne 360° spins & flips: track cleanly in air, and wrap mod 2*PI on landing
    // so completed full rotations damp smoothly to 0 without unwinding backwards!
    if (inAir) {
      this.smoothedAirSpin = damp(this.smoothedAirSpin, state.airSpinAngle, 22, safeDt);
      this.smoothedFlipAngle = damp(this.smoothedFlipAngle, flipAngleTarget, 24, safeDt);
      if (flipKind !== 'none') this.lastFlipKind = flipKind;
    } else {
      if (this.wasInAir) {
        const twoPi = Math.PI * 2;
        let wrapped = ((this.smoothedAirSpin % twoPi) + twoPi) % twoPi;
        if (wrapped > Math.PI) wrapped -= twoPi;
        this.smoothedAirSpin = wrapped;

        let wrappedFlip = ((this.smoothedFlipAngle % twoPi) + twoPi) % twoPi;
        if (wrappedFlip > Math.PI) wrappedFlip -= twoPi;
        this.smoothedFlipAngle = wrappedFlip;
      }
      this.smoothedAirSpin = damp(this.smoothedAirSpin, 0, 14, safeDt);
      this.smoothedFlipAngle = damp(this.smoothedFlipAngle, 0, 16, safeDt);
      if (Math.abs(this.smoothedFlipAngle) < 0.02) this.lastFlipKind = 'none';
    }
    this.wasInAir = inAir;

    const grabTarget = inAir && state.isGrabbing ? 1 : 0;
    this.smoothedGrab = damp(this.smoothedGrab, grabTarget, 16, safeDt);
    const grab = this.smoothedGrab;
    const gw = this.grabWeights;
    for (const kind of GRAB_KINDS) {
      const target = inAir && state.isGrabbing && state.grabKind === kind ? 1 : 0;
      gw[kind] = damp(gw[kind], target, 16, safeDt);
    }

    const flipTuckTarget = flipping ? 1 : 0;
    this.smoothedFlipTuck = damp(this.smoothedFlipTuck, flipTuckTarget, 16, safeDt);
    const flipTuck = this.smoothedFlipTuck;
    const activeFlipKind = flipKind !== 'none' ? flipKind : this.lastFlipKind;

    // CRITICAL: Keep modelPivot planted flush at Y=0 and rotation.z=0 on ground so skis/snowboard NEVER float!
    // During an airborne flip, rotate cleanly around center-of-mass (~0.72m up) with cork roll for ski Misty Flip.
    const flipPitch = this.smoothedFlipAngle;
    const flipLiftY = flipTuck > 0.005 ? 0.72 * (1 - Math.cos(flipPitch)) * flipTuck : 0;
    const mistyRollZ = activeFlipKind === 'misty' ? Math.sin(flipPitch) * 0.72 * flipTuck : 0;
    const baseAirPitch = inAir ? -0.14 - grab * 0.10 : state.grinding && state.railStyle === 'nosepress' ? 0.14 : 0;

    const saucerSpin = state.gear === 'saucer' ? (state.saucerSpinAngle ?? 0) : 0;
    this.modelPivot.rotation.order = 'YXZ';
    this.modelPivot.position.y = flipTuck > 0.005 ? flipLiftY : damp(this.modelPivot.position.y, 0, 18, safeDt);
    this.modelPivot.rotation.x = Math.abs(flipPitch) > 0.005
      ? baseAirPitch + flipPitch
      : damp(this.modelPivot.rotation.x, baseAirPitch, 12, safeDt);
    this.modelPivot.rotation.y = this.smoothedYawOffset + this.smoothedAirSpin + saucerSpin;
    this.modelPivot.rotation.z = Math.abs(mistyRollZ) > 0.005
      ? mistyRollZ
      : damp(this.modelPivot.rotation.z, 0, 18, safeDt);

    const lean = this.smoothedLean;
    const absLean = Math.abs(lean);
    // Speed lets the rider lie into the arc: hips drop inside it and the inner paw reaches for the snow
    const depth = inAir ? 0 : absLean * clamp((state.speed - 8) / 14, 0, 1);
    const groundedCarve = !inAir && !state.grinding;
    const speedFactor = clamp((state.speed - 5) / 10, 0, 1);
    const targetTransitionLift = groundedCarve && absLean < 0.45 && Math.abs(rawEdgeRate) > 0.6
      ? clamp((Math.abs(rawEdgeRate) - 0.6) / 3.8, 0, 1) * (1 - absLean / 0.45) * 0.068 * speedFactor
      : 0;
    this.carveTransitionLift = damp(this.carveTransitionLift, targetTransitionLift, 16, safeDt);
    const targetApexSquat = groundedCarve
      ? clamp(state.carveFlow * 0.055 + absLean * depth * 0.045, 0, 0.095)
      : 0;
    this.carveApexSquat = damp(this.carveApexSquat, targetApexSquat, 10, safeDt);

    if (state.gear === 'ski') {
      // Real athletic semi-bent alpine ski stance ("на полусогнутых"):
      // Hips unweight/extend on fast edge switches and squat deeper into G-load at carve apex,
      // while exact 2-bone IK keeps BOTH boots firmly locked inside the bindings!
      const skiFlipTuck = flipTuck;
      const isMisty = activeFlipKind === 'misty';
      const hipDropY = Math.max(DEEPEST_SQUAT,
        -(0.14 + crouchFactor * 0.12 + squat * 0.13 + absLean * 0.055 + depth * 0.055 + this.carveApexSquat + (inAir ? 0.06 : 0) + grab * 0.16 + skiFlipTuck * 0.22)
        + this.carveTransitionLift);
      const hipShiftX = lean * (0.17 + depth * 0.11 + state.carveFlow * 0.04) + sway * 0.05;
      // Method arches the back with the skis kicked up behind, a tail grab folds forward over them.
      const tuckPitch = 0.24 + crouchFactor * 0.42 + absLean * 0.06 + grab * 0.32 + skiFlipTuck * (isMisty ? 0.36 : 0.46)
        - gw.method * 0.62 + gw.tail * 0.12;
      const torsoRollZ = -lean * (0.21 + depth * 0.14) - rawEdgeRate * 0.018 - sway * 0.34 + (isMisty ? skiFlipTuck * 0.24 : 0) + gw.method * 0.22;

      // Grounded skis: each ski stays at Y=0 (+ edge half-width micro-lift so steel edge sits right ON the snow!)
      // In air with grab or ski flip: skis cross/spread stylishly!
      const skiEdgeRoll = inAir ? 0 : -lean * 0.52;
      const skiEdgeLift = Math.abs(Math.sin(skiEdgeRoll)) * 0.052;
      const skiCrossYaw = (gw.mute + gw.indy * 0.6) * 0.28 - gw.method * 0.12 + skiFlipTuck * (isMisty ? -0.24 : 0.22);
      const skiAirPitch = -(gw.mute + gw.indy) * 0.14 - gw.tail * 0.48 + gw.method * 0.34
        + skiFlipTuck * (isMisty ? 0.18 : 0.26);
      const skiGrabRoll = gw.method * 0.55;
      this.setOffset('SkisGroup', 0, grab * 0.09 + skiFlipTuck * 0.14, 0, 0, 0, 0);
      this.setOffset('SkiLeft', -skiFlipTuck * (isMisty ? 0.06 : 0.02), skiEdgeLift, 0, skiAirPitch, skiCrossYaw, skiEdgeRoll - skiFlipTuck * 0.12 + skiGrabRoll);
      this.setOffset('SkiRight', skiFlipTuck * (isMisty ? 0.06 : 0.02), skiEdgeLift, 0, skiAirPitch, -skiCrossYaw, skiEdgeRoll + skiFlipTuck * 0.12 + skiGrabRoll);

      // Torso crouches down & leans into turn with alpine counter-angulation toward the fall line
      this.setOffset(
        'Torso',
        hipShiftX,
        hipDropY,
        -0.05 - crouchFactor * 0.05 + grab * 0.04,
        tuckPitch - (inAir ? 0.12 : 0),
        -lean * (0.22 + depth * 0.14),
        torsoRollZ,
      );

      // Head stays level & looks into the turn
      this.setOffset(
        'Head',
        0,
        0,
        0,
        -tuckPitch * 0.72,
        lean * 0.22,
        -torsoRollZ * 0.85,
      );
      this.setOffset('Antlers', 0, 0, 0, 0, 0, Math.sin(this.animTime * 8) * 0.02 * airSpeedFactor);
      // Bouncy striped hat & pom-pom streaming backward in wind & flying upward on grabs!
      this.setOffset(
        'HatTip',
        0,
        0,
        0,
        -0.15 - airSpeedFactor * 0.32 + Math.sin(this.animTime * 9.5) * (0.08 + airSpeedFactor * 0.10) + grab * 0.62,
        Math.sin(this.animTime * 7.2) * 0.10,
        -lean * 0.28 + (inAir ? 0.22 : 0) + grab * 0.26,
      );

      // Exact 2-bone analytical leg IK locking BOTH boots firmly inside the grounded ski bindings!
      const footLiftAir = (inAir ? 0.05 : 0) + grab * 0.11 + gw.method * 0.16 + skiFlipTuck * 0.15;
      this.solveLegIK('LeftLeg', 'LeftKnee', 'LeftFoot', -0.145 - skiFlipTuck * (isMisty ? 0.05 : 0), 0.095 + skiEdgeLift + footLiftAir, 0.01, skiEdgeRoll, tuckPitch, torsoRollZ);
      this.solveLegIK('RightLeg', 'RightKnee', 'RightFoot', 0.145 + skiFlipTuck * (isMisty ? 0.05 : 0), 0.095 + skiEdgeLift + footLiftAir, 0.01, skiEdgeRoll, tuckPitch, torsoRollZ);

      // Arms forward holding ski poles out to the sides; during mid-air grab, hands reach down toward crossed ski tips!
      const tuckArms = clamp(state.tuck, 0, 1);
      const baseSpread = inAir ? 0.75 : lerp(0.42, 0.16, tuckArms) + absLean * 0.16 + Math.max(0, squat) * 0.5;
      const baseFwd = inAir ? -0.55 : lerp(-0.52, -0.92, tuckArms);
      // Per-grab paw targets [forward swing, spread]: Mute reaches both paws to the crossed tips,
      // Indy grabs with the right paw and throws the left one up, Method reaches back with the
      // left paw and punches the right one skyward, Tail reaches both paws back to the tails.
      const grabArm = (fwd: number, spread: number, targets: Array<[number, number, number]>) => {
        let f = fwd, sp = spread;
        for (const [w, tf, ts] of targets) {
          f += w * (tf - fwd);
          sp += w * (ts - spread);
        }
        return [f - skiFlipTuck * 0.45, sp + skiFlipTuck * (isMisty ? 0.35 : -0.25)] as const;
      };
      const [leftFwd, leftSpread] = grabArm(baseFwd, baseSpread, [
        [gw.mute, -1.28, -0.14], [gw.indy, -2.2, 1.3], [gw.method, 0.6, 0.3], [gw.tail, 0.85, 0.35],
      ]);
      const [rightFwd, rightSpread] = grabArm(baseFwd, baseSpread, [
        [gw.mute, -1.28, -0.14], [gw.indy, -1.28, -0.14], [gw.method, -2.6, 0.9], [gw.tail, 0.85, 0.35],
      ]);
      // Subtle asymmetric carve counter-balance: inner paw reaches slightly lower toward the snow, outer arm opens up
      const carveArmBias = groundedCarve && grab < 0.05 ? lean * depth : 0;
      this.setOffset('LeftArm', 0, 0, 0, leftFwd - carveArmBias * 0.18, -0.18 + gw.mute * 0.26, -(leftSpread - carveArmBias * 0.16));
      this.setOffset('RightArm', 0, 0, 0, rightFwd + carveArmBias * 0.18, 0.18 - (gw.mute + gw.indy) * 0.26, rightSpread + carveArmBias * 0.16);
      this.setOffset('SkiPoleLeft', 0, 0, 0, 0.18 + grab * 0.35, -0.22, -0.18);
      this.setOffset('SkiPoleRight', 0, 0, 0, 0.18 + grab * 0.35, 0.22, 0.18);
    } else if (state.gear === 'snowboard') {
      // AUTHENTIC REGULAR-STANCE SNOWBOARDING:
      // Board points LONGITUDINALLY downhill (+Z)! Toes face -X (screen-right), heels face +X (screen-left).
      // lean < 0 (turning screen-right toward -X) = TOE-SIDE carve!
      // lean > 0 (turning screen-left toward +X)  = HEEL-SIDE carve!
      const airTuck = inAir ? clamp(state.airborneTime * 2.4, 0, 1) * 0.28 : 0;
      const isHeelSide = lean > 0;

      // Board stays planted ON the snow: lift center by halfWidth * sin(|edgeRoll|) so carving steel edge
      // rides cleanly ON Y=0.012 and NEVER sinks underground!
      // During mid-air Indy Grab or Backflip, board lifts & tucks tightly!
      const boardFlipTuck = flipTuck;
      // Method: the board is tweaked up behind on its heel edge; Tail: the nose is pulled skyward.
      const boardEdgeRoll = inAir ? grab * 0.22 + gw.method * 0.62 + boardFlipTuck * 0.16 : -lean * 0.56;
      const boardEdgeLift = Math.abs(Math.sin(boardEdgeRoll)) * 0.142 + 0.010 + grab * 0.08 + gw.method * 0.16 + boardFlipTuck * 0.14;
      // Subtle tail drift angle when braking hard (speed-check heel/toe skid)
      const skidYaw = state.brake * 0.52;
      this.setOffset('SnowboardGroup', 0, boardEdgeLift, 0, -grab * 0.14 - gw.tail * 0.34 - boardFlipTuck * 0.18, skidYaw, boardEdgeRoll);

      // Regular stance: Torso rotated -1.42 rad (~-81 deg around Y) so chest faces -X (toes) and
      // +X hip (RightLeg node = character's left leg) sits forward at +Z, -X hip sits back at -Z!
      // Subtle counter-rotation into turns for realistic snowboard flow.
      const boardYaw = -1.42 + skidYaw * 0.85 - lean * (0.24 + depth * 0.08);
      // Heel-side squats deeper backward over heels; toe-side drives knees & hips over toes!
      // Edge-to-edge unweighting extends knees cleanly, carve apex G-load deepens the flex!
      const hipDropY = Math.max(DEEPEST_SQUAT,
        -(0.16 + crouchFactor * 0.11 + squat * 0.12 + (isHeelSide ? absLean * 0.085 : absLean * 0.055) + depth * 0.055 + this.carveApexSquat + airTuck * 0.10 + grab * 0.18 + boardFlipTuck * 0.20)
        + this.carveTransitionLift);
      const hipShiftX = lean * (0.19 + depth * 0.11 + state.carveFlow * 0.04) + sway * 0.05; // shifts center of mass cleanly over carving edge!
      // Local Torso pitch/roll in sideways Regular frame:
      // Torso forward (+Z_torso) points toward -X_world (toe-side), so positive X_torso pitch leans over toes!
      const toeLeanPitch = 0.14 + crouchFactor * 0.18 + (-lean) * (0.31 + depth * 0.08) + airTuck * 0.20 + grab * 0.42 + boardFlipTuck * 0.28
        - gw.method * 0.78;
      const counterBankZ = lean * 0.09 + rawEdgeRate * 0.015;

      this.setOffset(
        'Torso',
        hipShiftX,
        hipDropY + boardEdgeLift,
        -0.02,
        toeLeanPitch,
        boardYaw,
        counterBankZ,
      );
      // Sideways lean of the whole body. The angles above turn with the sideways stance, so this one is applied
      // in the board's frame, before the legs are solved.
      this.parts.Torso?.quaternion.premultiply(
        this.rollQuat.setFromAxisAngle(this.rollAxis, -lean * depth * 0.2 - sway * 0.34),
      );

      // Head looks downhill (+Z) over the front shoulder into the turn!
      this.setOffset(
        'Head',
        0,
        0,
        0,
        -toeLeanPitch * 0.45 - grab * 0.18,
        -boardYaw * 0.88 + lean * 0.20,
        -counterBankZ * 0.5,
      );
      this.setOffset('Antlers', 0, 0, 0, 0, 0, Math.sin(this.animTime * 9) * 0.025 * airSpeedFactor);
      // Hat pom-pom flies upward during mid-air grab!
      this.setOffset(
        'HatTip',
        0,
        0,
        0,
        -0.16 - airSpeedFactor * 0.34 + Math.sin(this.animTime * 9.5) * (0.08 + airSpeedFactor * 0.11) + grab * 0.72,
        Math.sin(this.animTime * 7.2) * 0.12,
        -lean * 0.26 + (inAir ? 0.25 : 0) + grab * 0.34,
      );

      // EXACT 2-BONE LEG IK locking BOTH boots directly into the front (+Z=0.24) and back (-Z=0.24) bindings!
      // Rotate binding targets by skidYaw so boots stay glued even during sideways speed-check braking!
      const cosS = Math.cos(skidYaw);
      const sinS = Math.sin(skidYaw);
      const frontZ = 0.24 * cosS;
      const frontX = 0.24 * sinS;
      const backZ = -0.24 * cosS;
      const backX = -0.24 * sinS;
      const bootY = 0.105 + boardEdgeLift + (inAir ? 0.02 : 0) + grab * 0.05 + boardFlipTuck * 0.06;

      // Under boardYaw = -1.42 rad, RightLeg (+X_torso) is at the FRONT (+Z_world), LeftLeg (-X_torso) is at the BACK (-Z_world)!
      this.solveLegIK('RightLeg', 'RightKnee', 'RightFoot', frontX, bootY, frontZ, 0, toeLeanPitch * 0.65, 0);
      this.solveLegIK('LeftLeg', 'LeftKnee', 'LeftFoot', backX, bootY, backZ, 0, toeLeanPitch * 0.65, 0);

      // Indy Grab: Right paw reaches down to grab the toe edge of the board while left arm extends out for style!
      // Method: the front paw reaches back to the heel edge while the back paw punches up.
      // Tail: the back paw reaches down to the tail and the front paw points the way.
      const indyGrab = gw.indy;
      const boardArmBias = groundedCarve && grab < 0.05 ? lean * depth : 0;
      this.setOffset(
        'RightArm',
        0,
        -indyGrab * 0.04,
        indyGrab * 0.05,
        -0.28 - airTuck * 0.35 - indyGrab * 1.18 - gw.method * 0.32 - gw.tail * 1.3 + boardArmBias * 0.22,
        0.18 + indyGrab * 0.24,
        0.78 + absLean * 0.22 + boardArmBias * 0.18 - indyGrab * 0.94 - gw.method * 1.18 + gw.tail * 0.12,
      );
      this.setOffset(
        'LeftArm',
        0,
        0,
        0,
        -0.24 - airTuck * 0.25 - indyGrab * 0.30 - gw.method * 2.1 - gw.tail * 1.05 - boardArmBias * 0.22,
        -0.18 - indyGrab * 0.15,
        -0.82 - absLean * 0.24 + boardArmBias * 0.18 - indyGrab * 0.32 - gw.method * 0.38 + gw.tail * 0.5,
      );
    } else if (state.gear === 'sled') {
      // SEATED ALPINE TOBOGGAN SLED POSE:
      // Rudolf sits solidly on the red sled cushion (~0.29m up), legs extended forward resting
      // along the oak side rails, leaning into turns & gripping the front steering rope!
      const sledRoll = inAir ? 0 : -lean * 0.26;
      const sledLift = Math.abs(Math.sin(sledRoll)) * 0.24;
      // Superman: Rudolf flies out flat behind the sled, paws on the front horns, legs streaming back.
      const superman = gw.superman;
      this.setOffset('Rudolf_Sled', 0, sledLift + superman * 0.06, 0, -superman * 0.2, 0, sledRoll);

      const tuckPitch = 0.08 + crouchFactor * 0.36 + flipTuck * 0.42 + superman * 1.12;
      this.setOffset(
        'Torso',
        lean * 0.09 + sway * 0.05,
        -0.31 + sledLift + superman * 0.34 - Math.max(0, squat) * 0.05,
        -0.06 - superman * 0.32,
        tuckPitch,
        -lean * 0.10,
        -lean * (0.28 + depth * 0.14) - sway * 0.34,
      );
      this.setOffset('Head', 0, 0, 0, -tuckPitch * 0.65 - superman * 0.42, lean * 0.24, lean * 0.18);
      this.setOffset('Antlers', 0, 0, 0, 0, 0, Math.sin(this.animTime * 9) * 0.025 * airSpeedFactor);
      this.setOffset(
        'HatTip',
        0,
        0,
        0,
        -0.18 - airSpeedFactor * 0.34 + Math.sin(this.animTime * 10) * (0.07 + airSpeedFactor * 0.1) + grab * 0.55,
        Math.sin(this.animTime * 7) * 0.12,
        -lean * 0.28,
      );
      // Legs bent forward & hooves planted near the front curved oak horns (or dragging slightly to brake!)
      const brakeHeel = state.brake * 0.22;
      const legSwing = lerp(-1.28 + brakeHeel, 0.22, superman);
      const legSpread = 0.12 + superman * 0.22;
      this.setOffset('LeftLeg', 0, 0.03, 0.04, legSwing, 0.14, legSpread);
      this.setOffset('RightLeg', 0, 0.03, 0.04, legSwing, -0.14, -legSpread);
      this.setOffset('LeftKnee', 0, 0, 0, lerp(0.42, 0.06, superman), 0, 0);
      this.setOffset('RightKnee', 0, 0, 0, lerp(0.42, 0.06, superman), 0, 0);
      // Both paws grip the braided steering rope, stretching far forward in a Superman.
      const ropeReach = -0.92 - superman * 0.86;
      this.setOffset('LeftArm', 0, 0, 0, ropeReach, -0.22, 0.24 + lean * 0.18 - superman * 0.1);
      this.setOffset('RightArm', 0, 0, 0, ropeReach, 0.22, -0.24 + lean * 0.18 + superman * 0.1);
    } else if (state.gear === 'saucer') {
      // SEATED FESTIVE SNOW SAUCER POSE:
      // Rudolf tucks playfully right inside the curved crimson-gold snow disc, holding both rim handles
      // while the saucer spins merrily around turns and ice!
      const saucerTilt = inAir ? 0 : -lean * 0.22;
      const saucerLift = Math.abs(Math.sin(saucerTilt)) * 0.22;
      // Hands up: both paws thrown to the sky, leaning back with a cheering antler wiggle.
      const handsUp = gw.hands_up;
      this.setOffset('Rudolf_Saucer', 0, saucerLift + handsUp * 0.05, 0, -handsUp * 0.2, 0, saucerTilt);

      const tuckPitch = 0.06 + crouchFactor * 0.34 + flipTuck * 0.48 - handsUp * 0.34;
      this.setOffset(
        'Torso',
        lean * 0.06 + sway * 0.05,
        -0.44 + saucerLift + handsUp * 0.1 - Math.max(0, squat) * 0.04,
        -0.02,
        tuckPitch,
        0,
        -lean * 0.20 - sway * 0.34,
      );
      this.setOffset('Head', 0, 0, 0, -tuckPitch * 0.58 - handsUp * 0.22, lean * 0.22, lean * 0.14);
      this.setOffset('Antlers', 0, 0, 0, 0, 0,
        Math.sin(this.animTime * 10) * 0.03 * airSpeedFactor + Math.sin(this.animTime * 15) * 0.14 * handsUp);
      this.setOffset(
        'HatTip',
        0,
        0,
        0,
        -0.20 - airSpeedFactor * 0.36 + Math.sin(this.animTime * 11) * (0.09 + airSpeedFactor * 0.12) + grab * 0.65,
        Math.sin(this.animTime * 8) * 0.16,
        -lean * 0.30,
      );
      // Tucked cross-legged / knees-up inside the round bowl
      this.setOffset('LeftLeg', 0, 0.04, 0.03, -1.42, 0.32, 0.24);
      this.setOffset('RightLeg', 0, 0.04, 0.03, -1.42, -0.32, -0.24);
      this.setOffset('LeftKnee', 0, 0, 0, 0.95, 0, 0);
      this.setOffset('RightKnee', 0, 0, 0, 0.95, 0, 0);
      // Both paws holding the left/right arched rim handles tightly!
      const armRaise = lerp(-0.62, -2.85, handsUp);
      this.setOffset('LeftArm', 0, 0, 0, armRaise, -0.15, lerp(0.56, 0.3, handsUp));
      this.setOffset('RightArm', 0, 0, 0, armRaise, 0.15, lerp(-0.56, -0.3, handsUp));
    }

    if (state.grinding) {
      const sway = Math.sin((state.grindTime ?? 0) * 9) * 0.16;
      this.setOffset('LeftArm', 0, 0, 0, -0.18, -0.15, -1.32 + sway);
      this.setOffset('RightArm', 0, 0, 0, -0.18, 0.15, 1.32 + sway);
    }

    // Reactions layered over whatever the gear pose has just set. The legs are solved already, so only
    // the head, hat and paws may move from here on.
    this.nudge('HatTip', squat * 0.6, 0, 0);
    this.nudge('Head', -Math.max(0, squat) * 0.16, -sway * 0.6, 0);
    if (state.gear !== 'sled' && state.gear !== 'saucer' && depth > 0.3 && !state.grinding) {
      // +X is the right paw's side
      this.reach(lean > 0 ? 'RightArm' : 'LeftArm', -0.1, 1.05, (depth - 0.3) * 0.9);
    }
    if (this.cheerTimer > 0) {
      const lift = Math.sin(Math.PI * Math.min(1, 1.25 * (1 - this.cheerTimer / CHEER_TIME)));
      // Always the paw the chase camera can see: a snowboarder rides with the right one in front
      this.reach(state.gear === 'snowboard' ? 'LeftArm' : 'RightArm', -2.9, 0.35, lift);
      this.nudge('Head', -lift * 0.2, 0, 0);
      this.nudge('Antlers', 0, 0, Math.sin(this.animTime * 26) * 0.1 * lift);
    }

    // Spring-damper physical scarf streaming in wind + carving centrifugal G-force + jump inertia
    const windLat = weather ? clamp(weather.wind.x * 0.04, -0.35, 0.35) : 0;
    const targetScarfPitch = 0.36 + airSpeedFactor * 0.98 + (inAir ? 0.32 : 0) + squat * 0.7 + scarfFlutter * 0.28;
    const targetScarfRoll = clamp(-this.smoothedLean * 0.48 - state.lateralSkid * 0.065 + windLat, -0.95, 0.95);
    const targetScarfYaw = scarfFlutter * 1.15 - state.yawRate * 0.14;
    const kScarf = 64;
    const cScarf = 9.5;
    this.scarfPitchVel += ((targetScarfPitch - this.scarfPitch) * kScarf - this.scarfPitchVel * cScarf) * safeDt;
    this.scarfPitch += this.scarfPitchVel * safeDt;
    this.scarfRollVel += ((targetScarfRoll - this.scarfRoll) * kScarf - this.scarfRollVel * cScarf) * safeDt;
    this.scarfRoll += this.scarfRollVel * safeDt;
    this.scarfYawVel += ((targetScarfYaw - this.scarfYaw) * kScarf - this.scarfYawVel * cScarf) * safeDt;
    this.scarfYaw += this.scarfYawVel * safeDt;

    this.setOffset(
      'ScarfTail',
      0,
      0,
      0,
      clamp(this.scarfPitch, -0.2, 1.85),
      clamp(this.scarfYaw, -0.9, 0.9),
      clamp(this.scarfRoll, -1.05, 1.05),
    );
    this.setOffset('Tail', 0, 0, 0, 0.15, Math.sin(this.animTime * 10) * 0.15, 0);

    this.updateNoseLight(weather);
    this.updateSnowPuffs(safeDt);
  }

  public updateFinish(dt: number, weather?: WeatherState, position?: Vec3, age = 0): void {
    this.updateSquash(dt);
    if (position) this.root.position.set(position.x, position.y, position.z);
    const safeDt = Number.isFinite(dt) ? clamp(dt, 0.001, 0.1) : 0;
    this.modelPivot.visible = true;
    this.animTime += safeDt;
    this.targetQuat.setFromAxisAngle(this.worldUp, 2.65 * THREE.MathUtils.smoothstep(age, 0.48, 1.24));
    this.root.quaternion.slerp(this.targetQuat, 1 - Math.exp(-32 * safeDt));
    this.animateFinish(safeDt);
    this.updateNoseLight(weather);
    this.updateSnowPuffs(safeDt);
  }

  public dispose(): void {
    this.root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.geometry?.dispose();
        if (Array.isArray(mesh.material)) {
          mesh.material.forEach((m) => m.dispose());
        } else {
          mesh.material?.dispose();
        }
      }
    });
    this.customHats.clear();
  }

  /**
   * Comic arcade tumble: head-over-heels somersaults with a sideways cartwheel, a snow puff
   * on every bounce, windmilling paws and flopping antlers/hat — then a dizzy sit in the snow.
   */
  private animateWipeout(dt: number, speed: number, modeTimer: number): void {
    const TUMBLE_TIME = 0.9;
    if (modeTimer < TUMBLE_TIME && !this.tumbleSettled) {
      const energy = 1 - modeTimer / TUMBLE_TIME;
      const rate = (7 + clamp(speed, 0, 20) * 0.3) * (0.35 + 0.65 * energy);
      this.wipeoutPitch += dt * rate;
      this.wipeoutRoll += dt * rate * 0.45 * this.tumbleSide;
      const contacts = Math.floor(this.wipeoutPitch / Math.PI);
      if (contacts > this.tumbleContacts) {
        this.tumbleContacts = contacts;
        this.spawnTumblePuff(0.5 + 0.5 * energy);
      }
      this.modelPivot.position.y = 0.3 + Math.abs(Math.sin(this.wipeoutPitch)) * (0.25 + 0.4 * energy);
      this.modelPivot.rotation.set(this.wipeoutPitch, Math.sin(this.wipeoutRoll * 0.5) * 0.5, this.wipeoutRoll);

      const windmill = this.animTime * 16;
      const scissor = Math.sin(this.animTime * 14);
      this.setOffset('Torso', 0, 0, 0, 0.35, 0, 0);
      this.setOffset('Head', 0, 0, 0, -0.3, Math.sin(this.animTime * 11) * 0.5, Math.cos(this.animTime * 9) * 0.25);
      this.setOffset('Antlers', 0, 0, 0, 0, 0, Math.sin(this.animTime * 22) * 0.25);
      this.setOffset('HatTip', 0, 0, 0, 0.9 + Math.sin(this.animTime * 17) * 0.5, Math.sin(this.animTime * 13) * 0.3, 0.4);
      this.setOffset('LeftArm', 0, 0, 0, -1.4 + Math.sin(windmill) * 1.2, 0, 1.2);
      this.setOffset('RightArm', 0, 0, 0, -1.4 + Math.sin(windmill + Math.PI) * 1.2, 0, -1.2);
      this.setOffset('LeftLeg', 0, 0, 0, scissor * 0.8, 0, 0.35);
      this.setOffset('RightLeg', 0, 0, 0, -scissor * 0.8, 0, -0.35);
      this.setOffset('LeftKnee', 0, 0, 0, 0.6, 0, 0);
      this.setOffset('RightKnee', 0, 0, 0, 0.6, 0, 0);
      this.setOffset('ScarfTail', 0, 0, 0, 1.1, Math.sin(windmill) * 0.6, 0);
      this.setOffset('Tail', 0, 0, 0, 0.3, Math.sin(this.animTime * 20) * 0.4, 0);
      return;
    }

    if (!this.tumbleSettled) {
      // Unwrap so the body settles the short way round instead of unspinning every somersault.
      const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
      this.tumbleSettled = true;
      this.wipeoutPitch = wrap(this.wipeoutPitch);
      this.wipeoutRoll = wrap(this.wipeoutRoll);
      this.spawnTumblePuff(0.6);
    }
    // Dizzy sit in the snow, head circling, until the rider is reset or gets up.
    this.wipeoutPitch = damp(this.wipeoutPitch, -0.2, 8, dt);
    this.wipeoutRoll = damp(this.wipeoutRoll, 0, 8, dt);
    this.modelPivot.position.y = damp(this.modelPivot.position.y, 0.05, 10, dt);
    this.modelPivot.rotation.set(this.wipeoutPitch, Math.sin(this.animTime * 5) * 0.12, this.wipeoutRoll);

    const dizzy = this.animTime * 6;
    this.setOffset('Torso', 0, -0.12, 0, -0.15, 0, Math.sin(dizzy) * 0.06);
    this.setOffset('Head', 0, 0, 0, -0.1, Math.sin(dizzy) * 0.4, Math.cos(dizzy) * 0.22);
    this.setOffset('Antlers', 0, 0, 0, 0, 0, Math.sin(dizzy * 1.5) * 0.12);
    this.setOffset('HatTip', 0, 0, 0, 0.5 + Math.sin(dizzy) * 0.1, 0, 0.3);
    this.setOffset('LeftArm', 0, 0, 0, -0.3, 0, 1.0);
    this.setOffset('RightArm', 0, 0, 0, -0.3, 0, -1.0);
    this.setOffset('LeftLeg', 0, 0, 0, -1.35, 0, 0.25);
    this.setOffset('RightLeg', 0, 0, 0, -1.35, 0, -0.25);
    this.setOffset('LeftKnee', 0, 0, 0, 0.2, 0, 0);
    this.setOffset('RightKnee', 0, 0, 0, 0.2, 0, 0);
    this.setOffset('ScarfTail', 0, 0, 0, 0.3, Math.sin(dizzy) * 0.2, 0);
    this.setOffset('Tail', 0, 0, 0, 0.1, Math.sin(this.animTime * 3) * 0.2, 0);
  }

  private animateRecover(dt: number, modeTimer: number, quick: boolean): void {
    if (quick) {
      // Quick get-up: springy hop back onto the gear with paws thrown up — "ta-da!"
      const hop = Math.sin(clamp(modeTimer / QUICK_RESET, 0, 1) * Math.PI);
      this.modelPivot.position.y = hop * 0.55;
      this.modelPivot.rotation.x = damp(this.modelPivot.rotation.x, 0, 24, dt);
      this.modelPivot.rotation.y = damp(this.modelPivot.rotation.y, 0, 24, dt);
      this.modelPivot.rotation.z = damp(this.modelPivot.rotation.z, 0, 24, dt);
      this.setOffset('Torso', 0, 0, 0, -0.1 * hop, 0, 0);
      this.setOffset('Head', 0, 0, 0, -0.25 * hop, 0, 0);
      this.setOffset('Antlers', 0, 0, 0, 0, 0, Math.sin(this.animTime * 20) * 0.15 * hop);
      this.setOffset('LeftArm', 0, 0, 0, -0.3 - 2.2 * hop, 0, 0.35 + 0.2 * hop);
      this.setOffset('RightArm', 0, 0, 0, -0.3 - 2.2 * hop, 0, -0.35 - 0.2 * hop);
      this.setOffset('LeftLeg', 0, 0, 0, -0.6 * hop, 0, 0);
      this.setOffset('RightLeg', 0, 0, 0, -0.6 * hop, 0, 0);
      this.setOffset('LeftKnee', 0, 0, 0, 0.8 * hop, 0, 0);
      this.setOffset('RightKnee', 0, 0, 0, 0.8 * hop, 0, 0);
      this.setOffset('ScarfTail', 0, 0, 0, 0.2 + 0.6 * hop, 0, 0);
      return;
    }
    // Smooth stand-up interpolation back to neutral stance
    const t = clamp(1 - modeTimer, 0, 1);
    this.modelPivot.position.y = damp(this.modelPivot.position.y, 0, 10, dt);
    this.modelPivot.rotation.x = damp(this.modelPivot.rotation.x, 0, 10, dt);
    this.modelPivot.rotation.y = damp(this.modelPivot.rotation.y, 0, 10, dt);
    this.modelPivot.rotation.z = damp(this.modelPivot.rotation.z, 0, 10, dt);

    const crouch = (1 - t) * 0.35;
    this.setOffset('Torso', 0, -crouch * 0.3, 0, crouch, 0, 0);
    this.setOffset('Head', 0, 0, 0, -crouch * 0.5, 0, 0);
    this.setOffset('LeftArm', 0, 0, 0, -0.3, 0, 0.35);
    this.setOffset('RightArm', 0, 0, 0, -0.3, 0, -0.35);
    this.setOffset('LeftLeg', 0, 0, 0, -crouch, 0, 0);
    this.setOffset('RightLeg', 0, 0, 0, -crouch, 0, 0);
    this.setOffset('ScarfTail', 0, 0, 0, 0.2, 0, 0);
  }

  private animateFinish(dt: number): void {
    const hopCycle = Math.abs(Math.sin(this.animTime * 4.2));
    const antlerCheer = Math.sin(this.animTime * 8.4) * 0.14;

    this.modelPivot.position.y = damp(this.modelPivot.position.y, hopCycle * 0.32, 16, dt);
    this.modelPivot.rotation.x = damp(this.modelPivot.rotation.x, 0, 10, dt);
    this.modelPivot.rotation.y = damp(this.modelPivot.rotation.y, Math.sin(this.animTime * 2.1) * 0.25, 10, dt);
    this.modelPivot.rotation.z = damp(this.modelPivot.rotation.z, 0, 10, dt);

    this.setOffset('Torso', 0, 0, 0, -0.06, 0, antlerCheer * 0.35);
    this.setOffset('Head', 0, 0, 0, -0.18, Math.sin(this.animTime * 4.2) * 0.2, antlerCheer);
    this.setOffset('Antlers', 0, 0, 0, 0, 0, antlerCheer * 1.2);
    this.setOffset('LeftArm', 0, 0, 0, -2.55, 0, 0.42 + hopCycle * 0.25);
    this.setOffset('RightArm', 0, 0, 0, -2.55, 0, -0.42 - hopCycle * 0.25);
    this.setOffset('LeftLeg', 0, 0, 0, -hopCycle * 0.35, 0, 0.08);
    this.setOffset('RightLeg', 0, 0, 0, -hopCycle * 0.35, 0, -0.08);
    this.setOffset('ScarfTail', 0, 0, 0, 0.4 + hopCycle * 0.35, Math.sin(this.animTime * 8) * 0.2, 0);
    this.setOffset('Tail', 0, 0, 0, 0.2, Math.sin(this.animTime * 12) * 0.32, 0);
  }

  private updateNoseLight(weather?: WeatherState): void {
    const pulse = 0.88 + 0.18 * Math.sin(this.animTime * 2.6);
    let baseIntensity = 1.25;
    let baseDistance = 5.5;

    if (weather?.kind === 'blizzard') {
      baseIntensity = 3.5;
      baseDistance = 9.5;
    } else if (weather?.kind === 'snow') {
      baseIntensity = 2.1;
      baseDistance = 7.2;
    }

    this.noseLight.intensity = baseIntensity * pulse;
    this.noseLight.distance = baseDistance;

    if (this.noseMaterial) {
      const emBase = weather?.kind === 'blizzard' ? 2.4 : weather?.kind === 'snow' ? 1.5 : 1.05;
      this.noseMaterial.emissiveIntensity = emBase * pulse;
    }
  }

  private bindParts(model: THREE.Object3D): RigParts {
    const found: RigParts = {
      Torso: null,
      Head: null,
      Antlers: null,
      Hat: null,
      HatTip: null,
      Nose: null,
      Scarf: null,
      ScarfTail: null,
      LeftArm: null,
      RightArm: null,
      LeftLeg: null,
      RightLeg: null,
      LeftKnee: null,
      RightKnee: null,
      LeftFoot: null,
      RightFoot: null,
      Tail: null,
      SkisGroup: null,
      SkiLeft: null,
      SkiRight: null,
      SkiPoleLeft: null,
      SkiPoleRight: null,
      SnowboardGroup: null,
      Rudolf_Sled: null,
      Rudolf_Saucer: null,
    };

    const byLower = new Map<string, THREE.Object3D>();
    model.traverse((obj) => {
      if (obj.name) {
        byLower.set(obj.name.toLowerCase(), obj);
      }
    });

    this.restPose.clear();
    for (const key of RIG_NODE_NAMES) {
      const exact = model.getObjectByName(key) ?? byLower.get(key.toLowerCase()) ?? null;
      found[key] = exact;
      if (exact) {
        this.restPose.set(key, {
          position: exact.position.clone(),
          rotation: exact.rotation.clone(),
        });
      }
    }

    // Grab nose material if standard so we can pulse its emissive glow
    this.noseMaterial = null;
    if (found.Nose) {
      found.Nose.traverse((child) => {
        if ((child as THREE.Mesh).isMesh && !this.noseMaterial) {
          const mat = (child as THREE.Mesh).material;
          if (mat instanceof THREE.MeshStandardMaterial) {
            mat.emissive.setHex(0xff1e10);
            this.noseMaterial = mat;
          }
        }
      });
    }

    return found;
  }

  private attachAccessories(): void {
    const rightArm = this.parts.RightArm;
    const rightPaw = rightArm?.getObjectByName('RightArm_Paw');
    this.rightSegmentMesh.removeFromParent();
    this.heldSnowballMesh.removeFromParent();
    if (rightArm) {
      const targetNode = rightPaw ?? rightArm;
      targetNode.add(this.rightSegmentMesh);
      this.rightSegmentMesh.position.set(rightPaw ? -0.065 : 0.065, rightPaw ? 0 : -0.40, 0.055);
      // Attach held snowball directly to RightArm (scale = 1), NOT RightArm_Paw (meshopt quantized scale ≈ 0.0747!)
      rightArm.add(this.heldSnowballMesh);
      if (rightPaw) {
        this.heldSnowballMesh.position.set(
          rightPaw.position.x + (rightPaw.position.x >= 0 ? 0.02 : -0.02),
          rightPaw.position.y - 0.02,
          rightPaw.position.z + 0.095,
        );
      } else {
        this.heldSnowballMesh.position.set(0.06, -0.43, 0.095);
      }
      this.rightPawDirection.copy(this.rightSegmentMesh.position);
      if (rightPaw) this.rightPawDirection.add(rightPaw.position);
      this.rightPawDirection.normalize();
    }

    const leftArm = this.parts.LeftArm;
    const leftPaw = leftArm?.getObjectByName('LeftArm_Paw');
    this.heldTangerineGroup.removeFromParent();
    if (leftArm) {
      (leftPaw ?? leftArm).add(this.heldTangerineGroup);
      this.heldTangerineGroup.position.set(leftPaw ? 0.068 : -0.068, leftPaw ? 0 : -0.40, 0.062);
      this.leftPawDirection.copy(this.heldTangerineGroup.position);
      if (leftPaw) this.leftPawDirection.add(leftPaw.position);
      this.leftPawDirection.normalize();
    }

    this.heldCocoaGroup.removeFromParent();
    if (this.parts.Torso) {
      this.parts.Torso.add(this.heldCocoaGroup);
    } else {
      this.modelPivot.add(this.heldCocoaGroup);
    }

    this.noseLight.removeFromParent();
    if (this.parts.Nose) {
      this.noseLight.position.set(0, 0, 0.14);
      this.parts.Nose.add(this.noseLight);
    } else {
      this.noseLight.position.set(0, 1.48, 0.36);
      this.modelPivot.add(this.noseLight);
    }
  }

  private setOffset(
    key: keyof RigParts,
    px: number,
    py: number,
    pz: number,
    rx: number,
    ry: number,
    rz: number,
    order: THREE.EulerOrder = 'XYZ'
  ): void {
    const node = this.parts[key];
    const rest = this.restPose.get(key);
    if (!node || !rest) return;
    node.position.set(rest.position.x + px, rest.position.y + py, rest.position.z + pz);
    node.rotation.set(rest.rotation.x + rx, rest.rotation.y + ry, rest.rotation.z + rz, order);
  }

  /** Adds a rotation to the pose set this frame. */
  private nudge(key: keyof RigParts, rx: number, ry: number, rz: number): void {
    const node = this.parts[key];
    if (!node) return;
    node.rotation.x += rx;
    node.rotation.y += ry;
    node.rotation.z += rz;
  }

  /** Blends a paw towards a forward swing and a sideways spread measured from its rest pose. */
  private reach(key: 'LeftArm' | 'RightArm', swing: number, spread: number, weight: number): void {
    const node = this.parts[key];
    const rest = this.restPose.get(key);
    if (!node || !rest) return;
    const w = clamp(weight, 0, 1);
    node.rotation.x = lerp(node.rotation.x, rest.rotation.x + swing, w);
    node.rotation.z = lerp(node.rotation.z, rest.rotation.z + (key === 'RightArm' ? spread : -spread), w);
  }

  /**
   * Exact 2-bone analytical leg IK in Torso local space so each ankle locks directly
   * onto its grounded ski binding target while knees bend anatomically forward.
   */
  private solveLegIK(
    legKey: 'LeftLeg' | 'RightLeg',
    kneeKey: 'LeftKnee' | 'RightKnee',
    footKey: 'LeftFoot' | 'RightFoot',
    targetX: number,
    targetY: number,
    targetZ: number,
    skiEdgeRoll: number,
    torsoPitch: number,
    torsoRollZ: number,
  ): void {
    const torso = this.parts.Torso;
    const leg = this.parts[legKey];
    const knee = this.parts[kneeKey];
    const foot = this.parts[footKey];
    const hipRest = this.restPose.get(legKey);
    if (!torso || !leg || !knee || !foot || !hipRest) return;

    // Ensure torso local matrix is current, then map model-space binding target into Torso space
    torso.updateMatrix();
    this.torsoInvMat.copy(torso.matrix).invert();
    this.ikTargetLocal.set(targetX, targetY, targetZ).applyMatrix4(this.torsoInvMat);

    const dx = this.ikTargetLocal.x - hipRest.position.x;
    const dy = this.ikTargetLocal.y - hipRest.position.y;
    const dz = this.ikTargetLocal.z - hipRest.position.z;

    const L1 = 0.30; // hip -> knee
    const L2 = 0.28; // knee -> ankle

    // Lateral plane rotation around Z so leg plane passes through (dx, dy)
    const downComp = Math.max(0.06, -dy);
    const rollZ = clamp(Math.atan2(dx, downComp), -0.65, 0.65);
    const radialDown = Math.hypot(dx, downComp);
    const dist = clamp(Math.hypot(radialDown, dz), 0.18, L1 + L2 - 0.008);

    // Law of cosines for forward knee bend
    const basePitch = Math.atan2(dz, radialDown);
    const cosPhi1 = clamp((L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist), -1, 1);
    const phi1 = Math.acos(cosPhi1);
    const cosKnee = clamp((L1 * L1 + L2 * L2 - dist * dist) / (2 * L1 * L2), -1, 1);
    const kneeBend = Math.PI - Math.acos(cosKnee);

    const hipRx = -(basePitch + phi1);
    const kneeRx = kneeBend;

    leg.position.copy(hipRest.position);
    leg.rotation.order = 'ZYX';
    leg.rotation.set(hipRx, 0, rollZ);

    const kneeRest = this.restPose.get(kneeKey);
    if (kneeRest) knee.position.copy(kneeRest.position);
    knee.rotation.order = 'XYZ';
    knee.rotation.set(kneeRx, 0, 0);

    // Smoothly align leg plane & keep boot sole flush with binding (works for both ski & snowboard!)
    const footRest = this.restPose.get(footKey);
    if (footRest) foot.position.copy(footRest.position);
    foot.rotation.order = 'XYZ';
    foot.rotation.set(-(hipRx + kneeRx) - torsoPitch * 0.85, 0, skiEdgeRoll - torsoRollZ - rollZ);
  }

  private initSnowPuffs(): void {
    const geom = new THREE.SphereGeometry(0.14, 7, 6);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xf4f8ff,
      roughness: 0.9,
      metalness: 0.0,
      transparent: true,
      opacity: 0.85,
    });

    for (let i = 0; i < 14; i++) {
      const mesh = new THREE.Mesh(geom, mat.clone());
      mesh.visible = false;
      this.snowPuffGroup.add(mesh);
      this.snowPuffs.push({
        mesh,
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.9,
        baseScale: 1,
      });
    }
  }

  private spawnWipeoutPuff(): void {
    for (let i = 0; i < this.snowPuffs.length; i++) {
      const p = this.snowPuffs[i];
      const angle = (i / this.snowPuffs.length) * Math.PI * 2 + Math.random() * 0.4;
      const speed = 1.4 + Math.random() * 2.2;
      p.mesh.visible = true;
      p.mesh.position.set(
        (Math.random() - 0.5) * 0.4,
        0.35 + Math.random() * 0.3,
        (Math.random() - 0.5) * 0.4
      );
      p.baseScale = 0.7 + Math.random() * 0.6;
      p.mesh.scale.setScalar(p.baseScale);
      p.vel.set(Math.cos(angle) * speed, 1.5 + Math.random() * 2.0, Math.sin(angle) * speed);
      p.maxLife = 0.65 + Math.random() * 0.45;
      p.life = p.maxLife;
    }
  }

  /** A few delicate snow-crumb puffs where Rudolf's paws scoop or pack a snowball. */
  private spawnLocalSnowPuff(x: number, y: number, z: number, count: number, spread: number): void {
    let spawned = 0;
    for (const p of this.snowPuffs) {
      if (p.life > 0) continue;
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.45 + Math.random() * 0.85;
      p.mesh.visible = true;
      p.mesh.position.set(
        x + (Math.random() - 0.5) * spread,
        y + Math.random() * spread * 0.35,
        z + (Math.random() - 0.5) * spread,
      );
      p.baseScale = 0.16 + Math.random() * 0.14;
      p.mesh.scale.setScalar(p.baseScale);
      p.vel.set(Math.cos(angle) * speed, 0.65 + Math.random() * 0.75, Math.sin(angle) * speed);
      p.maxLife = 0.24 + Math.random() * 0.16;
      p.life = p.maxLife;
      if (++spawned >= count) break;
    }
  }

  /** A few small snow puffs where Rudolf's body slaps the snow during a tumble. */
  private spawnTumblePuff(strength: number): void {
    let spawned = 0;
    for (const p of this.snowPuffs) {
      if (p.life > 0) continue;
      const angle = Math.random() * Math.PI * 2;
      const speed = (1 + Math.random() * 1.6) * strength;
      p.mesh.visible = true;
      p.mesh.position.set((Math.random() - 0.5) * 0.5, 0.12, (Math.random() - 0.5) * 0.5);
      p.baseScale = 0.75 + Math.random() * 0.5;
      p.mesh.scale.setScalar(p.baseScale);
      p.vel.set(Math.cos(angle) * speed, (1 + Math.random() * 1.5) * strength, Math.sin(angle) * speed);
      p.maxLife = 0.45 + Math.random() * 0.3;
      p.life = p.maxLife;
      if (++spawned >= 5) break;
    }
  }

  private updateSnowPuffs(dt: number): void {
    for (const p of this.snowPuffs) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.mesh.visible = false;
        continue;
      }
      p.vel.y -= 4.8 * dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      const frac = p.life / p.maxLife;
      const mat = p.mesh.material as THREE.MeshStandardMaterial;
      mat.opacity = frac * 0.85;
      p.mesh.scale.setScalar(p.baseScale * (0.65 + (1 - frac) * 1.2));
    }
  }

  /**
   * Clean, charming stylized fallback reindeer so Rudolf is immediately playable
   * before or without the Blender GLB export.
   */
  private createFallbackRudolf(): THREE.Group {
    const group = new THREE.Group();
    group.name = 'FallbackRudolf';

    const furMat = new THREE.MeshStandardMaterial({ color: 0x8b5a36, roughness: 0.85 });
    const bellyMat = new THREE.MeshStandardMaterial({ color: 0xc99c72, roughness: 0.9 });
    const darkHoofMat = new THREE.MeshStandardMaterial({ color: 0x2b2019, roughness: 0.7 });
    const antlerMat = new THREE.MeshStandardMaterial({ color: 0xdccbb2, roughness: 0.75 });
    const scarfMat = new THREE.MeshStandardMaterial({ color: 0xc82828, roughness: 0.8 });
    const noseMat = new THREE.MeshStandardMaterial({
      color: 0xff2218,
      emissive: 0xff1e10,
      emissiveIntensity: 1.2,
      roughness: 0.25,
    });
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0x16161a, roughness: 0.2 });

    // Torso
    const torso = new THREE.Group();
    torso.name = 'Torso';
    torso.position.set(0, 0.95, 0);
    group.add(torso);

    const bodyMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.42, 8, 14), furMat);
    bodyMesh.castShadow = true;
    torso.add(bodyMesh);

    const bellyMesh = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 10), bellyMat);
    bellyMesh.scale.set(0.85, 1.1, 0.72);
    bellyMesh.position.set(0, -0.02, 0.1);
    torso.add(bellyMesh);

    // Scarf
    const scarf = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.065, 8, 16), scarfMat);
    scarf.name = 'Scarf';
    scarf.rotation.x = Math.PI / 2;
    scarf.position.set(0, 0.34, 0);
    torso.add(scarf);

    const scarfTail = new THREE.Group();
    scarfTail.name = 'ScarfTail';
    scarfTail.position.set(0.08, 0.32, -0.16);
    const scarfStrip = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.42, 0.03), scarfMat);
    scarfStrip.position.set(0, -0.18, 0);
    scarfTail.add(scarfStrip);
    torso.add(scarfTail);

    // Head
    const head = new THREE.Group();
    head.name = 'Head';
    head.position.set(0, 0.56, 0.04);
    torso.add(head);

    const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.21, 14, 12), furMat);
    cranium.castShadow = true;
    head.add(cranium);

    const snout = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.14, 6, 10), bellyMat);
    snout.rotation.x = Math.PI / 2;
    snout.position.set(0, -0.04, 0.19);
    head.add(snout);

    // Glowing Red Nose
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 10), noseMat);
    nose.name = 'Nose';
    nose.position.set(0, -0.02, 0.31);
    head.add(nose);

    // Eyes
    const leftEye = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 8), eyeMat);
    leftEye.position.set(0.09, 0.06, 0.17);
    const rightEye = leftEye.clone();
    rightEye.position.x = -0.09;
    head.add(leftEye, rightEye);

    // Ears
    const earGeom = new THREE.ConeGeometry(0.065, 0.16, 8);
    const leftEar = new THREE.Mesh(earGeom, furMat);
    leftEar.position.set(0.19, 0.13, -0.02);
    leftEar.rotation.z = -0.9;
    const rightEar = new THREE.Mesh(earGeom, furMat);
    rightEar.position.set(-0.19, 0.13, -0.02);
    rightEar.rotation.z = 0.9;
    head.add(leftEar, rightEar);

    // Antlers
    const antlers = new THREE.Group();
    antlers.name = 'Antlers';
    antlers.position.set(0, 0.18, 0);
    head.add(antlers);

    for (const side of [-1, 1]) {
      const mainBranch = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.028, 0.36, 7), antlerMat);
      mainBranch.position.set(side * 0.14, 0.15, -0.02);
      mainBranch.rotation.z = -side * 0.45;
      antlers.add(mainBranch);

      const tine = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.018, 0.16, 6), antlerMat);
      tine.position.set(side * 0.21, 0.24, 0.04);
      tine.rotation.set(0.4, 0, -side * 0.9);
      antlers.add(tine);
    }

    // Arms
    const buildLimb = (name: string, x: number, y: number, length: number, radius: number): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.name = name;
      pivot.position.set(x, y, 0);
      const limb = new THREE.Mesh(new THREE.CapsuleGeometry(radius, length, 6, 10), furMat);
      limb.position.set(0, -length * 0.55, 0);
      limb.castShadow = true;
      const hoof = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.95, radius * 1.1, 0.1, 8), darkHoofMat);
      hoof.position.set(0, -length - 0.08, 0);
      pivot.add(limb, hoof);
      return pivot;
    };

    const leftArm = buildLimb('LeftArm', 0.27, 0.24, 0.34, 0.068);
    const rightArm = buildLimb('RightArm', -0.27, 0.24, 0.34, 0.068);
    torso.add(leftArm, rightArm);

    const leftLeg = buildLimb('LeftLeg', 0.12, 0.56, 0.44, 0.075);
    const rightLeg = buildLimb('RightLeg', -0.12, 0.56, 0.44, 0.075);
    group.add(leftLeg, rightLeg);

    // Tail
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.16, 7), bellyMat);
    tail.name = 'Tail';
    tail.position.set(0, -0.24, -0.22);
    tail.rotation.x = -0.8;
    torso.add(tail);

    // SkisGroup
    const skisGroup = new THREE.Group();
    skisGroup.name = 'SkisGroup';
    const skiMat = new THREE.MeshStandardMaterial({ color: 0xe84d35, roughness: 0.35, metalness: 0.25 });
    for (const side of [-1, 1]) {
      const ski = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.03, 1.65), skiMat);
      ski.position.set(side * 0.15, 0.02, 0.05);
      ski.castShadow = true;
      skisGroup.add(ski);
    }
    group.add(skisGroup);

    // SnowboardGroup
    const boardGroup = new THREE.Group();
    boardGroup.name = 'SnowboardGroup';
    const boardMat = new THREE.MeshStandardMaterial({ color: 0x2a88c8, roughness: 0.3, metalness: 0.2 });
    const board = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.035, 1.5), boardMat);
    board.position.set(0, 0.025, 0);
    board.castShadow = true;
    boardGroup.add(board);
    group.add(boardGroup);

    return group;
  }
}
