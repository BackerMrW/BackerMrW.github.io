// 框架主页首屏：按访问者当地时间连续变化的天空（日出日落、月相、真实星空）+ 分层草地；点击天空进入天文
import {
  CLOUD_SPRITES,
  COTTAGE_NIGHT_GUARD,
  COTTAGE_WINDOWS,
  FLORA_SPRITES,
  MEADOW_BREAKPOINTS,
  MEADOW_MOTION,
  MEADOW_REF,
  MEADOW_STORAGE_KEY,
  SKY_HEIGHT,
  computeCoverTransform,
  debugSkyClock,
  generateGrassTufts,
  getFocalPoint,
  getViewportTier,
  isDaylightPosterWindow,
  moonState,
  paintSky,
  parseDebugSkyMinutes,
  parseLayerUrls,
  readLocalMoment,
  resolveSkyClock,
  resolveInitialPaused,
  sampleCloudX,
  sampleSkyAtmosphere,
  type GrassTuftInstance,
  type MoonState,
  type SkyAtmosphere,
  type SkyClock,
  type SkyTone,
  type TextRegion,
  type ViewportTier,
} from '../config/meadow-scene';
import type { MeadowCat } from './meadow-cat';
import type { FlightScene, SkyFlight } from './sky-flight';
import { STAR_TINTS, decodeStars, makeMilkyWay, projectStar, type SkyStar } from '../config/meadow-stars';

function readSaved(): 'paused' | 'playing' | null {
  try {
    const v = localStorage.getItem(MEADOW_STORAGE_KEY);
    return v === 'paused' || v === 'playing' ? v : null;
  } catch {
    return null;
  }
}

function writeSaved(paused: boolean) {
  try {
    localStorage.setItem(MEADOW_STORAGE_KEY, paused ? 'paused' : 'playing');
  } catch {
    // 隐私模式忽略
  }
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().then(
          () => resolve(img),
          () => reject(new Error('decode failed')),
        );
      } else {
        resolve(img);
      }
    };
    img.onerror = () => reject(new Error('load failed'));
    img.src = url;
  });
}

function waitPoster(poster: HTMLImageElement): Promise<void> {
  if (poster.complete && poster.naturalWidth > 0) {
    return typeof poster.decode === 'function'
      ? poster.decode().catch(() => {})
      : Promise.resolve();
  }
  return new Promise((resolve) => {
    const done = () => {
      if (typeof poster.decode === 'function') {
        poster.decode().then(resolve, resolve);
      } else {
        resolve();
      }
    };
    poster.addEventListener('load', done, { once: true });
    poster.addEventListener('error', () => resolve(), { once: true });
  });
}

function allowDebugSkyTime(): boolean {
  if (import.meta.env.DEV) return true;
  const h = window.location.hostname;
  return h === '127.0.0.1' || h === 'localhost';
}

function createBuffer(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

type Ctx = CanvasRenderingContext2D;

function buffer(w: number, h: number): [HTMLCanvasElement, Ctx] | null {
  const c = createBuffer(w, h);
  const g = c.getContext('2d');
  return g ? [c, g] : null;
}

/** 两档平滑值噪声，给天空一点水彩晕染的浓淡 */
function makeWash(w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  const hash = (x: number, y: number) => {
    const v = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return (v - Math.floor(v)) * 2 - 1;
  };
  const ease = (t: number) => t * t * (3 - 2 * t);
  for (const [cell, amp] of [[26, 0.65], [9, 0.35]]) {
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const x = i / cell, y = (j / cell) * 1.7;
        const x0 = Math.floor(x), y0 = Math.floor(y);
        const u = ease(x - x0), v = ease(y - y0);
        const top = hash(x0, y0) * (1 - u) + hash(x0 + 1, y0) * u;
        const low = hash(x0, y0 + 1) * (1 - u) + hash(x0 + 1, y0 + 1) * u;
        out[j * w + i] += (top * (1 - v) + low * v) * amp;
      }
    }
  }
  return out;
}

/** 月面：暖白底、几块淡月海，再按月龄切出亮面 */
function paintMoon(g: Ctx, size: number, moon: MoonState) {
  const r = size * 0.44;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, size, size);
  g.translate(size / 2, size / 2);
  g.scale(moon.waxing ? 1 : -1, 1);
  // 亮面 = 半圆 + 明暗界线椭圆
  g.beginPath();
  g.arc(0, 0, r, -Math.PI / 2, Math.PI / 2);
  g.ellipse(0, 0, r * Math.abs(1 - 2 * moon.lit), r, 0, Math.PI / 2, Math.PI * 1.5, moon.lit < 0.5);
  g.fillStyle = '#f6f0df';
  g.fill();
  g.globalCompositeOperation = 'source-atop';
  g.scale(moon.waxing ? 1 : -1, 1);
  for (const [x, y, s, a] of [[-0.32, -0.3, 0.36, 0.3], [0.2, -0.36, 0.26, 0.26], [0.36, -0.05, 0.24, 0.22], [-0.42, 0.16, 0.34, 0.24], [0.06, 0.42, 0.2, 0.12]]) {
    const m = g.createRadialGradient(x * r, y * r, 0, x * r, y * r, s * r);
    m.addColorStop(0, `rgba(150, 150, 158, ${a})`);
    m.addColorStop(1, 'rgba(150, 150, 158, 0)');
    g.fillStyle = m;
    g.fillRect(-r, -r, r * 2, r * 2);
  }
  g.globalCompositeOperation = 'source-over';
}

/** 首次出现时，天空从一个多小时前流到此刻 */
const ARRIVAL = { minutes: 80, seconds: 5 } as const;
const SKY_W = 168;
const SKY_H = 64;

interface LoadedLayers {
  midground: HTMLImageElement;
  clouds: HTMLImageElement;
  floraAtlas: HTMLImageElement;
  cat: MeadowCat;
}

const POLLEN = Array.from({ length: 8 }, (_, i) => ({
  x: (i * 173 + 90) % MEADOW_REF.width,
  y: 360 + ((i * 89) % 340),
  vx: 14 + (i % 3) * 5,
  vy: -2 + (i % 4) * 1.4,
  r: 1.8 + (i % 3) * 0.7,
  phase: i * 1.17,
}));

/** 抬头过渡要用到的首屏状态 */
interface MeadowScene {
  /** 画面已接管且正在播放；否则点天空就是普通跳转 */
  live(): boolean;
  /** 画面第一次出现时回调 */
  onShown(run: () => void): void;
  /** 小猫跟着抬头，并交出过渡需要的画面数据 */
  lookUp(): FlightScene | null;
}

export function initMeadow(): MeadowScene | undefined {
  const hero = document.getElementById('meadow-hero');
  const btn = document.getElementById('breeze-toggle') as HTMLButtonElement | null;
  if (!hero) return;

  const reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const debugMinutes = allowDebugSkyTime() ? parseDebugSkyMinutes(window.location.search) : null;
  let arrivalLeft: number = debugMinutes === null ? ARRIVAL.seconds : 0;

  const currentClock = (): SkyClock => {
    if (debugMinutes !== null) return debugSkyClock(debugMinutes);
    const lag = ARRIVAL.minutes * (arrivalLeft / ARRIVAL.seconds) ** 3;
    return resolveSkyClock(readLocalMoment(Date.now() - lag * 60000));
  };
  let paused = resolveInitialPaused({
    prefersReducedMotion: reduceQuery.matches,
    savedState: readSaved(),
  });

  const pauseLabel = btn?.dataset.labelPause || '暂停动态';
  const resumeLabel = btn?.dataset.labelResume || '恢复动态';
  const pauseAria = btn?.dataset.ariaPause || '暂停首页动态画面';
  const resumeAria = btn?.dataset.ariaResume || '恢复首页动态画面';

  const syncButton = () => {
    if (!btn) return;
    btn.hidden = false;
    btn.textContent = paused ? resumeLabel : pauseLabel;
    btn.setAttribute('aria-pressed', String(paused));
    btn.setAttribute('aria-label', paused ? resumeAria : pauseAria);
  };

  // 模式 A：循环视频背景最高优先
  const video = document.getElementById('meadow-video') as HTMLVideoElement | null;
  if (video) {
    const applyVideo = () => {
      syncButton();
      if (paused) {
        video.pause();
      } else {
        const p = video.play();
        if (p && typeof p.catch === 'function') {
          p.catch(() => {
            paused = true;
            syncButton();
          });
        }
      }
    };
    btn?.addEventListener('click', () => {
      paused = !paused;
      writeSaved(paused);
      applyVideo();
    });
    reduceQuery.addEventListener('change', (e) => {
      paused = resolveInitialPaused({
        prefersReducedMotion: e.matches,
        savedState: readSaved(),
      });
      applyVideo();
    });
    applyVideo();
    return;
  }

  // 模式 B：Canvas2D 五层昼夜物理动态引擎
  const poster = document.getElementById('meadow-poster') as HTMLImageElement | null;
  const canvas = document.getElementById('meadow-canvas') as HTMLCanvasElement | null;
  const urls = parseLayerUrls(canvas?.dataset.layers);
  if (!poster || !canvas || !urls) {
    canvas?.remove();
    if (btn) btn.hidden = true;
    return;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    canvas.remove();
    if (btn) btn.hidden = true;
    return;
  }

  let tornDown = false;
  let ready = false;
  let shown = false;
  let loading = false;
  let inView = true;
  let raf = 0;
  let tSec = 0;
  let lastTs = 0;
  let lastTone: SkyTone | undefined;
  let layers: LoadedLayers | null = null;
  let whenShown: (() => void) | null = null;
  let currentTier: ViewportTier = getViewportTier(window.innerWidth);
  let tufts: readonly GrassTuftInstance[] = generateGrassTufts(currentTier);
  let io: IntersectionObserver | null = null;

  const wideQuery = window.matchMedia('(min-aspect-ratio: 9/5)');
  const cover = (width: number, height: number) =>
    computeCoverTransform(width, height, getFocalPoint(window.innerWidth, wideQuery.matches), MEADOW_REF);

  // 离屏缓冲：低分辨率天空、受光云层、月面、银河，都只在内容变化时重画
  let cloudCache: ReturnType<typeof buffer> = null;
  let cloudKey = '';
  let skyBuf: ReturnType<typeof buffer> = null;
  let skyImage: ImageData | null = null;
  let skyKey = '';
  let wash: Float32Array | null = null;
  let grain: CanvasPattern | null = null;
  let moonBuf: ReturnType<typeof buffer> = null;
  let moonKey = '';
  let milkyBuf: ReturnType<typeof buffer> = null;
  let milkyKey = '';
  let starGlow: HTMLCanvasElement[] | null = null;
  let stars: SkyStar[] | null = null;
  let starsRequested = false;
  const milkyWay = makeMilkyWay();
  // 鼠标在天空上时，附近的天光或星光微微亮起
  const pointer = { x: 0, y: 0, want: 0, now: 0 };

  let groundBuf: HTMLCanvasElement | null = null;
  let groundCtx: CanvasRenderingContext2D | null = null;

  const stopRaf = () => {
    if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
    lastTs = 0;
  };

  const syncTier = () => {
    const nextTier = getViewportTier(window.innerWidth);
    if (nextTier !== currentTier) {
      currentTier = nextTier;
      tufts = generateGrassTufts(currentTier);
    }
  };

  // 文字在参考坐标里的实际位置，决定柔光浓淡和月亮的避让
  const copy = hero.querySelector('.hero-copy');
  let textRegion: TextRegion | undefined;
  let viewTop = 0;
  const measureText = () => {
    if (!copy) return;
    const h = hero.getBoundingClientRect();
    const c = copy.getBoundingClientRect();
    const xf = cover(h.width, h.height);
    viewTop = Math.max(0, -xf.offsetY / xf.scale);
    const x = (v: number) => (v - h.left - xf.offsetX) / xf.scale;
    const y = (v: number) => (v - h.top - xf.offsetY) / xf.scale;
    textRegion = { x0: x(c.left), y0: y(c.top), x1: x(c.right), y1: y(c.bottom) };
  };
  measureText();

  let domKey = '';
  const applyHeroAtmosphereDom = (atmo: SkyAtmosphere) => {
    lastTone = atmo.titleTone;
    const key = [atmo.titleTone, atmo.phase, atmo.heroFadeMid, atmo.heroFadeStartPct, atmo.scrimAlpha, atmo.skyStops].join();
    if (key === domKey) return;
    domKey = key;
    // 分层素材到齐之前，先给白天底图罩上此刻的天色，夜里打开不会闪一下白天
    hero.style.setProperty('--sky-veil', atmo.nightFactor > 0.02 || atmo.groundMultiply !== '#ffffff'
      ? `linear-gradient(180deg, ${atmo.skyStops[0]}, ${atmo.skyStops[2]} 48%, ${atmo.groundMultiply} 62%)` : 'none');
    hero.dataset.skyTone = atmo.titleTone;
    hero.dataset.skyPhase = atmo.phase;
    hero.style.setProperty('--hero-title-ink', atmo.titleInk);
    hero.style.setProperty('--hero-scrim-rgb', atmo.scrimRgb);
    hero.style.setProperty('--hero-scrim-alpha', String(atmo.scrimAlpha));
    hero.style.setProperty('--hero-fade-mid', atmo.heroFadeMid);
    hero.style.setProperty('--hero-fade-start', `${atmo.heroFadeStartPct}%`);
    hero.style.setProperty('--hero-fade-mid-stop', `${atmo.heroFadeMidPct}%`);
  };

  const teardown = () => {
    if (tornDown) return;
    tornDown = true;
    ready = false;
    shown = false;
    loading = false;
    layers = null;
    cloudCache = skyBuf = moonBuf = milkyBuf = null;
    skyImage = null;
    wash = null;
    clearInterval(clockTimer);
    groundBuf = null;
    groundCtx = null;
    stopRaf();
    io?.disconnect();
    io = null;
    window.removeEventListener('resize', onResize);
    hero.removeEventListener('pointermove', onHeroMove);
    hero.removeEventListener('click', onHeroClick);
    skyLink?.removeEventListener('pointermove', onPointerMove);
    skyLink?.removeEventListener('pointerleave', onPointerLeave);
    document.removeEventListener('visibilitychange', onVisibility);
    btn?.removeEventListener('click', onToggleClick);
    reduceQuery.removeEventListener('change', onReduceChange);
    canvas.remove();
    if (btn) btn.hidden = true;
  };

  /** 云顶映天光、云底映日光：整体乘色后按原透明度裁回 */
  const getLitClouds = (atmo: SkyAtmosphere, source: HTMLImageElement): HTMLImageElement | HTMLCanvasElement => {
    if (atmo.cloudTop === '#ffffff' && atmo.cloudBase === '#ffffff') return source;
    cloudCache ??= buffer(1024, 256);
    if (!cloudCache) return source;
    const [c, g] = cloudCache;
    const key = atmo.cloudTop + atmo.cloudBase;
    if (key !== cloudKey) {
      cloudKey = key;
      g.globalCompositeOperation = 'source-over';
      g.clearRect(0, 0, 1024, 256);
      g.drawImage(source, 0, 0, 1024, 256);
      g.globalCompositeOperation = 'multiply';
      for (const { src } of CLOUD_SPRITES) {
        const light = g.createLinearGradient(0, src.y + src.h * 0.12, 0, src.y + src.h * 0.85);
        light.addColorStop(0, atmo.cloudTop);
        light.addColorStop(1, atmo.cloudBase);
        g.fillStyle = light;
        g.fillRect(src.x, src.y, src.w, src.h);
      }
      g.globalCompositeOperation = 'destination-in';
      g.drawImage(source, 0, 0, 1024, 256);
    }
    return c;
  };

  const drawSky = (target: Ctx, atmo: SkyAtmosphere, moon: MoonState, moonAlpha: number) => {
    skyBuf ??= buffer(SKY_W, SKY_H);
    if (!skyBuf) return;
    const [c, g] = skyBuf;
    const strength = 0.34 * moon.lit * moonAlpha;
    const key = [atmo.minutesOfDay.toFixed(1), strength.toFixed(3)].join();
    if (key !== skyKey) {
      skyKey = key;
      skyImage ??= g.createImageData(SKY_W, SKY_H);
      wash ??= makeWash(SKY_W, SKY_H);
      paintSky({ atmo, moon: { x: moon.x, y: moon.y, strength } }, SKY_W, SKY_H, skyImage.data, wash);
      g.putImageData(skyImage, 0, 0);
    }
    target.imageSmoothingQuality = 'high';
    target.drawImage(c, 0, 0, MEADOW_REF.width, SKY_HEIGHT);
    // 细颗粒：打散 8 位色阶的条带，也接近画纸质感
    if (!grain) {
      const tile = buffer(128, 128);
      if (tile) {
        const img = tile[1].createImageData(128, 128);
        for (let i = 0; i < img.data.length; i += 4) {
          img.data[i] = img.data[i + 1] = img.data[i + 2] = 128 + (Math.random() + Math.random() - 1) * 110;
          img.data[i + 3] = 255;
        }
        tile[1].putImageData(img, 0, 0);
        grain = target.createPattern(tile[0], 'repeat');
      }
    }
    if (grain) {
      target.save();
      target.globalCompositeOperation = 'overlay';
      target.globalAlpha = 0.06;
      target.fillStyle = grain;
      target.fillRect(0, 0, MEADOW_REF.width, SKY_HEIGHT);
      target.restore();
    }
  };

  const getStarGlow = () => {
    if (!starGlow) {
      starGlow = STAR_TINTS.map((tint) => {
        const c = createBuffer(32, 32);
        const g = c.getContext('2d');
        if (g) {
          const { r, g: gg, b } = { r: parseInt(tint.slice(1, 3), 16), g: parseInt(tint.slice(3, 5), 16), b: parseInt(tint.slice(5, 7), 16) };
          const halo = g.createRadialGradient(16, 16, 0, 16, 16, 16);
          halo.addColorStop(0, `rgba(${r}, ${gg}, ${b}, 0.9)`);
          halo.addColorStop(0.22, `rgba(${r}, ${gg}, ${b}, 0.28)`);
          halo.addColorStop(1, `rgba(${r}, ${gg}, ${b}, 0)`);
          g.fillStyle = halo;
          g.fillRect(0, 0, 32, 32);
        }
        return c;
      });
    }
    return starGlow;
  };

  /** 逐颗画星；reach > 0 时只画首屏上沿以外、往上 reach 之内的星，越高越淡 */
  const drawStarPoints = (g: Ctx, atmo: SkyAtmosphere, clock: SkyClock, t: number, still: boolean, top = 0, reach = 0) => {
    if (!stars) return;
    const glow = getStarGlow();
    const sinL = Math.sin(clock.siderealRad), cosL = Math.cos(clock.siderealRad);
    const at = { x: 0, y: 0, sinAlt: 0 };
    g.save();
    for (let i = 0; i < stars.length; i++) {
      const star = stars[i];
      if (!projectStar(star, sinL, cosL, at, reach || undefined)) continue;
      if (reach && at.y >= top) continue;
      // 暮色里亮星先出现；越近地平线越暗、越闪
      const emerge = Math.min(1, Math.max(0, atmo.starAlpha * 7 - star.mag - 0.6));
      if (emerge <= 0) continue;
      const extinction = Math.min(1, 0.25 + at.sinAlt * 2);
      const twinkle = still ? 1 : 1 - (0.05 + 0.2 * (1 - at.sinAlt)) * (0.5 + 0.5 * Math.sin(t * (1.1 + (i % 7) * 0.23) + i * 2.4));
      let lift = 1;
      if (pointer.now > 0.01) {
        const d2 = ((at.x - pointer.x) ** 2 + (at.y - pointer.y) ** 2) / 150 ** 2;
        lift = 1 + 0.75 * pointer.now * Math.exp(-d2);
      }
      const bright = 1.12 - star.mag * 0.155;
      const fade = reach ? Math.max(0, 1 - (top - at.y) / reach) : 1;
      g.globalAlpha = Math.min(1, bright * emerge * extinction * twinkle * lift) * fade;
      const r = Math.max(0.62, 1.95 - star.mag * 0.29) * (0.6 + 0.4 * lift);
      if (star.mag < 2.6) {
        const h = r * (star.mag < 1 ? 5.4 : 4.2);
        g.drawImage(glow[star.tint], at.x - h, at.y - h, h * 2, h * 2);
      }
      g.fillStyle = STAR_TINTS[star.tint];
      g.beginPath();
      g.arc(at.x, at.y, r * 0.8, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  };

  const drawMilkyWay = (target: Ctx, atmo: SkyAtmosphere, clock: SkyClock) => {
    if (!stars || atmo.starAlpha <= 0.35) return;
    const glow = getStarGlow();
    const sinL = Math.sin(clock.siderealRad), cosL = Math.cos(clock.siderealRad);
    const at = { x: 0, y: 0, sinAlt: 0 };

    // 银河：先叠进低分辨率小图，再整张淡淡提亮
    milkyBuf ??= buffer(336, 128);
    if (milkyBuf && atmo.starAlpha > 0.35) {
      const [c, g] = milkyBuf;
      const key = clock.siderealRad.toFixed(3);
      if (key !== milkyKey) {
        milkyKey = key;
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, 336, 128);
        g.globalCompositeOperation = 'lighter';
        g.scale(0.25, 0.25);
        for (const p of milkyWay) {
          if (!projectStar(p, sinL, cosL, at, p.size)) continue;
          g.globalAlpha = 0.16 * p.glow * Math.min(1, at.sinAlt * 2.2);
          const s = p.size * 2;
          // 用柔光星芒贴图放大当云斑
          g.drawImage(glow[1], at.x - s, at.y - s, s * 2, s * 2);
        }
      }
      target.save();
      target.globalCompositeOperation = 'screen';
      target.globalAlpha = 0.62 * ((atmo.starAlpha - 0.35) / 0.65) ** 1.5;
      target.drawImage(c, 0, 0, MEADOW_REF.width, SKY_HEIGHT);
      target.restore();
    }
  };

  const drawSunAndMoon = (target: Ctx, atmo: SkyAtmosphere, clock: SkyClock, moon: MoonState, moonAlpha: number) => {
    const { x, y } = atmo.sun;
    if (y < 470 && y > -120 && atmo.nightFactor < 0.7) {
      const low = Math.min(1, Math.max(0, (y - 90) / 340));
      const r = 17 + 7 * low;
      target.save();
      target.globalCompositeOperation = 'screen';
      const bloom = target.createRadialGradient(x, y, r * 0.6, x, y, r * 7);
      bloom.addColorStop(0, atmo.sunColor);
      bloom.addColorStop(0.3, `${atmo.sunColor}55`);
      bloom.addColorStop(1, `${atmo.sunColor}00`);
      target.globalAlpha = 0.5;
      target.fillStyle = bloom;
      target.fillRect(x - r * 7, y - r * 7, r * 14, r * 14);
      target.globalCompositeOperation = 'source-over';
      target.globalAlpha = 0.96;
      // 日轮永远比周围的霞光亮，只在边缘柔化，低空时略带暖黄
      const warm = Math.round(low * 38);
      const face = `255, ${251 - warm / 2}, ${238 - warm * 1.6}`;
      const disc = target.createRadialGradient(x, y, 0, x, y, r * 1.12);
      disc.addColorStop(0, `rgba(${face}, 1)`);
      disc.addColorStop(0.78, `rgba(${face}, 0.98)`);
      disc.addColorStop(1, `rgba(${face}, 0)`);
      target.fillStyle = disc;
      target.fillRect(x - r * 1.2, y - r * 1.2, r * 2.4, r * 2.4);
      target.restore();
    }
    if (moonAlpha > 0.01) drawMoon(target, clock, moon, moonAlpha);
  };

  const drawMoon = (target: Ctx, clock: SkyClock, moon: MoonState, alpha: number, veiled = false) => {
    moonBuf ??= buffer(112, 112);
    if (!moonBuf) return;
    const key = clock.moonAge.toFixed(3);
    if (key !== moonKey) {
      moonKey = key;
      paintMoon(moonBuf[1], 112, moon);
    }
    target.save();
    // 暮色里的月亮是叠在天光上的，用 screen 才不会比天空还灰
    if (alpha < 0.98 && !veiled) target.globalCompositeOperation = 'screen';
    target.globalAlpha = alpha;
    target.translate(moon.x, moon.y);
    target.rotate(moon.tilt);
    target.drawImage(moonBuf[0], -20, -20, 40, 40);
    target.restore();
  };

  const drawTuftTo = (
    target: CanvasRenderingContext2D,
    tuft: GrassTuftInstance,
    t: number,
    nightFactor: number,
  ) => {
    if (!layers) return;
    const sp = FLORA_SPRITES[tuft.spriteIndex % FLORA_SPRITES.length];
    const wave1 = Math.sin(
      tuft.x * MEADOW_MOTION.windSpaceFreq1 - t * MEADOW_MOTION.windTimeFreq1 + tuft.phase,
    );
    const wave2 = Math.sin(
      tuft.x * MEADOW_MOTION.windSpaceFreq2 - t * MEADOW_MOTION.windTimeFreq2 + tuft.y * 0.01,
    );
    const wind = wave1 * 0.68 + wave2 * 0.32;
    const angleRad = ((wind * tuft.swayAmpDeg + 2.2) * Math.PI) / 180;
    const skew = Math.tan(angleRad);
    const pressY = 1 - Math.abs(wind) * 0.045;

    const w = sp.baseW * tuft.scale;
    const h = sp.baseH * tuft.scale;

    target.save();
    target.translate(tuft.x, tuft.y);
    target.transform(tuft.flipX, 0, skew, pressY, 0, 0);
    // 夜晚略压低高光草簇对比，融进夜色草海
    target.globalAlpha = Math.max(0.7, Math.min(1, 0.92 + tuft.brightnessDelta - nightFactor * 0.1));
    target.drawImage(
      layers.floraAtlas,
      sp.src.x,
      sp.src.y,
      sp.src.w,
      sp.src.h,
      -w * sp.anchorX,
      -h * sp.anchorY,
      w,
      h,
    );
    target.restore();
  };

  const drawCottageWindows = (atmo: SkyAtmosphere, t: number) => {
    if (atmo.windowGlow <= 0.01) return;
    const flicker = 0.96 + 0.04 * Math.sin(t * 1.7 + 0.5);
    const intensity = atmo.windowGlow * flicker;

    ctx.save();
    for (const win of COTTAGE_WINDOWS) {
      const cx = win.x + win.w / 2;
      const cy = win.y + win.h / 2;

      // 外层柔和暖黄溢光（screen 混合，绝不发脏）
      ctx.globalCompositeOperation = 'screen';
      const glow = ctx.createRadialGradient(cx, cy, 2, cx, cy, win.glowRadius);
      glow.addColorStop(0, `rgba(255, 212, 118, ${0.42 * intensity})`);
      glow.addColorStop(0.45, `rgba(255, 184, 77, ${0.18 * intensity})`);
      glow.addColorStop(1, 'rgba(255, 184, 77, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, win.glowRadius, 0, Math.PI * 2);
      ctx.fill();

      // 内层暖黄灯芯
      ctx.globalCompositeOperation = 'source-over';
      const core = ctx.createLinearGradient(win.x, win.y, win.x, win.y + win.h);
      core.addColorStop(0, `rgba(255, 234, 168, ${0.88 * intensity})`);
      core.addColorStop(1, `rgba(255, 185, 82, ${0.76 * intensity})`);
      ctx.fillStyle = core;
      ctx.fillRect(win.x, win.y, win.w, win.h);
    }
    ctx.restore();
  };

  const drawClouds = (target: Ctx, atmo: SkyAtmosphere, source: HTMLImageElement, t: number) => {
    const cloudSrc = getLitClouds(atmo, source);
    for (const cloud of CLOUD_SPRITES) {
      const baseSpeed =
        cloud.layer === 'far' ? MEADOW_MOTION.farCloudSpeedPx : MEADOW_MOTION.nearCloudSpeedPx;
      const cx = sampleCloudX(cloud.initialX, baseSpeed * cloud.speedFactor, t, cloud.drawW);
      const bob = Math.sin(t * 0.45 + cloud.initialX * 0.01) * 1.4;
      target.save();
      target.globalAlpha = cloud.alpha * atmo.cloudAlpha;
      target.drawImage(
        cloudSrc,
        cloud.src.x,
        cloud.src.y,
        cloud.src.w,
        cloud.src.h,
        cx - cloud.drawW / 2,
        cloud.y + bob,
        cloud.drawW,
        cloud.drawH,
      );
      target.restore();
    }
  };

  /** 此刻的月亮和它的浓淡 */
  const moonNow = (clock: SkyClock, atmo: SkyAtmosphere) => {
    const moon = moonState(clock.sceneMinutes, clock.moonAge, textRegion, viewTop);
    return { moon, moonAlpha: moon.visible ? Math.min(1, Math.max(0, (atmo.nightFactor - 0.6) / 0.16)) : 0 };
  };

  const drawScene = (t: number, still = false) => {
    if (!layers || tornDown) return;
    const clock = currentClock();
    const atmo = sampleSkyAtmosphere(clock.sceneMinutes, lastTone, textRegion);
    applyHeroAtmosphereDom(atmo);
    requestStars(atmo);
    const { moon, moonAlpha } = moonNow(clock, atmo);

    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const rect = hero.getBoundingClientRect();
    const cw = Math.max(1, Math.round(rect.width * dpr));
    const ch = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }

    const xf = cover(cw, ch);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    ctx.save();
    ctx.translate(xf.offsetX, xf.offsetY);
    ctx.scale(xf.scale, xf.scale);

    // L0 天空 → 星空 → 日月，都在云的后面
    drawSky(ctx, atmo, moon, moonAlpha);
    drawMilkyWay(ctx, atmo, clock);
    if (atmo.starAlpha >= 0.01) drawStarPoints(ctx, atmo, clock, t, still);
    drawSunAndMoon(ctx, atmo, clock, moon, moonAlpha);
    if (pointer.now > 0.01) {
      const halo = ctx.createRadialGradient(pointer.x, pointer.y, 0, pointer.x, pointer.y, 190);
      halo.addColorStop(0, `rgba(255, 246, 224, ${pointer.now * (0.3 - 0.21 * atmo.nightFactor)})`);
      halo.addColorStop(1, 'rgba(255, 246, 224, 0)');
      ctx.fillStyle = halo;
      ctx.fillRect(pointer.x - 190, pointer.y - 190, 380, 380);
    }

    // L1 双层飘云，位于远山与小屋后方
    drawClouds(ctx, atmo, layers.clouds, t);

    // 月光透过薄云
    if (moonAlpha > 0.98) drawMoon(ctx, clock, moon, 0.7, true);

    // L2 + L3：白昼跳过离屏 multiply；黄昏/夜晚用透明离屏 multiply + destination-in 100% 保护山脊羽化与天空
    const isDaySkip = atmo.groundMultiply === '#ffffff';
    const drawGroundLayers = (target: CanvasRenderingContext2D) => {
      // L2 静止中景骨架
      target.drawImage(layers!.midground, 0, 0, MEADOW_REF.width, MEADOW_REF.height);

      // L3a 地面联动云影（夜晚随日光自然消隐）
      const shadowAlpha = 0.065 * (1 - atmo.nightFactor);
      if (shadowAlpha > 0.005) {
        target.save();
        target.globalCompositeOperation = 'multiply';
        for (const cloud of CLOUD_SPRITES) {
          if (cloud.layer !== 'near') continue;
          const sx = sampleCloudX(
            cloud.initialX,
            MEADOW_MOTION.shadowSpeedPx * cloud.speedFactor,
            t,
            cloud.drawW,
          );
          const sy = cloud.id === 'near1' ? 565 : 618;
          const rx = cloud.drawW * 0.72;
          const ry = 58;
          const g = target.createRadialGradient(sx, sy, 20, sx, sy, rx);
          g.addColorStop(0, `rgba(72, 92, 76, ${shadowAlpha})`);
          g.addColorStop(1, 'rgba(72, 92, 76, 0)');
          target.fillStyle = g;
          target.beginPath();
          target.ellipse(sx, sy, rx, ry, 0, 0, Math.PI * 2);
          target.fill();
        }
        target.restore();
      }

      // L3b 背景点缀草簇与野花
      for (const tuft of tufts) {
        if (!tuft.isForeground) drawTuftTo(target, tuft, t, atmo.nightFactor);
      }
    };

    if (isDaySkip) {
      drawGroundLayers(ctx);
    } else {
      if (!groundBuf) {
        groundBuf = createBuffer(MEADOW_REF.width, MEADOW_REF.height);
        groundCtx = groundBuf.getContext('2d');
      }
      if (groundCtx) {
        groundCtx.setTransform(1, 0, 0, 1, 0, 0);
        groundCtx.globalCompositeOperation = 'source-over';
        groundCtx.clearRect(0, 0, MEADOW_REF.width, MEADOW_REF.height);
        drawGroundLayers(groundCtx);

        // 仅在离屏内对 L2+L3 像素执行 multiply，再以原 Alpha 裁回，绝对保护天空与 1.5px 山脊羽化
        groundCtx.globalCompositeOperation = 'multiply';
        groundCtx.fillStyle = atmo.groundMultiply;
        groundCtx.fillRect(0, 0, MEADOW_REF.width, MEADOW_REF.height);

        groundCtx.globalCompositeOperation = 'destination-in';
        groundCtx.drawImage(layers.midground, 0, 0, MEADOW_REF.width, MEADOW_REF.height);
        // 同步保留草尖超出中景的像素不透明
        groundCtx.globalCompositeOperation = 'source-over';

        // 低角度日光擦过山脊
        if (atmo.groundGlow > 0.01) {
          const { x: sx } = atmo.sun;
          groundCtx.save();
          groundCtx.globalCompositeOperation = 'source-atop';
          groundCtx.translate(sx, 440);
          groundCtx.scale(1, 0.34);
          const rimLight = groundCtx.createRadialGradient(0, 0, 0, 0, 0, 430);
          rimLight.addColorStop(0, `${atmo.sunColor}8c`);
          rimLight.addColorStop(0.4, `${atmo.sunColor}38`);
          rimLight.addColorStop(1, `${atmo.sunColor}00`);
          groundCtx.globalAlpha = atmo.groundGlow;
          groundCtx.fillStyle = rimLight;
          groundCtx.fillRect(-430, -430, 860, 860);
          groundCtx.restore();
        }

        // M3 小屋白墙暖中性微提亮（防冷靛 multiply 把白墙乘青，椭圆缩放径向渐变零硬边）
        if (atmo.cottageWarmLift > 0.01) {
          const cg = COTTAGE_NIGHT_GUARD;
          groundCtx.save();
          groundCtx.globalCompositeOperation = 'source-atop';
          groundCtx.translate(cg.cx, cg.cy);
          groundCtx.scale(1, cg.ry / cg.rx);
          const lg = groundCtx.createRadialGradient(0, 0, 16, 0, 0, cg.rx);
          lg.addColorStop(0, cg.color);
          lg.addColorStop(1, 'rgba(255, 244, 224, 0)');
          groundCtx.globalAlpha = Math.min(cg.maxAlpha, atmo.cottageWarmLift * cg.maxAlpha * 0.72);
          groundCtx.fillStyle = lg;
          groundCtx.beginPath();
          groundCtx.arc(0, 0, cg.rx, 0, Math.PI * 2);
          groundCtx.fill();
          groundCtx.restore();
        }

        ctx.drawImage(groundBuf, 0, 0);
      } else {
        drawGroundLayers(ctx);
      }
    }

    // 小屋 5 扇暖黄窗灯与柔和溢光（绘于 multiply 之后，保持温暖透亮）
    drawCottageWindows(atmo, t);

    // L3c 极克制微粒（白天暖阳花絮，夜晚极淡微光）
    for (const p of POLLEN) {
      const px =
        ((p.x + t * p.vx + Math.sin(t * 1.1 + p.phase) * 14) % (MEADOW_REF.width + 40)) - 20;
      const py = p.y + Math.sin(t * 0.9 + p.phase) * 12;
      const a = (0.28 + 0.22 * Math.sin(t * 1.5 + p.phase)) * (1 - atmo.nightFactor * 0.45);
      ctx.fillStyle = atmo.nightFactor > 0.5 ? `rgba(255, 232, 168, ${a})` : `rgba(255, 248, 224, ${a})`;
      ctx.beginPath();
      ctx.arc(px, py, p.r * 0.55, 0, Math.PI * 2);
      ctx.fill();
    }

    // L4 小猫和脚边的草，一起吃环境光
    layers.cat.draw(ctx, t, atmo, (g) => {
      for (const tuft of tufts) {
        if (tuft.isForeground) drawTuftTo(g, tuft, t, atmo.nightFactor);
      }
    });

    ctx.restore();
  };

  const tick = (ts: number) => {
    if (tornDown || !ready || paused || !inView || document.hidden) {
      raf = 0;
      lastTs = 0;
      return;
    }
    if (lastTs) {
      const dt = Math.min((ts - lastTs) / 1000, MEADOW_MOTION.maxDeltaSec);
      tSec += dt;
      arrivalLeft = Math.max(0, arrivalLeft - dt);
      pointer.now += (pointer.want - pointer.now) * Math.min(1, dt * 7);
    }
    lastTs = ts;
    drawScene(tSec, false);
    raf = requestAnimationFrame(tick);
  };

  const scheduleLoop = () => {
    stopRaf();
    if (!tornDown && ready && !paused && inView && !document.hidden) {
      raf = requestAnimationFrame(tick);
    }
  };

  const revealCanvas = (startAnimation: boolean) => {
    if (tornDown || !ready) return;
    syncTier();
    if (!shown) {
      drawScene(tSec, !startAnimation);
      canvas.classList.add('is-ready');
      shown = true;
      whenShown?.();
    }
    if (startAnimation && !paused) {
      scheduleLoop();
    }
  };

  const onResize = () => {
    if (tornDown) return;
    syncTier();
    measureText();
    if (ready && shown) drawScene(tSec, paused);
  };

  const onVisibility = () => {
    if (document.hidden) stopRaf();
    else if (shown && !paused) scheduleLoop();
  };

  // 星表只在天色够暗时才下载，白天访问不多花流量
  const requestStars = (atmo: SkyAtmosphere) => {
    if (starsRequested || atmo.starAlpha < 0.01) return;
    starsRequested = true;
    import('../config/star-catalog').then(
      ({ STAR_DATA }) => {
        stars = decodeStars(STAR_DATA);
        if (shown && !raf) drawScene(tSec, paused);
      },
      () => {}, // 取不到就只是少了星星
    );
  };

  const toScene = (e: MouseEvent, rect: DOMRect) => {
    const xf = cover(rect.width, rect.height);
    return { x: (e.clientX - rect.left - xf.offsetX) / xf.scale, y: (e.clientY - rect.top - xf.offsetY) / xf.scale, scale: xf.scale };
  };

  // 逗猫：鼠标停一会儿会回头，点一下立刻回头。它只是摆设，不抢天空和链接的点击
  let petTimer = 0;
  const onCat = (e: MouseEvent, minPx: number) => {
    if (!layers || !shown || paused || (e.target instanceof Element && e.target.closest('a, button'))) return null;
    const at = toScene(e, hero.getBoundingClientRect());
    // 手指点得没那么准：命中范围至少补到 44 像素宽
    return layers.cat.hit(at.x, at.y, Math.max(0, (minPx / at.scale - 42) / 2)) ? layers.cat : null;
  };
  const onHeroMove = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    if (!onCat(e, 0)) {
      clearTimeout(petTimer);
      petTimer = 0;
    } else petTimer ||= window.setTimeout(() => layers && !paused && layers.cat.touch('hover'), 300);
  };
  const onHeroClick = (e: MouseEvent) => {
    clearTimeout(petTimer);
    onCat(e, 60)?.touch('tap');
  };

  const skyLink = document.getElementById('sky-link');
  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    const rect = hero.getBoundingClientRect();
    const at = toScene(e, rect);
    pointer.x = at.x;
    pointer.y = at.y;
    pointer.want = 1;
  };
  const onPointerLeave = () => {
    pointer.want = 0;
  };

  // 暂停或减少动态时画面不动，但时间照走：每分钟换一次天色
  const clockTimer = setInterval(() => {
    if (tornDown || document.hidden || !paused || debugMinutes !== null) return;
    const clock = currentClock();
    if (ready && shown) drawScene(tSec, true);
    else if (!isDaylightPosterWindow(clock.sceneMinutes)) void loadLayeredAssets(true);
  }, 60000);

  const loadLayeredAssets = async (staticSingleFrame = false) => {
    if (tornDown || ready || loading) return;
    loading = true;
    const isCompact = window.matchMedia(`(max-width: ${MEADOW_BREAKPOINTS.tabletMax}px)`).matches;
    const midgroundUrl = isCompact ? urls.midgroundMobile : urls.midgroundDesktop;
    try {
      const [midground, clouds, floraAtlas, catRig, { createCat }] = await Promise.all([
        loadImage(midgroundUrl),
        loadImage(urls.clouds),
        loadImage(urls.floraAtlas),
        loadImage(urls.catRig),
        import('./meadow-cat'),
      ]);
      if (tornDown) return;
      layers = { midground, clouds, floraAtlas, cat: createCat(catRig) };
      ready = true;
      loading = false;
      syncButton();
      if (!paused) {
        revealCanvas(true);
      } else if (staticSingleFrame) {
        arrivalLeft = 0;
        // 减动效窗外时刻：精准渲染 1 帧静态昼夜画面，绝不启动 rAF
        revealCanvas(false);
      }
    } catch {
      teardown();
    }
  };

  const onToggleClick = () => {
    if (tornDown) return;
    paused = !paused;
    writeSaved(paused);
    syncButton();
    if (paused) {
      stopRaf();
      arrivalLeft = 0; // 停下就停在此刻，不停在半路的天色
      if (ready && shown) drawScene(tSec, true);
    } else if (ready) {
      revealCanvas(true);
    } else {
      void loadLayeredAssets(false);
    }
  };

  const onReduceChange = (e: MediaQueryListEvent) => {
    if (tornDown) return;
    paused = resolveInitialPaused({
      prefersReducedMotion: e.matches,
      savedState: readSaved(),
    });
    syncButton();
    if (paused) {
      stopRaf();
      arrivalLeft = 0; // 停下就停在此刻，不停在半路的天色
      if (ready && shown) drawScene(tSec, true);
    } else if (ready) {
      revealCanvas(true);
    } else {
      void loadLayeredAssets(false);
    }
  };

  window.addEventListener('resize', onResize, { passive: true });
  hero.addEventListener('pointermove', onHeroMove, { passive: true });
  hero.addEventListener('click', onHeroClick);
  skyLink?.addEventListener('pointermove', onPointerMove, { passive: true });
  skyLink?.addEventListener('pointerleave', onPointerLeave);
  document.addEventListener('visibilitychange', onVisibility);
  btn?.addEventListener('click', onToggleClick);
  reduceQuery.addEventListener('change', onReduceChange);

  if (typeof IntersectionObserver !== 'undefined') {
    io = new IntersectionObserver(
      (entries) => {
        inView = entries.some((e) => e.isIntersecting);
        if (inView && shown && !paused) scheduleLoop();
        else stopRaf();
      },
      { threshold: 0.01 },
    );
    io.observe(hero);
  }

  // 先把此刻的天色交给 CSS，再等底图解码、拉分层素材；减少动态时白昼直接用底图
  if (paused) arrivalLeft = 0;
  const clock = currentClock();
  applyHeroAtmosphereDom(sampleSkyAtmosphere(clock.sceneMinutes, lastTone, textRegion));
  void waitPoster(poster).then(() => {
    if (tornDown) return;
    measureText();
    syncButton();
    if (!paused) {
      void loadLayeredAssets(false);
    } else if (!isDaylightPosterWindow(clock.sceneMinutes)) {
      void loadLayeredAssets(true);
    }
  });

  return {
    // 系统要求减少动态时，就算手动恢复了首页动态，也不做整屏移动
    live: () => shown && !paused && !tornDown && !reduceQuery.matches,
    onShown(run) {
      if (shown) run();
      else whenShown = run;
    },
    lookUp() {
      if (!layers || !shown || tornDown) return null;
      layers.cat.touch('up');
      pointer.want = 0;
      const clock = currentClock();
      const atmo = sampleSkyAtmosphere(clock.sceneMinutes, lastTone, textRegion);
      const { moon, moonAlpha } = moonNow(clock, atmo);
      const source = layers.clouds;
      const rect = hero.getBoundingClientRect();
      const xf = cover(rect.width, rect.height);
      return {
        cloudAlpha: atmo.cloudAlpha,
        clouds: getLitClouds(atmo, source),
        edge(g, width, rows) {
          const k = width / rect.width;
          g.save();
          g.setTransform(k * xf.scale, 0, 0, xf.scale, k * xf.offsetX, xf.offsetY);
          drawSky(g, atmo, moon, moonAlpha);
          drawMilkyWay(g, atmo, clock);
          g.restore();
          return g.getImageData(0, 0, width, rows).data;
        },
        above(g, height, dpr) {
          g.save();
          g.setTransform(dpr * xf.scale, 0, 0, dpr * xf.scale, dpr * xf.offsetX, dpr * (height + xf.offsetY));
          if (atmo.starAlpha >= 0.01) drawStarPoints(g, atmo, clock, tSec, false, -xf.offsetY / xf.scale, height / xf.scale);
          drawSunAndMoon(g, atmo, clock, moon, moonAlpha);
          drawClouds(g, atmo, source, tSec);
          if (moonAlpha > 0.98) drawMoon(g, clock, moon, 0.7, true);
          g.restore();
        },
      };
    },
  };
}

/** 点天空抬头进天文页。新标签页、暂停、减少动态、素材没到齐时都是普通跳转 */
export function initSkyLink(scene: MeadowScene | undefined) {
  const link = document.getElementById('sky-link') as HTMLAnchorElement | null;
  const hero = document.getElementById('meadow-hero');
  const page = hero?.closest<HTMLElement>('.hub-page');
  if (!link || !hero || !page || !scene) return;
  let loading: Promise<SkyFlight | null> | undefined;
  const load = () => (loading ??= import('./sky-flight').then((m) => m.createFlight(link, hero, page), () => null));
  scene.onShown(() => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(load, { timeout: 4000 });
    else setTimeout(load, 1500);
  });

  // 有进入的意思时先把下一页和照片取来
  const warm = () => {
    if (scene.live()) void load().then((flight) => flight?.warm());
  };
  let intent = 0;
  link.addEventListener('pointerenter', (e) => {
    if (e.pointerType === 'mouse') intent = window.setTimeout(warm, 150);
  });
  link.addEventListener('pointerleave', () => clearTimeout(intent));
  link.addEventListener('pointerdown', warm);
  link.addEventListener('focus', warm);

  let pressed = 0; // 点下去的时刻；0 表示没有在等过渡代码
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape') pressed = 0;
  });
  link.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !scene.live()) return;
    e.preventDefault();
    if (pressed) return;
    const mine = (pressed = performance.now());
    // 键盘触发时没有坐标，不画光晕
    const at = e.detail === 0 ? null : { x: e.clientX, y: e.clientY };
    void Promise.race([load(), new Promise<null>((done) => setTimeout(done, 150, null))]).then((flight) => {
      if (pressed !== mine) return;
      pressed = 0;
      const view = flight && scene.live() ? scene.lookUp() : null;
      try {
        if (!flight || !view) throw new Error('not ready');
        flight.fly(view, at, mine);
      } catch {
        window.location.assign(link.href);
      }
    });
  });
}

initSkyLink(initMeadow());
