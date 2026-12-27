import * as THREE from 'three';

export class ImpactFlashLight {
  private light: THREE.PointLight | null = null;
  private peak = 0;
  private duration = 0;
  private elapsed = 0;

  constructor(parent: THREE.Object3D, enabled = true) {
    if (!enabled) return;
    this.light = new THREE.PointLight(0xffffff, 0, 12, 2);
    this.light.name = 'ImpactFlashLight';
    this.light.castShadow = false;
    parent.add(this.light);
  }

  public trigger(pos: { x: number; y: number; z: number }, colorHex: number, peakIntensity = 9, durationSec = 0.14): void {
    if (!this.light) return;
    this.peak = Math.max(this.intensity, THREE.MathUtils.clamp(peakIntensity || 0, 0, 18));
    this.duration = THREE.MathUtils.clamp(durationSec || 0, 0.06, 0.25);
    this.elapsed = 0;
    this.light.position.copy(pos);
    this.light.color.setHex(colorHex);
    this.light.intensity = this.peak;
  }

  public update(dt: number): void {
    if (!this.light || !this.light.intensity) return;
    this.elapsed += Math.max(0, dt || 0);
    this.light.intensity = this.peak * Math.max(0, 1 - this.elapsed / this.duration) ** 3;
  }

  public get intensity(): number { return this.light?.intensity ?? 0; }
  public get isEnabled(): boolean { return this.light !== null; }

  public dispose(): void {
    this.light?.removeFromParent();
    this.light?.dispose();
    this.light = null;
  }
}
