import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, string>();

/** Fresh module instance, as after a page reload. */
async function reload() {
  vi.resetModules();
  return import('../../src/gameplay/GameSave');
}

beforeEach(() => {
  store.clear();
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('onboarding hints', () => {
  it('dismisses each context independently', async () => {
    const save = await reload();
    save.dismissHint('yard');
    expect(save.isHintDismissed('yard')).toBe(true);
    expect(save.isHintDismissed('chalet')).toBe(false);
    expect(save.isHintDismissed('riding')).toBe(false);
  });

  it('persists across reloads and a new game', async () => {
    const first = await reload();
    first.dismissHint('chalet');
    first.dismissHint('riding');
    first.clearSavedSession();
    const second = await reload();
    expect(second.isHintDismissed('chalet')).toBe(true);
    expect(second.isHintDismissed('riding')).toBe(true);
    expect(second.isHintDismissed('yard')).toBe(false);
  });

  it('remembers in memory when storage throws', async () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('window', { localStorage: { getItem: blocked, setItem: blocked } });
    const save = await reload();
    expect(() => save.dismissHint('chalet')).not.toThrow();
    expect(save.isHintDismissed('chalet')).toBe(true);
    expect(save.isHintDismissed('yard')).toBe(false);
  });
});
