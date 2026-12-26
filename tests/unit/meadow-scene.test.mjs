import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SKY_KEYFRAMES, HUB_NAV_PALETTE, COTTAGE_WINDOWS,
  sampleSkyAtmosphere, resolveTitleTone, isDaylightPosterWindow, parseDebugSkyMinutes,
  contrastRatio, compositeOver, hexToRgb, relativeLuminance, skyColorAt, paintSky, sunPosition, moonState,
  TITLE_REGION, SKY_OUTLINE, skyClipPath, readLocalMoment, resolveSkyClock, solarTimes, toSceneMinutes, debugSkyClock, SCENE_DAY,
  CAT_FOREGROUND_TUFT_ANCHORS, CAT_RIG, CLOUD_SPRITES, FLORA_SPRITES, GRASS_DENSITY_TIERS,
  MEADOW_ASSET_BUDGETS, MEADOW_EXCLUSION_ZONES, MEADOW_GRASS_BOUNDS, MEADOW_MOTION,
  computeCoverTransform, generateGrassTufts, getFocalPoint, getViewportTier,
  isInExclusionZone, isPointInRect, parseLayerUrls, resolveInitialPaused, sampleCatRigPose, sampleCloudX,
} from '../../src/config/meadow-scene.ts';
import { decodeStars, projectStar } from '../../src/config/meadow-stars.ts';
import { STAR_COUNT, STAR_DATA } from '../../src/config/star-catalog.ts';
import sharp from 'sharp';

test('breakpoints and cover match CSS on both crop axes', () => {
  for (const [width, tier] of [[360, 'mobile'], [390, 'mobile'], [391, 'tablet'], [640, 'tablet'], [641, 'desktop'], [1280, 'desktop']]) {
    assert.equal(getViewportTier(width), tier);
    const focal = getFocalPoint(width);
    assert.deepEqual(focal, { fx: width <= 640 ? 0.62 : 0.5, fy: 0.36 });
    for (const height of [360, 844]) {
      const c = computeCoverTransform(width, height, focal);
      assert.equal(c.scale, Math.max(width / 1344, height / 756));
      assert.ok(Math.abs(c.offsetX + c.drawWidth * focal.fx - width * focal.fx) < 1e-9);
      assert.ok(Math.abs(c.offsetY + c.drawHeight * focal.fy - height * focal.fy) < 1e-9);
    }
  }
  assert.deepEqual(computeCoverTransform(100, 50, getFocalPoint(100), { width: 10, height: 10 }),
    { scale: 10, drawWidth: 100, drawHeight: 100, offsetX: 0, offsetY: -18 });
});

test('system motion preference overrides playback memory', () => {
  for (const savedState of ['playing', 'paused', null]) {
    assert.equal(resolveInitialPaused({ prefersReducedMotion: true, savedState }), true);
    assert.equal(resolveInitialPaused({ prefersReducedMotion: false, savedState }), savedState === 'paused');
  }
});

test('exclusion zones include the cottage and cat and their borders', () => {
  assert.ok(isInExclusionZone(854, 530));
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

test('atlas rectangles fit their budgets and rig roots overlap', () => {
  for (const [sprites, rule] of [[CLOUD_SPRITES, MEADOW_ASSET_BUDGETS.clouds],
    [FLORA_SPRITES, MEADOW_ASSET_BUDGETS.floraAtlas], [Object.values(CAT_RIG.parts), MEADOW_ASSET_BUDGETS.catRig]]) {
    for (const { src } of sprites) {
      assert.ok(src.x >= 0 && src.y >= 0 && src.w > 0 && src.h > 0);
      assert.ok(src.x + src.w <= rule.width && src.y + src.h <= rule.height);
    }
  }
  for (const key of ['tail', 'earL', 'earR']) assert.ok(CAT_RIG.parts[key].overlapPx >= 8);
});

test('pose is seekable and all partial tail rotations stay bounded', () => {
  assert.equal(sampleCatRigPose(1.9).breathScaleY, 1.014);
  const initial = sampleCatRigPose(0);
  const peaks = [0, 0, 0];
  for (let i = 0; i <= 24000; i++) {
    const pose = sampleCatRigPose(i / 100);
    assert.ok(pose.breathScaleY >= 1 && pose.breathScaleY <= 1.014);
    let angle = 0;
    for (const segment of pose.tailSegmentDeg) {
      angle += segment;
      assert.ok(Math.abs(angle) <= 10);
    }
    assert.ok(pose.earLDeg >= 0 && pose.earLDeg <= 8 && pose.earRDeg >= 0 && pose.earRDeg <= 8);
    [Math.abs(angle), pose.earLDeg, pose.earRDeg].forEach((v, k) => { peaks[k] = Math.max(peaks[k], v); });
  }
  assert.ok(peaks.every(v => v > 7));
  assert.deepEqual(sampleCatRigPose(0), initial);
});

test('layer parser requires all five local asset paths', () => {
  const urls = { midgroundDesktop: '/_astro/d.webp', midgroundMobile: '/m.webp', clouds: './c.webp',
    floraAtlas: 'f.webp', catRig: '/cat.webp?v=2' };
  assert.deepEqual(parseLayerUrls(JSON.stringify(urls)), urls);
  for (const raw of [null, undefined, '', '{', 'null', '[]', '{}']) assert.equal(parseLayerUrls(raw), null);
  for (const key of Object.keys(urls)) {
    for (const invalid of [undefined, null, 42, [], ' ', '//external', 'javascript:void(0)', 'data:image/png,abc']) {
      assert.equal(parseLayerUrls(JSON.stringify({ ...urls, [key]: invalid })), null);
    }
  }
});

test('sky closes at midnight, never jumps, and keeps moving between keyframes', () => {
  const times = SKY_KEYFRAMES.map((k) => k.minutes);
  assert.ok(times.every((t, i) => !i || t > times[i - 1]));
  assert.deepEqual(sampleSkyAtmosphere(-0.25), sampleSkyAtmosphere(1439.75));
  assert.deepEqual(sampleSkyAtmosphere(0), sampleSkyAtmosphere(1440));
  const colors = (a) => [...a.skyStops, a.groundMultiply, a.heroFadeMid, a.cloudTop, a.cloudBase].map(hexToRgb);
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

test('title and nav stay readable on sky and clouds at every minute', (t) => {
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
    assert.equal(a.titleTone, 'day');
    for (const key of ['groundMultiply', 'cloudTop', 'cloudBase']) assert.equal(a[key], '#ffffff');
    assert.equal(a.heroFadeMid, '#f6f2ea');
    for (const key of ['starAlpha', 'windowGlow', 'catRimGlow', 'cottageWarmLift', 'nightFactor', 'groundGlow']) {
      assert.equal(a[key], 0);
    }
  }
});

const moment = (iso, offset, dst = 0, southern = false) => {
  const epochMs = Date.parse(iso);
  const local = new Date(epochMs + (offset + dst) * 60000);
  return {
    epochMs, clockMinutes: local.getUTCHours() * 60 + local.getUTCMinutes(),
    dayOfYear: Math.floor((local - Date.UTC(local.getUTCFullYear(), 0, 1)) / 86400000) + 1,
    standardOffsetMin: offset, dstMin: dst, southern,
  };
};

test('scene clock follows the real sunrise and sunset of the season', () => {
  // 北京实际日落：冬至约 16:53，夏至约 19:46；按时区中央经线估算，容差半小时
  const winter = solarTimes(moment('2026-12-22T04:00Z', 480));
  const summer = solarTimes(moment('2026-06-21T04:00Z', 480));
  assert.ok(Math.abs(winter.sunset - (16 * 60 + 53)) < 30 && Math.abs(summer.sunset - (19 * 60 + 46)) < 30);
  // 夏令时只平移钟面，南半球季节相反
  assert.ok(Math.abs(solarTimes(moment('2026-06-21T04:00Z', 0, 60)).noon - 782) < 3);
  const south = solarTimes(moment('2026-12-22T04:00Z', 600, 0, true));
  assert.ok(south.sunset - south.sunrise > 14 * 60);
  for (const day of ['2026-12-22', '2026-03-20', '2026-06-21']) {
    const at = (min) => ({ ...moment(day + 'T04:00Z', 480), clockMinutes: min });
    const real = solarTimes(at(0));
    for (const k of ['nightEnd', 'sunrise', 'noon', 'sunset', 'nightStart']) {
      assert.ok(Math.abs(toSceneMinutes(at(real[k])) - SCENE_DAY[k]) < 1e-6, `${day} ${k}`);
    }
    // 单调前进、跨午夜连续、一天恰好走一圈
    let total = 0;
    for (let m = 0; m < 1440; m++) {
      const step = (toSceneMinutes(at(m + 1)) - toSceneMinutes(at(m)) + 1440) % 1440;
      assert.ok(step > 0.4 && step < 2.5, `${day} minute ${m}: ${step}`);
      total += step;
    }
    assert.ok(Math.abs(total - 1440) < 1e-6);
  }
  const live = resolveSkyClock(readLocalMoment(Date.now()));
  assert.ok(live.sceneMinutes >= 0 && live.sceneMinutes < 1440 && live.moonAge >= 0 && live.moonAge < 1);
});

test('moon phase and sidereal time match published values', () => {
  // 2026-08-12 日全食即新月；2026-08-28 月偏食即满月（平均朔望月允许约 0.6 天误差）
  const age = (iso) => resolveSkyClock(moment(iso, 0)).moonAge;
  const nearNew = age('2026-08-12T17:46Z');
  assert.ok(Math.min(nearNew, 1 - nearNew) < 0.025, `${nearNew}`);
  assert.ok(Math.abs(age('2026-08-28T04:13Z') - 0.5) < 0.025);
  // J2000 历元格林尼治平恒星时 18.697 h
  assert.ok(Math.abs(resolveSkyClock(moment('2000-01-01T12:00Z', 0)).siderealRad * 12 / Math.PI - 18.6974) < 0.001);
  assert.equal(moonState(0, 0).visible, false);
  assert.ok(moonState(0, 0.5).visible && moonState(0, 0.5).lit > 0.99);
  assert.ok(moonState(1150, 0.2).visible && !moonState(120, 0.2).visible);
});

test('moon never crosses the hero text, whatever the layout', () => {
  // 参考坐标里的文字框：桌面、平板/横屏手机、竖屏手机
  for (const text of [TITLE_REGION, { x0: 60, y0: 150, x1: 760, y1: 360 }, { x0: 590, y0: 100, x1: 975, y1: 270 }]) {
    for (let m = 0; m < 1440; m++) {
      const moon = moonState(m, 0.5, text);
      if (!moon.visible) continue;
      const inside = moon.x > text.x0 - 18 && moon.x < text.x1 + 18 && moon.y > text.y0 - 18 && moon.y < text.y1 + 14;
      assert.ok(!inside, JSON.stringify({ m, moon, text }));
    }
  }
});

test('star catalogue decodes and Orion culminates in the south in winter', () => {
  const stars = decodeStars(STAR_DATA);
  assert.equal(stars.length, STAR_COUNT);
  assert.ok(stars.every((s, i) => !i || s.mag >= stars[i - 1].mag));
  const deg = (s) => [(Math.atan2(s.sinRa, s.cosRa) * 180 / Math.PI + 360) % 360, Math.asin(s.sinDec) * 180 / Math.PI];
  const find = (ra, dec) => stars.find((s) => Math.hypot((deg(s)[0] - ra) * s.cosDec, deg(s)[1] - dec) < 0.15);
  const [sirius, betelgeuse, rigel] = [find(101.287, -16.716), find(88.793, 7.407), find(78.634, -8.202)];
  assert.equal(stars[0], sirius);
  assert.ok(betelgeuse.tint > rigel.tint, '参宿四偏红，参宿七偏蓝');
  const { siderealRad } = debugSkyClock(1350); // 1 月中旬 22:30
  const at = (star) => { const o = { x: 0, y: 0, sinAlt: 0 }; assert.ok(projectStar(star, Math.sin(siderealRad), Math.cos(siderealRad), o)); return o; };
  const [b, r] = [at(betelgeuse), at(rigel)];
  assert.ok(b.y < r.y && b.x < r.x && r.x > 500 && r.x < 900 && r.y < 400, JSON.stringify({ b, r }));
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

test('cat breath counter-scales and only the tail slows to 80% at night', () => {
  assert.equal(MEADOW_ASSET_BUDGETS.catRig.maxBytes, 28 * 1024);
  assert.equal(sampleCatRigPose(1.9).breathScaleX, 0.996);
  assert.deepEqual(sampleCatRigPose(-1), sampleCatRigPose(0));
  assert.deepEqual(sampleCatRigPose(1), sampleCatRigPose(1, 0));
  // At one quarter of the swing, smoothstep gives 5/32 of a turn.
  const angle = 2 * Math.PI * 5 / 32;
  const normalizedPeak = Math.max(...Array.from({ length: 10001 }, (_, i) => {
    const x = Math.PI * i / 10000;
    return 0.82 * Math.sin(x) + 0.18 * Math.sin(2 * x);
  }));
  const expected = 2 * (0.82 * Math.sin(angle) + 0.18 * Math.sin(2 * angle)) / normalizedPeak;
  assert.ok(Math.abs(sampleCatRigPose(0.8).tailSegmentDeg[0] - expected) < 1e-6);
  assert.notDeepEqual(sampleCatRigPose(1).tailSegmentDeg, sampleCatRigPose(1, 1).tailSegmentDeg);
  for (let i = 0; i <= 2000; i++) {
    const t = i / 40;
    const u = (1 - Math.cos(2 * Math.PI * t / 3.8)) / 2;
    for (const factor of [-1, 0.5, 1, 2]) {
      const pose = sampleCatRigPose(t, factor);
      assert.equal(pose.breathScaleX, 1 - 0.004 * u);
      assert.equal(pose.breathScaleY, 1 + 0.014 * u);
      const pace = 1 - 0.2 * Math.min(1, Math.max(0, factor));
      assert.deepEqual(pose.tailSegmentDeg, sampleCatRigPose(t * pace).tailSegmentDeg);
      let sum = 0;
      for (const angle of pose.tailSegmentDeg) {
        sum += angle;
        assert.ok(Math.abs(angle) <= 10 && Math.abs(sum) <= 10);
      }
    }
  }
});
