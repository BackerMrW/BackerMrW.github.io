import assert from 'node:assert/strict';
import test from 'node:test';
import { CAT_ATLAS, CAT_EVENTS, CAT_HIT, CAT_LOOP_SEC, CAT_TOUCH_SEC, sampleCatPose } from '../../src/config/cat-rig.ts';
import { MEADOW_ASSET_BUDGETS } from '../../src/config/meadow-scene.ts';

test('图集矩形都在画面内、互不重叠', () => {
  const { width, height, maxBytes } = MEADOW_ASSET_BUDGETS.catRig;
  assert.equal(maxBytes, 48 * 1024);
  const rects = [CAT_ATLAS.body, ...Object.values(CAT_ATLAS.heads), CAT_ATLAS.earL, CAT_ATLAS.earR, CAT_ATLAS.tail.src];
  for (const [i, [x, y, w, h]] of rects.entries()) {
    assert.ok(x >= 0 && y >= 0 && x + w <= width && y + h <= height);
    for (const [a, b, c, d] of rects.slice(i + 1)) assert.ok(x + w <= a || a + c <= x || y + h <= b || b + d <= y);
  }
  for (const [x0, y0, x1, y1] of CAT_HIT) assert.ok(x1 > x0 && y1 > y0);
});

test('静止时只返回呼吸和左右耳角度，未来的触碰不生效', () => {
  const rest = { breath: 0, earLDeg: 0, earRDeg: 0 };
  assert.deepEqual(Object.keys(sampleCatPose(0)).sort(), ['breath', 'earLDeg', 'earRDeg']);
  assert.deepEqual(sampleCatPose(0), rest);
  assert.deepEqual(sampleCatPose(-1), rest);
  assert.deepEqual(sampleCatPose(1, { at: 1.1, kind: 'tap' }), sampleCatPose(1, null));
});

test('抖耳表：首次 3–5 秒，之后每 12–20 秒，左右耳都有且不跨循环', () => {
  assert.equal(CAT_LOOP_SEC, 240);
  assert.ok(CAT_EVENTS[0].at >= 3 && CAT_EVENTS[0].at <= 5);
  assert.deepEqual(new Set(CAT_EVENTS.map(e => e.ear)), new Set(['L', 'R']));
  for (let i = 1; i < CAT_EVENTS.length; i++) {
    const gap = CAT_EVENTS[i].at - CAT_EVENTS[i - 1].at;
    assert.ok(gap >= 12 && gap <= 20, `gap=${gap}`);
  }
  assert.ok(CAT_EVENTS.at(-1).at + 0.42 <= CAT_LOOP_SEC);
});

const ears = ['earLDeg', 'earRDeg'];
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);
function peaks(frames, key) {
  const indices = [];
  for (let i = 1; i < frames.length - 1; i++) {
    if (frames[i][key] > frames[i - 1][key] && frames[i][key] >= frames[i + 1][key]) indices.push(i);
  }
  return indices;
}

test('60fps 跨循环：呼吸与耳角连续有界，闲置每次只有单耳一个峰', () => {
  const frames = [sampleCatPose(0)];
  for (let i = 1; i <= CAT_LOOP_SEC * 60 * 1.1; i++) {
    const t = i / 60;
    const p = sampleCatPose(t);
    if (i % 997 === 0) assert.deepEqual(sampleCatPose(t), p);
    assert.ok(p.breath >= 0 && p.breath <= 1);
    near(p.breath, (1 - Math.cos(2 * Math.PI * t / 4.8)) / 2);
    assert.ok(p.earLDeg === 0 || p.earRDeg === 0);
    for (const key of ears) {
      assert.ok(p[key] >= 0 && p[key] <= 9);
      assert.ok(Math.abs(p[key] - frames[i - 1][key]) < 2.5, `${key} t=${t}`);
    }
    frames.push(p);
  }
  for (const key of ears) {
    const expected = [];
    for (const start of [0, CAT_LOOP_SEC]) for (const { at, ear } of CAT_EVENTS) {
      const t = start + at;
      if (key !== `ear${ear}Deg` || t + 0.21 > (frames.length - 1) / 60) continue;
      expected.push(Math.round((t + 0.21) * 60));
      near(sampleCatPose(t + 0.105)[key], 3.5);
      near(sampleCatPose(t + 0.21)[key], 7);
      near(sampleCatPose(t + 0.42)[key], 0);
    }
    assert.deepEqual(peaks(frames, key), expected);
  }
});

test('逗猫：两耳各弹 9°、6°，右耳晚 40ms，结束时归零', () => {
  assert.equal(CAT_TOUCH_SEC, 0.56);
  const at = 1;
  const frames = Array.from({ length: 57 }, (_, i) => {
    const t = at + i / 100;
    const p = sampleCatPose(t, { at, kind: 'tap' });
    assert.deepEqual(p, sampleCatPose(t, { at, kind: 'hover' }));
    return p;
  });
  for (const key of ears) {
    const indices = peaks(frames, key);
    assert.deepEqual(indices, key === 'earLDeg' ? [13, 39] : [17, 43]);
    near(frames[indices[0]][key], 9);
    near(frames[indices[1]][key], 6);
    assert.equal(frames.at(-1)[key], 0);
  }
});

test('重叠时每只耳朵独立取闲置和触碰的较大角度', () => {
  for (const { at } of CAT_EVENTS) {
    for (let i = 0; i <= 34; i++) {
      const age = i / 60;
      const idle = sampleCatPose(at + age);
      const touch = sampleCatPose(age, { at: 0, kind: 'tap' });
      const both = sampleCatPose(at + age, { at, kind: 'tap' });
      for (const key of ears) near(both[key], Math.max(idle[key], touch[key]));
    }
  }
});
