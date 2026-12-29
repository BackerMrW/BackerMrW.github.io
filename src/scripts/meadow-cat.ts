// 首页小猫的绘制与互动。和分层素材一起按需加载，不占首包
import { CAT_ATLAS as A, CAT_HIT, CAT_LOOK_HOLD_SEC, CAT_ROOF_HIT, CAT_ROOF, sampleCatPose, type CatHead, type CatPose, type CatTouch, type CatTouchKind } from '../config/cat-rig';

type Ctx = CanvasRenderingContext2D;
type Part = (typeof A)['body'];

/** 小猫此刻要用到的环境光 */
export interface CatLight {
  readonly nightFactor: number;
  readonly groundMultiply: string;
  readonly catRimGlow: number;
}

// 离屏范围（场景坐标，左上角相对脚底）与精度
const BOX = { x: -32, y: -74, w: 98, h: 124 };
const RES = 3;
const SEGMENTS = A.tail.angles.length - 1;
const RAD = Math.PI / 180;
const HOVER_COOLDOWN = 6;
const GRASS = '#66782f';

/** 两个颜色逐通道相乘 */
const shaded = (a: string, b: string) => `rgb(${[1, 3, 5].map((i) => Math.round((parseInt(a.slice(i, i + 2), 16) * parseInt(b.slice(i, i + 2), 16)) / 255)).join(' ')})`;

function layer(): [HTMLCanvasElement, Ctx] | null {
  const c = document.createElement('canvas');
  c.width = BOX.w * RES;
  c.height = BOX.h * RES;
  const g = c.getContext('2d');
  return g ? [c, g] : null;
}

export function createCat(atlas: CanvasImageSource) {
  const main = layer();
  const mask = layer();
  let now = 0;
  let lastT: number | null = null;
  let night: boolean | null = null;
  let touch: CatTouch | null = null;
  let hoverReady = 0;
  let roof = false;
  let shown = 1; // 换位时先淡出再淡入，画面里始终只有一只
  let settled = false;

  const part = (g: Ctx, [sx, sy, sw, sh, x, y]: Part) => g.drawImage(atlas, sx, sy, sw, sh, x, y, sw / A.k, sh / A.k);

  const turn = (g: Ctx, at: { x: number; y: number }, deg: number, draw: () => void) => {
    g.save();
    g.translate(at.x, at.y);
    g.rotate(deg * RAD);
    g.translate(-at.x, -at.y);
    draw();
    g.restore();
  };

  const drawTail = (g: Ctx, pose: CatPose) => {
    const [sx, sy, sw, sh] = A.tail.src;
    const step = A.tail.length / SEGMENTS;
    const lap = 7; // 相邻段互相压住，弯到最大也不开缝
    let { x, y } = A.tail.root as { x: number; y: number };
    const angle = (i: number) => {
      const s = i / SEGMENTS;
      // 从尾根到尾尖带行波延迟，像真猫慵懒摆尾而不是整条硬弯
      const wave = Math.sin(now * 1.15 - s * 1.9) * 3.2 * s;
      return (roof ? CAT_ROOF.angles : A.tail.angles)[i] + pose.tailBend * (roof ? 0.45 : 1) * s ** 1.15 + (pose.tailTip + wave) * s ** 2;
    };
    for (let i = 0; i < SEGMENTS; i++) {
      const a = ((angle(i) + angle(i + 1)) / 2) * RAD;
      const from = i ? i * step - lap : 0;
      const to = Math.min(A.tail.length, (i + 1) * step + lap);
      g.save();
      g.translate(x, y);
      g.rotate(a);
      g.drawImage(atlas, sx + from * A.k, sy, Math.min(sw - from * A.k, (to - from) * A.k), sh,
        from - i * step, -sh / A.k / 2, to - from, sh / A.k);
      g.restore();
      x += Math.cos(a) * step;
      y += Math.sin(a) * step;
    }
  };

  const drawHead = (g: Ctx, face: CatHead, pose: CatPose, alpha: number) => {
    if (alpha <= 0) return;
    g.globalAlpha = alpha;
    turn(g, A.neck, pose.headDeg, () => {
      if (face === 'front') {
        turn(g, A.earLRoot, -pose.earLDeg, () => part(g, A.earL));
        turn(g, A.earRRoot, pose.earRDeg, () => part(g, A.earR));
      }
      part(g, A.heads[face]);
    });
    g.globalAlpha = 1;
  };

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
      // 夜里慢下来；动作表只在两个动作之间切换，不会半路跳变
      const step = lastT === null ? 0 : Math.min(0.05, Math.max(0, t - lastT));
      now += step * (1 - 0.25 * light.nightFactor);
      lastT = t;
      const dark = light.nightFactor > 0.5;
      if (night === null || (night !== dark && !sampleCatPose(now, night, touch).busy && !sampleCatPose(now, dark, touch).busy)) night = dark;
      const pose = sampleCatPose(now, night, touch);
      if (!settled) {
        settled = true;
        roof = onRoof;
        shown = 1;
      } else {
        shown = Math.min(1, Math.max(0, shown + (roof === onRoof ? step : -step) / 0.7));
        if (shown === 0) roof = onRoof;
      }
      const { x, y } = roof ? CAT_ROOF.base : A.base;
      const size = roof ? CAT_ROOF.size : 1;
      ctx.save();
      ctx.globalAlpha = shown;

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
      // 柔和的静息呼吸，避免头部橡皮式上下拉扯；抬头/回头时脊背顺势微倾，摆脱“身子定住只转头”的僵硬感
      g.scale(A.scale * (1 - 0.003 * pose.breath), A.scale * (1 + 0.009 * pose.breath));
      g.translate(-A.foot.x, -A.foot.y);
      drawTail(g, pose);
      const bodyLean = pose.headDeg * 0.18;
      turn(g, A.foot, bodyLean, () => {
        part(g, A.body);
        const headPose = { ...pose, headDeg: pose.headDeg - bodyLean };
        if (pose.mix < 1) drawHead(g, pose.prevHead, headPose, 1 - pose.mix * pose.mix);
        drawHead(g, pose.head, headPose, Math.min(1, pose.mix * 1.45));
      });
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
      settled = false;
    },

    /** least：命中范围至少这么宽（场景坐标），手指点得没那么准 */
    hit(x: number, y: number, least = 0) {
      const size = roof ? CAT_ROOF.size : 1, { x: bx, y: by } = roof ? CAT_ROOF.base : A.base;
      const px = (x - bx) / size + A.base.x, py = (y - by) / size + A.base.y;
      const pad = Math.max(0, (least / size - 42) / 2);
      return (roof ? CAT_ROOF_HIT : CAT_HIT).some(([x0, y0, x1, y1]) => px > x0 - pad && px < x1 + pad && py > y0 - pad && py < y1 + pad);
    },

    touch(kind: CatTouchKind) {
      if (kind === 'hover' && now < hoverReady) return;
      const face = sampleCatPose(now, night ?? false, touch).head;
      if (kind === 'up') {
        if (face === 'front') touch = { at: now, kind };
        return;
      }
      hoverReady = now + HOVER_COOLDOWN;
      // 已经转过来时接着看，不从头再转一遍
      touch = { at: face === 'front' ? now : now - CAT_LOOK_HOLD_SEC, kind };
    },
  };
}

export type MeadowCat = ReturnType<typeof createCat>;
