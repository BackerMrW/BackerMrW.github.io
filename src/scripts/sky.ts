import { starfield, type StarfieldConfig } from '../config/starfield';
import { drawStar, makeStars, type Star } from './starfield-draw';

const FRAME_MS = 1000 / 12;
const STORAGE_KEY = 'sky-paused';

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

  function drawLive() {
    liveCtx!.clearRect(0, 0, width, height);
    for (const s of stars) if (s.variable) drawStar(liveCtx!, s, config);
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
    stars = makeStars(width, height, config);
    for (const s of stars) if (!s.variable) drawStar(stillCtx!, s, config);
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
