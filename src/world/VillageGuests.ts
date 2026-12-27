import * as THREE from 'three';
import { VillageModel, group, dark, oak, iron, gold, red, pine, cream, snow, type XYZ } from './VillageModel';

export function mug(m: VillageModel, parent: THREE.Group, x: number, y: number, z: number): void {
  m.post(parent, oak, [x, y, z], 0.104, 0.23, 1.06);
  for (const h of [-0.08, 0.08]) m.ring(parent, gold, [x, y + h, z], 0.109, 0.012, [Math.PI / 2, 0, 0]);
  m.ring(parent, dark, [x + 0.113, y, z], 0.071, 0.019);
  m.ball(parent, cream, [x, y + 0.115, z], [0.115, 0.042, 0.115]);
  for (let i = 0; i < 4; i++) m.ball(parent, snow, [x - 0.07 + i * 0.042, y + 0.14, z + 0.044], [0.047, 0.044, 0.045]);
}

type Role = 'Barkeep' | 'Dwarf' | 'Elf' | 'Fox' | 'Badger' | 'Baker' | 'Brewer';
export class VillageGuest {
  readonly root: THREE.Group;
  private upperBody: THREE.Group;
  private upperBaseY: number;
  private arm: THREE.Group;
  private hand: THREE.Group;
  private vendor: boolean;
  private baseY: number;

  constructor(
    m: VillageModel,
    parent: THREE.Group,
    role: Role,
    pos: XYZ,
    yaw: number,
    coat: number,
    cap: number,
    seated = false,
  ) {
    const g = this.root = group(parent, role, ...pos, yaw);
    this.baseY = pos[1];
    this.vendor = role === 'Baker' || role === 'Brewer';
    const elf = role === 'Elf', beast = role === 'Fox' || role === 'Badger';
    const skin = role === 'Fox' ? 0xd76b29 : role === 'Badger' ? 0x726f76 : 0xf2ad7b;
    const hair = role === 'Barkeep' ? 0x632f21 : cap === red ? 0xfbe9d1 : 0xbb6232;
    const w = elf ? 0.245 : 0.305;

    // Legs & boots stay anchored directly on this.root so feet NEVER float off the floorboards!
    for (const side of [-1, 1]) {
      const dx = side * w * 0.51;
      if (seated) {
        // Seated pose on chair cushion (~y = 0.54): thighs forward along +Z, shins straight down, boots flat at y = 0.00!
        m.rod(g, iron, [dx, 0.56, 0.01], [dx, 0.54, 0.29], 0.106, 0.94, 'solid');
        m.ball(g, iron, [dx, 0.54, 0.29], [0.102, 0.10, 0.102], undefined, 'solid');
        m.rod(g, iron, [dx, 0.54, 0.29], [dx, 0.16, 0.31], 0.098, 0.88, 'solid');
        m.post(g, oak, [dx, 0.17, 0.31], 0.114, 0.10, 1, undefined, 'wood');
        m.ball(g, dark, [dx, 0.10, 0.365], [0.122, 0.10, 0.185], undefined, 'wood');
      } else {
        m.ball(g, iron, [dx, 0.30, 0], [0.114, 0.28, 0.126], undefined, 'solid');
        m.post(g, oak, [dx, 0.17, 0], 0.122, 0.10, 1, undefined, 'wood');
        m.ball(g, dark, [dx, 0.10, 0.06], [0.128, 0.10, 0.195], undefined, 'wood');
      }
    }

    // Upper body pivots at hips/waist so swaying & toasting move only torso/head/arms
    this.upperBaseY = seated ? 0.56 : 0.44;
    const u = this.upperBody = group(g, 'UpperBody', 0, this.upperBaseY, 0);
    const py = this.upperBaseY;
    const h = (elf ? 1.45 : beast ? 1.18 : 1.26) + (seated ? 0.14 : 0) - py;
    const shoulder = h - 0.38;

    m.ball(u, coat, [0, (shoulder + 0.04) / 2, 0], [w * 1.11, Math.max(0.24, (shoulder + 0.18) / 2), w], undefined, 'solid');
    m.post(u, coat, [0, 0.08, 0], w * 1.16, 0.24, 0.93, undefined, 'solid');
    m.post(u, dark, [0, 0.15, 0], w * 1.15, 0.067, 1, undefined, 'wood');
    m.block(u, gold, [0, 0.15, w * 1.14], [0.092, 0.073, 0.022], undefined, true, 'metal');
    if (this.vendor || role === 'Barkeep') {
      m.ball(u, cream, [0, 0.22, 0.213], [0.235, 0.34, 0.144], undefined, 'solid');
      m.block(u, red, [0, 0.10, 0.357], [0.26, 0.03, 0.01], undefined, false, 'solid');
    }

    m.ball(u, skin, [0, h, 0], [w, 0.294, 0.27], undefined, 'solid');
    m.ring(u, cap, [0, h - 0.255, 0], w * 0.9, 0.063, [Math.PI / 2, 0, 0], 'solid');
    m.ball(u, cap, [-0.18, h - 0.4, w * 0.85], [0.069, 0.205, 0.053], [0, 0, -0.29], 'solid');

    for (const s of [-1, 1]) {
      if (elf || beast) {
        m.rod(u, skin, [s * 0.185, h + 0.02, 0], [s * (elf ? 0.455 : 0.295), h + (elf ? 0.21 : 0.412), 0], 0.117, 0.04, 'solid');
        m.rod(u, 0xe78677, [s * 0.215, h + 0.06, 0.072], [s * (elf ? 0.41 : 0.285), h + (elf ? 0.19 : 0.35), 0.031], 0.058, 0.04, 'solid');
      }
      if (role === 'Badger') m.ball(u, iron, [s * 0.135, h + 0.02, 0.206], [0.088, 0.195, 0.05], [0, 0, -s * 0.26], 'solid');
      m.ball(u, beast ? cream : 0xed7761, [s * 0.16, h - 0.068, 0.209], [0.077, 0.049, 0.039], undefined, 'solid');
      m.ball(u, 0x22181d, [s * 0.109, h + 0.02, 0.253], [0.031, 0.047, 0.026], undefined, 'solid');
      m.ball(u, snow, [s * 0.109 - 0.007, h + 0.038, 0.277], [0.01, 0.012, 0.009], undefined, 'lit');
      m.ball(u, hair, [s * 0.113, h + 0.101, 0.228], [0.067, 0.018, 0.024], [0, 0, s * 0.14], 'solid');
      if (!elf && !beast && !this.vendor) {
        m.ball(u, hair, [s * 0.102, h - 0.188, 0.213], [0.145, 0.17, 0.092], undefined, 'solid');
        for (let i = 0; i < 5; i++) {
          const r = 0.092 - i * 0.009;
          m.ball(u, hair, [s * (0.112 + 0.023 * (i % 2)), h - 0.25 - i * 0.055, 0.275], [r, r, r], [0, 0, s * 0.4], 'solid');
        }
        m.post(u, gold, [s * 0.115, h - 0.45, 0.277], 0.062, 0.04, 1, undefined, 'metal');
        m.ball(u, cream, [s * 0.084, h - 0.096, 0.303], [0.103, 0.047, 0.054], [0, 0, -s * 0.27], 'solid');
      }
    }
    if (beast) {
      m.ball(u, cream, [0, h - 0.079, 0.258], [0.154, 0.103, 0.15], undefined, 'solid');
      m.ball(u, iron, [0, h - 0.033, 0.388], [0.066, 0.042, 0.048], undefined, 'solid');
      m.curve(u, skin, [[0, 0.08, -0.15], [0.27, -0.02, -0.47], [0.44, 0.24, -0.36]], 0.115, 'solid');
      m.ball(u, cream, [0.44, 0.28, -0.36], [0.119, 0.147, 0.116], undefined, 'solid');
    } else {
      m.ball(u, 0xf18a69, [0, h - 0.039, 0.278], elf ? [0.047, 0.045, 0.049] : [0.079, 0.068, 0.079], undefined, 'solid');
      m.curve(u, dark, [[-0.067, h - 0.114, 0.265], [0, h - 0.14, 0.27], [0.067, h - 0.114, 0.265]], 0.012, 'solid');
      m.rod(u, cap, [0, h + 0.167, 0], [-0.115, h + (elf ? 0.633 : 0.486), -0.105], w * 1.05, 0.16, 'solid');
      m.ring(u, cream, [0, h + 0.167, 0], w * 0.9, 0.052, [Math.PI / 2, 0, 0], 'solid');
      m.ball(u, cream, [-0.115, h + (elf ? 0.633 : 0.486), -0.105], [0.078, 0.078, 0.078], undefined, 'solid');
    }

    m.ball(u, coat, [-w, shoulder - 0.135, 0.093], [0.108, 0.239, 0.115], [-0.41, 0, -0.27], 'solid');
    m.ball(u, skin, [-w - 0.024, shoulder - 0.28, 0.191], [0.087, 0.097, 0.083], undefined, 'solid');
    this.arm = group(u, 'Sleeve', w, shoulder, 0);
    m.ball(this.arm, coat, [0.044, 0, 0.173], [0.11, 0.11, 0.24], [0, 0.22, 0], 'solid');
    this.hand = group(this.arm, 'Hand', 0.075, 0, 0.396);
    m.ball(this.hand, skin, [0, 0, 0], [0.092, 0.107, 0.087], undefined, 'solid');
    if (!this.vendor) mug(m, this.hand, -0.072, 0.042, 0.139);
    if (role === 'Brewer') m.rod(this.hand, oak, [0, 0.17, -0.04], [0, -0.32, 0.34], 0.025, 1, 'wood');
  }

  update(t: number, phase: number, cheer: number): void {
    const sway = Math.sin(t * 2.4 + phase);
    // Keep root.position.y pinned firmly to the floor / deck so boots never levitate
    this.root.position.y = this.baseY;
    this.upperBody.rotation.z = 0.032 * sway;
    this.upperBody.rotation.x = -cheer * 0.06 * Math.abs(Math.sin(t * 5));
    this.upperBody.position.y = this.upperBaseY + cheer * 0.024 * Math.abs(Math.sin(t * 5));
    const lift = this.vendor ? 0.82 + 0.41 * sway :
      THREE.MathUtils.lerp(0.27 + 0.22 * sway, 1.08 + 0.28 * Math.sin(t * 5), cheer);
    this.arm.rotation.x = -lift;
    this.arm.rotation.y = 0.17 * sway;
    this.hand.rotation.x = lift * 0.94;
  }
}
