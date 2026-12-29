// 真实时间 + 访客所在地 → 场景时间。场景里 06:00 日出、18:30 日落；这里按当地当天真实的日出日落映射过去。
// 位置由服务端按网络出口估算（见 worker.ts），取不到时用时区推算；不弹定位请求。

export interface Place {
  /** 纬度，北为正 */
  readonly lat: number;
  /** 经度，东为正 */
  readonly lon: number;
}

export type Season = 'meadow' | 'winter';

export function parseSeasonOverride(raw: string | null | undefined): Season | 'auto' {
  return raw === 'winter' || raw === 'meadow' ? raw : 'auto';
}

export function allowSeasonOverride(dev: boolean, hostname: string): boolean {
  return dev || hostname === 'localhost' || hostname === '127.0.0.1';
}

/** 按经度取当地月份，不用服务器时区；没有位置时不推测季节。 */
export function resolveSeason(place: Place | null, epochMs: number, override: Season | 'auto' = 'auto'): Season {
  if (override === 'winter' || override === 'meadow') return override;
  if (!place || Math.abs(place.lat) < 23.5) return 'meadow';
  const month = new Date(epochMs + place.lon / 15 * 3600000).getUTCMonth();
  const winter = place.lat > 0 ? month === 11 || month <= 1 : month >= 5 && month <= 7;
  return winter ? 'winter' : 'meadow';
}

export interface SkyClock extends Place {
  readonly epochMs: number;
  /** 场景分钟数 [0, 1440)，驱动天空颜色、太阳位置与灯光 */
  readonly sceneMinutes: number;
}

export const SCENE_DAY = { nightEnd: 280, sunrise: 360, noon: 735, sunset: 1110, nightStart: 1190 } as const;

/** 小猫在屋顶上的时段：日落后、日出前各约 45 分钟换位 */
export const isRoofTime = (sceneMinutes: number) => sceneMinutes >= 1160 || sceneMinutes < 310;

const RAD = Math.PI / 180;
const DAY_MS = 86400000;
const DARK_ALT = -14;
const mod = (x: number, n: number) => ((x % n) + n) % n;

/** 当天日出日落与天文昏影（太阳高度 -14°）对应的世界时分钟数，以及半夜最低、正午最高的太阳高度 */
export function solarTimes({ lat, lon }: Place, epochMs: number) {
  // 以当地正午所在的那一天为准，换日线两侧也不会取错日期
  const day = Math.floor((epochMs + lon / 360 * DAY_MS) / DAY_MS);
  const year = new Date(day * DAY_MS).getUTCFullYear();
  const n = day - Date.UTC(year, 0, 1) / DAY_MS + 1;
  const g = 2 * Math.PI * (n - 81) / 364;
  const eot = 9.87 * Math.sin(2 * g) - 7.53 * Math.cos(g) - 1.5 * Math.sin(g);
  const dec = -23.44 * Math.cos(2 * Math.PI * (n + 10) / 365.24);
  const half = (altDeg: number) => {
    const c = (Math.sin(altDeg * RAD) - Math.sin(lat * RAD) * Math.sin(dec * RAD)) / (Math.cos(lat * RAD) * Math.cos(dec * RAD));
    return Math.acos(Math.max(-1, Math.min(1, c))) / RAD * 4;
  };
  const noon = 720 - eot - lon * 4;
  return {
    nightEnd: noon - half(DARK_ALT), sunrise: noon - half(-0.833), noon,
    sunset: noon + half(-0.833), nightStart: noon + half(DARK_ALT),
    lowest: Math.abs(lat + dec) - 90, highest: 90 - Math.abs(lat - dec), dec,
  };
}

export function toSceneMinutes(place: Place, epochMs: number): number {
  const real = solarTimes(place, epochMs);
  // 极夜里太阳整天不升起：按它此刻的高度停在暮色或黑夜里，不演日出日落
  if (real.highest < -0.833) {
    const hour = (mod(epochMs, DAY_MS) / 60000 - real.noon) / 720 * Math.PI;
    const up = Math.sin(place.lat * RAD) * Math.sin(real.dec * RAD) + Math.cos(place.lat * RAD) * Math.cos(real.dec * RAD) * Math.cos(hour);
    const alt = Math.asin(up) / RAD;
    const dusk = Math.min(1, Math.max(0, (-0.833 - alt) / (-0.833 - DARK_ALT)));
    // 再往下 6° 走到深夜的颜色
    return SCENE_DAY.sunset + (SCENE_DAY.nightStart - SCENE_DAY.sunset) * dusk + 110 * Math.min(1, Math.max(0, (DARK_ALT - alt) / 6));
  }
  // 高纬度的夏夜不会全黑：太阳最低只到多少，场景就只暗到多少
  const depth = Math.min(1, Math.max(0, (-0.833 - real.lowest) / (-0.833 - DARK_ALT)));
  const { nightEnd, sunrise, noon, sunset, nightStart } = SCENE_DAY;
  const from = [real.nightEnd, real.sunrise, real.noon, real.sunset, real.nightStart, real.nightEnd + 1440];
  const to = [sunrise - (sunrise - nightEnd) * depth, sunrise, noon, sunset, sunset + (nightStart - sunset) * depth, nightEnd + 1440];
  const t = from[0] + mod(mod(epochMs, DAY_MS) / 60000 - from[0], 1440);
  const i = Math.min(from.length - 2, from.findLastIndex((v) => v <= t));
  return mod(to[i] + ((t - from[i]) / (from[i + 1] - from[i] || 1)) * (to[i + 1] - to[i]), 1440);
}

export const resolveSkyClock = (place: Place, epochMs: number): SkyClock =>
  ({ ...place, epochMs, sceneMinutes: toSceneMinutes(place, epochMs) });

/** 服务端给的位置（"纬度,经度"）；没有，或和浏览器时区差太远（多半是走了代理，anywhere 时不管）时，按时区推算 */
export function resolvePlace(raw: string | null | undefined, anywhere = false): Place {
  const now = new Date();
  const y = now.getFullYear();
  const jan = -new Date(y, 0, 1).getTimezoneOffset();
  const jul = -new Date(y, 6, 1).getTimezoneOffset();
  const zoneLon = Math.min(jan, jul) / 4;
  const m = raw?.match(/^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/);
  if (m) {
    const lat = +m[1], lon = +m[2];
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (anywhere || Math.abs(mod(lon - zoneLon + 180, 360) - 180) <= 45)) return { lat, lon };
  }
  let zone = '';
  try {
    zone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    // 取不到时区名就按北半球
  }
  const southern = jan > jul ||
    /^(Australia|Antarctica)\/|Auckland|Johannesburg|Sao_Paulo|Buenos_Aires|Montevideo|Santiago/.test(zone);
  return { lat: southern ? -35 : 35, lon: mod(zoneLon + 180, 360) - 180 };
}

/** ?skyTime 回归用：直接指定场景时间，地点和日期固定（北纬 39°，2027 年 1 月 17 日，盈凸月），截图可复现 */
export const debugSkyClock = (sceneMinutes: number): SkyClock =>
  ({ lat: 39, lon: 120, epochMs: Date.UTC(2027, 0, 17, -8) + sceneMinutes * 60000, sceneMinutes });
