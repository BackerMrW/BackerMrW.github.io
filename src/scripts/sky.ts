import { starfield, type StarfieldConfig } from '../config/starfield';

type Rgb = [number, number, number];
interface Star {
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
const FRAME_MS = 1000 / 12;
const STORAGE_KEY = 'sky-paused';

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

/** 只保存“暂停”。“播放”不保存，这样系统的减少动态设置始终有效 */
function readPaused(): true | null {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1' ? true : null;
  } catch {
    return null;
  }
}
function writePaused(v: boolean) {
  try {
    if (v) localStorage.setItem(STORAGE_KEY, '1');
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* 隐私模式下存不了就只在本次生效 */
  }
}

export function initSky() {
  const root = document.getElementById('sky');
  const [still, live] = root ? [...root.querySelectorAll('canvas')] : [];
  const stillCtx = still?.getContext('2d');
  const liveCtx = live?.getContext('2d');
  if (!still || !live || !stillCtx || !liveCtx) return;

  const config: StarfieldConfig = { ...starfield };
  const systemReduce = matchMedia('(prefers-reduced-motion: reduce)');
  let choice: boolean | null = readPaused();
  const isPaused = () => choice ?? systemReduce.matches;

  let stars: Star[] = [];
  let width = 0;
  let height = 0;
  let last = 0;
  let raf = 0;

  function drawStar(ctx: CanvasRenderingContext2D, s: Star) {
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

  function drawLive() {
    liveCtx!.clearRect(0, 0, width, height);
    for (const s of stars) if (s.variable) drawStar(liveCtx!, s);
  }

  function build() {
    width = innerWidth;
    height = innerHeight;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    for (const [canvas, ctx] of [[still, stillCtx], [live, liveCtx]] as const) {
      canvas!.width = width * dpr;
      canvas!.height = height * dpr;
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    const rand = mulberry32(config.seed);
    const count = Math.min(config.maxStars, ((width * height) / 1000) * config.density);
    stars = Array.from({ length: Math.floor(count) }, () => {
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
    for (const s of stars) if (!s.variable) drawStar(stillCtx!, s);
    drawLive();
  }

  function tick(now: number) {
    raf = requestAnimationFrame(tick);
    if (now - last < FRAME_MS) return;
    const dt = Math.min((now - last) / 1000, 0.25);
    last = now;
    // 阻尼随机游走：描述活动星系核光变的常用统计模型
    const k = dt / config.variabilityTau;
    for (const s of stars) {
      if (!s.variable) continue;
      const noise = (Math.random() + Math.random() + Math.random() - 1.5) * 2;
      s.drift += -s.drift * k + Math.sqrt(2 * k) * noise;
    }
    drawLive();
  }

  const button = document.getElementById('sky-toggle');
  function sync() {
    const paused = isPaused();
    cancelAnimationFrame(raf);
    if (!paused) raf = requestAnimationFrame(tick);
    if (button) {
      button.hidden = false;
      button.textContent = paused ? '播放星空' : '暂停星空';
    }
  }
  button?.addEventListener('click', () => {
    choice = !isPaused();
    writePaused(choice);
    sync();
  });
  systemReduce.addEventListener('change', () => {
    if (choice === false) choice = null;
    sync();
  });

  // 手机地址栏收放只改变高度，不必重画
  let timer = 0;
  addEventListener('resize', () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (innerWidth !== width || innerHeight > height || height - innerHeight > 160) build();
    }, 120);
  });

  if (import.meta.env.DEV) {
    addEventListener('sky:config', (e) => {
      Object.assign(config, (e as CustomEvent<Partial<StarfieldConfig>>).detail);
      build();
    });
  }

  build();
  sync();
}
