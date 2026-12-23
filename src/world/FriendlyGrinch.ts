import * as THREE from 'three';
import type { Vec3 } from '../core/Contracts';

/**
 * Friendly Grinch — styled closely after the iconic cheerful Santa-coat Grinch:
 * wide fluffy pear-shaped green cheeks, big white/yellow-green eyes, warm cheek-to-cheek grin,
 * fuzzy A-line red Santa tunic with fluffy white fur scalloped collar & hem,
 * slender red sleeves with white fur cuffs & bare expressive lime-green hands,
 * fuzzy green furry hip tuft, spindly lime-green legs & long elfin feet,
 * and drooping red Santa hat with white pom-pom hanging beside his cheek.
 *
 * Local frame: feet on y = 0, facing +Z, his left side is +X.
 * Consumer owns `root` position / rotation.y / scale; all animation happens on inner pivots.
 */

export type FriendlyGrinchMode = 'sit_sofa' | 'slope_ambush' | 'yard_snowball';

export interface FriendlyGrinchUpdateOpts {
  /** World-space position Grinch looks at / reacts to (Rudolf). */
  playerPos?: Vec3;
  /** 0 = idle. 0→RELEASE_PHASE wind-up (snowball visible), then throw and follow-through up to 1. */
  throwPhase?: number;
  /** Seconds left of the dizzy flail/giggle wobble after being hit by a snowball. */
  hitReactTimer?: number;
  /** 0..1 belly-laugh intensity (after a throw). */
  laugh?: number;
  /** -1..1 lateral movement (his local X) for sidestep lean; yard mode. */
  sidestep?: number;
  /** Signed local velocity as a fraction of maximum yard speed. */
  moveForward?: number;
  moveRight?: number;
  /** Normalized ground speed for callers without local velocity. */
  energy?: number;
  /** Force a cheerful right-paw wave (standing modes). */
  wave?: boolean;
  /** Height of the sofa seat top above root y for 'sit_sofa' (default 0.55). */
  seatHeight?: number;
}

const HIP_Y = 0.64;
const THIGH = 0.30;
const SHIN = 0.31;
const SOLE_DEPTH = 0.036;
const UPPER_ARM = 0.31;
const FOREARM = 0.27;
const WAVE_RADIUS = 3.2;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const seg = (p: number, a: number, b: number) => {
  const t = clamp((p - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

export class FriendlyGrinchRig {
  /** Throw phase at which the snowball leaves the hand on slope ambushes. */
  static readonly RELEASE_PHASE = 0.6;
  /** Throw phase at which the snowball leaves the hand after full yard scoop + pack. */
  static readonly YARD_RELEASE_PHASE = 0.82;

  readonly root = new THREE.Group();
  readonly torso = new THREE.Group();
  readonly head = new THREE.Group();
  readonly leftArm = new THREE.Group();
  readonly rightArm = new THREE.Group();
  readonly leftLeg = new THREE.Group();
  readonly rightLeg = new THREE.Group();
  readonly hatTip = new THREE.Group();
  readonly scarfTail = new THREE.Group();
  readonly heldSnowball: THREE.Mesh;
  readonly heldMug = new THREE.Group();

  private readonly hips = new THREE.Group();
  private readonly leftForearm = new THREE.Group();
  private readonly rightForearm = new THREE.Group();
  private readonly leftShin = new THREE.Group();
  private readonly rightShin = new THREE.Group();
  private readonly leftEye = new THREE.Group();
  private readonly rightEye = new THREE.Group();
  private readonly leftBrow: THREE.Mesh;
  private readonly rightBrow: THREE.Mesh;
  private readonly mouthOpen: THREE.Mesh;
  private readonly steam: THREE.Mesh[] = [];

  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly mats: THREE.Material[] = [];
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  private readonly phaseOffset = Math.random() * 10;
  private walkPhase = 0;
  private readonly leftFoot = new THREE.Group();
  private readonly rightFoot = new THREE.Group();
  private waveAmount = 0;
  private hitAmount = 0;
  private laughAmount = 0;

  constructor() {
    this.root.name = 'FriendlyGrinch';
    this.torso.rotation.order = 'YXZ';
    this.head.rotation.order = 'YXZ';

    const mat = <T extends THREE.Material>(m: T): T => {
      this.mats.push(m);
      return m;
    };
    const std = (color: number, roughness: number, extra?: THREE.MeshStandardMaterialParameters) =>
      mat(new THREE.MeshStandardMaterial({ color, roughness, metalness: 0, ...extra }));

    // Signature Illumination-style fuzzy Grinch palette
    const fur = std(0x88c928, 0.90);       // vivid warm chartreuse-lime fur
    const furLight = std(0xb4e252, 0.92);  // sunlit face & cheek highlight
    const furDeep = std(0x5f9619, 0.92);   // shaded hip & brow fur
    const browFur = std(0x2d4f0e, 0.90);   // dark olive-green expressive eyebrows
    const noseMat = std(0x1e2c14, 0.35);   // tiny dark button nose
    const coatRed = std(0xb82428, 0.86);   // fuzzy warm Santa-velvet crimson tunic
    const fluff = std(0xf2efe9, 0.96);     // plush snowy-white fur collar, hem, cuffs & pom-pom
    const sclera = std(0xfdfcf8, 0.14);    // bright white eye sclera
    const iris = std(0x98c426, 0.18, { emissive: 0x2d4206, emissiveIntensity: 0.22 });
    const pupil = std(0x10140c, 0.06);
    const glint = mat(new THREE.MeshBasicMaterial({ color: 0xffffff }));
    const smileMat = std(0x6e231c, 0.55);  // warm curved grin line
    const mouthInside = std(0x7c1b24, 0.62);
    const tongue = std(0xe86c7a, 0.58);
    const snow = std(0xf6fbff, 0.70, { emissive: 0x9fd8ff, emissiveIntensity: 0.18 });
    const cocoa = std(0x5a3018, 0.45);
    const steamMat = mat(
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.28, depthWrite: false }),
    );

    const geo = <T extends THREE.BufferGeometry>(g: T): T => {
      this.geos.push(g);
      return g;
    };
    const sphere = geo(new THREE.SphereGeometry(1, 22, 16));
    const sphereLo = geo(new THREE.SphereGeometry(1, 10, 8));
    const cyl = geo(new THREE.CylinderGeometry(1, 1, 1, 16));
    const taper = geo(new THREE.CylinderGeometry(0.75, 1, 1, 14));
    const tuft = geo(new THREE.ConeGeometry(1, 1, 7));

    const add = (
      parent: THREE.Object3D,
      g: THREE.BufferGeometry,
      m: THREE.Material,
      px: number,
      py: number,
      pz: number,
      sx: number,
      sy: number,
      sz: number,
    ): THREE.Mesh => {
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(px, py, pz);
      mesh.scale.set(sx, sy, sz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };

    // ---- Hips: round fuzzy lime-green furry pelvis peeking below the Santa coat ----
    this.hips.position.y = HIP_Y;
    this.root.add(this.hips);
    this.hips.add(this.torso);

    // Plump fuzzy green furry hips/shorts under the coat hem (iconic Grinch silhouette!)
    add(this.torso, sphere, fur, 0, -0.02, 0, 0.245, 0.195, 0.215);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const t = add(
        this.torso,
        tuft,
        i % 2 === 0 ? fur : furDeep,
        Math.sin(a) * 0.20,
        -0.11,
        Math.cos(a) * 0.18,
        0.052,
        0.13,
        0.048,
      );
      t.rotation.set(Math.PI + Math.cos(a) * 0.28, 0, Math.sin(a) * 0.28);
    }

    // ---- Fuzzy A-Line Red Santa Tunic / Coat (narrow shoulders -> flaring bell hem) ----
    const coatGeo = geo(new THREE.CylinderGeometry(0.155, 0.285, 0.72, 24, 6, false));
    coatGeo.translate(0, 0.36, 0);
    // Subtle organic round belly curve on the front of the red tunic
    const cPos = coatGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < cPos.count; i++) {
      const vx = cPos.getX(i);
      const vy = cPos.getY(i);
      const vz = cPos.getZ(i);
      const hFrac = vy / 0.72;
      const belly = Math.sin(hFrac * Math.PI) * 0.045;
      cPos.setXYZ(i, vx * (1 + belly * 0.35), vy, vz * (0.88 + belly * 0.75) + belly * 0.28);
    }
    coatGeo.computeVertexNormals();
    const coatMesh = new THREE.Mesh(coatGeo, coatRed);
    coatMesh.position.set(0, 0.06, 0);
    coatMesh.castShadow = true;
    coatMesh.receiveShadow = true;
    this.torso.add(coatMesh);

    // Soft rounded upper shoulder yoke of the red coat
    add(this.torso, sphere, coatRed, 0, 0.76, 0, 0.175, 0.085, 0.145);

    // Thick fluffy white fur hem ringing the bottom of the red Santa coat
    const hemGeo = geo(new THREE.TorusGeometry(0.275, 0.056, 12, 28));
    hemGeo.rotateX(Math.PI / 2);
    const hem = new THREE.Mesh(hemGeo, fluff);
    hem.position.set(0, 0.075, 0.006);
    hem.scale.set(1.0, 1.05, 0.90);
    hem.castShadow = true;
    this.torso.add(hem);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      add(
        this.torso,
        sphereLo,
        fluff,
        Math.sin(a) * 0.28,
        0.075 + ((i % 2) * 0.014 - 0.007),
        Math.cos(a) * 0.25 + 0.006,
        0.052,
        0.048,
        0.052,
      );
    }

    // Two-petal scalloped fluffy white fur Peter-Pan collar right around the neck!
    for (const side of [-1, 1]) {
      const petal = add(this.torso, sphere, fluff, side * 0.078, 0.785, 0.065, 0.095, 0.068, 0.088);
      petal.rotation.set(0.32, side * 0.25, side * -0.28);
      add(this.torso, sphereLo, fluff, side * 0.115, 0.805, 0.015, 0.068, 0.055, 0.068);
    }
    add(this.torso, sphere, fluff, 0, 0.815, -0.075, 0.135, 0.058, 0.072);

    // Keep scarfTail group mounted cleanly (subtle back collar fluff accent) so public API stays intact
    this.scarfTail.position.set(0, 0.79, -0.08);
    this.torso.add(this.scarfTail);

    // Slender fuzzy lime-green Grinch neck rising cleanly out of the white fur collar
    add(this.torso, taper, fur, 0, 0.885, 0.01, 0.062, 0.14, 0.062);

    // ---- Iconic Pear-Shaped Grinch Head (wide fluffy cheeks, narrow brow, huge warm smile) ----
    this.head.position.set(0, 0.94, 0.015);
    this.torso.add(this.head);

    // Wide plush lower cheeks tapering smoothly into a slender green chin & narrow forehead
    add(this.head, sphere, fur, 0, 0.155, 0.01, 0.245, 0.175, 0.195);        // main lower face
    for (const side of [-1, 1]) {
      // Signature wide flared furry Grinch cheek puffs!
      const cheek = add(this.head, sphere, fur, side * 0.195, 0.165, 0.025, 0.135, 0.105, 0.125);
      cheek.rotation.z = side * 0.18;
      // Fluffy cheek side fur wisps fanning outward just like the movie render
      for (let i = 0; i < 4; i++) {
        const w = add(
          this.head,
          tuft,
          i % 2 === 0 ? fur : furLight,
          side * (0.285 + (i % 2) * 0.015),
          0.115 + i * 0.036,
          0.02 - i * 0.008,
          0.034,
          0.105,
          0.032,
        );
        w.rotation.z = -side * (1.78 - i * 0.26);
      }
    }
    add(this.head, sphere, furLight, 0, 0.135, 0.115, 0.175, 0.115, 0.125);  // soft sunlit muzzle/cheeks
    add(this.head, sphere, fur, 0, 0.295, -0.005, 0.178, 0.185, 0.175);      // narrower upper crown
    add(this.head, sphere, fur, 0, 0.045, 0.045, 0.105, 0.075, 0.095);       // soft rounded chin

    // Expressive eyes: bright white sclera, vivid yellow-green irises, glossy dark pupils & eyelids
    const buildEye = (eye: THREE.Group, side: number) => {
      eye.position.set(side * 0.072, 0.268, 0.148);
      eye.rotation.y = side * 0.16;
      this.head.add(eye);
      add(eye, sphere, sclera, 0, 0, 0, 0.056, 0.052, 0.036);
      add(eye, sphere, iris, -side * 0.004, -0.002, 0.022, 0.034, 0.036, 0.022);
      add(eye, sphere, pupil, -side * 0.005, -0.002, 0.035, 0.019, 0.021, 0.014);
      add(eye, sphereLo, glint, 0.012, 0.015, 0.046, 0.009, 0.009, 0.005);
      // Warm soft green upper eyelid rim for kind, friendly expression
      const lid = add(eye, sphere, fur, 0, 0.030, 0.012, 0.058, 0.022, 0.038);
      lid.rotation.z = -side * 0.12;
    };
    buildEye(this.leftEye, 1);
    buildEye(this.rightEye, -1);

    // Expressive arched furry dark-green eyebrows (cheerful & warm, inner ends lifted)
    this.leftBrow = add(this.head, sphere, browFur, 0.076, 0.348, 0.164, 0.062, 0.018, 0.022);
    this.rightBrow = add(this.head, sphere, browFur, -0.076, 0.348, 0.164, 0.062, 0.018, 0.022);
    this.leftBrow.rotation.z = -0.18;
    this.rightBrow.rotation.z = 0.18;

    // Tiny cute dark button nose centered right below the eyes
    add(this.head, sphere, noseMat, 0, 0.218, 0.212, 0.028, 0.019, 0.020);

    // Signature huge friendly cheek-to-cheek Grinch smile (proud of muzzle surface so zero clipping!)
    const smileGeo = geo(new THREE.TorusGeometry(0.186, 0.0135, 10, 32, Math.PI * 0.72));
    const smile = new THREE.Mesh(smileGeo, smileMat);
    smile.position.set(0, 0.246, 0.182);
    smile.rotation.set(-0.24, 0, Math.PI + Math.PI * 0.14);
    smile.scale.set(1.06, 0.68, 1.0);
    this.head.add(smile);
    for (const side of [-1, 1]) {
      // Cute upturned dimple creases at both ends of the wide grin
      const dimple = add(this.head, sphereLo, furDeep, side * 0.194, 0.186, 0.172, 0.016, 0.024, 0.012);
      dimple.rotation.z = side * 0.35;
    }
    this.mouthOpen = add(this.head, sphere, mouthInside, 0, 0.122, 0.218, 0.088, 0.052, 0.030);
    add(this.mouthOpen, sphereLo, tongue, 0, -0.34, 0.35, 0.62, 0.45, 0.60);
    this.mouthOpen.scale.y = 0.004;

    // ---- Plush Red Santa Hat draping along his right side down to his cheek/shoulder ----
    const hat = new THREE.Group();
    hat.position.set(0, 0.39, -0.005);
    hat.rotation.set(-0.12, 0, 0.06);
    this.head.add(hat);

    // Thick fluffy white fur hat brim hugging the forehead
    const brimGeo = geo(new THREE.TorusGeometry(0.172, 0.048, 12, 26));
    brimGeo.rotateX(Math.PI / 2);
    const brim = new THREE.Mesh(brimGeo, fluff);
    brim.scale.set(1.04, 1.08, 0.96);
    brim.castShadow = true;
    hat.add(brim);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      add(hat, sphereLo, fluff, Math.sin(a) * 0.176, ((i % 2) - 0.5) * 0.018, Math.cos(a) * 0.165, 0.042, 0.038, 0.042);
    }

    // Rounded velvet red hat crown
    const hatLowGeo = geo(new THREE.CylinderGeometry(0.105, 0.172, 0.18, 20));
    hatLowGeo.translate(0, 0.09, 0);
    const hatLow = new THREE.Mesh(hatLowGeo, coatRed);
    hatLow.castShadow = true;
    hat.add(hatLow);
    add(hat, sphere, coatRed, -0.02, 0.175, -0.01, 0.115, 0.085, 0.105);

    // Drooping Santa hat tail curving smoothly down the right side (-X) right beside his cheek!
    this.hatTip.position.set(-0.145, 0.135, 0.018);
    this.hatTip.rotation.z = -2.65;
    hat.add(this.hatTip);
    const hatTailGeo = geo(new THREE.CylinderGeometry(0.028, 0.088, 0.36, 16));
    hatTailGeo.translate(0, 0.18, 0);
    const hatTail = new THREE.Mesh(hatTailGeo, coatRed);
    hatTail.castShadow = true;
    this.hatTip.add(hatTail);

    // Fluffy white Santa pom-pom dangling right beside his cheek
    add(this.hatTip, sphere, fluff, 0, 0.39, 0, 0.068, 0.068, 0.068);
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      add(
        this.hatTip,
        sphereLo,
        fluff,
        Math.sin(a) * 0.044,
        0.39 + Math.cos(a * 2) * 0.026,
        Math.cos(a) * 0.044,
        0.036,
        0.036,
        0.036,
      );
    }

    // ---- Long Slender Red Santa Sleeves + Fluffy White Cuffs + Expressive Bare Green Hands ----
    const buildArm = (arm: THREE.Group, forearm: THREE.Group, side: number): THREE.Group => {
      arm.position.set(side * 0.165, 0.72, 0.0);
      this.torso.add(arm);
      // Red sleeve shoulder & slender upper arm
      add(arm, sphere, coatRed, 0, 0, 0, 0.068, 0.068, 0.068);
      add(arm, taper, coatRed, 0, -UPPER_ARM * 0.5, 0, 0.054, UPPER_ARM, 0.054);

      forearm.position.y = -UPPER_ARM;
      arm.add(forearm);
      add(forearm, sphere, coatRed, 0, 0, 0, 0.048, 0.048, 0.048);
      add(forearm, cyl, coatRed, 0, -FOREARM * 0.48, 0, 0.044, FOREARM * 0.94, 0.044);

      // Hand pivot with fluffy white wrist cuff & bare slender expressive lime-green Grinch fingers!
      const hand = new THREE.Group();
      hand.position.y = -FOREARM;
      forearm.add(hand);

      const cuffGeo = geo(new THREE.TorusGeometry(0.052, 0.028, 10, 18));
      cuffGeo.rotateX(Math.PI / 2);
      const cuff = new THREE.Mesh(cuffGeo, fluff);
      cuff.position.y = 0.015;
      cuff.castShadow = true;
      hand.add(cuff);

      // Bare slender fuzzy lime-green palm
      add(hand, sphere, fur, 0, -0.052, 0.006, 0.052, 0.066, 0.032);
      // Four graceful long green Grinch fingers fanned expressively
      for (let f = 0; f < 4; f++) {
        const fx = (f - 1.5) * 0.025;
        const flen = 0.082 - Math.abs(f - 1.5) * 0.011;
        const finger = add(hand, taper, furLight, fx, -0.105 - flen * 0.35, 0.012, 0.014, flen, 0.013);
        finger.rotation.z = fx * 2.4;
        finger.rotation.x = 0.18;
      }
      // Expressive opposing green thumb
      const thumb = add(hand, taper, furLight, -side * 0.055, -0.058, 0.024, 0.016, 0.068, 0.015);
      thumb.rotation.z = -side * 0.85;
      thumb.rotation.x = 0.25;
      return hand;
    };

    const leftHand = buildArm(this.leftArm, this.leftForearm, 1);
    const rightHand = buildArm(this.rightArm, this.rightForearm, -1);

    this.heldSnowball = add(rightHand, sphere, snow, 0, -0.155, 0.025, 0.095, 0.095, 0.095);
    this.heldSnowball.visible = false;

    // Warm festive cocoa mug held in his left hand when relaxing on the chalet sofa
    this.heldMug.position.set(-0.02, -0.09, 0.072);
    this.heldMug.rotation.x = Math.PI / 2;
    leftHand.add(this.heldMug);
    const mugGeo = geo(new THREE.CylinderGeometry(0.056, 0.048, 0.112, 16));
    const mug = new THREE.Mesh(mugGeo, coatRed);
    mug.castShadow = true;
    this.heldMug.add(mug);
    add(this.heldMug, cyl, fluff, 0, 0.044, 0, 0.058, 0.02, 0.058);
    add(this.heldMug, cyl, cocoa, 0, 0.052, 0, 0.048, 0.012, 0.048);
    for (let i = 0; i < 3; i++) {
      add(this.heldMug, sphereLo, fluff, Math.sin(i * 2.1) * 0.02, 0.063, Math.cos(i * 2.1) * 0.02, 0.016, 0.011, 0.016);
    }
    const handleGeo = geo(new THREE.TorusGeometry(0.031, 0.009, 6, 12, Math.PI));
    const handle = new THREE.Mesh(handleGeo, coatRed);
    handle.position.set(0.054, 0, 0);
    handle.rotation.z = -Math.PI / 2;
    this.heldMug.add(handle);
    for (let i = 0; i < 3; i++) {
      const wisp = add(this.heldMug, sphereLo, steamMat, 0, 0.1, 0, 0.02, 0.03, 0.02);
      wisp.castShadow = false;
      this.steam.push(wisp);
    }
    this.heldMug.visible = false;

    // ---- Spindly Fuzzy Lime-Green Legs + Long Flat Elfin Furry Feet (splayed outward!) ----
    const buildLeg = (leg: THREE.Group, shin: THREE.Group, side: number) => {
      leg.position.set(side * 0.095, -0.03, 0);
      this.hips.add(leg);
      // Tapered skinny thigh coming down from the fluffy hip tuft
      add(leg, taper, fur, 0, -THIGH * 0.5, 0, 0.052, THIGH, 0.052);
      shin.position.y = -THIGH;
      leg.add(shin);
      add(shin, sphere, fur, 0, 0, 0, 0.042, 0.042, 0.042);
      add(shin, cyl, fur, 0, -SHIN * 0.46, 0, 0.034, SHIN * 0.92, 0.034);

      // Iconic long flat furry green Grinch feet turned slightly outward!
      const footGrp = side > 0 ? this.leftFoot : this.rightFoot;
      footGrp.position.set(0, -SHIN + 0.032, 0.02);
      footGrp.rotation.y = side * 0.48;
      shin.add(footGrp);
      add(footGrp, sphere, fur, 0, 0, 0.085, 0.062, SOLE_DEPTH, 0.185);
      add(footGrp, sphere, furLight, 0, 0.004, 0.215, 0.042, 0.028, 0.075);
      for (let i = -1; i <= 1; i++) {
        const toeTuft = add(footGrp, tuft, fur, i * 0.025, 0.005, 0.27 - Math.abs(i) * 0.012, 0.018, 0.055, 0.018);
        toeTuft.rotation.x = Math.PI * 0.5;
      }
    };
    buildLeg(this.leftLeg, this.leftShin, 1);
    buildLeg(this.rightLeg, this.rightShin, -1);
  }

  private plantFoot(leg: THREE.Group, shin: THREE.Group, foot: THREE.Group, yaw: number): number {
    this.tmp.copy(foot.position).applyQuaternion(shin.quaternion)
      .add(shin.position).applyQuaternion(leg.quaternion).add(leg.position);
    // Cancel thigh and knee rotation while retaining the toes' outward angle.
    foot.quaternion.multiplyQuaternions(leg.quaternion, shin.quaternion).invert();
    foot.rotateY(yaw);
    return SOLE_DEPTH - this.tmp.y;
  }

  /** World position of the right hand (snowball spawn point). Valid after scene matrices update. */
  getThrowHandWorldPosition(target: THREE.Vector3): THREE.Vector3 {
    return this.heldSnowball.getWorldPosition(target);
  }

  update(dt: number, elapsedTime: number, mode: FriendlyGrinchMode, opts?: FriendlyGrinchUpdateOpts): void {
    this.root.rotation.x = this.root.rotation.z = 0;
    const t = elapsedTime + this.phaseOffset;
    const k = 1 - Math.exp(-dt * 12);
    const throwPhase = clamp(opts?.throwPhase ?? 0, 0, 1);
    const hitTarget =
      (opts?.hitReactTimer ?? 0) > 0 && mode !== 'sit_sofa'
        ? Math.min(1, (opts?.hitReactTimer ?? 0) / 0.35)
        : 0;
    this.hitAmount += (hitTarget - this.hitAmount) * (1 - Math.exp(-dt * 14));
    this.laughAmount += (clamp(opts?.laugh ?? 0, 0, 1) - this.laughAmount) * (1 - Math.exp(-dt * 8));
    const hit = this.hitAmount;

    // ---- Look at Rudolf ----
    let lookYaw = 0;
    let lookPitch = 0;
    let dist = Infinity;
    const p = opts?.playerPos;
    if (p) {
      this.root.getWorldPosition(this.tmp2);
      dist = Math.hypot(p.x - this.tmp2.x, p.z - this.tmp2.z);
      this.tmp.set(p.x, p.y + 1.0, p.z);
      this.root.worldToLocal(this.tmp);
      const headY = this.hips.position.y + 1.1;
      lookYaw = clamp(Math.atan2(this.tmp.x, this.tmp.z), -1.25, 1.25);
      lookPitch = clamp(-Math.atan2(this.tmp.y - headY, Math.hypot(this.tmp.x, this.tmp.z)), -0.5, 0.5);
    }

    // ---- Base pose per mode ----
    const breathe = Math.sin(t * 1.9);
    const chuckleEnv = Math.pow(Math.max(0, Math.sin(t * 0.55)), 8);
    let laugh = this.laughAmount;
    let hipsY = HIP_Y;
    let hipsX = 0;
    let torsoX = 0;
    let torsoY = 0;
    let torsoZ = 0;
    let headX = lookPitch;
    let headY = lookYaw * 0.75;
    let headZ = 0;
    let lArmX = 0.05;
    let lArmZ = 0.24;
    let lElbow = -0.25;
    let rArmX = 0.05;
    let rArmZ = -0.24;
    let rElbow = -0.25;
    let rForeZ = 0;
    let lLegX = 0;
    let rLegX = 0;
    let lKnee = 0;
    let rKnee = 0;
    let lLegZ = 0.02;
    let rLegZ = -0.02;
    let wantWave = !!opts?.wave;
    let mug = false;

    if (mode === 'sit_sofa') {
      mug = true;
      laugh = Math.max(laugh, chuckleEnv * 0.55);
      hipsY = (opts?.seatHeight ?? 0.55) + 0.18;
      torsoX = -0.10 + breathe * 0.012;
      // Legs stretch clearly forward over the sofa edge with dangling kicking elfin feet!
      lLegX = -1.48 + Math.sin(t * 1.4) * 0.04;
      rLegX = -1.48 + Math.sin(t * 1.4 + 1.8) * 0.04;
      lLegZ = 0.10;
      rLegZ = -0.10;
      lKnee = 1.24 + Math.sin(t * 1.9) * 0.14;
      rKnee = 1.24 + Math.sin(t * 1.9 + 2.2) * 0.14;
      const sip = Math.pow(Math.max(0, Math.sin(t * 0.37 + 1)), 14);
      lArmX = -0.35 - sip * 0.55;
      lArmZ = 0.14;
      lElbow = -1.28 - sip * 0.62;
      headX += sip * 0.16;
      rArmX = -0.52;
      rArmZ = -0.16;
      rElbow = -0.82;
      wantWave = wantWave || dist < WAVE_RADIUS;
      if (dist >= WAVE_RADIUS) {
        headY = Math.sin(t * 0.3) * 0.14;
        headX = 0.04;
      }
    } else if (mode === 'slope_ambush') {
      hipsY = HIP_Y + breathe * 0.006 - 0.01;
      torsoY = lookYaw * 0.3;
      torsoX = 0.04;
      // Expressive open welcoming Grinch gesture while waiting!
      lArmX = -0.12;
      lArmZ = 0.62 + Math.sin(t * 2.2) * 0.08;
      lElbow = -0.58;
      lKnee = 0.06;
      rKnee = 0.06;
      lLegX = -0.03;
      rLegX = -0.03;
    } else {
      const right = clamp(opts?.moveRight ?? opts?.sidestep ?? 0, -1, 1);
      const forward = clamp(opts?.moveForward ?? (right === 0 ? opts?.energy ?? 0 : 0), -1, 1);
      const moveMag = clamp(Math.hypot(forward, right), 0, 1);
      this.walkPhase += dt * (2.5 + moveMag * 6.5);
      const moving = moveMag >= 0.04 ? 1 - hit : 0;
      const swing = Math.sin(this.walkPhase) * moving;
      const lift = Math.cos(this.walkPhase) * moving * moveMag;
      const stride = swing * forward * 0.32;
      torsoX = 0.05 * forward * moving;
      torsoZ = -right * 0.08 * moving;
      torsoY = lookYaw * 0.3;
      lKnee = 0.08 + Math.max(0, lift) * 0.46;
      rKnee = 0.08 + Math.max(0, -lift) * 0.46;
      lLegX = -lKnee * 0.5 - stride;
      rLegX = -rKnee * 0.5 + stride;
      lLegZ = swing * right * 0.14;
      rLegZ = -lLegZ;
      // Playful wide welcoming arms just like the reference pose!
      lArmX = -0.35 - stride * 0.45;
      lArmZ = 0.78;
      lElbow = -0.68;
      rArmX = -0.35 + stride * 0.45;
      rArmZ = -0.78;
      rElbow = -0.68;
    }

    // ---- Cheerful wave (right hand) ----
    this.waveAmount +=
      ((wantWave && throwPhase <= 0 && hit < 0.1 ? 1 : 0) - this.waveAmount) * (1 - Math.exp(-dt * 7));
    const wave = this.waveAmount;
    if (wave > 0.001) {
      rArmX += (-0.25 - rArmX) * wave;
      rArmZ += (-2.25 - rArmZ) * wave;
      rElbow += (-0.38 - rElbow) * wave;
      rForeZ = Math.sin(t * 9.5) * 0.48 * wave;
      headZ += Math.sin(t * 4.75) * 0.05 * wave;
    }

    // ---- Scoop -> Pack -> Wind-up -> Throw -> Follow-through ----
    let ballScaleX = 1;
    let ballScaleY = 1;
    let ballScaleZ = 1;
    let ballOffsetX = 0;
    let ballRotX = 0;
    let ballRotY = 0;
    let ballRotZ = 0;
    let showBall = false;

    if (throwPhase > 0) {
      if (mode === 'yard_snowball') {
        // 1) Bend down & scoop snow with both hands (0.00 .. 0.30)
        const bend = seg(throwPhase, 0.0, 0.15) * (1 - seg(throwPhase, 0.28, 0.42));
        const gather = seg(throwPhase, 0.10, 0.27) * (1 - seg(throwPhase, 0.32, 0.42));
        // 2) Stand up & pat/roll a round snowball between both palms (0.28 .. 0.62)
        const pack = seg(throwPhase, 0.26, 0.36) * (1 - seg(throwPhase, 0.58, 0.66));
        const packU = clamp((throwPhase - 0.30) / 0.30, 0, 1);
        const patWave = Math.sin(packU * Math.PI * 8);
        const squeeze = Math.abs(Math.sin(packU * Math.PI * 4));
        // 3) Wind-up -> overhand whip -> follow-through (0.60 .. 1.00, release at 0.82)
        const throwEnv = seg(throwPhase, 0.58, 0.66) * (1 - seg(throwPhase, 0.88, 1.0));
        const wind = seg(throwPhase, 0.60, 0.74);
        const whip = seg(throwPhase, 0.75, 0.85);
        const active = Math.max(bend, pack, throwEnv);

        // Deep grounded squat while scooping snow from the ground
        lKnee += (0.96 - lKnee) * bend;
        rKnee += (0.96 - rKnee) * bend;
        lLegX += (-0.58 - lLegX) * bend;
        rLegX += (-0.58 - rLegX) * bend;
        torsoX += (0.94 - torsoX) * bend;
        headX += (0.34 - headX) * bend;

        // Both arms reach down into the snow and scoop inward together
        const scoopArmX = -1.06 - 0.12 * gather;
        const scoopArmZ = 0.36 - 0.60 * gather;
        lArmX += (scoopArmX - lArmX) * bend;
        rArmX += (scoopArmX - rArmX) * bend;
        lElbow += (-0.36 - lElbow) * bend;
        rElbow += (-0.36 - rElbow) * bend;
        lArmZ += (scoopArmZ - lArmZ) * bend;
        rArmZ += (-scoopArmZ - rArmZ) * bend;

        // Stand up & pack/compress the snow between both palms in front of chest
        if (pack > 0.001) {
          torsoX += (0.16 + 0.05 * squeeze - torsoX) * pack;
          headX += (0.28 + 0.04 * squeeze - headX) * pack;
          headY *= 1 - 0.65 * pack;
          const lPackX = -0.82 + 0.14 * patWave;
          const rPackX = -0.82 - 0.14 * patWave;
          const packInward = -0.25 - 0.08 * squeeze;
          lArmX += (lPackX - lArmX) * pack;
          rArmX += (rPackX - rArmX) * pack;
          lElbow += (-1.18 - 0.14 * patWave - lElbow) * pack;
          rElbow += (-1.18 + 0.14 * patWave - rElbow) * pack;
          lArmZ += (packInward - lArmZ) * pack;
          rArmZ += (-packInward - rArmZ) * pack;
          rForeZ += 0.24 * patWave * pack;
        }

        // Overhand wind-up and throw with right hand
        if (throwEnv > 0.001) {
          const armX = -3.35 * wind + 2.38 * whip;
          rArmX += (armX - rArmX) * throwEnv;
          rArmZ += (-0.30 + 0.34 * whip - rArmZ) * throwEnv;
          rElbow += (-1.28 * wind + 1.18 * whip - rElbow) * throwEnv;
          rForeZ *= 1 - throwEnv;
          torsoY += (-0.52 * wind + 0.90 * whip) * throwEnv;
          torsoX += (-0.14 * wind + 0.40 * whip) * throwEnv;
          lArmX += (-1.18 * wind + 1.35 * whip - lArmX) * throwEnv;
          lArmZ += (0.34 * wind - lArmZ) * throwEnv;
          lLegX += -0.30 * whip * throwEnv;
          rLegX += 0.18 * whip * throwEnv;
        }

        // Held snowball appears during scoop as a loose lump, compacts round during packing
        showBall = throwPhase > 0.14 && throwPhase < FriendlyGrinchRig.YARD_RELEASE_PHASE && hit < 0.1;
        if (showBall) {
          const grow = seg(throwPhase, 0.14, 0.29);
          const round = seg(throwPhase, 0.30, 0.60);
          const squish = pack * 0.11 * patWave;
          ballScaleX = grow * (1.36 - 0.36 * round - squish * 0.6);
          ballScaleY = grow * (0.56 + 0.44 * round + squish);
          ballScaleZ = grow * (1.24 - 0.24 * round - squish * 0.6);
          // Center snowball between both palms during scoop/pack, then seat in right hand for throw
          ballOffsetX = 0.058 * (1 - seg(throwPhase, 0.56, 0.65));
          ballRotX = packU * 7.2;
          ballRotY = packU * 4.6;
          ballRotZ = packU * 2.8;
        }
        if (active > 0.001) {
          hipsY += (-0.025 * wind + 0.02 * whip) * throwEnv;
        }
      } else {
        const wind = seg(throwPhase, 0, 0.5);
        const whip = seg(throwPhase, 0.54, 0.68);
        const relax = seg(throwPhase, 0.76, 1);
        const active = 1 - relax;
        const armX = -3.45 * wind + 2.45 * whip;
        rArmX += (armX - rArmX) * active;
        rArmZ += (-0.32 + 0.35 * whip - rArmZ) * active;
        rElbow += (-1.30 * wind + 1.20 * whip - rElbow) * active;
        rForeZ *= relax;
        torsoY += (-0.5 * wind + 0.92 * whip) * active;
        torsoX += (-0.15 * wind + 0.42 * whip) * active;
        lArmX += (-1.2 * wind + 1.4 * whip) * active;
        lArmZ += 0.32 * wind * active;
        lLegX += -0.32 * whip * active;
        rLegX += 0.20 * whip * active;
        hipsY += (-0.025 * wind + 0.02 * whip) * active;
        showBall = throwPhase > 0.04 && throwPhase < FriendlyGrinchRig.RELEASE_PHASE && hit < 0.1;
      }
    }
    this.heldSnowball.visible = showBall;
    this.heldSnowball.position.set(ballOffsetX, -0.155, 0.025);
    this.heldSnowball.scale.set(
      0.095 * ballScaleX,
      0.095 * ballScaleY,
      0.095 * ballScaleZ,
    );
    this.heldSnowball.rotation.set(ballRotX, ballRotY, ballRotZ);

    // ---- Happy belly laugh ----
    if (laugh > 0.001) {
      const shake = Math.sin(t * 17);
      hipsY += shake * 0.012 * laugh;
      torsoX += (-0.11 + shake * 0.03) * laugh;
      headX += (-0.20 + shake * 0.05) * laugh;
      if (mode !== 'sit_sofa') {
        lArmX += (-0.42 - lArmX) * laugh * 0.7;
        lElbow += (-1.65 - lElbow) * laugh * 0.7;
        lArmZ += (0.35 - lArmZ) * laugh * 0.7;
      }
    }

    // ---- Dizzy flail / giggle wobble when hit ----
    if (hit > 0.001) {
      const w = t * 13;
      torsoZ += Math.sin(w) * 0.28 * hit;
      torsoX += (-0.28 + Math.cos(w * 0.5) * 0.12) * hit;
      torsoY += Math.sin(w * 0.35) * 0.48 * hit;
      headX += Math.sin(w * 0.7) * 0.26 * hit;
      headZ += Math.cos(w * 0.7) * 0.32 * hit;
      headY += Math.sin(w * 0.45) * 0.38 * hit;
      lArmZ += (2.25 + Math.sin(w * 1.5) * 0.55 - lArmZ) * hit;
      rArmZ += (-2.25 + Math.sin(w * 1.5 + 1.2) * 0.55 - rArmZ) * hit;
      lArmX += (Math.cos(w * 1.5) * 0.55 - lArmX) * hit;
      rArmX += (Math.cos(w * 1.5 + 1.2) * 0.55 - rArmX) * hit;
      lElbow += (-0.45 - lElbow) * hit;
      rElbow += (-0.45 - rElbow) * hit;
      lLegX += Math.sin(w) * 0.32 * hit;
      rLegX -= Math.sin(w) * 0.32 * hit;
      lLegZ += 0.18 * hit;
      rLegZ -= 0.18 * hit;
      hipsX = Math.sin(w * 0.5) * 0.08 * hit;
      laugh = Math.max(laugh, hit * 0.8);
    }

    // ---- Apply critically damped transforms ----
    if (mode === 'yard_snowball') {
      torsoZ = clamp(torsoZ, -0.09, 0.09);
      lLegZ = clamp(lLegZ, -0.14, 0.14);
      rLegZ = clamp(rLegZ, -0.14, 0.14);
    } else {
      this.hips.position.y += (hipsY - this.hips.position.y) * k;
      this.leftFoot.rotation.set(0, 0.48, 0);
      this.rightFoot.rotation.set(0, -0.48, 0);
    }
    this.hips.position.x += (hipsX - this.hips.position.x) * k;
    const breath = 1 + breathe * 0.012;
    this.torso.scale.set(breath, 1, breath);
    damp(this.torso.rotation, torsoX, torsoY, torsoZ, k);
    damp(this.head.rotation, headX, headY - torsoY, headZ - torsoZ * 0.5, k);
    damp(this.leftArm.rotation, lArmX, 0, lArmZ, k);
    damp(this.rightArm.rotation, rArmX, 0, rArmZ, k);
    damp(this.leftForearm.rotation, lElbow, 0, 0, k);
    damp(this.rightForearm.rotation, rElbow, 0, rForeZ, k);
    damp(this.leftLeg.rotation, lLegX, 0, lLegZ, k);
    damp(this.rightLeg.rotation, rLegX, 0, rLegZ, k);
    damp(this.leftShin.rotation, lKnee, 0, 0, k);
    damp(this.rightShin.rotation, rKnee, 0, 0, k);

    if (mode === 'yard_snowball') {
      // Use the damped pose so the lower sole touches the ground even during transitions.
      this.hips.position.y = Math.max(
        this.plantFoot(this.leftLeg, this.leftShin, this.leftFoot, 0.48),
        this.plantFoot(this.rightLeg, this.rightShin, this.rightFoot, -0.48),
      );
    }

    // Face: blink, happy squint, expressive arched brows, laughing mouth
    const blink = t % 3.7 < 0.11 ? 0.12 : 1;
    const eyeOpen = Math.min(blink, 1 - 0.45 * laugh, 1 - 0.7 * hit);
    this.leftEye.scale.y += (eyeOpen - this.leftEye.scale.y) * Math.min(1, k * 2.5);
    this.rightEye.scale.y = this.leftEye.scale.y;
    const browLift =
      0.348 +
      0.014 * Math.max(wave, laugh, hit) +
      0.012 * seg(throwPhase, 0, 0.5) * (1 - seg(throwPhase, 0.8, 1));
    this.leftBrow.position.y += (browLift - this.leftBrow.position.y) * k;
    this.rightBrow.position.y = this.leftBrow.position.y;
    const mouth = Math.max(0.004, laugh * (0.75 + 0.25 * Math.sin(t * 17)), wave * 0.42);
    this.mouthOpen.scale.y += (0.048 * mouth - this.mouthOpen.scale.y) * k;

    // Secondary motion: Santa hat drooping pom-pom gently bobs beside his cheek
    const flap = 1 + hit * 3.5 + laugh * 1.4;
    this.hatTip.rotation.z = -2.65 + Math.sin(t * 2.3) * 0.08 * flap + this.torso.rotation.z * 0.55;
    this.hatTip.rotation.x = Math.sin(t * 1.7 + 0.6) * 0.06 * flap - this.torso.rotation.x * 0.45;

    // Cocoa mug + rising steam
    this.heldMug.visible = mug;
    if (mug) {
      for (let i = 0; i < this.steam.length; i++) {
        const u = (t * 0.45 + i / this.steam.length) % 1;
        const s = this.steam[i]!;
        s.position.set(
          Math.sin(t * 1.3 + i * 2.1) * 0.015 * (1 + u),
          0.085 + u * 0.16,
          Math.cos(t * 1.1 + i) * 0.012,
        );
        const sc = (0.5 + u) * Math.sin(u * Math.PI);
        s.scale.set(0.022 * sc, 0.034 * sc, 0.022 * sc);
      }
    }
  }

  dispose(): void {
    this.root.removeFromParent();
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    this.geos.length = 0;
    this.mats.length = 0;
  }
}

function damp(r: THREE.Euler, x: number, y: number, z: number, k: number): void {
  r.set(r.x + (x - r.x) * k, r.y + (y - r.y) * k, r.z + (z - r.z) * k);
}
