import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InputManager, stickToAxes } from '../../src/core/Input';

let win: EventTarget;
let input: InputManager;
let now = 0;

beforeEach(() => {
  win = new EventTarget();
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', Object.assign(new EventTarget(), { pointerLockElement: null }));
  now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  input = new InputManager();
});

afterEach(() => {
  input.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function key(type: 'keydown' | 'keyup', code: string): void {
  win.dispatchEvent(Object.assign(new Event(type), { code }));
}

function tap(): void {
  input.setTouchButton('jump', true);
  input.setTouchButton('jump', false);
}

describe('stickToAxes', () => {
  it('ignores the deadzone and rescales past it', () => {
    expect(stickToAxes(15, 0, 100)).toEqual({ x: 0, z: 0 });
    expect(stickToAxes(57.5, 0, 100).x).toBeCloseTo(0.5);
  });

  it('maps screen-up to +z and clamps to unit length', () => {
    expect(stickToAxes(0, -500, 100)).toEqual({ x: 0, z: 1 });
    const v = stickToAxes(300, 400, 100);
    expect(Math.hypot(v.x, v.z)).toBeCloseTo(1);
    expect(v.x).toBeCloseTo(0.6);
    expect(v.z).toBeCloseTo(-0.8);
  });
});

describe('touch input', () => {
  it('sums keyboard and touch, then clamps', () => {
    key('keydown', 'KeyD');
    input.setTouchAxes(1, 0);
    expect(input.getRiderInput().steer).toBe(1);
    expect(input.getWalkVector()).toEqual({ x: 1, z: 0 });
    input.setTouchAxes(-1, 0);
    expect(input.getRiderInput().steer).toBe(0);
  });

  it('tucks on stick-up and never brakes on stick-down', () => {
    input.setTouchAxes(0, 0.6);
    expect(input.getRiderInput().tuck).toBeCloseTo(0.6);
    input.setTouchAxes(0, -1);
    expect(input.getRiderInput()).toMatchObject({ tuck: 0, brake: 0 });
    input.setTouchButton('brake', true);
    expect(input.getRiderInput().brake).toBe(1);
  });

  it('flips on a double tap at 380 ms but not at 381 ms', () => {
    tap();
    expect(input.consumeFlip()).toBe(false);
    now += 380;
    tap();
    expect(input.consumeFlip()).toBe(true);
    now += 381;
    tap();
    expect(input.consumeFlip()).toBe(false);
  });

  it('shares the double tap between keyboard and touch', () => {
    key('keydown', 'Space');
    key('keyup', 'Space');
    now += 200;
    tap();
    expect(input.consumeFlip()).toBe(true);
  });

  it('holds grab while jump is held', () => {
    input.setTouchButton('jump', true);
    expect(input.getRiderInput()).toMatchObject({ jumpPressed: true, grabHeld: true });
    expect(input.getRiderInput()).toMatchObject({ jumpPressed: false, grabHeld: true });
    input.setTouchButton('jump', false);
    expect(input.getRiderInput().grabHeld).toBe(false);
  });

  it('queues interact, pause and recover presses', () => {
    input.setTouchButton('interact', true);
    input.setTouchButton('pause', true);
    input.setTouchButton('recover', true);
    expect(input.consumeInteract()).toBe(true);
    expect(input.consumeEscape()).toBe(true);
    expect(input.consumeRecover()).toBe(true);
  });

  it('releases everything on reset, blur and disable', () => {
    const hold = () => {
      input.setTouchAxes(1, 1);
      input.setTouchButton('brake', true);
      input.setTouchButton('jump', true);
    };
    const releases = [
      () => input.resetTouch(),
      () => win.dispatchEvent(new Event('blur')),
      () => {
        input.setEnabled(false);
        input.setEnabled(true);
      },
    ];
    for (const release of releases) {
      hold();
      release();
      expect(input.getWalkVector()).toEqual({ x: 0, z: 0 });
      expect(input.getRiderInput()).toMatchObject({ steer: 0, tuck: 0, brake: 0, grabHeld: false });
    }
  });
});
