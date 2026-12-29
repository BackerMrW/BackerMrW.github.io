import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SNOW_COUNT,
  WINTER_CAT_ATLAS,
  createSnowflakes,
  sampleSnowflake,
  snowNightAlpha,
  snowShelterAlpha,
} from '../../src/scripts/meadow-winter.ts';

test('雪片数量、半径、速度合规且落在可见范围加横摆内', () => {
  assert.deepEqual(SNOW_COUNT, { desktop: 70, tablet: 50, mobile: 32 });
  const span = [480, 830];
  for (const tier of ['desktop', 'tablet', 'mobile']) {
    const list = createSnowflakes(tier);
    assert.equal(list.length, SNOW_COUNT[tier]);
    for (const f of list) {
      assert.ok(f.r >= 1.0 && f.r <= 2.6, `r=${f.r}`);
      assert.ok([14, 22, 34].includes(f.speed), `speed=${f.speed}`);
      const p1 = sampleSnowflake(f, 12.5, span);
      const p2 = sampleSnowflake(f, 12.5, span);
      assert.deepEqual(p1, p2);
      assert.ok(p1.x >= span[0] - f.sway - 0.01 && p1.x <= span[1] + f.sway + 0.01);
      assert.ok(p1.y >= -16 && p1.y <= 772);
    }
  }
});

test('星夜雪花透明度平滑过渡，端点分别为 1 与 0.33', () => {
  assert.equal(snowNightAlpha(0), 1);
  assert.equal(snowNightAlpha(0.2), 1);
  assert.ok(Math.abs(snowNightAlpha(0.8) - 0.33) < 1e-9);
  assert.ok(Math.abs(snowNightAlpha(1) - 0.33) < 1e-9);
  let prev = snowNightAlpha(0);
  for (let i = 1; i <= 100; i++) {
    const cur = snowNightAlpha(i / 100);
    assert.ok(cur <= prev + 1e-12 && prev - cur < 0.03);
    prev = cur;
  }
});

test('避让区在内部取 weight、向外 40px 回到 1、重叠取最小值', () => {
  const shelters = [
    { rect: { x: 100, y: 100, w: 100, h: 60 }, weight: 0.3 },
    { rect: { x: 150, y: 120, w: 100, h: 60 }, weight: 0.15 },
  ];
  assert.equal(snowShelterAlpha(120, 120, shelters), 0.3);
  assert.equal(snowShelterAlpha(170, 140, shelters), 0.15);
  assert.equal(snowShelterAlpha(500, 500, shelters), 1);
  const mid = snowShelterAlpha(80, 130, shelters);
  assert.ok(mid > 0.3 && mid < 1);
});

test('冬猫静态图只有 cat 与 mat 两区，都在 256×256 内且互不重叠', () => {
  assert.deepEqual(Object.keys(WINTER_CAT_ATLAS).sort(), ['cat', 'mat']);
  const rects = Object.values(WINTER_CAT_ATLAS);
  for (const [i, a] of rects.entries()) {
    assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= 256 && a.y + a.h <= 256);
    for (const b of rects.slice(i + 1)) {
      assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);
    }
  }
});
