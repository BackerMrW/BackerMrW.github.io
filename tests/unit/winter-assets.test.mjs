// 依赖最终冬季素材的断言：地面底色、天空轮廓、抠图、体积、图集，以及雪地反光的形状
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import sharp from 'sharp';
import { HUB_GROUND_WINTER, MEADOW_REF, SKY_OUTLINE_WINTER, WINTER_ASSET_BUDGETS, hexToRgb } from '../../src/config/meadow-scene.ts';
import { WINTER_CAT_ATLAS, createWinter } from '../../src/scripts/meadow-winter.ts';

const DIR = 'src/assets/hub/';
const pixels = (file) => sharp(DIR + file).raw().toBuffer({ resolveWithObject: true });
const { posterDesktop, posterMobile, midgroundDesktop, midgroundMobile, cat } = WINTER_ASSET_BUDGETS;

test('冬季地面底色等于海报最后一行的平均色，每通道差不超过 4', async () => {
  const { data, info } = await pixels(posterDesktop.filename);
  const want = hexToRgb(HUB_GROUND_WINTER);
  for (const [c, key] of ['r', 'g', 'b'].entries()) {
    let sum = 0;
    for (let x = 0; x < info.width; x++) sum += data[((info.height - 1) * info.width + x) * info.channels + c];
    assert.ok(Math.abs(sum / info.width - want[key]) <= 4, `${key}: ${sum / info.width} / ${want[key]}`);
  }
});

test('冬季可点天空停在雪坡、屋顶和雪松之上，漏掉的天空不到 45px', async (t) => {
  const { data, info } = await pixels(midgroundDesktop.filename);
  const outline = (x) => {
    const i = Math.min(SKY_OUTLINE_WINTER.length - 2, SKY_OUTLINE_WINTER.findLastIndex(([px]) => px <= x));
    const [[x0, y0], [x1, y1]] = [SKY_OUTLINE_WINTER[i], SKY_OUTLINE_WINTER[i + 1]];
    return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
  };
  let worst = 0, over = -Infinity;
  for (let x = 0; x < info.width; x++) {
    let top = 0;
    while (data[(top * info.width + x) * 4 + 3] < 128) top++;
    assert.ok(outline(x) <= top + 6, `x=${x}: 轮廓 ${outline(x)}，地面 ${top}`);
    worst = Math.max(worst, top - outline(x));
    over = Math.max(over, outline(x) - top);
  }
  t.diagnostic(`最多压到地面 ${over.toFixed(1)}px，最多漏掉天空 ${worst.toFixed(1)}px`);
  assert.ok(worst < 45, `天空有 ${worst}px 点不到`);
});

test('冬季素材的尺寸、透明度、体积合规，不带元数据', async () => {
  const check = async (input, rule) => {
    const meta = await sharp(input).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height, meta.hasAlpha], ['webp', rule.width, rule.height, rule.alpha], rule.filename);
    assert.ok(!meta.exif && !meta.xmp && !meta.iptc, rule.filename);
    const { length } = Buffer.isBuffer(input) ? input : await readFile(input);
    assert.ok(length <= rule.maxBytes, `${rule.filename}: ${length} 字节`);
  };
  for (const rule of [posterDesktop, midgroundDesktop, midgroundMobile, cat]) await check(DIR + rule.filename, rule);
  // 780 宽的海报由构建生成，这里按同样的尺寸抽检
  await check(await sharp(DIR + posterDesktop.filename).resize(posterMobile.width, posterMobile.height).webp({ quality: 80 }).toBuffer(), posterMobile);
});

test('中景屋檐左下方没有残留白昼天色', async () => {
  // 檐角到墙角之间应能看到天空；抠图漏掉这一块时，夜里会露出一条灰白
  for (const { filename, width } of [midgroundDesktop, midgroundMobile]) {
    const { data, info } = await pixels(filename);
    const k = width / MEADOW_REF.width;
    for (let y = 420; y <= 430; y++) for (let x = 889; x <= 896; x++) {
      const alpha = data[(Math.floor(y * k) * info.width + Math.floor(x * k)) * 4 + 3];
      assert.ok(alpha < 32, `${filename} (${x}, ${y}) alpha=${alpha}`);
    }
  }
});

test('冬猫图集：蹲猫、坐猫、毛垫各有内容，区域之外全透明', async () => {
  const { data, info } = await pixels(cat.filename);
  const inside = (r, x, y) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
  const solid = Object.fromEntries(Object.keys(WINTER_CAT_ATLAS).map((k) => [k, 0]));
  let stray = 0;
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
    if (data[(y * info.width + x) * 4 + 3] < 24) continue;
    const name = Object.keys(WINTER_CAT_ATLAS).find((k) => inside(WINTER_CAT_ATLAS[k], x, y));
    if (name) solid[name]++;
    else stray++;
  }
  assert.equal(stray, 0, `区域外有 ${stray} 个可见像素`);
  for (const [name, n] of Object.entries(solid)) {
    const { w, h } = WINTER_CAT_ATLAS[name];
    assert.ok(n > w * h * 0.25, `${name} 只有 ${n} 个可见像素`);
  }
});

test('窗灯在雪地上的反光四边都淡到 0，不留矩形硬边', () => {
  // 只需要记录画法，不需要真的画布
  const had = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => null }) };
  try {
    const m = { x: 0, y: 0, sx: 1, sy: 1 };
    const calls = [];
    let gradient, stops;
    const ctx = {
      save() {}, restore() {},
      translate(x, y) { m.x += x * m.sx; m.y += y * m.sy; },
      scale(x, y) { m.sx *= x; m.sy *= y; },
      createRadialGradient: (x0, y0, r0, x1, y1, r1) => {
        gradient = { x1, y1, r1 };
        stops = [];
        return { addColorStop: (at, color) => stops.push([at, color]) };
      },
      fillRect: (...rect) => calls.push(rect),
    };
    const winter = createWinter({});
    winter.drawGlow(ctx, 0);
    assert.equal(calls.length, 0, '没有灯就不画');
    winter.drawGlow(ctx, 1);
    assert.equal(ctx.globalCompositeOperation, 'screen', '只提亮，不发脏');
    assert.equal(calls.length, 1);
    const [x, y, w, h] = calls[0];
    assert.ok(gradient.x1 - x >= gradient.r1 && x + w - gradient.x1 >= gradient.r1, '左右被截断');
    assert.ok(gradient.y1 - y >= gradient.r1 && y + h - gradient.y1 >= gradient.r1, '上下被截断');
    assert.deepEqual([stops.at(-1)[0], /, 0\)$/.test(stops.at(-1)[1])], [1, true]);
    assert.ok(m.y > 480 && m.y < 600 && m.sy < m.sx, '压扁的椭圆落在屋前');
  } finally {
    globalThis.document = had;
  }
});
