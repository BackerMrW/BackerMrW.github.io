import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SKY_KEYFRAMES, HUB_NAV_PALETTE, SCENE_CONTROL_PALETTE, HUB_GROUND_DAY, groundColor, COTTAGE_WINDOWS,
  sampleSkyAtmosphere, resolveTitleTone, isDaylightPosterWindow, parseDebugSkyMinutes,
  contrastRatio, compositeOver, hexToRgb, relativeLuminance, skyColorAt, paintSky, sunPosition,
  TITLE_REGION, SKY_OUTLINE, skyClipPath, resolvePlace, resolveSkyClock, isRoofTime, solarTimes, toSceneMinutes, debugSkyClock, SCENE_DAY,
  CAT_FOREGROUND_TUFT_ANCHORS, CLOUD_SPRITES, FLORA_SPRITES, GRASS_DENSITY_TIERS,
  MEADOW_ASSET_BUDGETS, MEADOW_EXCLUSION_ZONES, MEADOW_GRASS_BOUNDS, MEADOW_MOTION,
  computeCoverTransform, generateGrassTufts, getFocalPoint, getViewportTier,
  isInExclusionZone, isPointInRect, parseLayerUrls, resolveInitialPaused, sampleCloudX,
  HUB_GROUND_WINTER, SKY_OUTLINE_WINTER, parseWinterLayerUrls, parseWinterPoster,
} from '../../src/config/meadow-scene.ts';
import { decodeFaint, decodeStars, project, skyFrame, solarSystem, paintMilkyWay } from '../../src/config/meadow-stars.ts';
import { STAR_COUNT, STAR_DATA } from '../../src/config/star-catalog.ts';
import * as faint from '../../src/config/star-faint.ts';
import sharp from 'sharp';

test('breakpoints and cover match CSS on both crop axes', () => {
  for (const [width, tier] of [[360, 'mobile'], [390, 'mobile'], [391, 'tablet'], [640, 'tablet'], [641, 'desktop'], [1280, 'desktop']]) {
    assert.equal(getViewportTier(width), tier);
    const focal = getFocalPoint(width <= 640);
    assert.deepEqual(focal, { fx: width <= 640 ? 0.72 : 0.5, fy: 0.36 });
    for (const height of [360, 844]) {
      const c = computeCoverTransform(width, height, focal);
      assert.equal(c.scale, Math.max(width / 1344, height / 756));
      assert.ok(Math.abs(c.offsetX + c.drawWidth * focal.fx - width * focal.fx) < 1e-9);
      assert.ok(Math.abs(c.offsetY + c.drawHeight * focal.fy - height * focal.fy) < 1e-9);
    }
  }
  // 画面占满整屏，宽屏多裁天空，小猫脚底下仍留有草地
  assert.deepEqual(getFocalPoint(false, true), { fx: 0.5, fy: 0.7 });
  for (const [w, h] of [[1440, 900], [1920, 1080], [1920, 950], [2560, 1080], [844, 390], [1366, 650]]) {
    const c = computeCoverTransform(w, h, getFocalPoint(w <= 640 || w / h <= 1.1, w / h >= 9 / 5));
    assert.ok((c.offsetY + 565 * c.scale) / h < 0.84, `${w}×${h}`);
  }
  assert.deepEqual(computeCoverTransform(100, 50, getFocalPoint(true), { width: 10, height: 10 }),
    { scale: 10, drawWidth: 100, drawHeight: 100, offsetX: 0, offsetY: -18 });
});

test('system motion preference overrides playback memory', () => {
  for (const savedState of ['playing', 'paused', null]) {
    assert.equal(resolveInitialPaused({ prefersReducedMotion: true, savedState }), true);
    assert.equal(resolveInitialPaused({ prefersReducedMotion: false, savedState }), savedState === 'paused');
  }
});

test('exclusion zones include the cottage and cat and their borders', () => {
  assert.ok(isInExclusionZone(822, 540));
  assert.ok(isInExclusionZone(978, 509));
  for (const zone of MEADOW_EXCLUSION_ZONES) {
    assert.ok(isInExclusionZone(zone.x, zone.y));
    assert.ok(isInExclusionZone(zone.x + zone.w, zone.y + zone.h));
    assert.ok(!isInExclusionZone(zone.x - 1, zone.y, [zone]));
  }
});

test('seeded grass respects depth spacing, masks, and four final foreground anchors', () => {
  const bounds = MEADOW_GRASS_BOUNDS;
  for (const [tier, count] of Object.entries({ mobile: 25, tablet: 32, desktop: 54 })) {
    const d = GRASS_DENSITY_TIERS[tier];
    assert.notDeepEqual(generateGrassTufts(tier, 1), generateGrassTufts(tier, 2));
    for (let seed = 0; seed < 64; seed++) {
      const layout = generateGrassTufts(tier, seed);
      assert.deepEqual(layout, generateGrassTufts(tier, seed));
      assert.equal(layout.length, count);
      assert.ok(count >= d.minCount && count <= d.maxCount);
      for (const [i, p] of layout.entries()) {
        assert.ok(FLORA_SPRITES[p.spriteIndex]);
        assert.ok(Math.abs(p.brightnessDelta) <= 0.06 && Math.abs(p.flipX) === 1);
        assert.ok(p.swayAmpDeg >= 4 && p.swayAmpDeg <= 7.5);
        assert.equal(p.isForeground, i >= count - 4);
        if (p.isForeground) {
          const anchor = CAT_FOREGROUND_TUFT_ANCHORS[i - count + 4];
          assert.deepEqual(p, { ...p, ...anchor });
          continue;
        }
        assert.ok(p.scale >= 0.85 && p.scale <= 1.18);
        assert.ok(isPointInRect(p.x, p.y, bounds) && !isInExclusionZone(p.x, p.y));
        for (const q of layout.slice(0, i)) {
          const depth = (Math.max(p.y, q.y) - bounds.y) / bounds.h;
          assert.ok(Math.hypot(p.x - q.x, p.y - q.y) >= d.minSpacingFarPx + depth * (d.minSpacingNearPx - d.minSpacingFarPx));
        }
      }
    }
  }
});

test('cloud centre wraps outside the viewport and shadows share near speed', () => {
  assert.equal(MEADOW_MOTION.nearCloudSpeedPx, MEADOW_MOTION.shadowSpeedPx);
  assert.equal(sampleCloudX(0, 10, 10.9, 20, 100), 109);
  assert.equal(sampleCloudX(0, 10, 11, 20, 100), -10);
  assert.equal(sampleCloudX(0, 10, 35.5, 20, 100), -5);
  assert.equal(sampleCloudX(-11, 10, 0, 20, 100), 109);
});

test('atlas rectangles fit their budgets', () => {
  for (const [sprites, rule] of [[CLOUD_SPRITES, MEADOW_ASSET_BUDGETS.clouds], [FLORA_SPRITES, MEADOW_ASSET_BUDGETS.floraAtlas]]) {
    for (const { src } of sprites) {
      assert.ok(src.x >= 0 && src.y >= 0 && src.w > 0 && src.h > 0);
      assert.ok(src.x + src.w <= rule.width && src.y + src.h <= rule.height);
    }
  }
});

test('layer parser requires all six local asset paths', () => {
  const urls = { midgroundDesktop: '/_astro/d.webp', midgroundMobile: '/m.webp', clouds: './c.webp',
    floraAtlas: 'f.webp', catRig: '/cat.webp?v=2', milkyWay: '/sky.webp' };
  assert.deepEqual(parseLayerUrls(JSON.stringify(urls)), urls);
  for (const raw of [null, undefined, '', '{', 'null', '[]', '{}']) assert.equal(parseLayerUrls(raw), null);
  for (const key of Object.keys(urls)) {
    for (const invalid of [undefined, null, 42, [], ' ', '//external', 'javascript:void(0)', 'data:image/png,abc']) {
      assert.equal(parseLayerUrls(JSON.stringify({ ...urls, [key]: invalid })), null);
    }
  }
});

const invalidPaths = [undefined, null, 42, [], {}, '', ' ', 'https://example.org/a.webp', '//example.org/a.webp',
  'javascript:void(0)', 'data:image/webp,abc', '/a".webp', "/a'.webp", '/a\\b.webp', '/a b.webp', '/<a>.webp'];

test('winter layers require three local paths and discard unknown keys', () => {
  const urls = { midgroundDesktop: '/_astro/d.webp', midgroundMobile: './m.webp', cat: '/cat.webp?v=2' };
  assert.deepEqual(parseWinterLayerUrls(JSON.stringify({ ...urls, extra: 'ignored' })), urls);
  for (const raw of [null, undefined, '', '{', 'null', '[]', '{}', '"text"']) {
    assert.equal(parseWinterLayerUrls(raw), null);
  }
  for (const key of Object.keys(urls)) {
    for (const invalid of invalidPaths) {
      assert.equal(parseWinterLayerUrls(JSON.stringify({ ...urls, [key]: invalid })), null, key);
    }
  }
});

test('winter poster validates both raw attributes together, with root-relative dev paths only in DEV', () => {
  const src = '/_astro/winter-hero.A_1.webp', small = '/_astro/winter-hero.B-2.webp';
  const srcset = `${small} 780w, ${src} 1344w`;
  assert.deepEqual(parseWinterPoster(src, srcset), { src, srcset });
  const devSrc = '/_image?href=%2Fsrc%2Fwinter.webp&amp;w=1344';
  const devSet = `/src/small.webp 780w, ${devSrc} 1344w`;
  assert.deepEqual(parseWinterPoster(devSrc, devSet, true), { src: devSrc, srcset: devSet });
  for (const bad of [devSrc, '/winter.webp', '/_astro/sub/a.webp', '/_astro/a.png', `${src}?v=1`, '/_astro/&#34;.webp']) {
    assert.equal(parseWinterPoster(bad, srcset), null);
    assert.equal(parseWinterPoster(src, `${bad} 780w, ${src} 1344w`), null);
    assert.equal(parseWinterPoster(src, `${small} 780w, ${bad} 1344w`), null);
  }
  for (const dev of [false, true]) {
    for (const bad of [...invalidPaths, '{', './image.webp', '/a,b.webp']) {
      assert.equal(parseWinterPoster(bad, srcset, dev), null);
      assert.equal(parseWinterPoster(src, bad, dev), null);
      assert.equal(parseWinterPoster(src, `${bad} 780w, ${src} 1344w`, dev), null);
      assert.equal(parseWinterPoster(src, `${small} 780w, ${bad} 1344w`, dev), null);
    }
    for (const bad of [`${src} 1344w`, `${srcset}, ${src} 1600w`, `${src} 1344w, ${small} 780w`,
      `${small} 780w, ${src} 2x`, `${small} 780w,${src} 1344w`, `${srcset} `, JSON.stringify({ src, srcset })]) {
      assert.equal(parseWinterPoster(src, bad, dev), null, bad);
    }
  }
});

test('sky closes at midnight, never jumps, and keeps moving between keyframes', () => {
  const times = SKY_KEYFRAMES.map((k) => k.minutes);
  assert.ok(times.every((t, i) => !i || t > times[i - 1]));
  assert.deepEqual(sampleSkyAtmosphere(-0.25), sampleSkyAtmosphere(1439.75));
  assert.deepEqual(sampleSkyAtmosphere(0), sampleSkyAtmosphere(1440));
  const colors = (a) => [...a.skyStops, a.groundMultiply, a.heroFadeMid, a.pageBg, a.cloudTop, a.cloudBase].map(hexToRgb);
  let previous = colors(sampleSkyAtmosphere(1439));
  for (let m = 0; m < 1440; m++) {
    const current = colors(sampleSkyAtmosphere(m));
    current.forEach((rgb, i) => {
      for (const c of ['r', 'g', 'b']) assert.ok(Math.abs(rgb[c] - previous[i][c]) <= 5, `minute ${m}, color ${i}, ${c}`);
    });
    previous = current;
  }
  // 日落前后每 5 分钟都有可见变化，不会在关键帧处停顿
  for (let m = 1040; m < 1200; m += 5) {
    const [a, b] = [m, m + 5].map((t) => colors(sampleSkyAtmosphere(t)).slice(0, 4));
    assert.ok(Math.max(...a.map((v, i) => Math.abs(v.r - b[i].r) + Math.abs(v.g - b[i].g) + Math.abs(v.b - b[i].b))) >= 3, `minute ${m}`);
  }
  // 白天也在变：清晨、正午、傍晚前的天色互不相同
  assert.equal(new Set([480, 600, 735, 850, 960].map((m) => sampleSkyAtmosphere(m).skyStops.join())).size, 5);
});

test('sunset light comes from the sun side and the sun sets behind the hills', () => {
  const light = { atmo: sampleSkyAtmosphere(1105) };
  const near = skyColorAt(light, sunPosition(1105).x, 410);
  const far = skyColorAt(light, 1340, 410);
  assert.ok(near.r - near.b > far.r - far.b + 12, JSON.stringify({ near, far }));
  assert.ok(sunPosition(735).y < 0 && sunPosition(SCENE_DAY.sunset + 25).y > 440 && sunPosition(SCENE_DAY.sunrise - 25).y > 440);
  assert.ok(sunPosition(480).x < sunPosition(1000).x);
  // 上午升高时一直在标题左侧
  for (let m = 360; m < 735; m += 5) {
    const p = sunPosition(m);
    if (p.y > 40 && p.y < 260) assert.ok(p.x < 105, `minute ${m}: ${p.x}`);
  }
  const out = new Uint8ClampedArray(8 * 4 * 4);
  paintSky(light, 8, 4, out);
  assert.ok(out.every((v, i) => i % 4 !== 3 || v === 255));
});

test('scene controls stay readable even over white', (t) => {
  const { bg, bgAlpha, ink, accent } = SCENE_CONTROL_PALETTE;
  const surface = compositeOver(bg, bgAlpha, hexToRgb('#ffffff'));
  for (const [name, color] of Object.entries({ ink, accent })) {
    const ratio = contrastRatio(color, surface);
    t.diagnostic(`${name}: ${ratio}`);
    assert.ok(ratio >= 4.5);
  }
});

test('ground follows the scene light without fade stops', () => {
  assert.equal(HUB_GROUND_DAY, '#617245');
  for (const [m, expected] of [[1110, '#4a472a'], [1260, '#1c2822'], [1380, '#1c2721']]) {
    assert.equal(groundColor(sampleSkyAtmosphere(m)), expected);
  }
  const a = sampleSkyAtmosphere(735);
  for (const key of ['heroMaskStartPct', 'heroFadeStartPct', 'heroFadeMidPct']) assert.ok(!(key in a));
});

test('winter ground uses the same light on snow instead of grass', () => {
  assert.equal(groundColor(sampleSkyAtmosphere(750), 'winter'), HUB_GROUND_WINTER);
  assert.equal(groundColor(sampleSkyAtmosphere(1260), 'winter'), '#3f4c6c');
  for (const m of [750, 1110, 1260, 1380]) {
    const a = sampleSkyAtmosphere(m);
    assert.equal(groundColor(a, 'meadow'), groundColor(a));
  }
});

test('title, controls and at least one sky focus line stay readable over winter ground', () => {
  const { bg, bgAlpha, ink, accent } = SCENE_CONTROL_PALETTE;
  const focus = ['#f6f2ea', '#272420'].map(hexToRgb);
  for (const [minutes, sample] of [[750, '#dce4ef'], [1110, '#b8a8b2'], [1380, '#3a4863']]) {
    const a = sampleSkyAtmosphere(minutes);
    const [r, g, b] = a.scrimRgb.split(',').map(Number);
    for (const color of [sample, groundColor(a, 'winter')]) {
      const ground = hexToRgb(color);
      const title = compositeOver({ r, g, b }, a.scrimAlpha, ground);
      assert.ok(contrastRatio(hexToRgb(a.titleInk), title) >= 4.5, `title ${color}`);
      const controls = compositeOver(bg, bgAlpha, ground);
      for (const fg of [ink, accent]) assert.ok(contrastRatio(fg, controls) >= 4.5, `controls ${color}`);
      assert.ok(Math.max(...focus.map(line => contrastRatio(line, ground))) >= 3, `focus ${color}`);
    }
  }
});

test('title and nav stay readable at every minute', (t) => {
  assert.equal(contrastRatio(hexToRgb('#000000'), hexToRgb('#ffffff')), 21);
  assert.equal(relativeLuminance(hexToRgb('#ffffff')), 1);
  let title = 21, nav = 21, prev, flips = 0;
  for (let m = 0; m < 1440; m++) {
    const tracked = sampleSkyAtmosphere(m, prev);
    assert.equal(tracked.titleTone, resolveTitleTone(tracked.titleBgLuminance, prev));
    if (prev && prev !== tracked.titleTone) flips++;
    prev = tracked.titleTone;
    for (const a of [tracked, sampleSkyAtmosphere(m)]) {
      const [r, g, b] = a.scrimRgb.split(',').map(Number);
      const palette = HUB_NAV_PALETTE[a.titleTone];
      for (const x of [TITLE_REGION.x0, 270, TITLE_REGION.x1]) for (const y of [TITLE_REGION.y0, 155, TITLE_REGION.y1]) {
        const sky = skyColorAt({ atmo: a }, x, y);
        for (const bg of [sky, compositeOver(hexToRgb(a.cloudBase), 0.75 * a.cloudAlpha, sky)]) {
          title = Math.min(title, contrastRatio(hexToRgb(a.titleInk), compositeOver({ r, g, b }, a.scrimAlpha, bg)));
        }
      }
      for (const bg of a.skyStops.map(hexToRgb)) {
        nav = Math.min(nav, contrastRatio(palette.ink, compositeOver(palette.bg, palette.bgAlpha, bg)));
      }
      assert.ok(title >= 4.5 && nav >= 4.5, `minute ${m}: title ${title}, nav ${nav}`);
    }
  }
  assert.equal(flips, 2, '一天只在清晨和黄昏各换一次字色');
  t.diagnostic(`Minimum contrast: title ${title}, nav ${nav}`);
});

test('tone retains its state at both hysteresis boundaries', () => {
  for (const tone of ['day', 'night']) {
    for (const l of [0.19, 0.2, 0.22, 0.21, 0.19]) assert.equal(resolveTitleTone(l, tone), tone);
  }
  assert.equal(resolveTitleTone(0.189, 'day'), 'night');
  assert.equal(resolveTitleTone(0.221, 'night'), 'day');
  assert.equal(resolveTitleTone(0.205), 'day');
  assert.equal(resolveTitleTone(0.204), 'night');
});

test('poster window is inclusive and all night layers are disabled throughout', () => {
  for (let m = 0; m < 1440; m += 0.5) {
    const inside = m >= 480 && m <= 960;
    assert.equal(isDaylightPosterWindow(m), inside);
    assert.equal(isDaylightPosterWindow(m - 1440), inside);
    if (!inside) continue;
    const a = sampleSkyAtmosphere(m, 'night');
    assert.equal(groundColor(a), '#617245');
    assert.equal(a.titleTone, 'day');
    for (const key of ['groundMultiply', 'cloudTop', 'cloudBase']) assert.equal(a[key], '#ffffff');
    assert.equal(a.heroFadeMid, '#f6f2ea');
    assert.equal(a.pageBg, '#f6f2ea');
    for (const key of ['starAlpha', 'windowGlow', 'catRimGlow', 'cottageWarmLift', 'nightFactor', 'groundGlow']) {
      assert.equal(a[key], 0);
    }
  }
});

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const DEG = 180 / Math.PI;
const PLACES = { beijing: { lat: 39.9, lon: 116.4 }, sydney: { lat: -33.9, lon: 151.2 }, quito: { lat: -0.2, lon: -78.5 }, fiji: { lat: -18.1, lon: 178.4 } };

test('scene clock follows the real sunrise and sunset of the place', () => {
  const near = (actual, iso, tolerance = 6) => {
    const d = new Date(iso);
    const diff = ((actual - d.getUTCHours() * 60 - d.getUTCMinutes()) % 1440 + 2160) % 1440 - 720;
    assert.ok(Math.abs(diff) <= tolerance, `${iso}: 差 ${diff} 分钟`);
  };
  // 北京实际日落：冬至 16:53，夏至 19:46（东八区）
  near(solarTimes(PLACES.beijing, Date.parse('2026-12-22T04:00Z')).sunset, '2026-12-22T08:53Z');
  near(solarTimes(PLACES.beijing, Date.parse('2026-06-21T04:00Z')).sunset, '2026-06-21T11:46Z');
  // 悉尼夏至日（12 月）20:05 日落（夏令时 UTC+11）
  near(solarTimes(PLACES.sydney, Date.parse('2026-12-22T04:00Z')).sunset, '2026-12-22T09:05Z');
  for (const [name, place] of Object.entries(PLACES)) {
    for (const day of ['2026-12-22', '2026-03-20', '2026-06-21']) {
      const start = Date.parse(day + 'T00:00Z');
      const real = solarTimes(place, start);
      for (const k of ['nightEnd', 'sunrise', 'noon', 'sunset', 'nightStart']) {
        const at = Math.floor((start + place.lon / 360 * 864e5) / 864e5) * 864e5 + real[k] * 60000;
        assert.ok(Math.abs(toSceneMinutes(place, at) - SCENE_DAY[k]) < 1.5, `${name} ${day} ${k}`);
      }
      // 单调前进、跨午夜连续、一天恰好走一圈
      let total = 0;
      for (let m = 0; m < 1440; m++) {
        const step = (toSceneMinutes(place, start + (m + 1) * 60000) - toSceneMinutes(place, start + m * 60000) + 1440) % 1440;
        assert.ok(step > 0.3 && step < 4, `${name} ${day} 第 ${m} 分钟: ${step}`);
        total += step;
      }
      assert.ok(Math.abs(total - 1440) < 3, `${name} ${day}: ${total}`);
    }
  }
});

test('high latitudes stay finite, and a white night never turns fully dark', () => {
  for (const lat of [60, 70, 90, -65, -90]) {
    for (const day of ['2026-06-21', '2026-12-21', '2026-03-20']) {
      for (let m = 0; m < 1440; m += 5) {
        const scene = toSceneMinutes({ lat, lon: 25 }, Date.parse(day + 'T00:00Z') + m * 60000);
        assert.ok(scene >= 0 && scene < 1440, `${lat} ${day} ${m}: ${scene}`);
      }
    }
  }
  // 极夜：朗伊尔城整天全黑，特罗姆瑟正午是暮色，且一整天没有突变
  for (const [lat, lon, low, high] of [[78.2, 15.6, 1160, 1300], [69.6, 19, 1110, 1300]]) {
    const day = Array.from({ length: 1441 }, (_, m) => toSceneMinutes({ lat, lon }, Date.parse('2026-12-28T00:00Z') + m * 60000));
    assert.ok(day.every((s, i) => s >= low && s <= high && (!i || Math.abs(s - day[i - 1]) < 3)), `${lat}: ${Math.min(...day)}–${Math.max(...day)}`);
  }
  const darkest = (lat) => Math.max(...Array.from({ length: 288 }, (_, i) =>
    sampleSkyAtmosphere(toSceneMinutes({ lat, lon: 25 }, Date.parse('2026-06-21T00:00Z') + i * 300000)).starAlpha));
  assert.ok(darkest(60) < 0.7 && darkest(70) < 0.05 && darkest(40) > 0.99);
});

test('visitor place falls back to the time zone when missing, malformed or a proxy far away', () => {
  const y = new Date().getFullYear();
  const offset = -Math.max(new Date(y, 0, 1).getTimezoneOffset(), new Date(y, 6, 1).getTimezoneOffset()) / 4;
  const zone = ((offset + 180) % 360 + 360) % 360 - 180; // 东十二区以东绕回西经
  const here = `31.2,${zone}`;
  assert.deepEqual(resolvePlace(here), { lat: 31.2, lon: zone });
  for (const raw of [null, undefined, '', 'x', '31.2', '95,0', `31.2,${zone > 0 ? zone - 60 : zone + 60}`]) {
    const place = resolvePlace(raw);
    assert.ok(Math.abs(place.lat) === 35 && Math.abs(place.lon - zone) < 1e-9, `${raw}: ${JSON.stringify(place)}`);
  }
  assert.deepEqual(resolvePlace('-0.2,-78.5', true), { lat: -0.2, lon: -78.5 });
  const live = resolveSkyClock(resolvePlace(null), Date.now());
  assert.ok(live.sceneMinutes >= 0 && live.sceneMinutes < 1440);
});

test('moon and planets match NASA Horizons within 0.35 degrees', () => {
  // [地点, 时刻, 天体, 方位角, 高度角]：https://ssd.jpl.nasa.gov/horizons/ 查得（站心、无大气折射）
  const bodies = { 301: 'moon', 299: 0, 499: 1, 599: 2, 699: 3 };
  for (const [lat, lon, iso, id, az, alt] of [
    [40.7, -74, '2030-10-10T02:00Z', 299, 305.73, -39.71],
    [40.7, -74, '2030-10-10T02:00Z', 301, 142.57, 47.32],
    [40.7, -74, '2030-10-10T02:00Z', 499, 357.06, -38.23],
    [40.7, -74, '2030-10-10T02:00Z', 599, 261.18, -19.20],
    [40.7, -74, '2030-10-10T02:00Z', 699, 73.29, 10.88],
    [-0.2, -78.5, '2028-04-02T01:00Z', 299, 294.60, 16.22],
    [-0.2, -78.5, '2028-04-02T01:00Z', 301, 310.90, 47.73],
    [-0.2, -78.5, '2028-04-02T01:00Z', 499, 273.74, -27.66],
    [-0.2, -78.5, '2028-04-02T01:00Z', 599, 82.16, 45.67],
    [-0.2, -78.5, '2028-04-02T01:00Z', 699, 278.98, -9.93],
    [64.1, -21.9, '2027-02-18T22:00Z', 299, 343.33, -45.97],
    [64.1, -21.9, '2027-02-18T22:00Z', 301, 143.64, 42.92],
    [64.1, -21.9, '2027-02-18T22:00Z', 499, 112.85, 27.39],
    [64.1, -21.9, '2027-02-18T22:00Z', 599, 123.94, 31.84],
    [64.1, -21.9, '2027-02-18T22:00Z', 699, 266.49, 4.62],
    [31.2, 121.5, '2026-12-28T14:00Z', 299, 52.17, -65.28],
    [31.2, 121.5, '2026-12-28T14:00Z', 301, 83.45, 0.98],
    [31.2, 121.5, '2026-12-28T14:00Z', 499, 78.75, 2.59],
    [31.2, 121.5, '2026-12-28T14:00Z', 599, 83.01, 14.86],
    [31.2, 121.5, '2026-12-28T14:00Z', 699, 254.27, 25.85],
    [-33.9, 151.2, '2026-07-24T10:30Z', 299, 278.66, 2.04],
    [-33.9, 151.2, '2026-07-24T10:30Z', 301, 311.65, 78.72],
    [-33.9, 151.2, '2026-07-24T10:30Z', 499, 207.12, -77.79],
    [-33.9, 151.2, '2026-07-24T10:30Z', 599, 269.16, -37.79],
    [-33.9, 151.2, '2026-07-24T10:30Z', 699, 107.24, -29.57],
  ]) {
    const epochMs = Date.parse(iso);
    const frame = skyFrame({ lat, lon, epochMs });
    const system = solarSystem(epochMs, frame.up);
    const v = id === 301 ? system.moon : system.planets[bodies[id]].at;
    const facing = lat < 0 ? -1 : 1; // 南半球朝北看，前和右都反过来
    const [up, north, east] = [dot(v, frame.up), -dot(v, frame.ahead) * facing, -dot(v, frame.right) * facing];
    const [a, h] = [az / DEG, alt / DEG];
    const off = Math.acos(Math.min(1, up * Math.sin(h) + Math.cos(h) * (north * Math.cos(a) + east * Math.sin(a)))) * DEG;
    assert.ok(off < 0.35, `${iso} ${lat},${lon} ${id}: 差 ${off.toFixed(2)}°`);
  }
});

test('moon phase matches published new and full moons', () => {
  const lit = (iso) => { const s = solarSystem(Date.parse(iso), [0, 0, 0]); return (1 - dot(s.moon, s.sun)) / 2; };
  // 2026-08-12 日全食即新月；2026-08-28 月偏食即满月
  assert.ok(lit('2026-08-12T17:46Z') < 0.001 && lit('2026-08-28T04:13Z') > 0.998);
});

test('star lists decode, and Orion culminates in the south in winter but in the north from Sydney', () => {
  const stars = decodeStars(STAR_DATA);
  assert.equal(stars.length, STAR_COUNT);
  const dim = decodeFaint(faint.STAR_DATA);
  assert.equal(dim.length, faint.STAR_COUNT);
  assert.ok(dim.every(({ at, mag }) => Math.abs(Math.hypot(...at) - 1) < 1e-9 && mag >= 5.5 && mag <= 7.5));
  assert.ok(stars.every((s, i) => !i || s.mag >= stars[i - 1].mag));
  const find = (ra, dec) => stars.find(({ at }) => Math.hypot(((Math.atan2(at[1], at[0]) * DEG + 360) % 360 - ra) * Math.cos(dec / DEG), Math.asin(at[2]) * DEG - dec) < 0.15);
  const [sirius, betelgeuse, rigel] = [find(101.287, -16.716), find(88.793, 7.407), find(78.634, -8.202)];
  assert.equal(stars[0], sirius);
  assert.ok(betelgeuse.tint > rigel.tint, '参宿四偏红，参宿七偏蓝');
  const at = (star, clock) => { const o = { x: 0, y: 0, sinAlt: 0 }; assert.ok(project(star.at, skyFrame(clock), o, 200)); return o; };
  const clock = debugSkyClock(1350); // 1 月中旬 22:30
  const [b, r] = [at(betelgeuse, clock), at(rigel, clock)];
  assert.ok(b.y < r.y && b.x < r.x && r.x > 500 && r.x < 900 && r.y < 400, JSON.stringify({ b, r }));
  // 南半球看猎户座是倒过来的
  const south = { ...PLACES.sydney, epochMs: Date.parse('2027-01-17T11:30Z') };
  const [b2, r2] = [at(betelgeuse, south), at(rigel, south)];
  assert.ok(b2.y > r2.y && b2.x > r2.x, JSON.stringify({ b2, r2 }));
});

test('Milky Way lands where the real one is', () => {
  // 只在银心处点亮的贴图：画出来的亮点应和人马座 A* 的投影重合
  const map = { w: 720, h: 120, span: 60, data: new Uint8ClampedArray(720 * 120 * 4) };
  for (const x of [718, 719, 0, 1]) for (const y of [58, 59, 60, 61]) map.data.fill(255, (y * 720 + x) * 4, (y * 720 + x) * 4 + 3);
  const frame = skyFrame({ lat: 31.2, lon: 121.5, epochMs: Date.parse('2026-08-13T13:30Z') });
  const raster = { w: 672, h: 256, top: 0, skyH: 512, out: new Uint8ClampedArray(672 * 256 * 4) };
  paintMilkyWay(map, frame, raster, 0, 256, [0, 672], () => 1);
  let [sum, sx, sy] = [0, 0, 0];
  for (let i = 0; i < 672 * 256; i++) { const v = raster.out[i * 4]; if (v > 8) { sum += v; sx += v * (i % 672 + 0.5) * 2; sy += v * (Math.floor(i / 672) + 0.5) * 2; } }
  const o = { x: 0, y: 0, sinAlt: 0 };
  const [ra, dec] = [266.417 / DEG, -29.008 / DEG];
  assert.ok(project([Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)], frame, o));
  assert.ok(Math.hypot(sx / sum - o.x, sy / sum - o.y) < 4, JSON.stringify({ x: sx / sum, y: sy / sum, o }));
});

test('the cat is on the roof only when it is dark', () => {
  assert.deepEqual([0, 300, 1170, 1439].map(isRoofTime), [true, true, true, true]);
  assert.deepEqual([320, 735, 1110, 1150].map(isRoofTime), [false, false, false, false]);
});

test('sky clip keeps the summer polygon by default and accepts a separate winter outline', () => {
  const summer = 'polygon(0% 0%, 100% 0%, 100% 46.83%, 95.98% 44.44%, 94.35% 45.24%, 92.71% 48.41%, ' +
    '91.37% 51.59%, 89.29% 48.15%, 85.12% 40.08%, 71.43% 44.71%, 65.33% 53.97%, 64.58% 56.75%, ' +
    '59.15% 58.2%, 53.57% 56.61%, 49.11% 57.67%, 44.64% 59.26%, 38.69% 58.2%, 32.74% 56.35%, ' +
    '24.18% 57.54%, 21.21% 56.08%, 17.86% 55.69%, 13.39% 52.78%, 10.79% 52.65%, 7.81% 53.31%, 4.46% 54.1%, 0% 54.5%)';
  assert.equal(skyClipPath(), summer);
  assert.equal(skyClipPath(SKY_OUTLINE), summer);
  assert.notEqual(skyClipPath(SKY_OUTLINE_WINTER), summer);
  assert.equal(skyClipPath([[0, 378], [1344, 189]]), 'polygon(0% 0%, 100% 0%, 100% 25%, 0% 50%)');
});

test('clickable sky stops above the hills, roof and tree', async () => {
  const { data, info } = await sharp('src/assets/hub/midground-desktop.webp').raw().toBuffer({ resolveWithObject: true });
  const outline = (x) => {
    const i = Math.max(0, SKY_OUTLINE.findLastIndex(([px]) => px <= x));
    const [[x0, y0], [x1, y1]] = [SKY_OUTLINE[i], SKY_OUTLINE[Math.min(i + 1, SKY_OUTLINE.length - 1)]];
    return x1 === x0 ? y0 : y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
  };
  let worst = 0;
  for (let x = 0; x < info.width; x++) {
    let top = 0;
    while (data[(top * info.width + x) * 4 + 3] < 128) top++;
    assert.ok(outline(x) <= top + 6, `x=${x}: outline ${outline(x)}, ground ${top}`);
    worst = Math.max(worst, top - outline(x));
  }
  assert.ok(worst < 45, `天空有 ${worst}px 点不到`);
  assert.match(skyClipPath(), /^polygon\(0% 0%, 100% 0%, 100% [\d.]+%.*0% [\d.]+%\)$/);
});

test('debug time accepts only complete in-range clock values', () => {
  assert.equal(parseDebugSkyMinutes('?skyTime=00:00'), 0);
  assert.equal(parseDebugSkyMinutes('?x=1&skyTime=23%3A59%3A59'), 1439 + 59 / 60);
  for (const value of [null, undefined, '', '?x=12:00', '?skyTime=24:00', '?skyTime=1:00',
    '?skyTime=00:60', '?skyTime=12:00:60', '?skyTime=12:00x', '?skyTime=%ZZ']) {
    assert.equal(parseDebugSkyMinutes(value), null);
  }
});

test('window cores stay inside the cottage', () => {
  assert.deepEqual(COTTAGE_WINDOWS.map(w => w.id), ['main1', 'main2', 'main3', 'main4', 'attic']);
  for (const { x, y, w, h } of COTTAGE_WINDOWS) {
    assert.ok(x >= 867 && y >= 294 && x + w <= 1257 && y + h <= 536);
  }
});
