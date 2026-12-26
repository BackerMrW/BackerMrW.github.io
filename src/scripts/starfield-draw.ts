import type { StarfieldConfig } from '../config/starfield';

type Rgb = [number, number, number];
export interface Star {
  x: number;
  y: number;
  /** 基准流量，0–1 */
  flux: number;
  color: string;
  variable: boolean;
  /** 光变状态（对数流量偏移） */
  drift: number;
}

const COOL: Rgb = [168, 198, 240];
const NEUTRAL: Rgb = [241, 233, 220];
const WARM: Rgb = [240, 184, 120];

const mix = (a: Rgb, b: Rgb, t: number) => a.map((v, i) => Math.round(v + (b[i]! - v) * t)).join(' ');

/** 带种子的伪随机数，保证同一个 seed 画出同一片星空 */
function mulberry32(seed: number) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 天文页的背景星空；首页抬头时画的也是同一片，换页才接得上 */
export function makeStars(width: number, height: number, config: StarfieldConfig): Star[] {
  const rand = mulberry32(config.seed);
  const count = Math.min(config.maxStars, ((width * height) / 1000) * config.density);
  return Array.from({ length: Math.floor(count) }, () => {
    const x = rand() * width;
    const y = rand() * height;
    // 幂律亮度分布：暗星多、亮星少
    const flux = Math.min(1, 0.09 * Math.pow(1 - rand() * 0.995, -0.62));
    const hue = rand();
    const variable = rand() < config.variableRatio;
    const w = config.warmth;
    const color = hue < w ? mix(NEUTRAL, WARM, 1 - hue / w) : mix(NEUTRAL, COOL, (hue - w) / (1 - w || 1));
    return { x, y, flux: variable ? Math.max(flux, 0.35) : flux, color, variable, drift: 0 };
  });
}

export function drawStar(ctx: CanvasRenderingContext2D, s: Star, config: StarfieldConfig) {
  const f = Math.min(1, s.flux * config.brightness * Math.exp(s.drift * config.variabilityAmp));
  const r = 0.55 + 1.15 * Math.sqrt(f);
  ctx.fillStyle = `rgb(${s.color} / ${Math.min(1, 0.18 + f)})`;
  ctx.beginPath();
  ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
  ctx.fill();
  if (f > 0.45) {
    ctx.fillStyle = `rgb(${s.color} / ${f * 0.1})`;
    ctx.beginPath();
    ctx.arc(s.x, s.y, r * 3.4, 0, Math.PI * 2);
    ctx.fill();
  }
}
