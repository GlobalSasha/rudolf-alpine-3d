import * as THREE from 'three';
import type { RiderState, SurfaceSampler, TrackDefinition } from '../core/Contracts';

export interface PenguinSquadEvent {
  kind: 'entered' | 'bumped' | 'dodged';
  count: number;
}

type SquadPhase = 'waiting' | 'enter' | 'play' | 'depart' | 'done';
type HatStyle = 'santa' | 'striped_beanie' | 'pom_cap' | 'none';
type Personality = 'cutter' | 'spinner' | 'waddler' | 'hopper';

interface PenguinStyle {
  scarfMain: number;
  scarfStripe: number;
  skiColor: number;
  hat: HatStyle;
  hatColor: number;
  personality: Personality;
  scale: number;
}

interface PenguinMember {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  leftFlipper: THREE.Group;
  rightFlipper: THREE.Group;
  scarfTail: THREE.Mesh;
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

const SQUAD_STYLES: PenguinStyle[] = [
  {
    scarfMain: 0xe22c3c,
    scarfStripe: 0xffd166,
    skiColor: 0xe63946,
    hat: 'santa',
    hatColor: 0xd92536,
    personality: 'cutter',
    scale: 1.08,
  },
  {
    scarfMain: 0x16a37a,
    scarfStripe: 0xf8fafc,
    skiColor: 0x2ec4b6,
    hat: 'striped_beanie',
    hatColor: 0x1d8a68,
    personality: 'spinner',
    scale: 0.98,
  },
  {
    scarfMain: 0x2589e6,
    scarfStripe: 0xffe066,
    skiColor: 0x3b82f6,
    hat: 'pom_cap',
    hatColor: 0x2563eb,
    personality: 'hopper',
    scale: 1.02,
  },
  {
    scarfMain: 0xf97316,
    scarfStripe: 0xfff3c4,
    skiColor: 0xf59e0b,
    hat: 'none',
    hatColor: 0xf97316,
    personality: 'waddler',
    scale: 0.94,
  },
];

/**
 * Playful roving squad of 3–4 skiing penguins wearing colorful scarves & winter hats.
 * Appears at a random point on any track, goofs off (spins, hops, wing-flaps),
 * mischievously tries to cut across Rudolf's line, and then zooms off down the mountain.
 */
export class PenguinSkiSquad {
  public readonly group = new THREE.Group();

  private readonly surface: SurfaceSampler;
  private readonly track: TrackDefinition;
  private readonly members: PenguinMember[] = [];
  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly mats: THREE.Material[] = [];

  private phase: SquadPhase = 'waiting';
  private triggerZ: number;
  private squadTimer = 0;
  private bumpCooldown = 0;
  private everBumped = false;
  private departSide: -1 | 1 = 1;
  private activeCount: number;

  constructor(surface: SurfaceSampler, track: TrackDefinition, rng: () => number = Math.random) {
    this.surface = surface;
    this.track = track;
    this.group.name = 'PenguinSkiSquad';
    this.group.visible = false;

    // 3 or 4 penguins per squad
    this.activeCount = rng() < 0.55 ? 4 : 3;
    this.departSide = rng() < 0.5 ? -1 : 1;
    this.triggerZ = this.pickTriggerZ(rng);

    this.buildSquad(rng);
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

  public getPhase(): SquadPhase {
    return this.phase;
  }

  public getTriggerZ(): number {
    return this.triggerZ;
  }

  public getMemberCount(): number {
    return this.members.length;
  }

  public getMemberPositions(): Array<{ x: number; y: number; z: number }> {
    return this.members.map((m) => ({ x: m.x, y: m.y, z: m.z }));
  }

  /** Force an immediate spawn near a given z (used for QA / deterministic testing). */
  public forceSpawnAt(z: number, rider?: RiderState): void {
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

  private buildSquad(rng: () => number): void {
    // Shared sculpted geometries for ultra-light mobile & web draw cost
    const bodyGeo = this.trackGeo(new THREE.SphereGeometry(0.38, 12, 10));
    bodyGeo.scale(1.0, 1.38, 0.92);
    const bellyGeo = this.trackGeo(new THREE.SphereGeometry(0.31, 10, 8));
    bellyGeo.scale(0.95, 1.28, 0.65);
    const headGeo = this.trackGeo(new THREE.SphereGeometry(0.28, 12, 10));
    const beakGeo = this.trackGeo(new THREE.ConeGeometry(0.09, 0.24, 8));
    beakGeo.rotateX(Math.PI * 0.5);
    const eyeWhiteGeo = this.trackGeo(new THREE.SphereGeometry(0.068, 8, 6));
    const eyePupilGeo = this.trackGeo(new THREE.SphereGeometry(0.036, 6, 6));
    const cheekGeo = this.trackGeo(new THREE.SphereGeometry(0.052, 6, 6));
    const flipperGeo = this.trackGeo(new THREE.CapsuleGeometry(0.065, 0.34, 4, 8));
    const poleGeo = this.trackGeo(new THREE.CylinderGeometry(0.014, 0.014, 0.85, 5));
    const tailStubGeo = this.trackGeo(new THREE.ConeGeometry(0.11, 0.22, 6));
    tailStubGeo.rotateX(-Math.PI * 0.6);
    const footGeo = this.trackGeo(new THREE.BoxGeometry(0.16, 0.06, 0.24));
    const skiGeo = this.trackGeo(new THREE.BoxGeometry(0.13, 0.04, 1.42));
    const skiTipGeo = this.trackGeo(new THREE.BoxGeometry(0.13, 0.04, 0.26));
    const scarfRingGeo = this.trackGeo(new THREE.TorusGeometry(0.245, 0.065, 7, 14));
    scarfRingGeo.rotateX(Math.PI * 0.5);
    const scarfTailGeo = this.trackGeo(new THREE.BoxGeometry(0.12, 0.045, 0.56));
    scarfTailGeo.translate(0, 0, -0.26);
    const pomGeo = this.trackGeo(new THREE.SphereGeometry(0.085, 8, 6));
    const brimGeo = this.trackGeo(new THREE.TorusGeometry(0.24, 0.055, 7, 14));
    brimGeo.rotateX(Math.PI * 0.5);
    const santaConeGeo = this.trackGeo(new THREE.ConeGeometry(0.24, 0.48, 10));
    const beanieGeo = this.trackGeo(new THREE.SphereGeometry(0.27, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.58));
    const tuftGeo = this.trackGeo(new THREE.ConeGeometry(0.04, 0.16, 5));

    const blackMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x1a2030, roughness: 0.42, metalness: 0.06 }));
    const whiteMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xf8fbff, roughness: 0.65 }));
    const orangeMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xff8c1a, roughness: 0.45 }));
    const pupilMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x0b0e16, roughness: 0.15 }));
    const cheekMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xff8fa3, roughness: 0.7 }));
    const poleMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xdbe5f2, roughness: 0.35, metalness: 0.55 }));

    const lateralSlots = [-3.6, 3.4, -1.2, 5.4];
    const zSlots = [8.5, 13.0, 17.5, 11.0];

    for (let i = 0; i < this.activeCount; i++) {
      const style = SQUAD_STYLES[i % SQUAD_STYLES.length]!;
      const scarfMainMat = this.trackMat(new THREE.MeshStandardMaterial({ color: style.scarfMain, roughness: 0.75 }));
      const scarfStripeMat = this.trackMat(new THREE.MeshStandardMaterial({ color: style.scarfStripe, roughness: 0.75 }));
      const skiMat = this.trackMat(new THREE.MeshStandardMaterial({ color: style.skiColor, roughness: 0.3, metalness: 0.18 }));
      const hatMat = this.trackMat(new THREE.MeshStandardMaterial({ color: style.hatColor, roughness: 0.72 }));

      const root = new THREE.Group();
      const bodyPivot = new THREE.Group();
      bodyPivot.scale.setScalar(style.scale);
      root.add(bodyPivot);

      // Pair of colorful carving skis + turned-up tips + orange webbed feet
      for (const side of [-1, 1]) {
        const ski = new THREE.Mesh(skiGeo, skiMat);
        ski.position.set(side * 0.17, 0.03, 0.05);
        ski.castShadow = true;
        bodyPivot.add(ski);

        const tip = new THREE.Mesh(skiTipGeo, skiMat);
        tip.position.set(side * 0.17, 0.08, 0.82);
        tip.rotation.x = -0.45;
        bodyPivot.add(tip);

        const foot = new THREE.Mesh(footGeo, orangeMat);
        foot.position.set(side * 0.17, 0.08, 0.05);
        bodyPivot.add(foot);
      }

      // Tuxedo body + snow-white belly + cute tail
      const body = new THREE.Mesh(bodyGeo, blackMat);
      body.position.set(0, 0.58, 0);
      body.castShadow = true;
      bodyPivot.add(body);

      const belly = new THREE.Mesh(bellyGeo, whiteMat);
      belly.position.set(0, 0.55, 0.17);
      bodyPivot.add(belly);

      const tail = new THREE.Mesh(tailStubGeo, blackMat);
      tail.position.set(0, 0.24, -0.32);
      bodyPivot.add(tail);

      // Head + orange beak + big expressive eyes + rosy winter cheeks
      const head = new THREE.Mesh(headGeo, blackMat);
      head.position.set(0, 1.16, 0.03);
      head.castShadow = true;
      bodyPivot.add(head);

      const beak = new THREE.Mesh(beakGeo, orangeMat);
      beak.position.set(0, 1.13, 0.34);
      bodyPivot.add(beak);

      for (const side of [-1, 1]) {
        const eyeW = new THREE.Mesh(eyeWhiteGeo, whiteMat);
        eyeW.position.set(side * 0.11, 1.21, 0.23);
        bodyPivot.add(eyeW);

        const eyeP = new THREE.Mesh(eyePupilGeo, pupilMat);
        eyeP.position.set(side * 0.115, 1.215, 0.285);
        bodyPivot.add(eyeP);

        const cheek = new THREE.Mesh(cheekGeo, cheekMat);
        cheek.position.set(side * 0.175, 1.12, 0.21);
        bodyPivot.add(cheek);
      }

      // Cozy colorful knitted scarf around neck + fluttering scarf tail
      const scarfRing = new THREE.Mesh(scarfRingGeo, scarfMainMat);
      scarfRing.position.set(0, 0.94, 0.02);
      bodyPivot.add(scarfRing);

      const scarfStripe = new THREE.Mesh(scarfRingGeo, scarfStripeMat);
      scarfStripe.position.set(0, 0.98, 0.02);
      scarfStripe.scale.set(0.95, 0.65, 0.95);
      bodyPivot.add(scarfStripe);

      const scarfTail = new THREE.Mesh(scarfTailGeo, scarfMainMat);
      scarfTail.position.set(0.14, 0.93, -0.14);
      bodyPivot.add(scarfTail);

      // Winter hats on 3 out of 4 penguins; playful head tufts on the 4th!
      if (style.hat === 'santa') {
        const brim = new THREE.Mesh(brimGeo, whiteMat);
        brim.position.set(0, 1.36, 0.03);
        bodyPivot.add(brim);
        const cone = new THREE.Mesh(santaConeGeo, hatMat);
        cone.position.set(0, 1.62, -0.02);
        cone.rotation.x = -0.22;
        bodyPivot.add(cone);
        const pom = new THREE.Mesh(pomGeo, whiteMat);
        pom.position.set(0, 1.85, -0.1);
        bodyPivot.add(pom);
      } else if (style.hat === 'striped_beanie' || style.hat === 'pom_cap') {
        const brim = new THREE.Mesh(brimGeo, style.hat === 'striped_beanie' ? scarfStripeMat : whiteMat);
        brim.position.set(0, 1.35, 0.03);
        bodyPivot.add(brim);
        const cap = new THREE.Mesh(beanieGeo, hatMat);
        cap.position.set(0, 1.33, 0.03);
        bodyPivot.add(cap);
        const pom = new THREE.Mesh(pomGeo, style.hat === 'striped_beanie' ? scarfMainMat : whiteMat);
        pom.position.set(0, 1.64, 0.03);
        bodyPivot.add(pom);
      } else {
        for (const a of [-0.28, 0.0, 0.28]) {
          const tuft = new THREE.Mesh(tuftGeo, blackMat);
          tuft.position.set(a * 0.22, 1.46, 0.02);
          tuft.rotation.z = -a;
          bodyPivot.add(tuft);
        }
      }

      // Animated flippers with miniature ski poles
      const makeFlipper = (side: -1 | 1): THREE.Group => {
        const pivot = new THREE.Group();
        pivot.position.set(side * 0.36, 0.84, 0.02);
        const wing = new THREE.Mesh(flipperGeo, blackMat);
        wing.position.set(side * 0.08, -0.18, 0.02);
        wing.rotation.z = side * 0.36;
        wing.castShadow = true;
        pivot.add(wing);

        const pole = new THREE.Mesh(poleGeo, poleMat);
        pole.position.set(side * 0.16, -0.45, -0.14);
        pole.rotation.x = 0.52;
        pivot.add(pole);

        bodyPivot.add(pivot);
        return pivot;
      };
      const leftFlipper = makeFlipper(-1);
      const rightFlipper = makeFlipper(1);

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
        phaseOffset: i * 1.45 + rng() * 0.8,
        hopPhase: 0,
        spinAngle: 0,
        spinTimer: 0,
        bumpedTimer: 0,
        entrySide: i % 2 === 0 ? -1 : 1,
      });
    }
  }

  private spawnNear(rider: RiderState): void {
    this.phase = 'enter';
    this.squadTimer = 0;
    this.group.visible = true;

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
        return { kind: 'entered', count: this.members.length };
      }
      return null;
    }

    this.squadTimer += safeDt;
    let emittedEvent: PenguinSquadEvent | null = null;

    // Transition choreography: enter (1.6s) -> play & cut in (7.4s) -> zoom away (4.2s) -> done
    const nearFinish = rider.position.z > this.track.length - 135;
    const nearTunnel = (this.track.tunnels ?? []).some(
      (t) => rider.position.z > t.zStart - 75 && rider.position.z < t.zEnd + 15,
    );

    if (this.phase === 'enter' && this.squadTimer >= 1.55) {
      this.phase = 'play';
    } else if (this.phase === 'play' && (this.squadTimer >= 9.0 || nearFinish || nearTunnel)) {
      this.phase = 'depart';
      if (!this.everBumped) {
        emittedEvent = { kind: 'dodged', count: this.members.length };
      }
    } else if (this.phase === 'depart' && this.squadTimer >= 13.6) {
      this.phase = 'done';
      this.group.visible = false;
      return emittedEvent;
    }

    const baseSpeed = Math.max(13, rider.speed);

    for (let i = 0; i < this.members.length; i++) {
      const m = this.members[i]!;
      const sample = this.surface.sampleSurface(m.x, m.z);
      const pisteMax = Math.max(6, sample.trackHalfWidth * 0.78);

      // Desired Z & X depending on choreography phase and individual penguin personality
      let targetVz = baseSpeed * 1.02;
      let targetX = sample.centerX + m.latOffset;

      if (this.phase === 'enter') {
        // Swoop eagerly from the outer snowbank onto the piste ahead of Rudolf
        const desiredZ = rider.position.z + m.zOffset + 4;
        targetVz = baseSpeed + THREE.MathUtils.clamp((desiredZ - m.z) * 1.8, -4, 14);
        targetX = sample.centerX + THREE.MathUtils.clamp(m.latOffset, -pisteMax, pisteMax);
      } else if (this.phase === 'play') {
        const t = elapsedTime + m.phaseOffset;
        if (m.style.personality === 'cutter') {
          // Mischievous leader sweeps right across Rudolf's racing line trying to cut him off!
          const cutWave = Math.sin(t * 2.15) * 4.4;
          const riderLocal = THREE.MathUtils.clamp(rider.position.x - sample.centerX, -pisteMax * 0.75, pisteMax * 0.75);
          targetX = sample.centerX + THREE.MathUtils.clamp(riderLocal + cutWave, -pisteMax, pisteMax);
          const desiredZ = rider.position.z + 6.5 + Math.sin(t * 1.2) * 3.0;
          targetVz = baseSpeed + THREE.MathUtils.clamp((desiredZ - m.z) * 2.1, -5, 13);
        } else if (m.style.personality === 'spinner') {
          // Goofball carving wide S-turns and breaking into spontaneous 360° ski spins!
          targetX = sample.centerX + Math.sin(t * 1.65) * Math.min(pisteMax * 0.85, 8.2);
          const desiredZ = rider.position.z + 11.5 + Math.cos(t * 1.1) * 3.2;
          targetVz = baseSpeed + THREE.MathUtils.clamp((desiredZ - m.z) * 1.9, -5, 12);
          if (m.spinTimer <= 0 && Math.sin(t * 1.9) > 0.94) {
            m.spinTimer = 0.72;
          }
        } else if (m.style.personality === 'hopper') {
          // Bouncy penguin doing joyous ski-hops across the slope
          targetX = sample.centerX + Math.cos(t * 1.55) * Math.min(pisteMax * 0.78, 7.2);
          const desiredZ = rider.position.z + 15.0 + Math.sin(t * 1.4) * 2.8;
          targetVz = baseSpeed + THREE.MathUtils.clamp((desiredZ - m.z) * 1.8, -5, 12);
        } else {
          // Waddler weaving playfully across the opposite flank
          targetX = sample.centerX - Math.sin(t * 1.95) * Math.min(pisteMax * 0.82, 7.6);
          const desiredZ = rider.position.z + 9.5 + Math.cos(t * 1.5) * 2.6;
          targetVz = baseSpeed + THREE.MathUtils.clamp((desiredZ - m.z) * 2.0, -5, 12);
        }
      } else {
        // Depart: tuck down and zoom far ahead down the slope, curving off to the snowy edge!
        const departT = Math.max(0, this.squadTimer - 9.0);
        targetVz = baseSpeed + 13 + i * 1.5;
        targetX = sample.centerX + this.departSide * (pisteMax + 2 + departT * 4.5);
      }

      // If bumped by Rudolf, spin playfully out to the side briefly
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

      // Playful hop & 360° spin animations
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

      // Align with travel heading, slope pitch, and lively carving bank
      const heading = Math.atan2(m.vx, Math.max(4, m.vz));
      const slopePitch = Math.atan2(-ground.normal.z, Math.max(0.25, ground.normal.y));
      const bankRoll = THREE.MathUtils.clamp(-m.vx * 0.055, -0.42, 0.42);
      const waddle = Math.sin(elapsedTime * 8.5 + m.phaseOffset) * 0.09;
      const tuckLean = this.phase === 'depart' ? 0.34 : 0.1;

      m.root.rotation.set(slopePitch, heading, 0, 'YXZ');
      m.bodyPivot.rotation.set(tuckLean, m.spinAngle, bankRoll + waddle, 'YXZ');

      // Flipper flapping & scarf fluttering in the alpine wind
      const flapSpeed = m.style.personality === 'cutter' || m.bumpedTimer > 0 ? 15 : 9.5;
      const flapAmp = this.phase === 'depart' ? 0.25 : 0.65;
      const flap = Math.sin(elapsedTime * flapSpeed + m.phaseOffset) * flapAmp;
      m.leftFlipper.rotation.z = 0.25 + flap;
      m.rightFlipper.rotation.z = -0.25 - flap;
      m.scarfTail.rotation.y = Math.sin(elapsedTime * 11 + m.phaseOffset) * 0.35 - m.vx * 0.03;
      m.scarfTail.rotation.x = 0.12 + Math.cos(elapsedTime * 9 + m.phaseOffset) * 0.14;

      // Playful collision check with Rudolf during enter/play phases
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
          emittedEvent = { kind: 'bumped', count: this.members.length };
        }
      }
    }

    return emittedEvent;
  }

  public dispose(): void {
    this.group.removeFromParent();
    this.group.clear();
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    this.geos.length = 0;
    this.mats.length = 0;
    this.members.length = 0;
  }
}
