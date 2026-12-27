import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { YardSnowballFight } from '../../src/gameplay/SnowballFight';
import {
  RudolfController,
  SNOWBALL_CRAFT_DURATION,
  SNOWBALL_FULL_RELEASE_TIME,
  SNOWBALL_FULL_THROW_DURATION,
  SNOWBALL_QUICK_RELEASE_TIME,
  SNOWBALL_QUICK_THROW_DURATION,
} from '../../src/player/RudolfController';
import { FriendlyGrinchRig } from '../../src/world/FriendlyGrinch';

function stepRudolf(rudolf: RudolfController, seconds: number, speed = 0) {
  const steps = Math.max(1, Math.round(seconds * 60));
  const dt = seconds / steps;
  let releasedCount = 0;
  for (let i = 0; i < steps; i++) {
    rudolf.updateChalet(dt, {
      position: { x: 0, y: 0, z: 0 },
      yaw: 0,
      speed,
      activity: speed > 0.1 ? 'walk' : 'idle',
    });
    if (rudolf.consumeSnowballRelease()) releasedCount++;
  }
  return releasedCount;
}

describe('Realistic two-handed snowball scoop, pack and throw animations', () => {
  it('animates Rudolf crafting a snowball (scoop -> pack -> holding) then quick-throwing on Space', () => {
    const rudolf = new RudolfController('');
    const craftMesh = rudolf.root.getObjectByName('RudolfCraftingSnowball') as THREE.Mesh;
    const heldMesh = rudolf.root.getObjectByName('RudolfHeldSnowball') as THREE.Mesh;
    const torso = rudolf.root.getObjectByName('Torso') as THREE.Object3D;
    expect(craftMesh).toBeTruthy();
    expect(heldMesh).toBeTruthy();

    rudolf.triggerSnowballPickup();
    // 1) Mid-scoop (~0.34s): deeply bent forward, lumpy flat snow on ground
    expect(stepRudolf(rudolf, 0.34)).toBe(0);
    expect(rudolf.getSnowballStage()).toBe('scoop');
    expect(torso.rotation.x).toBeGreaterThan(0.35);
    expect(craftMesh.visible).toBe(true);
    expect(craftMesh.position.y).toBeLessThan(0.25);
    expect(craftMesh.scale.x).toBeGreaterThan(craftMesh.scale.y * 1.4);

    // 2) Late pack (~0.95s total): standing upright, snowball lifted to chest & nearly round
    expect(stepRudolf(rudolf, 0.61)).toBe(0);
    expect(rudolf.getSnowballStage()).toBe('pack');
    expect(craftMesh.visible).toBe(true);
    expect(craftMesh.position.y).toBeGreaterThan(0.75);
    expect(Math.abs(craftMesh.scale.x - craftMesh.scale.y)).toBeLessThan(0.35);

    // 3) Finish craft: holds round snowball ready in right paw
    expect(stepRudolf(rudolf, SNOWBALL_CRAFT_DURATION - 0.95 + 0.05)).toBe(0);
    expect(rudolf.getSnowballStage()).toBe('holding');
    expect(rudolf.isHoldingSnowball()).toBe(true);
    expect(heldMesh.visible).toBe(true);

    // 4) Press Space while holding -> quick windup & release right at SNOWBALL_QUICK_RELEASE_TIME
    expect(rudolf.triggerSnowballThrow()).toBe(true);
    expect(stepRudolf(rudolf, SNOWBALL_QUICK_RELEASE_TIME - 0.08)).toBe(0);
    expect(rudolf.getSnowballStage()).toBe('windup');
    expect(stepRudolf(rudolf, 0.14)).toBe(1);
    expect(rudolf.getSnowballStage()).toBe('follow');
    expect(rudolf.isHoldingSnowball()).toBe(false);

    // Finish follow-through cleanly
    expect(stepRudolf(rudolf, SNOWBALL_QUICK_THROW_DURATION)).toBe(0);
    expect(rudolf.getSnowballStage()).toBe('idle');
    rudolf.dispose();
  });

  it('animates Rudolf full scoop -> pack -> windup -> release when pressing Space empty-handed, and lets walking cancel scoop/pack', () => {
    const rudolf = new RudolfController('');
    expect(rudolf.isHoldingSnowball()).toBe(false);

    expect(rudolf.triggerSnowballThrow()).toBe(true);
    // Double-press while already throwing is ignored
    expect(rudolf.triggerSnowballThrow()).toBe(false);

    // Never releases during scoop or packing
    expect(stepRudolf(rudolf, 1.35)).toBe(0);
    expect(rudolf.getSnowballStage()).toBe('windup');

    // Releases exactly once across the release instant
    expect(stepRudolf(rudolf, SNOWBALL_FULL_RELEASE_TIME - 1.35 + 0.06)).toBe(1);
    expect(rudolf.getSnowballStage()).toBe('follow');

    const handPos = rudolf.getThrowHandWorldPosition(new THREE.Vector3());
    expect(Number.isFinite(handPos.x) && Number.isFinite(handPos.y) && Number.isFinite(handPos.z)).toBe(true);
    expect(handPos.y).toBeGreaterThan(0.4);

    expect(stepRudolf(rudolf, SNOWBALL_FULL_THROW_DURATION - SNOWBALL_FULL_RELEASE_TIME + 0.1)).toBe(0);
    expect(rudolf.getSnowballStage()).toBe('idle');

    // Walking during scoop cancels cleanly so player can dodge
    rudolf.triggerSnowballThrow();
    stepRudolf(rudolf, 0.25, 0);
    expect(rudolf.getSnowballStage()).toBe('scoop');
    stepRudolf(rudolf, 0.1, 2.5);
    expect(rudolf.getSnowballStage()).toBe('idle');
    rudolf.dispose();
  });

  it('animates Грумм bending to scoop snow with both hands, packing it round, and releasing at YARD_RELEASE_PHASE', () => {
    const grinch = new FriendlyGrinchRig();
    const playerPos = { x: 0, y: 0, z: 6 };

    const settlePhase = (phase: number) => {
      for (let i = 0; i < 45; i++) {
        grinch.update(1 / 60, i / 60, 'yard_snowball', { playerPos, throwPhase: phase });
      }
    };

    // 1) Scoop phase: deeply bent forward, wide lumpy snow clump between both hands
    settlePhase(0.22);
    expect(grinch.torso.rotation.x).toBeGreaterThan(0.55);
    expect(Math.abs(grinch.torso.rotation.z)).toBeLessThan(0.12);
    expect(grinch.heldSnowball.visible).toBe(true);
    expect(grinch.heldSnowball.scale.x).toBeGreaterThan(grinch.heldSnowball.scale.y * 1.4);

    // 2) Packing phase: upright torso, both arms brought inward around snowball
    settlePhase(0.46);
    expect(grinch.torso.rotation.x).toBeLessThan(0.35);
    expect(grinch.leftArm.rotation.z).toBeLessThan(-0.1);
    expect(grinch.rightArm.rotation.z).toBeGreaterThan(0.1);
    expect(grinch.heldSnowball.visible).toBe(true);

    // 3) Late wind-up: compact perfectly round snowball held overhead
    settlePhase(0.73);
    expect(grinch.heldSnowball.visible).toBe(true);
    expect(Math.abs(grinch.heldSnowball.scale.x - grinch.heldSnowball.scale.y)).toBeLessThan(0.01);
    expect(grinch.rightArm.rotation.x).toBeLessThan(-1.5);

    // 4) Post-release follow-through: snowball has left his hand
    settlePhase(FriendlyGrinchRig.YARD_RELEASE_PHASE + 0.04);
    expect(grinch.heldSnowball.visible).toBe(false);
    grinch.dispose();
  });

  it('launches Грумм yard snowballs only after his full scoop + pack cycle', () => {
    const fight = new YardSnowballFight(() => 0);
    const g = fight.getGrinchPosition();
    const player = { x: g.x - 3.5, y: 0, z: g.z + 3.5 };
    fight.startFight();

    let throwTime = -1;
    for (let i = 0; i < 420; i++) {
      const t = i / 60;
      const ev = fight.update(1 / 60, t, player, false);
      if (ev?.kind === 'grinch_throw') {
        throwTime = t;
        break;
      }
    }
    // Should include initial pause (>=0.85s) + crafting (~1.15s) + holding (>=1.15s) + throw (~0.50s)
    expect(throwTime).toBeGreaterThan(3.0);
    fight.dispose();
  });

  it('supports 2-step triggerSnowballAction() (1st press holds, 2nd press throws) and keeps held snowball at full scale on RightArm', () => {
    const rudolf = new RudolfController('');
    const heldMesh = rudolf.root.getObjectByName('RudolfHeldSnowball') as THREE.Mesh;
    const rightArm = rudolf.root.getObjectByName('RightArm') as THREE.Object3D;
    expect(heldMesh.parent).toBe(rightArm);
    expect((heldMesh.geometry as THREE.SphereGeometry).parameters.radius).toBeGreaterThanOrEqual(0.13);

    // 1st press picks up & crafts (does NOT release!)
    expect(rudolf.triggerSnowballAction()).toBe('picked_up');
    expect(rudolf.triggerSnowballAction()).toBe('busy');
    expect(stepRudolf(rudolf, SNOWBALL_CRAFT_DURATION + 0.1, 1.2)).toBe(0);
    expect(rudolf.isHoldingSnowball()).toBe(true);
    expect(heldMesh.visible).toBe(true);

    const worldScale = heldMesh.getWorldScale(new THREE.Vector3());
    expect(worldScale.x).toBeGreaterThanOrEqual(0.9);
    expect(worldScale.y).toBeGreaterThanOrEqual(0.9);

    // 2nd press throws exactly once
    expect(rudolf.triggerSnowballAction()).toBe('thrown');
    expect(rudolf.triggerSnowballAction()).toBe('busy');
    expect(stepRudolf(rudolf, SNOWBALL_QUICK_THROW_DURATION + 0.05)).toBe(1);
    expect(rudolf.isHoldingSnowball()).toBe(false);
    expect(heldMesh.visible).toBe(false);
    rudolf.dispose();
  });

  it('shows Грумм holding his snowball in a raised aiming hand between crafting and throwing', () => {
    const fight = new YardSnowballFight(() => 0);
    const g = fight.getGrinchPosition();
    const player = { x: g.x - 4.0, y: 0, z: g.z + 2.5 };
    fight.startFight();

    const seen = new Set<string>();
    let sawHoldingVisible = false;
    for (let i = 0; i < 360; i++) {
      fight.update(1 / 60, i / 60, player, false);
      const st = fight.getGrinchBallState();
      seen.add(st);
      if (st === 'holding') {
        const rig = fight.group.getObjectByName('FriendlyGrinch');
        if (rig) sawHoldingVisible = true;
      }
    }
    expect(seen.has('crafting')).toBe(true);
    expect(seen.has('holding')).toBe(true);
    expect(seen.has('throwing')).toBe(true);
    expect(sawHoldingVisible).toBe(true);
    fight.dispose();

    // Verify FriendlyGrinchRig holdingSnowball pose keeps heldSnowball visible & arm raised
    const grinch = new FriendlyGrinchRig();
    for (let i = 0; i < 45; i++) {
      grinch.update(1 / 60, i / 60, 'yard_snowball', { playerPos: player, throwPhase: 0, holdingSnowball: true });
    }
    expect(grinch.heldSnowball.visible).toBe(true);
    expect(grinch.rightArm.rotation.x).toBeLessThan(-0.7);
    grinch.dispose();
  });
});
