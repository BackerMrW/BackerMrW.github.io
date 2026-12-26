// 真实时间 → 场景时间。场景里 06:00 日出、18:30 日落；这里按当天真实的日出日落把本地时钟映射过去。
// 不请求定位：经度由时区推算，纬度取中纬度，日出日落误差通常在半小时内。

export interface SkyClock {
  /** 场景分钟数 [0, 1440)，驱动天空颜色、太阳位置与灯光 */
  readonly sceneMinutes: number;
  /** 地方恒星时（弧度），驱动星空 */
  readonly siderealRad: number;
  /** 月龄 [0, 1)：0 新月，0.5 满月 */
  readonly moonAge: number;
}

export interface LocalMoment {
  readonly epochMs: number;
  /** 本地钟面分钟数（含夏令时） */
  readonly clockMinutes: number;
  /** 1 月 1 日为 1 */
  readonly dayOfYear: number;
  /** 标准时区相对 UTC 的分钟数，东为正 */
  readonly standardOffsetMin: number;
  readonly dstMin: number;
  readonly southern: boolean;
}

export const SCENE_LATITUDE_DEG = 39;
export const SCENE_DAY = { nightEnd: 280, sunrise: 360, noon: 735, sunset: 1110, nightStart: 1190 } as const;

const RAD = Math.PI / 180;
const DAY_MS = 86400000;
const mod = (x: number, n: number) => ((x % n) + n) % n;

/** 当天日出日落与天文昏影（太阳高度 -14°）对应的本地钟面分钟数 */
export function solarTimes(m: LocalMoment) {
  const g = 2 * Math.PI * (m.dayOfYear - 81) / 364;
  const eot = 9.87 * Math.sin(2 * g) - 7.53 * Math.cos(g) - 1.5 * Math.sin(g);
  const dec = -23.44 * RAD * Math.cos(2 * Math.PI * (m.dayOfYear + 10) / 365.24);
  const lat = (m.southern ? -1 : 1) * SCENE_LATITUDE_DEG * RAD;
  const half = (altDeg: number) => {
    const c = (Math.sin(altDeg * RAD) - Math.sin(lat) * Math.sin(dec)) / (Math.cos(lat) * Math.cos(dec));
    return Math.acos(Math.max(-1, Math.min(1, c))) / RAD * 4;
  };
  const noon = 720 - eot + m.dstMin;
  return {
    nightEnd: noon - half(-14), sunrise: noon - half(-0.833), noon,
    sunset: noon + half(-0.833), nightStart: noon + half(-14),
  };
}

export function toSceneMinutes(m: LocalMoment): number {
  const real = solarTimes(m);
  const keys = ['nightEnd', 'sunrise', 'noon', 'sunset', 'nightStart'] as const;
  const from = keys.map((k) => real[k]);
  const to = keys.map((k) => SCENE_DAY[k] as number);
  from.push(from[0] + 1440);
  to.push(to[0] + 1440);
  const t = from[0] + mod(m.clockMinutes - from[0], 1440);
  const i = Math.max(0, from.findLastIndex((v) => v <= t));
  const j = Math.min(i, from.length - 2);
  return mod(to[j] + ((t - from[j]) / (from[j + 1] - from[j])) * (to[j + 1] - to[j]), 1440);
}

export function resolveSkyClock(m: LocalMoment): SkyClock {
  const j2000Days = m.epochMs / DAY_MS - 10957.5;
  const siderealHours = 18.697374558 + 24.06570982441908 * j2000Days + m.standardOffsetMin / 60;
  return {
    sceneMinutes: toSceneMinutes(m),
    siderealRad: mod(siderealHours, 24) * 15 * RAD,
    // 历元 2000-01-06 18:14 UT 新月 + 平均朔望月
    moonAge: mod((m.epochMs - 947182440000) / DAY_MS / 29.530588853, 1),
  };
}

export function readLocalMoment(epochMs: number): LocalMoment {
  const d = new Date(epochMs);
  const y = d.getFullYear();
  const jan = new Date(y, 0, 1).getTimezoneOffset();
  const jul = new Date(y, 6, 1).getTimezoneOffset();
  const standard = Math.max(jan, jul);
  let zone = '';
  try {
    zone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    // 取不到时区名就按北半球
  }
  return {
    epochMs,
    clockMinutes: d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60 + d.getMilliseconds() / 60000,
    dayOfYear: Math.round((Date.UTC(y, d.getMonth(), d.getDate()) - Date.UTC(y, 0, 1)) / DAY_MS) + 1,
    standardOffsetMin: -standard,
    dstMin: standard - d.getTimezoneOffset(),
    southern: jan < jul ||
      /^(Australia|Antarctica)\/|Auckland|Johannesburg|Sao_Paulo|Buenos_Aires|Montevideo|Santiago/.test(zone),
  };
}

/** ?skyTime 回归用：直接指定场景时间，日期固定在 1 月 15 日、盈凸月，截图可复现 */
export function debugSkyClock(sceneMinutes: number): SkyClock {
  const fromMidnight = sceneMinutes >= 720 ? sceneMinutes - 1440 : sceneMinutes;
  return { sceneMinutes, siderealRad: mod(7.6 + (fromMidnight / 60) * 1.00274, 24) * 15 * RAD, moonAge: 0.42 };
}
