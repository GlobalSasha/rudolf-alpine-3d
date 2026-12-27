import type {
  FenceSegment, GiftItem, ObstacleCollider, SurfaceSample, SurfaceSampler, TrackDefinition, TrackJump, TrackTunnel,
} from '../core/Contracts';

const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x));

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let n = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    n ^= n + Math.imul(n ^ (n >>> 7), 61 | n);
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
}

// Natural cubic spline on unevenly spaced stations. Solve for knot second
// derivatives once, then evaluate each interval in local metres.
export function spline(z: number[], values: number[]) {
  const last = z.length - 1;
  const upper = new Float64Array(z.length);
  const second = new Float64Array(z.length);
  for (let i = 1; i < last; i++) {
    const a = z[i] - z[i - 1], b = z[i + 1] - z[i];
    const rhs = 6 * ((values[i + 1] - values[i]) / b - (values[i] - values[i - 1]) / a);
    const pivot = 2 * (a + b) - a * upper[i - 1];
    upper[i] = b / pivot;
    second[i] = (rhs - a * second[i - 1]) / pivot;
  }
  for (let i = last - 1; i > 0; i--) second[i] -= upper[i] * second[i + 1];

  const segments = z.slice(0, last).map((start, i) => {
    const span = z[i + 1] - start;
    const b = (values[i + 1] - values[i]) / span - span * (2 * second[i] + second[i + 1]) / 6;
    return { b, c: second[i] / 2, d: (second[i + 1] - second[i]) / (6 * span) };
  });
  return {
    second,
    at(i: number, position: number) {
      const t = position - z[i];
      const { b, c, d } = segments[i];
      return values[i] + t * (b + t * (c + t * d));
    },
  };
}

function smoother(t: number) {
  t = clamp(t, 0, 1);
  return t * t * t * (10 + t * (6 * t - 15));
}

interface Section {
  center: number;
  width: number;
  base: number;
  bank: number;
  jump?: TrackJump;
  lift: number;
  roof?: NonNullable<TrackDefinition['rooftops']>[number];
  deck: number;
  bowl: number;
  cliffSide: -1 | 0 | 1;
  cliffDrop: number;
  sunkenDrop: number;
}

function heightAt(row: Section, x: number) {
  const dx = x - row.center;
  const outside = Math.max(0, Math.abs(dx) - row.width);
  // A rounded shoulder followed by a gently raised powder shelf (suppressed on open mountain cliff overlooks).
  const onCliffSide = row.cliffSide !== 0 && dx * row.cliffSide > row.width;
  const cliffOutside = onCliffSide ? dx * row.cliffSide - row.width : 0;
  const cliffPlunge = onCliffSide
    ? -row.cliffDrop * smoother(cliffOutside / 22)
    : 0;
  const berm = onCliffSide ? 0 : 2.4 * smoother(outside / 8);
  const jump = row.jump;
  const lip = jump
    ? row.lift * smoother((0.5 - Math.abs(dx - jump.xOffset) / jump.width) / 0.4)
    : 0;
  const deck = row.roof
    ? row.deck * smoother(1 - (Math.abs(dx - row.roof.xOffset) - row.roof.width / 2) / 3)
    : 0;
  // Continue the bowl into a shoulder, without raising the distant valley.
  const bowl = row.bowl ? row.bowl * Math.min(1.2, Math.abs(dx) / row.width) ** 2 : 0;
  // Sunken lower cross-street trench directly underneath a broken bridge stunt jump
  const sunken = row.sunkenDrop > 0 ? -row.sunkenDrop * smoother(1 - Math.max(0, Math.abs(dx) - (row.width + 18)) / 12) : 0;
  return row.base + dx * row.bank + berm + cliffPlunge + lip + deck + bowl + sunken;
}

export class TrackSurface implements SurfaceSampler {
  private readonly track: TrackDefinition;
  private readonly stations: number[];
  private readonly center: ReturnType<typeof spline>;
  private readonly width: ReturnType<typeof spline>;
  private readonly elevation: ReturnType<typeof spline>;
  private readonly bank: ReturnType<typeof spline>;
  private readonly gifts: GiftItem[] = [];
  private readonly obstacles: ObstacleCollider[] = [];
  private readonly fenceSegments: FenceSegment[] = [];

  constructor(track: TrackDefinition) {
    this.track = track;
    const { turns, length, verticalDrop } = track;
    const z = this.stations = turns.map(p => p.t * length);
    this.center = spline(z, turns.map(p => p.x));
    this.width = spline(z, turns.map(p => p.halfWidth));
    const drop = [0];
    for (let i = 1; i < z.length; i++) {
      const grade = (turns[i - 1].steepness + turns[i].steepness) / 2;
      drop.push(drop[i - 1] + grade * (z[i] - z[i - 1]));
    }
    const total = drop[drop.length - 1];
    this.elevation = spline(z, drop.map((d, i) => -verticalDrop * (total ? d / total : turns[i].t)));
    // A turn towards +X has a high left wall. Limit banking on tight bends.
    this.bank = spline(z, Array.from(this.center.second, k => -0.115 * Math.tanh(165 * k)));
    this.populate(mulberry32(track.seed));
    this.populateFenceSegments();
  }

  getTrackLength() { return this.track.length; }
  getGifts(): GiftItem[] { return this.gifts; }
  getAllObstacles(): ObstacleCollider[] { return this.obstacles; }
  registerObstacles(extra: ObstacleCollider[]): void {
    if (extra.length === 0) return;
    this.obstacles.push(...extra);
    this.obstacles.sort((a, b) => a.z - b.z);
  }
  getFenceSegments(): FenceSegment[] { return this.fenceSegments; }
  getLoops() { return this.track.loops ?? []; }
  getClockTowers() { return this.track.clockTowers ?? []; }
  getTunnels(): TrackTunnel[] { return this.track.tunnels ?? []; }

  getObstaclesNear(z: number, radiusZ: number): ObstacleCollider[] {
    let lo = 0, hi = this.obstacles.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.obstacles[mid].z < z - radiusZ) lo = mid + 1;
      else hi = mid;
    }
    let end = lo;
    while (end < this.obstacles.length && this.obstacles[end].z <= z + radiusZ) end++;
    return this.obstacles.slice(lo, end);
  }

  private section(z: number): Section {
    const { length, jumps } = this.track;
    // Continue the end tangents through the start/finish for derivative samples.
    z = clamp(z, -1, length + 1);
    let i = 0;
    while (i < this.stations.length - 2 && this.stations[i + 1] < z) i++;
    const phase = 2 * Math.PI * z / length;
    const rollers = 0.32 * Math.sin(17 * phase) + 0.12 * Math.sin(31 * phase);
    const jump = jumps.find(j => j.zStart < z && z < j.zEnd);
    let lift = 0;
    if (jump) {
      const end = z < jump.zPeak ? jump.zStart : jump.zEnd;
      const span = jump.zPeak - end;
      const t = (z - end) / span;
      // Match negative curvature across the peak so a rider gets one
      // continuous takeoff, even when the landing side is shorter.
      const longest = Math.max(jump.zPeak - jump.zStart, jump.zEnd - jump.zPeak);
      const bend = 5.5 * (span / longest) ** 2;
      lift = jump.height * (smoother(t) - bend * t ** 3 * (1 - t) ** 2);
    }
    const roof = this.track.rooftops?.find(r => z > r.zStart && z < r.zEnd);
    const funnel = this.track.funnels?.find(f => z > f.zStart && z < f.zEnd);
    const deck = roof ? roof.height * smoother((z - roof.zStart) / (roof.zTop - roof.zStart))
      * smoother((roof.zEnd - z) / 30) : 0;
    const bowl = funnel ? funnel.depth * smoother((z - funnel.zStart) / 75)
      * smoother((funnel.zEnd - z) / 65) : 0;
    const cliff = this.track.cliffOverlooks?.find(c => z > c.zStart && z < c.zEnd);
    const cliffDrop = cliff
      ? cliff.depth * smoother((z - cliff.zStart) / 24) * smoother((cliff.zEnd - z) / 24)
      : 0;
    const sunken = this.track.sunkenStreets?.find(s => z > s.zStart && z < s.zEnd);
    const sunkenDrop = sunken
      ? sunken.depth * smoother((z - sunken.zStart) / 5.5) * smoother((sunken.zEnd - z) / 5.5)
      : 0;
    return {
      roof, deck, bowl,
      cliffSide: cliff ? cliff.side : 0,
      cliffDrop,
      sunkenDrop,
      center: this.center.at(i, z), width: this.width.at(i, z),
      base: this.elevation.at(i, z) + rollers, bank: this.bank.at(i, z), jump, lift,
    };
  }

  sampleSurface(x: number, z: number): SurfaceSample {
    // One symmetric stencil includes moving centerline, banking, berms and lips
    // in the same Hessian. Reuse each row for all three lateral evaluations.
    const d = 0.025;
    const row = this.section(z), prev = this.section(z - d), next = this.section(z + d);
    const height = heightAt(row, x);
    const left = heightAt(row, x - d), right = heightAt(row, x + d);
    const back = heightAt(prev, x), ahead = heightAt(next, x);
    const hx = (right - left) / (2 * d), hz = (ahead - back) / (2 * d);
    const hxx = (right - 2 * height + left) / (d * d);
    const hzz = (ahead - 2 * height + back) / (d * d);
    const hxz = (heightAt(next, x + d) - heightAt(next, x - d)
      - heightAt(prev, x + d) + heightAt(prev, x - d)) / (4 * d * d);
    const scale = 1 / Math.hypot(hx, 1, hz);
    const distanceToCenter = Math.abs(x - row.center);
    const ice = this.track.iceZones.some(zone => z >= zone.zStart && z <= zone.zEnd);
    return {
      height, normal: { x: -hx * scale, y: scale, z: -hz * scale },
      curvature: hzz / Math.pow(1 + hz * hz, 1.5), hxx, hxz, hzz,
      snowType: this.track.theme === 'cloud_freeride'
        ? 'powder'
        : distanceToCenter > row.width * 0.9 ? 'powder' : ice ? 'ice' : 'packed',
      distanceToCenter, trackHalfWidth: row.width, centerX: row.center,
      progress: clamp(z / this.track.length, 0, 1),
    };
  }

  private populate(random: () => number) {
    const { id, giftCount, length, jumps } = this.track;
    if (this.track.theme === 'magic_town') {
      // Hand-placed flowing gift lines follow the twisty streets, jump arcs, loop & square cleanly.
      const line = (
        count: number,
        start: number,
        end: number,
        offset: (t: number, w: number) => number,
        golden = false,
        extraY = 0,
      ) => {
        for (let i = 0; i < count; i++) {
          const t = count > 1 ? i / (count - 1) : 0.5;
          const z = start + (end - start) * t;
          const row = this.section(z), x = row.center + offset(t, row.width);
          const arcY = extraY > 0 ? extraY * Math.sin(t * Math.PI) : 0;
          this.gifts.push({ id: id + '-gift-' + (this.gifts.length + 1), x, z,
            y: heightAt(row, x) + 0.85 + arcY, golden, collected: false, points: golden ? 300 : 100 });
        }
      };
      line(6, 30, 145, t => Math.sin(t * Math.PI) * 3.0);
      line(7, 170, 380, (t, w) => -w * 0.30 * Math.sin(t * Math.PI * 1.5));
      line(5, 405, 485, (t, w) => w * 0.28 * Math.sin(t * Math.PI));
      // Golden airborne gift arc over the Broken Bridge & horse-carriage street! (4 golden)
      line(4, 520, 548, () => 0, true, 5.4);
      line(7, 580, 700, (t, w) => -w * 0.28 * Math.sin(t * Math.PI));
      line(8, 725, 835, (t, w) => w * 0.34 * Math.sin(t * Math.PI * 2));
      line(5, 865, 1025, (t, w) => -w * 0.30 * Math.sin(t * Math.PI * 1.5), true); // 5 golden
      line(8, 1055, 1215, (t, w) => w * 0.28 * Math.sin(t * Math.PI));
      line(4, 1385, 1475, (t, w) => -w * 0.25 * Math.sin(t * Math.PI));
      // Golden airborne gifts under the Clockwork Arch! (4 golden -> total 13 golden, 64 total)
      line(4, 1510, 1538, () => 0, true, 4.6);
      line(6, 1580, 1765, t => 5.5 * Math.sin(t * Math.PI * 2));
      this.populateMagicTownObstacles();
      return;
    }
    const spacing = length / (giftCount + 1);
    const lips = new Map<number, TrackJump>();
    for (const jump of jumps) lips.set(Math.round(jump.zPeak / spacing), jump);
    const gold = new Set(lips.keys());
    const candidates = Array.from({ length: giftCount }, (_, i) => i + 1)
      .filter(i => !gold.has(i));
    while (gold.size < Math.round(giftCount * 0.2)) {
      gold.add(candidates.splice(Math.floor(random() * candidates.length), 1)[0]);
    }
    const phase = random() * Math.PI * 2;
    for (let i = 1; i <= giftCount; i++) {
      const lip = lips.get(i);
      const z = lip?.zPeak ?? spacing * (i + 0.15 * (random() - 0.5));
      const row = this.section(z);
      const line = Math.sin(i * 0.88 + phase);
      const golden = gold.has(i);
      const offset = lip?.xOffset ?? row.width * (golden ? Math.sign(line) * 0.76 : line * 0.46);
      const x = row.center + offset;
      this.gifts.push({
        id: id + '-gift-' + i, x, y: heightAt(row, x) + (lip ? 1.5 : 0.85), z,
        golden, collected: false, points: golden ? 300 : 100,
      });
    }

    const tunnels = this.track.tunnels ?? [];
    const inTunnelBuffer = (z: number) => tunnels.some(t => z >= t.zStart - 12 && z <= t.zEnd + 12);

    const place = (kind: ObstacleCollider['kind'], z: number, side: number, offset: number,
      radius: number, height: number) => {
      if ((kind === 'tree' || kind === 'rock') && inTunnelBuffer(z)) return;
      const row = this.section(z);
      const x = row.center + side * offset;
      if (offset - radius < row.width * 0.65) return;
      if (this.gifts.some(g => Math.hypot(g.x - x, g.z - z) < radius + 3)) return;
      this.obstacles.push({
        id: id + '-' + kind + '-' + this.obstacles.length, kind,
        x, y: heightAt(row, x), z, radius, height,
      });
    };
    if (this.track.theme === 'cloud_freeride') {
      // Wild high-altitude freeride: zero artificial gate posts; rocks along ridges, rare trees only far below cloud line!
      for (const side of [-1, 1]) {
        for (let z = 60; z < length - 25; z += 44 + random() * 38) {
          const offset = this.section(z).width + 4.5 + random() * 14;
          place('rock', z, side, offset, 0.9 + random() * 0.85, 1.1 + random() * 1.3);
        }
        for (let z = length * 0.56; z < length - 12; z += 18 + random() * 18) {
          const offset = this.section(z).width + 8.5 + random() * 18;
          place('tree', z, side, offset, 0.42 + random() * 0.5, 5 + random() * 7.5);
        }
      }
      this.obstacles.sort((a, b) => a.z - b.z);
      return;
    }
    for (const side of [-1, 1]) {
      for (let z = 10; z < length - 5; z += 4 + random() * 6) {
        const offset = this.section(z).width + 2 + random() * 13;
        place('tree', z, side, offset, 0.38 + random() * 0.5, 5 + random() * 8);
      }
    }
    let side = 1;
    for (let z = 58; z < length - 25; z += 32 + random() * 30) {
      const offset = this.section(z).width * (0.78 + 0.18 * random());
      if (random() < 0.65) place('gate_post', z, side, offset, 0.13, 1.7);
      else place('rock', z, side, offset, 0.7 + random() * 0.55, 0.9 + random());
      side *= -1;
    }
    this.obstacles.sort((a, b) => a.z - b.z);
  }

  /**
   * Registers solid 1:1 colliders for Starspire structures (Ferris wheel supports,
   * carousel, loop-the-loop flank piers, gateway & bridge towers, market stalls,
   * street-edge buildings, grand Christmas tree & canopy poles) while keeping the
   * rideable street, jump ramps, loop entry/exit lanes & finish approach 100% open.
   */
  private populateMagicTownObstacles() {
    const { id, length } = this.track;
    const addStruct = (
      tag: string,
      kind: ObstacleCollider['kind'],
      x: number,
      z: number,
      radius: number,
      height: number,
    ) => {
      const row = this.section(z);
      this.obstacles.push({
        id: `${id}-${tag}-${this.obstacles.length}`,
        kind,
        x,
        y: heightAt(row, x),
        z,
        radius,
        height,
      });
    };

    const streetPosXZ = (z: number, lateral: number) => {
      const row = this.section(z);
      return { x: row.center + lateral, w: row.width };
    };

    // 1. Castle Entry Gate towers (z = 44) & Rampart parapets (z = 54..126)
    {
      const row = this.section(44);
      const gateW = row.width + 1.4;
      for (const s of [-1, 1]) {
        addStruct('castle-gate', 'rock', row.center + s * (gateW + 3.2), 44, 3.8, 20);
      }
      for (let z = 54; z <= 126; z += 12) {
        const r = this.section(z);
        for (const s of [-1, 1]) {
          addStruct('rampart', 'rock', r.center + s * (r.width + 1.4), z, 1.2, 4.2);
        }
      }
    }

    // 2. Broken Bridge guard towers (z = 535 ± 18) & Clockwork Arch towers (z = 1525)
    for (const tower of this.track.clockTowers ?? []) {
      const row = this.section(tower.z);
      if (tower.kind === 'bridge') {
        for (const ez of [tower.z - 18, tower.z + 17]) {
          const r = this.section(ez);
          for (const s of [-1, 1]) {
            addStruct('bridge-tower', 'rock', r.center + s * (r.width + 3.0), ez, 2.5, 14);
          }
        }
      } else {
        for (const s of [-1, 1]) {
          addStruct('clock-tower', 'rock', row.center + s * (tower.halfWidth + 3.0), tower.z, 2.8, 22);
        }
      }
    }

    // 3. Steam Train Viaduct stone piers (z = 640) & Arched Footbridge piers (z = 215, 950, 1440)
    {
      const row = this.section(640);
      for (const s of [-1, 1]) {
        addStruct('viaduct-pier', 'rock', row.center + s * (row.width + 3.6), 640, 1.9, 12.5);
        addStruct('viaduct-outer', 'rock', row.center + s * (row.width + 22), 640, 1.9, 12.5);
      }
      for (const fz of [215, 950, 1440]) {
        const fr = this.section(fz);
        for (const s of [-1, 1]) {
          addStruct('footbridge-pier', 'rock', fr.center + s * (fr.width + 6.2), fz, 2.1, 10.5);
        }
      }
    }

    // 4. Ferris Wheel A-frame supports (z = 950) — both stone pedestals & low leg braces!
    {
      const { x: fwX } = streetPosXZ(950, -(this.section(950).width + 19));
      for (const s of [-1, 1]) {
        addStruct('ferris-support', 'rock', fwX + s * 10.5, 950, 1.65, 14);
        addStruct('ferris-brace', 'rock', fwX + s * 8.4, 950, 1.1, 8.5);
      }
    }

    // 5. Holiday Carousel base & columns (z = 1002)
    {
      const { x: cpX } = streetPosXZ(1002, this.section(1002).width + 16);
      addStruct('carousel', 'rock', cpX, 1002, 8.4, 11.5);
    }

    // 6. Christmas Market Stalls (z = 885..1025)
    for (let z = 885; z <= 1025; z += 18) {
      const row = this.section(z);
      for (const side of [-1, 1]) {
        if (side < 0 && z > 915 && z < 980) continue;
        if (side > 0 && z > 970 && z < 1028) continue;
        addStruct('market-stall', 'rock', row.center + side * (row.width + 4.5), z, 2.2, 5.0);
      }
    }

    // 7. Golden Loop-the-Loop flanking stone buttresses & Entry Gateway Arch pillars
    for (const loop of this.track.loops ?? []) {
      const cx = this.section(loop.zEntry).center;
      const entryZ = loop.zEntry - 32;
      const entryCx = this.section(entryZ).center;
      for (const s of [-1, 1]) {
        addStruct('loop-gate-pillar', 'gate_post', entryCx + s * 12.8, entryZ, 1.15, 11.5);
      }
      // Match exact buttress positions in MagicTownWorld.buildLoopTheLoop (i = 12, 24, 36, 48, 60 / 72)
      const segs = 72;
      for (const i of [12, 24, 36, 48, 60]) {
        const angle = (2 * Math.PI * i) / segs;
        const pz = loop.zEntry + loop.radius * Math.sin(angle);
        if (i === 12 || i === 24) {
          addStruct('loop-support', 'rock', cx - 13.4, pz, 1.45, 14);
        } else if (i === 36) {
          addStruct('loop-support', 'rock', cx - 13.8, pz, 1.55, 15);
          addStruct('loop-support', 'rock', cx + 13.8, pz, 1.55, 15);
        } else {
          addStruct('loop-support', 'rock', cx + 13.4, pz, 1.45, 14);
        }
      }
    }

    // 8. Street-edge medieval buildings & cliff-opposite facades (keeps full street [-w, +w] clear)
    const overlooks = this.track.cliffOverlooks ?? [];
    for (let z = 148; z <= 1690; z += 18) {
      if (Math.abs(z - 535) < 38 || Math.abs(z - 640) < 22 || Math.abs(z - 1525) < 34) continue;
      if (z >= 710 && z <= 1035) continue; // ice piazza & market handled above
      if (z >= 1280 && z <= 1360) continue; // loop boulevard handled above
      const row = this.section(z);
      for (const side of [-1, 1]) {
        const isCliff = overlooks.some(c => c.side === side && z >= c.zStart - 10 && z <= c.zEnd + 10);
        if (isCliff) continue;
        addStruct('house-wall', 'rock', row.center + side * (row.width + 6.4), z, 2.8, 13);
      }
    }

    // 9. Square perimeter canopy poles reachable before the finish line (z <= length + 12)
    const sqZ = length + 44;
    const sqX = this.section(sqZ).center;
    const canopyPoles = 14;
    const canopyR = 44;
    for (let i = 0; i < canopyPoles; i++) {
      const a = (i * 2 * Math.PI) / canopyPoles;
      const px = sqX + Math.cos(a) * canopyR;
      const pz = sqZ + Math.sin(a) * canopyR;
      if (pz > length + 12) continue;
      const row = this.section(pz);
      if (Math.abs(px - row.center) < row.width + 6) continue;
      addStruct('canopy-pole', 'gate_post', px, pz, 0.45, 14);
    }

    this.obstacles.sort((a, b) => a.z - b.z);
  }

  /**
   * Computes authentic Alpine B-Net safety catch-fence runs along the outer banked wall
   * of every major curve (shared 1:1 between visual B-Nets in AlpineProps and RiderPhysics).
   */
  private populateFenceSegments() {
    const length = this.track.length;
    const zMin = 28;
    const zMax = length - 44;
    const step = 4;
    const h = 12;

    const samples: Array<{ z: number; k: number; absK: number }> = [];
    let maxAbsK = 0;

    for (let z = zMin; z <= zMax; z += step) {
      const xPrev = this.section(Math.max(0, z - h)).center;
      const xMid = this.section(z).center;
      const xNext = this.section(Math.min(length, z + h)).center;
      const k = (xNext - 2 * xMid + xPrev) / (h * h);
      const absK = Math.abs(k);
      if (absK > maxAbsK) maxAbsK = absK;
      samples.push({ z, k, absK });
    }

    if (maxAbsK < 1e-5) return;

    const threshold = Math.max(0.00085, Math.min(0.0018, maxAbsK * 0.4));
    const raw: Array<{ zStart: number; zEnd: number; outerSide: -1 | 1 }> = [];
    let cur: { zStart: number; zEnd: number; outerSide: -1 | 1 } | null = null;

    for (const smp of samples) {
      if (smp.absK >= threshold) {
        const outerSide: -1 | 1 = smp.k > 0 ? -1 : 1;
        if (cur && cur.outerSide === outerSide && smp.z - cur.zEnd <= 16) {
          cur.zEnd = smp.z;
        } else {
          if (cur) raw.push(cur);
          cur = { zStart: smp.z, zEnd: smp.z, outerSide };
        }
      }
    }
    if (cur) raw.push(cur);

    for (const seg of raw) {
      const paddedStart = Math.max(zMin, seg.zStart - 12);
      const paddedEnd = Math.min(zMax, seg.zEnd + 14);
      if (paddedEnd - paddedStart < 20) continue;

      const prev = this.fenceSegments[this.fenceSegments.length - 1];
      if (prev && prev.outerSide === seg.outerSide && paddedStart <= prev.zEnd + 12) {
        prev.zEnd = Math.max(prev.zEnd, paddedEnd);
      } else {
        this.fenceSegments.push({
          zStart: paddedStart,
          zEnd: paddedEnd,
          outerSide: seg.outerSide,
          margin: 1.35,
        });
      }
    }
  }
}
