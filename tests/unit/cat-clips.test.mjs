import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CAT_SEED, catBlit, createCatState, requestCatZone, sampleCatFrame, setCatCalm,
  settleCatZone, stepCatState, triggerCatTouch,
} from '../../src/config/cat-clips.ts';
import { SUMMER_CAT_MOVES as summer, SUMMER_CAT_SHEET, hitSummerCat } from '../../src/config/cat-summer.ts';
import {
  WINTER_CAT_MOVES as winter, WINTER_CAT_SHEET, WINTER_MAT, hitWinterCat,
  SNOW_CRUMB_SEC, sampleSnowCrumbs, trackSnowCrumbs,
} from '../../src/config/cat-winter.ts';
import { MEADOW_ASSET_BUDGETS, WINTER_ASSET_BUDGETS } from '../../src/config/meadow-scene.ts';

// 独立抄录验收表：按草坡闲置、互动、彩蛋、屋顶闲置、互动排序。
const expected = [
  ['idle_tail', 'tail', 40, true, 825, '24:55 1:55 25:55 2:190 25:55 1:55 26:55 3:140 24:55 0:110'],
  ['idle_ear_l', 'ear', 10, true, 200, '4:110 0:90', 'idle_ear'],
  ['idle_ear_r', 'ear', 10, true, 200, '5:110 0:90', 'idle_ear'],
  ['idle_sky', 'head', 15, true, 1560, '28:55 9:65 29:55 10:1100 29:55 9:65 28:55 0:110'],
  ['idle_groom', 'groom', 13, false, 1145, '30:55 11:75 31:55 12:125 32:55 13:125 32:55 12:125 32:55 13:125 31:55 11:75 30:55 0:110'],
  ['idle_yawn', 'yawn', 7, false, 930, '33:55 14:95 15:460 16:200 0:120'],
  ['idle_peek', 'head', 5, false, 980, '22:850 0:130'],
  ['touch_glance', 'head', 0, true, 1480, '6:100 7:340 27:55 8:380 27:55 7:360 6:100 0:90'],
  ['touch_tilt', 'ear', 0, true, 955, '23:100 0:65 21:680 0:110'],
  ['touch_yawn', 'yawn', 0, false, 2045, '33:55 14:90 15:460 16:190 0:110 6:95 7:300 27:55 8:300 27:55 7:150 6:95 0:90'],
  ['roof_tail', 'tail', 50, true, 1280, '34:80 18:300 34:80 17:220 34:80 18:300 34:80 17:140'],
  ['roof_star', 'head', 30, true, 1660, '35:65 19:1400 35:65 17:130'],
  ['roof_ear', 'ear', 20, true, 220, '20:120 17:100'],
  ['roof_touch', 'ear', 0, true, 1560, '20:120 35:65 19:1200 35:65 17:110'],
  ['winter_doze', 'eye', 35, true, 2495, '1:90 2:2200 1:95 0:110'],
  ['winter_shake', 'shake', 22, false, 915, '3:95 16:50 4:100 16:50 3:85 16:50 4:100 5:220 17:55 0:110'],
  ['winter_window', 'head', 20, true, 1830, '7:110 6:1500 7:110 0:110'],
  ['winter_yawn', 'yawn', 15, false, 2135, '1:95 9:440 10:240 11:1150 1:100 0:110'],
  ['winter_blink', 'eye', 8, true, 405, '1:80 2:160 1:80 0:85'],
  ['winter_touch_a', 'head', 0, true, 1265, '7:320 18:55 8:440 18:55 7:300 0:95'],
  ['winter_touch_b', 'shake', 0, false, 1005, '3:90 16:50 4:110 5:220 7:440 0:95'],
  ['winter_touch_yawn', 'yawn', 0, false, 1635, '1:85 9:440 10:240 11:680 1:95 0:95'],
  ['winter_roof_tail', 'tail', 50, true, 1280, '19:80 13:300 19:80 12:220 19:80 13:300 19:80 12:140'],
  ['winter_roof_star', 'head', 30, true, 1760, '20:65 14:1500 20:65 12:130'],
  ['winter_roof_ear', 'ear', 20, true, 220, '15:120 12:100'],
  ['winter_roof_touch', 'ear', 0, true, 1560, '15:120 20:65 14:1200 20:65 12:110'],
];

// 有向边包含出发、正常播放和提前回正；不能从被测动作推导。
const seasons = [
  {
    moves: summer, sheet: SUMMER_CAT_SHEET, budget: MEADOW_ASSET_BUDGETS.catSummer,
    roof: [17, 18, 19, 20, 34, 35], locks: { 15: 540 },
    edges: {
      0: [24, 4, 5, 28, 30, 33, 22, 6, 23, 21], 1: [25, 26, 0], 2: [25], 3: [24, 0],
      4: [0], 5: [0], 6: [7, 0], 7: [27, 6], 8: [27, 7], 9: [29, 28, 0], 10: [29, 9],
      11: [31, 30, 0], 12: [32, 11], 13: [32, 31, 11], 14: [15, 0], 15: [16], 16: [0],
      17: [34, 35, 20], 18: [34, 17], 19: [35, 17], 20: [17, 35], 21: [0], 22: [0], 23: [0],
      24: [1, 0], 25: [2, 1], 26: [3, 1], 27: [8, 7], 28: [9, 0], 29: [10, 9], 30: [11, 0],
      31: [12, 11], 32: [13, 12], 33: [14, 0], 34: [18, 17], 35: [19, 17],
    },
  },
  {
    moves: winter, sheet: WINTER_CAT_SHEET, budget: WINTER_ASSET_BUDGETS.catWinter,
    roof: [12, 13, 14, 15, 19, 20], locks: { 4: 220, 9: 560 },
    edges: {
      0: [1, 3, 7], 1: [2, 9, 0], 2: [1], 3: [16, 0], 4: [16, 5], 5: [17, 7, 0],
      6: [7], 7: [6, 18, 0], 8: [18, 7], 9: [10], 10: [11, 1], 11: [1],
      12: [19, 20, 15], 13: [19, 12], 14: [20, 12], 15: [12, 20], 16: [4, 3],
      17: [0], 18: [8, 7], 19: [13, 12], 20: [14, 12],
    },
  },
];

const zones = seasons.flatMap(season => ['lawn', 'roof'].map(zone => ({
  ...season, zone, pool: season.moves.zones[zone],
})));
const actions = zones.flatMap(z => [...z.pool.idle, ...z.pool.touch, z.pool.egg].filter(Boolean)
  .map(clip => ({ ...z, clip })));
const idles = actions.filter(({ pool, clip }) => pool.idle.includes(clip));
const duration = steps => steps.reduce((total, [, ms]) => total + ms, 0);
const tap = (s, moves) => triggerCatTouch(s, moves, 'tap');
const hover = (s, moves) => triggerCatTouch(s, moves, 'hover');
const other = zone => zone === 'lawn' ? 'roof' : 'lawn';
const frame = (s, moves) => sampleCatFrame(s, moves).frame;
const roll = seed => (Math.imul(seed, 1664525) + 1013904223) >>> 0;

function advance(s, moves, ms) {
  for (; ms > 0; ms -= 50) s = stepCatState(s, moves, ms);
  return s;
}

// 从一个指定片段的首毫秒开始，避免测试依赖随机抽到哪一条。
function start({ moves, zone, clip }) {
  return {
    ...createCatState(moves, { zone }), phase: clip.weight ? 'idle' : 'touch', run: 1,
    clip, queue: clip.steps, lastIdle: clip.weight ? clip.key : null,
  };
}

function legal(edges, frames) {
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1], b = frames[i];
    assert.ok(edges[a]?.includes(b), `非法边 ${a} → ${b}`);
  }
}

test('26 条丝滑动作：顺序、去重键、族、权重、减少动态、帧序和总时长', () => {
  assert.equal(actions.length, 26);
  assert.equal(new Set(actions.map(a => a.clip.id)).size, 26);
  assert.deepEqual(zones.map(({ pool }) => [pool.idle.length, pool.touch.length, !!pool.egg]),
    [[7, 2, true], [3, 1, false], [5, 2, true], [3, 1, false]]);
  assert.deepEqual(zones.map(z => z.pool.rest), [0, 17, 0, 12]);
  assert.deepEqual([summer.breathMs, winter.breathMs], [4800, 5200]);
  for (const { pool, zone } of zones) {
    assert.equal(pool.idle.reduce((sum, c) => sum + c.weight, 0), 100);
    assert.deepEqual(pool.gapMs, zone === 'lawn' ? [5000, 11000] : [8000, 16000]);
  }
  for (const [i, { clip, pool, zone, roof, sheet, edges }] of actions.entries()) {
    const [id, family, weight, calm, total, sequence, key = id] = expected[i];
    const steps = sequence.split(' ').map(pair => pair.split(':').map(Number));
    assert.deepEqual(clip, { id, key, family, weight, calm, steps }, id);
    assert.equal(duration(clip.steps), total, id);
    assert.equal(clip.steps.at(-1)[0], pool.rest);
    for (const [f] of clip.steps) {
      assert.ok(f >= 0 && f < sheet.frames);
      assert.equal(roof.includes(f), zone === 'roof', id);
    }
    legal(edges, [pool.rest, ...clip.steps.map(([f]) => f)]);
  }
});

test('两季回正表只缺基准帧和锁定帧，每条路径有合法的有向边', () => {
  for (const { moves, sheet, roof, locks, edges } of seasons) {
    const paths = moves === summer ? {
      25: [1], 26: [1], 7: [6], 29: [9], 10: [9], 31: [11], 12: [11], 13: [11],
      2: [25, 1], 27: [7, 6], 8: [7, 6], 32: [12, 11],
    } : { 2: [1], 6: [7], 8: [7], 10: [1], 11: [1], 16: [3], 18: [7] };
    for (let f = 0; f < sheet.frames; f++) {
      const base = roof.includes(f) ? roof[0] : 0;
      if (f === base || locks[f]) continue;
      paths[f] ??= [];
      legal(edges, [f, ...paths[f], base]);
    }
    assert.deepEqual(moves.recover, paths);
  }
});

test('图集、预算、毛垫和锚点一致，所有帧在图内且互不重叠', () => {
  assert.deepEqual(WINTER_MAT, { src: [0, 484, 256, 56], dest: [-39, -11, 78, 18] });
  for (const { moves, sheet, budget, roof } of seasons) {
    const cold = moves === winter;
    const { width, height, cell, cols, frames } = sheet;
    assert.deepEqual([width, height, cell, cols, frames], cold ? [1120, 544, 160, 7, 21] : [864, 864, 144, 6, 36]);
    assert.deepEqual(budget, {
      filename: cold ? 'cat-winter-sheet.webp' : 'cat-summer-sheet.webp', width, height,
      maxBytes: (cold ? 120 : 112) * 1024, alpha: true,
    });
    assert.deepEqual(sheet.places.lawn, {
      anchor: cold ? [80, 144] : [42, 129], base: [822, 560], pxPerUnit: cold ? 2.3 : 1.8, size: 1,
    });
    assert.deepEqual(sheet.places.roof, {
      anchor: cold ? [78, 108] : [54, 90], base: [1008, cold ? 334 : 338], pxPerUnit: cold ? 2 : 1.3125, size: cold ? 1 : 0.72,
    });
    const rects = Array.from({ length: frames }, (_, f) => catBlit(sheet, roof.includes(f) ? 'roof' : 'lawn', f).slice(0, 4));
    if (cold) rects.push(WINTER_MAT.src);
    for (const [i, [x, y, w, h]] of rects.entries()) {
      if (i < frames) assert.deepEqual([x, y, w, h], [(i % cols) * cell, Math.floor(i / cols) * cell, cell, cell]);
      assert.ok(x >= 0 && y >= 0 && x + w <= width && y + h <= height);
      for (const [a, b, c, d] of rects.slice(i + 1)) assert.ok(x + w <= a || a + c <= x || y + h <= b || b + d <= y);
    }
  }
  for (const [sheet, zone, f, x, y, side, ax, ay, scale] of [
    [SUMMER_CAT_SHEET, 'lawn', 0, 0, 0, 144, 42, 129, 1.8],
    [SUMMER_CAT_SHEET, 'roof', 17, 720, 288, 144, 54, 90, 1.3125],
    [SUMMER_CAT_SHEET, 'lawn', 23, 720, 432, 144, 42, 129, 1.8],
    [WINTER_CAT_SHEET, 'lawn', 0, 0, 0, 160, 80, 144, 2.3],
    [WINTER_CAT_SHEET, 'roof', 12, 800, 160, 160, 78, 108, 2],
    [WINTER_CAT_SHEET, 'roof', 15, 160, 320, 160, 78, 108, 2],
  ]) {
    assert.deepEqual(catBlit(sheet, zone, f), [x, y, side, side, -ax / scale, -ay / scale, side / scale, side / scale]);
  }
});

test('逐毫秒打断 18 条闲置：只走合法回正路径，限时切入首个互动帧', t => {
  assert.equal(idles.length, 18);
  for (const season of seasons) {
    const peaks = { normal: 0 };
    for (const action of idles.filter(a => a.moves === season.moves)) {
      const { moves, pool, clip, edges, locks } = action;
      let s = start(action);
      const total = duration(clip.steps);
      for (let ms = 0; ms < total; ms++) {
        const f = frame(s, moves);
        const cut = tap(s, moves);
        const path = cut.cutting ? cut.queue : [];
        const wait = duration(path);
        const key = locks[f] ? f : 'normal';
        peaks[key] = Math.max(peaks[key] ?? 0, wait);
        assert.ok(wait <= (locks[f] ?? 120), `${clip.id} @${ms}: ${wait}`);
        if (f === pool.rest) assert.equal(wait, 0);
        if (locks[f]) assert.deepEqual(path[0], s.queue[0]);
        const frames = path.map(([n]) => n);
        if (frames[0] !== f) frames.unshift(f);
        legal(edges, [...frames, pool.touch[0].steps[0][0]]);
        const before = wait ? advance(cut, moves, wait - 1) : cut;
        if (wait) assert.equal(before.phase, 'idle');
        const after = wait ? stepCatState(before, moves, 1) : cut;
        assert.equal(after.clip, pool.touch[0]);
        assert.equal(after.phase, 'touch');
        assert.equal(frame(after, moves), pool.touch[0].steps[0][0]);
        assert.equal(after.turn, pool.touch.length > 1 ? 1 : 0);
        s = stepCatState(s, moves, 1);
      }
      assert.equal(s.phase, 'rest');
    }
    t.diagnostic(`${season.moves === summer ? '夏' : '冬'}最长等待 ms: ${JSON.stringify(peaks)}`);
    assert.deepEqual(peaks, { ...season.locks, normal: 120 });
  }
});

test('默认种子首个间隔与 LCG 一致，白天超过 10 秒，夜晚超过 15 秒', t => {
  assert.equal(CAT_SEED, 1717);
  for (const { moves, zone, pool } of zones) {
    const s = createCatState(moves, { zone });
    const [min, max] = pool.gapMs;
    assert.equal(s.seed, roll(1717));
    assert.equal(s.gapMs, min + (max - min) * s.seed / 2 ** 32);
    assert.ok(s.gapMs > (zone === 'roof' ? 15000 : 10000));
    if (moves === summer) t.diagnostic(`${zone}: ${s.gapMs / 1000} s`);
    const before = advance(s, moves, s.gapMs - 1);
    assert.equal(before.phase, 'rest');
    assert.equal(stepCatState(before, moves, 1).phase, 'idle');
  }
});

test('夏冬昼夜 × 减少动态 × 多种子各一小时：候选非空、权重、去重、避族和间隔', () => {
  for (const { moves, zone, pool, roof } of zones) {
    for (const calm of [false, true]) for (const seed of [0, 1717, 0xffffffff]) {
      let s = createCatState(moves, { zone, calm, seed });
      let last = null, avoid = null, count = 0, touches = 0;
      for (let time = 0; time < 3600000; time += 50) {
        if (time % 23000 === 0 && s.phase === 'rest') {
          s = tap(s, moves);
          avoid = s.clip.family;
          touches++;
        }
        const prev = s;
        s = stepCatState(prev, moves, 50);
        assert.equal(roof.includes(frame(s, moves)), zone === 'roof');
        if (calm && s.clip) assert.ok(s.clip.calm);
        if (s.phase === 'rest' && prev.phase !== 'rest') {
          assert.equal(s.seed, roll(prev.seed));
          assert.ok(s.gapMs >= pool.gapMs[0] && s.gapMs <= pool.gapMs[1]);
        } else if (s.phase === 'idle' && prev.phase === 'rest') {
          const choices = pool.idle.filter(c => (!calm || c.calm) && c.key !== last && c.family !== avoid);
          assert.ok(choices.length);
          assert.equal(s.seed, roll(prev.seed));
          let pick = s.seed / 2 ** 32 * choices.reduce((n, c) => n + c.weight, 0);
          assert.equal(s.clip, choices.find(c => (pick -= c.weight) < 0));
          assert.notEqual(s.clip.key, last);
          assert.notEqual(s.clip.family, avoid);
          assert.equal(s.avoid, null);
          assert.ok(prev.restMs < prev.gapMs && prev.gapMs <= prev.restMs + 50);
          last = s.clip.key;
          avoid = null;
          count++;
        } else assert.equal(s.seed, prev.seed);
      }
      assert.ok(count > 100 && touches > 50);
    }
  }
});

test('暂停不走时，重复请求不改引用；步长上限 50 ms，不修改传入状态', () => {
  for (const { moves, zone } of zones) {
    const base = createCatState(moves, { zone });
    const idle = advance(base, moves, base.gapMs);
    const touch = tap(base, moves);
    const move = stepCatState(requestCatZone(base, moves, other(zone)), moves, 20);
    for (const s of [base, idle, tap(idle, moves), touch, move]) {
      const snapshot = structuredClone(s);
      for (const dt of [0, -1, NaN, Infinity, -Infinity]) assert.equal(stepCatState(s, moves, dt), s);
      assert.deepEqual(stepCatState(s, moves, 999), stepCatState(s, moves, 50));
      assert.equal(requestCatZone(s, moves, s.target), s);
      assert.equal(setCatCalm(s, moves, false), s);
      if (s.phase !== 'move') assert.equal(settleCatZone(s, moves, zone), s);
      assert.deepEqual(s, snapshot);
    }
    const pending = requestCatZone(touch, moves, other(zone));
    assert.deepEqual(settleCatZone(pending, moves, zone), touch);
  }
});

test('三连点的 2500/2501 ms 边界；互动、静帧、回正中预约与彩蛋防重入', () => {
  for (const moves of [summer, winter]) {
    const base = createCatState(moves, { zone: 'lawn' });
    const { touch, egg } = moves.zones.lawn;
    const first = tap(base, moves);
    const two = tap(advance(first, moves, 300), moves);
    assert.equal(two.clip, touch[0]);
    assert.equal(two.next, null);
    const queued = tap(two, moves);
    assert.equal(queued.next, 'egg');
    assert.deepEqual(queued.taps, []);
    assert.equal(tap(queued, moves), queued);
    assert.equal(hover(queued, moves), queued);
    const playing = advance(queued, moves, duration(queued.queue));
    assert.equal(playing.clip, egg);
    assert.equal(playing.turn, 1);
    assert.equal(tap(playing, moves), playing);
    assert.equal(hover(playing, moves), playing);
    const done = advance(playing, moves, duration(egg.steps));
    assert.equal(done.avoid, 'yawn');
    assert.equal(tap(done, moves).clip, touch[1]);
    const atLimit = advance(two, moves, 2200);
    assert.equal(atLimit.phase, 'rest');
    assert.equal(tap(atLimit, moves).clip, egg);
    const late = tap(stepCatState(atLimit, moves, 1), moves);
    assert.equal(late.clip, touch[1]);
    assert.deepEqual(late.taps, [300, 2501]);
    assert.equal(tap(late, moves).next, 'egg');

    const yawn = idles.find(a => a.moves === moves && a.clip.family === 'yawn');
    const cutting = tap(advance(start(yawn), moves, 200), moves);
    assert.ok(cutting.cutting);
    assert.equal(cutting.next, 'touch');
    assert.equal(cutting.turn, 0);
    const triple = tap(tap(cutting, moves), moves);
    assert.equal(triple.queue, cutting.queue);
    assert.equal(triple.next, 'egg');
    const special = advance(triple, moves, duration(triple.queue));
    assert.equal(special.clip, egg);
    assert.equal(special.turn, 0);
    assert.equal(frame(special, moves), egg.steps[0][0]);
    const moving = advance(requestCatZone(triple, moves, 'roof'), moves, duration(triple.queue));
    assert.equal(moving.phase, 'move');
    assert.equal(moving.next, null);
  }
});

test('夜间和减少动态不计数；切入减少动态立即清空挂起互动，退出只改标志', () => {
  for (const { moves, zone, pool } of zones) {
    const base = createCatState(moves, { zone });
    const active = tap(tap(tap(base, moves), moves), moves);
    const calm = setCatCalm(active, moves, true);
    assert.equal(calm.phase, 'rest');
    assert.equal(calm.next, null);
    assert.equal(calm.turn, active.turn);
    assert.equal(calm.avoid, null);
    assert.deepEqual(calm.taps, []);
    assert.equal(frame(calm, moves), pool.rest);
    assert.equal(setCatCalm(calm, moves, true), calm);
    const touch = tap(calm, moves);
    assert.deepEqual(setCatCalm(touch, moves, false), { ...touch, calm: false });
    for (let s of zone === 'roof' ? [base, calm] : [calm]) {
      const options = pool.touch.filter(c => !s.calm || c.calm);
      const initialTurn = s.turn;
      for (let i = 0; i < 4; i++) {
        s = tap(tap(tap(s, moves), moves), moves);
        assert.equal(s.clip, options[(initialTurn + i) % options.length]);
        assert.equal(s.next, null);
        assert.deepEqual(s.taps, []);
        assert.equal(s.turn, initialTurn + (options.length === 1 ? 0 : i + 1));
        s = advance(s, moves, duration(s.queue));
      }
    }
  }
});

test('点击和悬停共用轮换；悬停仅静止时有效，冷却从互动结束后算足 6000 ms', () => {
  for (const { moves, zone, pool } of zones) {
    // 选第二次间隔超过 6 秒的种子，避免冷却边界落在闲置动作中。
    const base = createCatState(moves, { zone, seed: 0 });
    const first = hover(base, moves);
    assert.deepEqual(first.taps, []);
    assert.equal(first.clip, pool.touch[0]);
    assert.equal(hover(first, moves), first);
    const end = duration(first.queue);
    const done = advance(first, moves, end + 13);
    assert.equal(done.hoverAtMs, end + 6000);
    assert.equal(done.avoid, first.clip.family);
    const second = pool.touch[1] ?? pool.touch[0];
    assert.equal(tap(done, moves).clip, second);
    assert.equal(tap(advance(tap(base, moves), moves, end), moves).clip, second);
    const early = advance(done, moves, 5999 - 13);
    assert.equal(early.phase, 'rest');
    assert.equal(hover(early, moves), early);
    assert.equal(hover(stepCatState(early, moves, 1), moves).clip, second);
    const idle = advance(base, moves, base.gapMs);
    assert.equal(hover(idle, moves), idle);
    assert.equal(idle.turn, 0);
    assert.equal(tap(advance(idle, moves, duration(idle.queue)), moves).clip, pool.touch[0]);
  }
});

test('换位让互动播完，淡出和淡入各 700 ms，只在透明时换区；中途折返与直接到位', () => {
  for (const { moves, zone, pool } of zones) {
    const target = other(zone);
    const base = createCatState(moves, { zone });
    const touch = tap(base, moves);
    const pending = requestCatZone(touch, moves, target);
    assert.equal(tap(pending, moves), pending);
    assert.equal(hover(pending, moves), pending);
    const before = advance(pending, moves, duration(touch.queue) - 1);
    assert.equal(before.phase, 'touch');
    assert.equal(before.alpha, 1);
    const out = stepCatState(before, moves, 1);
    assert.equal(out.phase, 'move');
    assert.equal(out.avoid, touch.clip.family);
    const half = advance(out, moves, 350);
    assert.ok(Math.abs(half.alpha - 0.5) < 1e-9);
    const back = requestCatZone(half, moves, zone);
    const returned = advance(back, moves, 350);
    assert.equal(returned.zone, zone);
    assert.equal(returned.phase, 'rest');
    assert.equal(returned.alpha, 1);
    assert.deepEqual(returned.taps, touch.taps);
    let s = out;
    for (let ms = 0; ms < 1400; ms++) {
      assert.equal(s.phase, 'move');
      assert.equal(s.zone, ms < 700 ? zone : target);
      assert.equal(frame(s, moves), moves.zones[s.zone].rest);
      assert.ok(Math.abs(s.alpha - Math.abs(ms - 700) / 700) < 1e-9);
      assert.equal(tap(s, moves), s);
      assert.equal(hover(s, moves), s);
      if (ms === 700) {
        assert.equal(s.alpha, 0);
        assert.deepEqual(s.taps, []);
        assert.equal(s.avoid, null);
        assert.equal(s.lastIdle, null);
        assert.equal(s.breathGain, 0);
      }
      s = stepCatState(s, moves, 1);
    }
    assert.equal(s.phase, 'rest');
    assert.equal(s.alpha, 1);
    const idle = advance(base, moves, base.gapMs);
    const cut = requestCatZone(idle, moves, target);
    assert.deepEqual(cut.queue, tap(idle, moves).queue);
    assert.equal(advance(cut, moves, duration(cut.queue)).phase, 'move');
    for (const state of [base, idle, cut, pending, half, back, advance(out, moves, 810)]) {
      for (const dest of ['lawn', 'roof']) {
        const settled = settleCatZone(state, moves, dest);
        assert.equal(settled.zone, dest);
        assert.equal(settled.target, dest);
        assert.equal(settled.alpha, 1);
        if (dest !== state.zone || state.phase === 'move') {
          assert.equal(settled.phase, 'rest');
          assert.equal(frame(settled, moves), moves.zones[dest].rest);
          assert.equal(settled.next, null);
          if (dest !== state.zone) assert.deepEqual(settled.taps, []);
        } else assert.equal(settled.clip, state.clip);
      }
    }
    assert.equal(frame(half, moves), pool.rest);
  }
});

test('混合操作下昼夜帧隔离，淡变只显示基准帧', () => {
  for (const { moves, zone, roof } of zones) {
    let s = createCatState(moves, { zone });
    for (let i = 1; i <= 12000; i++) {
      if (i % 103 === 0) s = requestCatZone(s, moves, other(s.target));
      if (i % 167 === 0) s = settleCatZone(s, moves, s.target);
      if (i % 211 === 0) s = setCatCalm(s, moves, !s.calm);
      if (i % 59 === 0) s = hover(s, moves);
      if (i % 71 < 3) s = tap(s, moves);
      s = stepCatState(s, moves, 33);
      const sample = sampleCatFrame(s, moves);
      assert.equal(sample.zone, s.zone);
      assert.equal(roof.includes(sample.frame), s.zone === 'roof');
      if (s.phase === 'move') assert.equal(sample.frame, moves.zones[s.zone].rest);
      assert.ok(sample.alpha >= 0 && sample.alpha <= 1);
    }
  }
});

test('26 条动作在 16.7、33 和 50 ms 下帧时长守恒，跨片段余量不丢失', () => {
  for (const action of actions) for (const dt of [16.7, 33, 50]) {
    const { moves, clip } = action;
    let s = start(action), elapsed = 0;
    const total = duration(clip.steps);
    while (s.clip && elapsed <= total + dt) {
      assert.ok(Math.abs(duration(s.queue) + elapsed - total) < 1e-8, clip.id);
      s = stepCatState(s, moves, dt);
      elapsed += dt;
    }
    assert.equal(s.phase, 'rest');
    assert.ok(elapsed >= total - 1e-8 && elapsed - total <= dt);
    assert.ok(Math.abs(s.restMs - (elapsed - total)) < 1e-8);
    assert.ok(Math.abs(s.clockMs - elapsed) < 1e-8);
  }
  const queued = tap(tap(tap(createCatState(summer, { zone: 'lawn' }), summer), summer), summer);
  const s = advance(queued, summer, 1500);
  assert.equal(s.clip, summer.zones.lawn.egg);
  assert.deepEqual(s.queue[0], [33, 35]);
  assert.equal(s.hoverAtMs, 7480);
});

test('呼吸以脚底为轴连续变化，600 ms 升满、120 ms 退尽，减少动态时不缩放', () => {
  for (const { moves, zone } of zones) for (const calm of [true, false]) {
    let s = createCatState(moves, { zone, calm });
    let last = 1;
    const at = moves.breathMs + moves.breathMs / 4;
    for (let ms = 0; ms <= at + 1800; ms++) {
      if (ms === at) s = tap(s, moves);
      const { scaleY } = sampleCatFrame(s, moves);
      assert.ok(scaleY >= 0.995 && scaleY <= 1.005);
      assert.ok(Math.abs(scaleY - last) < 0.000051);
      if (calm || ms === 0 || (ms >= at + 120 && s.phase === 'touch') || s.restMs === 0) assert.equal(scaleY, 1);
      if (!calm && ms <= at + 120) {
        const gain = ms <= at ? Math.min(1, ms / 600) : 1 - (ms - at) / 120;
        assert.ok(Math.abs(s.breathGain - gain) < 1e-10);
        assert.ok(Math.abs(scaleY - (1 + 0.005 * gain * Math.sin(2 * Math.PI * ms / moves.breathMs))) < 1e-12);
      }
      last = scaleY;
      s = stepCatState(s, moves, 1);
    }
  }
});

test('夏冬命中与原场景公式逐点一致，包含开闭边界与 least 0、44、60', () => {
  for (const zone of ['lawn', 'roof']) for (const least of [0, 44, 60]) {
    const roof = zone === 'roof';
    const size = roof ? 0.72 : 1;
    const boxes = [[804, 495, 846, 564], roof ? [832, 545, 852, 584] : [846, 532, 869, 565]];
    const pad = Math.max(0, (least / size - 42) / 2);
    const bx = roof ? 1008 : 822, by = roof ? 338 : 560;
    for (let dx = -70; dx <= 70; dx++) for (let dy = -90; dy <= 45; dy++) {
      const px = dx / size + 822, py = dy / size + 560;
      const hit = boxes.some(([l, t, r, b]) => px > l - pad && px < r + pad && py > t - pad && py < b + pad);
      assert.equal(hitSummerCat(zone, bx + dx, by + dy, least), hit, `${zone}/${least} ${dx},${dy}`);
      const snow = Math.abs(dx) <= Math.max(roof ? 22 : 34, least / 2)
        && (roof ? dy >= -54 && dy <= 24 : dy >= -50 && dy <= 10);
      assert.equal(hitWinterCat(zone, bx + dx, (roof ? 334 : 560) + dy, least), snow);
    }
  }
});

test('甩头两过 W04 只撒一次，打断不截断轨迹，0.9 秒消失，屋顶和减少动态清空', () => {
  assert.equal(SNOW_CRUMB_SEC, 0.9);
  const shake = start(idles.find(a => a.clip.id === 'winter_shake'));
  const first = advance(shake, winter, 145);
  const second = advance(shake, winter, 430);
  assert.equal(frame(first, winter), 4);
  assert.equal(frame(second, winter), 4);
  assert.equal(trackSnowCrumbs(null, shake, 0), null);
  const burst = trackSnowCrumbs(null, first, 2);
  assert.deepEqual(burst, { run: 1, atSec: 2 });
  assert.equal(trackSnowCrumbs(burst, second, 2.285), burst);
  assert.deepEqual(trackSnowCrumbs(burst, { ...first, run: 2 }, 4), { run: 2, atSec: 4 });
  const after = advance(tap(first, winter), winter, 240);
  assert.equal(after.phase, 'touch');
  assert.equal(trackSnowCrumbs(burst, after, 2.24), burst);
  assert.deepEqual(sampleSnowCrumbs(null, 2), []);
  assert.deepEqual(sampleSnowCrumbs(burst, 1.999), []);
  for (const a of [0, 0.25, 0.75, 0.899]) {
    const particles = sampleSnowCrumbs(burst, 2 + a);
    assert.deepEqual(sampleSnowCrumbs(burst, 2 + a), particles);
    assert.equal(particles.length, 5);
    for (const [i, { x, y, r, alpha }] of particles.entries()) {
      assert.ok(Math.abs(x - (808 + i * 7 + [-16, -9, 3, 10, 17][i] * a)) < 1e-9);
      assert.ok(Math.abs(y - (516 - [22, 30, 26, 32, 20][i] * a + 45 * a ** 2)) < 1e-9);
      assert.equal(r, [0.7, 1.1, 0.9, 1.3, 0.8][i]);
      assert.ok(Math.abs(alpha - 0.9 * Math.min(1, (0.9 - a) / 0.35)) < 1e-9);
    }
  }
  assert.deepEqual(sampleSnowCrumbs(burst, 2.9), []);
  assert.deepEqual(sampleSnowCrumbs(burst, 3), []);
  assert.equal(trackSnowCrumbs(burst, setCatCalm(first, winter, true), 2.1), null);
  assert.equal(trackSnowCrumbs(burst, settleCatZone(first, winter, 'roof'), 2.1), null);
});
