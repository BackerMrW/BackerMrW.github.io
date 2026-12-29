// 冬季按需模块：飘雪、冬天小猫（白天雪坡毛垫母鸡蹲，夜晚屋脊坐直观星）与雪地暖窗反光。
// 仅用 import type，顶层不碰 DOM，支持 Node 直接单测且不拆动首包。
import type { CatLight, MeadowCat } from './meadow-cat';
import type { Rect, ViewportTier } from '../config/meadow-scene';

/** winter-cat.webp (256×256) 内互不重叠的三个区域 */
export const WINTER_CAT_ATLAS: {
  readonly cat: Rect;
  readonly roof: Rect;
  readonly mat: Rect;
} = {
  cat: { x: 0, y: 0, w: 144, h: 128 },
  roof: { x: 148, y: 0, w: 108, h: 184 },
  mat: { x: 0, y: 196, w: 256, h: 56 },
};

/** 冬猫在 1344×756 参考坐标中的落点与缩放 */
export const WINTER_CAT_PLACE: Readonly<Record<
  'lawn' | 'roof',
  { readonly x: number; readonly y: number; readonly size: number; readonly tiltDeg: number }
>> = {
  lawn: { x: 822, y: 560, size: 1, tiltDeg: 0 },
  roof: { x: 1008, y: 334, size: 0.72, tiltDeg: 0 },
};

export interface Snowflake {
  readonly u: number;
  readonly v: number;
  readonly r: number;
  readonly speed: 14 | 22 | 34;
  readonly sway: number;
  readonly phase: number;
}

export const SNOW_COUNT: Readonly<Record<ViewportTier, number>> = {
  desktop: 70,
  tablet: 50,
  mobile: 32,
};

const SPEEDS = [14, 22, 34] as const;
const RADII = [
  [1.0, 1.4],
  [1.5, 2.0],
  [2.1, 2.6],
] as const;
const SCENE_H = 756;

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function createSnowflakes(tier: ViewportTier, seed = 2026): readonly Snowflake[] {
  const count = SNOW_COUNT[tier];
  const next = rng(seed + count * 31);
  const out: Snowflake[] = [];
  for (let i = 0; i < count; i++) {
    const layer = i % 3;
    const [rLo, rHi] = RADII[layer];
    out.push({
      u: next(),
      v: next(),
      r: rLo + next() * (rHi - rLo),
      speed: SPEEDS[layer],
      sway: 10 + layer * 6 + next() * 8,
      phase: next() * Math.PI * 2,
    });
  }
  return out;
}

/** 纯函数：按当前可见横向范围 span 算出某片雪在 tSec 时的参考坐标 */
export function sampleSnowflake(
  f: Snowflake,
  tSec: number,
  span: readonly [number, number],
): { x: number; y: number } {
  const t = Math.max(0, tSec);
  const width = Math.max(1, span[1] - span[0]);
  const x = span[0] + f.u * width + Math.sin(t * (0.45 + f.speed * 0.015) + f.phase) * f.sway;
  const h = SCENE_H + 32;
  const y = (((f.v * h + t * f.speed) % h) + h) % h - 16;
  return { x, y };
}

const clamp = (v: number) => Math.min(1, Math.max(0, v));
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** 晴朗星夜平滑降雪透明度至 0.33，不遮银河 */
export function snowNightAlpha(starAlpha: number): number {
  return 1 - 0.67 * smoothstep(0.2, 0.8, starAlpha);
}

export interface SnowShelter {
  readonly rect: Rect;
  readonly weight: number;
}

/** 区内返回 weight，向外 40 参考像素平滑回到 1；重叠取最小值 */
export function snowShelterAlpha(x: number, y: number, shelters: readonly SnowShelter[]): number {
  let out = 1;
  for (const { rect, weight } of shelters) {
    const dx = Math.max(rect.x - x, 0, x - (rect.x + rect.w));
    const dy = Math.max(rect.y - y, 0, y - (rect.y + rect.h));
    const d = Math.hypot(dx, dy);
    if (d >= 40) continue;
    const w = weight + (1 - weight) * smoothstep(0, 40, d);
    if (w < out) out = w;
  }
  return out;
}

export interface SnowView {
  readonly tier: ViewportTier;
  readonly span: readonly [number, number];
  readonly starAlpha: number;
  readonly shelters: readonly SnowShelter[];
}

export interface WinterScene {
  readonly cat: MeadowCat;
  drawGlow(ctx: CanvasRenderingContext2D, glow: number): void;
  drawSnow(ctx: CanvasRenderingContext2D, tSec: number, view: SnowView): void;
}

type Ctx = CanvasRenderingContext2D;
const BOX = { x: -48, y: -88, w: 96, h: 120 };
const RES = 3;
const TOUCH_SEC = 0.56;
const HOVER_COOLDOWN = 6;

const shaded = (a: string, b: string) =>
  `rgb(${[1, 3, 5].map((i) => Math.round((parseInt(a.slice(i, i + 2), 16) * parseInt(b.slice(i, i + 2), 16)) / 255)).join(' ')})`;

function makeBuf(w: number, h: number): [HTMLCanvasElement, Ctx] | null {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  return g ? [c, g] : null;
}

export function createWinter(atlas: CanvasImageSource): WinterScene {
  const main = makeBuf(BOX.w * RES, BOX.h * RES);
  const mask = makeBuf(BOX.w * RES, BOX.h * RES);
  const flakeBuf = makeBuf(16, 16);
  if (flakeBuf) {
    const [, g] = flakeBuf;
    const rg = g.createRadialGradient(8, 8, 0, 8, 8, 8);
    rg.addColorStop(0, 'rgba(255, 255, 255, 0.96)');
    rg.addColorStop(0.55, 'rgba(244, 248, 255, 0.7)');
    rg.addColorStop(1, 'rgba(244, 248, 255, 0)');
    g.fillStyle = rg;
    g.fillRect(0, 0, 16, 16);
  }

  let now = 0;
  let lastT: number | null = null;
  let touchAt = -10;
  let hoverReady = 0;
  let roof = false;
  let shown = 1;
  let settled = false;

  const flakes: Record<ViewportTier, readonly Snowflake[]> = {
    desktop: createSnowflakes('desktop'),
    tablet: createSnowflakes('tablet'),
    mobile: createSnowflakes('mobile'),
  };

  const tint = (color: string, alpha: number) => {
    if (color === '#ffffff' || !main || !mask) return;
    const [c, g] = main;
    const [mc, mg] = mask;
    mg.clearRect(0, 0, mc.width, mc.height);
    mg.drawImage(c, 0, 0);
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'multiply';
    g.globalAlpha = alpha;
    g.fillStyle = color;
    g.fillRect(0, 0, c.width, c.height);
    g.globalCompositeOperation = 'destination-in';
    g.globalAlpha = 1;
    g.drawImage(mc, 0, 0);
    g.restore();
  };

  const cat: MeadowCat = {
    draw(ctx: Ctx, t: number, light: CatLight, onRoof: boolean) {
      if (!main) return;
      const [c, g] = main;
      const step = lastT === null ? 0 : Math.min(0.05, Math.max(0, t - lastT));
      now += step * (1 - 0.25 * light.nightFactor);
      lastT = t;
      if (!settled) {
        settled = true;
        roof = onRoof;
        shown = 1;
      } else {
        shown = Math.min(1, Math.max(0, shown + (roof === onRoof ? step : -step) / 0.7));
        if (shown === 0) roof = onRoof;
      }
      const place = roof ? WINTER_CAT_PLACE.roof : WINTER_CAT_PLACE.lawn;
      const breath = (1 - Math.cos((2 * Math.PI * now) / 5.2)) / 2;
      const age = now - touchAt;
      const dip = age >= 0 && age < TOUCH_SEC ? Math.sin((age / TOUCH_SEC) * Math.PI) ** 2 : 0;
      const sy = 1 + 0.008 * breath - 0.03 * dip;
      const sx = 1 - 0.003 * breath + 0.015 * dip;

      ctx.save();
      ctx.globalAlpha = shown;

      // 接触阴影
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      if (roof) ctx.transform(1, -0.17, 0, 1, place.x + 2, place.y + 1);
      else ctx.translate(place.x, place.y + 1.5);
      ctx.scale(roof ? 0.56 : 1.05, 0.2);
      const sh = ctx.createRadialGradient(0, 0, 4, 0, 0, 40);
      const deep = 0.34 + 0.14 * light.nightFactor;
      sh.addColorStop(0, `rgba(48, 60, 86, ${deep})`);
      sh.addColorStop(0.6, `rgba(48, 60, 86, ${deep * 0.45})`);
      sh.addColorStop(1, 'rgba(48, 60, 86, 0)');
      ctx.fillStyle = sh;
      ctx.fillRect(-40, -40, 80, 80);
      ctx.restore();

      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, c.width, c.height);
      g.imageSmoothingQuality = 'high';
      g.scale(RES, RES);
      g.translate(-BOX.x, -BOX.y);

      if (!roof) {
        // 白天：羊毛小垫 + 团坐母鸡蹲冬猫
        const m = WINTER_CAT_ATLAS.mat;
        g.drawImage(atlas, m.x, m.y, m.w, m.h, -39, -11, 78, 18);
        g.save();
        g.scale(sx, sy);
        const k = WINTER_CAT_ATLAS.cat;
        g.drawImage(atlas, k.x, k.y, k.w, k.h, -33, -47, 66, 51);
        g.restore();
      } else {
        // 夜晚：屋脊坐直观星，不带垫子
        g.save();
        if (place.tiltDeg) g.rotate((place.tiltDeg * Math.PI) / 180);
        g.scale(sx, sy);
        const r = WINTER_CAT_ATLAS.roof;
        g.drawImage(atlas, r.x, r.y, r.w, r.h, -20, -50, 42, 72);
        g.restore();
      }

      tint(roof ? shaded(light.groundMultiply, '#c4cade') : light.groundMultiply, 0.94);
      if (light.catRimGlow > 0.01 && !roof) {
        g.save();
        g.setTransform(RES, 0, 0, RES, 0, 0);
        g.globalCompositeOperation = 'source-atop';
        const rim = g.createLinearGradient(BOX.w * 0.45, 0, BOX.w, 28);
        rim.addColorStop(0, 'rgba(255, 206, 120, 0)');
        rim.addColorStop(1, `rgba(255, 210, 128, ${0.18 * light.catRimGlow})`);
        g.fillStyle = rim;
        g.fillRect(0, 0, BOX.w, BOX.h);
        g.restore();
      }
      ctx.drawImage(c, place.x + BOX.x, place.y + BOX.y, BOX.w, BOX.h);
      ctx.restore();
    },

    settle() {
      settled = false;
    },

    hit(x: number, y: number, least = 0) {
      const p = roof ? WINTER_CAT_PLACE.roof : WINTER_CAT_PLACE.lawn;
      const hw = Math.max(roof ? 22 : 34, least / 2);
      const top = roof ? p.y - 54 : p.y - 50;
      const bot = roof ? p.y + 24 : p.y + 10;
      return x >= p.x - hw && x <= p.x + hw && y >= top && y <= bot;
    },

    touch(kind) {
      if (now - touchAt < TOUCH_SEC) return;
      if (kind === 'hover' && now < hoverReady) return;
      touchAt = now;
      hoverReady = now + HOVER_COOLDOWN;
    },
  };

  return {
    cat,

    drawGlow(ctx: Ctx, glow: number) {
      const k = clamp((glow - 0.18) / 0.82);
      if (k <= 0.01) return;
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      // 压扁成椭圆，四边都淡到 0；直接用矩形裁圆形渐变会在墙上和雪地里留下横线
      ctx.translate(1040, 537);
      ctx.scale(1, 0.5);
      const rg = ctx.createRadialGradient(0, 0, 12, 0, 0, 165);
      rg.addColorStop(0, `rgba(255, 206, 128, ${0.16 * k})`);
      rg.addColorStop(0.55, `rgba(255, 188, 96, ${0.07 * k})`);
      rg.addColorStop(1, 'rgba(255, 188, 96, 0)');
      ctx.fillStyle = rg;
      ctx.fillRect(-165, -165, 330, 330);
      ctx.restore();
    },

    drawSnow(ctx: Ctx, tSec: number, view: SnowView) {
      if (!flakeBuf) return;
      const nightA = snowNightAlpha(view.starAlpha);
      const sprite = flakeBuf[0];
      ctx.save();
      for (const f of flakes[view.tier]) {
        const { x, y } = sampleSnowflake(f, tSec, view.span);
        const baseA = f.speed === 14 ? 0.5 : f.speed === 22 ? 0.72 : 0.88;
        const a = baseA * nightA * snowShelterAlpha(x, y, view.shelters);
        if (a <= 0.02) continue;
        ctx.globalAlpha = a;
        const d = f.r * 2.2;
        ctx.drawImage(sprite, x - d / 2, y - d / 2, d, d);
      }
      ctx.restore();
    },
  };
}
