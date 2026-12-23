import { describe, expect, it } from 'vitest';
import { AssetProgress, CHALET_ASSET_BYTES } from '../../src/core/AssetProgress';

function make(expected: Record<string, number>) {
  const seen: number[] = [];
  return { seen, progress: new AssetProgress(expected, (r) => seen.push(r)) };
}

describe('asset progress', () => {
  it('weights by bytes and never decreases', () => {
    const { seen, progress } = make({ a: 300, b: 100 });
    progress.update('a', 150);
    progress.update('a', 90);
    progress.update('b', 100);
    expect(seen).toEqual([0.375, 0.625]);
  });

  it('clamps oversized byte counts and ignores unknown names', () => {
    const { seen, progress } = make({ a: 300, b: 100 });
    progress.update('b', 5000);
    progress.update('zzz', 5000);
    expect(seen).toEqual([0.25]);
  });

  it('reaches 1 when a failed asset settles without any bytes', () => {
    const { seen, progress } = make({ a: 300, b: 100 });
    progress.settle('a');
    progress.settle('b');
    expect(seen.at(-1)).toBe(1);
  });

  it('covers the five startup models', () => {
    expect(Object.keys(CHALET_ASSET_BYTES).sort()).toEqual(
      ['chalet', 'props', 'rudolf', 'spruce', 'wildlife'],
    );
  });
});
