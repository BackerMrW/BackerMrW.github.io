import type { Frame, MilkyMap, SmudgeId, SmudgeSpot, paintMilkyWay } from './meadow-stars.ts';
import type { SkyAtmosphere } from './meadow-sky.ts';
import { topicForTarget, type AstroTopicDef, type SkyTargetId } from './astro-topics.ts';

export const SKY_HIT = {
  mouseRingPx: 14, touchRingPx: 22, ringKeep: 1.15,
  moonAlpha: { enter: 0.35, exit: 0.25 }, moonLit: 0.02,
  smudgeGain: { enter: 14, exit: 9 }, milkyLuma: { enter: 34, exit: 31 },
} as const;

export const SMUDGE_META: Readonly<Record<SmudgeId, { readonly name: string }>> = {
  m31: { name: 'M31 仙女座星系' }, m42: { name: 'M42 猎户座大星云' },
  lmc: { name: '大麦哲伦云' }, smc: { name: '小麦哲伦云' },
  m45: { name: 'M45 昴星团' }, m44: { name: 'M44 鬼星团' },
  ngc869: { name: 'NGC 869 英仙座双星团' }, 'omega-cen': { name: 'NGC 5139 半人马座 ω' },
};

export interface NightSnapshot {
  readonly map: MilkyMap | null;
  readonly frame: Frame;
  readonly milky: number;
  readonly faint: number;
  readonly shade: (x: number, y: number) => number;
  readonly spots: readonly SmudgeSpot[];
  readonly paint: typeof paintMilkyWay;
}

export interface SkySnapshot {
  readonly x: number; readonly y: number;
  readonly scale: number;
  readonly atmo: Pick<SkyAtmosphere, 'sun' | 'nightFactor'>;
  readonly moon: { readonly x: number; readonly y: number; readonly alpha: number; readonly lit: number } | null;
  readonly night: NightSnapshot | null;
  readonly rushing: boolean;
}

export type SkyOutline = readonly (readonly [number, number])[];
export interface SkyHitOptions {
  readonly skyline: SkyOutline;
  readonly touch?: boolean;
  readonly held?: SkyTargetId | null;
}
export interface SkyHitResult {
  readonly id: SkyTargetId;
  readonly topic: AstroTopicDef;
  readonly x: number; readonly y: number;
  readonly r: number;
}

export function parseSkyClip(clipPath: string): SkyOutline {
  const points = Array.from(clipPath.matchAll(/([\d.]+)%\s+([\d.]+)%/g),
    ([, x, y]) => [+x * 13.44, +y * 7.56] as const).slice(2);
  return points.length < 2 ? [] : points.reverse();
}

export function skylineY(outline: SkyOutline, x: number): number {
  if (!outline.length) return Infinity;
  let [a, b] = outline[0];
  if (x <= a) return b;
  for (let i = 1; i < outline.length; i++) {
    const [u, v] = outline[i];
    if (x <= u) return b + (v - b) * (x - a) / (u - a);
    a = u; b = v;
  }
  return b;
}

// 保留与小图相同的行宽，只反投影指针周围九格。
const pixels = new Uint8ClampedArray(336 * 3 * 4);
export function milkyWayLumaAt({ map, milky, frame, paint, shade }: NightSnapshot, x: number, y: number): number {
  if (!map || milky <= 0) return 0;
  const i = Math.max(1, Math.min(334, Math.floor(x / 4)));
  pixels.fill(0);
  paint(map, frame, { w: 336, h: 3, top: Math.floor(y / 4) * 4 - 4, skyH: 12, out: pixels }, 0, 3, [i - 1, i + 2], shade);
  let sum = 0;
  for (let row = 0; row < 3; row++) {
    for (let col = i - 1; col <= i + 1; col++) {
      const p = (row * 336 + col) * 4;
      sum += 0.2126 * pixels[p] + 0.7152 * pixels[p + 1] + 0.0722 * pixels[p + 2];
    }
  }
  return sum / 9 * milky;
}

export function hitSkyTarget(
  { x, y, scale, atmo: { sun, nightFactor }, moon, night }: SkySnapshot,
  { skyline, touch, held }: SkyHitOptions,
): SkyHitResult | null {
  const min = (touch ? SKY_HIT.touchRingPx : SKY_HIT.mouseRingPx) / scale;
  const candidates: { hit: SkyHitResult; d: number; ring: number; level: number }[] = [];
  const add = (id: SkyTargetId, center: { x: number; y: number }, r: number, outer: number, deep = false) => {
    const { x: tx, y: ty } = center;
    const d = Math.hypot(x - tx, y - ty), ring = Math.max(min, outer);
    if (d > ring * SKY_HIT.ringKeep || ty - r >= skylineY(skyline, tx)) return;
    const topic = topicForTarget(id);
    if (topic) candidates.push({ hit: { id, topic, x: tx, y: ty, r }, d, ring, level: !deep ? 0 : topic.sky.includes(id) ? 1 : 2 });
  };
  if (nightFactor < 0.7 && sun.y > -120 && sun.y < 470) {
    const r = 17 + 7 * Math.max(0, Math.min(1, (sun.y - 90) / 340));
    add('sun', sun, r, 1.25 * r);
  }
  const threshold = (id: SkyTargetId) => id === held ? 'exit' : 'enter';
  if (moon && moon.lit >= SKY_HIT.moonLit && moon.alpha >= SKY_HIT.moonAlpha[threshold('moon')])
    add('moon', moon, 18, 24);
  if (night) for (const spot of night.spots) {
    if (spot.gain * night.faint < SKY_HIT.smudgeGain[threshold(spot.id)]) continue;
    const r = Math.max(10, spot.long);
    add(spot.id, spot, r, 1.3 * r, true);
  }

  const locked = candidates.find(c => c.hit.id === held);
  const best = (core: boolean) => {
    let winner: SkyHitResult | null = null, score = Infinity;
    for (const { hit, d, ring, level } of candidates) {
      const distance = d / (core ? hit.r : ring);
      // 归一化距离在 [0, 1] 内，级别之间留出间隔。
      const rank = 2 * level + distance;
      if (distance <= 1 && rank < score) { score = rank; winner = hit; }
    }
    return winner;
  };
  if (locked && locked.d <= locked.hit.r) return locked.hit;
  const core = best(true);
  if (core) return core;
  if (locked) return locked.hit; // 建候选时已检查放宽后的外圈

  if (held !== 'milky-way') {
    const ring = best(false);
    if (ring) return ring;
  }
  if (night && y < skylineY(skyline, x) && milkyWayLumaAt(night, x, y) >= SKY_HIT.milkyLuma[threshold('milky-way')]) {
    const topic = topicForTarget('milky-way');
    if (topic) return { id: 'milky-way', topic, x, y, r: 0 };
  }
  return held === 'milky-way' ? best(false) : null;
}

export function skyTargetLabel({ id, topic }: Pick<SkyHitResult, 'id' | 'topic'>): string {
  const prefix = id === 'milky-way' ? '银河 · ' : id === 'sun' || id === 'moon' || topic.sky.includes(id)
    ? '' : `${SMUDGE_META[id].name} · `;
  return `${prefix}${topic.title} →`;
}

export interface LabelBox { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
export function placeSkyLabel(
  { x, y, r }: { readonly x: number; readonly y: number; readonly r: number },
  { w, h }: { readonly w: number; readonly h: number },
  view: { readonly w: number; readonly h: number },
  avoid: readonly LabelBox[],
): { readonly x: number; readonly y: number } | null {
  const gap = r + 10, left = x - w / 2, top = y - h / 2;
  for (const [a, b] of [[x + gap, top], [x - gap - w, top], [left, y - gap - h], [left, y + gap]]) {
    if (a < 12 || b < 12 || a + w > view.w - 12 || b + h > view.h - 12) continue;
    if (!avoid.some(box => a < box.x + box.w && a + w > box.x && b < box.y + box.h && b + h > box.y))
      return { x: a, y: b };
  }
  return null;
}
