import * as THREE from 'three';
import type {
  DuelLiveSnapshot,
  DuelRivalResult,
  GearType,
  GiftItem,
  RiderState,
  SurfaceSampler,
  TrackDefinition,
  Vec3,
} from '../core/Contracts';
import { FriendlyGrinchRig } from '../world/FriendlyGrinch';

const ALL_GEARS: readonly GearType[] = ['ski', 'snowboard', 'sled', 'saucer'];

/** Always pick a fresh random gear for Grinch at the start of every Duel run. */
export function pickRandomDuelGear(rng: () => number = Math.random): GearType {
  const idx = Math.min(ALL_GEARS.length - 1, Math.floor(Math.max(0, rng()) * ALL_GEARS.length));
  return ALL_GEARS[idx]!;
}

const GEAR_PROFILE: Record<
  GearType,
  { cruiseSpeed: number; maxSpeed: number; carveAgility: number; trickChance: number }
> = {
  ski: { cruiseSpeed: 23.2, maxSpeed: 31.8, carveAgility: 4.8, trickChance: 0.72 },
  snowboard: { cruiseSpeed: 22.8, maxSpeed: 31.2, carveAgility: 5.2, trickChance: 0.85 },
  sled: { cruiseSpeed: 24.1, maxSpeed: 33.2, carveAgility: 3.9, trickChance: 0.58 },
  saucer: { cruiseSpeed: 22.4, maxSpeed: 30.8, carveAgility: 4.5, trickChance: 0.78 },
};

const DUEL_BOOST_SPEED = 3.5;
const DUEL_BOOST_SECONDS = 1.8;
const DUEL_BOOST_PAUSE = 8;

export interface DuelSimState {
  gear: GearType;
  position: Vec3;
  surfaceNormal: Vec3;
  boardClearanceY: number;
  velocity: Vec3;
  speed: number;
  yaw: number;
  bank: number;
  airHeight: number;
  airVelY: number;
  airborne: boolean;
  spinAngle: number;
  progress: number;
  elapsedSeconds: number;
  finished: boolean;
  finishTimeSeconds: number | null;
  score: number;
  giftsCollected: number;
  totalGifts: number;
  maxSpeedKmh: number;
  tricksCount: number;
  wipeouts: number;
  /** Smoothed player speed (m/s) used to anchor Grinch's pace naturally for both casual & pro players. */
  smoothedPlayerSpeed: number;
  /** Symmetric race-day form bias so Grinch wins ~50% of competitive duels. */
  raceForm: number;
  /** 1 when Grinch rolls a pro-sprint duel, -1 when he rolls a slightly looser duel. */
  sprintTier: -1 | 1;
  laneTargetOffset: number;
  laneTimer: number;
  stumbleTimer: number;
  stumbleCooldown: number;
  jumpBoostCooldown: number;
  /** Seconds of Грумм's own Northern Boost left, and seconds before he can light the next one */
  boostTimer: number;
  boostCooldown: number;
  seenJumpIndices: Set<number>;
  collectedGiftIds: Set<string>;
}

interface GearFootprint {
  halfLen: number;
  halfWidth: number;
  baseBottomOffset: number;
}

const DUEL_GEAR_FOOTPRINT: Record<GearType, GearFootprint> = {
  snowboard: { halfLen: 0.88, halfWidth: 0.24, baseBottomOffset: 0.015 },
  ski: { halfLen: 1.05, halfWidth: 0.26, baseBottomOffset: 0.01 },
  sled: { halfLen: 0.90, halfWidth: 0.38, baseBottomOffset: 0.03 },
  saucer: { halfLen: 0.68, halfWidth: 0.68, baseBottomOffset: 0.02 },
};

const GEAR_SNOW_MARGIN = 0.02;

function normalizeVec3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-6) return { x: 0, y: 1, z: 0 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function crossVec3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function dotVec3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function buildGearBasis(upIn: Vec3, yaw: number, bank: number): { right: Vec3; up: Vec3; forward: Vec3 } {
  const upBase = normalizeVec3(upIn);
  const sinY = Math.sin(yaw);
  const cosY = Math.cos(yaw);
  const heading = { x: sinY, y: 0, z: cosY };
  // Project desired horizontal heading onto the slope plane perpendicular to upBase.
  const hDotU = dotVec3(heading, upBase);
  const fwdProj = {
    x: heading.x - upBase.x * hDotU,
    y: heading.y - upBase.y * hDotU,
    z: heading.z - upBase.z * hDotU,
  };
  const forward = Math.hypot(fwdProj.x, fwdProj.y, fwdProj.z) > 1e-5
    ? normalizeVec3(fwdProj)
    : { x: sinY, y: 0, z: cosY };
  // Right-handed basis: cross(up, forward) = right (matches (0,1,0) x (0,0,1) = (1,0,0)).
  const rightBase = normalizeVec3(crossVec3(upBase, forward));
  if (Math.abs(bank) < 1e-6) {
    return { right: rightBase, up: upBase, forward };
  }
  const cosB = Math.cos(bank);
  const sinB = Math.sin(bank);
  // Rotate right & up around local +Z (forward): Rz(bank) maps X->X cos + Y sin, Y->-X sin + Y cos.
  const right = normalizeVec3({
    x: rightBase.x * cosB + upBase.x * sinB,
    y: rightBase.y * cosB + upBase.y * sinB,
    z: rightBase.z * cosB + upBase.z * sinB,
  });
  const up = normalizeVec3({
    x: -rightBase.x * sinB + upBase.x * cosB,
    y: -rightBase.y * sinB + upBase.y * cosB,
    z: -rightBase.z * sinB + upBase.z * cosB,
  });
  return { right, up, forward };
}

/**
 * Computes the slope-aligned terrain normal and minimum vertical lift required so all
 * four corners of Grumm's gear base ride strictly on top of the snow (never clipping on
 * steep drops, concave transitions, cross-slopes, or hard carving banks).
 */
export function computeDuelGearPlacement(
  pos: Vec3,
  yaw: number,
  bank: number,
  gear: GearType,
  surface: SurfaceSampler,
): { surfaceNormal: Vec3; boardClearanceY: number } {
  const fp = DUEL_GEAR_FOOTPRINT[gear];
  const sinY = Math.sin(yaw);
  const cosY = Math.cos(yaw);

  const center = surface.sampleSurface(pos.x, pos.z);
  const frontX = pos.x + sinY * fp.halfLen;
  const frontZ = pos.z + cosY * fp.halfLen;
  const backX = pos.x - sinY * fp.halfLen;
  const backZ = pos.z - cosY * fp.halfLen;
  const rightX = pos.x + cosY * fp.halfWidth;
  const rightZ = pos.z - sinY * fp.halfWidth;
  const leftX = pos.x - cosY * fp.halfWidth;
  const leftZ = pos.z + sinY * fp.halfWidth;

  const front = surface.sampleSurface(frontX, frontZ);
  const back = surface.sampleSurface(backX, backZ);
  const right = surface.sampleSurface(rightX, rightZ);
  const left = surface.sampleSurface(leftX, leftZ);

  const tanFwd: Vec3 = { x: frontX - backX, y: front.height - back.height, z: frontZ - backZ };
  const tanRight: Vec3 = { x: rightX - leftX, y: right.height - left.height, z: rightZ - leftZ };
  // cross(forward, right) points upward (+Z x +X = +Y)
  let rawNormal = normalizeVec3(crossVec3(tanFwd, tanRight));
  if (rawNormal.y < 0) {
    rawNormal = { x: -rawNormal.x, y: -rawNormal.y, z: -rawNormal.z };
  }
  // Blend with exact center normal to keep small ripples smooth and responsive
  const surfaceNormal = normalizeVec3({
    x: rawNormal.x * 0.72 + center.normal.x * 0.28,
    y: rawNormal.y * 0.72 + center.normal.y * 0.28,
    z: rawNormal.z * 0.72 + center.normal.z * 0.28,
  });

  const basis = buildGearBasis(surfaceNormal, yaw, bank);
  let boardClearanceY = GEAR_SNOW_MARGIN;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const lx = sx * fp.halfWidth;
      const ly = fp.baseBottomOffset;
      const lz = sz * fp.halfLen;
      const wx = pos.x + basis.right.x * lx + basis.up.x * ly + basis.forward.x * lz;
      const wy = pos.y + basis.right.y * lx + basis.up.y * ly + basis.forward.y * lz;
      const wz = pos.z + basis.right.z * lx + basis.up.z * ly + basis.forward.z * lz;
      const groundH = surface.sampleSurface(wx, wz).height;
      const deficit = groundH + GEAR_SNOW_MARGIN - wy;
      if (deficit > boardClearanceY) {
        boardClearanceY = deficit;
      }
    }
  }

  return { surfaceNormal, boardClearanceY: Math.max(0, boardClearanceY) };
}

/**
 * Samples the signed vertical clearance (worldY - snowHeight) of all 4 corners of Grumm's
 * gear base in world space for automated non-clipping verification tests.
 */
export function sampleDuelGearCornerClearances(
  state: Pick<DuelSimState, 'position' | 'surfaceNormal' | 'boardClearanceY' | 'yaw' | 'bank' | 'gear' | 'airborne'>,
  surface: SurfaceSampler,
): number[] {
  const fp = DUEL_GEAR_FOOTPRINT[state.gear];
  const up = state.airborne ? { x: 0, y: 1, z: 0 } : state.surfaceNormal;
  const basis = buildGearBasis(up, state.yaw, state.bank);
  const rootY = state.position.y + (state.airborne ? 0 : state.boardClearanceY);
  const out: number[] = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const lx = sx * fp.halfWidth;
      const ly = fp.baseBottomOffset;
      const lz = sz * fp.halfLen;
      const wx = state.position.x + basis.right.x * lx + basis.up.x * ly + basis.forward.x * lz;
      const wy = rootY + basis.right.y * lx + basis.up.y * ly + basis.forward.y * lz;
      const wz = state.position.z + basis.right.z * lx + basis.up.z * ly + basis.forward.z * lz;
      out.push(wy - surface.sampleSurface(wx, wz).height);
    }
  }
  return out;
}

/**
 * Create an initial pure simulation state for Grinch at the start gate beside Rudolf.
 * `rng` is injectable so automated tests can verify exact ~50% win-rate balance deterministically.
 */
export function createDuelRivalState(
  track: TrackDefinition,
  surface: SurfaceSampler,
  totalGifts: number,
  rng: () => number = Math.random,
  forcedGear?: GearType,
): DuelSimState {
  const gear = forcedGear ?? pickRandomDuelGear(rng);
  const startZ = 2.0;
  const startSample = surface.sampleSurface(0, startZ);
  // Start cleanly side-by-side to Rudolf's right (+2.8m offset inside start lane)
  const startX = startSample.centerX + 2.8;
  const ground = surface.sampleSurface(startX, startZ);

  // Symmetric 50/50 race-day form: half the races Grinch is locked-in (+form), half playful (-form).
  // Combined with gentle elastic pacing and finish-line sprint, this yields ~50% Grinch wins
  // against typical players while still rewarding clean player skiing, tucking, and tricks.
  const sprintTier: -1 | 1 = rng() < 0.5 ? 1 : -1;
  const magnitude = 0.032 + rng() * 0.036; // 3.2% .. 6.8% edge either way
  const raceForm = sprintTier * magnitude;

  const startPos = { x: startX, y: ground.height, z: startZ };
  const placement = computeDuelGearPlacement(startPos, 0, 0, gear, surface);

  return {
    gear,
    position: startPos,
    surfaceNormal: placement.surfaceNormal,
    boardClearanceY: placement.boardClearanceY,
    velocity: { x: 0, y: 0, z: 0 },
    speed: 0,
    yaw: 0,
    bank: 0,
    airHeight: 0,
    airVelY: 0,
    airborne: false,
    spinAngle: 0,
    progress: 0,
    elapsedSeconds: 0,
    finished: false,
    finishTimeSeconds: null,
    score: 0,
    giftsCollected: 0,
    totalGifts,
    maxSpeedKmh: 0,
    tricksCount: 0,
    wipeouts: 0,
    smoothedPlayerSpeed: 17.5,
    raceForm,
    sprintTier,
    laneTargetOffset: 2.2,
    laneTimer: 1.5,
    stumbleTimer: 0,
    stumbleCooldown: 6.0 + rng() * 5.0,
    jumpBoostCooldown: 0,
    boostTimer: 0,
    boostCooldown: 5,
    seenJumpIndices: new Set<number>(),
    collectedGiftIds: new Set<string>(),
  };
}

/**
 * Pure simulation step for Grinch during a Duel.
 * Follows the real track spline, dodges obstacles, targets nearby gifts, launches over track jumps
 * with tricks, and uses smooth elastic pacing that tapers in the final sprint for fair ~50% outcomes.
 */
export function stepDuelRival(
  state: DuelSimState,
  dt: number,
  track: TrackDefinition,
  surface: SurfaceSampler,
  gifts: readonly GiftItem[],
  rudolf: Pick<RiderState, 'position' | 'speed' | 'progress' | 'finished' | 'wipeoutCount' | 'mode'>
    & Partial<Pick<RiderState, 'boostActive'>>,
  rng: () => number = Math.random,
): { justFinished: boolean; justLandedTrick: boolean; justCollectedGift: boolean } {
  const safeDt = Math.min(Math.max(dt, 0.001), 0.05);
  let justFinished = false;
  let justLandedTrick = false;
  let justCollectedGift = false;

  state.elapsedSeconds += safeDt;
  if (state.jumpBoostCooldown > 0) state.jumpBoostCooldown = Math.max(0, state.jumpBoostCooldown - safeDt);

  const trackLen = Math.max(100, surface.getTrackLength());
  const sample = surface.sampleSurface(state.position.x, state.position.z);
  const aheadSample = surface.sampleSurface(state.position.x, Math.min(trackLen, state.position.z + 18));
  const slopeDrop = Math.max(0.05, (sample.height - aheadSample.height) / 18);

  // Already crossed the finish line: glide gently to a celebratory stop inside the finish plaza
  if (state.finished) {
    const targetZ = trackLen + 10.2;
    const targetX = surface.sampleSurface(0, trackLen).centerX + 3.1;
    state.position.x += (targetX - state.position.x) * Math.min(1, safeDt * 2.4);
    state.position.z += (targetZ - state.position.z) * Math.min(1, safeDt * 1.9);
    const g = surface.sampleSurface(state.position.x, state.position.z);
    state.position.y = g.height;
    state.speed *= Math.max(0, 1 - safeDt * 3.0);
    state.bank *= Math.max(0, 1 - safeDt * 5.0);
    state.airHeight = 0;
    state.airborne = false;
    const finishPlacement = computeDuelGearPlacement(state.position, state.yaw, state.bank, state.gear, surface);
    state.surfaceNormal = finishPlacement.surfaceNormal;
    state.boardClearanceY = finishPlacement.boardClearanceY;
    return { justFinished: false, justLandedTrick: false, justCollectedGift: false };
  }

  // Handle brief comical stumble (only rare, realistic mistakes)
  if (state.stumbleTimer > 0) {
    state.stumbleTimer = Math.max(0, state.stumbleTimer - safeDt);
  }
  state.stumbleCooldown = Math.max(0, state.stumbleCooldown - safeDt);

  // 1. Target longitudinal speed anchored smoothly to Rudolf's real pace so duels stay close & fair
  //    for BOTH fast (~23 m/s) AND casual (~16 m/s) players — Grinch never bolts 200m ahead!
  const profile = GEAR_PROFILE[state.gear];
  const slopeFactor = 0.82 + Math.min(0.32, Math.max(-0.12, (slopeDrop - 0.14) * 0.85));
  const snowMult = sample.snowType === 'ice' ? 1.05 : sample.snowType === 'powder' ? 0.94 : 1.0;

  const progress = Math.min(1, Math.max(0, state.position.z / trackLen));
  const gapToRudolf = rudolf.position.z - state.position.z; // >0 if Rudolf ahead, <0 if Grinch ahead
  const playerRecovering = rudolf.mode === 'wipeout' || rudolf.mode === 'recover';
  const rudolfInstSpeed = playerRecovering ? Math.max(5.5, rudolf.speed * 0.55) : Math.max(8.5, rudolf.speed);
  state.smoothedPlayerSpeed += (rudolfInstSpeed - state.smoothedPlayerSpeed) * Math.min(1, safeDt * 1.4);

  const terrainRef = profile.cruiseSpeed * slopeFactor * snowMult;
  const basePace = (state.smoothedPlayerSpeed * 0.85 + terrainRef * 0.15) * (1 + state.raceForm * 0.9);

  // Mid-race elastic band keeps Grinch in exciting visual range (~16–30m) and tapers in the final 16%
  const sprintFade = progress > 0.84 ? Math.max(0.18, 1 - ((progress - 0.84) / 0.16) * 0.82) : 1.0;
  let elasticDelta = 0;
  if (gapToRudolf < -14) {
    // Lead cap: smoothly ease off whenever Grinch pulls well ahead so he never bolts away
    elasticDelta = Math.max(-8.0, (gapToRudolf + 14) * 0.22 * sprintFade);
  } else if (gapToRudolf > 6) {
    // Catch-up when Rudolf pulls ahead
    elasticDelta = Math.min(5.6, (gapToRudolf - 6) * 0.20 * sprintFade);
  }

  // Final sprint kick reflects Grinch's symmetric raceForm (~50% wins across both fast & casual riders)
  const sprintKick = progress > 0.78 ? state.raceForm * 36 : state.raceForm * 16;

  let desiredSpeed = basePace + elasticDelta + sprintKick;
  if (state.stumbleTimer > 0) {
    desiredSpeed *= 0.68;
  }
  // Answers the player's Northern Boost, or a long trail, with a short burst of his own.
  state.boostTimer = Math.max(0, state.boostTimer - safeDt);
  state.boostCooldown = Math.max(0, state.boostCooldown - safeDt);
  if (state.boostCooldown <= 0 && gapToRudolf > (rudolf.boostActive ? 2 : 30)) {
    state.boostTimer = DUEL_BOOST_SECONDS;
    state.boostCooldown = DUEL_BOOST_PAUSE;
  }
  const burst = state.boostTimer > 0 ? DUEL_BOOST_SPEED : 0;
  desiredSpeed += burst;
  const minFloor = gapToRudolf < -16 ? Math.max(7.5, state.smoothedPlayerSpeed * 0.72) : 9.8;
  desiredSpeed = Math.max(minFloor, Math.min(profile.maxSpeed * 1.04 + burst, desiredSpeed));

  const accelRate = state.speed < 8 ? 5.2 : 2.8;
  state.speed += (desiredSpeed - state.speed) * Math.min(1, safeDt * accelRate);
  const speedKmh = state.speed * 3.6;
  if (speedKmh > state.maxSpeedKmh) state.maxSpeedKmh = speedKmh;

  // 2. Lateral steering: follow centerline + seek nearby gifts + dodge obstacles & avoid overlapping Rudolf
  state.laneTimer -= safeDt;
  if (state.laneTimer <= 0) {
    state.laneTimer = 1.6 + rng() * 1.8;
    const maxOffset = Math.max(2.0, sample.trackHalfWidth * 0.52);
    state.laneTargetOffset = (rng() * 2 - 1) * maxOffset;
  }

  let targetX = aheadSample.centerX + state.laneTargetOffset;

  // Look ahead for a juicy uncollected gift within comfortable carving reach
  let bestGiftScore = Infinity;
  for (let i = 0; i < gifts.length; i++) {
    const gift = gifts[i]!;
    if (state.collectedGiftIds.has(gift.id)) continue;
    const dz = gift.z - state.position.z;
    if (dz < 4 || dz > 38) continue;
    const dx = Math.abs(gift.x - state.position.x);
    if (dx > sample.trackHalfWidth * 0.72) continue;
    const metric = dz + dx * 2.2 - (gift.golden ? 10 : 0);
    if (metric < bestGiftScore) {
      bestGiftScore = metric;
      targetX = gift.x;
    }
  }

  // Dodge obstacles cleanly ahead
  const nearbyObs = surface.getObstaclesNear(state.position.z + 10, 14);
  for (let i = 0; i < nearbyObs.length; i++) {
    const obs = nearbyObs[i]!;
    const dz = obs.z - state.position.z;
    if (dz < -1 || dz > 22) continue;
    const dx = targetX - obs.x;
    const clearance = obs.radius + 1.8;
    if (Math.abs(dx) < clearance) {
      const pushDir = dx >= 0 ? 1 : -1;
      targetX = obs.x + pushDir * (clearance + 1.2);
    }
  }

  // Keep a friendly 2.1m side cushion from Rudolf when neck-and-neck so models never clip through each other
  const dzRudolf = Math.abs(rudolf.position.z - state.position.z);
  if (dzRudolf < 4.5) {
    const dxRudolf = state.position.x - rudolf.position.x;
    if (Math.abs(dxRudolf) < 2.2) {
      const away = dxRudolf >= 0 ? 1 : -1;
      targetX = rudolf.position.x + away * 2.6;
    }
  }

  // Clamp strictly inside safe piste margins
  const safeHalf = Math.max(2.2, sample.trackHalfWidth - 1.8);
  targetX = Math.max(
    aheadSample.centerX - safeHalf,
    Math.min(aheadSample.centerX + safeHalf, targetX),
  );

  const dxToTarget = targetX - state.position.x;
  const maxLatSpeed = Math.min(11.5, state.speed * 0.44);
  const desiredVx = Math.max(-maxLatSpeed, Math.min(maxLatSpeed, dxToTarget * profile.carveAgility * 0.58));
  state.velocity.x += (desiredVx - state.velocity.x) * Math.min(1, safeDt * 6.5);
  state.velocity.z = Math.sqrt(Math.max(25, state.speed * state.speed - state.velocity.x * state.velocity.x));

  state.position.x += state.velocity.x * safeDt;
  state.position.z += state.velocity.z * safeDt;
  state.yaw = Math.atan2(state.velocity.x, Math.max(2, state.velocity.z));
  const targetBank = Math.max(-0.55, Math.min(0.55, -state.velocity.x * 0.055));
  state.bank += (targetBank - state.bank) * Math.min(1, safeDt * 8.0);

  // 3. Jumps & airborne tricks
  if (!state.airborne && state.jumpBoostCooldown <= 0) {
    for (let i = 0; i < track.jumps.length; i++) {
      if (state.seenJumpIndices.has(i)) continue;
      const jmp = track.jumps[i]!;
      if (state.position.z >= jmp.zPeak - 2.0 && state.position.z <= jmp.zEnd + 1.5) {
        state.seenJumpIndices.add(i);
        if (Math.abs(state.position.x - (sample.centerX + jmp.xOffset)) < jmp.width * 0.75 + 2.5) {
          state.airborne = true;
          state.airVelY = 7.4 + Math.min(4.2, jmp.height * 1.15);
          state.airHeight = 0.08;
          state.spinAngle = 0;
          state.jumpBoostCooldown = 1.6;
        }
      }
    }
  }

  if (state.airborne) {
    state.airVelY -= 19.5 * safeDt;
    state.airHeight += state.airVelY * safeDt;
    state.spinAngle += safeDt * 5.8;
    if (state.airHeight <= 0) {
      state.airHeight = 0;
      state.airVelY = 0;
      state.airborne = false;
      state.spinAngle = 0;
      if (rng() < profile.trickChance) {
        state.tricksCount += 1;
        state.score += 650 + Math.round(rng() * 350);
        justLandedTrick = true;
      }
    }
  }

  // Rare playful stumble if on loose form (adds authentic drama & wipeout counter)
  if (!state.airborne && state.stumbleCooldown <= 0 && progress > 0.15 && progress < 0.85) {
    state.stumbleCooldown = 12 + rng() * 10;
    const chance = state.sprintTier === -1 ? 0.24 : 0.09;
    if (rng() < chance) {
      state.stumbleTimer = 1.05;
      state.wipeouts += 1;
    }
  }

  // Ground vertical placement + slope-aligned normal & corner clearance so gear never sinks into snow
  const groundAfter = surface.sampleSurface(state.position.x, state.position.z);
  state.position.y = groundAfter.height + state.airHeight;
  if (state.airborne) {
    state.surfaceNormal = groundAfter.normal;
    state.boardClearanceY = 0;
  } else {
    const placement = computeDuelGearPlacement(state.position, state.yaw, state.bank, state.gear, surface);
    state.surfaceNormal = placement.surfaceNormal;
    state.boardClearanceY = placement.boardClearanceY;
  }
  state.progress = Math.min(1, Math.max(0, state.position.z / trackLen));

  // 4. Score accumulation (distance pace + gift grabs)
  state.score += Math.round(state.speed * safeDt * 1.9);

  for (let i = 0; i < gifts.length; i++) {
    const gift = gifts[i]!;
    if (state.collectedGiftIds.has(gift.id)) continue;
    const dz = Math.abs(gift.z - state.position.z);
    if (dz > 2.8) continue;
    const dx = Math.abs(gift.x - state.position.x);
    if (dx <= 2.6) {
      state.collectedGiftIds.add(gift.id);
      state.giftsCollected += 1;
      state.score += gift.points;
      justCollectedGift = true;
    }
  }

  // 5. Check finish line crossing
  if (state.position.z >= trackLen) {
    state.finished = true;
    state.finishTimeSeconds = state.elapsedSeconds;
    state.progress = 1;
    // Clean-run bonus matching Rudolf's scoring spirit
    if (state.wipeouts === 0) state.score += 1200;
    justFinished = true;
  }

  return { justFinished, justLandedTrick, justCollectedGift };
}

/** Build the live HUD duel snapshot (gap in meters, Grinch gear, progress). */
export function buildDuelLiveSnapshot(
  state: DuelSimState,
  rudolf: Pick<RiderState, 'position' | 'progress'>,
): DuelLiveSnapshot {
  return {
    gear: state.gear,
    progress: state.progress,
    gapMeters: Math.round(rudolf.position.z - state.position.z),
    grinchFinished: state.finished,
    grinchScore: state.score,
    grinchGifts: state.giftsCollected,
  };
}

/** Finalize the Duel head-to-head result when Rudolf crosses the finish line. */
export function finalizeDuelResult(
  state: DuelSimState,
  rudolfTimeSeconds: number,
  trackLength: number,
): DuelRivalResult {
  const remainingDist = Math.max(0, trackLength - state.position.z);
  const grinchTime =
    state.finished && state.finishTimeSeconds !== null
      ? state.finishTimeSeconds
      : rudolfTimeSeconds + remainingDist / Math.max(14, state.speed || 18);

  const eps = 0.04;
  let winner: 'rudolf' | 'grinch' | 'tie';
  if (state.finished && state.finishTimeSeconds !== null && state.finishTimeSeconds < rudolfTimeSeconds - eps) {
    winner = 'grinch';
  } else if (!state.finished || rudolfTimeSeconds < grinchTime - eps) {
    winner = 'rudolf';
  } else {
    winner = 'tie';
  }

  // If Grinch hadn't crossed yet, project any final-meters pace points cleanly
  const projectedScore = state.finished
    ? state.score
    : Math.round(state.score + remainingDist * 1.9 + (state.wipeouts === 0 ? 1200 : 0));

  return {
    name: 'Грумм',
    gear: state.gear,
    finished: true,
    winner,
    timeSeconds: Math.round(grinchTime * 10) / 10,
    score: projectedScore,
    giftsCollected: state.giftsCollected,
    totalGifts: state.totalGifts,
    maxSpeedKmh: Math.round(Math.max(state.maxSpeedKmh, 42)),
    tricksCount: state.tricksCount,
    wipeouts: state.wipeouts,
  };
}

/**
 * 3D Rival visual on the slope: our real FriendlyGrinchRig mounted onto his randomly rolled
 * 3D gear (skis, snowboard, sled, or saucer) with an emerald glowing trail marker above his head.
 */
export class DuelGrinchVisual {
  public readonly root = new THREE.Group();
  private readonly riderPivot = new THREE.Group();
  private readonly grinch = new FriendlyGrinchRig();
  private readonly gearGroup = new THREE.Group();
  private readonly beacon: THREE.Mesh;
  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly mats: THREE.Material[] = [];
  private readonly tmpUp = new THREE.Vector3(0, 1, 0);
  private readonly tmpFwd = new THREE.Vector3(0, 0, 1);
  private readonly tmpRight = new THREE.Vector3(1, 0, 0);
  private readonly tmpBasis = new THREE.Matrix4();
  private readonly tmpTargetQuat = new THREE.Quaternion();
  private readonly tmpRollQuat = new THREE.Quaternion();
  private readonly tmpSpinQuat = new THREE.Quaternion();
  private readonly tmpPitchQuat = new THREE.Quaternion();
  private readonly axisZ = new THREE.Vector3(0, 0, 1);
  private readonly axisX = new THREE.Vector3(1, 0, 0);
  private hasPose = false;

  constructor(gear: GearType) {
    this.root.name = 'DuelGrinchRival';
    this.root.add(this.riderPivot);

    this.grinch.root.scale.setScalar(1.06);
    this.riderPivot.add(this.gearGroup);
    this.riderPivot.add(this.grinch.root);

    this.buildGearVisual(gear);

    // Subtle floating lime-gold diamond beacon above Grinch so the player spots him easily across the slope
    const beaconGeo = new THREE.OctahedronGeometry(0.24, 0);
    const beaconMat = new THREE.MeshStandardMaterial({
      color: 0x84e12b,
      emissive: 0x45b80b,
      emissiveIntensity: 1.1,
      roughness: 0.25,
      metalness: 0.2,
    });
    this.geos.push(beaconGeo);
    this.mats.push(beaconMat);
    this.beacon = new THREE.Mesh(beaconGeo, beaconMat);
    this.beacon.position.set(0, 2.55, 0);
    this.root.add(this.beacon);
  }

  private addMesh(geo: THREE.BufferGeometry, mat: THREE.Material): THREE.Mesh {
    this.geos.push(geo);
    this.mats.push(mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  private buildGearVisual(gear: GearType): void {
    const crimson = new THREE.MeshStandardMaterial({ color: 0xc81e30, roughness: 0.35, metalness: 0.2 });
    const lime = new THREE.MeshStandardMaterial({ color: 0x76c91d, roughness: 0.35, metalness: 0.15 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.55 });
    const wood = new THREE.MeshStandardMaterial({ color: 0x8f562b, roughness: 0.72, metalness: 0.05 });
    const gold = new THREE.MeshStandardMaterial({ color: 0xf4b942, roughness: 0.3, metalness: 0.65 });
    this.mats.push(crimson, lime, dark, wood, gold);

    if (gear === 'ski') {
      const skiGeo = new THREE.BoxGeometry(0.13, 0.04, 1.95);
      const tipGeo = new THREE.BoxGeometry(0.13, 0.04, 0.26);
      this.geos.push(skiGeo, tipGeo);
      for (const side of [-0.21, 0.21]) {
        const ski = new THREE.Mesh(skiGeo, lime);
        ski.position.set(side, 0.03, 0.06);
        ski.castShadow = true;
        const tip = new THREE.Mesh(tipGeo, crimson);
        tip.position.set(side, 0.08, 1.07);
        tip.rotation.x = -0.38;
        this.gearGroup.add(ski, tip);
      }
      this.grinch.root.position.set(0, 0.05, 0);
    } else if (gear === 'snowboard') {
      const deckGeo = new THREE.BoxGeometry(0.42, 0.05, 1.72);
      const stripeGeo = new THREE.BoxGeometry(0.14, 0.055, 1.48);
      this.geos.push(deckGeo, stripeGeo);
      const deck = new THREE.Mesh(deckGeo, crimson);
      deck.position.set(0, 0.04, 0.02);
      deck.castShadow = true;
      const stripe = new THREE.Mesh(stripeGeo, lime);
      stripe.position.set(0, 0.045, 0.02);
      this.gearGroup.add(deck, stripe);
      this.grinch.root.position.set(0, 0.06, 0);
      this.grinch.root.rotation.y = 0.65; // stylish snowboard stance
    } else if (gear === 'sled') {
      const seatGeo = new THREE.BoxGeometry(0.76, 0.1, 1.48);
      const runnerGeo = new THREE.BoxGeometry(0.08, 0.14, 1.75);
      this.geos.push(seatGeo, runnerGeo);
      const seat = new THREE.Mesh(seatGeo, wood);
      seat.position.set(0, 0.28, -0.04);
      seat.castShadow = true;
      this.gearGroup.add(seat);
      for (const side of [-0.34, 0.34]) {
        const runner = new THREE.Mesh(runnerGeo, crimson);
        runner.position.set(side, 0.1, 0.02);
        runner.castShadow = true;
        const cap = this.addMesh(new THREE.BoxGeometry(0.08, 0.08, 0.3), gold);
        cap.position.set(side, 0.2, 0.94);
        cap.rotation.x = -0.65;
        this.gearGroup.add(runner, cap);
      }
      this.grinch.root.position.set(0, 0.18, -0.08);
    } else {
      // Saucer
      const discGeo = new THREE.CylinderGeometry(0.68, 0.56, 0.14, 24);
      const rimGeo = new THREE.TorusGeometry(0.66, 0.05, 10, 28);
      this.geos.push(discGeo, rimGeo);
      const disc = new THREE.Mesh(discGeo, crimson);
      disc.position.set(0, 0.09, 0);
      disc.castShadow = true;
      const rim = new THREE.Mesh(rimGeo, gold);
      rim.rotation.x = Math.PI / 2;
      rim.position.set(0, 0.15, 0);
      this.gearGroup.add(disc, rim);
      this.grinch.root.position.set(0, 0.12, 0);
    }
  }

  public update(dt: number, elapsedTime: number, state: DuelSimState, playerPos: Vec3): void {
    const yLift = state.airborne ? 0 : state.boardClearanceY;
    this.root.position.set(state.position.x, state.position.y + yLift, state.position.z);

    if (state.airborne) {
      this.tmpUp.set(0, 1, 0);
    } else {
      this.tmpUp.set(state.surfaceNormal.x, state.surfaceNormal.y, state.surfaceNormal.z);
      if (this.tmpUp.lengthSq() < 1e-6) this.tmpUp.set(0, 1, 0);
      else this.tmpUp.normalize();
    }

    const sinY = Math.sin(state.yaw);
    const cosY = Math.cos(state.yaw);
    this.tmpFwd.set(sinY, 0, cosY);
    const dotFU = this.tmpFwd.dot(this.tmpUp);
    this.tmpFwd.addScaledVector(this.tmpUp, -dotFU);
    if (this.tmpFwd.lengthSq() < 1e-6) this.tmpFwd.set(sinY, 0, cosY);
    this.tmpFwd.normalize();
    // Right-handed basis matching (0,1,0) x (0,0,1) = (1,0,0)
    this.tmpRight.crossVectors(this.tmpUp, this.tmpFwd).normalize();

    this.tmpBasis.makeBasis(this.tmpRight, this.tmpUp, this.tmpFwd);
    this.tmpTargetQuat.setFromRotationMatrix(this.tmpBasis);

    if (state.airborne) {
      this.tmpSpinQuat.setFromAxisAngle(this.tmpUp, state.spinAngle);
      this.tmpTargetQuat.premultiply(this.tmpSpinQuat);
      this.tmpPitchQuat.setFromAxisAngle(this.axisX, -0.16);
      this.tmpTargetQuat.multiply(this.tmpPitchQuat);
    } else if (state.gear === 'saucer') {
      this.tmpSpinQuat.setFromAxisAngle(this.tmpUp, elapsedTime * 2.2);
      this.tmpTargetQuat.premultiply(this.tmpSpinQuat);
    }

    // Apply carving roll around local forward axis (+Z)
    this.tmpRollQuat.setFromAxisAngle(this.axisZ, state.bank);
    this.tmpTargetQuat.multiply(this.tmpRollQuat);

    if (!this.hasPose || dt <= 0.02) {
      this.riderPivot.quaternion.copy(this.tmpTargetQuat);
      this.hasPose = true;
    } else {
      const alpha = Math.min(1, dt * 16);
      this.riderPivot.quaternion.slerp(this.tmpTargetQuat, alpha);
    }

    const isSeated = state.gear === 'sled' || state.gear === 'saucer';
    this.grinch.update(dt, elapsedTime, isSeated ? 'sit_sofa' : 'slope_ambush', {
      playerPos,
      seatHeight: isSeated ? 0.36 : undefined,
      laugh: state.finished || state.airborne ? 0.85 : state.stumbleTimer > 0 ? 0.3 : 0.25,
      hitReactTimer: state.stumbleTimer,
      wave: state.finished,
      energy: Math.min(1, state.speed / 26),
    });

    // Gentle floating beacon bob
    this.beacon.position.y = 2.52 + Math.sin(elapsedTime * 5.2) * 0.12;
    this.beacon.rotation.y = elapsedTime * 2.8;
    this.beacon.visible = !state.finished;
  }

  public dispose(): void {
    this.grinch.dispose();
    this.root.removeFromParent();
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
  }
}
