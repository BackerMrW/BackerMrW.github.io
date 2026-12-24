// 用模拟显卡检查 /agn/ 的清晰度调节
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createQuality, easeStep, fitPixels, nativeSize } from '../src/agn/quality.js';

// speed：显卡每秒能画的像素；refresh：屏幕或系统的帧率上限；noise：帧率抖动
// learned：补静止画面时估出的速度
function run({ speed, css, dpr, refresh = 60, noise = 0.04, seconds = 60, learned = 0 }) {
  const native = nativeSize(...css, dpr);
  const quality = createQuality();
  quality.setScreen(css[0] * css[1], native[0] * native[1]);
  if (learned) for (let i = 0; i < 5; i++) quality.learn(learned * 0.03, 30);
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const changes = [];
  let fps = 0;
  for (let now = 0; now < seconds * 1000; now += 450) {
    const capable = typeof speed === 'function' ? speed(now, quality.pixels()) : speed;
    fps = Math.min(refresh, capable / quality.pixels()) * (1 + noise * (random() * 2 - 1));
    if (quality.measure(fps, now)) changes.push(now);
  }
  return { share: quality.pixels() / (native[0] * native[1]), pixels: quality.pixels(), fps, changes };
}

test('原生尺寸按像素比计算，不超过显卡上限，优先用浏览器给的精确值', () => {
  assert.deepEqual(nativeSize(2040, 1000, 1.25), [2550, 1250]);
  assert.deepEqual(nativeSize(390, 844, 3), [1170, 2532]);
  assert.deepEqual(nativeSize(3840, 2160, 2, 4096), [4096, 2304]);
  assert.deepEqual(nativeSize(801, 601, 1.5, Infinity, [1201, 901]), [1201, 901]);
  assert.deepEqual(nativeSize(800, 600, 2, Infinity, [800, 600]), [1600, 1200]); // 过期的精确值不用
  assert.deepEqual(fitPixels([2550, 1250], 1e9), [2550, 1250]);
  const [w, h] = fitPixels([2550, 1250], 450_000);
  assert.ok(Math.abs(w / h - 2.04) < 0.01 && Math.abs(w * h - 450_000) < 2000);
});

test('视角缓动一秒内真正停住，目标在取整边界上也一样', () => {
  for (const target of [22.485, 22.484999999, 22.485000001, -0.005]) {
    let value = target - 0.9;
    const damp = 1 - Math.exp(-8.5 / 60);
    for (let i = 0; i < 60; i++) value += easeStep(target - value, damp);
    const stopped = value.toFixed(6);
    for (let i = 0; i < 600; i++) {
      value += easeStep(target - value, damp);
      assert.equal(value.toFixed(6), stopped);
    }
    assert.ok(Math.abs(value - target) < 1e-9);
  }
});

test('强显卡几秒内升到原生并保持', () => {
  for (const refresh of [60, 165]) {
    const r = run({ speed: 200e6, css: [2040, 1000], dpr: 1.25, refresh });
    assert.equal(r.share, 1);
    assert.ok(r.changes.at(-1) < 3000, `${r.changes}`);
  }
});

test('核显保住 43 帧以上，稳定后不来回跳', () => {
  for (const noise of [0, 0.04, 0.08]) {
    const r = run({ speed: 14e6, css: [2040, 1000], dpr: 1.25, noise });
    assert.ok(14e6 / r.pixels >= 43, `${r.pixels}`);
    const hot = run({ speed: 8.7e6, css: [2040, 1000], dpr: 1.25, noise, learned: 10e6 }); // 发热时
    assert.ok(8.7e6 / hot.pixels >= 41.5, `${hot.pixels}`); // 已到清晰度下限附近
    const over = run({ speed: 9e6, css: [2040, 1000], dpr: 1.25, noise: 0, learned: 10e6 }); // 估高了一成
    assert.ok(9e6 / over.pixels >= 43, `${over.pixels}`);
    assert.ok(r.changes.filter((t) => t > 30000).length <= 1, `${r.changes}`);
  }
});

test('按补画时估出的速度起步：3 秒内最多换一次档，强显卡直接是原生', () => {
  for (const [speed, refresh] of [[14e6, 60], [14e6, 165], [60e6, 60], [200e6, 60], [200e6, 165]]) {
    for (const error of [0.9, 1, 1.15]) {
      const r = run({ speed, refresh, learned: speed * error, css: [2040, 1000], dpr: 1.25 });
      assert.ok(r.changes.filter((t) => t < 3000).length <= 1, `${speed} ${refresh} ${error}：${r.changes}`);
      assert.ok(Math.min(refresh, speed / r.pixels) >= 38, `${speed} ${refresh} ${error}：${r.pixels}`);
      if (speed === 200e6) assert.equal(r.changes.length, 0);
    }
  }
});

test('核显速度慢慢变化时，不来回换档', () => {
  // 刷新率 165：帧率没有 60 的上限，升档条件更容易碰到
  const r = run({ speed: (t) => 11.5e6 + 2.5e6 * Math.sin(t / 20000), refresh: 165, learned: 11.5e6, css: [2040, 1000], dpr: 1.25, seconds: 300 });
  assert.ok(r.changes.length <= 15, `${r.changes.length}：${r.changes}`);
});

test('估低了速度，也会升上去', () => {
  for (const refresh of [30, 60, 165]) assert.equal(run({ speed: 200e6, refresh, learned: 20e6, css: [2040, 1000], dpr: 1.25 }).share, 1, `${refresh}`);
});

test('30 帧限制解除后，核显不会一直停在 30 帧', () => {
  const css = [2040, 1000];
  const quality = createQuality();
  quality.setScreen(css[0] * css[1], 2550 * 1250);
  for (let i = 0; i < 5; i++) quality.learn(13e6 * 0.03, 30);
  let fps = 0;
  for (let now = 0; now < 180_000; now += 450) {
    fps = Math.min(now < 5000 ? 30 : 60, 13e6 / quality.pixels());
    quality.measure(fps, now);
  }
  assert.ok(fps >= 43, `${fps}`);
});

test('核显一直被限在 30 帧时不乱跳', () => {
  const r = run({ speed: 14e6, refresh: 30, css: [2040, 1000], dpr: 1.25, seconds: 600 });
  assert.ok(r.fps >= 25 && r.changes.filter((t) => t > 30000).length <= 12, JSON.stringify(r));
});

test('系统限制 30 帧时照样升到原生', () => {
  const r = run({ speed: 200e6, css: [390, 844], dpr: 3, refresh: 30 });
  assert.equal(r.share, 1);
});

test('瓶颈不在显卡时不白白降清晰度', () => {
  const r = run({ speed: 200e6, css: [1280, 720], dpr: 1, refresh: 20 });
  assert.equal(r.share, 1);
});

test('用着用着变慢（发热降频）会降档，恢复后再升回', () => {
  const css = [1280, 720];
  const hot = run({ speed: (t) => (t < 20000 ? 60e6 : 15e6), css, dpr: 1.5 });
  assert.ok(hot.fps >= 38 && hot.share < 0.5, JSON.stringify(hot));
  const cooled = run({ speed: (t) => (t > 10000 && t < 20000 ? 15e6 : 90e6), css, dpr: 1.5, seconds: 200 });
  assert.ok(cooled.share > 0.8, JSON.stringify(cooled)); // 原生约 43 帧，停在略低一点、50 帧左右也对
});

test('降过档、又被系统限到 30 帧，之后仍能升回原生', () => {
  const r = run({ speed: (t) => (t < 5000 ? 14e6 : 400e6), refresh: 30, css: [1920, 1080], dpr: 2, seconds: 120 });
  assert.equal(r.share, 1, JSON.stringify(r));
});

test('升档总失败时不反复试', () => {
  // 低档很快，超过 100 万像素就骤降：按低档速度估算的升档一定失败
  const speed = (now, pixels) => (pixels > 1e6 ? 14e6 : 60e6);
  const r = run({ speed, css: [1920, 1080], dpr: 2, seconds: 600 });
  assert.ok(r.fps >= 40, JSON.stringify(r));
  const late = r.changes.filter((t) => t > 30000);
  assert.ok(late.length <= 12, `${late}`);
  const tries = late.filter((t, i) => i === 0 || t - late[i - 1] > 2000);
  assert.ok(tries.every((t, i) => i === 0 || t - tries[i - 1] >= 55000), `${late}`);
});

test('升档后只差一点到 43 帧，也按失败处理，间隔逐次加倍', () => {
  const css = [1280, 720];
  const total = 1280 * 720 * 4;
  for (const [low, high] of [[56, 42.95], [56, 41.5], [30, 27]]) {
    const quality = createQuality();
    quality.setScreen(css[0] * css[1], total);
    const drops = [];
    for (let now = 0; now < 1200_000; now += 450) {
      const before = quality.pixels();
      quality.measure(before === total ? high : low, now);
      if (quality.pixels() < before) drops.push(now);
    }
    const gaps = drops.slice(1).map((t, i) => t - drops[i]);
    assert.ok(drops.length >= 2 && drops.length <= 7, `${low}→${high}：${drops}`);
    if (low < 43) continue; // 这时还会隔一阵确认是否仍被系统限帧，间隔不单调
    assert.ok(gaps.slice(1).every((gap, i) => gap >= Math.min(gaps[i] * 1.5, 590_000)), `${low}→${high}：${gaps}`);
  }
});

test('刚打开时卡一下，5 秒内仍到原生', () => {
  const r = run({ speed: (t) => (t < 400 ? 3e6 : 200e6), css: [2040, 1000], dpr: 1.25 });
  assert.equal(r.share, 1);
  assert.ok(r.changes.length > 1 && r.changes.at(-1) < 4000, `${r.changes}`);
});

test('刚升到原生时偶然卡一下，几秒后就恢复', () => {
  const r = run({ speed: (t) => (t > 4000 && t < 4400 ? 20e6 : 200e6), css: [2040, 1000], dpr: 1.25 });
  assert.equal(r.share, 1);
  assert.ok(r.changes.at(-1) < 16000, `${r.changes}`);
});

test('补画静止画面：没测过速度时 16 帧内补完', () => {
  assert.ok(createQuality().tilePixels(3840 * 2160) * 16 >= 3840 * 2160);
});

test('任何速度下都不出错，也不低于下限', () => {
  for (const speed of [1, 1e4, 1e6, 1e9, 1e12]) {
    for (const refresh of [24, 30, 60, 240]) {
      const r = run({ speed, refresh, css: [1920, 1080], dpr: 1 });
      assert.ok(Number.isFinite(r.pixels) && r.pixels >= 200_000 - 1, JSON.stringify({ speed, refresh, ...r }));
      if (speed >= 1e9) assert.equal(r.share, 1, `${speed} ${refresh}`);
    }
  }
});

test('4K 屏配弱显卡也能动，不低于下限', () => {
  const r = run({ speed: 14e6, css: [3840, 2160], dpr: 1 });
  assert.ok(r.fps >= 38 && r.pixels >= 200_000, JSON.stringify(r));
  const slow = run({ speed: 1e6, css: [1280, 720], dpr: 2 });
  assert.equal(slow.pixels, 1280 * 720 * 0.1);
});
