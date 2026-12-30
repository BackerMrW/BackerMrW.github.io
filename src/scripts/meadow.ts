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
  NARROW_VIEW,
  getViewportTier,
  groundColor,
  isDaylightPosterWindow,
  paintSky,
  parseDebugSkyMinutes,
  parseLayerUrls,
  parseWinterLayerUrls,
  resolvePlace,
  resolveSkyClock,
  resolveInitialPaused,
  sampleCloudX,
  sampleSkyAtmosphere,
  type GrassTuftInstance,
  type Season,
  type SkyAtmosphere,
  type SkyClock,
  isRoofTime,
  type SkyTone,
  type TextRegion,
  type ViewportTier,
} from '../config/meadow-scene';
import type { MeadowCat } from './meadow-cat';
import type { SnowShelter, WinterScene } from './meadow-winter';
import type { FlightScene, SkyFlight, SkyGoal } from './sky-flight';
import type { SkyAim } from './sky-targets';
import type { SkySnapshot } from '../config/sky-hit';
import type { Moon, Night, NightView } from './night-sky';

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

/** 首次出现时，天空从一个多小时前流到此刻 */
const ARRIVAL = { minutes: 80, seconds: 5 } as const;
const SKY_W = 168;
const SKY_H = 64;

interface LoadedLayers {
  midground: HTMLImageElement;
  clouds: HTMLImageElement;
  floraAtlas: HTMLImageElement | null;
  cat: MeadowCat;
  winter: WinterScene | null;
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
  /** 交出抬头过渡需要的画面数据 */
  lookUp(): FlightScene | null;
  /** 指针下的天空取样；未接管、在小猫身上、或此刻不可能有目标时为 null */
  probe(e: MouseEvent): SkySnapshot | null;
  /** 仅用于冷启动等待时的点击处柔光 */
  glow(e: MouseEvent | null): void;
}

export function initMeadow(): MeadowScene | undefined {
  const hero = document.getElementById('meadow-hero');
  const btn = document.getElementById('breeze-toggle') as HTMLButtonElement | null;
  if (!hero) return;

  const reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const debugMinutes = allowDebugSkyTime() ? parseDebugSkyMinutes(window.location.search) : null;
  let arrivalLeft: number = debugMinutes === null ? ARRIVAL.seconds : 0;

  // 本地可用 ?place=纬度,经度&at=ISO 时刻 查看任意地点和时间
  const query = new URLSearchParams(debugMinutes === null && allowDebugSkyTime() ? window.location.search : '');
  const place = query.has('place') ? resolvePlace(query.get('place'), true) : resolvePlace(document.querySelector<HTMLMetaElement>('meta[name="sky-place"]')?.content);
  const fixed = Date.parse(query.get('at') ?? '') || 0;
  if (fixed) arrivalLeft = 0;
  const currentClock = (settled = false): SkyClock => {
    if (debugMinutes !== null) return debugSkyClock(debugMinutes);
    const lag = settled ? 0 : ARRIVAL.minutes * (arrivalLeft / ARRIVAL.seconds) ** 3;
    return resolveSkyClock(place, fixed || Date.now() - lag * 60000);
  };
  let paused = resolveInitialPaused({
    prefersReducedMotion: reduceQuery.matches,
    savedState: readSaved(),
  });

  const pauseLabel = btn?.dataset.labelPause || '暂停动态';
  const resumeLabel = btn?.dataset.labelResume || '恢复动态';

  const syncButton = () => {
    if (!btn) return;
    btn.hidden = false;
    btn.textContent = paused ? resumeLabel : pauseLabel;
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
  const season: Season = hero.dataset.season === 'winter' ? 'winter' : 'meadow';
  const urls = parseLayerUrls(canvas?.dataset.layers);
  const winterUrls = season === 'winter' ? parseWinterLayerUrls(hero.dataset.winterLayers) : null;
  if (!poster || !canvas || !urls || (season === 'winter' && !winterUrls)) {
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
  const narrowQuery = window.matchMedia(NARROW_VIEW);
  const cover = (width: number, height: number) =>
    computeCoverTransform(width, height, getFocalPoint(narrowQuery.matches, wideQuery.matches), MEADOW_REF);

  // 离屏缓冲：低分辨率天空、受光云层、月面、银河，都只在内容变化时重画
  let cloudCache: ReturnType<typeof buffer> = null;
  let cloudKey = '';
  let skyBuf: ReturnType<typeof buffer> = null;
  let skyImage: ImageData | null = null;
  let skyKey = '';
  let wash: Float32Array | null = null;
  let grain: CanvasPattern | null = null;
  let night: Night | null = null;
  let nightRequested = false;
  let drawn: { view: NightView; moon: Moon | null } | null = null;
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

  // 文字和右下控件在参考坐标里的实际位置，决定柔光、月亮避让与飘雪避让
  const copy = hero.querySelector('.hero-copy');
  const controls = hero.querySelector('.scene-controls');
  let textRegion: TextRegion | undefined;
  let snowShelters: readonly SnowShelter[] = [];
  const windowShelters: readonly SnowShelter[] = COTTAGE_WINDOWS.map((w) => ({
    rect: { x: w.x - w.glowRadius * 0.6, y: w.y - w.glowRadius * 0.6, w: w.w + w.glowRadius * 1.2, h: w.h + w.glowRadius * 1.2 },
    weight: 0.3,
  }));
  const measureText = () => {
    if (!copy) return;
    const h = hero.getBoundingClientRect();
    const xf = cover(h.width, h.height);
    const toRect = (el: Element) => {
      const r = el.getBoundingClientRect();
      const x0 = (r.left - h.left - xf.offsetX) / xf.scale;
      const y0 = (r.top - h.top - xf.offsetY) / xf.scale;
      const x1 = (r.right - h.left - xf.offsetX) / xf.scale;
      const y1 = (r.bottom - h.top - xf.offsetY) / xf.scale;
      return { x0, y0, x1, y1, rect: { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) } };
    };
    const c = toRect(copy);
    textRegion = { x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1 };
    const next: SnowShelter[] = [{ rect: c.rect, weight: 0.15 }, ...windowShelters];
    if (controls) next.push({ rect: toRect(controls).rect, weight: 0.15 });
    snowShelters = next;
  };
  measureText();

  let domKey = '';
  let onRoof = false;
  const root = document.documentElement;
  const page = hero.closest<HTMLElement>('.hub-page');
  const applyHeroAtmosphereDom = (atmo: SkyAtmosphere, clock: SkyClock) => {
    lastTone = atmo.titleTone;
    // 开场天色快进时，小猫已经在此刻该在的地方
    onRoof = isRoofTime((arrivalLeft ? currentClock(true) : clock).sceneMinutes);
    const cat = onRoof ? 'roof' : 'lawn';
    if (hero.dataset.cat !== cat) hero.dataset.cat = cat;
    const nightStr = atmo.nightFactor.toFixed(3);
    const key = [atmo.titleTone, atmo.phase, atmo.heroFadeMid, atmo.groundMultiply, atmo.pageBg, nightStr, atmo.scrimAlpha, atmo.skyStops].join();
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
    root.style.setProperty('--hub-ground', groundColor(atmo, season));
    root.style.setProperty('--hub-bg', atmo.pageBg);
    page?.style.setProperty('--hub-bg', atmo.pageBg);
    page?.style.setProperty('--hub-night', nightStr);
  };

  const teardown = () => {
    if (tornDown) return;
    tornDown = true;
    ready = false;
    shown = false;
    loading = false;
    layers = null;
    cloudCache = skyBuf = null;
    night = null;
    drawn = null;
    skyImage = null;
    wash = null;
    clearInterval(clockTimer);
    groundBuf = null;
    groundCtx = null;
    stopRaf();
    io?.disconnect();
    io = null;
    window.removeEventListener('resize', onResize);
    resized?.disconnect();
    hero.removeEventListener('pointermove', onHeroMove);
    hero.removeEventListener('click', onHeroClick, true);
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

  const drawSky = (target: Ctx, atmo: SkyAtmosphere, moon: Moon | null) => {
    skyBuf ??= buffer(SKY_W, SKY_H);
    if (!skyBuf) return;
    const [c, g] = skyBuf;
    const strength = moon ? 0.22 * moon.lit * moon.halo : 0;
    const key = [atmo.minutesOfDay.toFixed(1), strength.toFixed(3), moon?.x.toFixed()].join();
    if (key !== skyKey) {
      skyKey = key;
      skyImage ??= g.createImageData(SKY_W, SKY_H);
      wash ??= makeWash(SKY_W, SKY_H);
      paintSky({ atmo, moon: moon ? { x: moon.x, y: moon.y, strength } : undefined }, SKY_W, SKY_H, skyImage.data, wash);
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

  const drawSunAndMoon = (target: Ctx, atmo: SkyAtmosphere, moon: Moon | null) => {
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
    if (moon) night?.drawMoon(target, moon);
  };

  const drawTuftTo = (
    target: CanvasRenderingContext2D,
    tuft: GrassTuftInstance,
    t: number,
    nightFactor: number,
  ) => {
    if (!layers?.floraAtlas) return;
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

  const drawCottageWindows = (atmo: SkyAtmosphere, t: number): number => {
    const baseGlow = season === 'winter' ? Math.max(atmo.windowGlow, 0.22) : atmo.windowGlow;
    if (baseGlow <= 0.01) return 0;
    const flicker = 0.96 + 0.04 * Math.sin(t * 1.7 + 0.5);
    const intensity = baseGlow * flicker;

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
    return intensity;
  };

  const drawClouds = (target: Ctx, atmo: SkyAtmosphere, source: HTMLImageElement, t: number) => {
    const cloudSrc = getLitClouds(atmo, source);
    for (const cloud of CLOUD_SPRITES) {
      const baseSpeed =
        cloud.layer === 'far' ? MEADOW_MOTION.farCloudSpeedPx : MEADOW_MOTION.nearCloudSpeedPx;
      const cx = sampleCloudX(cloud.initialX, baseSpeed * cloud.speedFactor, t, cloud.drawW);
      const bob = Math.sin(t * 0.45 + cloud.initialX * 0.01) * 1.4;
      target.save();
      target.globalAlpha = cloud.alpha * atmo.cloudAlpha * (1 - 0.5 * atmo.nightFactor);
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

  const nightView = (atmo: SkyAtmosphere, clock: SkyClock) => {
    const { width, height } = hero.getBoundingClientRect();
    const xf = cover(width, height);
    return { atmo, clock, text: textRegion, span: [-xf.offsetX / xf.scale, (width - xf.offsetX) / xf.scale] as const };
  };

  const drawScene = (t: number, still = false) => {
    if (!layers || tornDown) return;
    const clock = currentClock();
    const atmo = sampleSkyAtmosphere(clock.sceneMinutes, lastTone, textRegion, clock.lat < 0);
    applyHeroAtmosphereDom(atmo, clock);
    requestNight(atmo);
    const view = nightView(atmo, clock);
    const moon = night?.moon(view) ?? null;
    drawn = { view, moon };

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
    drawSky(ctx, atmo, moon);
    if (moon) night?.drawMilkyWay(ctx, view, moon, still);
    if (atmo.starAlpha >= 0.01) night?.drawStars(ctx, view, t, still, pointer);
    drawSunAndMoon(ctx, atmo, moon);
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
    if (moon) night?.drawMoon(ctx, moon, 0.7);

    // L2 + L3：白昼跳过离屏 multiply；黄昏/夜晚用透明离屏 multiply + destination-in 100% 保护山脊羽化与天空
    const isDaySkip = atmo.groundMultiply === '#ffffff';
    const drawGroundLayers = (target: CanvasRenderingContext2D) => {
      // L2 静止中景骨架
      target.drawImage(layers!.midground, 0, 0, MEADOW_REF.width, MEADOW_REF.height);

      // L3a 地面联动云影（冬季改用柔和蓝灰影，夜晚随日光自然消隐）
      const shadowAlpha = 0.065 * (1 - atmo.nightFactor);
      if (shadowAlpha > 0.005) {
        target.save();
        target.globalCompositeOperation = 'multiply';
        const rgb = season === 'winter' ? '92, 110, 142' : '72, 92, 76';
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
          g.addColorStop(0, `rgba(${rgb}, ${shadowAlpha})`);
          g.addColorStop(1, `rgba(${rgb}, 0)`);
          target.fillStyle = g;
          target.beginPath();
          target.ellipse(sx, sy, rx, ry, 0, 0, Math.PI * 2);
          target.fill();
        }
        target.restore();
      }

      // L3b 背景点缀草簇与野花（仅夏季）
      if (season !== 'winter') {
        for (const tuft of tufts) {
          if (!tuft.isForeground) drawTuftTo(target, tuft, t, atmo.nightFactor);
        }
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

    // 小屋 5 扇暖黄窗灯与柔和溢光（绘于 multiply 之后，保持温暖透亮）；冬季叠加雪地暖反光
    const winGlow = drawCottageWindows(atmo, t);
    if (layers.winter && winGlow > 0.01) layers.winter.drawGlow(ctx, winGlow);

    // L3c 极克制微粒（仅夏季；冬季由飘雪承担动态）
    if (season !== 'winter') {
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
    }

    // L4 小猫和脚边的草，一起吃环境光；画面静止时没有换位过程，直接在该在的地方
    if (still) layers.cat.settle();
    layers.cat.draw(ctx, t, atmo, onRoof, (g) => {
      if (season === 'winter') return;
      for (const tuft of tufts) {
        if (tuft.isForeground) drawTuftTo(g, tuft, t, atmo.nightFactor);
      }
    });

    // L5 冬季轻柔飘雪（系统要求减少动态时不画）
    if (layers.winter && !reduceQuery.matches) {
      layers.winter.drawSnow(ctx, t, {
        tier: currentTier,
        span: view.span,
        starAlpha: atmo.starAlpha,
        shelters: snowShelters,
      });
    }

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
      layers?.cat.settle();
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

  // 夜空只在天色够暗时才下载，白天访问不多花流量
  const requestNight = (atmo: SkyAtmosphere) => {
    if (nightRequested || atmo.starAlpha < 0.01) return;
    nightRequested = true;
    Promise.all([import('./night-sky'), loadImage(urls.milkyWay).catch(() => null)]).then(
      ([{ createNight }, map]) => {
        night = createNight(map);
        if (shown && !raf) drawScene(tSec, paused);
        void import('../config/star-faint').then(({ STAR_DATA }) => {
          night?.addFaint(STAR_DATA);
          if (shown && !raf) drawScene(tSec, paused);
        }, () => {});
      },
      () => {}, // 取不到就只是少了星星；只缺银河图时，星星月亮照常
    );
  };

  const toScene = (e: MouseEvent, rect: DOMRect) => {
    const xf = cover(rect.width, rect.height);
    return { x: (e.clientX - rect.left - xf.offsetX) / xf.scale, y: (e.clientY - rect.top - xf.offsetY) / xf.scale, scale: xf.scale };
  };

  // 逗猫：鼠标停一会儿或点一下会轻轻抖耳朵。它只是摆设，不抢天空和链接的点击
  const skyLink = document.getElementById('sky-link');
  let petTimer = 0;
  const onCat = (e: MouseEvent, minPx: number) => {
    const control = e.target instanceof Element ? e.target.closest('a, button, .scene-controls') : null;
    if (!layers || !shown || (control && control !== skyLink)) return null;
    const at = toScene(e, hero.getBoundingClientRect());
    // 手指点得没那么准：命中范围至少补到 44 像素宽
    return layers.cat.hit(at.x, at.y, minPx / at.scale) ? layers.cat : null;
  };
  const onHeroMove = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    const near = onCat(e, 44);
    skyLink?.style.setProperty('cursor', near ? 'default' : '');
    if (!near) {
      clearTimeout(petTimer);
      petTimer = 0;
    } else petTimer ||= window.setTimeout(() => layers && !paused && layers.cat.touch('hover'), 300);
  };
  const onHeroClick = (e: MouseEvent) => {
    clearTimeout(petTimer);
    const cat = onCat(e, (e as PointerEvent).pointerType === 'mouse' ? 44 : 60); // 鼠标和悬停用同一范围，手指放宽
    if (!cat) return;
    // 小猫夜里坐在屋脊上，背后就是可以点的天空：点到它只逗猫，不跳转
    if (e.target === skyLink) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (!paused) cat.touch('tap');
  };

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
    else if (!isDaylightPosterWindow(clock.sceneMinutes)) void loadLayeredAssets();
  }, 60000);

  const loadLayeredAssets = async () => {
    if (tornDown || ready || loading) return;
    loading = true;
    const isCompact = window.matchMedia(`(max-width: ${MEADOW_BREAKPOINTS.tabletMax}px)`).matches;
    try {
      if (season === 'winter' && winterUrls) {
        const midgroundUrl = isCompact ? winterUrls.midgroundMobile : winterUrls.midgroundDesktop;
        const [midground, clouds, winterCatImg, { createWinter }] = await Promise.all([
          loadImage(midgroundUrl),
          loadImage(urls.clouds),
          loadImage(winterUrls.cat),
          import('./meadow-winter'),
        ]);
        if (tornDown) return;
        const winter = createWinter(winterCatImg);
        layers = { midground, clouds, floraAtlas: null, cat: winter.cat, winter };
      } else {
        const midgroundUrl = isCompact ? urls.midgroundMobile : urls.midgroundDesktop;
        const [midground, clouds, floraAtlas, catRig, { createCat }] = await Promise.all([
          loadImage(midgroundUrl),
          loadImage(urls.clouds),
          loadImage(urls.floraAtlas),
          loadImage(urls.catRig),
          import('./meadow-cat'),
        ]);
        if (tornDown) return;
        layers = { midground, clouds, floraAtlas, cat: createCat(catRig), winter: null };
      }
      ready = true;
      loading = false;
      syncButton();
      if (!paused) {
        revealCanvas(true);
      } else {
        arrivalLeft = 0;
        // 减少动态，或素材还没到就按了暂停：只画一帧此刻的画面，不启动 rAF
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
      void loadLayeredAssets();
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
      void loadLayeredAssets();
    }
  };

  window.addEventListener('resize', onResize, { passive: true });
  // 字体换上或视口变化会挪动文字，随时跟着量
  const resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(onResize);
  resized?.observe(hero);
  if (copy) resized?.observe(copy);
  hero.addEventListener('pointermove', onHeroMove, { passive: true });
  hero.addEventListener('click', onHeroClick, true);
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
  applyHeroAtmosphereDom(sampleSkyAtmosphere(clock.sceneMinutes, lastTone, textRegion, clock.lat < 0), clock);
  void waitPoster(poster).then(() => {
    if (tornDown) return;
    measureText();
    syncButton();
    if (!paused) {
      void loadLayeredAssets();
    } else if (!isDaylightPosterWindow(clock.sceneMinutes)) {
      void loadLayeredAssets();
    }
  });

  return {
    // 系统要求减少动态时，就算手动恢复了首页动态，也不做整屏移动
    live: () => shown && !paused && !tornDown && !reduceQuery.matches,
    onShown(run) {
      if (shown) run();
      else whenShown = run;
    },
    probe(e) {
      if (!shown || tornDown || !drawn) return null;
      if (onCat(e, (e as PointerEvent).pointerType === 'mouse' ? 44 : 60)) return null;
      const { view, moon } = drawn;
      if (!moon && view.atmo.sun.y < -25) return null;
      const at = toScene(e, hero.getBoundingClientRect());
      return {
        ...at,
        atmo: view.atmo,
        moon,
        night: moon && night ? night.snapshot(view, moon) : null,
        rushing: arrivalLeft > 0,
      };
    },
    glow(e) {
      if (!e) {
        pointer.want = 0;
        return;
      }
      const at = toScene(e, hero.getBoundingClientRect());
      pointer.x = at.x;
      pointer.y = at.y;
      pointer.want = 1;
    },
    lookUp() {
      if (!layers || !shown || tornDown) return null;
      pointer.want = 0;
      const clock = currentClock();
      const atmo = sampleSkyAtmosphere(clock.sceneMinutes, lastTone, textRegion, clock.lat < 0);
      const view = nightView(atmo, clock);
      const moon = night?.moon(view) ?? null;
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
          drawSky(g, atmo, moon);
          g.restore();
          return g.getImageData(0, 0, width, rows).data;
        },
        above(g, height, dpr) {
          g.save();
          g.setTransform(dpr * xf.scale, 0, 0, dpr * xf.scale, dpr * xf.offsetX, dpr * (height + xf.offsetY));
          if (moon) night?.drawMilkyAbove(g, view, moon, -xf.offsetY / xf.scale);
          if (atmo.starAlpha >= 0.01) night?.drawStars(g, view, tSec, false, pointer, -xf.offsetY / xf.scale, height / xf.scale);
          drawSunAndMoon(g, atmo, moon);
          drawClouds(g, atmo, source, tSec);
          if (moon) night?.drawMoon(g, moon, 0.7);
          g.restore();
        },
      };
    },
  };
}

/** 点天空进天文总览或对应天体专题。新标签页、暂停、减少动态、素材没到齐时都是普通跳转 */
export function initSkyLink(scene: MeadowScene | undefined) {
  const link = document.getElementById('sky-link') as HTMLAnchorElement | null;
  const hero = document.getElementById('meadow-hero');
  const page = hero?.closest<HTMLElement>('.hub-page');
  if (!link || !hero || !page || !scene) return;
  const base: SkyGoal = { href: link.getAttribute('href') || '/astro/' };

  let flightLoad: Promise<SkyFlight | null> | undefined;
  const loadFlight = () => (flightLoad ??= import('./sky-flight').then((m) => m.createFlight(link, hero, page), () => null));
  scene.onShown(() => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(loadFlight, { timeout: 4000 });
    else setTimeout(loadFlight, 1500);
  });

  const warm = (goal: SkyGoal) => {
    if (scene.live()) void loadFlight().then((f) => f?.warm(goal));
  };
  let aim: SkyAim | null = null;
  let aimLoad: Promise<SkyAim | null> | null = null;
  const loadAim = (e: PointerEvent) =>
    (aimLoad ??= import('./sky-targets').then(
      (m) => (aim = m.createSkyAim(link, hero, scene.probe, warm, e)),
      () => ((aimLoad = null), null),
    ));

  let intent: ReturnType<typeof setTimeout> | 0 = 0;
  let down: { id: number; x: number; y: number; bad: boolean } | null = null;
  const moved = (e: MouseEvent, d: NonNullable<typeof down>) => Math.hypot(e.clientX - d.x, e.clientY - d.y) > 12;
  const onIntent = (e: PointerEvent) => {
    if (e.type === 'pointermove' && e.pointerType !== 'mouse') return;
    if (scene.probe(e)) {
      clearTimeout(intent);
      intent = 0;
      void loadAim(e);
      return;
    }
    if (aim || aimLoad) return;
    if (e.type === 'pointerdown') warm(base);
    else if (!intent) intent = setTimeout(() => { intent = 0; if (!aim && !aimLoad) warm(base); }, 150);
  };
  link.addEventListener('pointermove', onIntent, { passive: true });
  link.addEventListener('pointerleave', () => { clearTimeout(intent); intent = 0; });
  link.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary) { if (down) down.bad = true; return; }
    down = { id: e.pointerId, x: e.clientX, y: e.clientY, bad: false };
    onIntent(e);
  });
  link.addEventListener('pointercancel', () => { down = null; });
  hero.addEventListener('pointerdown', (e) => { if (!e.isPrimary && down) down.bad = true; });
  hero.addEventListener('pointermove', (e) => { if (down && e.pointerId === down.id && moved(e, down)) down.bad = true; }, { passive: true });
  link.addEventListener('focus', () => { if (link.matches(':focus-visible')) warm(base); });

  let pressed = 0;
  let waitNode: HTMLParagraphElement | null = null;
  const clearWait = () => { waitNode?.remove(); waitNode = null; scene.glow(null); };
  addEventListener('keydown', (e) => { if (e.key === 'Escape') { pressed = 0; clearWait(); } });
  const go = (goal: SkyGoal, at: { x: number; y: number } | null, mine: number) => {
    if (!scene.live()) { pressed = 0; location.assign(goal.href); return; }
    void Promise.race([loadFlight(), new Promise<null>((done) => setTimeout(done, 150, null))]).then((flight) => {
      if (pressed !== mine) return;
      pressed = 0;
      const view = flight && scene.live() ? scene.lookUp() : null;
      try {
        if (!flight || !view) throw 0;
        flight.fly(view, at, mine, goal);
      } catch {
        location.assign(goal.href);
      }
    });
  };

  link.addEventListener('click', (e) => {
    const d = down;
    down = null;
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (pressed || (d && (d.bad || moved(e, d)))) { e.preventDefault(); return; }
    const snap = e.detail === 0 || !d ? null : scene.probe(e);
    const at = e.detail === 0 ? null : { x: e.clientX, y: e.clientY };
    const live = scene.live();
    if (!snap || aim) {
      const goal = snap && aim ? aim.commit(e, snap, live) : ((link.href = base.href), base);
      if (!live) return;
      e.preventDefault();
      go(goal, at, (pressed = performance.now()));
      return;
    }
    e.preventDefault();
    const mine = (pressed = performance.now());
    const tip = setTimeout(() => {
      if (pressed !== mine) return;
      waitNode = document.createElement('p');
      waitNode.className = 'flight-status';
      waitNode.setAttribute('role', 'status');
      waitNode.textContent = '正在辨认这里的天体…';
      hero.appendChild(waitNode);
      if (scene.live()) scene.glow(e);
    }, 150);
    void Promise.race([aimLoad ?? loadAim(e as PointerEvent), new Promise<null>((done) => setTimeout(done, 1200, null))]).then((readyAim) => {
      clearTimeout(tip);
      clearWait();
      if (pressed !== mine) return;
      if (!readyAim) { pressed = 0; location.assign('/astro/#topics'); return; }
      go(readyAim.commit(e, snap, scene.live()), at, mine);
    });
  });
}

initSkyLink(initMeadow());
