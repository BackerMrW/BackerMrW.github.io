// src/config/meadow-scene.ts
// 纯 TS 场景契约与数学逻辑（禁止 import 图片、CSS、Astro 或 DOM API；仅用 Node 22 可擦除 TS 语法）

export * from './meadow-sky.ts';
export * from './meadow-clock.ts';

export interface SceneSize {
  readonly width: number;
  readonly height: number;
}

export interface FocalPoint {
  /** 归一化水平焦点 [0, 1]，对应 CSS object-position X */
  readonly fx: number;
  /** 归一化垂直焦点 [0, 1]，对应 CSS object-position Y */
  readonly fy: number;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface ExclusionZone extends Rect {
  readonly id: 'cottage' | 'cat';
}

export type ViewportTier = 'desktop' | 'tablet' | 'mobile';

export interface CoverTransform {
  readonly scale: number;
  readonly drawWidth: number;
  readonly drawHeight: number;
  readonly offsetX: number;
  readonly offsetY: number;
}

export interface CloudSpriteDef {
  readonly id: string;
  readonly layer: 'far' | 'near';
  /** 在 clouds.webp (1024×256) 中的像素矩形 */
  readonly src: Rect;
  /** 在 1344×756 参考坐标系中的绘制宽/高与初始坐标 */
  readonly drawW: number;
  readonly drawH: number;
  readonly initialX: number;
  readonly y: number;
  readonly alpha: number;
  /** 速度倍率（乘以层基准速度；近云主云为 1.0 保证与云影严格绑定） */
  readonly speedFactor: number;
}

export interface FloraSpriteDef {
  readonly id: string;
  readonly kind: 'tuft' | 'flower' | 'petal';
  /** 在 flora-atlas.webp (512×256) 中的像素矩形 */
  readonly src: Rect;
  /** 在 1344×756 参考坐标系中的基准绘制宽/高 */
  readonly baseW: number;
  readonly baseH: number;
  /** 底部根部归一化锚点，通常 (0.5, 0.96) */
  readonly anchorX: number;
  readonly anchorY: number;
}

export type CatPartKey = 'body' | 'tail' | 'earL' | 'earR';

export interface CatPartDef {
  readonly key: CatPartKey;
  /** 在 cat-rig.webp (384×384) 中的像素矩形 */
  readonly src: Rect;
  /** 在 1344×756 参考坐标系中的绘制宽/高 */
  readonly drawW: number;
  readonly drawH: number;
  /** 部件自身枢轴（归一化 [0, 1]，呼吸原点/尾根/耳根） */
  readonly pivotX: number;
  readonly pivotY: number;
  /** 相对于 cat-rig 根锚点 (baseX, baseY) 的偏移（参考坐标系 px） */
  readonly offsetX: number;
  readonly offsetY: number;
  /** 向内重叠区像素（tail/earL/earR 必须 >= 8，防极限角露缝） */
  readonly overlapPx: number;
  /** 允许最大旋转角（度）：body=0, tail=10, earL/earR=8 */
  readonly maxAngleDeg: number;
}

export interface CatRigSpec {
  /** 猫咪坐姿底部中心在 1344×756 参考坐标系中的锚点（整组呼吸变换原点） */
  readonly baseX: number;
  readonly baseY: number;
  readonly parts: Readonly<Record<CatPartKey, CatPartDef>>;
}

export interface GrassTuftInstance {
  readonly spriteIndex: number;
  /** 底部根部中心在 1344×756 参考坐标系中的位置 */
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  /** 水平镜像：1 或 -1 */
  readonly flipX: 1 | -1;
  /** 轻微明度扰动 [-0.06, +0.06] */
  readonly brightnessDelta: number;
  /** 确定性相位种子 */
  readonly phase: number;
  /** 最大风摆幅（度），范围 [4.0, 7.5] */
  readonly swayAmpDeg: number;
  /** true 表示 L4 前景压脚草（4 簇，绘于猫咪之后）；false 表示 L3 背景点缀草 */
  readonly isForeground: boolean;
}

export interface GrassDensityTier {
  /** 包含 4 簇前景压脚草在内的目标总簇数 */
  readonly totalCount: number;
  readonly minCount: number;
  readonly maxCount: number;
  readonly foregroundCount: 4;
  /** 远景/近景最小间距（参考坐标系 px） */
  readonly minSpacingFarPx: number;
  readonly minSpacingNearPx: number;
}

export interface BreezePreferenceInput {
  readonly prefersReducedMotion: boolean;
  /** localStorage['backermrw:breeze']：'paused' | 'playing' | null */
  readonly savedState: 'paused' | 'playing' | null;
}

export interface CatRigPose {
  /** 整组呼吸缩放 [1.000, 1.014] */
  readonly breathScaleY: number;
  readonly breathScaleX: number;
  /** 尾巴 3 段柔弯角度（度），总和及每段叠加均受 ±10° 约束 */
  readonly tailSegmentDeg: readonly [number, number, number];
  /** 左耳听风轻抖角度（度），范围 [0, 8] */
  readonly earLDeg: number;
  /** 右耳听风轻抖角度（度），范围 [0, 8] */
  readonly earRDeg: number;
}

/** MeadowHero.astro 通过 data-layers JSON 传给 meadow.ts 的分层资源 URL */
export interface MeadowLayerUrls {
  readonly midgroundDesktop: string;
  readonly midgroundMobile: string;
  readonly clouds: string;
  readonly floraAtlas: string;
  readonly catRig: string;
}

export interface AssetBudgetRule {
  readonly filename: string;
  readonly width: number;
  readonly height: number;
  readonly maxBytes: number;
  readonly alpha: boolean;
}

// ── 导出常量 ────────────────────────────────────────────────────────────────

export const MEADOW_STORAGE_KEY = 'backermrw:breeze' as const;

/** 统一参考坐标系（16:9） */
export const MEADOW_REF: SceneSize = { width: 1344, height: 756 } as const;

export const MEADOW_BREAKPOINTS = {
  mobileMax: 390,
  tabletMax: 640,
} as const;

/** 海报 CSS object-position 与 Canvas2D 共享焦点 */
export const MEADOW_FOCAL: Readonly<{ desktop: FocalPoint; mobile: FocalPoint }> = {
  desktop: { fx: 0.50, fy: 0.36 },
  mobile: { fx: 0.62, fy: 0.36 },
} as const;

/**
 * 可点击天空的下沿：沿山脊、屋顶、树冠从左到右（参考坐标）。
 * 由 midground-desktop.webp 的透明边界简化而来，整体上收几像素，点到屋顶和草地不会跳走。
 */
export const SKY_OUTLINE: readonly (readonly [number, number])[] = [
  [0, 412], [60, 409], [105, 403], [145, 398], [180, 399], [240, 421], [285, 424], [325, 435], [440, 426],
  [520, 440], [600, 448], [660, 436], [720, 428], [795, 440], [868, 429], [878, 408], [960, 338],
  [1144, 303], [1200, 364], [1228, 390], [1246, 366], [1268, 342], [1290, 336], [1344, 354],
];

/** 整片天空的 clip-path，百分比坐标随画面缩放 */
export function skyClipPath(): string {
  const pct = (v: number, full: number) => `${Math.round((v / full) * 10000) / 100}%`;
  return `polygon(0% 0%, 100% 0%, ${[...SKY_OUTLINE].reverse()
    .map(([x, y]) => `${pct(x, MEADOW_REF.width)} ${pct(y, MEADOW_REF.height)}`).join(', ')})`;
}

/** 动效核心参数（参考坐标系 1344×756） */
export const MEADOW_MOTION = {
  /** L0 晴空暖度呼吸周期（秒）与振幅 */
  skyBreathPeriodSec: 18,
  skyBreathAmp: 0.015,
  /** L1 远云速度（与近云互质比，避免机械同频） */
  farCloudSpeedPx: 2.6,
  /** L1 近云与 L3 地面云影严格同源速度（px/s） */
  nearCloudSpeedPx: 5.2,
  shadowSpeedPx: 5.2,
  /** L3 行波风场参数 */
  windTimeFreq1: 1.85,
  windSpaceFreq1: 0.0085,
  windTimeFreq2: 2.9,
  windSpaceFreq2: 0.014,
  /** L4 猫咪整组呼吸（无上身刚体偏转） */
  catBreathPeriodSec: 3.8,
  catBreathAmp: 0.014,
  /** L4 尾巴 3 段柔弯慢摆 */
  tailMaxDeg: 10,
  tailSwingSec: 3.2,
  tailPauseMinSec: 2.5,
  tailPauseMaxSec: 4.5,
  tailPhaseLagSec: 0.18,
  /** L4 双耳听风轻抖 */
  earMaxDeg: 8,
  earTwitchMs: 260,
  earFlickMs: 90,
  earIntervalMinSec: 3.5,
  earIntervalMaxSec: 7.5,
  /** 单帧步进保护上限（秒） */
  maxDeltaSec: 0.05,
  /** Canvas 首帧淡入时长（ms） */
  fadeInMs: 250,
} as const;

/** 自适应视口草簇密度档位（均含 4 簇前景压脚草） */
export const GRASS_DENSITY_TIERS: Readonly<Record<ViewportTier, GrassDensityTier>> = {
  desktop: { totalCount: 54, minCount: 48, maxCount: 60, foregroundCount: 4, minSpacingFarPx: 28, minSpacingNearPx: 42 },
  tablet: { totalCount: 32, minCount: 28, maxCount: 36, foregroundCount: 4, minSpacingFarPx: 32, minSpacingNearPx: 46 },
  mobile: { totalCount: 25, minCount: 22, maxCount: 28, foregroundCount: 4, minSpacingFarPx: 36, minSpacingNearPx: 50 },
} as const;

export const MEADOW_GRASS_BOUNDS: Rect = { x: 20, y: 523, w: 1304, h: 227 };
export const MEADOW_EXCLUSION_ZONES: readonly ExclusionZone[] = [
  { id: 'cottage', x: 867, y: 294, w: 390, h: 242 },
  { id: 'cat', x: 826, y: 479, w: 70, h: 72 },
];

export const CAT_FOREGROUND_TUFT_ANCHORS: readonly {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  readonly flipX: 1 | -1;
  readonly spriteIndex: number;
}[] = [
  { x: 839, y: 538, scale: 0.48, flipX: 1, spriteIndex: 0 },
  { x: 848, y: 540, scale: 0.4, flipX: -1, spriteIndex: 1 },
  { x: 864, y: 539, scale: 0.44, flipX: 1, spriteIndex: 2 },
  { x: 881, y: 541, scale: 0.5, flipX: -1, spriteIndex: 0 },
];

export const CLOUD_SPRITES: readonly CloudSpriteDef[] = [
  { id: 'wisp1', layer: 'far', src: { x: 752, y: 0, w: 160, h: 80 }, drawW: 190, drawH: 95, initialX: 610, y: 84, alpha: 0.7, speedFactor: 1 },
  { id: 'wisp2', layer: 'far', src: { x: 752, y: 84, w: 140, h: 60 }, drawW: 200, drawH: 86, initialX: 1120, y: 120, alpha: 0.72, speedFactor: 1.2 },
  { id: 'far1', layer: 'far', src: { x: 344, y: 0, w: 200, h: 120 }, drawW: 216, drawH: 130, initialX: 560, y: 290, alpha: 0.86, speedFactor: 1 },
  { id: 'near1', layer: 'near', src: { x: 0, y: 0, w: 340, h: 250 }, drawW: 360, drawH: 265, initialX: 880, y: 158, alpha: 0.96, speedFactor: 1 },
  { id: 'near2', layer: 'near', src: { x: 548, y: 0, w: 200, h: 120 }, drawW: 230, drawH: 138, initialX: 1290, y: 196, alpha: 0.94, speedFactor: 1 },
];

export const FLORA_SPRITES: readonly FloraSpriteDef[] = [
  'tuft', 'tuft', 'tuft', 'tuft', 'flower', 'flower', 'flower', 'petal',
].map((kind, i) => ({
  id: kind + i, kind: kind as FloraSpriteDef['kind'],
  src: { x: i % 4 * 128, y: Math.floor(i / 4) * 128, w: 128, h: 128 },
  baseW: [22, 24, 20, 30, 26, 28, 24, 6][i],
  baseH: [16, 18, 14, 22, 24, 28, 26, 6][i],
  anchorX: 0.5, anchorY: 0.96,
}));

// Offsets locate each pivot relative to the seated cat's feet.
export const CAT_RIG: CatRigSpec = {
  baseX: 854, baseY: 537,
  parts: {
    body: { key: 'body', src: { x: 0, y: 0, w: 256, h: 320 }, drawW: 32, drawH: 40,
      pivotX: 0.5, pivotY: 1, offsetX: 0, offsetY: 0, overlapPx: 0, maxAngleDeg: 0 },
    tail: { key: 'tail', src: { x: 0, y: 320, w: 192, h: 64 }, drawW: 24, drawH: 8,
      pivotX: 0.125, pivotY: 0.5, offsetX: 10, offsetY: -2, overlapPx: 24, maxAngleDeg: 10 },
    earL: { key: 'earL', src: { x: 256, y: 0, w: 64, h: 80 }, drawW: 8, drawH: 10,
      pivotX: 0.5, pivotY: 0.8, offsetX: -11, offsetY: -38, overlapPx: 16, maxAngleDeg: 8 },
    earR: { key: 'earR', src: { x: 320, y: 0, w: 64, h: 80 }, drawW: 8, drawH: 10,
      pivotX: 0.5, pivotY: 0.8, offsetX: -3, offsetY: -38, overlapPx: 16, maxAngleDeg: 8 },
  },
};

export const MEADOW_ASSET_BUDGETS: Readonly<Record<
  'posterDesktop' | 'posterMobile' | 'midgroundDesktop' | 'midgroundMobile' | 'clouds' | 'floraAtlas' | 'catRig',
  AssetBudgetRule
>> = {
  posterDesktop: { filename: 'meadow-hero.webp', ...MEADOW_REF, maxBytes: 160 * 1024, alpha: false },
  posterMobile: { filename: 'meadow-hero-780.webp', width: 780, height: 439, maxBytes: 85 * 1024, alpha: false },
  midgroundDesktop: { filename: 'midground-desktop.webp', ...MEADOW_REF, maxBytes: 220 * 1024, alpha: true },
  midgroundMobile: { filename: 'midground-mobile.webp', width: 780, height: 439, maxBytes: 120 * 1024, alpha: true },
  clouds: { filename: 'clouds.webp', width: 1024, height: 256, maxBytes: 56 * 1024, alpha: true },
  floraAtlas: { filename: 'flora-atlas.webp', width: 512, height: 256, maxBytes: 35 * 1024, alpha: true },
  catRig: { filename: 'cat-rig.webp', width: 384, height: 384, maxBytes: 28 * 1024, alpha: true },
};

export function getViewportTier(viewportWidth: number): ViewportTier {
  if (viewportWidth <= MEADOW_BREAKPOINTS.mobileMax) return 'mobile';
  return viewportWidth <= MEADOW_BREAKPOINTS.tabletMax ? 'tablet' : 'desktop';
}

export function getFocalPoint(viewportWidth: number): FocalPoint {
  return viewportWidth <= MEADOW_BREAKPOINTS.tabletMax ? MEADOW_FOCAL.mobile : MEADOW_FOCAL.desktop;
}

export function computeCoverTransform(
  canvasWidth: number, canvasHeight: number, focal: FocalPoint, ref: SceneSize = MEADOW_REF,
): CoverTransform {
  const scale = Math.max(canvasWidth / ref.width, canvasHeight / ref.height);
  const drawWidth = ref.width * scale;
  const drawHeight = ref.height * scale;
  return { scale, drawWidth, drawHeight,
    offsetX: (canvasWidth - drawWidth) * focal.fx, offsetY: (canvasHeight - drawHeight) * focal.fy };
}

export function resolveInitialPaused(input: BreezePreferenceInput): boolean {
  return input.prefersReducedMotion || input.savedState === 'paused';
}

export function isPointInRect(x: number, y: number, rect: Rect): boolean {
  return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
}

export function isInExclusionZone(x: number, y: number, zones: readonly ExclusionZone[] = MEADOW_EXCLUSION_ZONES): boolean {
  return zones.some(zone => isPointInRect(x, y, zone));
}

function randomSequence(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

const tau = Math.PI * 2;

export function generateGrassTufts(tier: ViewportTier, seed = 42): readonly GrassTuftInstance[] {
  const random = randomSequence(seed);
  const density = GRASS_DENSITY_TIERS[tier];
  const bounds = MEADOW_GRASS_BOUNDS;
  const tufts: GrassTuftInstance[] = [];
  const variation = () => ({
    brightnessDelta: (random() * 2 - 1) * 0.06, phase: random() * tau, swayAmpDeg: 4 + random() * 3.5,
  });
  const spacing = (y: number) => density.minSpacingFarPx +
    (density.minSpacingNearPx - density.minSpacingFarPx) * (y - bounds.y) / bounds.h;
  for (let attempt = 0; attempt < 2000 && tufts.length < density.totalCount - density.foregroundCount; attempt++) {
    const x = bounds.x + random() * bounds.w;
    const y = bounds.y + random() * bounds.h;
    if (isInExclusionZone(x, y) || tufts.some(p => Math.hypot(x - p.x, y - p.y) < spacing(Math.max(y, p.y)))) continue;
    tufts.push({ x, y, spriteIndex: Math.floor(random() * 7), scale: 0.85 + random() * 0.33,
      flipX: random() < 0.5 ? -1 : 1, ...variation(), isForeground: false });
  }
  for (const anchor of CAT_FOREGROUND_TUFT_ANCHORS) tufts.push({ ...anchor, ...variation(), isForeground: true });
  return tufts;
}

// X denotes the sprite centre, so wrapping happens fully off screen.
export function sampleCloudX(initialX: number, speedPx: number, tSec: number, spriteWidth: number, refWidth = MEADOW_REF.width): number {
  const span = refWidth + spriteWidth;
  const position = (initialX + speedPx * tSec + spriteWidth / 2) % span;
  return (position < 0 ? position + span : position) - spriteWidth / 2;
}

// Precompute irregular intervals so seeking to any frame has bounded cost.
function timeline(seed: number, min: number, max: number) {
  const random = randomSequence(seed);
  const starts: number[] = [];
  let period = 0;
  for (let i = 0; i < 32; i++) {
    starts.push(period);
    period += min + random() * (max - min);
  }
  return (seconds: number) => {
    const t = seconds % period;
    const index = starts.findLastIndex(start => start <= t);
    return { age: t - starts[index], index };
  };
}

const motion = MEADOW_MOTION;
const tailCycle = timeline(73, motion.tailSwingSec + motion.tailPauseMinSec, motion.tailSwingSec + motion.tailPauseMaxSec);
const earCycle = timeline(19, motion.earIntervalMinSec, motion.earIntervalMaxSec);
const smooth = (x: number) => x * x * (3 - 2 * x);

// 0.82 sin(x) + 0.18 sin(2x) 在 0.72 cos²(x) + 0.82 cos(x) - 0.36 = 0 时达到峰值。
const peakAngle = Math.acos((Math.sqrt(0.82 ** 2 + 4 * 0.72 * 0.36) - 0.82) / 1.44);
const wave = (angle: number) => 0.82 * Math.sin(angle) + 0.18 * Math.sin(2 * angle);
const tailPeak = wave(peakAngle);

export function sampleCatRigPose(tSec: number, nightFactor = 0): CatRigPose {
  const t = Math.max(0, tSec);
  const pace = 1 - 0.2 * Math.min(1, Math.max(0, nightFactor));
  const breath = (1 - Math.cos(tau * t / motion.catBreathPeriodSec)) / 2;
  const bend = (segment: number, weight: number) => {
    const time = t * pace - segment * motion.tailPhaseLagSec;
    if (time <= 0) return 0;
    const phase = tailCycle(time).age / motion.tailSwingSec;
    if (phase >= 1) return 0;
    const swing = wave(tau * smooth(phase)) / tailPeak;
    return weight * motion.tailMaxDeg * Math.max(-1, Math.min(1, swing));
  };
  const { age, index } = earCycle(t);
  const twitch = (ms: number) => {
    if (t < motion.earIntervalMinSec || ms < 0 || ms >= motion.earTwitchMs) return 0;
    return motion.earMaxDeg * smooth(ms < motion.earFlickMs ? ms / motion.earFlickMs :
      (motion.earTwitchMs - ms) / (motion.earTwitchMs - motion.earFlickMs));
  };
  return {
    breathScaleY: 1 + motion.catBreathAmp * breath,
    breathScaleX: 1 - 0.004 * breath,
    tailSegmentDeg: [bend(0, 0.2), bend(1, 0.35), bend(2, 0.45)],
    earLDeg: index % 3 === 1 ? 0 : twitch(age * 1000),
    earRDeg: index % 3 === 2 ? 0 : twitch(age * 1000 - (index % 3 === 0 ? 70 : 0)),
  };
}

export function parseLayerUrls(raw: string | undefined | null): MeadowLayerUrls | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const keys = ['midgroundDesktop', 'midgroundMobile', 'clouds', 'floraAtlas', 'catRig'] as const;
    const urls = {} as Record<keyof MeadowLayerUrls, string>;
    for (const key of keys) {
      const value = data[key];
      if (typeof value !== 'string' || !value.trim() || /[\x00-\x20\\]/.test(value) ||
          value.startsWith('//') || /^[^/?#]*:/.test(value)) return null;
      urls[key] = value;
    }
    return urls;
  } catch {
    return null;
  }
}
