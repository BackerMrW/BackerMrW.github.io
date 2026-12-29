import type { CatClip, CatFamily, CatMoves, CatSheetSpec, CatState, CatStep, CatZone } from './cat-clips.ts';

export const WINTER_CAT_SHEET: CatSheetSpec = {
  width: 1120, height: 544, cell: 160, cols: 7, frames: 21,
  places: {
    lawn: { anchor: [80, 144], pxPerUnit: 2.3, base: [822, 560], size: 1 },
    roof: { anchor: [78, 108], pxPerUnit: 2, base: [1008, 334], size: 1 },
  },
};

export const WINTER_MAT = { src: [0, 484, 256, 56], dest: [-39, -11, 78, 18] } as const;

function clip(id: string, family: CatFamily, weight: number, calm: boolean, steps: CatStep[]): CatClip {
  return { id, key: id, family, weight, calm, steps };
}

export const WINTER_CAT_MOVES: CatMoves = {
  breathMs: 5200,
  zones: {
    lawn: {
      rest: 0, gapMs: [5000, 11000],
      idle: [
        clip('winter_doze', 'eye', 35, true, [[1, 90], [2, 2200], [1, 95], [0, 110]]),
        clip('winter_shake', 'shake', 22, false, [
          [3, 95], [16, 50], [4, 100], [16, 50], [3, 85], [16, 50], [4, 100], [5, 220], [17, 55], [0, 110],
        ]),
        clip('winter_window', 'head', 20, true, [[7, 110], [6, 1500], [7, 110], [0, 110]]),
        clip('winter_yawn', 'yawn', 15, false, [[1, 95], [9, 440], [10, 240], [11, 1150], [1, 100], [0, 110]]),
        clip('winter_blink', 'eye', 8, true, [[1, 80], [2, 160], [1, 80], [0, 85]]),
      ],
      touch: [
        clip('winter_touch_a', 'head', 0, true, [[7, 320], [18, 55], [8, 440], [18, 55], [7, 300], [0, 95]]),
        clip('winter_touch_b', 'shake', 0, false, [[3, 90], [16, 50], [4, 110], [5, 220], [7, 440], [0, 95]]),
      ],
      egg: clip('winter_touch_yawn', 'yawn', 0, false, [
        [1, 85], [9, 440], [10, 240], [11, 680], [1, 95], [0, 95],
      ]),
    },
    roof: {
      rest: 12, gapMs: [8000, 16000],
      idle: [
        clip('winter_roof_tail', 'tail', 50, true, [
          [19, 80], [13, 300], [19, 80], [12, 220], [19, 80], [13, 300], [19, 80], [12, 140],
        ]),
        clip('winter_roof_star', 'head', 30, true, [[20, 65], [14, 1500], [20, 65], [12, 130]]),
        clip('winter_roof_ear', 'ear', 20, true, [[15, 120], [12, 100]]),
      ],
      touch: [clip('winter_roof_touch', 'ear', 0, true, [[15, 120], [20, 65], [14, 1200], [20, 65], [12, 110]])],
      egg: null,
    },
  },
  // W04、W09 分别锁定在甩头和哈欠的峰值。
  recover: {
    1: [], 3: [], 5: [], 7: [], 13: [], 14: [], 15: [], 17: [], 19: [], 20: [],
    2: [1], 6: [7], 8: [7], 10: [1], 11: [1], 16: [3], 18: [7],
  },
};

export function hitWinterCat(zone: CatZone, x: number, y: number, least = 0): boolean {
  const [bx, by] = WINTER_CAT_SHEET.places[zone].base;
  const roof = zone === 'roof';
  return Math.abs(x - bx) <= Math.max(roof ? 22 : 34, least / 2)
    && y >= by - (roof ? 54 : 50) && y <= by + (roof ? 24 : 10);
}

export const SNOW_CRUMB_SEC = 0.9;
export interface SnowCrumbBurst { readonly run: number; readonly atSec: number }
export interface SnowCrumb { readonly x: number; readonly y: number; readonly r: number; readonly alpha: number }

/** 保存最后一次撒雪的动作序号：同一条甩头两次经过 W04，也只撒一次。 */
export function trackSnowCrumbs(prev: SnowCrumbBurst | null, state: CatState, tSec: number): SnowCrumbBurst | null {
  if (state.calm || state.zone !== 'lawn') return null;
  return state.queue[0]?.[0] === 4 && prev?.run !== state.run ? { run: state.run, atSec: tSec } : prev;
}

// 场景坐标：起点 x、横向速度、向上初速度、半径。
const crumbs = [
  [808, -16, 22, 0.7], [815, -9, 30, 1.1], [822, 3, 26, 0.9], [829, 10, 32, 1.3], [836, 17, 20, 0.8],
] as const;

export function sampleSnowCrumbs(burst: SnowCrumbBurst | null, tSec: number): readonly SnowCrumb[] {
  if (!burst || tSec < burst.atSec || tSec >= burst.atSec + SNOW_CRUMB_SEC) return [];
  const a = tSec - burst.atSec;
  const alpha = 0.9 * Math.min(1, (SNOW_CRUMB_SEC - a) / 0.35);
  return crumbs.map(([x, vx, vy, r]) => ({ x: x + vx * a, y: 516 - vy * a + 45 * a * a, r, alpha }));
}
