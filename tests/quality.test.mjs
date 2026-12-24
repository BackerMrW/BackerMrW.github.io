// 用模拟显卡检查 /agn/ 的清晰度调节
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createQuality, easeStep, fitPixels, nativeSize } from '../src/agn/quality.js';

// speed：显卡每秒能画的像素；refresh：屏幕或系统的帧率上限（可随时间变）；noise：帧率抖动；learned：补静止画面时估出的速度
function run({ speed, css, dpr, refresh = 60, noise = 0.04, seconds = 60, learned = 0 }) {
  const native = nativeSize(...css, dpr);
  const total = native[0] * native[1];
  const quality = createQuality();
  quality.setScreen(css[0] * css[1], total);
  if (learned) for (let i = 0; i < 5; i++) quality.learn(learned * 0.03, 30);
  let seed = 7;
  const jitter = () => 1 + noise * (((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1);
  const at = (v, ...args) => (typeof v === 'function' ? v(...args) : v);
  const changes = [];
  const log = []; // 每次测速：[时间, 帧率, 像素]
  for (let now = 0; now < seconds * 1000; now += 450) {
    const drawn = quality.pixels();
    const capable = at(speed, now, drawn);
    const fps = Math.min(at(refresh, now), capable / drawn) * jitter();
    log.push([now, fps, drawn]);
    // 单独计时一帧：另有约 1 毫秒的固定开销
    if (quality.measure(fps, now) && quality.probe((drawn / capable) * 1000 * jitter() + 1, now)) changes.push(now);
  }
  const mean = (from) => { const part = log.filter(([t]) => t >= from); return part.reduce((sum, [, f]) => sum + f, 0) / part.length; };
  return { share: quality.pixels() / total, pixels: quality.pixels(), fps: log.at(-1)[1], changes, mean, log };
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

const PC = { css: [2040, 1000], dpr: 1.25 };

test('强显卡几秒内升到原生并保持', () => {
  for (const refresh of [60, 165]) {
    const r = run({ ...PC, speed: 200e6, refresh });
    assert.equal(r.share, 1);
    assert.ok(r.changes.at(-1) < 3000, `${r.changes}`);
  }
});

test('核显平均 43 帧以上，稳定后不来回换档', () => {
  for (const speed of [9e6, 10e6, 12e6, 14e6]) for (const noise of [0, 0.04, 0.08]) for (const refresh of [50, 60, 165]) {
    for (const learned of [0, speed * 0.9, speed * 1.1]) {
      const r = run({ ...PC, speed, noise, refresh, learned });
      const name = `${speed} ${noise} ${refresh} ${learned}`;
      assert.ok(r.mean(3000) >= 43, `${name}：${r.mean(3000)}`);
      assert.ok(r.changes.filter((t) => t > 10000).length <= 2, `${name}：${r.changes}`);
      if (learned) assert.ok(r.changes.filter((t) => t < 3000).length <= 1, `${name}：${r.changes}`);
    }
  }
});

test('慢到清晰度下限时，不低于下限，也不反复换档', () => {
  const r = run({ ...PC, speed: 6e6 });
  assert.equal(r.pixels, 200_000);
  assert.ok(r.changes.length <= 2, `${r.changes}`);
  assert.equal(run({ speed: 1e6, css: [1280, 720], dpr: 2 }).pixels, 1280 * 720 * 0.1);
});

test('按补画时估出的速度起步，强显卡直接是原生', () => {
  assert.deepEqual(run({ ...PC, speed: 200e6, learned: 180e6 }).changes, []);
});

test('估低了速度，也会升上去', () => {
  for (const refresh of [30, 48, 50, 60, 165]) assert.equal(run({ ...PC, speed: 200e6, refresh, learned: 20e6 }).share, 1, `${refresh}`);
});

test('刚开始播放时显卡一路变慢，头 3 秒最多换一次档', () => {
  const r = run({ ...PC, speed: (t) => (t < 800 ? 14e6 : t < 1800 ? 12e6 : 10e6), learned: 14e6, noise: 0 });
  assert.ok(r.changes.filter((t) => t < 3000).length <= 1, `${r.changes}`);
  assert.ok(r.mean(5000) >= 43, `${r.mean(5000)}`);
});

test('核显速度慢慢变化时，不来回换档', () => {
  const r = run({ ...PC, speed: (t) => 11.5e6 + 2.5e6 * Math.sin(t / 20000), refresh: 165, learned: 11.5e6, seconds: 300 });
  assert.ok(r.changes.length <= 20, `${r.changes.length}：${r.changes}`); // 速度上下浮动两成多，平均 15 秒以上才小换一次
  assert.ok(r.mean(3000) >= 43, `${r.mean(3000)}`);
});

test('系统限帧时强显卡到原生，之后一次都不变糊', () => {
  for (const refresh of [20, 24, 30, 40, 45, 48, 50]) {
    const r = run({ ...PC, speed: 200e6, refresh, seconds: 1200 });
    assert.equal(r.share, 1);
    assert.ok(r.changes.at(-1) < 15000, `${refresh}：${r.changes}`);
  }
});

test('核显被限到 30 帧时不乱跳，解除后几秒内恢复流畅', () => {
  const r = run({ ...PC, speed: 13e6, refresh: (t) => (t < 500_000 ? 30 : 60), learned: 13e6, seconds: 600 });
  assert.ok(r.changes.length <= 4, `${r.changes}`);
  assert.ok(r.mean(505_000) >= 43, `${r.mean(505_000)}`);
});

test('发热变慢后降档，凉下来再升回', () => {
  const css = [1280, 720];
  const hot = run({ speed: (t) => (t < 20000 ? 60e6 : 15e6), css, dpr: 1.5 });
  assert.ok(hot.mean(23000) >= 43 && hot.share < 0.5, JSON.stringify(hot.changes));
  const cooled = run({ speed: (t) => (t > 10000 && t < 20000 ? 15e6 : 120e6), css, dpr: 1.5, seconds: 120 });
  assert.equal(cooled.share, 1, `${cooled.changes}`);
});

test('升档总失败时，间隔逐次加倍', () => {
  // 低档很快，超过 100 万像素就骤降：按低档速度估算的升档一定失败
  const r = run({ speed: (t, pixels) => (pixels > 1e6 ? 14e6 : 60e6), css: [1920, 1080], dpr: 2, seconds: 1200 });
  assert.ok(r.mean(3000) >= 43, `${r.mean(3000)}`);
  const raises = r.changes.filter((t, i) => i === 0 || t - r.changes[i - 1] > 5000).filter((t) => t > 5000);
  assert.ok(raises.length >= 1 && raises.length <= 8, `${r.changes}`);
  const gaps = raises.slice(1).map((t, i) => t - raises[i]);
  assert.ok(gaps.every((g, i) => i === 0 || g >= Math.min(gaps[i - 1] * 1.5, 590_000)), `${gaps}`);
});

test('偶然卡一下不变糊', () => {
  // 刚打开时，以及升到原生之后
  for (const [from, to] of [[0, 400], [4000, 4400]]) {
    const r = run({ ...PC, speed: 200e6, learned: 200e6, refresh: (t) => (t >= from && t <= to ? 6 : 60) });
    assert.deepEqual(r.changes, []);
  }
});

test('刚升档就碰上别的程序占用显卡，过后十几秒内恢复清晰；重新播放则立刻重试', () => {
  const speed = (t) => (t > 5000 && t < 7000 ? 15e6 : 200e6);
  const r = run({ ...PC, speed, learned: 20e6 });
  assert.equal(r.share, 1, `${r.changes}`);
  assert.ok(r.log.find(([t, , drawn]) => t > 7000 && drawn === 2550 * 1250)[0] < 22_000, `${r.changes}`);

  const quality = createQuality();
  quality.setScreen(1000 * 500, 2e6);
  quality.measure(60, 0);
  quality.probe(5, 0); // 升档
  quality.measure(20, 500);
  quality.probe(48, 500); // 失败
  assert.equal(quality.measure(60, 1000), false);
  quality.resume();
  assert.equal(quality.measure(60, 1500), true);
});

test('补画静止画面：没测过速度时 16 次内补完', () => {
  assert.ok(createQuality().tilePixels(3840 * 2160) * 16 >= 3840 * 2160);
});

test('任何速度下都不出错，也不低于下限', () => {
  for (const speed of [1, 1e4, 1e6, 1e9, 1e12]) {
    for (const refresh of [24, 30, 60, 240]) {
      const r = run({ speed, refresh, css: [1920, 1080], dpr: 1 });
      assert.ok(Number.isFinite(r.pixels) && r.pixels >= 200_000 - 1, `${speed} ${refresh} ${r.pixels}`);
      if (speed >= 1e9) assert.equal(r.share, 1, `${speed} ${refresh}`);
    }
  }
});
