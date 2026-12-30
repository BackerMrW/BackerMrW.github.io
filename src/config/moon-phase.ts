import { solarSystem } from './meadow-stars.ts';

export type MoonPhaseName = '新月' | '蛾眉月' | '上弦月' | '盈凸月' | '满月' | '亏凸月' | '下弦月' | '残月';
export interface MoonPhaseInfo {
  readonly name: MoonPhaseName;
  readonly lit: number;
  readonly percent: number;
  readonly waxing: boolean;
  readonly limb: number;
  readonly north: 0;
}

function phaseName(lit: number, waxing: boolean): MoonPhaseName {
  if (lit < 0.02) return '新月';
  if (lit > 0.98) return '满月';
  if (Math.abs(lit - 0.5) <= 0.04) return waxing ? '上弦月' : '下弦月';
  if (lit < 0.5) return waxing ? '蛾眉月' : '残月';
  return waxing ? '盈凸月' : '亏凸月';
}

/** 地心月相，北在上、东在左，不随观测地点改变。 */
export function moonPhaseInfo(epochMs: number): MoonPhaseInfo {
  const { sun: [sx, sy, sz], moon: [x, y, z] } = solarSystem(epochMs, [0, 0, 0]);
  const dot = sx * x + sy * y + sz * z, lit = (1 - dot) / 2;
  // 日月叉积在黄极上的投影；黄极的 x 分量为零。
  const tilt = 23.4393 * Math.PI / 180;
  const waxing = (sx * y - sy * x) * Math.cos(tilt) - (sz * x - sx * z) * Math.sin(tilt) > 0;
  // 画布向下为正，投影到月心切平面的南、西两轴。
  const limb = Math.atan2(z * dot - sz, sx * y - sy * x);
  return { name: phaseName(lit, waxing), lit, percent: Math.round(lit * 100), waxing, limb, north: 0 };
}
