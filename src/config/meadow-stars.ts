// 首页夜空：真实亮星与银河在朝南天空中的投影（纯数学，不碰 DOM）
import { SCENE_LATITUDE_DEG } from './meadow-clock.ts';

export interface SkyStar {
  readonly sinRa: number;
  readonly cosRa: number;
  readonly sinDec: number;
  readonly cosDec: number;
  readonly mag: number;
  /** 0（蓝白）..7（橙红） */
  readonly tint: number;
}

export interface MilkyWayPatch extends SkyStar {
  readonly size: number;
  readonly glow: number;
}

export interface Projected {
  x: number;
  y: number;
  /** 地平高度的正弦 */
  sinAlt: number;
}

const RAD = Math.PI / 180;
const point = (raDeg: number, decDeg: number) => ({
  sinRa: Math.sin(raDeg * RAD), cosRa: Math.cos(raDeg * RAD),
  sinDec: Math.sin(decDeg * RAD), cosDec: Math.cos(decDeg * RAD),
});

/** B-V 由蓝到红的 8 档星色，已压低饱和度 */
export const STAR_TINTS = ['#c9d8ff', '#dbe5ff', '#edf1ff', '#fbf8f2', '#fff3dc', '#ffe8c4', '#ffdaab', '#ffcb98'] as const;

export function decodeStars(base64: string): SkyStar[] {
  const raw = atob(base64);
  const stars: SkyStar[] = [];
  for (let i = 0; i + 3 < raw.length; i += 4) {
    const v = ((raw.charCodeAt(i) << 24) | (raw.charCodeAt(i + 1) << 16) | (raw.charCodeAt(i + 2) << 8) | raw.charCodeAt(i + 3)) >>> 0;
    stars.push({
      ...point((v >>> 20) / 4096 * 360, ((v >>> 9) & 2047) / 2047 * 140 - 50),
      mag: ((v >>> 3) & 63) / 63 * 6.5 - 1.5, tint: v & 7,
    });
  }
  return stars;
}

// 银河：沿真实银道面撒柔光斑，银心方向更亮更宽
export function makeMilkyWay(): MilkyWayPatch[] {
  const [raP, decP, lP] = [192.85948, 27.12825, 122.93192].map((d) => d * RAD);
  let seed = 4621;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: 150 }, (_, i) => {
    const l = i * 2.4 * RAD;
    const centre = 0.5 + 0.5 * Math.cos(l);
    const b = (random() + random() - 1) * (5 + 4 * centre) * RAD;
    const sinDec = Math.sin(b) * Math.sin(decP) + Math.cos(b) * Math.cos(decP) * Math.cos(lP - l);
    const ra = raP + Math.atan2(Math.cos(b) * Math.sin(lP - l),
      Math.sin(b) * Math.cos(decP) - Math.cos(b) * Math.sin(decP) * Math.cos(lP - l));
    return { ...point(ra / RAD, Math.asin(sinDec) / RAD), mag: 0, tint: 3,
      size: 58 + 46 * random() + 34 * centre, glow: (0.35 + 0.65 * centre) * (0.5 + 0.5 * random()) };
  });
}

// 朝正南、中心仰角 28° 的球极投影；地平线落在参考坐标 y≈450，画面上缘约 62°
const VIEW = { cx: 672, cy: 248, r: 405, sinA: Math.sin(28 * RAD), cosA: Math.cos(28 * RAD) } as const;
const SIN_LAT = Math.sin(SCENE_LATITUDE_DEG * RAD);
const COS_LAT = Math.cos(SCENE_LATITUDE_DEG * RAD);

/** 结果写进 out；在地平线下或画面外返回 false */
export function projectStar(s: SkyStar, sinLst: number, cosLst: number, out: Projected, margin = 6): boolean {
  const sinH = sinLst * s.cosRa - cosLst * s.sinRa;
  const cosH = cosLst * s.cosRa + sinLst * s.sinRa;
  const sinAlt = SIN_LAT * s.sinDec + COS_LAT * s.cosDec * cosH;
  if (sinAlt <= 0) return false;
  const south = s.cosDec * cosH * SIN_LAT - s.sinDec * COS_LAT;
  const depth = 1 + VIEW.sinA * sinAlt + VIEW.cosA * south;
  if (depth < 0.5) return false;
  const k = (2 * VIEW.r) / depth;
  out.x = VIEW.cx + k * s.cosDec * sinH; // 西在右
  out.y = VIEW.cy - k * (VIEW.cosA * sinAlt - VIEW.sinA * south);
  out.sinAlt = sinAlt;
  return out.x > -margin && out.x < 1344 + margin && out.y > -margin && out.y < 480 + margin;
}
