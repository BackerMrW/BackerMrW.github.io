// 首页夏猫的整猫帧动画绘制与互动。和分层素材一起按需加载，不占首包
import {
  catBlit,
  createCatState,
  requestCatZone,
  sampleCatFrame,
  setCatCalm,
  settleCatZone,
  stepCatState,
  triggerCatTouch,
  type CatState,
  type CatTouchKind,
  type CatZone,
} from '../config/cat-clips';
import { hitSummerCat, SUMMER_CAT_MOVES, SUMMER_CAT_SHEET } from '../config/cat-summer';

type Ctx = CanvasRenderingContext2D;

/** 小猫此刻要用到的环境光 */
export interface CatLight {
  readonly nightFactor: number;
  readonly groundMultiply: string;
  readonly catRimGlow: number;
}

// 离屏范围（场景坐标，左上角相对脚底）与精度
const BOX = { x: -32, y: -74, w: 98, h: 124 };
const RES = 3;
const GRASS = '#66782f';

/** 两个颜色逐通道相乘 */
const shaded = (a: string, b: string) =>
  `rgb(${[1, 3, 5].map((i) => Math.round((parseInt(a.slice(i, i + 2), 16) * parseInt(b.slice(i, i + 2), 16)) / 255)).join(' ')})`;

function layer(): [HTMLCanvasElement, Ctx] | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = BOX.w * RES;
  c.height = BOX.h * RES;
  const g = c.getContext('2d');
  return g ? [c, g] : null;
}

export function createCat(atlas: CanvasImageSource) {
  const main = layer();
  const mask = layer();
  const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  let state: CatState | null = null;
  let lastT: number | null = null;
  let pendingSettle = false;

  /** 乘上环境光再按原透明度裁回，边缘不会溢色 */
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

  return {
    /** t 为画面已播放的秒数；grass 画脚边的草，和草坡吃同样的环境光 */
    draw(ctx: Ctx, t: number, light: CatLight, onRoof: boolean, grass: (g: Ctx) => void) {
      if (!main) return;
      const [c, g] = main;
      const zone: CatZone = onRoof ? 'roof' : 'lawn';
      const calm = reduced?.matches ?? false;
      if (!state) {
        state = createCatState(SUMMER_CAT_MOVES, { zone, calm });
        pendingSettle = false;
      } else {
        state = setCatCalm(state, SUMMER_CAT_MOVES, calm);
        if (pendingSettle) {
          state = settleCatZone(state, SUMMER_CAT_MOVES, zone);
          pendingSettle = false;
        } else {
          state = requestCatZone(state, SUMMER_CAT_MOVES, zone);
        }
        const dtMs = lastT === null ? 0 : (t - lastT) * 1000;
        state = stepCatState(state, SUMMER_CAT_MOVES, dtMs);
      }
      lastT = t;

      const sample = sampleCatFrame(state, SUMMER_CAT_MOVES);
      const roof = sample.zone === 'roof';
      const place = SUMMER_CAT_SHEET.places[sample.zone];
      const [x, y] = place.base;
      const size = place.size;

      ctx.save();
      ctx.globalAlpha = sample.alpha;

      // 身下的影子
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      if (roof) ctx.transform(1, -0.17, 0, 1, x + 4, y + 1);
      else ctx.translate(x + 9, y + 0.5);
      ctx.scale(size * (roof ? 0.62 : 1), 0.17 * size);
      const shade = ctx.createRadialGradient(0, 0, 4, 0, 0, 36);
      const deep = 0.42 + 0.12 * light.nightFactor;
      shade.addColorStop(0, `rgba(44, 58, 40, ${deep})`);
      shade.addColorStop(0.55, `rgba(44, 58, 40, ${deep * 0.55})`);
      shade.addColorStop(1, 'rgba(44, 58, 40, 0)');
      ctx.fillStyle = shade;
      ctx.fillRect(-36, -36, 72, 72);
      ctx.restore();

      const scene = () => {
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, c.width, c.height);
        g.imageSmoothingQuality = 'high';
        g.scale(RES, RES);
        g.translate(-BOX.x, -BOX.y);
      };
      const blit = () => ctx.drawImage(c, x + BOX.x * size, y + BOX.y * size, BOX.w * size, BOX.h * size);

      scene();
      const [sx, sy, sw, sh, dx, dy, dw, dh] = catBlit(SUMMER_CAT_SHEET, sample.zone, sample.frame);
      g.save();
      g.scale(1, sample.scaleY);
      g.drawImage(atlas, sx, sy, sw, sh, dx, dy, dw, dh);
      g.restore();

      // 屋顶上没有窗光，毛色再沉一点；两种光先乘好再上色，分两次会把毛边染亮
      tint(roof ? shaded(light.groundMultiply, '#c4cade') : light.groundMultiply, 0.95);
      if (light.catRimGlow > 0.01 && !roof) {
        // 小屋窗光在右侧勾一道暖边
        g.save();
        g.setTransform(RES, 0, 0, RES, 0, 0);
        g.globalCompositeOperation = 'source-atop';
        const rim = g.createLinearGradient(-BOX.x + 4, 0, -BOX.x + 48, 26);
        rim.addColorStop(0, 'rgba(255, 206, 120, 0)');
        rim.addColorStop(1, `rgba(255, 210, 128, ${0.2 * light.catRimGlow})`);
        g.fillStyle = rim;
        g.fillRect(0, 0, BOX.w, BOX.h);
        g.restore();
      }
      if (roof) {
        ctx.save();
        ctx.shadowColor = 'rgba(10, 14, 28, 0.55)';
        const k = Math.hypot(ctx.getTransform().a, ctx.getTransform().b);
        ctx.shadowBlur = 3 * k;
        ctx.shadowOffsetX = 1.6 * k;
        ctx.shadowOffsetY = 1.4 * k;
        ctx.beginPath();
        ctx.rect(x - 40, y - 2, 90, 60); // 只在瓦面上落影，不在天上
        ctx.clip();
        blit();
        ctx.restore();
      }
      blit();
      if (roof) {
        ctx.restore();
        return;
      }

      scene();
      g.translate(-x, -y);
      grass(g);
      // 草叶细，边缘多是半透明像素，正片叠底会泛白；直接染成坡上的暖绿
      g.globalCompositeOperation = 'source-atop';
      g.globalAlpha = 0.72;
      g.fillStyle = shaded(GRASS, light.groundMultiply);
      g.fillRect(x + BOX.x, y + BOX.y, BOX.w, BOX.h);
      g.globalCompositeOperation = 'source-over';
      g.globalAlpha = 1;
      blit();
      ctx.restore();
    },

    /** 下一次画的时候直接坐到该坐的地方，不淡入淡出：画面刚回到眼前时用 */
    settle() {
      pendingSettle = true;
    },

    /** least：命中范围至少这么宽（场景坐标），手指点得没那么准 */
    hit(x: number, y: number, least = 0) {
      if (!state) return false;
      return hitSummerCat(state.zone, x, y, least);
    },

    touch(kind: CatTouchKind) {
      if (!state) return;
      state = triggerCatTouch(state, SUMMER_CAT_MOVES, kind);
    },
  };
}

export type MeadowCat = ReturnType<typeof createCat>;
