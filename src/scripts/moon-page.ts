// 月亮子专题页：按当前时间绘制高分辨率平滑月相，北在上，画好后淡入替换静态上弦月
import { moonPhaseInfo, type MoonPhaseInfo } from '../config/moon-phase';

const clamp = (v: number) => Math.min(1, Math.max(0, v));
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** 大尺寸月面：球面逐像素平滑明暗界线（无台阶），再叠柔和月海 */
function paintLargeMoon(g: CanvasRenderingContext2D, size: number, { lit, limb, north }: MoonPhaseInfo) {
  const cx = size / 2;
  const cy = size / 2;
  const r = size * 0.44;
  const img = g.createImageData(size, size);
  const d = img.data;
  const cosL = Math.cos(limb);
  const sinL = Math.sin(limb);
  const cosA = 2 * lit - 1;
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  const edge = Math.min(1, 6 * lit, 6 * (1 - lit));
  const lo = -0.045 * edge;
  const hi = 0.16 * edge + 0.02;

  for (let py = 0; py < size; py++) {
    const dy = py + 0.5 - cy;
    for (let px = 0; px < size; px++) {
      const dx = px + 0.5 - cx;
      const dist = Math.hypot(dx, dy);
      if (dist >= r + 1) continue;
      const aa = clamp(r - dist + 0.5);
      const nx = dx / r;
      const ny = dy / r;
      const w = Math.sqrt(Math.max(0, 1 - Math.min(1, nx * nx + ny * ny)));
      const u = nx * cosL + ny * sinL;
      const dot = u * sinA + w * cosA;
      const sun = lit <= 0.005 ? 0 : lit >= 0.995 ? 1 : smoothstep(lo, hi, dot);
      const soft = 0.91 + 0.09 * Math.pow(w, 0.35);
      const a0 = 0.7;
      const a = a0 + (1 - a0) * sun;
      const k = sun / a;
      const idx = (py * size + px) * 4;
      d[idx] = Math.round(70 * (1 - k) + 246 * soft * k);
      d[idx + 1] = Math.round(86 * (1 - k) + 240 * soft * k);
      d[idx + 2] = Math.round(124 * (1 - k) + 223 * soft * k);
      d[idx + 3] = Math.round(255 * a * aa);
    }
  }
  g.putImageData(img, 0, 0);

  // 月海叠在亮面上，与首页月面同布局、北在上
  g.save();
  g.globalCompositeOperation = 'source-atop';
  g.translate(cx, cy);
  g.rotate(north);
  const maria: readonly (readonly [number, number, number, number])[] = [
    [-0.32, -0.3, 0.38, 0.44],
    [0.2, -0.36, 0.28, 0.4],
    [0.38, -0.08, 0.28, 0.38],
    [0.62, -0.24, 0.16, 0.34],
    [-0.45, 0.14, 0.38, 0.36],
    [-0.12, 0.4, 0.26, 0.22],
    [0.5, 0.22, 0.2, 0.22],
  ];
  for (const [x, y, s, a] of maria) {
    const m = g.createRadialGradient(x * r, y * r, 0, x * r, y * r, s * r);
    m.addColorStop(0, `rgba(146, 148, 158, ${a})`);
    m.addColorStop(0.55, `rgba(146, 148, 158, ${a * 0.45})`);
    m.addColorStop(1, 'rgba(146, 148, 158, 0)');
    g.fillStyle = m;
    g.fillRect(-r, -r, r * 2, r * 2);
  }
  g.restore();
}

const canvas = document.getElementById('moon-canvas') as HTMLCanvasElement | null;
const hero = document.querySelector<HTMLElement>('.hero-moon');
const note = document.getElementById('moon-phase-note');

if (canvas && hero && note) {
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const info = moonPhaseInfo(Date.now());
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssSize = canvas.clientWidth || 240;
    const size = Math.max(168, Math.round(cssSize * dpr));
    canvas.width = size;
    canvas.height = size;
    paintLargeMoon(ctx, size, info);

    note.textContent = '';
    note.appendChild(document.createTextNode(`此刻月相：${info.name}，照亮 ${info.percent}%`));
    note.appendChild(document.createElement('br'));
    note.appendChild(document.createTextNode('按当前时间绘制的示意图，北在上，不是照片'));
    note.hidden = false;
    hero.dataset.moonLive = '';

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      canvas.classList.add('is-ready');
    } else {
      requestAnimationFrame(() => canvas.classList.add('is-ready'));
    }
  }
}
