import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { importAstroPhoto, parseDurationSeconds, resolveSourceInput, slugifyCode } from '../../scripts/import-astro-photo.mjs';

// Windows 上 libvips 缓存会短暂持有临时目录句柄，关闭缓存避免测试清理 EPERM
sharp.cache(false);

function makeFixtureRoot() {
  const dir = mkdtempSync(join(tmpdir(), 'astro-import-'));
  mkdirSync(join(dir, 'src', 'assets', 'photos'), { recursive: true });
  mkdirSync(join(dir, 'src', 'content', 'photos'), { recursive: true });
  mkdirSync(join(dir, 'src', 'config'), { recursive: true });
  mkdirSync(join(dir, 'public'), { recursive: true });
  writeFileSync(
    join(dir, 'src', 'content', 'photos', 'm42.md'),
    `---\ncode: M42\nname: 猎户座大星云\nexposureSeconds: 9240\nimage: ../../assets/photos/m42.jpg\nalt: 旧图注\norder: 1\nfeatured: true\ntopics:\n  - m42\n  - deep-sky\n---\n`,
  );
  writeFileSync(
    join(dir, 'src', 'config', 'topic-visuals.ts'),
    `const M42_BLUR =\n  'data:image/webp;base64,OLD_PLACEHOLDER';\nexport const TOPIC_ART = { m42: M42_BLUR };\n`,
  );
  return dir;
}

test('曝光时长解析支持秒数与中英文时分秒格式', () => {
  assert.equal(parseDurationSeconds(9240), 9240);
  assert.equal(parseDurationSeconds('540'), 540);
  assert.equal(parseDurationSeconds('2h34m'), 9240);
  assert.equal(parseDurationSeconds('1小时 25分 30秒'), 5130);
  assert.equal(parseDurationSeconds('2.5h'), 9000);
  // Long unit spellings must be matched before their single-letter prefixes.
  assert.equal(parseDurationSeconds('1小时7分钟'), 4020);
  assert.equal(parseDurationSeconds('25分钟'), 1500);
  assert.equal(parseDurationSeconds('25 minutes'), 1500);
  assert.equal(parseDurationSeconds('1 hour 7 minutes'), 4020);
  assert.equal(parseDurationSeconds('1hr 7mins 30secs'), 4050);
  assert.equal(parseDurationSeconds('30 seconds'), 30);
  assert.throws(() => parseDurationSeconds('25分钟abc'));
  assert.throws(() => parseDurationSeconds('25 minutesx'));
  assert.throws(() => parseDurationSeconds('0'));
  assert.throws(() => parseDurationSeconds('abc'));
});

test('编号规范化生成合法 slug', () => {
  assert.equal(slugifyCode('SH2-190'), 'sh2-190');
  assert.equal(slugifyCode('NGC 7331'), 'ngc7331');
  assert.equal(slugifyCode('M 42'), 'm42');
  assert.throws(() => slugifyCode('   '));
});

test('更新 M42：剥离 EXIF、保留未传字段并自动同步 M42_BLUR 模糊小样', async () => {
  const root = makeFixtureRoot();
  const srcDir = mkdtempSync(join(tmpdir(), 'astro-src-'));
  try {
    // 构造一个带 EXIF 的 16-bit TIFF 目录，模拟 astroimg 运行输出目录
    const tifPath = join(srcDir, 'final_rgb_16bit.tif');
    await sharp({ create: { width: 480, height: 320, channels: 3, background: { r: 210, g: 80, b: 140 } } })
      .tiff()
      .withExif({ IFD0: { Make: 'ZWO', Model: 'ASI2600MC' } })
      .toFile(tifPath);
    writeFileSync(join(srcDir, 'run.json'), JSON.stringify({ source: 'D:/astro/m42.xisf' }));

    const resolved = resolveSourceInput(srcDir);
    assert.equal(resolved.imagePath, tifPath);
    assert.equal(resolved.runMeta.source, 'D:/astro/m42.xisf');

    const res = await importAstroPhoto({
      root,
      src: srcDir,
      slug: 'm42',
      exposure: '3h10m',
    });
    assert.equal(res.mode, 'update');
    assert.equal(res.exposureSeconds, 11400);
    assert.equal(res.outSize, '480x320'); // 原图更小，绝不放大
    assert.equal(res.metadataClean, true);

    const meta = await sharp(join(root, 'src', 'assets', 'photos', 'm42.jpg')).metadata();
    assert.equal(meta.format, 'jpeg');
    assert.ok(!meta.exif && !meta.xmp && !meta.iptc);

    const md = readFileSync(join(root, 'src', 'content', 'photos', 'm42.md'), 'utf8');
    assert.match(md, /code: M42/);
    assert.match(md, /name: 猎户座大星云/);
    assert.match(md, /exposureSeconds: 11400/);
    assert.match(md, /alt: 旧图注/);
    assert.match(md, /featured: true/);

    const visuals = readFileSync(join(root, 'src', 'config', 'topic-visuals.ts'), 'utf8');
    assert.doesNotMatch(visuals, /OLD_PLACEHOLDER/);
    assert.match(visuals, /data:image\/webp;base64,/);

    // Repeating exactly the same command must not confuse an unchanged blur with a missing constant.
    const repeated = await importAstroPhoto({ root, src: srcDir, slug: 'm42', exposure: '3h10m' });
    assert.equal(repeated.exposureSeconds, 11400);
    assert.equal(readFileSync(join(root, 'src', 'config', 'topic-visuals.ts'), 'utf8'), visuals);
    assert.equal(readFileSync(join(root, 'src', 'content', 'photos', 'm42.md'), 'utf8'), md);
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    rmSync(srcDir, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('更新 M31 与 M42 时同步全部派生图（登录侧图、竖屏首图、入口卡片、OG 封面）', async () => {
  const root = makeFixtureRoot();
  const srcDir = mkdtempSync(join(tmpdir(), 'astro-src-'));
  try {
    mkdirSync(join(root, 'src', 'assets', 'app'), { recursive: true });
    mkdirSync(join(root, 'src', 'components'), { recursive: true });
    writeFileSync(join(root, 'src', 'assets', 'app', 'm42-entry.webp'), 'old');
    writeFileSync(join(root, 'src', 'assets', 'app', 'm31-gate.webp'), 'old');
    writeFileSync(join(root, 'src', 'assets', 'photos', 'm31-portrait.jpg'), 'old');
    writeFileSync(join(root, 'public', 'og.jpg'), 'old');
    writeFileSync(
      join(root, 'src', 'content', 'photos', 'm31.md'),
      `---\ncode: M31\nname: 仙女座星系\nexposureSeconds: 540\nimage: ../../assets/photos/m31.jpg\nalt: 旧 M31\norder: 3\nhero: true\ntopics:\n  - m31\n  - deep-sky\n---\n`,
    );
    writeFileSync(
      join(root, 'src', 'components', 'M31Picture.astro'),
      `const blurWide = 'data:image/webp;base64,OLD_W';\nconst blurTall = 'data:image/webp;base64,OLD_T';\n`,
    );

    const m42Src = join(srcDir, 'm42.png');
    await sharp({ create: { width: 1200, height: 800, channels: 3, background: { r: 220, g: 70, b: 120 } } }).png().toFile(m42Src);
    const m42Res = await importAstroPhoto({ root, src: m42Src, slug: 'm42', exposure: 9240 });
    assert.equal(m42Res.exposureSeconds, 9240);
    assert.ok(m42Res.updatedFiles.includes('src/assets/app/m42-entry.webp'));
    const entryMeta = await sharp(join(root, 'src', 'assets', 'app', 'm42-entry.webp')).metadata();
    assert.equal(`${entryMeta.width}x${entryMeta.height}`, '760x570');
    assert.equal(entryMeta.format, 'webp');

    const m31Src = join(srcDir, 'm31.png');
    await sharp({ create: { width: 2400, height: 1600, channels: 3, background: { r: 180, g: 160, b: 130 } } }).png().toFile(m31Src);
    const m31Res = await importAstroPhoto({ root, src: m31Src, slug: 'm31', exposure: '5m' });
    assert.equal(m31Res.exposureSeconds, 300);
    for (const f of [
      'src/assets/photos/m31.jpg',
      'src/assets/photos/m31-portrait.jpg',
      'src/components/M31Picture.astro',
      'src/assets/app/m31-gate.webp',
      'public/og.jpg',
    ]) {
      assert.ok(m31Res.updatedFiles.includes(f), `missing ${f}`);
    }
    const gateMeta = await sharp(join(root, 'src', 'assets', 'app', 'm31-gate.webp')).metadata();
    assert.equal(`${gateMeta.width}x${gateMeta.height}`, '920x1315');
    assert.equal(gateMeta.format, 'webp');
    const portraitMeta = await sharp(join(root, 'src', 'assets', 'photos', 'm31-portrait.jpg')).metadata();
    assert.equal(`${portraitMeta.width}x${portraitMeta.height}`, '1122x1604');
    const ogMeta = await sharp(join(root, 'public', 'og.jpg')).metadata();
    assert.equal(`${ogMeta.width}x${ogMeta.height}`, '1200x630');
    const picText = readFileSync(join(root, 'src', 'components', 'M31Picture.astro'), 'utf8');
    assert.doesNotMatch(picText, /OLD_W|OLD_T/);

    // The updated derivative pipeline is also safe to rerun with the same source.
    const outputs = m31Res.updatedFiles.map((f) => join(root, f));
    const before = outputs.map((f) => readFileSync(f));
    await importAstroPhoto({ root, src: m31Src, slug: 'm31', exposure: '5m' });
    assert.deepEqual(outputs.map((f) => readFileSync(f)), before);
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    rmSync(srcDir, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('新增未收录目标：自动分配 order、归入 deep-sky，dry-run 不落盘', async () => {
  const root = makeFixtureRoot();
  const srcDir = mkdtempSync(join(tmpdir(), 'astro-src-'));
  try {
    const pngPath = join(srcDir, 'sh2-190.png');
    await sharp({ create: { width: 4000, height: 2666, channels: 3, background: { r: 160, g: 40, b: 60 } } })
      .png()
      .toFile(pngPath);

    const dry = await importAstroPhoto({
      root,
      src: pngPath,
      code: 'SH2-190',
      name: '心脏星云',
      exposure: '4h',
      alt: '心脏星云 SH2-190：红色电离氢发射星云与中央星团',
      dryRun: true,
    });
    assert.equal(dry.mode, 'create');
    assert.equal(dry.slug, 'sh2-190');
    assert.equal(dry.outSize, '3200x2133'); // 超过 3200px 等比缩到 3200px
    assert.equal(dry.order, 2);
    assert.deepEqual(dry.topics, ['deep-sky']);
    assert.equal(existsSync(join(root, 'src', 'assets', 'photos', 'sh2-190.jpg')), false);

    const real = await importAstroPhoto({
      root,
      src: pngPath,
      code: 'SH2-190',
      name: '心脏星云',
      exposure: '4h',
      alt: '心脏星云 SH2-190：红色电离氢发射星云与中央星团',
    });
    assert.equal(real.mode, 'create');
    assert.equal(existsSync(join(root, 'src', 'assets', 'photos', 'sh2-190.jpg')), true);
    const md = readFileSync(join(root, 'src', 'content', 'photos', 'sh2-190.md'), 'utf8');
    assert.match(md, /code: SH2-190/);
    assert.match(md, /exposureSeconds: 14400/);
    assert.match(md, /order: 2/);
    assert.match(md, /- deep-sky/);
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    rmSync(srcDir, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('更新已有照片必须明确提供曝光时长，dry-run 与实际导入均不得沿用旧值或写入文件', async () => {
  const root = makeFixtureRoot();
  const srcDir = mkdtempSync(join(tmpdir(), 'astro-src-'));
  try {
    const pngPath = join(srcDir, 'new-m42.png');
    await sharp({ create: { width: 64, height: 48, channels: 3, background: 'red' } }).png().toFile(pngPath);
    const mdPath = join(root, 'src', 'content', 'photos', 'm42.md');
    const jpgPath = join(root, 'src', 'assets', 'photos', 'm42.jpg');
    const visualsPath = join(root, 'src', 'config', 'topic-visuals.ts');
    await sharp({ create: { width: 64, height: 48, channels: 3, background: 'blue' } }).jpeg().toFile(jpgPath);
    const before = [mdPath, jpgPath, visualsPath].map((p) => readFileSync(p));
    for (const dryRun of [true, false]) {
      await assert.rejects(importAstroPhoto({ root, src: pngPath, slug: 'm42', dryRun }), /--exposure/);
      assert.deepEqual([mdPath, jpgPath, visualsPath].map((p) => readFileSync(p)), before);
    }
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    rmSync(srcDir, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('M31 宽图与竖图连续导入相同成片时可重复执行，真实缺失常量仍报错', async () => {
  const root = makeFixtureRoot();
  const srcDir = mkdtempSync(join(tmpdir(), 'astro-src-'));
  try {
    const wide = join(srcDir, 'wide.png');
    const tall = join(srcDir, 'tall.png');
    await sharp({ create: { width: 64, height: 48, channels: 3, background: 'red' } }).png().toFile(wide);
    await sharp({ create: { width: 48, height: 64, channels: 3, background: 'blue' } }).png().toFile(tall);
    mkdirSync(join(root, 'src', 'components'), { recursive: true });
    const picPath = join(root, 'src', 'components', 'M31Picture.astro');
    writeFileSync(picPath, "const blurWide = 'data:image/webp;base64,OLD_WIDE';\nconst blurTall = 'data:image/webp;base64,OLD_TALL';\n");
    const options = { root, src: wide, portrait: tall, code: 'M31', name: '仙女座星系', exposure: '1h', alt: 'M31 星系' };
    await importAstroPhoto(options);
    const first = readFileSync(picPath, 'utf8');
    assert.doesNotMatch(first, /OLD_WIDE|OLD_TALL/);
    await importAstroPhoto(options);
    assert.equal(readFileSync(picPath, 'utf8'), first);
    writeFileSync(picPath, first.replace(/const blurTall = [^\n]+\n/, ''));
    await assert.rejects(importAstroPhoto(options), /Failed to locate blurTall/);
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    rmSync(srcDir, { recursive: true, force: true, maxRetries: 3 });
  }
});
