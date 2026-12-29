import { sampleLoop, type Loop } from '../world/LoopPath';
import { APPROACH, railX, railProfile } from './Rail';
import type {
  FenceStretchState, FlipKind, GearType, GrabKind, ObstacleCollider, RiderInput, RiderState,
  RunModifierId, SurfaceSample,
  SnowType, SurfaceSampler, TrackFeature, TrackFeatureEvent, Vec3, WeatherState,
} from '../core/Contracts';

const STEP = 1 / 120;
const G = 9.81;
const RADIUS = 0.36;
const NET_CLEARANCE = 0.35;
const MAX_STRETCH = 1.65;
const NET_SPRING = 72;
const TUMBLE = 1.3;
const RESET = 0.7;
const QUICK_UP_DELAY = 0.3;
const QUICK_RESET = 0.35;
const QUICK_UP_SPEED = 8;
const PROTECT_TIME = 1.5;
const COYOTE_TIME = 0.15;
/** A press this long before touchdown or a lip is kept and fires there */
const JUMP_BUFFER = 0.14;
const STOMP_AIR_TIME = 1;
/** Seconds of full, drift-free lean that fill `carveFlow` */
const CARVE_TIME = 0.9;
/** m/s² at which a carve exit or stomp hands its speed back */
const PUMP_RATE = 5.5;
// Knee spring: sinks in ~65 ms, rebounds just past neutral. The kick makes its first peak equal the landing load.
const KNEE_RATE = 18;
const KNEE_DAMPING = 0.55;
const KNEE_KICK = KNEE_RATE / 0.446;
const TURBO_BOOST = 6;
/** Northern Boost: charge that lights it, speed it adds, how hard it pushes, and the speed it never pushes past */
const BOOST_MIN_CHARGE = 0.35;
const BOOST_AUTO_CHARGE = 0.92;
const BOOST_GAIN = 7.5;
const BOOST_RATE = 14;
const BOOST_SPEED_CAP = 38;
const BOOST_CHARGE = { trick: 0.32, stomp: 0.22, rail: 0.24 };
/** Air time of a perfect stomp, the speed it gives and how fast a big-air one is handed over */
const PERFECT_AIR_TIME = 0.45;
const PERFECT_KICK = 3;
const PERFECT_KICK_RATE = 30;
/** What the run modifiers multiply */
const MODIFIER = {
  bigAirLift: 1.3, bigAirGravity: 0.86,
  turboCharge: 1.6, turboBurn: 1.25,
  featherTurn: 1.15, featherPump: 1.12,
};
/** Seconds of riding after which the scarf knits a broken shield anew */
const SCARF_TIME = 25;
/** Share of the speed kept when the shield breaks instead of the rider */
const SHIELD_KEEP = 0.65;
/** Trunks and boulders up to this radius are slipped past at once, bigger things turn the rider along their side */
const SHIELD_SLIP_RADIUS = 1.6;
/** Share of the piste half-width where kids assist starts to pull back */
const KIDS_LANE = 0.72;
/** Seconds without moving 2 m along the slope before a child stuck out there is put back on the piste */
const KIDS_RESCUE = 4;
const TWO_PI = Math.PI * 2;
const BACKFLIP_RATE = 7.4;
const SKI_FLIP_RATE = 7.6;
const SEATED_TUCK_RATE = 12.2;
const FLIP_ASSIST_WINDOW = 0.95;
const SPIN_ASSIST_WINDOW = 1.05;
const FLIP_LAND_TOLERANCE = 1.25;
const FLIP_WIPEOUT_TOLERANCE = 1.38;
const ZERO = { x: 0, y: 0, z: 0 };
const FORWARD = { x: 0, y: 0, z: 1 };

interface RiderClock {
  completedLoop?: number;
  exitedRail?: string;
  time: number;
  jump: boolean;
  flip: boolean;
  recover: boolean;
  impactSeq: number;
  catchTime: number;
  peakStretch: number;
  /** Seconds left to still jump after rolling off a lip */
  coyote: number;
  /** Seconds left to fire a jump pressed before touchdown or a lip */
  jumpBuffer: number;
  /** A double tap came while its first press was still waiting for the lip: the jump starts with a flip */
  flipBuffer: boolean;
  kneeSpeed: number;
  /** Squat the knees hold under the present ground load */
  squat: number;
  carveSide: number;
  /** m/s still to be handed back after a carve exit or stomp */
  pump: number;
  /** m/s of a big-air perfect stomp still to be handed over */
  kick: number;
  /** Speed the burning Northern Boost holds */
  boostTarget: number;
  /** Kids assist: where along the slope the rider last made way, and how long ago */
  strayZ: number;
  strayTime: number;
  landingSeq: number;
  getUp: boolean;
  featureSeq: number;
  usedFeatures: Set<string>;
  slalomStreak: number;
}

export const GEAR_CONFIG = {
  ski: {
    jumpVelocity: 3.8,
    edgeTime: 0.14, switchTime: 0.065, maxEdge: 0.98, sidecutRadius: 14, grip: 1.36, spinRate: 5.6,
    cleanDrift: 0.15, pump: 1.5,
    braking: 1.02, drag: 0.0044, tuckDrag: 0.00225, skidDrag: 0.34, slipAlign: 3.8,
  },
  snowboard: {
    jumpVelocity: 3.8,
    edgeTime: 0.24, switchTime: 0.11, maxEdge: 1.12, sidecutRadius: 18, grip: 1.03, spinRate: 6.2,
    cleanDrift: 0.21, pump: 1.6,
    braking: 1.12, drag: 0.0052, tuckDrag: 0.0028, skidDrag: 0.28, slipAlign: 1.9,
  },
  sled: {
    jumpVelocity: 3.6, spinRate: 6.1,
    edgeTime: 0.34, switchTime: 0.2, maxEdge: 0.91, sidecutRadius: 22, grip: 0.94, slipAlign: 4.6,
    cleanDrift: 0.15, pump: 1.2,
    braking: 0.82, drag: 0.00485, tuckDrag: 0.00265, skidDrag: 0.22,
    friction: { packed: 0.016, powder: 0.135, ice: 0.006 },
    spinName: 'Санки',
  },
  saucer: {
    jumpVelocity: 4.25, spinRate: 8.1,
    // The disc has no edges: `edgeTime` turns its aim, and any held drift counts as clean.
    edgeTime: 0.18, switchTime: 0.12, maxEdge: 0, grip: 0.43, braking: 0.61,
    cleanDrift: 1.2, pump: 0.6,
    drag: 0.0046, tuckDrag: 0.00285, skidDrag: 0.045,
    friction: { packed: 0.012, powder: 0.048, ice: 0.004 },
    spinName: 'Ледянка',
  },
} as const;

const GRABS: Record<Exclude<GrabKind, 'none'>, { solo: string; combo: string; short: number; long: number }> = {
  mute: { solo: 'MUTE GRAB', combo: 'Мьют-грэб', short: 250, long: 400 },
  indy: { solo: 'INDY GRAB', combo: 'Инди-грэб', short: 250, long: 400 },
  method: { solo: 'METHOD AIR', combo: 'Метод', short: 250, long: 400 },
  tail: { solo: 'TAIL GRAB', combo: 'Тейл-грэб', short: 250, long: 400 },
  superman: { solo: 'Супермен на санках', combo: 'Супермен', short: 160, long: 320 },
  hands_up: { solo: 'Руки вверх на ледянке', combo: 'Руки вверх', short: 180, long: 350 },
};

const BOARD_FLIPS: Partial<Record<FlipKind, [single: string, double: string, triple: string]>> = {
  backflip: ['Бэкфлип', 'Двойной бэкфлип', 'Тройной бэкфлип'],
  frontflip: ['Фронтфлип', 'Двойной фронтфлип', 'Тройной фронтфлип'],
  misty: ['Мисти-флип', 'Двойной мисти-флип', 'Тройной мисти-флип'],
  barrel: ['Бочка', 'Двойная бочка', 'Тройная бочка'],
};
const FLIPS: Record<GearType, typeof BOARD_FLIPS> = {
  ski: BOARD_FLIPS,
  snowboard: BOARD_FLIPS,
  sled: {
    frontflip: ['Сальто на санках', 'Двойное сальто на санках', 'Тройное сальто на санках'],
    loop: ['Мёртвая петля на санках', 'Двойная мёртвая петля на санках', 'Тройная мёртвая петля на санках'],
    barrel: ['Бочка на санках', 'Двойная бочка на санках', 'Тройная бочка на санках'],
  },
  saucer: {
    frontflip: ['Кувырок на ледянке', 'Двойной кувырок на ледянке', 'Тройной кувырок на ледянке'],
    corkscrew: ['Вертолёт-штопор', 'Двойной вертолёт-штопор', 'Тройной вертолёт-штопор'],
    barrel: ['Бочка на ледянке', 'Двойная бочка на ледянке', 'Тройная бочка на ледянке'],
  },
};

/**
 * `bite` is the hold a fully set edge adds. Past a drift of `slip` radians the hold changes by `fade`
 * over the next `give` radians: groomed snow washes out gradually, powder banks up under the drift,
 * ice needs a high edge and lets go at once. `pump` is the share of a carve returned on exit.
 */
const SNOW = {
  packed: { friction: 0.032, grip: 1, bite: 0.12, slip: 0.24, give: 0.4, fade: -0.16, pump: 1 },
  powder: { friction: 0.081, grip: 0.8, bite: 0.03, slip: 0.08, give: 0.5, fade: 0.18, pump: 0.7 },
  ice: { friction: 0.012, grip: 0.42, bite: 0.28, slip: 0.1, give: 0.1, fade: -0.3, pump: 0.5 },
};

const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x));
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const length = (v: Vec3) => Math.hypot(v.x, v.y, v.z);
const scale = (v: Vec3, s: number): Vec3 => ({ x: v.x * s, y: v.y * s, z: v.z * s });
const add = (a: Vec3, b: Vec3, s = 1): Vec3 =>
  ({ x: a.x + b.x * s, y: a.y + b.y * s, z: a.z + b.z * s });
const tangent = (v: Vec3, n: Vec3) => add(v, n, -dot(v, n));
function unit(v: Vec3, fallback: Vec3 = FORWARD) {
  const size = length(v);
  return size > 1e-8 ? scale(v, 1 / size) : { ...fallback };
}
function rightOf(v: Vec3, n: Vec3): Vec3 {
  return { x: n.y * v.z - n.z * v.y, y: n.z * v.x - n.x * v.z, z: n.x * v.y - n.y * v.x };
}
function rotate(v: Vec3, n: Vec3, angle: number) {
  return add(scale(v, Math.cos(angle)), rightOf(v, n), Math.sin(angle));
}
const smooth = (value: number, target: number, time: number) =>
  target + (value - target) * Math.exp(-STEP / time);
const downhill = (normal: Vec3) => unit(tangent(FORWARD, normal));

function trackDownhill(surface: SurfaceSampler, z: number, normal: Vec3): Vec3 {
  const len = surface.getTrackLength();
  const z2 = Math.min(len, z + 18);
  const dz = Math.max(1, z2 - z);
  const dx = surface.sampleSurface(0, z2).centerX - surface.sampleSurface(0, z).centerX;
  return unit(tangent({ x: dx, y: 0, z: dz }, normal), downhill(normal));
}

/**
 * Pick a guaranteed clear center-of-piste recovery spot so the rider never stands up
 * trapped next to a tree, rock, fence, or ice block and always faces down the track curve.
 */
function resolveSafeRecovery(r: RiderState, surface: SurfaceSampler): void {
  const len = surface.getTrackLength();
  let safeZ = clamp(r.lastSafePos.z, 0, Math.max(0, len - 14));
  // If the rider crashed far downhill of the last safe checkpoint (e.g. long off-piste run),
  // recover slightly uphill of the crash rather than teleporting way back up the mountain.
  if (r.position.z - safeZ > 18) {
    safeZ = clamp(r.position.z - 6, 0, Math.max(0, len - 14));
  }
  const mid = surface.sampleSurface(0, safeZ);
  const obstacles = surface.getObstaclesNear(safeZ + 14, 22);
  const features = (surface.getFeatures?.() ?? []).filter(
    f => (f.kind === 'ice_block' || f.kind === 'snowman') && f.z >= safeZ - 3 && f.z <= safeZ + 32,
  );
  const maxOff = Math.max(0, mid.trackHalfWidth * 0.55);
  const offsets = [0, 3.2, -3.2, 6.4, -6.4, 9.6, -9.6];

  let bestOffset = offsets[0];
  let bestClearance = -Infinity;

  for (const rawOff of offsets) {
    const off = Math.abs(rawOff) <= maxOff || rawOff === 0 ? rawOff : Math.sign(rawOff) * maxOff;
    let minClear = Infinity;
    for (const o of obstacles) {
      if (o.z < safeZ - 2 || o.z > safeZ + 34) continue;
      const laneX = surface.sampleSurface(0, o.z).centerX + off;
      const clear = Math.abs(laneX - o.x) - (o.radius + RADIUS);
      if (clear < minClear) minClear = clear;
    }
    for (const f of features) {
      const laneX = surface.sampleSurface(0, f.z).centerX + off;
      const clear = Math.abs(laneX - f.x) - (f.radius + RADIUS);
      if (clear < minClear) minClear = clear;
    }
    if (minClear >= 2.2) {
      bestOffset = off;
      bestClearance = minClear;
      break;
    }
    if (minClear > bestClearance) {
      bestClearance = minClear;
      bestOffset = off;
    }
  }

  const safeX = mid.centerX + bestOffset;
  const safeSample = surface.sampleSurface(safeX, safeZ);
  r.lastSafePos = { x: safeX, y: safeSample.height, z: safeZ };
  r.lastSafeHeading = trackDownhill(surface, safeZ, safeSample.normal);
}

function beginRecovery(r: RiderState, surface: SurfaceSampler, quick = false): void {
  resolveSafeRecovery(r, surface);
  changeMode(r, 'recover');
  if (quick) {
    r.protectTimer = PROTECT_TIME;
    r.quickUpSeq++;
  }
}

function isInTunnel(surface: SurfaceSampler, z: number): boolean {
  const tunnels = surface.getTunnels?.();
  if (!tunnels || tunnels.length === 0) return false;
  return tunnels.some(t => z >= t.zStart && z <= t.zEnd);
}

export function createInitialRiderState(gear: GearType, surface: SurfaceSampler): RiderState {
  const x = surface.sampleSurface(0, 0).centerX;
  const s = surface.sampleSurface(x, 0);
  const position = { x, y: s.height, z: 0 };
  const heading = downhill(s.normal);
  return {
    position, heading, velocity: { ...ZERO }, surfaceNormal: s.normal,
    edgeAngle: 0, yawRate: 0, lateralSkid: 0, speed: 0, tuck: 0, brake: 0, compression: 0,
    landingCompression: 0, carveFlow: 0, carveBoost: 0, carveSeq: 0,
    mode: 'ground', jumpSeq: 0, lastLanding: null,
    gear, snowType: s.snowType, airborneTime: 0, modeTimer: 0,
    lastSafePos: { ...position }, lastSafeHeading: { ...heading },
    progress: 0, distanceToCenter: 0, offPiste: false, wipeoutCount: 0,
    saucerSpinAngle: 0, saucerSpinRate: 0,
    airSpinAngle: 0, airGrabTime: 0, isGrabbing: false, grabKind: 'none',
    flipAngle: 0, flipKind: 'none', flipCount: 0, inTunnel: isInTunnel(surface, 0),
    lastTrickText: null, lastTrickBonus: 0, trickSeq: 0, stompBoost: 0, upcomingHazard: null,
    protectTimer: 0, quickUpSeq: 0, lastFeature: null,
    boostCharge: 0, boostTimer: 0, boostActive: false, stompStreak: 0, lastStompPerfect: false, kidsAssist: false,
    shieldCharges: 0, shieldBreakSeq: 0, magnetTimer: 0,
    lastImpact: null, fenceStretch: null,
    maxSpeedReached: 0, finished: false,
  };
}

export function addBoostCharge(r: RiderState, delta: number): void {
  if (delta > 0 && hasModifier(r, 'turbo_charge')) delta *= MODIFIER.turboCharge;
  r.boostCharge = clamp(r.boostCharge + delta, 0, 1);
}

const hasModifier = (r: RiderState, id: RunModifierId) => r.activeModifiers?.includes(id) ?? false;

/** Seconds ridden without a shield, for the scarf */
const scarfTimers = new WeakMap<RiderState, number>();

export function setRunModifiers(r: RiderState, mods: RunModifierId[]): void {
  r.activeModifiers = [...mods];
  scarfTimers.delete(r);
  if (hasModifier(r, 'shield_scarf')) activateShield(r);
  if (hasModifier(r, 'magnet_bag')) activateMagnet(r, 1);
}

/** There is only ever one shield, so a second one just keeps the first. */
export function activateShield(r: RiderState): void {
  r.shieldCharges = Math.max(r.shieldCharges, 1);
}

export function activateMagnet(r: RiderState, duration = 8): void {
  r.magnetTimer = Math.max(r.magnetTimer, duration);
}

function tickPowerUps(r: RiderState) {
  r.magnetTimer = Math.max(hasModifier(r, 'magnet_bag') ? 1 : 0, r.magnetTimer - STEP);
  if (r.shieldCharges > 0 || !hasModifier(r, 'shield_scarf')) {
    scarfTimers.delete(r);
  } else if (r.mode === 'ground' || r.mode === 'air') {
    const time = (scarfTimers.get(r) ?? 0) + STEP;
    scarfTimers.set(r, time);
    if (time >= SCARF_TIME) activateShield(r);
  }
}

/**
 * Asked wherever a wipeout is about to start: when a shield is there it breaks instead, and the rider goes on
 * with at least 65% of `speed` and the same short protection as after a quick get-up.
 */
function tryAbsorbWipeout(r: RiderState, speed = r.speed): boolean {
  if (r.shieldCharges <= 0 || r.kidsAssist) return false;
  r.shieldCharges--;
  r.shieldBreakSeq++;
  r.protectTimer = Math.max(r.protectTimer, PROTECT_TIME);
  if (length(r.velocity) < speed * SHIELD_KEEP) r.velocity = scale(unit(r.velocity, r.heading), speed * SHIELD_KEEP);
  return true;
}

function separateFromNeighbors(r: RiderState, surface: SurfaceSampler) {
  const near = surface.getObstaclesNear(r.position.z, 6);
  if (near.length === 0) return;
  for (let pass = 0; pass < 2; pass++) {
    let moved = false;
    for (let i = 0; i < near.length; i++) {
      const o = near[i];
      if (r.position.y + 1.38 < o.y || r.position.y + RADIUS > o.y + o.height) continue;
      const dx = r.position.x - o.x;
      const dz = r.position.z - o.z;
      const minDist = o.radius + RADIUS + 0.01;
      const distSq = dx * dx + dz * dz;
      if (distSq < minDist * minDist) {
        const dist = Math.sqrt(distSq);
        const nx = dist > 1e-4 ? dx / dist : (r.position.x < surface.sampleSurface(0, r.position.z).centerX ? 1 : -1);
        const nz = dist > 1e-4 ? dz / dist : 0;
        r.position.x = o.x + nx * minDist;
        r.position.z = o.z + nz * minDist;
        moved = true;
      }
    }
    if (!moved) break;
  }
}

/** Sets a rider whose shield has just taken a trunk beside it, still going the same way. */
function slipPast(r: RiderState, obs: ObstacleCollider, centerX: number) {
  const speed = length(r.velocity);
  const gap = r.position.x - obs.x;
  const side = Math.sign(Math.abs(gap) > 0.05 ? gap : centerX - obs.x) || 1;
  if (obs.radius <= SHIELD_SLIP_RADIUS) {
    r.position.x = obs.x + side * (obs.radius + RADIUS + 0.05);
    const { x, y, z } = r.velocity;
    r.velocity = scale(unit({ x: side * Math.max(1.5, side * x), y, z }), speed * 0.85);
  } else {
    // Along the wall, downhill if it leads there
    const wall = unit({ x: obs.z - r.position.z, y: 0, z: r.position.x - obs.x });
    const way = Math.abs(wall.z) > 0.1 ? Math.sign(wall.z) : Math.sign(wall.x) * side;
    r.velocity = scale(wall, way * speed * 0.85);
  }
}

export function setKidsAssist(r: RiderState, enabled: boolean): void {
  r.kidsAssist = enabled;
}

function lookAhead(surface: SurfaceSampler, z: number): RiderState['upcomingHazard'] {
  const remaining = surface.getTrackLength() - z;
  const centerX = (at: number) => surface.sampleSurface(0, at).centerX;
  let iceDistance: number | undefined;
  for (const distance of [24, 42, 62]) {
    if (distance > remaining) break;
    const at = z + distance;
    const s = surface.sampleSurface(centerX(at), at);
    if (s.curvature < -0.008 || s.hzz < -0.015) return { kind: 'jump', distance };
    if (s.snowType === 'ice') iceDistance ??= distance;
  }
  if (iceDistance !== undefined) return { kind: 'ice', distance: iceDistance };
  if (remaining >= 55) {
    const deltaX = centerX(z + 55) - centerX(z + 20);
    if (Math.abs(deltaX) > 9.5) return { kind: deltaX > 0 ? 'turn_left' : 'turn_right', distance: 35 };
  }
  return null;
}

function updateSurface(rider: RiderState, s: SurfaceSample) {
  rider.surfaceNormal = s.normal;
  rider.snowType = s.snowType;
  rider.progress = s.progress;
  rider.distanceToCenter = Math.abs(s.distanceToCenter);
  rider.offPiste = rider.distanceToCenter > s.trackHalfWidth;
}

function changeMode(rider: RiderState, mode: RiderState['mode']) {
  if (rider.mode === mode) return;
  if (rider.mode === 'air') rider.protectedLanding = false;
  if (rider.grinding) {
    rider.grinding = false;
    rider.railId = null;
    rider.railStyle = undefined;
    rider.grindTime = rider.grindDistance = 0;
    rider.grindTrickName = undefined;
  }
  rider.mode = mode;
  rider.modeTimer = 0;
  rider.airborneTime = 0;
  rider.airSpinAngle = 0;
  rider.airGrabTime = 0;
  rider.isGrabbing = false;
  rider.grabKind = 'none';
  rider.flipAngle = 0;
  rider.flipKind = 'none';
  rider.flipCount = 0;
  if (mode === 'wipeout') rider.wipeoutCount++;
  if (mode === 'wipeout' || mode === 'recover') {
    rider.boostActive = rider.lastStompPerfect = false;
    rider.boostTimer = rider.stompStreak = 0;
  }
  if (mode === 'recover') {
    rider.lastImpact = null;
    rider.fenceStretch = null;
    rider.velocity = { ...ZERO };
    rider.speed = 0;
    rider.lateralSkid = rider.yawRate = rider.edgeAngle = 0;
    rider.brake = rider.tuck = rider.carveFlow = 0;
    rider.saucerSpinAngle = rider.saucerSpinRate = 0;
  }
}

function advanceReset(r: RiderState, surface: SurfaceSampler) {
  if (r.mode === 'wipeout') {
    r.velocity = scale(r.velocity, Math.exp(-4.2 * STEP));
    r.velocity.y -= G * STEP;
    const to = add(r.position, r.velocity, STEP);
    if (r.fenceStretch) {
      const net = fenceAt(to, surface.sampleSurface(to.x, to.z), surface);
      if (net && net.side * (to.x - net.x) > 0.15) {
        to.x = net.x + net.side * 0.15;
        r.velocity.x = 0;
      }
    }
    // The snow normal can turn a slow rebound back downhill into the trunk.
    const hit = sweep(r.position, to, surface, r.velocity);
    r.position = hit?.position ?? to;
    if (hit) r.velocity = { ...ZERO };
    const s = surface.sampleSurface(r.position.x, r.position.z);
    if (r.position.y <= s.height) {
      r.position.y = s.height;
      r.velocity = tangent(r.velocity, s.normal);
    }
    r.heading = rotate(r.heading, r.surfaceNormal, 5 * STEP);
    r.speed = length(r.velocity);
    r.compression = 1;
    updateSurface(r, s);
    r.inTunnel = isInTunnel(surface, r.position.z);
    if (r.modeTimer >= TUMBLE - 1e-9) beginRecovery(r, surface, false);
    return;
  }

  // Incremental smoothstep keeps all recovery state in the public RiderState.
  const remaining = (t: number) => (1 - t) ** 2 * (1 + 2 * t);
  const quick = r.protectTimer > 0;
  const reset = quick ? QUICK_RESET : RESET;
  const t = Math.min(1, r.modeTimer / reset);
  const mix = 1 - remaining(t) / remaining(Math.max(0, (r.modeTimer - STEP) / reset));
  r.position = add(r.position, add(r.lastSafePos, r.position, -1), mix);
  const s = surface.sampleSurface(r.position.x, r.position.z);
  r.position.y = Math.max(s.height, r.position.y);
  const targetHeading = trackDownhill(surface, r.position.z, s.normal);
  r.heading = unit(add(scale(r.heading, 1 - mix), targetHeading, mix));
  r.compression *= 1 - mix;
  updateSurface(r, s);
  r.inTunnel = isInTunnel(surface, r.position.z);
  if (r.modeTimer >= reset - 1e-9) {
    r.position = { ...r.lastSafePos, y: s.height };
    r.heading = trackDownhill(surface, r.position.z, s.normal);
    r.speed = quick ? QUICK_UP_SPEED : 4;
    r.velocity = scale(r.heading, r.speed);
    changeMode(r, 'ground');
  }
}

// Squared distance between the moving capsule axis and a finite vertical
// cylinder is convex in time. Its zero-radius core spans boots to shoulders.
function hitTime(from: Vec3, delta: Vec3, obstacle: ObstacleCollider): number {
  const x = from.x - obstacle.x, z = from.z - obstacle.z;
  const bottom = obstacle.y, top = bottom + obstacle.height;
  const horizontal = delta.x ** 2 + delta.z ** 2;
  const closest = horizontal ? clamp(-(x * delta.x + z * delta.z) / horizontal, 0, 1) : 0;
  if ((x + closest * delta.x) ** 2 + (z + closest * delta.z) ** 2
    > (obstacle.radius + RADIUS) ** 2) return Infinity;

  function distanceSquared(t: number) {
    const y = from.y + delta.y * t;
    const dy = Math.max(0, bottom - (y + 1.38), y + RADIUS - top);
    const dxz = Math.max(0, Math.hypot(x + delta.x * t, z + delta.z * t) - obstacle.radius);
    return dy * dy + dxz * dxz;
  }
  const radius2 = RADIUS * RADIUS;
  if (distanceSquared(0) <= radius2) return 0;
  let lo = 0, hi = closest;
  if (distanceSquared(hi) > radius2) {
    // At a cap the vertical and horizontal closest times can differ.
    hi = 1;
    for (let i = 0; i < 32; i++) {
      const a = (2 * lo + hi) / 3, b = (lo + 2 * hi) / 3;
      if (distanceSquared(a) < distanceSquared(b)) hi = b;
      else lo = a;
    }
    if (distanceSquared(hi) > radius2) return Infinity;
    lo = 0;
  }
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    if (distanceSquared(mid) <= radius2) hi = mid;
    else lo = mid;
  }
  return hi;
}

function sweep(from: Vec3, to: Vec3, surface: SurfaceSampler, velocity: Vec3) {
  const delta = add(to, from, -1);
  const half = delta.z / 2;
  let time = Infinity;
  let obs: ObstacleCollider | undefined;
  for (const obstacle of surface.getObstaclesNear(from.z + half, Math.abs(half) + 10)) {
    const t = hitTime(from, delta, obstacle);
    if (t < time) {
      time = t;
      obs = obstacle;
    }
  }
  if (!obs) return;
  const position = add(from, delta, time);
  const dir = unit({ ...velocity, y: 0 });
  const normal = unit({ x: position.x - obs.x, y: 0, z: position.z - obs.z }, scale(dir, -1));
  // Leave positive clearance even for a rounded cap hit or an initial overlap.
  const clearance = obs.radius + RADIUS + 1e-5;
  position.x = obs.x + normal.x * clearance;
  position.z = obs.z + normal.z * clearance;
  return { position, obs, normal, dirX: dir.x, dirZ: dir.z, impactSpeed: length(velocity) };
}

function fenceAt(p: Vec3, s: SurfaceSample, surface: SurfaceSampler): FenceStretchState | null {
  if (p.y - s.height >= 2.1) return null;
  for (const seg of surface.getFenceSegments?.() ?? []) {
    if (p.z < seg.zStart || p.z > seg.zEnd) continue;
    const side = seg.outerSide;
    const x = s.centerX + side * (s.trackHalfWidth + seg.margin);
    const penetration = side * (p.x - x) + NET_CLEARANCE;
    if (penetration > 0) {
      return { active: true, x, y: s.height, z: p.z, side, amount: Math.min(penetration, MAX_STRETCH) };
    }
  }
  return null;
}

function catchFence(r: RiderState, net: FenceStretchState, clock: RiderClock, surface: SurfaceSampler) {
  const { side, amount, x, y, z } = net;
  if (!r.fenceStretch?.active || r.fenceStretch.side !== side) {
    clock.catchTime = clock.peakStretch = 0;
    r.lastImpact = {
      seq: ++clock.impactSeq, kind: 'fence', x, y, z, dirX: side, dirZ: r.heading.z, speed: r.speed,
    };
  }
  r.fenceStretch = net;
  clock.catchTime += STEP;
  clock.peakStretch = Math.max(clock.peakStretch, amount);

  // The mesh resists extension and dissipates motion along the fence faster.
  const v = r.velocity;
  v.x = (v.x - side * NET_SPRING * amount * STEP) * Math.exp(-8 * STEP);
  v.z *= Math.exp(-12 * STEP);
  v.y *= Math.exp(-12 * STEP);
  if (amount === MAX_STRETCH && side * v.x > 0) v.x = 0;
  const returning = clock.peakStretch >= 0.35 && side * v.x < 0;
  const speed = length(v);
  if (speed < 2.4 || clock.catchTime >= 0.48 || returning) {
    net.active = false;
    r.position.x = x + side * Math.min(side * (r.position.x - x), 0.15);
    r.velocity = { x: -side * Math.min(1.2, speed * 0.5), y: 0, z: clamp(v.z * 0.15, -1, 1) };
    const snow = surface.sampleSurface(r.position.x, z);
    r.position.y = Math.max(r.position.y, snow.height);
    updateSurface(r, snow);
    const entrySpeed = r.lastImpact?.kind === 'fence' ? r.lastImpact.speed : r.speed;
    if (tryAbsorbWipeout(r, entrySpeed)) {
      // The net has stopped the rider by now, so it throws them back along the piste.
      r.velocity = scale(unit(tangent({ x: -side * 0.25, y: 0, z: 1 }, snow.normal)), length(r.velocity));
      r.heading = unit(r.velocity);
      r.position.x = x - side * NET_CLEARANCE;
      const inside = surface.sampleSurface(r.position.x, z);
      r.position.y = r.mode === 'ground' ? inside.height : Math.max(r.position.y, inside.height);
      r.fenceStretch = null;
      updateSurface(r, inside);
      return;
    }
    changeMode(r, 'wipeout');
  }
}

/** Normal reaction per kg on y = H(x,z): n.y * (g + v' Hess(H) v). Zero or less throws the rider off the snow. */
function contactLoad(s: SurfaceSample, { x, z }: Vec3) {
  return s.normal.y * (G + s.hxx * x * x + 2 * s.hxz * x * z + s.hzz * z * z);
}

/** Will a crest throw the rider off the snow within `seconds`? Then a buffered jump waits for that lip. */
function lipAhead(r: RiderState, surface: SurfaceSampler, seconds: number) {
  for (let t = 2 * STEP; t <= seconds; t += 2 * STEP) {
    const { x, z } = add(r.position, r.velocity, t);
    if (contactLoad(surface.sampleSurface(x, z), r.velocity) <= 0) return true;
  }
  return false;
}

/** Guided flights over a bridge or an arch are aimed under the usual gravity. */
const airGravity = (r: RiderState) =>
  hasModifier(r, 'big_air') && !r.protectedLanding ? G * MODIFIER.bigAirGravity : G;

/** Ballistic look-ahead: will the rider be back on the snow within `seconds`? */
function landsWithin(r: RiderState, surface: SurfaceSampler, seconds: number) {
  const g = airGravity(r);
  for (let i = 1; i <= 4; i++) {
    const t = seconds * i / 4;
    const { x, y, z } = add(r.position, r.velocity, t);
    if (y - 0.5 * g * t * t <= surface.sampleSurface(x, z).height) return true;
  }
  return false;
}

function bendKnees(r: RiderState, clock: RiderClock) {
  const pull = KNEE_RATE ** 2 * (clock.squat - r.landingCompression);
  clock.kneeSpeed += (pull - 2 * KNEE_DAMPING * KNEE_RATE * clock.kneeSpeed) * STEP;
  r.landingCompression += clock.kneeSpeed * STEP;
}

/** Side force the snow gives an edge, as a share of the contact load. The disc's rim digs in as a drift is held. */
function edgeHold(r: RiderState, type: SnowType, drift: number) {
  const snow = SNOW[type];
  const { maxEdge } = GEAR_CONFIG[r.gear];
  const set = maxEdge ? r.edgeAngle / maxEdge : r.carveFlow;
  const past = clamp((drift - snow.slip) / snow.give, 0, 1);
  return (r.offPiste ? 0.64 : snow.grip) * (1 + snow.bite * set * set) * (1 + snow.fade * past);
}

/** A clean arc charges `carveFlow`. Letting the edge go, or rolling onto the other one, hands it back as speed. */
function carve(r: RiderState, type: SnowType, steer: number, clock: RiderClock) {
  const gear = GEAR_CONFIG[r.gear];
  const lean = gear.maxEdge ? r.edgeAngle / gear.maxEdge : steer;
  const side = Math.abs(lean) > 0.35 ? Math.sign(lean) : 0;
  if (r.brake > 0.2) clock.pump = r.carveFlow = 0;
  if (side && (side === clock.carveSide || !clock.carveSide)) {
    clock.carveSide = side;
    const drift = Math.abs(r.lateralSkid) / Math.max(r.speed, 1) / gear.cleanDrift;
    const clean = r.speed > 6 && drift < 1 && !r.offPiste;
    r.carveFlow = clean
      ? Math.min(1, r.carveFlow + STEP / CARVE_TIME * Math.abs(lean) * (1 - 0.6 * drift))
      : smooth(r.carveFlow, 0, 0.3);
    return;
  }
  clock.carveSide = side;
  if (r.carveFlow > 0.3) {
    r.carveBoost = r.carveFlow * gear.pump * SNOW[type].pump * (hasModifier(r, 'feather_turn') ? MODIFIER.featherPump : 1);
    clock.pump += r.carveBoost;
    r.carveSeq++;
  }
  r.carveFlow = 0;
}

const turnRate = (r: RiderState) => (hasModifier(r, 'feather_turn') ? MODIFIER.featherTurn : 1);

function steerRunners(r: RiderState, s: SurfaceSample, v: Vec3, speed: number) {
  if (r.gear === 'saucer') return;
  const gear = GEAR_CONFIG[r.gear];
  const n = s.normal, forward = downhill(n);
  const heading = unit(tangent(r.heading, n), forward);
  const yaw = Math.atan2(dot(heading, rightOf(forward, n)), dot(heading, forward));
  const edge = Math.sin(r.edgeAngle);
  const asymmetry = r.gear === 'snowboard' ? 1 + 0.055 * Math.sign(edge) : 1;
  const kappa = edge * asymmetry / gear.sidecutRadius;
  // The equipment follows its sidecut. Slip gradually pulls it back towards
  // the travel direction, while flat bases fall back down the slope.
  const slip = Math.atan2(dot(v, rightOf(heading, n)), Math.max(0.1, dot(v, heading)));
  // A hard heel drag pivots the sled around its nose, unloading the rear runners.
  const release = r.gear === 'sled'
    ? edge ** 2 * clamp((speed - 12) / 14 + (1 - SNOW[s.snowType].grip), 0, 1)
    : 0;
  const align = gear.slipAlign * (1 - release);
  const steering = speed * kappa * (1 + 0.6 * release) * turnRate(r);
  const yawTarget = yaw + STEP * (steering + align * slip - 1.65 * (1 - Math.abs(edge)) * yaw);
  const nextYaw = clamp(yawTarget, -1.32, 1.32);
  r.yawRate = (nextYaw - yaw) / STEP;
  r.heading = rotate(forward, n, nextYaw);
}

function groundMotion(r: RiderState, s: SurfaceSample, wind: Vec3, load: number, steer: number) {
  const gear = GEAR_CONFIG[r.gear], snow = SNOW[s.snowType];
  const n = s.normal;
  const v = tangent(r.velocity, n);
  steerRunners(r, s, v, length(v));
  const air = add(wind, v, -1);
  const drag = gear.drag + (gear.tuckDrag - gear.drag) * r.tuck;
  const force = add({ x: 0, y: -G, z: 0 }, air, drag * length(air));
  const free = add(v, tangent(force, n), STEP);
  const freeSpeed = length(free);
  const direction = unit(free, r.heading);
  const lateral = rightOf(direction, n);
  // Friction ellipse: braking consumes the same contact patch as steering.
  const grip = r.offPiste ? 0.64 : snow.grip;
  const brakeForce = load * gear.braking * grip * r.brake;
  const angle = Math.atan2(dot(r.heading, lateral), dot(r.heading, direction));
  const hold = edgeHold(r, s.snowType, r.gear === 'saucer' ? 0 : Math.abs(angle));
  const lateralLimit = load * gear.grip * hold * Math.sqrt(Math.max(0, 1 - r.brake ** 2));
  let turn: number;
  if (r.gear === 'saucer') {
    // The rider aims across the slide. Only a dragging foot can redirect momentum.
    const aim = smooth(angle, steer * 0.96, (steer * angle < 0 ? gear.switchTime : gear.edgeTime) / turnRate(r));
    r.heading = rotate(direction, n, aim);
    r.yawRate = (aim - angle) / STEP;
    turn = steer * lateralLimit * STEP / Math.max(freeSpeed, 5);
  } else {
    const limit = lateralLimit * STEP / Math.max(freeSpeed, 0.01);
    turn = clamp(angle, -limit, limit);
  }
  const travel = rotate(direction, n, turn);
  const skid = dot(travel, rightOf(r.heading, n));
  const friction = 'friction' in gear ? gear.friction[s.snowType] : snow.friction;
  const contactDrag = (r.offPiste ? 0.19 : friction) * load;
  const skidDrag = gear.skidDrag * Math.abs(skid) * freeSpeed;
  const losses = contactDrag + brakeForce + (r.gear === 'saucer' ? skidDrag * Math.abs(steer) : skidDrag);
  const finalSpeed = Math.max(0, freeSpeed - losses * STEP);
  r.velocity = scale(travel, finalSpeed);
  r.lateralSkid = skid * finalSpeed;
  r.position = add(r.position, r.velocity, STEP);
}

function spinSaucer(r: RiderState, s: SurfaceSample, next: SurfaceSample, steer: number) {
  // Signed slip and changes in cross-slope tilt twist the rim. A straight,
  // symmetric bump imparts no torque. Ice preserves angular momentum longer.
  const speed = length(r.velocity);
  const lateral = rightOf(unit(r.velocity, r.heading), s.normal);
  const bump = dot(next.normal, lateral) * speed;
  // At a patch boundary one side loses friction first. Bias toward the
  // loaded foot, or the downhill edge of the disc on a traverse.
  const enteringIce = s.snowType !== 'ice' && next.snowType === 'ice';
  const rim = Math.sign(steer || -r.lateralSkid || lateral.y || 1);
  const kick = enteringIce ? rim * Math.min(1.6, speed * 0.08) : 0;
  const foot = steer * Math.abs(steer) * Math.min(speed, 20);
  const torque = 0.38 * foot - 0.42 * r.lateralSkid;
  const damping = (s.snowType === 'ice' ? 0.72 : s.snowType === 'powder' ? 2.4 : 1.45) + 2 * r.brake;
  const rate = (r.saucerSpinRate ?? 0) * Math.exp(-damping * STEP) + torque * STEP + bump * 0.7 + kick;
  r.saucerSpinRate = clamp(rate, -12, 12);
  r.saucerSpinAngle = (r.saucerSpinAngle ?? 0) + r.saucerSpinRate * STEP;
}

function pickFlip(gear: GearType, steer: number, tuck: number): FlipKind {
  if (Math.abs(steer) > 0.25) return gear === 'ski' ? 'misty' : 'barrel';
  if (tuck > 0.5) return 'frontflip';
  return gear === 'sled' ? 'loop' : gear === 'saucer' ? 'corkscrew' : 'backflip';
}

function pickGrab(gear: GearType, steer: number, brake: number): GrabKind {
  if (gear === 'sled') return 'superman';
  if (gear === 'saucer') return 'hands_up';
  if (brake > 0.5) return 'tail';
  if (Math.abs(steer) > 0.25) return steer > 0 ? 'method' : 'indy';
  return gear === 'ski' ? 'mute' : 'indy';
}

function airMotion(
  r: RiderState,
  steer: number,
  input: RiderInput,
  grabHeld: boolean,
  flipTriggered: boolean,
  flipHeld: boolean,
  nearSnow: boolean,
  wind: Vec3,
) {
  r.airborneTime += STEP;
  if (flipTriggered && r.flipKind === 'none') {
    r.flipKind = pickFlip(r.gear, steer, input.tuck);
  }
  if (r.flipKind !== 'none') {
    // Tuck tightly on release to finish a seated flip even off a small hop.
    const tucked = (r.gear === 'sled' || r.gear === 'saucer') && !flipHeld && !grabHeld;
    const sign = r.flipKind === 'backflip' || r.flipKind === 'loop' ? -1 : 1;
    const rate = sign * (tucked ? SEATED_TUCK_RATE : r.flipKind === 'backflip' ? BACKFLIP_RATE : SKI_FLIP_RATE);
    const absFlip = Math.abs(r.flipAngle);
    const targetMultiple = Math.max(1, Math.round(absFlip / TWO_PI)) * TWO_PI;
    // Close to the snow, help square up any nearly-completed flip even if Space/Grab is still held.
    const assist = nearSnow ? FLIP_LAND_TOLERANCE : FLIP_ASSIST_WINDOW;
    const nearUpright = absFlip >= TWO_PI - assist && Math.abs(absFlip - targetMultiple) <= assist;
    if (nearUpright && (nearSnow || (!flipHeld && !grabHeld))) {
      r.flipAngle = smooth(r.flipAngle, sign * targetMultiple, 0.04);
    } else {
      r.flipAngle += rate * STEP;
    }
    r.flipCount = Math.floor((Math.abs(r.flipAngle) + 0.35) / TWO_PI);
  }
  if (r.airborneTime > 0.08) {
    r.isGrabbing = grabHeld;
    if (grabHeld) {
      // Space may still be down from takeoff, so the steering can pick the grab a moment later.
      if (r.airGrabTime < 0.2) r.grabKind = pickGrab(r.gear, steer, input.brake);
      r.airGrabTime += STEP;
    }
    const spinRate = r.flipKind === 'misty'
      ? SKI_FLIP_RATE
      // Pulling into a tuck spins faster, which is what makes a 1080 fit into a mega jump.
      : GEAR_CONFIG[r.gear].spinRate * (grabHeld ? 1.1 : 1) * (1 + 0.45 * r.tuck);
    r.airSpinAngle += steer * spinRate * STEP;
    // Settle onto the nearest half turn when releasing the stick or right before touchdown so spins stay fun.
    const halfTurn = Math.round(r.airSpinAngle / Math.PI) * Math.PI;
    const spinErr = Math.abs(r.airSpinAngle - halfTurn);
    if (Math.abs(steer) < 0.1 && spinErr < SPIN_ASSIST_WINDOW) {
      r.airSpinAngle = smooth(r.airSpinAngle, halfTurn, 0.06);
    } else if (nearSnow && Math.abs(steer) < 0.4 && spinErr < SPIN_ASSIST_WINDOW) {
      r.airSpinAngle = smooth(r.airSpinAngle, halfTurn, 0.09);
    }
  }
  const air = add(wind, r.velocity, -1);
  const force = add({ x: 0, y: -airGravity(r), z: 0 }, air, 0.0026 * length(air));
  r.position = add(add(r.position, r.velocity, STEP), force, 0.5 * STEP ** 2);
  r.velocity = add(r.velocity, force, STEP);
  const direction = unit({ ...r.velocity, y: 0 });
  const forward = unit({ ...r.heading, y: 0 });
  const up = { x: 0, y: 1, z: 0 };
  const error = Math.atan2(dot(direction, rightOf(forward, up)), dot(direction, forward));
  // Keep the travel heading independent of spins, including switch landings.
  r.yawRate = error * 0.95;
  r.heading = rotate(forward, up, r.yawRate * STEP);
  r.lateralSkid = 0;
}

function awardTrick(r: RiderState, halfSpins: number, landedFlips: number) {
  const grab = r.airGrabTime >= 0.22 && r.grabKind !== 'none' ? GRABS[r.grabKind] : null;
  if (!halfSpins && !grab && !landedFlips) return;

  const seated = r.gear === 'sled' || r.gear === 'saucer' ? GEAR_CONFIG[r.gear] : null;
  const spinPoints = halfSpins * 200 + (halfSpins >= 4 ? 100 : 0) + (halfSpins >= 6 ? 200 : 0);
  const grabPoints = grab ? (r.airGrabTime >= 0.55 ? grab.long : grab.short) : 0;
  const parts: string[] = [];
  let flipPoints = 0;
  if (landedFlips) {
    const basic = !seated && (r.flipKind === 'backflip' || r.flipKind === 'frontflip');
    flipPoints = basic ? 650 + (landedFlips - 1) * 850 : 750 + (landedFlips - 1) * 900;
    const names = FLIPS[r.gear][r.flipKind]!;
    parts.push(landedFlips > 3 ? `${names[0]} ×${landedFlips}` : names[landedFlips - 1]);
  }
  if (halfSpins) {
    const spin = `${halfSpins * 180}°`;
    if (seated && !landedFlips) parts.push(`${seated.spinName} ${spin}`);
    else parts.push(landedFlips || grab ? spin : `${spin} SPIN`);
  }
  if (grab) parts.push(parts.length && (seated || landedFlips) ? grab.combo : grab.solo);

  const total = flipPoints + spinPoints + grabPoints;
  // Round styled combos to the nearest ten (360° + short ski grab = 810).
  const combo = parts.length > 2 ? 1.5 : parts.length > 1 ? 1.25 : 1;
  r.lastTrickBonus = combo > 1 ? Math.round(total * combo / 10) * 10 : total;
  r.lastTrickText = `${parts.join(' + ')}${seated || landedFlips ? '!' : ''} +${r.lastTrickBonus}`;
  r.trickSeq++;
}

function land(r: RiderState, s: SurfaceSample, clock: RiderClock, rail = false) {
  const impact = Math.max(0, -dot(r.velocity, s.normal));
  const along = tangent(r.velocity, s.normal);
  const heading = unit(tangent(r.heading, s.normal), downhill(s.normal));
  const alignment = Math.acos(clamp(dot(unit(along, heading), heading), -1, 1));
  r.heading = heading;
  r.velocity = along;
  const spin = Math.abs(r.airSpinAngle);
  const halfSpins = Math.round(spin / Math.PI);
  // Arcade-friendly landing forgiveness: absorb up to ~73° of spin/yaw error with knee flexion + slide;
  // only a true 90° sideways slam or upside-down headplant triggers a wipeout.
  const badSpin = spin >= 0.78 && Math.abs(spin - halfSpins * Math.PI) > 1.28;
  const absFlip = Math.abs(r.flipAngle);
  const fullFlips = Math.round(absFlip / TWO_PI);
  const pitchErr = Math.abs(absFlip - fullFlips * TWO_PI);
  const badFlip = absFlip > 0.9 && pitchErr > FLIP_WIPEOUT_TOLERANCE;
  const landedFlips = r.flipKind !== 'none' && pitchErr <= FLIP_LAND_TOLERANCE ? fullFlips : 0;
  const badAngle = length(along) > 3 && alignment > 1.32;
  // Clean landings absorb high vertical impacts cleanly; only extreme flat slams (>= 12 m/s) crash.
  const impactLimit = alignment < 0.55 ? 11.7 : 10.8;
  const failed = badSpin || badFlip || impact > impactLimit || badAngle || (impact > 9.4 && alignment > 1.05);
  if (failed && !r.protectedLanding && r.protectTimer <= 0 && !r.kidsAssist && !tryAbsorbWipeout(r)) {
    changeMode(r, 'wipeout');
    r.compression = 1;
    return false;
  } else {
    r.flipCount = landedFlips;
    const tricks = r.trickSeq;
    const travel = unit(along, heading);
    const clean = !failed && alignment < 0.45 && pitchErr < 0.5 && Math.abs(spin - halfSpins * Math.PI) < 0.5;
    if (!failed) awardTrick(r, halfSpins, landedFlips);
    const stomp = clean && r.airborneTime >= STOMP_AIR_TIME;
    // Hops off rails, penguins and guided launches neither build a stomp streak nor break it.
    const ownAir = !rail && !r.protectedLanding && r.airborneTime >= PERFECT_AIR_TIME;
    const perfect = clean && ownAir;
    if (ownAir) r.stompStreak = perfect ? r.stompStreak + 1 : 0;
    r.lastStompPerfect = perfect;
    if (perfect) addBoostCharge(r, BOOST_CHARGE.stomp);
    if (r.trickSeq !== tricks) {
      if (clean) addBoostCharge(r, BOOST_CHARGE.trick);
      // A trick has a kick of its own, so the stomp only sets the least it can be.
      const kick = 2.5 + 2 * Math.min(1, r.lastTrickBonus / 1500);
      r.stompBoost = clean ? Math.max(perfect ? PERFECT_KICK : 0, kick) : 0;
      r.velocity = add(along, travel, r.stompBoost);
    } else if (perfect) {
      const kick = clamp(BOOST_SPEED_CAP - length(along), 0, PERFECT_KICK);
      // Out of big air it comes over a tenth of a second, while the knees are still sinking.
      if (stomp) {
        clock.kick = kick;
        clock.pump += Math.min(1.6, 0.8 * r.airborneTime);
      } else r.velocity = add(along, travel, kick);
    } else if (stomp) {
      clock.pump += Math.min(1.6, 0.8 * r.airborneTime);
    }
    r.lastLanding = {
      seq: ++clock.landingSeq, impact, airTime: r.airborneTime, stomp, rail,
      perfect, stompStreak: r.stompStreak, ...r.position,
    };
    changeMode(r, 'ground');
    r.compression = clamp(impact / 9 + alignment * 0.32, 0.1, 1);
    clock.kneeSpeed += r.compression * KNEE_KICK;
    // Knees and edges square a slightly crossed landing up with the line of travel instead of scrubbing it off.
    r.heading = unit(add(heading, travel, Math.max(0, 2.5 - 2 * alignment)), heading);
    r.lateralSkid = dot(along, rightOf(r.heading, s.normal));
    r.yawRate = 0;
    if (clean && r.saucerSpinRate) r.saucerSpinRate *= 0.3;
    return true;
  }
}

function megaPop(r: RiderState, s: SurfaceSample, surface: SurfaceSampler) {
  const { x, z } = r.position;
  const jump = surface.getMegaJumps?.().find(j => z > (j.zStart + j.zPeak) / 2 && z < j.zPeak + 4
    && Math.abs(x - s.centerX - j.xOffset) < j.width / 2);
  return jump && r.speed > 8 ? jump.pop : 0;
}

/** Fall protection: slide off a trunk or net towards the piste instead of crashing. */
function glanceOff(r: RiderState, normal: Vec3, centerX: number) {
  const before = length(r.velocity);
  const into = Math.min(0, dot(r.velocity, normal));
  r.velocity = add(r.velocity, normal, 1.5 - into);
  // Push toward piste centre on edges; for a dead-centre trunk keep sliding consistently past one side.
  const side = Math.abs(centerX - r.position.x) > 0.6
    ? Math.sign(centerX - r.position.x)
    : (Math.sign(r.velocity.x) || Math.sign(normal.x) || 1);
  r.velocity.x += 2 * side;
  // Only the short get-up shield may push the rider clear. Kids assist lasts, so leaning on a trunk must not add speed.
  if (r.protectTimer <= 0) r.velocity = scale(r.velocity, Math.min(1, Math.max(before, 4) / length(r.velocity)));
}

/** Northern Boost: lights on demand, or by itself for kids, and burns down only while on the snow. */
function burnBoost(r: RiderState, held: boolean, clock: RiderClock) {
  if (r.boostActive) {
    if (r.mode !== 'air') r.boostTimer = Math.max(0, r.boostTimer - STEP);
    r.boostActive = r.boostTimer > 0;
    return;
  }
  const auto = r.kidsAssist && r.boostCharge >= BOOST_AUTO_CHARGE && r.mode === 'ground';
  if (!auto && !(held && r.boostCharge >= BOOST_MIN_CHARGE)) return;
  r.boostActive = true;
  r.boostTimer = (1.6 + r.boostCharge * 1.1) * (hasModifier(r, 'turbo_charge') ? MODIFIER.turboBurn : 1);
  r.boostCharge = 0;
  clock.boostTarget = Math.min(BOOST_SPEED_CAP, r.speed + BOOST_GAIN);
}

/** Leans the player's steering towards the piste centre: a little under boost, firmly for a child near the edge. */
function assistSteer(r: RiderState, surface: SurfaceSampler, s: SurfaceSample, steer: number) {
  const straying = r.kidsAssist && r.distanceToCenter > s.trackHalfWidth * KIDS_LANE;
  if (!r.boostActive && !straying) return steer;
  // Judged half a second ahead, which follows the bends and does not weave.
  const { x, z } = add(r.position, r.velocity, 0.5);
  const off = clamp((surface.sampleSurface(x, z).centerX - x) / s.trackHalfWidth, -1, 1);
  if (straying) {
    const side = Math.sign(s.centerX - r.position.x);
    // Steering alone does nothing for a child who has nearly stopped in the deep snow.
    if (side * r.velocity.x < 4) r.velocity.x += side * 5 * STEP;
    if (side * steer < 0) steer *= 0.4;
  }
  return clamp(steer + off * (straying ? 0.9 : 0.35), -1, 1);
}

function touchFeature(r: RiderState, f: TrackFeature, lateral: number, s: SurfaceSample, clock: RiderClock) {
  const air = r.position.y - s.height;
  const dir = unit({ ...r.velocity, y: 0 });
  const report = (points: number, text: string | null, cleared = false) => {
    const event: TrackFeatureEvent = {
      seq: ++clock.featureSeq, featureId: f.id, kind: f.kind, cleared, points, text,
      x: f.x, y: f.y, z: f.z, dirX: dir.x, dirZ: dir.z, speed: r.speed,
    };
    r.lastFeature = event;
    clock.usedFeatures.add(f.id);
  };

  if (f.kind === 'turbo_gate') {
    if (lateral > f.radius || air > f.height) return;
    r.velocity = add(r.velocity, unit(r.velocity, r.heading), TURBO_BOOST);
    report(250, 'ТУРБО-ВОРОТА! +250');
  } else if (f.kind === 'slalom_gate') {
    // Brushing a flag counts too, the poles are flexible.
    if (lateral > f.radius + 1 || air > f.height) {
      clock.slalomStreak = 0;
      return;
    }
    const streak = ++clock.slalomStreak;
    const points = 150 + 50 * Math.min(streak - 1, 3);
    report(points, `СЛАЛОМ!${streak > 1 ? ` ×${streak}` : ''} +${points}`);
  } else if (f.kind === 'mogul') {
    if (lateral > f.radius || r.mode !== 'ground' || r.speed < 4) return;
    changeMode(r, 'air');
    r.velocity = add(r.velocity, s.normal, Math.min(2.4, 0.8 + r.speed * 0.1));
    clock.coyote = COYOTE_TIME;
  } else {
    const snowman = f.kind === 'snowman';
    if (air >= f.height) {
      if (lateral > f.radius + RADIUS + 0.5) return;
      if (snowman) report(300, 'ПРЫЖОК НАД СНЕГОВИКОМ! +300', true);
      else report(200, 'ПРЫЖОК ЧЕРЕЗ ЛЁД! +200', true);
    } else if (lateral <= f.radius + RADIUS) {
      report(0, snowman ? 'СНЕГОВИК ВДРЕБЕЗГИ!' : null);
      if (r.boostActive) {
        r.velocity = scale(r.velocity, 0.95);
      } else if (snowman || r.protectTimer > 0 || r.kidsAssist || tryAbsorbWipeout(r)) {
        r.velocity = scale(r.velocity, 0.72);
        r.compression = 0.9;
      } else {
        r.lastImpact = {
          seq: ++clock.impactSeq, kind: 'rock', obstacleId: f.id, x: f.x, y: f.y, z: f.z,
          dirX: dir.x, dirZ: dir.z, speed: r.speed,
        };
        r.velocity = scale(dir, -Math.min(2.4, r.speed * 0.12));
        changeMode(r, 'wipeout');
      }
    }
  }
}

function touchFeatures(r: RiderState, from: Vec3, surface: SurfaceSampler, clock: RiderClock) {
  for (const f of surface.getFeatures?.() ?? []) {
    if (Math.abs(f.z - r.position.z) > 8 || clock.usedFeatures.has(f.id)) continue;
    const sin = Math.sin(f.yaw), cos = Math.cos(f.yaw);
    // Obstacles are touched at their front face, gates in their plane.
    const front = f.kind === 'turbo_gate' || f.kind === 'slalom_gate' ? 0 : f.radius + RADIUS;
    const before = (from.x - f.x) * sin + (from.z - f.z) * cos + front;
    const after = (r.position.x - f.x) * sin + (r.position.z - f.z) * cos + front;
    if (before >= 0 || after < 0) continue;
    const at = add(from, add(r.position, from, -1), before / (before - after));
    const lateral = Math.abs((at.x - f.x) * cos - (at.z - f.z) * sin);
    touchFeature(r, f, lateral, surface.sampleSurface(r.position.x, r.position.z), clock);
    r.speed = length(r.velocity);
    if (r.mode === 'wipeout') return;
  }
}

function rideRail(r: RiderState, surface: SurfaceSampler, clock: RiderClock, steer: number) {
  const rails = surface.getRails?.();
  if (!rails?.length) return false;
  const { x, y, z } = r.position;
  const rail = rails.find(q => z >= q.zStart - APPROACH && z < q.zEnd && q.id !== clock.exitedRail);
  if (!rail || (!r.grinding && r.velocity.z < 2)) return false;
  const deck = railProfile(rail, z);
  const approach = z < rail.zStart;
  if (!r.grinding) {
    const gap = Math.abs(x - railX(rail, z));
    if (gap > (rail.style === 'box' ? 1.15 : 0.88)) return false;
    if (Math.abs(r.velocity.x - rail.dxDz * r.velocity.z) > r.velocity.z * 0.85) return false;
    if (r.mode === 'air') {
      const rate = r.velocity.y - deck.slope * r.velocity.z;
      if (approach || rate > 0 || y > deck.y + 0.06 || y < deck.y - 0.22) return false;
      if (!land(r, surface.sampleSurface(x, z), clock, true)) return true;
    } else if (!approach && z > rail.zStart + 0.45) return false;
    if (approach && clock.jumpBuffer > 0) return false;
    if (!approach) {
      r.grinding = true;
      r.railId = rail.id;
      r.grindDistance = r.grindTime = 0;
      clock.coyote = 0;
    }
  }

  const dir = unit({x: rail.dxDz, y: deck.slope, z: 1});
  const speed = Math.max(2, length(r.velocity) - (G * dir.y + 0.12) * STEP);
  const nextZ = Math.min(rail.zEnd, z + speed * dir.z * STEP);
  const nextX = railX(rail, nextZ) + (x - railX(rail, z)) * Math.exp(-19 * STEP);
  const next = railProfile(rail, nextZ);
  r.position = {x: nextX, y: next.y, z: nextZ};
  updateSurface(r, surface.sampleSurface(nextX, nextZ));
  r.surfaceNormal = unit({x: -rail.dxDz * next.slope, y: 1 + rail.dxDz ** 2, z: -next.slope});
  r.velocity = scale(dir, speed);
  r.heading = dir;
  r.speed = speed;
  r.maxSpeedReached = Math.max(r.maxSpeedReached, speed);
  r.yawRate = r.lateralSkid = 0;
  r.edgeAngle = smooth(r.edgeAngle, steer * 0.19, 0.09);
  if (approach) return true;

  if (r.gear === 'saucer') r.saucerSpinAngle = (r.saucerSpinAngle ?? 0) + STEP * (7 + steer * 3);
  r.grindTime = (r.grindTime ?? 0) + STEP;
  r.grindDistance = (r.grindDistance ?? 0) + (nextZ - z) / dir.z;
  r.railStyle = steer > 0.28 ? 'boardslide' : steer < -0.28 ? 'nosepress' : '50-50';
  r.grindTrickName = r.gear === 'sled' ? 'САНКИ-СЛАЙД' : r.gear === 'saucer' ? 'ЛЕДЯНКА-СПИН'
    : r.railStyle === 'boardslide' ? 'БОРДСЛАЙД' : r.railStyle === 'nosepress' ? 'НОУЗПРЕСС' : '50-50 ГРАЙНД';
  if (clock.jump || nextZ >= rail.zEnd) {
    clock.exitedRail = rail.id;
    r.lastTrickBonus = Math.round(r.grindDistance * 1.5) * 10 + (clock.jump ? 40 : 100);
    r.lastTrickText = r.grindTrickName + ' +' + r.lastTrickBonus + '!';
    r.trickSeq++;
    addBoostCharge(r, BOOST_CHARGE.rail);
    r.stompBoost = 0;
    if (clock.jump) r.jumpSeq++;
    clock.jumpBuffer = 0;
    changeMode(r, 'air');
    r.velocity = add(scale(dir, speed + 1.6), r.surfaceNormal, clock.jump ? 6.6 : 3.4);
    r.speed = length(r.velocity);
  }
  return true;
}

/** A glancing, protected hop. Preserve the player's line across the ice. */
export function bounceSkater(r: RiderState) {
  if (r.mode !== 'ground' || r.inLoop) return;
  changeMode(r, 'air');
  r.velocity = add(r.velocity, r.surfaceNormal, 4.4);
  r.speed = length(r.velocity);
  r.protectedLanding = true;
}

/** Ease into a guided line over the remaining runway, ending parallel to Z.
 * A jump already in progress settles progressively onto the snow. */
function guideTo(r: RiderState, surface: SurfaceSampler, end: number, targetX: number, speed: number) {
  const { x, y, z } = r.position;
  const dz = Math.max(0, Math.min(end - z, speed * STEP));
  const fraction = end <= z ? 1 : dz / (end - z);
  const nextX = targetX + (x - targetX) * (1 - fraction) ** 2;
  const snow = surface.sampleSurface(nextX, z + dz);
  const clearance = Math.max(0, y - surface.sampleSurface(x, z).height - STEP * 6);
  r.position = { x: nextX, y: snow.height + clearance * (1 - fraction), z: z + dz };
  updateSurface(r, snow);
  changeMode(r, 'ground');
  r.heading = unit({ x: nextX - x, y: r.position.y - y, z: dz });
  r.velocity = scale(r.heading, speed);
  r.speed = speed;
  r.maxSpeedReached = Math.max(r.maxSpeedReached, speed);
  r.edgeAngle = r.yawRate = r.lateralSkid = r.brake = 0;
  r.fenceStretch = null;
}

function rideLoop(r: RiderState, surface: SurfaceSampler, clock: RiderClock, loop: Loop) {
  const progress = r.loopProgress ?? 0;
  if (clock.jump && progress >= 0.35 && progress <= 0.68) r.loopBoosted = true;
  const speed = clamp(r.speed, 28, 38);
  const t = Math.min(1, progress + STEP * speed / (TWO_PI * loop.radius));
  const p = sampleLoop(surface, loop, t);
  r.loopAngle = p.angle;
  r.loopProgress = t;
  r.inLoop = t < 1;
  r.position = { x: p.x, y: p.y, z: p.z };
  r.heading = unit({ x: p.dx, y: p.dy, z: p.dz });
  r.surfaceNormal = unit({ x: 0, y: p.dz, z: -p.dy });
  r.distanceToCenter = Math.abs(p.x);
  // Progress stays at the entry station while the rider travels backwards overhead.
  if (!r.inLoop) {
    updateSurface(r, surface.sampleSurface(p.x, p.z));
    r.lastSafePos = { ...r.position };
    r.lastSafeHeading = { ...r.heading };
    r.lastTrickBonus = r.loopBoosted ? 500 : 250;
    r.lastTrickText = r.loopBoosted ? 'МЁРТВАЯ ПЕТЛЯ +500!' : 'ПЕТЛЯ 360° +250!';
    r.stompBoost = 0;
    r.trickSeq++;
    clock.completedLoop = loop.zEntry;
  }
  r.speed = speed + (!r.inLoop && r.loopBoosted ? 8 : 0);
  r.velocity = scale(r.heading, r.speed);
  r.maxSpeedReached = Math.max(r.maxSpeedReached, r.speed);
}

function rideTown(r: RiderState, surface: SurfaceSampler, clock: RiderClock, loop: Loop) {
  const { zEntry, shift } = loop;
  const { z } = r.position;
  if (r.inLoop) {
    rideLoop(r, surface, clock, loop);
    return true;
  }
  if (clock.completedLoop !== zEntry && z >= zEntry - 75 && z <= zEntry + 1) {
    const cx = surface.sampleSurface(0, zEntry).centerX;
    // Only engage loop rail auto-guide when the rider is inside the boulevard approach corridor;
    // riders steering wide into the flanking stone buttresses collide naturally instead of warping!
    if (Math.abs(r.position.x - cx) < 10.5) {
      guideTo(r, surface, zEntry, cx - shift / 2, smooth(Math.max(10, r.speed), 33, 0.85));
      if (r.position.z >= zEntry) {
        r.inLoop = true;
        r.loopProgress = r.loopAngle = 0;
        r.loopBoosted = false;
        r.speed = Math.max(28, r.speed);
        r.velocity = scale(r.heading, r.speed);
      }
      return true;
    }
  }

  for (const tower of surface.getClockTowers?.() ?? []) {
    const launchZ = tower.z - 22;
    if (z >= tower.z - 62 && z < launchZ) {
      const cx = surface.sampleSurface(0, launchZ).centerX;
      const targetSpeed = tower.kind === 'bridge' ? 30 : 29;
      guideTo(r, surface, launchZ, cx, smooth(Math.max(12, r.speed), targetSpeed, 0.55));
      if (r.position.z >= launchZ) {
        // Launch cleanly over the broken bridge / carriage cross-street or clockwork arch gap
        const landZ = tower.z + 20;
        const landX = surface.sampleSurface(0, landZ).centerX;
        const flightSpan = landZ - launchZ;
        const duration = flightSpan / Math.max(24, r.speed);
        const landY = surface.sampleSurface(landX, landZ).height;
        const rise = landY + 2.4 - r.position.y;
        const apexBoost = tower.kind === 'bridge' ? 2.4 : 2.0;
        changeMode(r, 'air');
        r.velocity = {
          x: (landX - r.position.x) / duration,
          y: rise / duration + (G * duration) / 2 + apexBoost,
          z: r.speed,
        };
        r.protectedLanding = true;
        r.lastTrickBonus = tower.kind === 'bridge' ? 300 : 250;
        r.lastTrickText = tower.kind === 'bridge' ? 'ПРЫЖОК ЧЕРЕЗ МОСТ +300!' : 'ЧАСОВАЯ АРКА +250!';
        r.stompBoost = 0;
        r.trickSeq++;
      }
      return true;
    }
  }
  return false;
}

function tick(r: RiderState, input: RiderInput, surface: SurfaceSampler, weather: WeatherState,
  clock: RiderClock) {
  bendKnees(r, clock);
  tickPowerUps(r);
  clock.squat = 0;
  const loop = surface.getLoops?.()[0];
  if (loop && r.mode !== 'wipeout' && r.mode !== 'recover' && rideTown(r, surface, clock, loop)) {
    clock.jumpBuffer = clock.pump = clock.kick = r.carveFlow = 0;
    return;
  }
  if (r.mode === 'wipeout') {
    clock.getUp ||= clock.jump || clock.recover;
    if (clock.getUp && r.modeTimer >= QUICK_UP_DELAY) {
      beginRecovery(r, surface, true);
    }
  } else {
    clock.getUp = false;
    if (clock.recover && r.mode !== 'recover') beginRecovery(r, surface, false);
  }
  r.modeTimer += STEP;
  if (r.mode === 'recover' || r.mode === 'wipeout') {
    clock.jumpBuffer = clock.pump = clock.kick = r.carveFlow = 0;
    advanceReset(r, surface);
    return;
  }
  clock.flipBuffer = r.mode === 'ground' && clock.jumpBuffer > 0 && (clock.flipBuffer || clock.flip);
  clock.jumpBuffer = clock.jump ? JUMP_BUFFER : Math.max(0, clock.jumpBuffer - STEP);
  r.protectTimer = Math.max(0, r.protectTimer - STEP);
  const from = r.position;
  const s = surface.sampleSurface(from.x, from.z);
  updateSurface(r, s);
  if (r.distanceToCenter > s.trackHalfWidth + 16) {
    beginRecovery(r, surface, false);
    return;
  }

  if (r.kidsAssist) {
    if (r.distanceToCenter < s.trackHalfWidth * KIDS_LANE || Math.abs(from.z - clock.strayZ) > 2) {
      clock.strayZ = from.z;
      clock.strayTime = 0;
    } else if ((clock.strayTime += STEP) > KIDS_RESCUE) {
      clock.strayTime = 0;
      beginRecovery(r, surface, false);
      return;
    }
  }
  burnBoost(r, input.boost ?? false, clock);
  const gear = GEAR_CONFIG[r.gear];
  const steer = assistSteer(r, surface, s, clamp(input.steer, -1, 1));
  r.brake = smooth(r.brake, clamp(input.brake, 0, 1), 0.1);
  r.tuck = smooth(r.tuck, clamp(input.tuck, 0, 1) * (1 - r.brake), 0.18);
  const edgeTime = (steer * r.edgeAngle < 0 ? gear.switchTime : gear.edgeTime) / turnRate(r);
  r.edgeAngle = smooth(r.edgeAngle, steer * gear.maxEdge, edgeTime);
  r.compression = smooth(r.compression, 0, 0.26);

  if (rideRail(r, surface, clock, steer)) return;
  const airLift = hasModifier(r, 'big_air') ? MODIFIER.bigAirLift : 1;
  let tookOffThisTick = false;
  if (r.mode === 'ground') {
    const load = contactLoad(s, r.velocity);
    const jump = clock.jumpBuffer > 0 && (load <= 0 || !lipAhead(r, surface, clock.jumpBuffer));
    if (jump || load <= 0) {
      changeMode(r, 'air');
      const lift = ((jump ? gear.jumpVelocity : 0) + megaPop(r, s, surface)) * airLift;
      r.velocity = add(tangent(r.velocity, s.normal), s.normal, lift);
      clock.coyote = jump ? 0 : COYOTE_TIME;
      clock.jumpBuffer = 0;
      if (jump) r.jumpSeq++;
      tookOffThisTick = true;
    } else {
      groundMotion(r, s, weather.wind, load, steer);
      carve(r, s.snowType, steer, clock);
      const push = Math.min(clock.pump, PUMP_RATE * STEP);
      const kick = Math.min(clock.kick, PERFECT_KICK_RATE * STEP);
      clock.pump -= push;
      clock.kick -= kick;
      const thrust = r.boostActive
        ? clamp(clock.boostTarget - length(r.velocity), 0, BOOST_RATE * STEP) * (1 - r.brake) : 0;
      r.velocity = add(r.velocity, unit(r.velocity, r.heading), push + kick + thrust);
      // Dips and landing slopes press the rider into a squat.
      clock.squat = clamp((load / G - 1) * 0.25, 0, 0.4);
    }
  }
  if (r.mode === 'air') {
    const pressed = clock.jump && !tookOffThisTick;
    const latePop = pressed && clock.coyote > 0;
    if (latePop) {
      r.velocity = add(r.velocity, s.normal, gear.jumpVelocity * airLift);
      clock.coyote = 0;
      r.jumpSeq++;
    }
    clock.coyote = Math.max(0, clock.coyote - STEP);
    // A press just above the snow is meant for the next hop, a flip started there could only end in a crash.
    // The buffer outlasts the look-ahead a little, so a press at its very edge still fires.
    const early = pressed && !latePop && landsWithin(r, surface, JUMP_BUFFER);
    if (pressed) clock.jumpBuffer = early ? JUMP_BUFFER + 4 * STEP : 0;
    const flipTriggered = tookOffThisTick ? clock.flipBuffer
      : !latePop && !early && (clock.flip || (clock.jump && r.airborneTime > 0.08));
    const nearSnow = r.flipKind !== 'none' && landsWithin(r, surface, 0.2);
    airMotion(r, steer, input, input.grabHeld ?? false, flipTriggered, input.flipPressed ?? false, nearSnow, weather.wind);
  }

  let next = surface.sampleSurface(r.position.x, r.position.z);
  const net = fenceAt(r.position, next, surface);
  if (net && net.amount === MAX_STRETCH) {
    r.position.x = net.x + net.side * (MAX_STRETCH - NET_CLEARANCE);
    next = surface.sampleSurface(r.position.x, r.position.z);
    net.y = next.height;
  }
  updateSurface(r, next);
  r.inTunnel = isInTunnel(surface, r.position.z);
  if (r.inTunnel) {
    // Solid physical tunnel wall boundary (safely inside the visual arch wall at trackHalfWidth + 2.3)
    const wallLimit = next.trackHalfWidth + 1.55;
    const dxCenter = r.position.x - next.centerX;
    if (Math.abs(dxCenter) > wallLimit) {
      const side = dxCenter >= 0 ? 1 : -1;
      r.position.x = next.centerX + side * wallLimit;
      if (side * r.velocity.x > 0) {
        r.velocity.x = -side * Math.min(3.5, Math.abs(r.velocity.x) * 0.35);
      }
      r.velocity.z *= 0.88;
      if (side * r.heading.x > 0) {
        r.heading = unit({ x: -side * 0.14, y: r.heading.y, z: Math.max(0.25, r.heading.z) });
      }
      next = surface.sampleSurface(r.position.x, r.position.z);
      r.position.y = Math.max(r.position.y, next.height);
      updateSurface(r, next);
    }
  }
  const landing = r.mode === 'air' && r.position.y <= next.height && dot(r.velocity, next.normal) <= 0;
  if (r.mode === 'ground' || landing) r.position.y = next.height;
  if (r.mode === 'ground') {
    if (r.gear === 'saucer') spinSaucer(r, s, next, steer);
    r.velocity = scale(unit(tangent(r.velocity, next.normal)), length(r.velocity));
    r.heading = unit(tangent(r.heading, next.normal), downhill(next.normal));
  }

  const hit = sweep(from, r.position, surface, r.velocity);
  if (!net || hit) r.fenceStretch = null;
  if (landing && !hit && !net) land(r, next, clock);
  r.speed = length(r.velocity);
  r.maxSpeedReached = Math.max(r.maxSpeedReached, r.speed);
  if (hit) {
    const { obs, position, normal, dirX, dirZ, impactSpeed } = hit;
    r.position = position;
    const snow = surface.sampleSurface(position.x, position.z);
    r.position.y = Math.max(position.y, snow.height);
    updateSurface(r, snow);
    // At speed under boost a brush with a trunk only knocks the rider aside, a square hit still counts.
    const brushed = r.boostActive && -dot(r.velocity, normal) < 0.45 * impactSpeed;
    const shielded = r.protectTimer > 0 || r.kidsAssist || brushed;
    // A shielded rider may lean on a trunk for many ticks; report only real knocks.
    if (!shielded || dot(r.velocity, normal) < -2) r.lastImpact = {
      seq: ++clock.impactSeq, kind: obs.kind, obstacleId: obs.id, x: obs.x, y: obs.y, z: obs.z,
      dirX, dirZ, speed: impactSpeed,
    };
    if (shielded) {
      if (r.kidsAssist && dot(r.velocity, normal) < -2) r.velocity = scale(r.velocity, 0.8);
      glanceOff(r, normal, snow.centerX);
      separateFromNeighbors(r, surface);
      const after = surface.sampleSurface(r.position.x, r.position.z);
      r.position.y = Math.max(r.position.y, after.height);
      updateSurface(r, after);
    } else if (tryAbsorbWipeout(r, impactSpeed)) {
      slipPast(r, obs, snow.centerX);
      separateFromNeighbors(r, surface);
      const beside = surface.sampleSurface(r.position.x, r.position.z);
      r.position.y = r.mode === 'ground' ? beside.height : Math.max(r.position.y, beside.height);
      updateSurface(r, beside);
    } else {
      r.velocity = scale(normal, Math.min(2.4, impactSpeed * 0.12));
      changeMode(r, 'wipeout');
    }
  } else if (net && (r.protectTimer > 0 || r.kidsAssist)) {
    if (landing) changeMode(r, 'ground');
    r.fenceStretch = null;
    r.position.x = net.x - net.side * NET_CLEARANCE;
    glanceOff(r, { x: -net.side, y: 0, z: 0 }, next.centerX);
  } else if (net) {
    if (landing) changeMode(r, 'ground');
    catchFence(r, net, clock, surface);
  } else if (r.position.z >= surface.getTrackLength()) {
    r.finished = true;
    r.progress = 1;
  } else if (r.distanceToCenter > next.trackHalfWidth + 16) {
    beginRecovery(r, surface, false);
  } else if (r.mode === 'ground' && r.distanceToCenter < next.trackHalfWidth * 0.45
    && r.position.z >= r.lastSafePos.z + 4) {
    const clear = surface.getObstaclesNear(r.position.z + 10, 14)
      .every(o => Math.abs(o.x - r.position.x) > o.radius + 2.0);
    if (clear) {
      r.lastSafePos = { ...r.position };
      r.lastSafeHeading = trackDownhill(surface, r.position.z, next.normal);
    }
  }
  if (hit || net) r.speed = length(r.velocity);
  if (r.mode === 'ground' || r.mode === 'air') touchFeatures(r, from, surface, clock);
}

// Preserve sub-tick time and button edges for render loops running above 120 Hz.
const clocks = new WeakMap<RiderState, RiderClock>();

export function stepRiderPhysics(state: RiderState, input: RiderInput, surface: SurfaceSampler,
  weather: WeatherState, dt: number): RiderState {
  if (state.finished || !Number.isFinite(dt) || dt <= 0) return state;
  let clock = clocks.get(state);
  if (!clock) {
    clock = {
      time: 0, jump: false, flip: false, recover: false, impactSeq: state.lastImpact?.seq ?? 0,
      catchTime: 0, peakStretch: 0, coyote: 0, jumpBuffer: 0, flipBuffer: false, getUp: false,
      kneeSpeed: 0, squat: 0, carveSide: 0, pump: 0, kick: 0, boostTarget: 0, strayZ: 0, strayTime: 0,
      landingSeq: state.lastLanding?.seq ?? 0,
      featureSeq: state.lastFeature?.seq ?? 0, usedFeatures: new Set(), slalomStreak: 0,
    };
    clocks.set(state, clock);
  }
  clock.time += dt;
  clock.jump ||= input.jumpPressed;
  clock.flip ||= input.flipPressed ?? false;
  clock.recover ||= input.recoverPressed;
  if (clock.time + 1e-12 < STEP) return state;
  while (clock.time + 1e-12 >= STEP && !state.finished) {
    tick(state, input, surface, weather, clock);
    clock.time -= STEP;
    clock.jump = clock.flip = clock.recover = false;
  }
  state.upcomingHazard = lookAhead(surface, state.position.z);
  return state;
}
