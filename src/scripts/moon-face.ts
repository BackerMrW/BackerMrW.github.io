// 月面绘制：从 night-sky.ts 移出，供首页夜空与月亮子专题共用，零首页引擎依赖
const clamp = (v: number) => Math.min(1, Math.max(0, v));

/** 月面：暖白底、几块淡月海，按亮面朝向切出月相 */
export function paintMoon(
  g: CanvasRenderingContext2D,
  size: number,
  { lit, limb, north }: { readonly lit: number; readonly limb: number; readonly north: number },
) {
  const r = size * 0.44;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, size, size);
  g.translate(size / 2, size / 2);
  g.rotate(limb);
  // 明暗界线叠几层，边缘是渐变的
  g.fillStyle = '#f6f0df';
  for (const [grow, a] of [[0.07, 0.16], [0.045, 0.22], [0.02, 0.32], [-0.005, 0.45], [-0.03, 1]]) {
    const k = clamp(lit + grow * Math.min(1, 6 * (1 - lit), 6 * lit));
    g.globalAlpha = a;
    g.beginPath();
    g.arc(0, 0, r, -Math.PI / 2, Math.PI / 2);
    g.ellipse(0, 0, r * Math.abs(1 - 2 * k), r, 0, Math.PI / 2, Math.PI * 1.5, k < 0.5);
    g.fill();
  }
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-atop';
  g.rotate(north - limb);
  for (const [x, y, s, a] of [
    [-0.32, -0.3, 0.38, 0.5],
    [0.2, -0.36, 0.28, 0.46],
    [0.38, -0.08, 0.28, 0.44],
    [0.62, -0.24, 0.16, 0.4],
    [-0.45, 0.14, 0.38, 0.42],
    [-0.12, 0.4, 0.26, 0.26],
    [0.5, 0.22, 0.2, 0.26],
  ]) {
    const m = g.createRadialGradient(x * r, y * r, 0, x * r, y * r, s * r);
    m.addColorStop(0, `rgba(150, 150, 158, ${a})`);
    m.addColorStop(1, 'rgba(150, 150, 158, 0)');
    g.fillStyle = m;
    g.fillRect(-r, -r, r * 2, r * 2);
  }
  // 暗面留一点地照，看得出是个完整的圆
  g.globalCompositeOperation = 'destination-over';
  g.fillStyle = 'rgba(70, 86, 124, 0.7)';
  g.beginPath();
  g.arc(0, 0, r * 0.985, 0, Math.PI * 2);
  g.fill();
  g.globalCompositeOperation = 'source-over';
}
