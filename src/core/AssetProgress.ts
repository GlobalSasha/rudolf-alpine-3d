/** Byte sizes of the startup models in public/assets, used to weight the loading bar. */
export const CHALET_ASSET_BYTES: Record<string, number> = {
  chalet: 8914460,
  rudolf: 4385228,
  spruce: 3704916,
  props: 3304680,
  wildlife: 1723952,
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
