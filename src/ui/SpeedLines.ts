const SIZE = 640;

/**
 * Paints radial speed streaks and a soft vignette once. From then on only the element's opacity and transform
 * change, so the overlay costs the phone one composited layer and no repaints.
 */
export function paintSpeedLines(canvas: HTMLCanvasElement): void {
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const c = SIZE / 2;
  ctx.translate(c, c);

  const vignette = ctx.createRadialGradient(0, 0, c * 0.5, 0, 0, c);
  vignette.addColorStop(0, 'rgba(10, 26, 62, 0)');
  vignette.addColorStop(1, 'rgba(10, 26, 62, 0.34)');
  ctx.fillStyle = vignette;
  ctx.fillRect(-c, -c, SIZE, SIZE);

  for (let i = 0; i < 84; i++) {
    ctx.save();
    ctx.rotate((i + Math.random() * 0.8) / 84 * Math.PI * 2);
    const from = c * (0.42 + Math.random() * 0.34);
    const half = 0.7 + Math.random() * 1.9;
    // White reads against forest and sky, slate blue against the snow.
    const tint = i % 5 < 3 ? '255, 255, 255' : '64, 104, 170';
    const fade = ctx.createLinearGradient(from, 0, c, 0);
    fade.addColorStop(0, `rgba(${tint}, 0)`);
    fade.addColorStop(1, `rgba(${tint}, ${0.35 + Math.random() * 0.3})`);
    ctx.fillStyle = fade;
    ctx.beginPath();
    ctx.moveTo(from, 0);
    ctx.lineTo(c, -half);
    ctx.lineTo(c, half);
    ctx.fill();
    ctx.restore();
  }
}
