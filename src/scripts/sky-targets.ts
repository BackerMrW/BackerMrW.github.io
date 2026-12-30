// 首页天空天体命中与瞄准提示：仅在指针触碰天空且可能有目标时按需加载
import { openingText, topicPath, type TopicSlug } from '../config/astro-topics';
import { hitSkyTarget, parseSkyClip, placeSkyLabel, skyTargetLabel, type LabelBox, type SkyHitResult, type SkySnapshot } from '../config/sky-hit';
import type { SkyGoal } from './sky-flight';

export interface SkyAim {
  /** 按这次点击判定、冻结并返回目标；要飞行时顺便给触屏显示标签 */
  commit(e: MouseEvent, snapshot: SkySnapshot, flying: boolean): SkyGoal;
}

type VisualsMod = typeof import('../config/topic-visuals');
let visuals: Promise<VisualsMod | null> | null = null;
const loadArt = (slug: Exclude<TopicSlug, 'm31'>): Promise<string | null> =>
  (visuals ??= import('../config/topic-visuals').catch(() => null)).then((m) => m?.TOPIC_ART[slug] ?? null);

export function createSkyAim(
  link: HTMLAnchorElement,
  hero: HTMLElement,
  probe: (e: MouseEvent) => SkySnapshot | null,
  warm: (goal: SkyGoal) => void,
  first: PointerEvent,
): SkyAim {
  const baseHref = link.getAttribute('href') || '/astro/';
  const skyline = parseSkyClip(getComputedStyle(link).clipPath);
  const hoverQ = matchMedia('(hover:hover) and (pointer:fine)');
  const reduceQ = matchMedia('(prefers-reduced-motion:reduce)');
  const on = (t: EventTarget | null, ev: string, fn: (e: any) => void, p?: boolean) => t?.addEventListener(ev, fn, p ? { passive: true } : undefined);

  let held: SkyHitResult | null = null;
  let lastEv: MouseEvent | null = null;
  let aimed = ''; // 已安排预取的地址；空白天空也算一个目标
  let touchMode = first.pointerType !== 'mouse';
  let frozen = false;
  let uiOn = false;
  let showT: ReturnType<typeof setTimeout> | 0 = 0;
  let warmT: ReturnType<typeof setTimeout> | 0 = 0;
  let tickT: ReturnType<typeof setInterval> | 0 = 0;
  let root: HTMLElement | null = null;
  let label: HTMLElement | null = null;

  const stop = () => {
    clearTimeout(showT);
    clearTimeout(warmT);
    clearInterval(tickT);
    showT = warmT = tickT = 0;
  };

  const fade = (vis: boolean, now?: boolean) => {
    clearTimeout(showT);
    showT = 0;
    if (!root) return;
    uiOn = vis;
    const fast = now || reduceQ.matches;
    root.style.transition = fast ? 'none' : `opacity ${vis ? 120 : 80}ms`;
    if (vis && !fast) void root.offsetWidth;
    root.style.opacity = vis ? '1' : '0';
  };

  const show = (hit: SkyHitResult, e: MouseEvent, snap: SkySnapshot, now?: boolean) => {
    if (!root) {
      const mk = (tag: string, css: string, p: Node) => {
        const el = document.createElement(tag);
        el.style.cssText = `position:absolute;${css}`;
        return p.appendChild(el);
      };
      root = mk('div', 'inset:0;z-index:4;pointer-events:none;opacity:0', hero);
      root.className = 'sky-aim';
      root.ariaHidden = 'true';
      label = mk('span', 'padding:4px 9px;border-radius:99px;background:#14161fcc;border:1px solid #fff6e03d;color:#f6f2ea;font:13px var(--sans);white-space:nowrap', root);
    }
    const hr = hero.getBoundingClientRect();
    const cx = e.clientX - hr.left + (hit.x - snap.x) * snap.scale;
    const cy = e.clientY - hr.top + (hit.y - snap.y) * snap.scale;
    const r = hit.r ? Math.max(12, Math.round(hit.r * snap.scale + 6)) : 4;

    const ls = label!.style;
    label!.textContent = skyTargetLabel(hit);
    ls.display = '';
    const avoid: LabelBox[] = [];
    for (const n of document.querySelectorAll('.hero-copy,.hub-nav,.scene-controls')) {
      const b = n.getBoundingClientRect();
      if (b.width && b.height) avoid.push({ x: b.left - hr.left, y: b.top - hr.top, w: b.width, h: b.height });
    }
    const p = placeSkyLabel({ x: cx, y: cy, r }, { w: label!.offsetWidth, h: label!.offsetHeight }, { w: hr.width, h: hr.height }, avoid);
    if (p) {
      ls.left = `${p.x}px`;
      ls.top = `${p.y}px`;
    } else ls.display = 'none';
    fade(true, now);
  };

  const pick = (snap: SkySnapshot, touch: boolean) => hitSkyTarget(snap, { skyline, touch, held: touch ? null : (held?.id ?? null) });

  const reset = (now?: boolean) => {
    frozen = false;
    held = lastEv = null;
    aimed = '';
    stop();
    link.href = baseHref;
    fade(false, now);
  };

  const inspect = (e: MouseEvent, touch: boolean, nowWarm: boolean) => {
    if (frozen) return;
    const snap = probe(e);
    if (!snap) return reset();
    const prev = held?.id ?? null;
    const hit = pick(snap, touch);
    const href = hit ? topicPath(hit.topic.slug) : baseHref;
    link.href = href;
    held = hit;
    lastEv = e;

    const diff = (hit?.id ?? null) !== prev;
    if (href !== aimed || nowWarm) {
      aimed = href;
      clearTimeout(warmT);
      const g: SkyGoal = hit ? { href, slug: hit.topic.slug } : { href };
      warmT = nowWarm ? (warm(g), 0) : setTimeout(() => warm(g), hit ? 120 : 150);
    }
    if (diff) {
      if (!hit) fade(false);
      else {
        fade(false, !!prev);
        if (!touch && hoverQ.matches && !snap.rushing) {
          showT = setTimeout(() => {
            const cur = !frozen && held?.id === hit.id && lastEv ? probe(lastEv) : null;
            if (cur && !cur.rushing) show(held!, lastEv!, cur);
          }, 120);
        }
      }
    } else if (hit?.id === 'milky-way' && uiOn && !touch && !snap.rushing) {
      show(hit, e, snap, true);
    }
    if (held && !tickT) tickT = setInterval(() => (!frozen && held && lastEv ? inspect(lastEv, false, false) : (clearInterval(tickT), (tickT = 0))), 1000);
    else if (!held && tickT) { clearInterval(tickT); tickT = 0; }
  };

  const drop = () => fade(false, true);
  const clear = () => reset(true);
  on(link, 'pointermove', (e: PointerEvent) => e.pointerType === 'mouse' && ((touchMode = false), inspect(e, false, false)), true);
  on(link, 'pointerdown', (e: PointerEvent) => ((touchMode = e.pointerType !== 'mouse'), inspect(e, touchMode, true)));
  on(link, 'pointerleave', (e: PointerEvent) => e.pointerType === 'mouse' && reset());
  on(link, 'keydown', clear);
  on(link, 'focus', () => link.matches(':focus-visible') && clear());
  on(window, 'pageshow', clear);
  on(window, 'keydown', (e: KeyboardEvent) => e.key === 'Escape' && clear());
  on(window, 'resize', drop, true);
  on(document.getElementById('breeze-toggle'), 'click', drop);
  on(reduceQ, 'change', drop);

  inspect(first, touchMode, first.type === 'pointerdown');

  return {
    commit(e, snapshot, flying) {
      const touch = (e as PointerEvent).pointerType ? (e as PointerEvent).pointerType !== 'mouse' : touchMode;
      const hit = pick(snapshot, touch);
      const slug = hit?.topic.slug;
      const goal: SkyGoal = slug
        ? { href: topicPath(slug), slug, opening: openingText(hit!.topic.title), art: slug !== 'm31' ? loadArt(slug) : undefined }
        : { href: baseHref };
      frozen = true;
      held = hit;
      stop();
      link.href = goal.href;
      if (touch && flying && hit) {
        show(hit, e, snapshot, true);
        showT = setTimeout(() => fade(false), 140);
      } else drop();
      return goal;
    },
  };
}
