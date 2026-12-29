export type CatZone = 'lawn' | 'roof';
export type CatPhase = 'rest' | 'idle' | 'touch' | 'move';
export type CatTouchKind = 'hover' | 'tap';
export type CatFamily = 'tail' | 'ear' | 'head' | 'groom' | 'yawn' | 'eye' | 'shake';
export type CatStep = readonly [frame: number, ms: number];

export interface CatClip {
  readonly id: string;
  /** 同一闲置的不同变体共用一个去重键。 */
  readonly key: string;
  readonly family: CatFamily;
  readonly weight: number;
  readonly calm: boolean;
  /** 不含出发的基准帧，末尾回到基准帧。 */
  readonly steps: readonly CatStep[];
}

export interface CatPlace {
  readonly anchor: readonly [x: number, y: number];
  readonly pxPerUnit: number;
  readonly base: readonly [x: number, y: number];
  readonly size: number;
}

export interface CatSheetSpec {
  readonly width: number;
  readonly height: number;
  readonly cell: number;
  readonly cols: number;
  readonly frames: number;
  readonly places: Readonly<Record<CatZone, CatPlace>>;
}

export interface CatZoneMoves {
  readonly rest: number;
  readonly gapMs: readonly [min: number, max: number];
  readonly idle: readonly CatClip[];
  readonly touch: readonly CatClip[];
  readonly egg: CatClip | null;
}

export interface CatMoves {
  readonly breathMs: number;
  readonly zones: Readonly<Record<CatZone, CatZoneMoves>>;
  /** 回基准前的过渡帧。空数组可直回，非基准帧缺项表示锁定。 */
  readonly recover: Readonly<Record<number, readonly number[] | undefined>>;
}

export interface CatState {
  readonly phase: CatPhase;
  readonly zone: CatZone;
  readonly target: CatZone;
  readonly alpha: number;
  readonly clip: CatClip | null;
  /** 队首是当前帧及剩余毫秒数，空队列显示所在位置的基准帧。 */
  readonly queue: readonly CatStep[];
  readonly run: number;
  readonly cutting: boolean;
  readonly next: 'touch' | 'egg' | null;
  readonly clockMs: number;
  readonly restMs: number;
  readonly gapMs: number;
  readonly breathMs: number;
  readonly breathGain: number;
  readonly turn: number;
  readonly taps: readonly number[];
  readonly hoverAtMs: number;
  readonly lastIdle: string | null;
  readonly avoid: CatFamily | null;
  readonly calm: boolean;
  readonly seed: number;
}

export interface CatFrameSample {
  readonly frame: number;
  readonly zone: CatZone;
  readonly alpha: number;
  readonly scaleY: number;
}

export const CAT_SEED = 1717;

function roll(seed: number) {
  return (Math.imul(seed, 1664525) + 1013904223) >>> 0;
}

const stopped = { clip: null, queue: [], cutting: false, next: null } as const;
const resetBreath = { breathMs: 0, breathGain: 0 };
const resetZone = { ...stopped, ...resetBreath, taps: [], lastIdle: null, avoid: null } as const;

function rest(state: CatState, moves: CatMoves): CatState {
  const seed = roll(state.seed);
  const [min, max] = moves.zones[state.zone].gapMs;
  return {
    ...state, ...stopped, ...resetBreath, phase: 'rest', alpha: 1, restMs: 0,
    seed, gapMs: min + (max - min) * (seed / 2 ** 32),
  };
}

export function createCatState(moves: CatMoves, init: {
  readonly zone: CatZone;
  readonly calm?: boolean;
  readonly seed?: number;
}): CatState {
  return rest({
    ...resetZone, zone: init.zone, target: init.zone, phase: 'rest', alpha: 1,
    run: 0, clockMs: 0, restMs: 0, gapMs: 0, turn: 0, hoverAtMs: 0,
    calm: init.calm ?? false, seed: init.seed ?? CAT_SEED,
  }, moves);
}

function play(state: CatState, phase: 'idle' | 'touch', clip: CatClip): CatState {
  return { ...state, phase, clip, queue: clip.steps, run: state.run + 1, cutting: false, next: null };
}

function available(pool: readonly CatClip[], calm: boolean) {
  return calm ? pool.filter(clip => clip.calm) : pool;
}

function idle(state: CatState, moves: CatMoves): CatState {
  const pool = available(moves.zones[state.zone].idle, state.calm);
  const fresh = pool.filter(c => c.key !== state.lastIdle && c.family !== state.avoid);
  const choices = fresh.length ? fresh : pool;
  const seed = roll(state.seed);
  let pick = seed / 2 ** 32 * choices.reduce((sum, c) => sum + c.weight, 0);
  const clip = choices.find(c => (pick -= c.weight) < 0)!;
  return play({ ...state, seed, lastIdle: clip.key, avoid: null }, 'idle', clip);
}

function interact(state: CatState, moves: CatMoves, egg: boolean): CatState {
  const zone = moves.zones[state.zone];
  if (egg && zone.egg) return play(state, 'touch', zone.egg);
  const list = available(zone.touch, state.calm);
  const clip = list[state.turn % list.length];
  return play(list.length > 1 ? { ...state, turn: state.turn + 1 } : state, 'touch', clip);
}

function finish(state: CatState, moves: CatMoves): CatState {
  if (state.phase === 'touch') {
    state = { ...state, avoid: state.clip!.family, hoverAtMs: state.clockMs + 6000 };
  }
  if (state.zone !== state.target) return { ...state, ...stopped, phase: 'move' };
  return state.next ? interact(state, moves, state.next === 'egg') : rest(state, moves);
}

/** 只重排闲置动作；锁定帧必须放完，且不能跳过它紧接的那一帧。 */
function cut(state: CatState, moves: CatMoves): CatState {
  if (state.phase !== 'idle' || state.cutting) return state;
  const base = moves.zones[state.zone].rest;
  const queue: CatStep[] = [];
  for (const [i, step] of state.queue.entries()) {
    const [frame, ms] = step;
    if (frame === base) break;
    const path = moves.recover[frame];
    if (!path) {
      queue.push(step);
      continue;
    }
    if (i > 0) queue.push([frame, 40]);
    else if (state.queue.length === 2) queue.push([frame, Math.min(ms, 80)]);
    for (const f of path) queue.push([f, 40]);
    queue.push([base, 40]);
    break;
  }
  return queue.length ? { ...state, queue, cutting: true } : finish(state, moves);
}

export function triggerCatTouch(state: CatState, moves: CatMoves, kind: CatTouchKind): CatState {
  const { phase, zone, clockMs } = state;
  const egg = moves.zones[zone].egg;
  if (phase === 'move' || zone !== state.target || state.next === 'egg' || (egg && state.clip === egg)) return state;
  if (kind === 'hover') {
    return phase === 'rest' && clockMs >= state.hoverAtMs ? interact(state, moves, false) : state;
  }
  let triple = false;
  if (egg && !state.calm) {
    const taps = state.taps.filter(at => clockMs - at <= 2500);
    triple = taps.length >= 2;
    state = { ...state, taps: triple ? [] : [...taps, clockMs] };
  }
  if (phase === 'rest') return interact(state, moves, triple);
  if (phase === 'touch') return triple ? { ...state, next: 'egg' } : state;
  return cut({ ...state, next: triple ? 'egg' : 'touch' }, moves);
}

export function requestCatZone(state: CatState, moves: CatMoves, zone: CatZone): CatState {
  return zone === state.target ? state : cut({ ...state, target: zone }, moves);
}

export function settleCatZone(state: CatState, moves: CatMoves, zone: CatZone): CatState {
  if (state.zone !== zone) return rest({ ...state, ...resetZone, zone, target: zone }, moves);
  if (state.phase === 'move') return rest({ ...state, target: zone }, moves);
  return state.target === zone ? state : { ...state, target: zone };
}

export function setCatCalm(state: CatState, moves: CatMoves, calm: boolean): CatState {
  if (calm === state.calm) return state;
  return calm ? rest({ ...state, calm, taps: [], avoid: null }, moves) : { ...state, calm };
}

/** 按帧、片段和淡变的边界分段计时，余量交给下一段，冷却也从真实结束时刻算起。 */
export function stepCatState(state: CatState, moves: CatMoves, dtMs: number): CatState {
  if (!Number.isFinite(dtMs) || dtMs <= 0) return state;
  let left = Math.min(50, dtMs);
  while (left > 0) {
    const away = state.zone !== state.target;
    if (state.phase === 'rest' && away) state = { ...state, phase: 'move' };
    const { phase, queue, alpha, restMs, gapMs } = state;
    const duration = phase === 'rest' ? gapMs - restMs
      : phase === 'move' ? (away ? alpha : 1 - alpha) * 700 : queue[0][1];
    // alpha ↔ 毫秒换算的浮点尾数既不能多等一帧，也不能误入下一段。
    const dt = Math.abs(left - duration) < 1e-9 ? left : Math.min(left, duration);
    left -= dt;
    const gain = state.breathGain + (phase === 'rest' ? dt / 600 : -dt / 120);
    state = {
      ...state, clockMs: state.clockMs + dt, breathMs: state.breathMs + dt,
      breathGain: state.calm ? 0 : Math.max(0, Math.min(1, gain)),
    };
    const done = duration - dt < 1e-9;
    if (phase === 'rest') {
      state = { ...state, restMs: restMs + dt };
      if (done) state = idle(state, moves);
    } else if (phase === 'move') {
      if (!done) state = { ...state, alpha: alpha + (away ? -dt : dt) / 700 };
      else if (away) state = { ...state, ...resetZone, zone: state.target, alpha: 0 };
      else state = rest(state, moves);
    } else {
      const tail = queue.slice(1);
      if (!done) tail.unshift([queue[0][0], duration - dt]);
      state = tail.length ? { ...state, queue: tail } : finish(state, moves);
    }
  }
  return state;
}

export function sampleCatFrame(state: CatState, moves: CatMoves): CatFrameSample {
  const { zone, alpha, breathGain, breathMs } = state;
  const frame = state.queue[0]?.[0] ?? moves.zones[zone].rest;
  return { frame, zone, alpha, scaleY: 1 + 0.005 * breathGain * Math.sin(2 * Math.PI * breathMs / moves.breathMs) };
}

/** 源矩形与相对脚底的目标矩形；场景中的 size 由绘制端统一乘。 */
export function catBlit(sheet: CatSheetSpec, zone: CatZone, frame: number): readonly [
  sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number,
] {
  const { cell, cols } = sheet;
  const { anchor: [x, y], pxPerUnit: s } = sheet.places[zone];
  return [(frame % cols) * cell, Math.floor(frame / cols) * cell, cell, cell, -x / s, -y / s, cell / s, cell / s];
}
