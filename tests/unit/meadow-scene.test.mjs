import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CAT_FOREGROUND_TUFT_ANCHORS, CAT_RIG, CLOUD_SPRITES, FLORA_SPRITES, GRASS_DENSITY_TIERS,
  MEADOW_ASSET_BUDGETS, MEADOW_EXCLUSION_ZONES, MEADOW_GRASS_BOUNDS, MEADOW_MOTION,
  computeCoverTransform, generateGrassTufts, getFocalPoint, getViewportTier,
  isInExclusionZone, isPointInRect, parseLayerUrls, resolveInitialPaused, sampleCatRigPose, sampleCloudX,
} from '../../src/config/meadow-scene.ts';

test('breakpoints and cover match CSS on both crop axes', () => {
  for (const [width, tier] of [[360, 'mobile'], [390, 'mobile'], [391, 'tablet'], [640, 'tablet'], [641, 'desktop'], [1280, 'desktop']]) {
    assert.equal(getViewportTier(width), tier);
    const focal = getFocalPoint(width);
    assert.deepEqual(focal, { fx: width <= 640 ? 0.62 : 0.5, fy: 0.54 });
    for (const height of [360, 844]) {
      const c = computeCoverTransform(width, height, focal);
      assert.equal(c.scale, Math.max(width / 1344, height / 756));
      assert.ok(Math.abs(c.offsetX + c.drawWidth * focal.fx - width * focal.fx) < 1e-9);
      assert.ok(Math.abs(c.offsetY + c.drawHeight * focal.fy - height * focal.fy) < 1e-9);
    }
  }
  assert.deepEqual(computeCoverTransform(100, 50, getFocalPoint(100), { width: 10, height: 10 }),
    { scale: 10, drawWidth: 100, drawHeight: 100, offsetX: 0, offsetY: -27 });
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
