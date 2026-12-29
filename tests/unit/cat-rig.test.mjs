import assert from 'node:assert/strict';
import test from 'node:test';
import { CAT_ATLAS, CAT_EVENTS, CAT_HIT, CAT_LOOK_HOLD_SEC, CAT_LOOP_SEC, CAT_MIN_GAP_SEC, sampleCatPose } from '../../src/config/cat-rig.ts';
import { MEADOW_ASSET_BUDGETS } from '../../src/config/meadow-scene.ts';

const big = (night) => CAT_EVENTS[night ? 'night' : 'day'].filter((e) => ['tail', 'up', 'back'].includes(e.kind)).sort((a, b) => a.at - b.at);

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

test('动作表：两秒内甩尾，6～10 秒第一次抬头，大动作不扎堆，夜里不主动回头但更常抬头', () => {
  for (const night of [false, true]) {
    const pace = night ? 0.75 : 1; // 夜里时钟走得慢
    const events = big(night);
    assert.equal(events[0].kind, 'tail');
    assert.ok(events[0].at / pace <= 2);
    const up = events.find((e) => e.kind === 'up').at / pace;
    assert.ok(up >= 6 && up <= 10, `${up}`);
    for (let i = 1; i < events.length; i++) assert.ok(events[i].at - events[i - 1].at >= CAT_MIN_GAP_SEC);
    assert.ok(events.at(-1).at + CAT_MIN_GAP_SEC <= CAT_LOOP_SEC, '循环首尾也要留出间隔');
  }
  const count = (night, kind) => big(night).filter((e) => e.kind === kind).length;
  assert.ok(count(false, 'back') >= 3);
  assert.equal(count(true, 'back'), 0);
  assert.ok(count(true, 'up') >= count(false, 'up') * 1.5);
});

test('姿势只由时间决定，幅度有界，逐帧连续', () => {
  for (const night of [false, true]) {
    let prev = sampleCatPose(0, night);
    for (let i = 1; i <= CAT_LOOP_SEC * 60 * 1.1; i++) {
      const t = i / 60;
      const p = sampleCatPose(t, night);
      if (i % 997 === 0) assert.deepEqual(sampleCatPose(t, night), p);
      assert.ok(p.breath >= 0 && p.breath <= 1);
      assert.ok(Math.abs(p.tailBend) <= 38 && Math.abs(p.tailTip) <= 20);
      assert.ok(p.headDeg >= 0 && p.headDeg <= 9 && p.earLDeg >= 0 && p.earLDeg <= 13 && p.earRDeg >= 0 && p.earRDeg <= 13);
      assert.ok(p.mix >= 0 && p.mix <= 1);
      assert.ok(Math.abs(p.tailBend - prev.tailBend) < 4 && Math.abs(p.headDeg - prev.headDeg) < 0.7, `t=${t}`);
      if (night) assert.equal(p.head, 'front');
      prev = p;
    }
  }
  assert.deepEqual(sampleCatPose(-1), sampleCatPose(0));
});

test('被点到时立刻回头、眨眼再转回去；自己安排的动作让位', () => {
  for (const at of [3, 40.2, 100, big(false).find((e) => e.kind === 'back').at + 0.5]) {
    const seen = [];
    for (let u = 0; u < 3.2; u += 1 / 60) {
      const { head } = sampleCatPose(at + u, false, { at, kind: 'tap' });
      if (seen.at(-1) !== head) seen.push(head);
    }
    assert.deepEqual(seen, ['half', 'back', 'blink', 'back', 'half', 'front'], `at=${at}`);
  }
  // 已经回头正视时再次逗猫，无缝续看，不会退回侧脸
  const reTouch = sampleCatPose(20, false, { at: 20 - CAT_LOOK_HOLD_SEC, kind: 'tap' });
  assert.equal(reTouch.head, 'back');
  assert.equal(reTouch.mix, 1);
  // 点天空时跟着抬头
  assert.ok(sampleCatPose(50.5, false, { at: 50, kind: 'up' }).headDeg > 8);
});
