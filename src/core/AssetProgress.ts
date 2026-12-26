/** Byte sizes of the startup models in public/assets, used to weight the loading bar. */
export const CHALET_ASSET_BYTES: Record<string, number> = {
  chalet: 1846592,
  rudolf: 1028432,
  spruce: 907612,
  props: 631600,
  wildlife: 503352,
};

export class AssetProgress {
  private readonly loaded: Record<string, number> = {};
  private readonly total: number;
  private ratio = 0;

  constructor(
    private readonly expectedBytes: Record<string, number>,
    private readonly onChange: (ratio: number) => void,
  ) {
    this.total = Object.values(expectedBytes).reduce((a, b) => a + b, 0);
  }

  public update(name: string, loadedBytes: number): void {
    const expected = this.expectedBytes[name];
    if (expected === undefined) return;
    this.loaded[name] = Math.max(this.loaded[name] ?? 0, Math.min(loadedBytes, expected));
    const next = Object.values(this.loaded).reduce((a, b) => a + b, 0) / this.total;
    if (next > this.ratio) {
      this.ratio = next;
      this.onChange(next);
    }
  }

  /** The request finished, whether it succeeded or not. */
  public settle(name: string): void {
    this.update(name, Infinity);
  }
}
