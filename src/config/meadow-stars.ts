// 首页夜空的天文计算：亮星、银河、月亮、行星在当地此刻的位置（纯数学，不碰 DOM）
import type { SkyClock } from './meadow-clock.ts';

export type Vec = readonly [number, number, number];
export interface SkyStar { readonly at: Vec; readonly mag: number; /** 0（蓝白）..7（橙红） */ readonly tint: number }
export interface Projected { x: number; y: number; /** 地平高度的正弦 */ sinAlt: number }

const RAD = Math.PI / 180;
const sin = (deg: number) => Math.sin(deg * RAD), cos = (deg: number) => Math.cos(deg * RAD);
const toVec = (raDeg: number, decDeg: number): Vec => [cos(decDeg) * cos(raDeg), cos(decDeg) * sin(raDeg), sin(decDeg)];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v: Vec): Vec => { const n = Math.hypot(...v); return [v[0] / n, v[1] / n, v[2] / n]; };

/** B-V 由蓝到红的 8 档星色，已压低饱和度 */
export const STAR_TINTS = ['#c9d8ff', '#dbe5ff', '#edf1ff', '#fbf8f2', '#fff3dc', '#ffe8c4', '#ffdaab', '#ffcb98'] as const;

export function decodeStars(base64: string): SkyStar[] {
  const raw = atob(base64);
  return Array.from({ length: raw.length >> 2 }, (_, k) => {
    const i = k * 4;
    const v = ((raw.charCodeAt(i) << 24) | (raw.charCodeAt(i + 1) << 16) | (raw.charCodeAt(i + 2) << 8) | raw.charCodeAt(i + 3)) >>> 0;
    return { at: toVec((v >>> 20) / 4096 * 360, ((v >>> 9) & 2047) / 2047 * 180 - 90), mag: ((v >>> 3) & 63) / 63 * 8.2 - 1.5, tint: v & 7 };
  });
}

/** 暗星按位置排序、只存间隔，格式见 scripts/build-star-catalog.mjs */
export function decodeFaint(base64: string): SkyStar[] {
  const raw = atob(base64), stars: SkyStar[] = [];
  let key = 0;
  for (let i = 0; i < raw.length;) {
    let byte = 128;
    for (let shift = 0; byte > 127; shift += 7) {
      byte = raw.charCodeAt(i++);
      key += (byte & 127) << shift;
    }
    const v = raw.charCodeAt(i++);
    stars.push({ at: toVec((key & 4095) / 4096 * 360, (key >> 12) / 2047 * 180 - 90), mag: 5.5 + (v >> 3) / 31 * 2, tint: v & 7 });
  }
  return stars;
}

// ── 朝哪儿看 ─────────────────────────────────────────────
// 朝赤道方向（北半球朝正南，南半球朝正北）、中心仰角 28° 的球极投影；地平线落在参考坐标 y≈450，画面上缘约 62°
const VIEW = { cx: 672, cy: 248, r: 405, s: sin(28), c: cos(28) } as const;

/** 地轴在缓慢转向（岁差）：把当日赤道坐标换回星表用的 2000 年坐标，绕黄极转回去 */
const toJ2000 = (v: Vec, epochMs: number): Vec => {
  const p = -1.39697 * (epochMs / 86400000 - 10957.5) / 36525, k: Vec = [0, -sin(23.4393), cos(23.4393)];
  const along = dot(k, v) * (1 - cos(p));
  return [
    v[0] * cos(p) + (k[1] * v[2] - k[2] * v[1]) * sin(p) + k[0] * along,
    v[1] * cos(p) + (k[2] * v[0] - k[0] * v[2]) * sin(p) + k[1] * along,
    v[2] * cos(p) + (k[0] * v[1] - k[1] * v[0]) * sin(p) + k[2] * along,
  ];
};

/** 画面坐标轴（右、前、上）在 2000 年赤道坐标系里的方向 */
export interface Frame { readonly right: Vec; readonly ahead: Vec; readonly up: Vec }

export function skyFrame({ lat, lon, epochMs }: SkyClock): Frame {
  const lst = (18.697374558 + 24.06570982441908 * (epochMs / 86400000 - 10957.5)) * 15 + lon;
  const f = lat < 0 ? -1 : 1;
  const west: Vec = [sin(lst), -cos(lst), 0];
  return {
    right: toJ2000([west[0] * f, west[1] * f, 0], epochMs),
    ahead: toJ2000([sin(lat) * cos(lst) * f, sin(lat) * sin(lst) * f, -cos(lat) * f], epochMs),
    up: toJ2000([cos(lat) * cos(lst), cos(lat) * sin(lst), sin(lat)], epochMs),
  };
}

/** 结果写进 out；在地平线下或画面外返回 false */
export function project(v: Vec, f: Frame, out: Projected, margin = 6): boolean {
  const up = dot(v, f.up), ahead = dot(v, f.ahead);
  out.sinAlt = up;
  const depth = 1 + VIEW.s * up + VIEW.c * ahead;
  if (depth < 0.5) return false;
  const k = 2 * VIEW.r / depth;
  out.x = VIEW.cx + k * dot(v, f.right);
  out.y = VIEW.cy - k * (VIEW.c * up - VIEW.s * ahead);
  return up > 0 && out.x > -margin && out.x < 1344 + margin && out.y > -margin && out.y < 480 + margin;
}

// ── 太阳、月亮、行星（低精度，误差约 0.3°，肉眼看不出） ────────────────

const ecliptic = (lon: number, lat: number, r = 1): Vec => {
  const x = r * cos(lat) * cos(lon), y = r * cos(lat) * sin(lon), z = r * sin(lat);
  return [x, y * cos(23.4393) - z * sin(23.4393), y * sin(23.4393) + z * cos(23.4393)];
};

// a, e, i, L, ϖ, Ω 及 L、ϖ 的每世纪变化（JPL 近似根数 1800–2050），末位为绝对星等与星色
const PLANETS = [
  [1.00000261, 0.01671123, 0, 100.46457166, 102.93768193, 0, 35999.37244981, 0.323, 0, 0],
  [0.72333566, 0.00677672, 3.39467605, 181.9790995, 131.60246718, 76.67984255, 58517.81538729, 0.0027, -4.4, 3],
  [1.52371034, 0.0933941, 1.84969142, -4.55343205, -23.94362959, 49.55953891, 19140.30268499, 0.444, -1.52, 7],
  [5.202887, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909, 3034.74612775, 0.2125, -9.4, 4],
  [9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448, 1222.49362201, -0.419, -8.9, 5],
] as const;

function orbit([a, e, i, L0, w0, node, dL, dw]: (typeof PLANETS)[number], T: number): Vec {
  const w = w0 + dw * T, M = (L0 + dL * T - w) * RAD;
  let E = M;
  for (let k = 0; k < 6; k++) E = M + e * Math.sin(E);
  const x = a * (Math.cos(E) - e), y = a * Math.sqrt(1 - e * e) * Math.sin(E);
  const r = Math.hypot(x, y), u = Math.atan2(y, x) / RAD + w - node;
  return ecliptic(node + Math.atan2(sin(u) * cos(i), cos(u)) / RAD, Math.asin(sin(u) * sin(i)) / RAD, r);
}

export function solarSystem(epochMs: number, up: Vec) {
  const d = epochMs / 86400000 - 10957.5, T = d / 36525;
  const earth = orbit(PLANETS[0], T);
  const sun = unit([-earth[0], -earth[1], -earth[2]]);
  const planets: SkyStar[] = PLANETS.slice(1).map((p) => {
    const h = orbit(p, T);
    const g: Vec = [h[0] - earth[0], h[1] - earth[1], h[2] - earth[2]];
    return { at: unit(g), mag: p[8] + 5 * Math.log10(Math.hypot(...h) * Math.hypot(...g)), tint: p[9] };
  });
  const L = 218.316 + 13.176396 * d, M = 134.963 + 13.064993 * d, F = 93.272 + 13.22935 * d;
  const D = 297.85 + 12.190749 * d, S = 357.529 + 0.985600 * d;
  const moon = ecliptic(
    L - 1.39697 * T + 6.289 * sin(M) + 1.274 * sin(2 * D - M) + 0.658 * sin(2 * D) + 0.214 * sin(2 * M) - 0.186 * sin(S) - 0.114 * sin(2 * F),
    5.128 * sin(F) + 0.281 * sin(M + F) + 0.278 * sin(M - F) + 0.173 * sin(2 * D - F), 60.3);
  // 月亮很近，站在地面看会比从地心看低一点
  return { sun, planets, moon: unit([moon[0] - up[0], moon[1] - up[1], moon[2] - up[2]]) };
}

// ── 银河 ─────────────────────────────────────────────

/** 银道坐标亮度图：经度 0–360° 横铺，纬度上下各 span / 2 度 */
export interface MilkyMap { readonly w: number; readonly h: number; readonly span: number; readonly data: Uint8ClampedArray }

const POLE = toVec(192.85948, 27.12825);
const CENTRE = toVec(266.40499, -28.93617);
const EAST: Vec = [POLE[1] * CENTRE[2] - POLE[2] * CENTRE[1], POLE[2] * CENTRE[0] - POLE[0] * CENTRE[2], POLE[0] * CENTRE[1] - POLE[1] * CENTRE[0]];

/** top、skyH：这张图在场景里从多高开始、覆盖多高 */
export interface SkyRaster { readonly w: number; readonly h: number; readonly top: number; readonly skyH: number; readonly out: Uint8ClampedArray }

/** 把当地此刻看到的银河画进小图的 from–to 行，加亮用；shade 给出某处还剩几成亮，cols 只画看得见的列 */
export function paintMilkyWay(map: MilkyMap, f: Frame, { w, h, top, skyH, out }: SkyRaster, from: number, to: number, cols: readonly [number, number], shade: (x: number, y: number) => number) {
  const [a0, a1, a2, b0, b1, b2, c0, c1, c2] = [CENTRE, EAST, POLE].flatMap((axis) => [dot(axis, f.right), dot(axis, f.ahead), dot(axis, f.up)]);
  const R2 = 4 * VIEW.r * VIEW.r;
  const { data, w: mw, h: mh, span } = map;
  for (let j = from; j < to; j++) {
    const y = top + (j + 0.5) / h * skyH, py = VIEW.cy - y;
    for (let i = cols[0]; i < cols[1]; i++) {
      const x = (i + 0.5) / w * 1344, px = x - VIEW.cx, rho = px * px + py * py;
      const c = (R2 - rho) / (R2 + rho), k = (1 + c) / (2 * VIEW.r);
      const up = VIEW.s * c + VIEW.c * py * k;
      const p = (j * w + i) * 4;
      out[p + 3] = 255;
      if (up <= 0) continue;
      const right = px * k, ahead = VIEW.c * c - VIEW.s * py * k;
      const my = (0.5 - Math.asin(c0 * right + c1 * ahead + c2 * up) / RAD / span) * mh - 0.5;
      if (my < 0 || my >= mh - 1) continue;
      const gain = Math.min(1, up * 2.4) * shade(x, y);
      const mx = (Math.atan2(b0 * right + b1 * ahead + b2 * up, a0 * right + a1 * ahead + a2 * up) / (2 * Math.PI) + 1) % 1 * mw - 0.5;
      const x0 = Math.floor(mx), y0 = Math.floor(my), u = mx - x0, t = my - y0;
      const col = (x0 + mw) % mw, row = y0 * mw;
      const q0 = (row + col) * 4, q1 = (row + (col + 1) % mw) * 4, r0 = q0 + mw * 4, r1 = q1 + mw * 4;
      // 抖动取整，暗部不出现色阶
      const noise = Math.random();
      for (let n = 0; n < 3; n++) {
        const v = (data[q0 + n] * (1 - u) + data[q1 + n] * u) * (1 - t) + (data[r0 + n] * (1 - u) + data[r1 + n] * u) * t;
        out[p + n] = Math.floor(v * gain + noise);
      }
    }
  }
}

/** 肉眼极限附近的暗星：直接点进银河那张图，一颗摊到相邻四个像素 */
export function sprinkle(stars: readonly SkyStar[], tints: readonly (readonly number[])[], f: Frame, { w, h, top, skyH, out }: SkyRaster, shade: (x: number, y: number) => number) {
  const at = { x: 0, y: 0, sinAlt: 0 };
  for (const star of stars) {
    if (!project(star.at, f, at, Math.max(0, -top))) continue;
    const x = at.x / 1344 * w - 0.5, y = (at.y - top) / skyH * h - 0.5, x0 = Math.floor(x), y0 = Math.floor(y);
    if (x0 < 0 || y0 < 0 || x0 >= w - 1 || y0 >= h - 1) continue;
    const power = 225 * 10 ** (-0.26 * (star.mag - 5.5)) * Math.min(1, 0.2 + at.sinAlt * 2) * shade(at.x, at.y);
    const u = x - x0, t = y - y0;
    for (const [dx, dy, part] of [[0, 0, (1 - u) * (1 - t)], [1, 0, u * (1 - t)], [0, 1, (1 - u) * t], [1, 1, u * t]]) {
      const p = ((y0 + dy) * w + x0 + dx) * 4;
      for (let n = 0; n < 3; n++) out[p + n] += power * part * tints[star.tint][n] / 255;
    }
  }
}

// 肉眼能看见的星云、星系和星团：赤经、赤纬、半长轴（度）、扁度、方位角、亮度、颜色
export const SMUDGES = [
  [10.68, 41.27, 1.25, 0.34, 38, 105, [255, 238, 214], 'm31'],
  [83.82, -5.39, 0.5, 0.8, 60, 130, [236, 206, 222], 'm42'],
  [80.9, -69.4, 3, 0.75, 160, 95, [222, 228, 255], 'lmc'],
  [13.2, -72.8, 1.7, 0.6, 45, 80, [222, 228, 255], 'smc'],
  [56.75, 24.12, 0.8, 0.8, 0, 42, [196, 214, 255], 'm45'],
  [130.1, 19.67, 0.6, 0.9, 0, 44, [240, 238, 236], 'm44'],
  [34.75, 57.14, 0.55, 0.6, 90, 56, [230, 234, 255], 'ngc869'],
  [201.7, -47.48, 0.28, 0.9, 0, 110, [255, 240, 220], 'omega-cen'],
] as const;

export type SmudgeId = (typeof SMUDGES)[number][7];
export interface SmudgeSpot {
  readonly id: SmudgeId;
  readonly x: number; readonly y: number;
  readonly dx: number; readonly dy: number; readonly long: number;
  readonly flat: number;
  readonly gain: number;
  readonly tint: readonly [number, number, number];
}

/** 参考画面里的椭圆和中心增亮，尚未乘图层不透明度。 */
export function smudgeSpots(f: Frame, shade: (x: number, y: number) => number, margin = 40): SmudgeSpot[] {
  const spots: SmudgeSpot[] = [];
  const at = { x: 0, y: 0, sinAlt: 0 }, tip = { x: 0, y: 0, sinAlt: 0 };
  for (const [ra, dec, size, flat, angle, power, tint, id] of SMUDGES) {
    if (!project(toVec(ra, dec), f, at, margin)) continue;
    project(toVec(ra + size * sin(angle) / cos(dec), dec + size * cos(angle)), f, tip, 1e4);
    const dx = tip.x - at.x, dy = tip.y - at.y, long = Math.hypot(dx, dy);
    const gain = power * Math.min(1, 0.2 + at.sinAlt * 2) * shade(at.x, at.y);
    spots.push({ id, x: at.x, y: at.y, dx, dy, long, flat, gain, tint });
  }
  return spots;
}

/** 把这些天体加进银河那张图：中心亮、向外渐隐的小椭圆 */
export function smudge(f: Frame, { w, h, top, skyH, out }: SkyRaster, shade: (x: number, y: number) => number) {
  const kx = w / 1344, ky = h / skyH;
  for (const at of smudgeSpots(f, shade, 40 + Math.max(0, -top))) {
    const { dx, dy, long, flat, gain, tint } = at, reach = long * 2.6;
    for (let j = Math.max(0, Math.floor((at.y - top - reach) * ky)); j < Math.min(h, (at.y - top + reach) * ky); j++) {
      for (let i = Math.max(0, Math.floor((at.x - reach) * kx)); i < Math.min(w, (at.x + reach) * kx); i++) {
        const x = (i + 0.5) / kx - at.x, y = top + (j + 0.5) / ky - at.y;
        const q = Math.hypot((x * dx + y * dy) / long, (y * dx - x * dy) / long / flat) / long;
        if (q > 2.6) continue;
        const v = gain * (0.65 * Math.exp(-q * 5) + 0.35 * Math.exp(-q * q * 1.6)) * Math.min(1, (2.6 - q) * 2), p = (j * w + i) * 4;
        for (let n = 0; n < 3; n++) out[p + n] += v * tint[n] / 255;
      }
    }
  }
}
