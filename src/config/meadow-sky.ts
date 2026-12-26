export type SkyTone = 'day' | 'night';

export type SkyPhase = 'night' | 'dawn' | 'morning' | 'day' | 'dusk' | 'twilight';

export interface RgbColor {
  readonly r: number; // 整数 0..255
  readonly g: number; // 整数 0..255
  readonly b: number; // 整数 0..255
}

/** 天空颜色一律在立方根 LMS（OKLab 的线性前身）里混合，过渡不发灰 */
export type Lms = readonly [number, number, number];

export interface SkyAtmosphere {
  /** 归一化至 [0, 1440) 的场景分钟数 */
  readonly minutesOfDay: number;
  readonly phase: SkyPhase;
  /** 天顶 → 地平线四段底色 (#rrggbb) */
  readonly skyStops: readonly [string, string, string, string];
  readonly stopsLms: readonly [Lms, Lms, Lms, Lms];
  /** 太阳方向的晕光颜色与强度 [0, 1] */
  readonly glowLms: Lms;
  readonly glowStrength: number;
  /** 太阳在 1344×756 参考坐标系中的位置；夜里停在地平线下 */
  readonly sun: SkyPoint;
  /** 日轮颜色 */
  readonly sunColor: string;
  readonly starAlpha: number;
  /** 云顶（受天光）与云底（受日光）的乘色；白昼窗内精确为 '#ffffff' */
  readonly cloudTop: string;
  readonly cloudBase: string;
  readonly cloudAlpha: number;
  /** 草坡与小屋的离屏乘色；白昼窗内精确为 '#ffffff' 触发跳过优化 */
  readonly groundMultiply: string;
  /** 低角度日光在山脊上的暖色擦光强度 [0, 1] */
  readonly groundGlow: number;
  readonly cottageWarmLift: number;
  readonly windowGlow: number;
  readonly catRimGlow: number;
  /** 昼夜深浅因子 [0, 1]（白昼窗精确为 0，深夜为 1） */
  readonly nightFactor: number;
  readonly heroFadeMid: string;
  readonly heroFadeStartPct: number;
  readonly heroFadeMidPct: number;
  /** 标题区天空相对亮度 [0, 1] */
  readonly titleBgLuminance: number;
  /** 经滞后回差判定后的明暗主题态 */
  readonly titleTone: SkyTone;
  readonly titleInk: string;
  readonly scrimRgb: string;
  readonly scrimAlpha: number;
}

export interface SkyPoint {
  readonly x: number;
  readonly y: number;
}

export interface CottageWindow {
  readonly id: 'main1' | 'main2' | 'main3' | 'main4' | 'attic';
  readonly kind: 'main' | 'attic';
  /** 1344×756 参考坐标系窗格矩形，全部位于小屋排除区 { x: 867, y: 294, w: 390, h: 242 } 内 */
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** 窗外暖黄溢光径向半径（参考坐标系 px） */
  readonly glowRadius: number;
}

export interface CottageNightGuard {
  /** 小屋白墙主体暖中性护色区椭圆中心与半轴（参考坐标系 px） */
  readonly cx: number;
  readonly cy: number;
  readonly rx: number;
  readonly ry: number;
  /** 暖中性提亮色（默认 '#fff4e0'）与峰值 Alpha（<= 0.16） */
  readonly color: string;
  readonly maxAlpha: number;
}

export const DAYLIGHT_POSTER_WINDOW = { startMin: 480, endMin: 960 } as const;
export const TITLE_TONE_HYSTERESIS = { enterNight: 0.19, enterDay: 0.22, initialThreshold: 0.205 } as const;

const normalize = (m: number) => ((m % 1440) + 1440) % 1440;
const clamp = (x: number) => Math.min(1, Math.max(0, x));

export function isDaylightPosterWindow(minutesOfDay: number): boolean {
  const m = normalize(minutesOfDay);
  return m >= DAYLIGHT_POSTER_WINDOW.startMin && m <= DAYLIGHT_POSTER_WINDOW.endMin;
}

export function resolveTitleTone(luminance: number, prevTone?: SkyTone): SkyTone {
  const { enterDay, enterNight, initialThreshold } = TITLE_TONE_HYSTERESIS;
  if (prevTone === 'night') return luminance > enterDay ? 'day' : 'night';
  return luminance < (prevTone === 'day' ? enterNight : initialThreshold) ? 'night' : 'day';
}

export function parseDebugSkyMinutes(search: string | null | undefined): number | null {
  if (typeof search !== 'string') return null;
  const raw = new URLSearchParams(search).get('skyTime');
  const match = raw?.match(/^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/);
  return match ? Number(match[1]) * 60 + Number(match[2]) + Number(match[3] ?? 0) / 60 : null;
}

export function hexToRgb(hex: string): RgbColor {
  const n = parseInt(hex.slice(1), 16);
  return { r: n >> 16, g: (n >> 8) & 255, b: n & 255 };
}

export function rgbToHex({ r, g, b }: RgbColor): string {
  return '#' + [r, g, b].map(c => c.toString(16).padStart(2, '0')).join('');
}

function linear(byte: number) {
  const c = byte / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function srgb(c: number) {
  return Math.round(255 * clamp(c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));
}

export function relativeLuminance({ r, g, b }: RgbColor): number {
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

export function contrastRatio(fg: RgbColor, bg: RgbColor): number {
  const a = relativeLuminance(fg), b = relativeLuminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export function compositeOver(fg: RgbColor, fgAlpha: number, bg: RgbColor): RgbColor {
  const channel = (k: keyof RgbColor) => Math.round(bg[k] + clamp(fgAlpha) * (fg[k] - bg[k]));
  return { r: channel('r'), g: channel('g'), b: channel('b') };
}

function toLms(hex: string): [number, number, number] {
  const { r, g, b } = hexToRgb(hex);
  const x = linear(r), y = linear(g), z = linear(b);
  return [
    Math.cbrt(0.4122214708*x + 0.5363325363*y + 0.0514459929*z),
    Math.cbrt(0.2119034982*x + 0.6806995451*y + 0.1073969566*z),
    Math.cbrt(0.0883024619*x + 0.2817188376*y + 0.6299787005*z),
  ];
}

function lmsToRgb(a: number, b: number, c: number): RgbColor {
  const l = a ** 3, m = b ** 3, s = c ** 3;
  return {
    r: srgb(4.0767416621*l - 3.3077115913*m + 0.2309699292*s),
    g: srgb(-1.2684380046*l + 2.6097574011*m - 0.3413193965*s),
    b: srgb(-0.0041960863*l - 0.7034186147*m + 1.707614701*s),
  };
}

export const HUB_NAV_PALETTE = {
  day: { bg: hexToRgb('#fbf8f2'), bgAlpha: 0.82, ink: hexToRgb('#272420') },
  night: { bg: hexToRgb('#121c2e'), bgAlpha: 0.72, ink: hexToRgb('#f6f2ea') },
} as const;

export const COTTAGE_WINDOWS: readonly CottageWindow[] = [
  { id: 'main1', kind: 'main', x: 922, y: 434, w: 16, h: 26, glowRadius: 34 },
  { id: 'main2', kind: 'main', x: 1012, y: 431, w: 20, h: 29, glowRadius: 36 },
  { id: 'main3', kind: 'main', x: 1092, y: 430, w: 21, h: 37, glowRadius: 41 },
  { id: 'main4', kind: 'main', x: 1161, y: 431, w: 21, h: 35, glowRadius: 40 },
  { id: 'attic', kind: 'attic', x: 1133, y: 359, w: 13, h: 21, glowRadius: 26 },
];

export const COTTAGE_NIGHT_GUARD: CottageNightGuard = {
  cx: 1055, cy: 446, rx: 175, ry: 62, color: '#fff4e0', maxAlpha: 0.14,
};

// ── 一天的关键帧 ─────────────────────────────────────────────
// 场景时间：06:00 日出、18:30 日落（真实时刻由 meadow-clock.ts 映射过来）。
// 数值依次为：晕光强度、星空、云不透明度、窗灯、夜深、山脊擦光。

interface SkyKeyframe {
  readonly minutes: number;
  readonly phase: SkyPhase;
  readonly channels: readonly number[];
}

const COLOR_KEYS = 10;

function frame(
  minutes: number, phase: SkyPhase, sky: readonly [string, string, string, string],
  [glow, sun, cloudTop, cloudBase, ground, fadeMid]: readonly [string, string, string, string, string, string],
  scalars: readonly [number, number, number, number, number, number],
): SkyKeyframe {
  return { minutes, phase,
    channels: [...[...sky, glow, sun, cloudTop, cloudBase, ground, fadeMid].flatMap(toLms), ...scalars] };
}

const W = '#ffffff';
const PAPER = '#f6f2ea';

export const SKY_KEYFRAMES: readonly SkyKeyframe[] = [
  frame(15, 'night', ['#0c1428', '#141f3b', '#223152', '#394866'], ['#5a6488', '#ffd9a0', '#2c3957', '#3a4866', '#49587a', '#dad6cd'], [0, 1, 0.42, 0.55, 1, 0]),
  frame(270, 'night', ['#101a32', '#1b2948', '#2e3f61', '#4c5a78'], ['#8a7488', '#ffc98c', '#34425f', '#46536f', '#4c5b7d', '#dad6cd'], [0.05, 0.96, 0.46, 0.5, 0.98, 0]),
  frame(308, 'dawn', ['#22365b', '#3c5479', '#6f7c98', '#b0949a'], ['#f0a184', '#ffb877', '#5b6b8a', '#8f8296', '#69789a', '#ddd8d0'], [0.4, 0.55, 0.6, 0.5, 0.78, 0]),
  frame(338, 'dawn', ['#456590', '#7690b2', '#b3b3c0', '#e8bfa6'], ['#ffb283', '#ffc07c', '#a3aec4', '#e3b8ac', '#98a2b8', '#e5dfd5'], [0.66, 0.12, 0.76, 0.32, 0.46, 0.1]),
  frame(364, 'dawn', ['#648cb7', '#9ab6cd', '#d3d0cb', '#f8d6ae'], ['#ffc98a', '#ffd08a', '#d5dbe4', '#ffdcbd', '#c9c3bd', '#ede6db'], [0.78, 0, 0.88, 0.14, 0.2, 0.55]),
  frame(405, 'morning', ['#74a5cd', '#a9cbdd', '#d9e2de', '#f9e8ca'], ['#ffeabd', '#ffecbc', '#f2f5f8', '#fff3e0', '#f1ebdf', '#f4efe6'], [0.6, 0, 0.96, 0, 0.03, 0.4]),
  frame(480, 'day', ['#78add5', '#abcfe3', '#d6e6ea', '#f3ecda'], ['#fff6dc', '#fff8e2', W, W, W, PAPER], [0.5, 0, 1, 0, 0, 0]),
  frame(735, 'day', ['#6ca5d3', '#9cc8e3', '#cbe2ea', '#ebeee2'], ['#fdfaec', '#fffdf2', W, W, W, PAPER], [0.4, 0, 1, 0, 0, 0]),
  frame(960, 'day', ['#77a9d2', '#aacbdf', '#d8e3e2', '#f6e9cd'], ['#fff1cf', '#fff4d2', W, W, W, PAPER], [0.5, 0, 1, 0, 0, 0]),
  frame(1040, 'day', ['#789fc6', '#b2c2cc', '#e2d6bf', '#fad9a4'], ['#ffdf9f', '#ffe3a0', '#f7f1ea', '#ffeccb', '#f6e0c0', '#f4ebdd'], [0.68, 0, 0.98, 0.04, 0.05, 0.55]),
  frame(1085, 'dusk', ['#6788b2', '#a3a9bf', '#e0b8a0', '#fcbd7c'], ['#ffbf70', '#ffc673', '#dccbd0', '#ffd0a0', '#e3bc9c', '#ece1d0'], [0.8, 0, 0.94, 0.2, 0.2, 0.9]),
  frame(1112, 'dusk', ['#4d6b9b', '#8484a9', '#ca9298', '#f79b68'], ['#ff9a58', '#ffa257', '#b9b0cb', '#ffb79a', '#bf9c9a', '#e8dccd'], [0.84, 0.03, 0.88, 0.48, 0.42, 0.75]),
  frame(1136, 'twilight', ['#30497a', '#5a6393', '#9a7893', '#d98a78'], ['#f98a62', '#ff9150', '#8086b0', '#e59f9c', '#8c86a0', '#e2dad0'], [0.7, 0.2, 0.78, 0.78, 0.64, 0.2]),
  frame(1164, 'twilight', ['#1c2e57', '#34457a', '#625f88', '#9d7488'], ['#d0787a', '#ff9150', '#4c5b88', '#8d7898', '#667094', '#ddd7ce'], [0.45, 0.56, 0.64, 0.95, 0.82, 0]),
  frame(1200, 'night', ['#111d3b', '#1f2f56', '#39476c', '#5e5f7c'], ['#8a6c86', '#ff9150', '#334062', '#4d5273', '#505f84', '#dad6cd'], [0.14, 0.9, 0.5, 1, 0.96, 0]),
  frame(1260, 'night', ['#0d162c', '#172342', '#273759', '#414e6b'], ['#5a6488', '#ff9150', '#2e3b5a', '#3e4b69', '#4a597c', '#dad6cd'], [0, 1, 0.44, 1, 1, 0]),
];

const FRAME_COUNT = SKY_KEYFRAMES.length;
const span = (i: number) => (SKY_KEYFRAMES[(i + 1) % FRAME_COUNT].minutes - SKY_KEYFRAMES[i].minutes + 1440) % 1440;

// 单调三次插值（PCHIP），首尾相接：经过关键帧时速度连续，又不会冲过头；相等的两帧之间保持精确相等。
const TANGENTS: readonly (readonly number[])[] = SKY_KEYFRAMES.map((key, i) => {
  const p = (i + FRAME_COUNT - 1) % FRAME_COUNT, n = (i + 1) % FRAME_COUNT;
  const h0 = span(p), h1 = span(i);
  return key.channels.map((v, c) => {
    const d0 = (v - SKY_KEYFRAMES[p].channels[c]) / h0;
    const d1 = (SKY_KEYFRAMES[n].channels[c] - v) / h1;
    if (d0 * d1 <= 0) return 0;
    const w0 = 2 * h1 + h0, w1 = h1 + 2 * h0;
    return (w0 + w1) / (w0 / d0 + w1 / d1);
  });
});

function sampleChannels(minutes: number) {
  const found = SKY_KEYFRAMES.findLastIndex((k) => k.minutes <= minutes);
  const i = found < 0 ? FRAME_COUNT - 1 : found;
  const n = (i + 1) % FRAME_COUNT;
  const h = span(i);
  const t = ((minutes - SKY_KEYFRAMES[i].minutes + 1440) % 1440) / h;
  const a = SKY_KEYFRAMES[i].channels, b = SKY_KEYFRAMES[n].channels;
  const t2 = t * t, t3 = t2 * t;
  const values = a.map((v, c) => v === b[c] ? v :
    (2 * t3 - 3 * t2 + 1) * v + (t3 - 2 * t2 + t) * h * TANGENTS[i][c] +
    (3 * t2 - 2 * t3) * b[c] + (t3 - t2) * h * TANGENTS[n][c]);
  return { values, phase: SKY_KEYFRAMES[t < 0.5 ? i : n].phase };
}

// ── 天空的几何与逐点颜色 ─────────────────────────────────────

/** 太阳从左侧山后升起，正午越过画面上缘，在屋左的山坳里落下 */
export function sunPosition(minutesOfDay: number): SkyPoint {
  const u = Math.min(1.06, Math.max(-0.06, (normalize(minutesOfDay) - 360) / 750));
  const lift = u < 0 ? u * 5 : u > 1 ? (1 - u) * 5 : Math.sin(Math.PI * u);
  // 上午贴着画面左缘升高，不从标题后面穿过
  return { x: 40 + 700 * Math.max(0, u) ** 1.9, y: 432 - 520 * lift };
}

export interface MoonState extends SkyPoint {
  readonly visible: boolean;
  /** 被照亮的比例 [0, 1] */
  readonly lit: number;
  /** 上弦侧亮为 true（北半球朝南看，亮面在右） */
  readonly waxing: boolean;
  /** 随升落倾斜的角度（弧度） */
  readonly tilt: number;
}

export interface TextRegion {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** 桌面首屏标题与说明文字占据的参考坐标区域；运行时传入实测值 */
export const TITLE_REGION: TextRegion = { x0: 40, y0: 60, x1: 500, y1: 250 };

/** 月亮按真实月龄落后于太阳：满月整夜可见，上弦月上半夜西沉，新月不出现 */
export function moonState(minutesOfDay: number, moonAge: number, text: TextRegion = TITLE_REGION, viewTop = 0): MoonState {
  const phase = normalize(moonAge * 1440) / 1440;
  const u = (normalize(minutesOfDay - phase * 1440) - 360) / 720;
  const lit = (1 - Math.cos(2 * Math.PI * phase)) / 2;
  // 月亮不从文字后面过：右侧够宽就走文字右边的高弧线，手机上改走文字下方、山脊之上的低弧线
  const beside = text.x1 <= 880;
  const from = beside ? Math.max(560, text.x1 + 50) : 585;
  const to = beside ? 1250 : 865;
  // 宽屏会裁掉一截天空（viewTop），最高点也要整个留在画面里
  const peak = Math.max(viewTop + 36, beside ? 106 : Math.min(385, Math.max(290, text.y1 + 34)));
  const foot = beside ? 446 : 440;
  return {
    visible: u > -0.03 && u < 1.03 && lit > 0.02,
    x: from + (to - from) * u, y: foot - (foot - peak) * Math.sin(Math.PI * u),
    lit, waxing: phase < 0.5, tilt: (u - 0.5) * 1.1,
  };
}

/** 天空底色铺到这里为止，再往下都被山脊挡住 */
export const SKY_HEIGHT = 512;
const HORIZON_Y = 452;
const STOP_POS = [0, 0.38, 0.74, 1] as const;

export interface SkyLight {
  readonly atmo: SkyAtmosphere;
  /** 月光晕的位置与强度，可省略 */
  readonly moon?: SkyPoint & { readonly strength: number };
}

const MOON_LMS = toLms('#93a8d2');
const lmsOut: [number, number, number] = [0, 0, 0];

function rowBase(stops: SkyAtmosphere['stopsLms'], y: number, out: number[]) {
  const v = Math.min(1, Math.max(0, y / HORIZON_Y));
  const i = v >= STOP_POS[2] ? 2 : v >= STOP_POS[1] ? 1 : 0;
  const h = STOP_POS[i + 1] - STOP_POS[i];
  const t = (v - STOP_POS[i]) / h;
  const t2 = t * t, t3 = t2 * t;
  for (let c = 0; c < 3; c++) {
    // Catmull-Rom：四段之间没有折线感
    const slope = (k: number) => k === 0 ? (stops[1][c] - stops[0][c]) / STOP_POS[1]
      : k === 3 ? (stops[3][c] - stops[2][c]) / (1 - STOP_POS[2])
      : (stops[k + 1][c] - stops[k - 1][c]) / (STOP_POS[k + 1] - STOP_POS[k - 1]);
    out[c] = (2 * t3 - 3 * t2 + 1) * stops[i][c] + (t3 - 2 * t2 + t) * h * slope(i) +
      (3 * t2 - 2 * t3) * stops[i + 1][c] + (t3 - t2) * h * slope(i + 1);
  }
}

function lightAt(light: SkyLight, base: readonly number[], x: number, y: number) {
  const { atmo, moon } = light;
  let [l, m, s] = base;
  if (atmo.glowStrength > 0.001) {
    // 太阳越低，霞光越贴着地平线横向铺开
    const high = clamp((HORIZON_Y - atmo.sun.y) / 420);
    const dx = (x - atmo.sun.x) / (560 - 80 * high), dy = (y - atmo.sun.y) / (185 + 190 * high);
    const d = dx * dx + dy * dy;
    const g = atmo.glowStrength * (0.62 * Math.exp(-d) + 0.38 * Math.exp(-7 * d));
    l += (atmo.glowLms[0] - l) * g;
    m += (atmo.glowLms[1] - m) * g;
    s += (atmo.glowLms[2] - s) * g;
  }
  if (moon && moon.strength > 0.001) {
    const dx = (x - moon.x) / 250, dy = (y - moon.y) / 210;
    const d = dx * dx + dy * dy;
    const g = moon.strength * (0.6 * Math.exp(-d) + 0.4 * Math.exp(-9 * d));
    l += (MOON_LMS[0] - l) * g;
    m += (MOON_LMS[1] - m) * g;
    s += (MOON_LMS[2] - s) * g;
  }
  lmsOut[0] = l;
  lmsOut[1] = m;
  lmsOut[2] = s;
}

const baseRow = [0, 0, 0];

export function skyColorAt(light: SkyLight, x: number, y: number): RgbColor {
  rowBase(light.atmo.stopsLms, y, baseRow);
  lightAt(light, baseRow, x, y);
  return lmsToRgb(lmsOut[0], lmsOut[1], lmsOut[2]);
}

/** 把整片天空画进 w×h 的 RGBA 小图；wash 为同尺寸水彩浓淡纹理 [-1, 1] */
export function paintSky(light: SkyLight, w: number, h: number, out: Uint8ClampedArray, wash?: Float32Array) {
  const row = [0, 0, 0];
  for (let j = 0, p = 0, n = 0; j < h; j++) {
    const y = ((j + 0.5) / h) * SKY_HEIGHT;
    rowBase(light.atmo.stopsLms, y, row);
    for (let i = 0; i < w; i++, p += 4, n++) {
      lightAt(light, row, ((i + 0.5) / w) * 1344, y);
      const k = wash ? 1 + wash[n] * 0.012 : 1;
      const c = lmsToRgb(lmsOut[0] * k, lmsOut[1] * k, lmsOut[2] * k);
      out[p] = c.r;
      out[p + 1] = c.g;
      out[p + 2] = c.b;
      out[p + 3] = 255;
    }
  }
}

// ── 取样 ─────────────────────────────────────────────────────

/** 目标高于 4.5，因为柔光向文字边缘会减弱 */
const TITLE_MIN_CONTRAST = 5.6;

export function sampleSkyAtmosphere(
  minutesOfDay: number, prevTone?: SkyTone, text: TextRegion = TITLE_REGION,
): SkyAtmosphere {
  const minutes = normalize(minutesOfDay);
  const { values, phase } = sampleChannels(minutes);
  const lms = (i: number): Lms => [values[i * 3], values[i * 3 + 1], values[i * 3 + 2]];
  const hex = (i: number) => rgbToHex(lmsToRgb(...lms(i)));
  const [glowStrength, starAlpha, cloudAlpha, windowGlow, nightFactor, groundGlow] =
    values.slice(COLOR_KEYS * 3).map(clamp);
  const base = {
    minutesOfDay: minutes, phase,
    skyStops: [hex(0), hex(1), hex(2), hex(3)] as const,
    stopsLms: [lms(0), lms(1), lms(2), lms(3)] as const,
    glowLms: lms(4), glowStrength, sun: sunPosition(minutes), sunColor: hex(5),
    starAlpha, cloudTop: hex(6), cloudBase: hex(7), cloudAlpha,
    groundMultiply: hex(8), groundGlow,
    cottageWarmLift: nightFactor, windowGlow, catRimGlow: windowGlow * nightFactor, nightFactor,
    heroFadeMid: hex(9), heroFadeStartPct: 84 - 3 * nightFactor, heroFadeMidPct: 96 - nightFactor,
  };
  const { x0, x1, y0, y1 } = text;
  const light = { atmo: base as unknown as SkyAtmosphere };
  const titleBgLuminance = relativeLuminance(skyColorAt(light, (x0 + x1) / 2, (y0 + y1) / 2));
  const titleTone = resolveTitleTone(titleBgLuminance, prevTone);
  const day = titleTone === 'day';
  const ink = day ? '#272420' : '#f6f2ea';
  const scrim = day ? { r: 246, g: 242, b: 234 } : { r: 14, g: 22, b: 38 };
  // 标题四周最难读的底色（含飘过的云）差多少对比度，柔光就补多少，平时几乎看不见
  const cloud = hexToRgb(base.cloudBase);
  const backgrounds = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].flatMap(([x, y]) => {
    const sky = skyColorAt(light, x, y);
    return [sky, compositeOver(cloud, 0.75 * cloudAlpha, sky)];
  });
  const readable = (alpha: number) => backgrounds.every((bg) =>
    contrastRatio(hexToRgb(ink), compositeOver(scrim, alpha, bg)) >= TITLE_MIN_CONTRAST);
  let low = 0.1, high = 0.95;
  if (readable(low)) high = low;
  else for (let i = 0; i < 9; i++) {
    const mid = (low + high) / 2;
    if (readable(mid)) high = mid; else low = mid;
  }
  return {
    ...base, titleBgLuminance, titleTone, titleInk: ink,
    scrimRgb: `${scrim.r}, ${scrim.g}, ${scrim.b}`, scrimAlpha: Math.round(high * 1000) / 1000,
  };
}
