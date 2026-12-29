// 首页小猫：图集里各部件的位置，以及任意时刻的姿势（纯函数，同样的输入得到同样的姿势）
// 部件坐标沿用 1024×1024 原画，画到场景时整体乘 scale，脚底落在 base

type Part = readonly [sx: number, sy: number, sw: number, sh: number, x: number, y: number];
export type CatHead = 'front' | 'half' | 'back' | 'blink';

export const CAT_ATLAS = {
  /** 图集像素 ÷ 原画像素 */
  k: 0.4,
  /** 原画 → 1344×756 场景 */
  scale: 0.1164,
  /** 原画里的脚底中点，和它在场景里的落点 */
  foot: { x: 450, y: 785 },
  base: { x: 822, y: 560 },
  body: [0, 100, 160, 174, 290, 376] as Part,
  heads: {
    front: [0, 0, 104, 96, 296, 232],
    half: [104, 0, 104, 96, 296, 232],
    back: [208, 0, 104, 96, 296, 232],
    blink: [312, 0, 104, 96, 296, 232],
  } as Readonly<Record<CatHead, Part>>,
  earL: [420, 0, 40, 44, 312, 232] as Part,
  earR: [464, 0, 36, 44, 422, 232] as Part,
  /** 转动轴：脖子、两只耳根 */
  neck: { x: 430, y: 415 },
  earLRoot: { x: 352, y: 312 },
  earRRoot: { x: 470, y: 300 },
  /** 尾巴拉直存放，画的时候沿静止弧线逐段弯回去 */
  tail: {
    src: [168, 104, 129, 38] as const,
    root: { x: 597.1, y: 741.2 },
    length: 323,
    angles: [26.9, 24.7, 22.6, 20.4, 18.2, 15.8, 13.2, 10.3, 7, 3.3, -1.1, -6.2, -12.2, -19.1, -26.9, -35.3, -44.2, -54.4, -66.7, -81.5, -97.8, -113, -125.4, -126.5, -126.5],
  },
} as const;

/** 夜里坐在屋脊上：脚底落点、相对草坡上的大小、尾巴顺着近侧瓦面垂下的角度 */
export const CAT_ROOF = {
  base: { x: 1008, y: 338 }, size: 0.72,
  angles: CAT_ATLAS.tail.angles.map((_, i, all) => { const s = i / (all.length - 1); return 22 + 66 * Math.min(1, s * 2.6) - 52 * Math.max(0, s - 0.62) / 0.38; }),
} as const;

/** 小猫在场景里占的范围：身体、尾巴（x0, y0, x1, y1） */
export const CAT_HIT = [[804, 495, 846, 564], [846, 532, 869, 565]] as const;
/** 坐在屋脊上时尾巴垂在瓦面上，不往旁边伸（同样按草坡上的坐标写） */
export const CAT_ROOF_HIT = [CAT_HIT[0], [832, 545, 852, 584]] as const;

export type CatTouchKind = 'hover' | 'tap' | 'up';
export interface CatTouch {
  readonly at: number;
  readonly kind: CatTouchKind;
}

export interface CatPose {
  /** 呼吸 0–1 */
  readonly breath: number;
  /** 整条尾巴的弯曲、尾尖额外的弯曲（度） */
  readonly tailBend: number;
  readonly tailTip: number;
  /** 抬头角度，正数为抬起 */
  readonly headDeg: number;
  readonly earLDeg: number;
  readonly earRDeg: number;
  readonly head: CatHead;
  /** 换画时的上一张，mix 从 0 到 1 */
  readonly prevHead: CatHead;
  readonly mix: number;
  /** 正在做大动作 */
  readonly busy: boolean;
}

type EventKind = 'tail' | 'up' | 'back' | 'earL' | 'earR';
interface CatEvent {
  readonly at: number;
  readonly kind: EventKind;
}

/** 动作表的循环长度（秒）与大动作起点的最小间隔 */
export const CAT_LOOP_SEC = 240;
export const CAT_MIN_GAP_SEC = 5;
const DURATION: Readonly<Record<EventKind, number>> = { tail: 3.4, up: 4.2, back: 3.1, earL: 0.42, earR: 0.42 };
/** 每种动作隔多久来一次 */
const EVERY = {
  day: { tail: [10, 16], up: [20, 35], back: [45, 70] },
  night: { tail: [10, 16], up: [10, 17], back: null },
} as const;

function schedule(night: boolean): readonly CatEvent[] {
  let seed = night ? 71 : 29;
  const random = (lo: number, hi: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return lo + (seed / 4294967296) * (hi - lo);
  };
  const every = night ? EVERY.night : EVERY.day;
  const next = { tail: 1.2, up: random(6.4, 7.4), back: every.back ? random(16, 22) : Infinity };
  const events: CatEvent[] = [];
  let last = -CAT_MIN_GAP_SEC;
  for (;;) {
    const kind = (['tail', 'up', 'back'] as const).reduce((a, b) => (next[b] < next[a] ? b : a));
    const at = Math.max(next[kind], last + CAT_MIN_GAP_SEC);
    if (at > CAT_LOOP_SEC - CAT_MIN_GAP_SEC) break;
    events.push({ at, kind });
    last = at;
    const gap = every[kind];
    next[kind] = gap ? at + random(gap[0], gap[1]) : Infinity;
  }
  for (let at = random(3, 5); at < CAT_LOOP_SEC - 1; at += random(12, 20)) {
    events.push({ at, kind: random(0, 1) < 0.5 ? 'earL' : 'earR' });
  }
  return events;
}

export const CAT_EVENTS = { day: schedule(false), night: schedule(true) } as const;

// 回头：放慢侧身过渡 → 柔和看你 → 慢慢眨眼 → 从容转回去
const LOOK: readonly (readonly [number, CatHead])[] = [
  [0, 'half'], [0.28, 'back'], [1.15, 'blink'], [1.55, 'back'], [2.62, 'half'], [2.9, 'front'],
];
/** 转头柔和过渡不生硬弹跳；眨眼慢慢合上 */
const SWAP_SEC = { turn: 0.12, blink: 0.16 };
/** 已完全转过来正视访客时的回溯起点（供重复逗猫无缝续看） */
export const CAT_LOOK_HOLD_SEC = LOOK[1][0] + SWAP_SEC.turn + 0.02;

const ease = (x: number) => {
  const v = Math.min(1, Math.max(0, x));
  return v * v * v * (v * (v * 6 - 15) + 10);
};
/** 0 → 1 → 0：用 rise 秒起、fall 秒落 */
const hold = (u: number, total: number, rise: number, fall: number) => Math.min(ease(u / rise), ease((total - u) / fall));
/** 耳朵轻柔一抖，无尖锐折返 */
const flick = (u: number) => (u < 0 || u > DURATION.earL ? 0 : 7 * Math.sin((u / DURATION.earL) * Math.PI) ** 2);

export function sampleCatPose(tSec: number, night = false, touch: CatTouch | null = null): CatPose {
  const t = Math.max(0, tSec);
  const loop = Math.floor(t / CAT_LOOP_SEC) * CAT_LOOP_SEC;
  const touchAge = touch ? t - touch.at : Infinity;
  const looking = touch && touch.kind !== 'up';
  let tailBend = 0;
  let headDeg = 0;
  let earLDeg = 0;
  let earRDeg = 0;
  let lookAge = -1;
  let busy = false;

  for (const { at, kind } of CAT_EVENTS[night ? 'night' : 'day']) {
    const start = loop + at;
    const u = t - start;
    if (u < 0 || u > DURATION[kind]) continue;
    if (kind === 'earL') earLDeg = flick(u);
    else if (kind === 'earR') earRDeg = flick(u);
    else {
      busy = true;
      if (kind === 'tail') tailBend = 18 * Math.sin((u / DURATION.tail) * Math.PI * 2) * Math.sin((u / DURATION.tail) * Math.PI) ** 1.4;
      // 被人逗的时候，自己安排的抬头和回头让位
      else if (looking && start > touch.at - 4 && start < touch.at + 3.8) continue;
      else if (kind === 'up') headDeg = 8.2 * hold(u, DURATION.up, 1.15, 1.05);
      else lookAge = u;
    }
  }
  if (touch && touchAge >= 0) {
    if (touch.kind === 'up' && touchAge < DURATION.up) {
      headDeg = Math.max(headDeg, 8.4 * hold(touchAge, DURATION.up, 0.42, 0.85));
      busy = true;
    } else if (looking && touchAge < DURATION.back) {
      lookAge = touchAge;
      busy = true;
      if (touch.kind === 'tap') tailBend -= 18 * hold(touchAge, 2.2, 0.5, 1.1);
    }
  }

  let head: CatHead = 'front';
  let prevHead: CatHead = 'front';
  let mix = 1;
  if (lookAge >= 0) {
    for (const [at, face] of LOOK) {
      if (lookAge < at) break;
      prevHead = head;
      head = face;
      const blinking = face === 'blink' || prevHead === 'blink';
      mix = Math.min(1, (lookAge - at) / (blinking ? SWAP_SEC.blink : SWAP_SEC.turn));
    }
    headDeg += 1.6 * hold(lookAge, LOOK[LOOK.length - 1][0], 0.65, 0.75);
  }

  return {
    breath: (1 - Math.cos((2 * Math.PI * t) / 4.8)) / 2,
    tailBend,
    tailTip: 6.5 * Math.sin((2 * Math.PI * t) / 5.2) + 2.5 * Math.sin((2 * Math.PI * t) / 3.3),
    headDeg, earLDeg, earRDeg, head, prevHead, mix, busy,
  };
}
