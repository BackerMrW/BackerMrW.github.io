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
    /** 背对镜头的静帧，不含耳朵；front 指默认朝向，不是正脸 */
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

export type CatEar = 'L' | 'R';
export type CatTouchKind = 'hover' | 'tap';
export interface CatTouch {
  /** 小猫时钟的秒数，与 sampleCatPose 的 tSec 同一时间轴 */
  readonly at: number;
  readonly kind: CatTouchKind;
}

export interface CatPose {
  /** 呼吸，0–1 */
  readonly breath: number;
  /** 耳朵转角（度），恒 ≥ 0；左右方向由绘制侧决定 */
  readonly earLDeg: number;
  readonly earRDeg: number;
}

export interface CatEvent {
  readonly at: number;
  readonly ear: CatEar;
}

export const CAT_LOOP_SEC = 240;
/** 一次逗猫动作的总长，播放中不重新触发 */
export const CAT_TOUCH_SEC = 0.56;
const IDLE_SEC = 0.42;

function schedule(): CatEvent[] {
  let seed = 29;
  const random = (lo: number, hi: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return lo + (seed / 4294967296) * (hi - lo);
  };
  const events: CatEvent[] = [];
  for (let at = random(3, 5); at + IDLE_SEC <= CAT_LOOP_SEC; at += random(12, 20)) {
    events.push({ at, ear: random(0, 1) < 0.5 ? 'L' : 'R' });
  }
  return events;
}

/** 日夜共用一张抖耳表，按 at 升序 */
export const CAT_EVENTS: readonly CatEvent[] = schedule();

function flick(age: number, duration: number, peak: number): number {
  return age <= 0 || age >= duration ? 0 : peak * Math.sin(Math.PI * age / duration) ** 2;
}

function doubleFlick(age: number): number {
  return age < 0.26 ? flick(age, 0.26, 9) : flick(age - 0.26, 0.26, 6);
}

export function sampleCatPose(tSec: number, touch?: CatTouch | null): CatPose {
  const t = Math.max(0, tSec);
  const phase = t % CAT_LOOP_SEC;
  let earLDeg = 0, earRDeg = 0;
  for (const { at, ear } of CAT_EVENTS) {
    if (phase < at) break;
    if (phase >= at + IDLE_SEC) continue;
    const angle = flick(phase - at, IDLE_SEC, 7);
    if (ear === 'L') earLDeg = angle;
    else earRDeg = angle;
    break;
  }
  if (touch && touch.at <= tSec && t < touch.at + CAT_TOUCH_SEC) {
    const age = t - touch.at;
    earLDeg = Math.max(earLDeg, doubleFlick(age));
    earRDeg = Math.max(earRDeg, doubleFlick(age - 0.04));
  }
  return { breath: (1 - Math.cos(2 * Math.PI * t / 4.8)) / 2, earLDeg, earRDeg };
}
