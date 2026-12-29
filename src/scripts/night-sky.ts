// 首页夜空的绘制：星、行星、月亮、银河。天色够暗才下载，不占首包
import { SKY_HEIGHT, MEADOW_REF, type SkyAtmosphere, type SkyClock, type TextRegion } from '../config/meadow-scene';
import { STAR_TINTS, decodeFaint, decodeStars, paintMilkyWay, project, skyFrame, smudge, solarSystem, sprinkle, type Frame, type MilkyMap, type SkyRaster, type SkyStar, type Vec } from '../config/meadow-stars';
import { STAR_DATA } from '../config/star-catalog';

type Ctx = CanvasRenderingContext2D;
export interface Moon { x: number; y: number; /** 月面、月晕的浓淡 */ alpha: number; halo: number; lit: number; /** 亮面朝向、月面上方朝向（弧度） */ limb: number; north: number }
export interface NightView {
  readonly atmo: SkyAtmosphere;
  readonly clock: SkyClock;
  readonly text?: TextRegion;
  /** 画面左右缘在场景里的位置 */
  readonly span: readonly [number, number];
}
const buffer = (w: number, h: number): Ctx | null => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c.getContext('2d');
};
const clamp = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (v: number) => { const t = clamp(v); return t * t * (3 - 2 * t); };
/** 离文字有多近：1 在字上，0 在 pad 之外 */
const overText = (t: TextRegion | undefined, x: number, y: number, pad: number) => t
  ? 1 - smooth(Math.hypot(Math.max(t.x0 - x, 0, x - t.x1), Math.max(t.y0 - y, 0, y - t.y1)) / pad) : 0;

/** 月面：暖白底、几块淡月海，按亮面朝向切出月相 */
function paintMoon(g: Ctx, size: number, { lit, limb, north }: Moon) {
  const r = size * 0.44;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, size, size);
  g.translate(size / 2, size / 2);
  g.rotate(limb);
  // 明暗界线叠几层，边缘是渐变的
  g.fillStyle = '#f6f0df';
  for (const [grow, a] of [[0.07, 0.16], [0.045, 0.22], [0.02, 0.32], [-0.005, 0.45], [-0.03, 1]]) {
    const k = clamp(lit + grow * Math.min(1, 6 * (1 - lit), 6 * lit));
    g.globalAlpha = a;
    g.beginPath();
    g.arc(0, 0, r, -Math.PI / 2, Math.PI / 2);
    g.ellipse(0, 0, r * Math.abs(1 - 2 * k), r, 0, Math.PI / 2, Math.PI * 1.5, k < 0.5);
    g.fill();
  }
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-atop';
  g.rotate(north - limb);
  for (const [x, y, s, a] of [[-0.32, -0.3, 0.38, 0.5], [0.2, -0.36, 0.28, 0.46], [0.38, -0.08, 0.28, 0.44], [0.62, -0.24, 0.16, 0.4], [-0.45, 0.14, 0.38, 0.42], [-0.12, 0.4, 0.26, 0.26], [0.5, 0.22, 0.2, 0.26]]) {
    const m = g.createRadialGradient(x * r, y * r, 0, x * r, y * r, s * r);
    m.addColorStop(0, `rgba(150, 150, 158, ${a})`);
    m.addColorStop(1, 'rgba(150, 150, 158, 0)');
    g.fillStyle = m;
    g.fillRect(-r, -r, r * 2, r * 2);
  }
  // 暗面留一点地照，看得出是个完整的圆
  g.globalCompositeOperation = 'destination-over';
  g.fillStyle = 'rgba(70, 86, 124, 0.7)';
  g.beginPath();
  g.arc(0, 0, r * 0.985, 0, Math.PI * 2);
  g.fill();
  g.globalCompositeOperation = 'source-over';
}

/** 银河图上下共多少度，和 scripts/build-milky-way.py 一致 */
const MAP_SPAN = 60;
/** 每帧最多花在银河上的毫秒数 */
const SLICE_MS = 5;
const RGB = STAR_TINTS.map((tint) => [1, 3, 5].map((i) => parseInt(tint.slice(i, i + 2), 16)));

interface MilkyJob { readonly g: Ctx; readonly img: ImageData; readonly raster: SkyRaster; readonly frame: Frame; readonly cols: readonly [number, number]; readonly shade: (x: number, y: number) => number; row: number }

export function createNight(image: (CanvasImageSource & { width: number; height: number }) | null) {
  const stars = decodeStars(STAR_DATA);
  let map: MilkyMap | null = null;
  const src = image && buffer(image.width, image.height);
  if (src) {
    src.drawImage(image, 0, 0);
    map = { w: image.width, h: image.height, span: MAP_SPAN, data: src.getImageData(0, 0, image.width, image.height).data };
  }
  const glow = STAR_TINTS.map((tint) => {
    const g = buffer(64, 64);
    if (g) {
      // 中心亮、很快落下去、边缘慢慢散尽，像眼睛里的星芒，不是一个圆盘
      const halo = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      for (let q = 0; q <= 1; q += 0.0625) {
        const a = 0.74 * Math.exp(-q * 14) + 0.26 * (1 - q) ** 3.2;
        halo.addColorStop(q, tint + Math.round(a * 255).toString(16).padStart(2, '0'));
      }
      g.fillStyle = halo;
      g.fillRect(0, 0, 64, 64);
    }
    return g?.canvas;
  });
  const moonBuf = buffer(112, 112);
  let moonKey = '';
  // 细图画两张轮流用：一张在台前，一张分几帧慢慢画，画完再换，不卡顿；暗星与深空单开一张轻量缓冲并复用像素数组
  const quick = buffer(336, SKY_HEIGHT / 4);
  const fine = [0, 1].map(() => buffer(MEADOW_REF.width, SKY_HEIGHT));
  const faintBuf = buffer(MEADOW_REF.width, SKY_HEIGHT);
  const faintImg = faintBuf?.createImageData(MEADOW_REF.width, SKY_HEIGHT) ?? null;
  let faint: SkyStar[] = [];
  let faintReady = false;
  let shown: Ctx | null = null, job: MilkyJob | null = null, milkyKey = '', milkyAt = 0;
  const begin = (g: Ctx, { text, span }: NightView): MilkyJob => {
    const { width: w, height: h } = g.canvas, img = g.createImageData(w, h);
    return { g, img, raster: { w, h, top: 0, skyH: SKY_HEIGHT, out: img.data }, frame, row: 0,
      cols: [Math.max(0, Math.floor(span[0] / MEADOW_REF.width * w) - 2), Math.min(w, Math.ceil(span[1] / MEADOW_REF.width * w) + 2)],
      shade: (x, y) => 1 - 0.72 * overText(text, x, y, 170) };
  };
  const advance = (work: MilkyJob, until: number) => {
    if (!map) return;
    const { raster, cols, shade } = work;
    while (work.row < raster.h) {
      const to = Math.min(raster.h, work.row + 8);
      paintMilkyWay(map, work.frame, raster, work.row, to, cols, shade);
      work.row = to;
      if (performance.now() > until) break;
    }
    if (work.row < raster.h) return;
    if (work.g !== quick) {
      if (performance.now() > until) return; // 点星星留给下一帧
      if (faintBuf && faintImg) {
        const d = faintImg.data;
        d.fill(0);
        for (let i = 3; i < d.length; i += 4) d[i] = 255;
        const fr: SkyRaster = { w: raster.w, h: raster.h, top: 0, skyH: SKY_HEIGHT, out: d };
        smudge(work.frame, fr, shade);
        sprinkle(faint, RGB, work.frame, fr, shade);
        faintBuf.putImageData(faintImg, 0, 0);
        faintReady = true;
      }
    }
    work.g.putImageData(work.img, 0, 0);
    shown = work.g;
    job = null;
  };

  let cacheKey = 0, frame!: Frame, system!: ReturnType<typeof solarSystem>;
  const at = { x: 0, y: 0, sinAlt: 0 };
  const sync = (clock: SkyClock) => {
    const key = clock.epochMs;
    if (key === cacheKey) return;
    cacheKey = key;
    frame = skyFrame(clock);
    system = solarSystem(key, frame.up);
  };
  /** 从 v 稍微挪向 to，看画面上往哪边走 */
  const heading = (v: Vec, to: Vec) => {
    const q = { x: 0, y: 0, sinAlt: 0 };
    project(v, frame, q, 1e4);
    const { x, y } = q;
    const s = to[0] * v[0] + to[1] * v[1] + to[2] * v[2];
    project([v[0] + 0.01 * (to[0] - s * v[0]), v[1] + 0.01 * (to[1] - s * v[1]), v[2] + 0.01 * (to[2] - s * v[2])], frame, q, 1e4);
    return Math.atan2(q.y - y, q.x - x);
  };

  /** 月光越亮、月亮越高，银河越淡；暗星与深空受月光压制较轻，但不盖过银河 */
  const curve = (atmo: SkyAtmosphere) => clamp((atmo.starAlpha - 0.28) / 0.72) ** 1.25;
  const washOf = (moon: Moon) => {
    const { up } = frame, m = system.moon;
    return moon.lit ** 1.5 * clamp((up[0] * m[0] + up[1] * m[1] + up[2] * m[2]) * 3);
  };
  const milkyStrength = (atmo: SkyAtmosphere, moon: Moon) =>
    clamp(0.93 * (1 - 0.48 * washOf(moon)) * curve(atmo));
  const faintStrength = (atmo: SkyAtmosphere, moon: Moon) =>
    Math.min(milkyStrength(atmo, moon), clamp(0.85 * (1 - 0.38 * washOf(moon)) * curve(atmo)));

  return {
    moon({ atmo, clock, text }: NightView): Moon {
      sync(clock);
      const { moon, sun } = system;
      const seen = project(moon, frame, at, 200);
      const { x, y, sinAlt } = at;
      const lit = (1 - (moon[0] * sun[0] + moon[1] * sun[1] + moon[2] * sun[2])) / 2;
      const shown = seen && lit > 0.01 ? clamp((atmo.nightFactor - 0.6) / 0.16) * clamp(sinAlt * 12) : 0;
      const near = overText(text, x, y, 46);
      return {
        x, y, lit, limb: heading(moon, sun), north: heading(moon, [0, 0, 1]) + Math.PI / 2,
        // 月亮走到文字后面时像躲进薄云：只留月晕，不和字叠在一起
        alpha: shown * clamp(1 - near * 2.2), halo: shown * (1 - 0.35 * near),
      };
    },

    drawMoon(target: Ctx, moon: Moon, veil = 1) {
      if (!moonBuf || moon.alpha < 0.01) return;
      const key = [moon.lit, moon.limb, moon.north].map((v) => v.toFixed(2)).join();
      if (key !== moonKey) {
        moonKey = key;
        paintMoon(moonBuf, 112, moon);
      }
      target.save();
      if (moon.alpha < 0.98 && veil === 1) target.globalCompositeOperation = 'screen';
      if (veil === 1) {
        const halo = target.createRadialGradient(moon.x, moon.y, 16, moon.x, moon.y, 84);
        halo.addColorStop(0, `rgba(206, 216, 240, ${0.3 * moon.lit * moon.alpha})`);
        halo.addColorStop(0.4, `rgba(180, 196, 232, ${0.1 * moon.lit * moon.alpha})`);
        halo.addColorStop(1, 'rgba(180, 196, 232, 0)');
        target.fillStyle = halo;
        target.fillRect(moon.x - 84, moon.y - 84, 168, 168);
      }
      target.globalAlpha = moon.alpha * veil;
      target.drawImage(moonBuf.canvas, moon.x - 20, moon.y - 20, 40, 40);
      target.restore();
    },

    /** 暗星晚一步到，补进下一张银河 */
    addFaint(data: string) {
      faint = decodeFaint(data);
      milkyKey = '';
    },

    drawMilkyWay(target: Ctx, view: NightView, moon: Moon, still: boolean) {
      const { atmo, clock, text, span } = view;
      if (!map || atmo.starAlpha <= 0.28) return;
      sync(clock);
      // 开场天色快进时每帧重画小图；停稳后换细图，之后每 20 秒更新一次。离开几分钟再回来，先留着旧的细图，不糊一下
      const rushing = Math.abs(clock.epochMs - milkyAt) > (shown === quick ? 2000 : 300000) && milkyAt > 0 && !still;
      milkyAt = clock.epochMs;
      if (rushing || !shown) {
        faintReady = false;
        if (quick) advance(begin(quick, view), Infinity);
        job = null;
        milkyKey = '';
      }
      if (!rushing) {
        const key = [Math.round(clock.epochMs / 20000), text?.x1.toFixed(), text?.y1.toFixed(), span.map(Math.round)].join();
        if (key !== milkyKey) {
          milkyKey = key;
          const g = fine[shown === fine[0] ? 1 : 0];
          job = g && begin(g, view);
        }
        if (job) advance(job, still ? Infinity : performance.now() + SLICE_MS);
      }
      if (!shown) return;
      target.save();
      target.globalCompositeOperation = 'screen';
      target.imageSmoothingQuality = 'high';
      target.globalAlpha = milkyStrength(atmo, moon);
      target.drawImage(shown.canvas, 0, 0, MEADOW_REF.width, SKY_HEIGHT);
      if (shown !== quick && faintReady && faintBuf) {
        target.globalAlpha = faintStrength(atmo, moon);
        target.drawImage(faintBuf.canvas, 0, 0, MEADOW_REF.width, SKY_HEIGHT);
      }
      target.restore();
    },

    /** 抬头时首屏上沿以外的银河与暗星：从 edge 往上接着画，越高越淡，与首屏同公式无缝衔接 */
    drawMilkyAbove(target: Ctx, { atmo, clock, text, span }: NightView, moon: Moon, edge: number) {
      const rise = 260, w = MEADOW_REF.width, g = map && atmo.starAlpha > 0.28 ? buffer(w, rise) : null;
      if (!map || !g) return;
      sync(clock);
      const img = g.createImageData(w, rise), top = edge + 4 - rise; // 过渡层比首屏上沿多盖两像素，银河也多画一点
      const raster = { w, h: rise, top, skyH: rise, out: img.data };
      const shade = (x: number, y: number) => smooth((y - top) / rise) * (1 - 0.72 * overText(text, x, y, 170));
      paintMilkyWay(map, frame, raster, 0, rise, [Math.max(0, Math.floor(span[0])), Math.min(w, Math.ceil(span[1]))], shade);
      g.putImageData(img, 0, 0);
      target.save();
      target.globalCompositeOperation = 'screen';
      target.globalAlpha = milkyStrength(atmo, moon);
      target.drawImage(g.canvas, 0, top);
      const fg = buffer(w, rise);
      if (fg) {
        const fi = fg.createImageData(w, rise);
        const fr = { w, h: rise, top, skyH: rise, out: fi.data };
        for (let i = 3; i < fi.data.length; i += 4) fi.data[i] = 255;
        smudge(frame, fr, shade);
        sprinkle(faint, RGB, frame, fr, shade);
        fg.putImageData(fi, 0, 0);
        target.globalAlpha = faintStrength(atmo, moon);
        target.drawImage(fg.canvas, 0, top);
      }
      target.restore();
    },

    /** 逐颗画星和行星；reach > 0 时只画首屏上沿以外、往上 reach 之内的，越高越淡 */
    drawStars(g: Ctx, { atmo, clock, text }: NightView, t: number, still: boolean, pointer: { x: number; y: number; now: number }, top = 0, reach = 0) {
      sync(clock);
      g.save();
      const all = system.planets.length;
      for (let i = -all; i < stars.length; i++) {
        const planet = i < 0, star = planet ? system.planets[i + all] : stars[i];
        const mag = Math.max(-2.2, star.mag);
        if (!project(star.at, frame, at, reach || undefined) || (reach && at.y >= top)) continue;
        // 暮色里亮星先出现；越近地平线越暗、越闪；行星不闪
        const emerge = clamp(atmo.starAlpha * 7 - mag - 0.6);
        if (emerge <= 0) continue;
        const twinkle = still || planet ? 1 : 1 - (0.05 + 0.2 * (1 - at.sinAlt)) * (0.5 + 0.5 * Math.sin(t * (1.1 + (i % 7) * 0.23) + i * 2.4));
        const lift = pointer.now > 0.01 ? 1 + 0.75 * pointer.now * Math.exp(-((at.x - pointer.x) ** 2 + (at.y - pointer.y) ** 2) / 22500) : 1;
        g.globalAlpha = Math.min(1, (1.23 - mag * 0.105) * emerge * Math.min(1, 0.25 + at.sinAlt * 2) * twinkle * lift) * (reach ? Math.max(0, 1 - (top - at.y) / reach) : 1) * (1 - 0.95 * Math.min(1, 1.4 * overText(text, at.x, at.y, 17))); // 字后面的星只留一点影子
        const r = Math.max(0.66, 2.1 - mag * 0.3 + 0.12 * Math.max(0, 2 - mag)) * (0.6 + 0.4 * lift);
        const halo = glow[star.tint];
        if (mag < 5.0 && halo) {
          const h = r * (6.5 + 6 * clamp((2.5 - mag) / 3.5)), a = g.globalAlpha;
          g.globalAlpha = a * clamp((5.2 - mag) / 2.2) * (1 - 0.9 * overText(text, at.x, at.y, 48));
          g.drawImage(halo, at.x - h, at.y - h, h * 2, h * 2);
          g.globalAlpha = a;
        }
        g.fillStyle = STAR_TINTS[star.tint];
        g.beginPath();
        g.arc(at.x, at.y, r * 0.9, 0, Math.PI * 2);
        g.fill();
      }
      g.restore();
    },
  };
}
export type Night = ReturnType<typeof createNight>;
