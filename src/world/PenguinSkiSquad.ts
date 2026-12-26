import * as THREE from 'three';
import type { RiderState, SurfaceSampler, TrackDefinition } from '../core/Contracts';

export type PenguinEncounterMode = 'freestyle' | 'bobsled';

export interface PenguinSquadEvent {
  kind: 'entered' | 'bumped' | 'dodged';
  mode: PenguinEncounterMode;
  count: number;
  bonusPoints?: number;
}

type SquadPhase = 'waiting' | 'enter' | 'play' | 'depart' | 'done';
type HatStyle = 'slouch_red' | 'striped_beanie' | 'goggle_helmet' | 'blonde_tuft';
type OutfitStyle = 'striped_hoodie' | 'puffer_vest' | 'parka' | 'classic_scarf';
type EyewearStyle = 'shades' | 'goggles' | 'none';
type GearStyle = 'snowboard' | 'ski';
type Personality = 'cutter' | 'spinner' | 'waddler' | 'hopper';

interface PenguinStyle {
  featherColor: number;
  outfit: OutfitStyle;
  outfitMain: number;
  outfitAccent: number;
  scarfMain: number;
  scarfStripe: number;
  gear: GearStyle;
  boardColor: number;
  boardStripe: number;
  hat: HatStyle;
  hatColor: number;
  eyewear: EyewearStyle;
  personality: Personality;
  scale: number;
}

interface PenguinMember {
  root: THREE.Group;
  bodyPivot: THREE.Object3D;
  leftFlipper: THREE.Object3D;
  rightFlipper: THREE.Object3D;
  scarfTail: THREE.Object3D;
  style: PenguinStyle;
  z: number;
  x: number;
  y: number;
  vx: number;
  vz: number;
  latOffset: number;
  zOffset: number;
  phaseOffset: number;
  hopPhase: number;
  spinAngle: number;
  spinTimer: number;
  bumpedTimer: number;
  entrySide: -1 | 1;
}

interface BobsledCrew {
  root: THREE.Group;
  hullPivot: THREE.Object3D;
  riders: Array<{
    pivot: THREE.Object3D;
    leftFlipper: THREE.Object3D;
    rightFlipper: THREE.Object3D;
    scarfTail: THREE.Object3D | null;
    phase: number;
  }>;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  entrySide: -1 | 1;
  bumpedTimer: number;
}

const SQUAD_STYLES: PenguinStyle[] = [
  {
    // Cool black-and-white pro snowboarder with wraparound shades, slouch red beanie & tangerine board
    featherColor: 0x181f2e,
    outfit: 'classic_scarf',
    outfitMain: 0x181f2e,
    outfitAccent: 0xffd166,
    scarfMain: 0xe63946,
    scarfStripe: 0xffd166,
    gear: 'snowboard',
    boardColor: 0xff7b1c,
    boardStripe: 0xfff3c4,
    hat: 'slouch_red',
    hatColor: 0xe02438,
    eyewear: 'shades',
    personality: 'cutter',
    scale: 1.08,
  },
  {
    // Street-style penguin in green-black-white striped zip hoodie, pom beanie & magenta lightning board
    featherColor: 0x202b40,
    outfit: 'striped_hoodie',
    outfitMain: 0x1c8a52,
    outfitAccent: 0xf4f7fb,
    scarfMain: 0x22c55e,
    scarfStripe: 0x141820,
    gear: 'snowboard',
    boardColor: 0xd91c82,
    boardStripe: 0x181825,
    hat: 'striped_beanie',
    hatColor: 0x168a52,
    eyewear: 'none',
    personality: 'spinner',
    scale: 1.02,
  },
  {
    // Freeride penguin skier in quilted ice-grey puffer vest, magenta-black scarf & tousled golden tuft
    featherColor: 0x1e2c42,
    outfit: 'puffer_vest',
    outfitMain: 0xd6dde6,
    outfitAccent: 0x3b82f6,
    scarfMain: 0xe11d74,
    scarfStripe: 0x181c28,
    gear: 'ski',
    boardColor: 0x2589e6,
    boardStripe: 0xffe066,
    hat: 'blonde_tuft',
    hatColor: 0xf5d469,
    eyewear: 'goggles',
    personality: 'hopper',
    scale: 1.04,
  },
  {
    // Alpine speed skier in cozy cobalt parka, ski helmet goggles & mint-gold twin-tip skis
    featherColor: 0x1a2234,
    outfit: 'parka',
    outfitMain: 0x2463c8,
    outfitAccent: 0xffcb47,
    scarfMain: 0xff9f1c,
    scarfStripe: 0xfff8dc,
    gear: 'ski',
    boardColor: 0x1ec8a5,
    boardStripe: 0xffffff,
    hat: 'goggle_helmet',
    hatColor: 0x2463c8,
    eyewear: 'goggles',
    personality: 'waddler',
    scale: 0.98,
  },
];

/**
 * Playful roving penguin encounters on every track:
 *  - 'freestyle': 3–4 stylish skiing & snowboarding penguins (hoodies, puffer vests, goggles, shades, boards & skis)
 *  - 'bobsled':   4 joyful penguins riding single-file in a long riveted alpine bobsled with headlights & runners
 * Appears randomly mid-run, goofs off, tries to cut across Rudolf's line, and zooms off down the mountain.
 */
export class PenguinSkiSquad {
  public readonly group = new THREE.Group();

  private readonly surface: SurfaceSampler;
  private readonly track: TrackDefinition;
  private readonly members: PenguinMember[] = [];
  private bobsled: BobsledCrew | null = null;
  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly mats: THREE.Material[] = [];
  private readonly glbTemplate: THREE.Group | null;

  private mode: PenguinEncounterMode;
  private phase: SquadPhase = 'waiting';
  private triggerZ: number;
  private squadTimer = 0;
  private bumpCooldown = 0;
  private everBumped = false;
  private departSide: -1 | 1 = 1;
  private activeCount: number;
  private readonly rng: () => number;

  constructor(
    surface: SurfaceSampler,
    track: TrackDefinition,
    rng: () => number = Math.random,
    forcedMode?: PenguinEncounterMode,
    glbTemplate: THREE.Group | null = null,
  ) {
    this.surface = surface;
    this.track = track;
    this.rng = rng;
    this.glbTemplate = glbTemplate;
    this.group.name = 'PenguinSkiSquad';
    this.group.visible = false;

    this.mode = forcedMode ?? (rng() < 0.42 ? 'bobsled' : 'freestyle');
    this.activeCount = this.mode === 'bobsled' ? 4 : rng() < 0.6 ? 4 : 3;
    this.departSide = rng() < 0.5 ? -1 : 1;
    this.triggerZ = this.pickTriggerZ(rng);

    this.buildCurrentMode();
  }

  private pickTriggerZ(rng: () => number): number {
    const minZ = Math.max(130, this.track.length * 0.18);
    const maxZ = Math.min(this.track.length - 360, this.track.length * 0.66);
    if (maxZ <= minZ) return Math.max(110, this.track.length * 0.35);

    const tunnels = this.track.tunnels ?? [];
    for (let attempt = 0; attempt < 16; attempt++) {
      const candidate = minZ + rng() * (maxZ - minZ);
      const nearTunnel = tunnels.some(
        (t) => candidate >= t.zStart - 120 && candidate <= t.zEnd + 40,
      );
      if (!nearTunnel) return candidate;
    }
    return minZ + (maxZ - minZ) * 0.45;
  }

  public getMode(): PenguinEncounterMode {
    return this.mode;
  }

  public getPhase(): SquadPhase {
    return this.phase;
  }

  public getTriggerZ(): number {
    return this.triggerZ;
  }

  public getMemberCount(): number {
    return this.mode === 'bobsled' ? (this.bobsled?.riders.length ?? 0) : this.members.length;
  }

  public getMemberPositions(): Array<{ x: number; y: number; z: number }> {
    if (this.mode === 'bobsled' && this.bobsled) {
      return [{ x: this.bobsled.x, y: this.bobsled.y, z: this.bobsled.z }];
    }
    return this.members.map((m) => ({ x: m.x, y: m.y, z: m.z }));
  }

  /** Hides the squad and picks a new meeting point for the next run. */
  public reset(): void {
    this.phase = 'waiting';
    this.group.visible = false;
    this.squadTimer = this.bumpCooldown = 0;
    this.everBumped = false;
    this.departSide = this.rng() < 0.5 ? -1 : 1;
    this.triggerZ = this.pickTriggerZ(this.rng);
  }

  /** Force an immediate spawn near a given z (optionally switching mode for QA/testing). */
  public forceSpawnAt(z: number, rider?: RiderState, overrideMode?: PenguinEncounterMode): void {
    if (overrideMode && (overrideMode !== this.mode || this.activeCount < 4)) {
      this.clearMeshes();
      this.mode = overrideMode;
      this.activeCount = 4;
      this.buildCurrentMode();
    }
    this.triggerZ = Math.max(20, z - 1);
    this.phase = 'waiting';
    this.everBumped = false;
    this.bumpCooldown = 0;
    if (rider) {
      this.spawnNear(rider);
    }
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.geos.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.mats.push(m);
    return m;
  }

  private createSharedParts() {
    // Pear-shaped expressive cartoon penguin proportions
    const bodyGeo = this.trackGeo(new THREE.SphereGeometry(0.4, 14, 12));
    bodyGeo.scale(1.04, 1.32, 0.94);
    const bellyGeo = this.trackGeo(new THREE.SphereGeometry(0.32, 12, 10));
    bellyGeo.scale(0.96, 1.24, 0.62);
    const headGeo = this.trackGeo(new THREE.SphereGeometry(0.285, 14, 12));
    const beakGeo = this.trackGeo(new THREE.SphereGeometry(0.135, 10, 8));
    beakGeo.scale(1.22, 0.62, 1.55);
    const eyeWhiteGeo = this.trackGeo(new THREE.SphereGeometry(0.078, 8, 6));
    eyeWhiteGeo.scale(0.92, 1.15, 0.72);
    const eyePupilGeo = this.trackGeo(new THREE.SphereGeometry(0.038, 6, 6));
    const flipperGeo = this.trackGeo(new THREE.CapsuleGeometry(0.072, 0.38, 4, 8));
    const footGeo = this.trackGeo(new THREE.BoxGeometry(0.21, 0.085, 0.3));
    const scarfRingGeo = this.trackGeo(new THREE.TorusGeometry(0.26, 0.068, 8, 16));
    scarfRingGeo.rotateX(Math.PI * 0.5);
    const scarfTailGeo = this.trackGeo(new THREE.BoxGeometry(0.14, 0.05, 0.56));
    scarfTailGeo.translate(0, 0, -0.25);
    const pomGeo = this.trackGeo(new THREE.SphereGeometry(0.095, 8, 6));
    const brimGeo = this.trackGeo(new THREE.TorusGeometry(0.265, 0.058, 8, 16));
    brimGeo.rotateX(Math.PI * 0.5);
    const beanieGeo = this.trackGeo(new THREE.SphereGeometry(0.28, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.6));
    const slouchGeo = this.trackGeo(new THREE.SphereGeometry(0.27, 12, 8));
    slouchGeo.scale(1.02, 1.05, 1.38);
    const hairSpikeGeo = this.trackGeo(new THREE.ConeGeometry(0.08, 0.28, 6));
    const goggleStrapGeo = this.trackGeo(new THREE.TorusGeometry(0.275, 0.028, 6, 16));
    goggleStrapGeo.rotateX(Math.PI * 0.5);
    const goggleLensGeo = this.trackGeo(new THREE.BoxGeometry(0.36, 0.13, 0.12));
    const shadesGeo = this.trackGeo(new THREE.BoxGeometry(0.38, 0.11, 0.1));
    const vestGeo = this.trackGeo(new THREE.CylinderGeometry(0.38, 0.43, 0.62, 12));
    const stripeRingGeo = this.trackGeo(new THREE.CylinderGeometry(0.415, 0.43, 0.12, 12));
    const zipperGeo = this.trackGeo(new THREE.BoxGeometry(0.04, 0.64, 0.06));
    const skiGeo = this.trackGeo(new THREE.BoxGeometry(0.16, 0.055, 1.68));
    const skiTipGeo = this.trackGeo(new THREE.BoxGeometry(0.16, 0.055, 0.34));
    const poleGeo = this.trackGeo(new THREE.CylinderGeometry(0.015, 0.015, 0.86, 5));
    const boardGeo = this.trackGeo(new THREE.CapsuleGeometry(0.28, 1.48, 6, 12));
    boardGeo.rotateX(Math.PI * 0.5);
    boardGeo.scale(1.0, 0.24, 1.0);
    const boardBoltGeo = this.trackGeo(new THREE.BoxGeometry(0.13, 0.075, 1.38));

    const whiteMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xf8fbff, roughness: 0.6 }));
    const orangeMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xff9a1a, roughness: 0.4 }));
    const pupilMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x0b0e16, roughness: 0.12 }));
    const shadesMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x101420, roughness: 0.12, metalness: 0.72 }));
    const goggleLensMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x38d9ff,
        emissive: 0x0c4a6e,
        emissiveIntensity: 0.35,
        roughness: 0.12,
        metalness: 0.8,
      }),
    );
    const poleMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xdbe5f2, roughness: 0.32, metalness: 0.55 }));

    return {
      bodyGeo, bellyGeo, headGeo, beakGeo, eyeWhiteGeo, eyePupilGeo, flipperGeo, footGeo,
      scarfRingGeo, scarfTailGeo, pomGeo, brimGeo, beanieGeo, slouchGeo, hairSpikeGeo,
      goggleStrapGeo, goggleLensGeo, shadesGeo, vestGeo, stripeRingGeo, zipperGeo,
      skiGeo, skiTipGeo, poleGeo, boardGeo, boardBoltGeo,
      whiteMat, orangeMat, pupilMat, shadesMat, goggleLensMat, poleMat,
    };
  }

  private buildPenguinCharacter(
    parts: ReturnType<PenguinSkiSquad['createSharedParts']>,
    style: PenguinStyle,
    seatedInBobsled: boolean,
  ): {
    bodyPivot: THREE.Group;
    leftFlipper: THREE.Group;
    rightFlipper: THREE.Group;
    scarfTail: THREE.Mesh;
  } {
    const featherMat = this.trackMat(new THREE.MeshStandardMaterial({ color: style.featherColor, roughness: 0.42, metalness: 0.05 }));
    const outfitMainMat = this.trackMat(new THREE.MeshStandardMaterial({ color: style.outfitMain, roughness: 0.68 }));
    const outfitAccentMat = this.trackMat(new THREE.MeshStandardMaterial({ color: style.outfitAccent, roughness: 0.68 }));
    const scarfMainMat = this.trackMat(new THREE.MeshStandardMaterial({ color: style.scarfMain, roughness: 0.75 }));
    const scarfStripeMat = this.trackMat(new THREE.MeshStandardMaterial({ color: style.scarfStripe, roughness: 0.75 }));
    const hatMat = this.trackMat(new THREE.MeshStandardMaterial({ color: style.hatColor, roughness: 0.72 }));
    const boardMat = this.trackMat(new THREE.MeshStandardMaterial({ color: style.boardColor, roughness: 0.25, metalness: 0.18 }));
    const boardStripeMat = this.trackMat(new THREE.MeshStandardMaterial({ color: style.boardStripe, roughness: 0.28, metalness: 0.12 }));

    const bodyPivot = new THREE.Group();
    bodyPivot.scale.setScalar(style.scale);

    // Standing gear (skis or side-stance snowboard) vs seated feet in bobsled
    const standGroup = new THREE.Group();
    bodyPivot.add(standGroup);

    if (!seatedInBobsled) {
      if (style.gear === 'snowboard') {
        // Bold freestyle snowboard with graphic stripe + side riding stance!
        const board = new THREE.Mesh(parts.boardGeo, boardMat);
        board.position.set(0, 0.1, 0.04);
        board.castShadow = true;
        bodyPivot.add(board);

        const stripe = new THREE.Mesh(parts.boardBoltGeo, boardStripeMat);
        stripe.position.set(0, 0.14, 0.04);
        stripe.rotation.y = 0.16;
        bodyPivot.add(stripe);

        // Rotate upper body sideways ~55 deg into authentic snowboarder stance!
        standGroup.rotation.y = 0.85;
        for (const dz of [-0.32, 0.32]) {
          const foot = new THREE.Mesh(parts.footGeo, parts.orangeMat);
          foot.position.set(0.05, 0.16, dz);
          foot.rotation.y = Math.PI * 0.42;
          bodyPivot.add(foot);
        }
      } else {
        // Carving twin-tip skis + orange flipper feet
        for (const side of [-1, 1]) {
          const ski = new THREE.Mesh(parts.skiGeo, boardMat);
          ski.position.set(side * 0.2, 0.075, 0.05);
          ski.castShadow = true;
          bodyPivot.add(ski);

          const tip = new THREE.Mesh(parts.skiTipGeo, boardStripeMat);
          tip.position.set(side * 0.2, 0.14, 0.96);
          tip.rotation.x = -0.48;
          bodyPivot.add(tip);

          const foot = new THREE.Mesh(parts.footGeo, parts.orangeMat);
          foot.position.set(side * 0.2, 0.14, 0.06);
          bodyPivot.add(foot);
        }
      }
    } else {
      // Chunky orange feet kicked forward inside the bobsled cockpit!
      for (const side of [-1, 1]) {
        const foot = new THREE.Mesh(parts.footGeo, parts.orangeMat);
        foot.position.set(side * 0.2, 0.22, 0.42);
        foot.rotation.x = -0.7;
        standGroup.add(foot);
      }
    }

    // Plump penguin torso + bright white belly
    const body = new THREE.Mesh(parts.bodyGeo, featherMat);
    body.position.set(0, 0.58, 0);
    body.castShadow = true;
    standGroup.add(body);

    const belly = new THREE.Mesh(parts.bellyGeo, parts.whiteMat);
    belly.position.set(0, 0.55, 0.19);
    standGroup.add(belly);

    // Stylish winter outfits (striped zip-hoodie, quilted puffer vest, or alpine parka!)
    if (style.outfit === 'striped_hoodie') {
      const jacket = new THREE.Mesh(parts.vestGeo, outfitMainMat);
      jacket.position.set(0, 0.56, 0);
      jacket.castShadow = true;
      standGroup.add(jacket);
      for (const sy of [0.38, 0.56, 0.74]) {
        const stripe = new THREE.Mesh(parts.stripeRingGeo, sy === 0.56 ? outfitAccentMat : scarfStripeMat);
        stripe.position.set(0, sy, 0);
        standGroup.add(stripe);
      }
      const zip = new THREE.Mesh(parts.zipperGeo, parts.whiteMat);
      zip.position.set(0, 0.56, 0.41);
      standGroup.add(zip);
    } else if (style.outfit === 'puffer_vest') {
      const vest = new THREE.Mesh(parts.vestGeo, outfitMainMat);
      vest.position.set(0, 0.57, 0);
      vest.scale.set(1.03, 0.96, 1.03);
      vest.castShadow = true;
      standGroup.add(vest);
      const hem = new THREE.Mesh(parts.stripeRingGeo, outfitAccentMat);
      hem.position.set(0, 0.29, 0);
      standGroup.add(hem);
      const zip = new THREE.Mesh(parts.zipperGeo, scarfStripeMat);
      zip.position.set(0, 0.57, 0.42);
      standGroup.add(zip);
    } else if (style.outfit === 'parka') {
      const parka = new THREE.Mesh(parts.vestGeo, outfitMainMat);
      parka.position.set(0, 0.56, 0);
      parka.castShadow = true;
      standGroup.add(parka);
      const trim = new THREE.Mesh(parts.stripeRingGeo, outfitAccentMat);
      trim.position.set(0, 0.3, 0);
      standGroup.add(trim);
    }

    // Expressive head + friendly wide rounded orange bill + close-set cartoon eyes
    const head = new THREE.Mesh(parts.headGeo, featherMat);
    head.position.set(0, 1.15, 0.02);
    head.castShadow = true;
    standGroup.add(head);

    const beak = new THREE.Mesh(parts.beakGeo, parts.orangeMat);
    beak.position.set(0, 1.1, 0.31);
    standGroup.add(beak);

    for (const side of [-1, 1]) {
      const eyeW = new THREE.Mesh(parts.eyeWhiteGeo, parts.whiteMat);
      eyeW.position.set(side * 0.088, 1.22, 0.25);
      standGroup.add(eyeW);

      const eyeP = new THREE.Mesh(parts.eyePupilGeo, parts.pupilMat);
      eyeP.position.set(side * 0.09, 1.22, 0.305);
      standGroup.add(eyeP);
    }

    // Cool eyewear: sleek dark snowboarding shades OR mirrored turquoise ski goggles!
    if (style.eyewear === 'shades') {
      const shades = new THREE.Mesh(parts.shadesGeo, parts.shadesMat);
      shades.position.set(0, 1.21, 0.28);
      standGroup.add(shades);
      const strap = new THREE.Mesh(parts.goggleStrapGeo, parts.shadesMat);
      strap.position.set(0, 1.21, 0.02);
      standGroup.add(strap);
    } else if (style.eyewear === 'goggles') {
      const frame = new THREE.Mesh(parts.goggleLensGeo, parts.shadesMat);
      frame.position.set(0, 1.23, 0.265);
      frame.scale.set(1.08, 1.14, 0.9);
      standGroup.add(frame);
      const lens = new THREE.Mesh(parts.goggleLensGeo, parts.goggleLensMat);
      lens.position.set(0, 1.23, 0.295);
      standGroup.add(lens);
      const strap = new THREE.Mesh(parts.goggleStrapGeo, parts.shadesMat);
      strap.position.set(0, 1.23, 0.02);
      standGroup.add(strap);
    }

    // Cozy layered scarf + animated fluttering tail
    const scarfRing = new THREE.Mesh(parts.scarfRingGeo, scarfMainMat);
    scarfRing.position.set(0, 0.92, 0.02);
    standGroup.add(scarfRing);

    const scarfStripe = new THREE.Mesh(parts.scarfRingGeo, scarfStripeMat);
    scarfStripe.position.set(0, 0.96, 0.02);
    scarfStripe.scale.set(0.96, 0.65, 0.96);
    standGroup.add(scarfStripe);

    const scarfTail = new THREE.Mesh(parts.scarfTailGeo, scarfMainMat);
    scarfTail.position.set(0.15, 0.91, -0.15);
    standGroup.add(scarfTail);

    // Distinct stylish headwear
    if (style.hat === 'slouch_red') {
      const slouch = new THREE.Mesh(parts.slouchGeo, hatMat);
      slouch.position.set(0, 1.4, -0.04);
      slouch.rotation.x = -0.22;
      standGroup.add(slouch);
      const pom = new THREE.Mesh(parts.pomGeo, hatMat);
      pom.position.set(0, 1.54, -0.34);
      standGroup.add(pom);
    } else if (style.hat === 'striped_beanie') {
      const brim = new THREE.Mesh(parts.brimGeo, scarfStripeMat);
      brim.position.set(0, 1.33, 0.02);
      standGroup.add(brim);
      const cap = new THREE.Mesh(parts.beanieGeo, hatMat);
      cap.position.set(0, 1.32, 0.02);
      standGroup.add(cap);
      const stripe = new THREE.Mesh(parts.brimGeo, parts.whiteMat);
      stripe.position.set(0, 1.43, 0.02);
      stripe.scale.set(0.84, 0.72, 0.84);
      standGroup.add(stripe);
      const pom = new THREE.Mesh(parts.pomGeo, scarfStripeMat);
      pom.position.set(0, 1.63, 0.02);
      standGroup.add(pom);
    } else if (style.hat === 'goggle_helmet') {
      const helmet = new THREE.Mesh(parts.beanieGeo, hatMat);
      helmet.position.set(0, 1.3, 0.01);
      helmet.scale.set(1.08, 1.06, 1.08);
      standGroup.add(helmet);
      const stripe = new THREE.Mesh(parts.zipperGeo, outfitAccentMat);
      stripe.position.set(0, 1.56, 0.01);
      stripe.rotation.x = Math.PI * 0.5;
      stripe.scale.set(1.4, 0.78, 1.0);
      standGroup.add(stripe);
    } else {
      // Tousled golden surfer/freeride hair tuft!
      for (const [hx, hz, rx, rz] of [
        [-0.14, 0.1, 0.3, 0.52],
        [0.0, 0.14, 0.45, 0.08],
        [0.14, 0.08, 0.25, -0.48],
        [0.02, -0.06, -0.35, 0.15],
      ]) {
        const lock = new THREE.Mesh(parts.hairSpikeGeo, hatMat);
        lock.position.set(hx!, 1.44, hz!);
        lock.rotation.set(rx!, 0, rz!);
        standGroup.add(lock);
      }
    }

    // Animated flippers (skiers hold mini poles; snowboarders & bobsled riders balance/cheer freehand!)
    const makeFlipper = (side: -1 | 1): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.39, 0.84, 0.02);
      const wing = new THREE.Mesh(parts.flipperGeo, style.outfit === 'striped_hoodie' ? scarfStripeMat : featherMat);
      wing.position.set(side * 0.1, -0.18, 0.02);
      wing.rotation.z = side * (style.gear === 'snowboard' ? 0.85 : 0.36);
      wing.castShadow = true;
      pivot.add(wing);

      if (!seatedInBobsled && style.gear === 'ski') {
        const pole = new THREE.Mesh(parts.poleGeo, parts.poleMat);
        pole.position.set(side * 0.18, -0.44, -0.14);
        pole.rotation.x = 0.52;
        pivot.add(pole);
      }

      standGroup.add(pivot);
      return pivot;
    };

    const leftFlipper = makeFlipper(-1);
    const rightFlipper = makeFlipper(1);
    return { bodyPivot, leftFlipper, rightFlipper, scarfTail };
  }

  private buildCurrentMode(): void {
    if (this.glbTemplate) {
      if (this.mode === 'bobsled' && this.buildBobsledFromGlb(this.glbTemplate)) {
        return;
      }
      if (this.mode === 'freestyle' && this.buildFreestyleFromGlb(this.glbTemplate)) {
        return;
      }
    }
    const parts = this.createSharedParts();
    if (this.mode === 'bobsled') {
      this.buildBobsledCrew(parts);
    } else {
      this.buildFreestyleSquad(parts);
    }
  }

  private enableShadows(obj: THREE.Object3D): void {
    obj.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });
  }

  private buildFreestyleFromGlb(template: THREE.Group): boolean {
    const lateralSlots = [-3.8, 3.6, -1.4, 5.4];
    const zSlots = [8.5, 13.0, 17.5, 11.0];
    let builtAny = false;

    for (let i = 0; i < this.activeCount; i++) {
      const idx = i % SQUAD_STYLES.length;
      const prefix = `Penguin_${idx}`;
      const src = template.getObjectByName(prefix);
      if (!src) continue;

      const style = SQUAD_STYLES[idx]!;
      const root = new THREE.Group();
      const clone = src.clone(true);
      clone.position.set(0, 0, 0);
      clone.rotation.set(0, 0, 0);
      this.enableShadows(clone);
      root.add(clone);

      const bodyPivot = clone.getObjectByName(`${prefix}_BodyPivot`) ?? clone;
      const leftFlipper = clone.getObjectByName(`${prefix}_LeftFlipper`) ?? new THREE.Group();
      const rightFlipper = clone.getObjectByName(`${prefix}_RightFlipper`) ?? new THREE.Group();
      const scarfTail = clone.getObjectByName(`${prefix}_ScarfTail`) ?? new THREE.Group();

      this.group.add(root);
      this.members.push({
        root,
        bodyPivot,
        leftFlipper,
        rightFlipper,
        scarfTail,
        style,
        z: 0,
        x: 0,
        y: 0,
        vx: 0,
        vz: 16,
        latOffset: lateralSlots[i % lateralSlots.length]!,
        zOffset: zSlots[i % zSlots.length]!,
        phaseOffset: i * 1.45 + this.rng() * 0.8,
        hopPhase: 0,
        spinAngle: 0,
        spinTimer: 0,
        bumpedTimer: 0,
        entrySide: i % 2 === 0 ? -1 : 1,
      });
      builtAny = true;
    }

    return builtAny;
  }

  private buildBobsledFromGlb(template: THREE.Group): boolean {
    const src = template.getObjectByName('PenguinBobsled');
    if (!src) return false;

    const root = new THREE.Group();
    const clone = src.clone(true);
    clone.position.set(0, 0, 0);
    clone.rotation.set(0, 0, 0);
    this.enableShadows(clone);
    root.add(clone);

    const hullPivot = clone.getObjectByName('HullPivot') ?? clone;
    const riders: BobsledCrew['riders'] = [];

    for (let i = 0; i < 4; i++) {
      const prefix = `Rider_${i}`;
      const riderNode = clone.getObjectByName(prefix);
      if (!riderNode) continue;
      const pivot = riderNode.getObjectByName(`${prefix}_BodyPivot`) ?? riderNode;
      const leftFlipper = riderNode.getObjectByName(`${prefix}_LeftFlipper`) ?? new THREE.Group();
      const rightFlipper = riderNode.getObjectByName(`${prefix}_RightFlipper`) ?? new THREE.Group();
      const scarfTail = riderNode.getObjectByName(`${prefix}_ScarfTail`) ?? null;
      riders.push({
        pivot,
        leftFlipper,
        rightFlipper,
        scarfTail,
        phase: i * 0.9,
      });
    }

    this.group.add(root);
    this.bobsled = {
      root,
      hullPivot,
      riders,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vz: 18,
      entrySide: this.rng() < 0.5 ? -1 : 1,
      bumpedTimer: 0,
    };
    return riders.length > 0;
  }

  private buildFreestyleSquad(parts: ReturnType<PenguinSkiSquad['createSharedParts']>): void {
    const lateralSlots = [-3.8, 3.6, -1.4, 5.4];
    const zSlots = [8.5, 13.0, 17.5, 11.0];

    for (let i = 0; i < this.activeCount; i++) {
      const style = SQUAD_STYLES[i % SQUAD_STYLES.length]!;
      const root = new THREE.Group();
      const char = this.buildPenguinCharacter(parts, style, false);
      root.add(char.bodyPivot);

      this.group.add(root);
      this.members.push({
        root,
        bodyPivot: char.bodyPivot,
        leftFlipper: char.leftFlipper,
        rightFlipper: char.rightFlipper,
        scarfTail: char.scarfTail,
        style,
        z: 0,
        x: 0,
        y: 0,
        vx: 0,
        vz: 16,
        latOffset: lateralSlots[i % lateralSlots.length]!,
        zOffset: zSlots[i % zSlots.length]!,
        phaseOffset: i * 1.45 + this.rng() * 0.8,
        hopPhase: 0,
        spinAngle: 0,
        spinTimer: 0,
        bumpedTimer: 0,
        entrySide: i % 2 === 0 ? -1 : 1,
      });
    }
  }

  /**
   * 4-seater Alpine Bobsled / Toboggan with copper-crimson hull, riveted silver nose,
   * twin glowing headlights, neon-mint steel runners, and 4 penguins cheering single-file!
   */
  private buildBobsledCrew(parts: ReturnType<PenguinSkiSquad['createSharedParts']>): void {
    const root = new THREE.Group();
    const hullPivot = new THREE.Group();
    root.add(hullPivot);

    const hullMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xa65446, roughness: 0.38, metalness: 0.25 }));
    const woodMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x7c482b, roughness: 0.68 }));
    const brassMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xd9a84e, roughness: 0.3, metalness: 0.68 }));
    const steelMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.25, metalness: 0.72 }));
    const runnerMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x22d38a, roughness: 0.28, metalness: 0.45 }));
    const lampMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xfff4c2,
        emissive: 0xffd166,
        emissiveIntensity: 1.6,
        roughness: 0.2,
      }),
    );

    // Long curved bobsled hull floor + raised curved side walls + rounded rear tail
    const floorGeo = this.trackGeo(new THREE.BoxGeometry(1.18, 0.24, 4.1));
    const floor = new THREE.Mesh(floorGeo, woodMat);
    floor.position.set(0, 0.32, 0);
    floor.castShadow = true;
    hullPivot.add(floor);

    const sideWallGeo = this.trackGeo(new THREE.BoxGeometry(0.14, 0.56, 3.8));
    for (const s of [-1, 1]) {
      const wall = new THREE.Mesh(sideWallGeo, hullMat);
      wall.position.set(s * 0.62, 0.58, -0.08);
      wall.castShadow = true;
      hullPivot.add(wall);

      const rail = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.18, 0.08, 3.85)), brassMat);
      rail.position.set(s * 0.62, 0.88, -0.08);
      hullPivot.add(rail);

      // Sleek twin neon-mint runners + upright wooden struts
      const runner = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.12, 0.07, 4.9)), runnerMat);
      runner.position.set(s * 0.56, 0.05, 0.25);
      runner.castShadow = true;
      hullPivot.add(runner);

      const runnerTip = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.12, 0.07, 0.55)), runnerMat);
      runnerTip.position.set(s * 0.56, 0.16, 2.88);
      runnerTip.rotation.x = -0.45;
      hullPivot.add(runnerTip);

      for (const sz of [-1.4, 0.0, 1.45]) {
        const strut = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.1, 0.28, 0.16)), woodMat);
        strut.position.set(s * 0.56, 0.2, sz);
        hullPivot.add(strut);
      }
    }

    // Streamlined rounded nose cowl + riveted steel front cap + twin headlights
    const noseGeo = this.trackGeo(new THREE.SphereGeometry(0.66, 14, 12));
    noseGeo.scale(1.02, 0.92, 1.22);
    const nose = new THREE.Mesh(noseGeo, hullMat);
    nose.position.set(0, 0.66, 1.98);
    nose.castShadow = true;
    hullPivot.add(nose);

    const cap = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(0.42, 12, 10)), steelMat);
    cap.position.set(0, 0.62, 2.62);
    cap.scale.set(1.0, 1.0, 0.48);
    hullPivot.add(cap);

    for (const s of [-1, 1]) {
      const lampHousing = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.18, 0.16, 0.26, 10)), steelMat);
      lampHousing.rotation.x = Math.PI * 0.5;
      lampHousing.position.set(s * 0.44, 1.08, 1.92);
      hullPivot.add(lampHousing);

      const lens = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(0.14, 8, 6)), lampMat);
      lens.position.set(s * 0.44, 1.08, 2.05);
      hullPivot.add(lens);
    }

    // Curved rear backrest + festive side barrel
    const back = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(1.26, 0.85, 0.18)), woodMat);
    back.position.set(0, 0.72, -2.02);
    back.rotation.x = -0.22;
    hullPivot.add(back);

    const barrel = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.24, 0.24, 0.56, 10)), woodMat);
    barrel.rotation.z = Math.PI * 0.5;
    barrel.position.set(-0.82, 0.55, 0.85);
    hullPivot.add(barrel);

    // 4 cheerful penguins seated single-file one behind another inside the bobsled!
    const bobsledColors = [0xd92536, 0x2589e6, 0xf2b324, 0x1aa35a];
    const seatZ = [1.05, 0.22, -0.6, -1.42];
    const seatY = [0.36, 0.42, 0.48, 0.56];
    const riders: BobsledCrew['riders'] = [];

    for (let i = 0; i < 4; i++) {
      const baseStyle = SQUAD_STYLES[i % SQUAD_STYLES.length]!;
      const crewStyle: PenguinStyle = {
        ...baseStyle,
        featherColor: bobsledColors[i]!,
        outfit: 'classic_scarf',
        scale: 0.88,
      };
      const char = this.buildPenguinCharacter(parts, crewStyle, true);
      char.bodyPivot.position.set(0, seatY[i]!, seatZ[i]!);
      hullPivot.add(char.bodyPivot);
      riders.push({
        pivot: char.bodyPivot,
        leftFlipper: char.leftFlipper,
        rightFlipper: char.rightFlipper,
        scarfTail: char.scarfTail,
        phase: i * 0.9,
      });
    }

    this.group.add(root);
    this.bobsled = {
      root,
      hullPivot,
      riders,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vz: 18,
      entrySide: this.rng() < 0.5 ? -1 : 1,
      bumpedTimer: 0,
    };
  }

  private spawnNear(rider: RiderState): void {
    this.phase = 'enter';
    this.squadTimer = 0;
    this.group.visible = true;

    if (this.mode === 'bobsled' && this.bobsled) {
      const b = this.bobsled;
      const spawnZ = rider.position.z + 13;
      const sample = this.surface.sampleSurface(0, spawnZ);
      const startX = sample.centerX + b.entrySide * (sample.trackHalfWidth + 7.5);
      const ground = this.surface.sampleSurface(startX, spawnZ);
      b.z = spawnZ;
      b.x = startX;
      b.y = ground.height;
      b.vx = -b.entrySide * 10;
      b.vz = Math.max(16, rider.speed * 1.02);
      b.bumpedTimer = 0;
      b.root.position.set(b.x, b.y, b.z);
      return;
    }

    for (let i = 0; i < this.members.length; i++) {
      const m = this.members[i]!;
      const spawnZ = rider.position.z + m.zOffset + 6;
      const sample = this.surface.sampleSurface(0, spawnZ);
      const startSideX = sample.centerX + m.entrySide * (sample.trackHalfWidth + 6.5 + i * 1.4);
      const ground = this.surface.sampleSurface(startSideX, spawnZ);
      m.z = spawnZ;
      m.x = startSideX;
      m.y = ground.height;
      m.vx = -m.entrySide * 9;
      m.vz = Math.max(15, rider.speed * 0.98);
      m.bumpedTimer = 0;
      m.spinAngle = 0;
      m.spinTimer = 0;
      m.root.position.set(m.x, m.y, m.z);
    }
  }

  public update(
    dt: number,
    elapsedTime: number,
    rider: RiderState,
  ): PenguinSquadEvent | null {
    if (this.phase === 'done') return null;
    const safeDt = Math.min(dt, 0.05);
    this.bumpCooldown = Math.max(0, this.bumpCooldown - safeDt);

    if (this.phase === 'waiting') {
      if (rider.position.z >= this.triggerZ && rider.position.z < this.track.length - 180) {
        this.spawnNear(rider);
        return { kind: 'entered', mode: this.mode, count: this.getMemberCount() };
      }
      return null;
    }

    this.squadTimer += safeDt;
    let emittedEvent: PenguinSquadEvent | null = null;

    const nearFinish = rider.position.z > this.track.length - 135;
    const nearTunnel = (this.track.tunnels ?? []).some(
      (t) => rider.position.z > t.zStart - 75 && rider.position.z < t.zEnd + 15,
    );

    if (this.phase === 'enter' && this.squadTimer >= 1.55) {
      this.phase = 'play';
    } else if (this.phase === 'play' && (this.squadTimer >= 9.0 || nearFinish || nearTunnel)) {
      this.phase = 'depart';
      if (!this.everBumped) {
        emittedEvent = {
          kind: 'dodged',
          mode: this.mode,
          count: this.getMemberCount(),
          bonusPoints: this.mode === 'bobsled' ? 250 : 200,
        };
      }
    } else if (this.phase === 'depart' && this.squadTimer >= 13.6) {
      this.phase = 'done';
      this.group.visible = false;
      return emittedEvent;
    }

    const baseSpeed = Math.max(13, rider.speed);

    if (this.mode === 'bobsled' && this.bobsled) {
      const bEv = this.updateBobsled(safeDt, elapsedTime, rider, baseSpeed);
      return bEv ?? emittedEvent;
    }

    for (let i = 0; i < this.members.length; i++) {
      const m = this.members[i]!;
      const sample = this.surface.sampleSurface(m.x, m.z);
      const pisteMax = Math.max(6, sample.trackHalfWidth * 0.78);

      let targetVz = baseSpeed * 1.02;
      let targetX = sample.centerX + m.latOffset;

      if (this.phase === 'enter') {
        const desiredZ = rider.position.z + m.zOffset + 4;
        targetVz = baseSpeed + THREE.MathUtils.clamp((desiredZ - m.z) * 1.8, -4, 14);
        targetX = sample.centerX + THREE.MathUtils.clamp(m.latOffset, -pisteMax, pisteMax);
      } else if (this.phase === 'play') {
        const t = elapsedTime + m.phaseOffset;
        if (m.style.personality === 'cutter') {
          const cutWave = Math.sin(t * 2.15) * 4.4;
          const riderLocal = THREE.MathUtils.clamp(rider.position.x - sample.centerX, -pisteMax * 0.75, pisteMax * 0.75);
          targetX = sample.centerX + THREE.MathUtils.clamp(riderLocal + cutWave, -pisteMax, pisteMax);
          const desiredZ = rider.position.z + 6.5 + Math.sin(t * 1.2) * 3.0;
          targetVz = baseSpeed + THREE.MathUtils.clamp((desiredZ - m.z) * 2.1, -5, 13);
        } else if (m.style.personality === 'spinner') {
          targetX = sample.centerX + Math.sin(t * 1.65) * Math.min(pisteMax * 0.85, 8.2);
          const desiredZ = rider.position.z + 11.5 + Math.cos(t * 1.1) * 3.2;
          targetVz = baseSpeed + THREE.MathUtils.clamp((desiredZ - m.z) * 1.9, -5, 12);
          if (m.spinTimer <= 0 && Math.sin(t * 1.9) > 0.94) {
            m.spinTimer = 0.72;
          }
        } else if (m.style.personality === 'hopper') {
          targetX = sample.centerX + Math.cos(t * 1.55) * Math.min(pisteMax * 0.78, 7.2);
          const desiredZ = rider.position.z + 15.0 + Math.sin(t * 1.4) * 2.8;
          targetVz = baseSpeed + THREE.MathUtils.clamp((desiredZ - m.z) * 1.8, -5, 12);
        } else {
          targetX = sample.centerX - Math.sin(t * 1.95) * Math.min(pisteMax * 0.82, 7.6);
          const desiredZ = rider.position.z + 9.5 + Math.cos(t * 1.5) * 2.6;
          targetVz = baseSpeed + THREE.MathUtils.clamp((desiredZ - m.z) * 2.0, -5, 12);
        }
      } else {
        const departT = Math.max(0, this.squadTimer - 9.0);
        targetVz = baseSpeed + 13 + i * 1.5;
        targetX = sample.centerX + this.departSide * (pisteMax + 2 + departT * 4.5);
      }

      if (m.bumpedTimer > 0) {
        m.bumpedTimer = Math.max(0, m.bumpedTimer - safeDt);
        m.spinAngle += safeDt * 13.5;
      } else {
        const steerVx = THREE.MathUtils.clamp((targetX - m.x) * 3.4, -12, 12);
        m.vx = THREE.MathUtils.lerp(m.vx, steerVx, 1 - Math.exp(-safeDt * 6.5));
      }

      m.vz = THREE.MathUtils.lerp(m.vz, targetVz, 1 - Math.exp(-safeDt * 4.8));
      m.x += m.vx * safeDt;
      m.z += m.vz * safeDt;

      const ground = this.surface.sampleSurface(m.x, m.z);

      let hopY = 0;
      if (m.style.personality === 'hopper' && this.phase === 'play') {
        m.hopPhase += safeDt * 4.4;
        const arc = Math.max(0, Math.sin(m.hopPhase));
        hopY = arc * arc * 0.85;
      } else if (m.spinTimer > 0) {
        m.spinTimer = Math.max(0, m.spinTimer - safeDt);
        const progress = 1 - m.spinTimer / 0.72;
        m.spinAngle = progress * Math.PI * 2;
        hopY = Math.sin(progress * Math.PI) * 0.95;
      } else if (m.bumpedTimer > 0) {
        hopY = Math.sin((m.bumpedTimer / 0.75) * Math.PI) * 0.7;
      } else {
        m.spinAngle = THREE.MathUtils.lerp(m.spinAngle, 0, 1 - Math.exp(-safeDt * 10));
      }

      m.y = ground.height + hopY;
      m.root.position.set(m.x, m.y, m.z);

      const bankRoll = THREE.MathUtils.clamp(-m.vx * 0.045, -0.34, 0.34);
      const waddle = Math.sin(elapsedTime * 8.5 + m.phaseOffset) * 0.08;
      const tuckLean = this.phase === 'depart' ? 0.32 : 0.08;

      this.alignToSlope(m.root, ground.normal, m.vx, m.vz);
      m.bodyPivot.rotation.set(tuckLean, m.spinAngle, bankRoll + waddle, 'YXZ');

      const flapSpeed = m.style.personality === 'cutter' || m.bumpedTimer > 0 ? 15 : 9.5;
      const flapAmp = this.phase === 'depart' ? 0.22 : 0.48;
      const flap = Math.sin(elapsedTime * flapSpeed + m.phaseOffset) * flapAmp;
      // Right-hand rule around +Z: negative Z lifts LeftFlipper (-X) outward, positive Z lifts RightFlipper (+X) outward
      m.leftFlipper.rotation.z = -(0.42 + flap);
      m.rightFlipper.rotation.z = 0.42 + flap;
      m.scarfTail.rotation.y = Math.sin(elapsedTime * 11 + m.phaseOffset) * 0.35 - m.vx * 0.03;
      m.scarfTail.rotation.x = 0.12 + Math.cos(elapsedTime * 9 + m.phaseOffset) * 0.14;

      if (
        (this.phase === 'play' || this.phase === 'enter') &&
        this.bumpCooldown <= 0 &&
        m.bumpedTimer <= 0 &&
        rider.mode === 'ground'
      ) {
        const dx = rider.position.x - m.x;
        const dz = rider.position.z - m.z;
        const dy = Math.abs(rider.position.y - m.y);
        if (dy < 1.8 && dx * dx + dz * dz < 2.25) {
          this.bumpCooldown = 1.8;
          this.everBumped = true;
          m.bumpedTimer = 0.75;
          const pushDir = dx >= 0 ? -1 : 1;
          m.vx = pushDir * 11.5;
          emittedEvent = { kind: 'bumped', mode: this.mode, count: this.members.length };
        }
      }
    }

    return emittedEvent;
  }

  private updateBobsled(
    dt: number,
    elapsedTime: number,
    rider: RiderState,
    baseSpeed: number,
  ): PenguinSquadEvent | null {
    const b = this.bobsled!;
    const sample = this.surface.sampleSurface(b.x, b.z);
    const pisteMax = Math.max(6, sample.trackHalfWidth * 0.72);

    let targetVz = baseSpeed * 1.04;
    let targetX = sample.centerX;

    if (this.phase === 'enter') {
      const desiredZ = rider.position.z + 10.5;
      targetVz = baseSpeed + THREE.MathUtils.clamp((desiredZ - b.z) * 2.0, -4, 15);
      targetX = sample.centerX;
    } else if (this.phase === 'play') {
      // Sweeping playful bobsled S-carves cutting across Rudolf's lane!
      const riderLocal = THREE.MathUtils.clamp(rider.position.x - sample.centerX, -pisteMax * 0.65, pisteMax * 0.65);
      const wave = Math.sin(elapsedTime * 1.85) * Math.min(pisteMax * 0.85, 6.8);
      targetX = sample.centerX + THREE.MathUtils.clamp(riderLocal * 0.55 + wave, -pisteMax, pisteMax);
      const desiredZ = rider.position.z + 8.5 + Math.sin(elapsedTime * 1.1) * 3.2;
      targetVz = baseSpeed + THREE.MathUtils.clamp((desiredZ - b.z) * 2.0, -5, 14);
    } else {
      const departT = Math.max(0, this.squadTimer - 9.0);
      targetVz = baseSpeed + 16;
      targetX = sample.centerX + this.departSide * (pisteMax + 3 + departT * 4.2);
    }

    if (b.bumpedTimer > 0) {
      b.bumpedTimer = Math.max(0, b.bumpedTimer - dt);
    } else {
      const steerVx = THREE.MathUtils.clamp((targetX - b.x) * 3.1, -11, 11);
      b.vx = THREE.MathUtils.lerp(b.vx, steerVx, 1 - Math.exp(-dt * 5.8));
    }
    b.vz = THREE.MathUtils.lerp(b.vz, targetVz, 1 - Math.exp(-dt * 4.5));
    b.x += b.vx * dt;
    b.z += b.vz * dt;

    const ground = this.surface.sampleSurface(b.x, b.z);
    b.y = ground.height + 0.02;
    b.root.position.set(b.x, b.y, b.z);

    this.alignToSlope(b.root, ground.normal, b.vx, b.vz);
    const bankRoll = THREE.MathUtils.clamp(-b.vx * 0.024, -0.16, 0.16);
    b.hullPivot.rotation.set(0, 0, bankRoll);

    // Animate all 4 penguins cheering with flippers up in the air and leaning into turns together!
    for (let i = 0; i < b.riders.length; i++) {
      const r = b.riders[i]!;
      const cheer = Math.sin(elapsedTime * 9.5 + r.phase);
      // Front driver leans forward steering; rear 3 penguins throw flippers high & outward in the air!
      if (i === 0) {
        r.pivot.rotation.set(0.18, 0, bankRoll * 0.6);
        r.leftFlipper.rotation.z = -(0.65 + cheer * 0.16);
        r.rightFlipper.rotation.z = 0.65 + cheer * 0.16;
      } else {
        r.pivot.rotation.set(-0.06 + cheer * 0.07, Math.sin(elapsedTime * 3.2 + r.phase) * 0.16, bankRoll * 1.1);
        r.leftFlipper.rotation.z = -(2.05 + cheer * 0.32);
        r.rightFlipper.rotation.z = 2.05 + cheer * 0.32;
      }
      if (r.scarfTail) {
        r.scarfTail.rotation.y = Math.sin(elapsedTime * 12 + r.phase) * 0.32 - b.vx * 0.025;
        r.scarfTail.rotation.x = 0.15 + Math.cos(elapsedTime * 9 + r.phase) * 0.12;
      }
    }

    if (
      (this.phase === 'play' || this.phase === 'enter') &&
      this.bumpCooldown <= 0 &&
      b.bumpedTimer <= 0 &&
      rider.mode === 'ground'
    ) {
      const dx = rider.position.x - b.x;
      const dz = rider.position.z - b.z;
      const dy = Math.abs(rider.position.y - b.y);
      // Elongated capsule-like hit check matching the 4.5m bobsled hull
      if (dy < 1.9 && Math.abs(dx) < 1.35 && Math.abs(dz) < 2.65) {
        this.bumpCooldown = 1.8;
        this.everBumped = true;
        b.bumpedTimer = 0.65;
        b.vx = (dx >= 0 ? -1 : 1) * 10.5;
        return { kind: 'bumped', mode: 'bobsled', count: 4 };
      }
    }

    return null;
  }

  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpFwd = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpBasisMat = new THREE.Matrix4();

  /** Build an orthonormal surface-tangent quaternion so skis, boards, and the 4.5m bobsled hug the slope flush. */
  private alignToSlope(
    target: THREE.Object3D,
    normal: { x: number; y: number; z: number },
    vx: number,
    vz: number,
  ): void {
    this.tmpUp.set(normal.x, normal.y, normal.z).normalize();
    this.tmpFwd.set(vx, 0, Math.max(2, vz));
    // Project horizontal heading onto the slope plane so nose (+Z) pitches downhill cleanly!
    const d = this.tmpFwd.dot(this.tmpUp);
    this.tmpFwd.addScaledVector(this.tmpUp, -d);
    if (this.tmpFwd.lengthSq() < 1e-6) this.tmpFwd.set(0, 0, 1);
    else this.tmpFwd.normalize();
    this.tmpRight.crossVectors(this.tmpUp, this.tmpFwd).normalize();
    this.tmpBasisMat.makeBasis(this.tmpRight, this.tmpUp, this.tmpFwd);
    target.quaternion.setFromRotationMatrix(this.tmpBasisMat);
  }

  private clearMeshes(): void {
    this.group.clear();
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    this.geos.length = 0;
    this.mats.length = 0;
    this.members.length = 0;
    this.bobsled = null;
  }

  public dispose(): void {
    this.group.removeFromParent();
    this.clearMeshes();
  }
}
