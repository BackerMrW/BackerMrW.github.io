// 点天空后的过渡：草地沉下去，天色一路升到夜空，停在对应专题首屏再换页；太阳则从点击处铺开暖金光晕。
// 首屏画完、浏览器空闲时才下载；M31 只在进入总览或 M31 专题时才取
import type { TopicSlug } from '../config/astro-topics';
import { starfield } from '../config/starfield';
import { drawStar, makeStars } from './starfield-draw';

type Ctx = CanvasRenderingContext2D;
type Rgb = [number, number, number];

/** 首页引擎提供给过渡的画面数据 */
export interface FlightScene {
  readonly cloudAlpha: number;
  readonly clouds: CanvasImageSource;
  /** 首屏最上面 rows 行天空的像素，横向缩成 width 列；只有天色，不含日月、银河和云 */
  edge(g: Ctx, width: number, rows: number): Uint8ClampedArray;
  /** 在画布下沿之上接着画星星、日月和云被首屏上边裁掉的部分（height 为 CSS 像素） */
  above(g: Ctx, height: number, dpr: number): void;
}

export interface SkyGoal {
  readonly href: string;
  readonly slug?: TopicSlug;
  readonly opening?: string;
  /** 落地背景；总览和 m31 没有 */
  readonly art?: Promise<string | null>;
}

const NIGHT: Rgb = [20, 22, 31]; // 天文页底色 #14161f
const SUN_CUT = '#4a2a16';
const HIGH_BLUE: Rgb = [47, 95, 158];
const DEEP_BLUE: Rgb = [27, 49, 99];
const FLAG = 'backermrw:from-sky';
const EASE = 'cubic-bezier(.6, 0, .2, 1)';
const LIFT_OFF = 140;
/** 换页迟迟没有发生（被停止加载、断网）时，过这么久就把首页还给用户 */
const GIVE_UP = 10000;

const mix = (a: Rgb, b: Rgb, t: number) => a.map((v, i) => v + (b[i] - v) * t) as Rgb;
const step = (x: number, a: number, b: number) => {
  const v = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return v * v * (3 - 2 * v);
};
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

function el(className: string, parent: Element, tag = 'div') {
  const node = document.createElement(tag);
  node.className = className;
  parent.appendChild(node);
  return node;
}

function surface(parent: Element, w: number, h: number, dpr: number, top: number): [HTMLCanvasElement, Ctx] {
  const c = el('flight-canvas', parent, 'canvas') as HTMLCanvasElement;
  c.width = Math.round(w * dpr);
  c.height = Math.round(h * dpr);
  c.style.cssText = `top:${top}px;width:${w}px;height:${h}px`;
  const g = c.getContext('2d');
  if (!g) throw new Error('no 2d context');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  return [c, g];
}

/** 天文页有滚动条而首页没有时，照片会窄一条，先量好 */
function scrollbarWidth() {
  const box = el('flight-gauge', document.body);
  const w = box.offsetWidth - box.clientWidth;
  box.remove();
  return w;
}

export function createFlight(_link: HTMLAnchorElement, hero: HTMLElement, page: HTMLElement) {
  const root = document.documentElement;
  const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
  let photo: { node: DocumentFragment | null; ready: Promise<boolean> } | null = null;
  const warmed = new Set<string>();
  let stop: ((fadeMs: number) => void) | null = null;

  const loadPhoto = () => {
    if (photo) return photo;
    const template = document.getElementById('m31-template') as HTMLTemplateElement | null;
    const node = template ? document.importNode(template.content, true) : null;
    const img = node?.querySelector('img');
    photo = { node, ready: img ? img.decode().then(() => true, () => false) : Promise.resolve(false) };
    return photo;
  };

  /** 有进入意图时（悬停、聚焦、按下）按目标去重预取页面；仅总览与 M31 预取 M31 照片 */
  const warm = (goal: SkyGoal) => {
    const abs = new URL(goal.href, location.href).href;
    if (!warmed.has(abs)) {
      warmed.add(abs);
      if (HTMLScriptElement.supports?.('speculationrules')) {
        const rules = document.createElement('script');
        rules.type = 'speculationrules';
        rules.textContent = JSON.stringify({ prefetch: [{ source: 'list', urls: [abs] }] });
        document.head.appendChild(rules);
      }
    }
    if (!saveData && (!goal.slug || goal.slug === 'm31')) loadPhoto();
  };

  /** 天空往上延伸的部分：底边逐列取自首屏画布，向上经高空蓝过渡到夜空 */
  const paintTransit = (layer: Element, scene: FlightScene, w: number, h: number, top: number): number => {
    const dpr = Math.min(devicePixelRatio || 1, 1.5);
    const [, g] = surface(layer, w, h + 2, dpr, top); // 多盖住草地 2 像素，移动时不露缝
    const cols = 48;
    const rows = 96;
    const small = document.createElement('canvas');
    small.width = cols;
    small.height = rows;
    const sg = small.getContext('2d', { willReadFrequently: true });
    if (!sg) throw new Error('no 2d context');
    const depth = 8;
    const raw = scene.edge(sg, cols, depth);
    let edge = Array.from({ length: cols }, (_, x): Rgb => {
      const sum: Rgb = [0, 0, 0];
      for (let y = 0; y < depth; y++) for (let n = 0; n < 3; n++) sum[n] += raw[(y * cols + x) * 4 + n] / depth;
      return sum;
    });
    // 抹掉颗粒带来的逐列起伏
    for (let pass = 0; pass < 3; pass++) edge = edge.map((c, x) => mix(c, mix(edge[Math.max(0, x - 1)], edge[Math.min(cols - 1, x + 1)], 0.5), 0.5));
    const average = edge.reduce<Rgb>((sum, c) => [sum[0] + c[0] / cols, sum[1] + c[1] / cols, sum[2] + c[2] / cols], [0, 0, 0]);
    const light = (average[0] * 0.3 + average[1] * 0.59 + average[2] * 0.11) / 255;
    const day = step(light, 0.22, 0.6);
    const image = sg.createImageData(cols, rows);
    const a = mix(mix(average, NIGHT, 0.35), HIGH_BLUE, day);
    const b = mix(mix(average, NIGHT, 0.72), DEEP_BLUE, day);
    for (let y = 0; y < rows; y++) {
      const up = 1 - (y + 0.5) / rows;
      const t = step(up, 0, 1); // 两头放缓，和首屏的天色、上方的夜空都接得平顺
      for (let x = 0; x < cols; x++) {
        // 左右差异（霞光）往上很快收拢，不拖成竖直光柱
        const from = mix(edge[x], average, step(up, 0, 0.42));
        // 三次曲线穿过四个颜色，中间没有折痕
        const k = [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3];
        const i = (y * cols + x) * 4;
        for (let n = 0; n < 3; n++) image.data[i + n] = from[n] * k[0] + a[n] * k[1] + b[n] * k[2] + NIGHT[n] * k[3];
        image.data[i + 3] = 255;
      }
    }
    sg.putImageData(image, 0, 0);
    g.imageSmoothingQuality = 'high';
    // 四边各让半个像素格，拉伸后的边缘颜色才和首屏对得上
    g.drawImage(small, 0.5, 0.5, cols - 1, rows - 1, 0, 0, w, h + 2);

    const tile = document.createElement('canvas');
    tile.width = tile.height = 128;
    const tg = tile.getContext('2d');
    if (tg) {
      const noise = tg.createImageData(128, 128);
      for (let i = 0; i < noise.data.length; i += 4) {
        noise.data[i] = noise.data[i + 1] = noise.data[i + 2] = 128 + (Math.random() + Math.random() - 1) * 110;
        noise.data[i + 3] = 255;
      }
      tg.putImageData(noise, 0, 0);
      g.save();
      g.globalCompositeOperation = 'overlay';
      g.globalAlpha = 0.06;
      g.fillStyle = g.createPattern(tile, 'repeat') ?? 'transparent';
      g.fillRect(0, 0, w, h + 2);
      g.restore();
    }

    scene.above(g, h, dpr);
    // 越往上星星越多，和天文页的星空连成一片
    for (const s of makeStars(w, h, { ...starfield, seed: starfield.seed + 1, density: 0.22 })) {
      g.globalAlpha = step(1 - s.y / h, 0.25, 0.9);
      drawStar(g, s, starfield);
    }
    // 白天有两缕薄云从眼前掠过
    const veil = day * scene.cloudAlpha;
    if (veil > 0.05) {
      for (const [sx, sy, sw, sh, x, y, size, alpha] of [[752, 0, 160, 80, 0.62, 0.66, 0.4, 0.5], [752, 84, 140, 60, 0.08, 0.4, 0.34, 0.26]]) {
        const cw = Math.max(260, w * size);
        g.globalAlpha = alpha * veil;
        g.drawImage(scene.clouds, sx, sy, sw, sh, w * x, h * y, cw, (cw * sh) / sw);
      }
    }
    return day;
  };

  /** pressed：点下去的时刻（performance.now），等代码下载的时间也算在内 */
  const fly = (scene: FlightScene, at: { x: number; y: number } | null, pressed: number, goal: SkyGoal) => {
    if (stop) return;
    const isM31 = !goal.slug || goal.slug === 'm31';
    const isSun = goal.slug === 'sun';
    warm(goal);

    const w = page.clientWidth;
    const vh = innerHeight;
    const overlay = el('sky-flight', document.body);
    const body = isSun ? el('flight-sun', overlay) : el('flight-layer', overlay);
    const status = el('flight-status', overlay, 'p');
    status.setAttribute('role', 'status');
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    const forget = () => {
      try {
        sessionStorage.removeItem(FLAG);
      } catch {
        // 存不了就只是文字不淡入
      }
    };
    let animations: Animation[] = [];
    let phase: 'fly' | 'leave' | 'back' = 'fly';
    let timers: number[] = [];

    const reset = (fadeMs: number) => {
      timers.forEach(clearTimeout);
      removeEventListener('keydown', onKey, true);
      removeEventListener('click', onClick, true);
      removeEventListener('pageshow', onShow);
      if (isM31) removeEventListener('pageswap', onSwap);
      removeEventListener('resize', onResize);
      reduce.removeEventListener('change', cutShort);
      animations.forEach((a) => a.cancel());
      root.classList.remove('is-looking-up');
      root.style.scrollbarGutter = '';
      if (isM31) photo = null; // 照片节点随过渡层一起移除，下次重新取（走缓存）
      stop = null;
      if (fadeMs > 0) {
        overlay.style.pointerEvents = 'none';
        overlay.animate([{ opacity: 1 }, { opacity: 0 }], { duration: fadeMs, fill: 'forwards' }).finished.then(() => overlay.remove(), () => overlay.remove());
      } else overlay.remove();
    };
    stop = reset;

    const go = () => {
      timers.forEach(clearTimeout); // 重试时重新计时，不然新的换页会被上一次的时限停掉
      location.assign(goal.href);
      timers = [
        window.setTimeout(() => (status.textContent = goal.opening || '正在打开天文…'), 1000),
        window.setTimeout(() => {
          window.stop(); // 首页还回去以后，迟到的页面不能再突然跳出来
          forget();
          reset(200);
        }, GIVE_UP),
      ];
    };
    const leave = () => {
      if (phase !== 'fly') return;
      phase = 'leave';
      try {
        sessionStorage.setItem(FLAG, '1');
      } catch {
        // 存不了就只是文字不淡入
      }
      go();
    };

    const cancel = () => {
      if (phase === 'back') return;
      if (phase === 'leave') window.stop();
      phase = 'back';
      timers.forEach(clearTimeout);
      forget();
      root.classList.remove('is-looking-up');
      if (!animations.length) {
        reset(0);
        return;
      }
      animations.forEach((a) => {
        a.reverse();
        a.updatePlaybackRate(-1.8);
      });
      Promise.all(animations.map((a) => a.finished)).then(() => stop === reset && reset(0), () => {});
    };
    /** 不能再播下去（旋转屏幕、改窗口、打开了减少动态）：盖上底色直接换页 */
    const cutShort = () => {
      body.style.visibility = 'hidden';
      overlay.style.background = isSun ? SUN_CUT : `rgb(${NIGHT})`;
      if (phase === 'back') reset(0);
      else leave();
    };
    const onResize = () => {
      // 手机地址栏收放只改变一点高度，不算
      if (page.clientWidth !== w || Math.abs(innerHeight - vh) > 160) cutShort();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      cancel();
    };
    const onClick = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      // 连点两下不算催促；看够了再点一下就直接过去
      if (performance.now() - pressed <= 250) return;
      if (phase === 'leave') go(); // 上一次换页可能被停掉了，再试一次
      else leave();
    };
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) reset(reduce.matches ? 0 : 200);
    };
    const onSwap = (e: Event) => {
      const fade = (e as Event & { viewTransition?: ViewTransition | null }).viewTransition;
      if (!fade) return;
      fade.ready.catch(() => {}); // 跳过时它必然落空，不算错误
      fade.skipTransition();
    };
    addEventListener('keydown', onKey, true);
    addEventListener('click', onClick, true);
    addEventListener('pageshow', onShow);
    // 只有总览与 M31 终帧同图同位，跳过全站跨页淡化；其他专题保留 200ms 柔和跨页淡化
    if (isM31) addEventListener('pageswap', onSwap);
    addEventListener('resize', onResize);
    reduce.addEventListener('change', cutShort);

    if (isSun) {
      // 太阳：不抬头、不经过夜空，从点击点以圆形铺开暖金太阳背景（620ms）
      body.style.background = SUN_CUT;
      const ox = at ? `${at.x}px` : '50%';
      const oy = at ? `${at.y}px` : '38%';
      const cx = at ? at.x : w * 0.5;
      const cy = at ? at.y : vh * 0.38;
      const maxR = Math.ceil(Math.hypot(Math.max(cx, w - cx), Math.max(cy, vh - cy)));
      const applySunArt = (art: string | null) => {
        if (!art || stop !== reset || body.firstChild) return;
        // 和太阳页首屏同宽同高，渐变才对得上；再往下是落地页的底色
        const disc = el('flight-photo is-ready', body);
        disc.style.height = 'min(var(--photo-height), 92svh)';
        disc.style.background = art;
        disc.style.right = `${scrollbarWidth()}px`;
        body.style.background = `rgb(${NIGHT})`;
      };
      const artDone = goal.art ? goal.art.then(applySunArt, () => {}) : Promise.resolve();
      void Promise.race([artDone, wait(150)]).then(() => {
        if (phase !== 'fly' || stop !== reset) return;
        animations = [
          body.animate(
            [{ clipPath: `circle(0px at ${ox} ${oy})` }, { clipPath: `circle(${maxR}px at ${ox} ${oy})` }],
            { duration: 620, easing: EASE, fill: 'both' },
          ),
        ];
        animations[0].finished.then(async () => {
          if (phase !== 'fly') return;
          if (!body.firstChild) await Promise.race([artDone, wait(250)]);
          if (phase === 'fly') leave();
        }, () => {});
      });
      return;
    }

    const from = hero.getBoundingClientRect();
    const bar = scrollbarWidth();
    const frame = el('flight-photo', body);
    if (goal.slug) frame.style.height = 'min(var(--photo-height), 92svh)';
    frame.style.right = `${bar}px`;
    const m31 = isM31 ? loadPhoto() : null;
    if (m31?.node) frame.appendChild(m31.node);

    const rest = Math.max(vh, frame.offsetHeight);
    const [backdrop, starCtx] = surface(body, innerWidth, vh, Math.min(devicePixelRatio || 1, 2), 0);
    backdrop.style.width = `${innerWidth - bar}px`;
    for (const s of makeStars(innerWidth, vh, starfield)) drawStar(starCtx, s, starfield);
    body.insertBefore(backdrop, body.firstChild); // 照片压在星空上面，和天文页的层次一致
    const transit = Math.round(Math.max(260, vh * 0.62));
    const day = paintTransit(body, scene, w, transit, rest);
    const travel = rest + transit - from.top;
    body.style.height = `${rest + transit}px`;

    if (at) {
      const glow = el('flight-glow', body);
      glow.style.left = `${at.x}px`;
      glow.style.top = `${at.y + travel}px`;
    }

    if (innerWidth > root.clientWidth) root.style.scrollbarGutter = 'stable';
    root.classList.add('is-looking-up');
    const timing: KeyframeAnimationOptions = { duration: 860 + 260 * day, delay: LIFT_OFF, easing: EASE, fill: 'both' };
    const y = (v: number) => ({ transform: `translate3d(0, ${v}px, 0)` });
    animations = [
      page.animate([y(0), y(travel)], timing),
      body.animate([y(-travel), y(0)], timing),
      // 照片比天空远，落得慢一点
      frame.animate([y(-vh * 0.12), y(0)], timing),
    ];

    let shown: Promise<unknown> | undefined;
    const arrived = isM31
      ? m31!.ready.then((ok) => {
          if (!ok) return;
          frame.classList.add('is-ready');
          // 按浏览器真正播完淡入算，不按时间估：主线程忙的时候淡入会晚开始
          const fades = frame.getAnimations().filter((a) => a instanceof CSSTransition);
          shown = Promise.all(fades.map((a) => a.finished)).catch(() => {});
        })
      : (goal.art ?? Promise.resolve(null)).then(
          (art) => {
            if (!art || stop !== reset) return;
            frame.style.background = art;
            if (goal.slug === 'm42') frame.style.maskImage = 'linear-gradient(#000 72%, transparent)';
            frame.classList.add('is-ready');
            const fades = frame.getAnimations().filter((a) => a instanceof CSSTransition);
            shown = Promise.all(fades.map((a) => a.finished)).catch(() => {});
          },
          () => {},
        );

    Promise.all(animations.map((a) => a.finished)).then(async () => {
      if (phase !== 'fly') return;
      if (!shown) await Promise.race([arrived, wait(400)]);
      await shown; // 终帧背景完全显现后再换页
      leave();
    }, () => {});
  };

  return {
    warm,
    fly(...args: Parameters<typeof fly>) {
      try {
        fly(...args);
      } catch (error) {
        stop?.(0); // 布置到一半出错，不能把遮罩留在页面上
        throw error;
      }
    },
  };
}

export type SkyFlight = ReturnType<typeof createFlight>;
