import type { CatClip, CatFamily, CatMoves, CatSheetSpec, CatStep, CatZone } from './cat-clips.ts';

export const SUMMER_CAT_SHEET: CatSheetSpec = {
  width: 864, height: 864, cell: 144, cols: 6, frames: 36,
  places: {
    lawn: { anchor: [42, 129], pxPerUnit: 1.8, base: [822, 560], size: 1 },
    roof: { anchor: [54, 90], pxPerUnit: 1.3125, base: [1008, 338], size: 0.72 },
  },
};

function clip(id: string, family: CatFamily, weight: number, calm: boolean, steps: CatStep[], key = id): CatClip {
  return { id, key, family, weight, calm, steps };
}

export const SUMMER_CAT_MOVES: CatMoves = {
  breathMs: 4800,
  zones: {
    lawn: {
      rest: 0, gapMs: [5000, 11000],
      idle: [
        clip('idle_tail', 'tail', 40, true, [
          [24, 55], [1, 55], [25, 55], [2, 190], [25, 55], [1, 55], [26, 55], [3, 140], [24, 55], [0, 110],
        ]),
        clip('idle_ear_l', 'ear', 10, true, [[4, 110], [0, 90]], 'idle_ear'),
        clip('idle_ear_r', 'ear', 10, true, [[5, 110], [0, 90]], 'idle_ear'),
        clip('idle_sky', 'head', 15, true, [
          [28, 55], [9, 65], [29, 55], [10, 1100], [29, 55], [9, 65], [28, 55], [0, 110],
        ]),
        clip('idle_groom', 'groom', 13, false, [
          [30, 55], [11, 75], [31, 55], [12, 125], [32, 55], [13, 125], [32, 55],
          [12, 125], [32, 55], [13, 125], [31, 55], [11, 75], [30, 55], [0, 110],
        ]),
        clip('idle_yawn', 'yawn', 7, false, [[33, 55], [14, 95], [15, 460], [16, 200], [0, 120]]),
        clip('idle_peek', 'head', 5, false, [[22, 850], [0, 130]]),
      ],
      touch: [
        clip('touch_glance', 'head', 0, true, [
          [6, 100], [7, 340], [27, 55], [8, 380], [27, 55], [7, 360], [6, 100], [0, 90],
        ]),
        clip('touch_tilt', 'ear', 0, true, [[23, 100], [0, 65], [21, 680], [0, 110]]),
      ],
      egg: clip('touch_yawn', 'yawn', 0, false, [
        [33, 55], [14, 90], [15, 460], [16, 190], [0, 110], [6, 95], [7, 300],
        [27, 55], [8, 300], [27, 55], [7, 150], [6, 95], [0, 90],
      ]),
    },
    roof: {
      rest: 17, gapMs: [8000, 16000],
      idle: [
        clip('roof_tail', 'tail', 50, true, [
          [34, 80], [18, 300], [34, 80], [17, 220], [34, 80], [18, 300], [34, 80], [17, 140],
        ]),
        clip('roof_star', 'head', 30, true, [[35, 65], [19, 1400], [35, 65], [17, 130]]),
        clip('roof_ear', 'ear', 20, true, [[20, 120], [17, 100]]),
      ],
      touch: [clip('roof_touch', 'ear', 0, true, [[20, 120], [35, 65], [19, 1200], [35, 65], [17, 110]])],
      egg: null,
    },
  },
  // F15 张嘴时锁定，必须经 F16 才能回正。
  recover: {
    1: [], 3: [], 4: [], 5: [], 6: [], 9: [], 11: [], 14: [], 16: [], 18: [], 19: [],
    20: [], 21: [], 22: [], 23: [], 24: [], 28: [], 30: [], 33: [], 34: [], 35: [],
    25: [1], 26: [1], 7: [6], 29: [9], 10: [9], 31: [11], 12: [11], 13: [11],
    2: [25, 1], 27: [7, 6], 8: [7, 6], 32: [12, 11],
  },
};

export function hitSummerCat(zone: CatZone, x: number, y: number, least = 0): boolean {
  const { base: [bx, by], size } = SUMMER_CAT_SHEET.places[zone];
  const dx = (x - bx) / size;
  const dy = (y - by) / size;
  const pad = Math.max(0, (least / size - 42) / 2);
  const inside = (l: number, t: number, r: number, b: number) =>
    dx > l - pad && dx < r + pad && dy > t - pad && dy < b + pad;
  return inside(-18, -65, 24, 4) || (zone === 'roof' ? inside(10, -15, 30, 24) : inside(24, -28, 47, 5));
}
