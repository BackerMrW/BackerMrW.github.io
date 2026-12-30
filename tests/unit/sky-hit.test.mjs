import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { skyFrame, smudge, smudgeSpots, solarSystem, project, paintMilkyWay, SMUDGES } from '../../src/config/meadow-stars.ts';
import { SKY_OUTLINE, SKY_OUTLINE_WINTER, skyClipPath } from '../../src/config/meadow-scene.ts';
import { debugSkyClock, resolveSkyClock } from '../../src/config/meadow-clock.ts';
import { sampleSkyAtmosphere } from '../../src/config/meadow-sky.ts';
import { topicPath } from '../../src/config/astro-topics.ts';
import {
  SKY_HIT, SMUDGE_META, parseSkyClip, skylineY, milkyWayLumaAt, hitSkyTarget, skyTargetLabel, placeSkyLabel,
} from '../../src/config/sky-hit.ts';

test('smudge：南北半球、首屏和上方延伸的像素与 b5177e9 完全一致', () => {
  const hash = createHash('sha256');
  for (const [lat, lon, date, top] of [
    [-34, 150, '2026-10-04T13:00Z', 0], [31.2, 121.5, '2026-05-13T15:00Z', -80],
    [39.9, 116.4, '2026-01-22T13:00Z', 0], [-33, 151, '2026-01-02T12:00Z', -120],
  ]) {
    const out = new Uint8ClampedArray(672 * 320 * 4);
    smudge(skyFrame({ lat, lon, epochMs: Date.parse(date) }), { w: 672, h: 320, top, skyH: 640, out },
      (x, y) => 0.5 + x / 4032 + y / 4032);
    hash.update(out);
  }
  assert.equal(hash.digest('hex'), '14f3449c74d8a5ac09f54d042afe8b04314e1d90b78137655822a58cda3a0b37');
});

test('两季山脊往返，插值、端点和缺省轮廓', () => {
  for (const outline of [SKY_OUTLINE, SKY_OUTLINE_WINTER]) {
    const parsed = parseSkyClip(skyClipPath(outline));
    assert.equal(parsed.length, outline.length);
    outline.forEach(([x, y], i) => {
      assert.ok(Math.hypot(parsed[i][0] - x, parsed[i][1] - y) <= 0.15);
      assert.equal(skylineY(outline, x), y);
    });
    assert.equal(skylineY(outline, -1), outline[0][1]);
    assert.equal(skylineY(outline, 1400), outline.at(-1)[1]);
  }
  assert.equal(skylineY([[10, 30], [30, 10]], 15), 25);
  assert.equal(skylineY([], 0), Infinity);
  assert.deepEqual(parseSkyClip('none'), []);
  assert.deepEqual(parseSkyClip('polygon(0% 0%,100% 0%,10% 20%)'), []);
});

const clear = () => 1;
const spot = (id, dx = 0, long = 8, gain = 20) => ({ id, x: 100 + dx, y: 100, long, gain });
const moon = { x: 100, y: 100, lit: 0.5, alpha: 1 };
const night = { map: {}, spots: [], faint: 1, milky: 1, shade: clear, paint: () => {} };
const blank = { x: 100, y: 100, scale: 1, atmo: { sun: { x: 100, y: 100 }, nightFactor: 1 }, moon: null, night: null, rushing: false };
const hit = (snapshot, options) => hitSkyTarget({ ...blank, ...snapshot }, { skyline: [], ...options });
const sky = (spots, brightness = 0) => ({ night: { ...night, spots, paint: (m, f, raster) => raster.out.fill(brightness) } });

test('仲裁 1–3：锁定核心、最优核心、锁定外圈优先，均不取样银河', () => {
  const sample = (...spots) => ({ night: { ...night, spots, paint: () => assert.fail('不应取样') } });
  const overlap = { ...sample(spot('m45', 9), spot('m42', 8)), moon };
  assert.equal(hit(overlap, { held: 'm45' }).id, 'm45');
  assert.equal(hit(overlap).id, 'moon');
  assert.equal(hit(sample(spot('m45', 0), spot('m42', 9))).id, 'm42');
  assert.equal(hit(sample(spot('m45', 6), spot('m44', 9, 20))).id, 'm44');
  assert.equal(hit(sample(spot('m45', 15), spot('m42', 10)), { held: 'm45' }).id, 'm42');
  assert.equal(hit(sample(spot('m45', 16), spot('m42', 11)), { held: 'm45' }).id, 'm45');
  assert.equal(hit(sky([spot('m45', 16.2)]), { held: 'm45' }), null);
});

test('仲裁 4–7：银河保持、最优外圈、银河进入、空白', () => {
  const held = { held: 'milky-way' };
  const rings = [spot('m45', 11), spot('m42', 14)];
  assert.equal(hit(sky(rings, 31), held).id, 'milky-way');
  assert.equal(hit(sky(rings, 30), held).id, 'm42');
  assert.equal(hit(sky(rings, 50)).id, 'm42');
  assert.equal(hit(sky([spot('m45', 13), spot('m44', 21, 20)])).id, 'm44');
  const galaxy = hit(sky([], 34));
  assert.deepEqual([galaxy.id, galaxy.x, galaxy.y, galaxy.r], ['milky-way', 100, 100, 0]);
  assert.equal(hit(sky([], 33)), null);
  assert.equal(hit(sky([], 30), held), null);
  assert.equal(hit(sky([], 50), { skyline: [[100, 100]] }), null);
  assert.equal(hit({}), null);
});

test('月面、深空增亮进入与退出边界，未画出的图层不命中', () => {
  for (const [held, alpha, gain] of [[false, 0.35, 14], [true, 0.25, 9]]) {
    const lunar = (a, lit) => hit({ moon: { ...moon, alpha: a, lit } }, { held: held ? 'moon' : null });
    assert.equal(lunar(alpha, 0.02).id, 'moon');
    assert.equal(lunar(alpha - 0.001, 0.02), null);
    assert.equal(lunar(alpha, 0.019), null);
    const deep = faint => hit({ night: { ...night, faint, spots: [spot('m42', 0, 4, gain * 2)] } }, { held: held ? 'm42' : null });
    assert.equal(deep(0.5).id, 'm42');
    assert.equal(deep(0.499), null);
    assert.equal(deep(0), null);
  }
  assert.equal(hit({ moon, rushing: true }).id, 'moon');
  assert.equal(hit({}, { held: 'm42' }), null);
});

test('最小热区按 CSS 像素换算，触屏与鼠标不同', () => {
  for (const [touch, radius] of [[false, 14], [true, 22]]) {
    for (const scale of [0.5, 1]) {
      const sample = { ...sky([spot('m45')]), scale, x: 100 + radius / scale };
      assert.equal(hit(sample, { touch }).id, 'm45');
      assert.equal(hit({ ...sample, x: sample.x + 0.01 }, { touch }), null);
    }
  }
  assert.equal(hit({ moon, x: 124 }).id, 'moon');
  assert.equal(hit({ moon, x: 124.01 }), null);
});

test('太阳无夜空也可命中，日面完全没入山脊后不可点', () => {
  const sun = (y, nightFactor = 0, ridge = Infinity) => hit({ y: y - 25, scale: 0.5, atmo: { nightFactor, sun: { x: 100, y } } },
    { skyline: [[100, ridge]] });
  assert.equal(sun(430, 0, 406), null);
  assert.equal(sun(430, 0, 406.01).id, 'sun');
  assert.equal(sun(430).r, 24);
  assert.equal(sun(90).r, 17);
  assert.equal(sun(260).r, 20.5);
  assert.equal(sun(260, 0.7), null);
  assert.equal(sun(-120), null);
  assert.equal(sun(470), null);
});

test('标签文案与方向：右、左、上、下、隐藏；相接不相交', () => {
  assert.deepEqual(Object.keys(SMUDGE_META).sort(), SMUDGES.map(row => row[7]).sort());
  assert.equal(skyTargetLabel(hit({ moon })), '月亮 →');
  assert.equal(skyTargetLabel(hit(sky([spot('m42')]))), 'M42 猎户座大星云 →');
  assert.equal(skyTargetLabel(hit(sky([spot('m45')]))), 'M45 昴星团 · 深空与银河 →');
  assert.equal(skyTargetLabel(hit(sky([], 50))), '银河 · 深空与银河 →');
  const size = { w: 40, h: 20 }, avoid = [];
  const place = (w = 200) => placeSkyLabel({ x: 100, y: 100, r: 10 }, size, { w, h: 200 }, avoid);
  assert.deepEqual(place(172), { x: 120, y: 90 });
  assert.deepEqual(place(171), { x: 40, y: 90 });
  avoid.push({ x: 160, y: 90, ...size });
  for (const [x, y] of [[120, 90], [40, 90], [80, 60], [80, 120]]) {
    assert.deepEqual(place(), { x, y });
    avoid.push({ x, y, ...size });
  }
  assert.equal(place(), null);
});

test('银河取样仅绘制九格、清空缓冲、列夹紧并应用图层强度', () => {
  for (const [x, cols] of [[-2, [0, 3]], [101, [24, 27]], [1343, [333, 336]]]) {
    const paint = (map, frame, { w, h, top, skyH, out }, from, to, range, shade) => {
      assert.deepEqual([w, h, top, skyH, from, to, range, shade], [336, 3, 96, 12, 0, 3, cols, clear]);
      assert.ok(out.every(v => !v));
      out.set([90, 180, 45], (2 * w + cols[1] - 1) * 4);
    };
    const luma = milkyWayLumaAt({ ...night, paint, milky: 0.5 }, x, 103);
    assert.ok(Math.abs(luma - (10 * 0.2126 + 20 * 0.7152 + 5 * 0.0722) * 0.5) < 1e-10);
  }
  for (const off of [{ map: null }, { milky: 0 }, { milky: -1 }])
    assert.equal(milkyWayLumaAt({ ...night, ...off, paint: assert.fail }, 0, 0), 0);
});

// J2000 时岁差为零，用经度抵消格林尼治恒星时，直接指定当地恒星时。
const frameAt = (lat, lst) => skyFrame({ lat, lon: lst - 18.697374558 * 15, epochMs: Date.UTC(2000, 0, 1, 12) });

test('北纬 5°–66°，全天恒星时 M31 不进参考画面', () => {
  for (let lat = 5; lat <= 66; lat++) {
    for (let lst = 0; lst < 360; lst += 0.5) {
      const spots = smudgeSpots(frameAt(lat, lst), clear, 0);
      assert.ok(!spots.some(s => s.id === 'm31'), `lat=${lat} lst=${lst}`);
    }
  }
});

const { data, info } = await sharp('src/assets/hub/milky-way.webp').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const map = { w: info.width, h: info.height, span: 60, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length) };

// 用真实时钟、投影和无文字遮挡下的月光压制，模拟细图就绪后的夜空快照。
function snapshot(clock, x, y) {
  const atmo = sampleSkyAtmosphere(clock.sceneMinutes, undefined, undefined, clock.lat < 0);
  const frame = skyFrame(clock), { sun, moon: m } = solarSystem(clock.epochMs, frame.up);
  const at = {};
  const seen = project(m, frame, at, 200);
  const lit = (1 - m.reduce((sum, v, i) => sum + v * sun[i], 0)) / 2;
  const clamp = v => Math.max(0, Math.min(1, v));
  const alpha = seen && lit > 0.01 ? clamp((atmo.nightFactor - 0.6) / 0.16) * clamp(at.sinAlt * 12) : 0;
  const wash = lit ** 1.5 * clamp(at.sinAlt * 3), curve = clamp((atmo.starAlpha - 0.28) / 0.72) ** 1.25;
  const milky = 0.93 * (1 - 0.48 * wash) * curve;
  const faint = Math.min(milky, 0.85 * (1 - 0.38 * wash) * curve);
  return {
    x, y, scale: 1280 / 1344, atmo, rushing: false, moon: { ...at, lit, alpha },
    night: { map, frame, milky, faint, shade: clear, spots: smudgeSpots(frame, clear), paint: paintMilkyWay },
  };
}

test('契约 §7.4 桌面坐标逐项判定目标与专题路径', () => {
  const local = (lat, lon, utc) => resolveSkyClock({ lat, lon }, Date.parse(utc));
  for (const [clock, x, y, id, path] of [
    [debugSkyClock(23 * 60), 800, 127, 'm42', '/astro/m42/'],
    [debugSkyClock(17 * 60), 589, 240, 'sun', '/astro/sun/'],
    [local(39.9, 116.4, '2026-07-21T13:00Z'), 990, 251, 'moon', '/astro/moon/'],
    [local(39.9, 116.4, '2026-08-12T14:00Z'), 760, 300, 'milky-way', '/astro/deep-sky/'],
    [local(31.2, 121.5, '2026-05-13T15:00Z'), 749, 375, 'omega-cen', '/astro/deep-sky/'],
    [local(-34, 150, '2026-10-04T13:00Z'), 741, 348, 'm31', '/astro/m31/'],
    [debugSkyClock(22 * 60), 900, 300, null, '/astro/'],
  ]) {
    const sample = snapshot(clock, x, y);
    for (const skyline of [SKY_OUTLINE, SKY_OUTLINE_WINTER]) {
      const result = hitSkyTarget(sample, { skyline });
      assert.equal(result?.id ?? null, id, `(${x}, ${y})`);
      assert.equal(result ? topicPath(result.topic.slug) : '/astro/', path);
    }
  }
});

test('银河面积：两季全纬度全恒星时，进入、退出均不超过 35%', { timeout: 15000 }, t => {
  const w = 336, h = 128;
  // 上下多画一行，保证首行也能取完整九格。每帧只画一次，四组统计共享。
  const out = new Uint8ClampedArray(w * (h + 2) * 4);
  const raster = { w, h: h + 2, top: -4, skyH: (h + 2) * 4, out };
  const luma = new Float64Array(out.length / 4);
  const seasons = [SKY_OUTLINE, SKY_OUTLINE_WINTER].map(outline => {
    const cells = [];
    for (let i = 0; i < w; i++) {
      const ridge = skylineY(outline, 4 * i + 2);
      for (let j = 0; j * 4 + 2 < ridge; j++) cells.push((j + 1) * w + Math.min(334, Math.max(1, i)));
    }
    return { cells, enter: 0, exit: 0 };
  });
  const random = Math.random;
  try {
    Math.random = () => 0.5;
    for (let lat = -60; lat <= 60; lat += 10) {
      for (let lst = 0; lst < 360; lst += 7.5) {
        out.fill(0);
        const frame = frameAt(lat, lst);
        paintMilkyWay(map, frame, raster, 0, h + 2, [0, w], clear);
        for (let p = 0, k = 0; p < out.length; p += 4, k++)
          luma[k] = out[p] * 0.2126 + out[p + 1] * 0.7152 + out[p + 2] * 0.0722;
        const average = k => (luma[k - w - 1] + luma[k - w] + luma[k - w + 1] +
          luma[k - 1] + luma[k] + luma[k + 1] + luma[k + w - 1] + luma[k + w] + luma[k + w + 1]) / 9 * 0.93;
        for (const season of seasons) {
          let enter = 0, exit = 0;
          for (const k of season.cells) {
            const value = average(k);
            if (value >= SKY_HIT.milkyLuma.enter) enter++;
            if (value >= SKY_HIT.milkyLuma.exit) exit++;
          }
          season.enter = Math.max(season.enter, enter / season.cells.length);
          season.exit = Math.max(season.exit, exit / season.cells.length);
        }
      }
    }
  } finally {
    Math.random = random;
  }
  seasons.forEach(({ enter, exit }, i) => {
    t.diagnostic(`${i ? '冬' : '夏'}季最坏：进入 ${(enter * 100).toFixed(3)}%，退出 ${(exit * 100).toFixed(3)}%`);
    assert.ok(enter > 0 && enter <= 0.35 && exit >= enter && exit <= 0.35);
  });
});
