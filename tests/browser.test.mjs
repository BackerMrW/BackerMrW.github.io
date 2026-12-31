// 在真实浏览器里检查首页和 /agn/。默认用 Chrome，本机可设 BROWSER_CHANNEL=msedge
import assert from 'node:assert/strict';
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { after, afterEach, before, describe, test } from 'node:test';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import {
  SKY_OUTLINE_WINTER, computeCoverTransform, getFocalPoint, groundColor, hexToRgb, parseWinterPoster, relativeLuminance, sampleSkyAtmosphere,
} from '../src/config/meadow-scene.ts';
import { ASTRO_TOPICS, openingText, topicPath } from '../src/config/astro-topics.ts';
import { formatExposure } from '../src/scripts/format.ts';

/** 从 src/content/photos/*.md 读取照片清单，导入新成片或更新曝光后测试自动同步 */
function readPhotoCatalog() {
  const dir = 'src/content/photos';
  return readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .map((f) => {
      const text = readFileSync(join(dir, f), 'utf8');
      const field = (k) => text.match(new RegExp(`^${k}:\\s*(.+)$`, 'm'))?.[1]?.trim().replace(/^['"]|['"]$/g, '');
      const topics = [...(text.match(/^topics:\s*\r?\n((?:\s*-\s*.+\r?\n?)*)/m)?.[1] ?? '').matchAll(/^\s*-\s*(.+)$/gm)].map((m) => m[1].trim());
      return {
        slug: f.replace(/\.md$/, ''),
        code: field('code'),
        name: field('name'),
        exposureSeconds: Number(field('exposureSeconds')),
        order: Number(field('order')),
        hero: field('hero') === 'true',
        topics: topics.length ? topics : ['deep-sky'],
      };
    })
    .sort((a, b) => a.order - b.order);
}
const PHOTO_CATALOG = readPhotoCatalog();
const HERO_PHOTO = PHOTO_CATALOG.find((p) => p.hero);
const GALLERY_PHOTOS = PHOTO_CATALOG;
const ASTRO_PHOTO_CODES = [HERO_PHOTO.code, ...GALLERY_PHOTOS.map((p) => p.code)];
const DEEP_SKY_CODES = PHOTO_CATALOG.filter((p) => p.topics.includes('deep-sky')).map((p) => p.code);

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.avif': 'image/avif', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.txt': 'text/plain' };
// @astrojs/cloudflare@15 的客户端静态产物根目录
const DIST_CLIENT = '.cloudflare/output/v1/workers/default/assets';
let server, base, browser;

/** 和 src/worker.ts 同一规则：地址整组通过校验，才把标记和海报一起换成冬季 */
function toWinter(html) {
  const [hero] = html.match(/<section\b[^>]*\sid="meadow-hero"[^>]*>/);
  const [img] = html.match(/<img\b[^>]*\sid="meadow-poster"[^>]*>/);
  const attr = (name) => hero.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
  const poster = parseWinterPoster(attr('data-winter-src'), attr('data-winter-srcset'));
  assert.ok(poster, '构建页的冬季海报地址没有通过校验');
  return html
    .replace(hero, hero.replace('data-season="meadow"', 'data-season="winter"'))
    .replace(img, img.replace(/\ssrc="[^"]*"/, ` src="${poster.src}"`).replace(/\ssrcset="[^"]*"/, ` srcset="${poster.srcset}"`));
}

/** 本机静态服务器；onRequest 供需要数请求次数的测试使用 */
async function serve(onRequest) {
  const instance = createServer((req, res) => {
    onRequest?.(req);
    const { pathname, searchParams } = new URL(req.url, 'http://x');
    if (pathname === '/' && searchParams.get('season') === 'winter') {
      const body = Buffer.from(toWinter(readFileSync(join(DIST_CLIENT, 'index.html'), 'utf8')));
      res.writeHead(200, { 'content-type': types['.html'], 'content-length': body.length, 'cache-control': 'private, no-store' });
      res.end(body);
      return;
    }
    let file = join(DIST_CLIENT, normalize(decodeURIComponent(pathname)));
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    const found = existsSync(file);
    if (!found) file = join(DIST_CLIENT, '404.html');
    const headers = { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'content-length': statSync(file).size };
    if (extname(file) === '.html') headers['cache-control'] = 'private, no-store'; // 和线上一致
    res.writeHead(found ? 200 : 404, headers);
    createReadStream(file).pipe(res);
  });
  await new Promise((r) => instance.listen(0, '127.0.0.1', r));
  return { origin: `http://127.0.0.1:${instance.address().port}`, close: () => instance.close() };
}

before(async () => {
  server = await serve();
  base = server.origin;
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL ?? 'chrome',
    args: ['--enable-unsafe-swiftshader'], // CI 没有显卡，/agn/ 用软件 WebGL
  });
});
after(async () => {
  await browser?.close();
  server?.close();
});

async function open(path = '/', { init, origin = base, ...options } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, ...options });
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  const errors = [];
  const requests = [];
  const responses = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('request', (r) => requests.push(r.url()));
  page.on('response', (r) => responses.push(r));
  await page.goto(origin + path, { waitUntil: 'networkidle' });
  return { context, page, errors, requests, responses };
}
// 只查界面时不真的画，CI 的软件渲染太慢；真实出画面由单独一项测试负责
const skipDrawing = () => { WebGLRenderingContext.prototype.drawArrays = () => {}; };
// 同上，但装成慢显卡，播放和拖动时会降清晰度
const slowGpu = () => {
  WebGLRenderingContext.prototype.drawArrays = () => {};
  WebGLRenderingContext.prototype.readPixels = () => { const end = performance.now() + 20; while (performance.now() < end); };
};
const clickPlay = async (page) => {
  await page.waitForFunction(() => !document.getElementById('btnPlay').disabled, null, { timeout: 90000 });
  await page.evaluate(() => document.getElementById('btnPlay').click());
};
/** 截图里按像素取相对亮度 */
const luminanceMap = async (png) => {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const linear = (v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  const at = (x, y) => {
    const i = (y * info.width + x) * 3;
    return 0.2126 * linear(data[i]) + 0.7152 * linear(data[i + 1]) + 0.0722 * linear(data[i + 2]);
  };
  return { at, width: info.width, height: info.height };
};
const apart = (a, b) => a.x + a.width <= b.x + 0.5 || b.x + b.width <= a.x + 0.5 || a.y + a.height <= b.y + 0.5 || b.y + b.height <= a.y + 0.5;
/** 等动态画面完全显现，文字换色的过渡也结束 */
const settled = async (page) => {
  await page.waitForSelector('#meadow-canvas.is-ready');
  await page.waitForFunction(() => getComputedStyle(document.getElementById('meadow-canvas')).opacity === '1' && !document.getAnimations().some((a) => a.playState === 'running'));
};
/** 首屏画布此刻的画面 */
const canvasUrl = (page) => page.evaluate(() => document.getElementById('meadow-canvas').toDataURL());
/** 参考坐标 → 视口坐标，与页面共用同一套换算 */
const placeIn = (width, height) => {
  const xf = computeCoverTransform(width, height, getFocalPoint(width <= 640 || width / height <= 1.1, width / height >= 1.8));
  return { ...xf, to: (x, y) => [xf.offsetX + x * xf.scale, xf.offsetY + y * xf.scale] };
};
/** 橘色像素；夏天要和黄绿的草分开，多看一条红绿差 */
const orange = (r, g, b) => r - b >= 90;
const furry = (r, g, b) => r - b >= 70 && r - g >= 34;
/** 截图里橘猫像素的外框（CSS 像素）；box 为参考坐标范围 */
const orangeBox = async (page, view, [x, y, w, h], dpr = 1, match = orange) => {
  const [left, top] = view.to(x, y);
  const clip = { x: Math.floor(left), y: Math.floor(top), width: Math.ceil(w * view.scale), height: Math.ceil(h * view.scale) };
  const { data, info } = await sharp(await page.screenshot({ clip })).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let count = 0, x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let j = 0; j < info.height; j++) for (let i = 0; i < info.width; i++) {
    const [r, g, b] = data.subarray((j * info.width + i) * 3);
    if (!match(r, g, b)) continue;
    count++;
    x0 = Math.min(x0, i); x1 = Math.max(x1, i); y0 = Math.min(y0, j); y1 = Math.max(y1, j);
  }
  return { count, box: [x0, y0, x1, y1].map((v) => v / dpr) };
};
const SUMMER_LAWN_CAT = [794, 484, 82, 74];
/** 记下小猫每次画的是图集第几帧：两张图集的宽度各不相同，格子为正方形 */
const watchCat = () => {
  window.catFrames = [];
  const { drawImage } = CanvasRenderingContext2D.prototype;
  CanvasRenderingContext2D.prototype.drawImage = function (img, ...rest) {
    const cell = { 864: 144, 1120: 160 }[img.naturalWidth];
    if (cell && rest.length === 8 && rest[2] === cell && rest[3] === cell) window.catFrames.push((rest[1] / cell) * (img.naturalWidth / cell) + rest[0] / cell);
    return drawImage.call(this, img, ...rest);
  };
};
/** 夏冬共用。frames：第一次点击应依次画出的帧；hold：在哪一帧按暂停 */
function catActionTests(season, frames, hold) {
  const url = `/?season=${season}&skyTime=12:30`;
  const deduped = (page) => page.evaluate(() => window.catFrames.filter((f, i, all) => f !== all[i - 1]));

  test('小猫动作播到一半暂停：画面完全定住；恢复后从同一帧接着播完，回到静止', async () => {
    const { context, page, errors } = await open(url, { init: watchCat });
    await settled(page);
    await page.evaluate(() => { window.catFrames = []; });
    await page.waitForFunction(() => window.catFrames.length > 2);
    await page.mouse.click(...placeIn(1280, 720).to(822, 530));
    // 在画出这一帧的同一次任务里按暂停，慢机器上也不会错过
    await page.evaluate((hold) => new Promise((done) => {
      const check = () => {
        if (window.catFrames.at(-1) !== hold) return requestAnimationFrame(check);
        document.getElementById('breeze-toggle').click();
        done();
      };
      check();
    }), hold);
    assert.equal(await page.locator('#breeze-toggle').innerText(), '恢复动态');
    const frozen = await canvasUrl(page);
    await page.waitForTimeout(400);
    assert.equal(await canvasUrl(page), frozen, '暂停时画面不变');
    assert.equal(await page.evaluate(() => window.catFrames.at(-1)), hold);
    await page.locator('#breeze-toggle').click();
    await page.waitForFunction((n) => window.catFrames.filter((f, i, all) => f !== all[i - 1]).length >= n, frames.length);
    await page.waitForTimeout(300);
    assert.deepEqual(await deduped(page), frames, '暂停前后连起来正好是完整的一条动作');
    assert.deepEqual(errors, []);
    await context.close();
  });

  test('动态开关和小猫的热区重叠时，点它只切换开关，不逗猫', async () => {
    const { context, page, errors } = await open(url, { init: watchCat });
    await settled(page);
    const toggle = page.locator('#breeze-toggle');
    const at = placeIn(1280, 720).to(822, 530);
    const press = () => toggle.evaluate((el, [x, y]) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y })), at);
    await page.evaluate(() => { window.catFrames = []; });
    await press();
    assert.equal(await toggle.innerText(), '恢复动态');
    await press();
    assert.equal(await toggle.innerText(), '暂停动态');
    const seen = await page.evaluate(() => window.catFrames.length);
    await page.waitForFunction((n) => window.catFrames.length > n + 5, seen);
    await page.waitForTimeout(300);
    assert.deepEqual(await deduped(page), [0], '猫没有动');
    // 同一个位置直接点猫会有反应，说明上面确实落在热区里
    await page.mouse.click(...at);
    await page.waitForFunction((f) => window.catFrames.at(-1) === f, frames[1]);
    assert.equal(new URL(page.url()).pathname, '/');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

const canvasData = (page) => page.evaluate(() => [...document.querySelectorAll('#sky canvas')].map((c) => c.toDataURL()).join());

describe('框架主页 /', { concurrency: 4 }, () => {
  test('采用 hearth 暖纸主题，顶栏无重复品牌，天文只从天空进入', async () => {
    const { context, page, errors } = await open('/');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'hearth');
    assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#f6f2ea');
    assert.equal(await page.locator('header').innerText().then((t) => t.includes('BackerMrW')), false);
    assert.equal(await page.locator('h1').innerText(), 'BackerMrW');
    assert.deepEqual(
      await page.locator('header nav[aria-label="站点导航"] a').evaluateAll((els) => els.map((a) => [a.textContent.trim(), a.getAttribute('href')])),
      [['账户', '/account']],
    );
    assert.equal(await page.locator('.topic-card').count(), 0, '天文不再单独列卡片');
    assert.equal(await page.locator('#sky-link').getAttribute('href'), '/astro/');
    assert.equal(await page.locator('a[href="/agn/"]').count(), 0, '活动星系核示意归入天文页');
    assert.equal(await page.locator('main h1').count(), 1);
    assert.deepEqual(errors, []);
    await context.close();
  });

  for (const [width, height] of [[360, 740], [390, 844], [640, 800], [768, 1024], [1280, 720], [1440, 900], [844, 390]]) {
    test(`${width}×${height}：白天夜里画面都铺满、四边无白框，控件与标题、导航不重叠`, async () => {
      for (const [time, ground, brightest] of [['12:30', 'rgb(97, 114, 69)', 0.3], ['23:00', 'rgb(28, 39, 33)', 0.06]]) {
        const { context, page, errors } = await open('/?skyTime=' + time, { viewport: { width, height } });
        await settled(page);
        const fit = await page.evaluate(() => {
          const hero = document.getElementById('meadow-hero').getBoundingClientRect();
          const stage = document.querySelector('.meadow-stage');
          const root = document.documentElement;
          return {
            top: hero.top, left: hero.left, right: innerWidth - hero.right, bottom: innerHeight - hero.bottom,
            overX: root.scrollWidth - innerWidth, overY: root.scrollHeight - innerHeight,
            ground: getComputedStyle(root).backgroundColor,
            mask: getComputedStyle(stage).maskImage, after: getComputedStyle(stage, '::after').content,
          };
        });
        const where = `${time} ${JSON.stringify(fit)}`;
        assert.equal(fit.top, 0, where);
        for (const v of [fit.left, fit.right, fit.bottom]) assert.ok(Math.abs(v) <= 1, where);
        assert.ok(fit.overX <= 1 && fit.overY <= 1, where);
        assert.equal(fit.ground, ground, '页面底色要接着草地');
        assert.deepEqual([fit.mask, fit.after], ['none', 'none'], '底部不再渐隐');

        // 纸色亮度约 0.89。草地里有白花，所以看整行平均
        const shot = await luminanceMap(await page.screenshot());
        for (let y = shot.height - 12; y < shot.height; y++) {
          let sum = 0;
          for (let x = 0; x < shot.width; x++) sum += shot.at(x, y);
          assert.ok(sum / shot.width <= brightest, `${time} 第 ${y} 行亮度 ${(sum / shot.width).toFixed(3)}`);
        }

        const [nav, copy, controls, button] = await Promise.all(['.hub-nav', '.hero-copy', '.scene-controls', '#breeze-toggle'].map((q) => page.locator(q).boundingBox()));
        const boxes = JSON.stringify({ nav, copy, controls, button });
        assert.ok(nav && copy && controls && button, boxes);
        assert.ok(apart(nav, copy) && apart(controls, copy) && apart(controls, nav), `有重叠 ${boxes}`);
        assert.ok(controls.x >= 0 && controls.y >= 0, boxes);
        assert.ok(width - controls.x - controls.width >= 16 && height - controls.y - controls.height >= 16, `离边太近 ${boxes}`);
        assert.ok(button.width >= 44 && button.height >= 44, `按钮太小 ${boxes}`);
        assert.deepEqual(errors, []);
        await context.close();
      }
    });
  }

  test('首页没有 GitHub 链接，天文页页脚仍有', async () => {
    const { context, page } = await open('/');
    assert.equal(await page.locator('a[href*="github.com"]').count(), 0);
    await page.goto(base + '/astro/');
    assert.ok(await page.locator('footer a[href*="github.com"]').first().isVisible());
    await context.close();
  });

  test('点「本站不设追踪」没有反应，不会穿到后面的画面', async () => {
    const { context, page, errors } = await open('/?skyTime=12:30');
    await readyToFly(page);
    await page.evaluate(() => new MutationObserver(() => { window.flew = true; }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] }));
    const note = await page.locator('.scene-controls .note').boundingBox();
    const [x, y] = [note.x + note.width / 2, note.y + note.height / 2];
    assert.equal(await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y).closest('.scene-controls'), [x, y]), true);
    await page.mouse.click(x, y);
    await page.waitForTimeout(400);
    assert.equal(page.url(), base + '/?skyTime=12:30');
    assert.equal(await page.evaluate(() => window.flew), undefined);
    assert.equal(await page.locator('#breeze-toggle').innerText(), '暂停动态');
    assert.deepEqual(errors, []);
    await context.close();
  });

  for (const [width, height, time] of [[1440, 900, '12:30'], [1440, 900, '18:56'], [390, 844, '23:00']]) {
    test(`${width}×${height} ${time}：下方有卡片时，底色接卡片区无接缝，控件在过渡带上方`, async () => {
      // 目前没有真实的卡片，切换状态并插入占位卡片区，同时校验实际像素接缝
      const { context, page } = await open('/?skyTime=' + time, { viewport: { width, height } });
      await settled(page);
      const got = await page.evaluate(() => {
        const hub = document.querySelector('.hub-page');
        hub.dataset.hasMore = 'true';
        const more = document.createElement('div');
        more.style.height = '240px';
        document.getElementById('main').appendChild(more);
        const swatch = document.body.appendChild(document.createElement('i'));
        swatch.style.color = getComputedStyle(document.documentElement).getPropertyValue('--hub-bg');
        const hero = document.getElementById('meadow-hero').getBoundingClientRect();
        const result = {
          page: getComputedStyle(document.documentElement).backgroundColor, cards: getComputedStyle(swatch).color,
          mask: getComputedStyle(document.querySelector('.meadow-stage')).maskImage,
          heroBottom: Math.round(hero.bottom),
          lift: hero.bottom - document.querySelector('.scene-controls').getBoundingClientRect().bottom,
        };
        swatch.remove();
        return result;
      });
      const band = Math.min(40, Math.max(24, width * 0.04));
      assert.equal(got.page, got.cards);
      assert.notEqual(got.mask, 'none');
      assert.ok(Math.abs(got.lift - band - 16) <= 1, JSON.stringify(got));
      // 校验首屏最后一行与卡片区起始行的实际合成像素，确保白天、暮色 18:56 与深夜均无接缝
      const { data, info } = await sharp(await page.screenshot()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const rowAvg = (y) => [0, 1, 2].map((c) => {
        let sum = 0;
        for (let x = 0; x < info.width; x++) sum += data[(y * info.width + x) * 3 + c];
        return sum / info.width;
      });
      const above = rowAvg(got.heroBottom - 1), below = rowAvg(got.heroBottom + 2);
      const delta = Math.max(...above.map((v, i) => Math.abs(v - below[i])));
      assert.ok(delta <= 4, `接缝色差 ${delta.toFixed(2)} (${above} vs ${below})`);
      await context.close();
    });
  }

  test('右下角控件在白天、黄昏、夜里都看得清', async () => {
    for (const time of ['12:30', '18:30', '23:00']) {
      const { context, page } = await open('/?skyTime=' + time);
      await settled(page);
      const ink = await page.locator('.scene-controls').evaluateAll(([el]) => [...el.children].map((c) => getComputedStyle(c).color));
      assert.deepEqual(ink, ['rgb(246, 242, 234)', 'rgb(246, 242, 234)']);
      const box = await page.locator('.scene-controls').boundingBox();
      await page.addStyleTag({ content: '.scene-controls * { color: transparent !important; transition: none !important }' });
      // 可见的底上下各缩进 5px，再避开 1px 描边和两端圆角
      const shot = await luminanceMap(await page.screenshot({ clip: { x: box.x + 12, y: box.y + 7, width: box.width - 24, height: box.height - 14 } }));
      let brightest = 0;
      for (let y = 0; y < shot.height; y++) for (let x = 0; x < shot.width; x++) brightest = Math.max(brightest, shot.at(x, y));
      const text = (await luminanceMap(await sharp({ create: { width: 1, height: 1, channels: 3, background: '#f6f2ea' } }).png().toBuffer())).at(0, 0);
      const ratio = (text + 0.05) / (brightest + 0.05);
      assert.ok(ratio >= 4.5, `${time} 对比度 ${ratio.toFixed(2)}`);
      await context.close();
    }
  });

  test('390×844 手机夜里首次加载不超过 500 KB、无第三方请求且不请求 midground-desktop', async (t) => {
    const { context, page, requests, responses, errors } = await open('/?skyTime=23:00', {
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
    });
    await page.waitForSelector('#meadow-canvas.is-ready');
    // 抬头过渡的代码空闲时才下载，也算进首次加载
    await page.waitForFunction(() => ['star-faint', 'sky-flight', 'starfield-draw'].every((name) => performance.getEntriesByType('resource').some((e) => e.name.includes(name))));
    await page.waitForLoadState('networkidle');
    let total = 0;
    for (const url of requests) assert.ok(url.startsWith('data:') || new URL(url).origin === base, url);
    assert.equal(
      requests.some((u) => u.includes('midground-desktop')),
      false,
      `移动端不应请求 midground-desktop: ${requests.join(', ')}`,
    );
    assert.ok(requests.some((u) => u.includes('midground-mobile')), '移动端应请求 midground-mobile');
    for (const r of responses) {
      total += Number(r.headers()['content-length'] ?? 0);
    }
    t.diagnostic(`夏季手机夜间首次加载 ${(total / 1024).toFixed(1)} KB`);
    assert.ok(total > 0 && total <= 500 * 1024, `${Math.round(total / 1024)} KB`);
    assert.deepEqual(errors, []);
    await context.close();
  });

  test('Canvas2D 淡入接管成功，动态开关可暂停定格、resize 不崩溃、恢复并跨刷新记忆', async () => {
    const { context, page, errors } = await open('/');
    const canvas = page.locator('#meadow-canvas');
    const poster = page.locator('#meadow-poster');
    const toggle = page.locator('#breeze-toggle');
    await page.waitForSelector('#meadow-canvas.is-ready');
    await toggle.waitFor({ state: 'visible' });

    assert.equal(await canvas.getAttribute('aria-hidden'), 'true');
    assert.equal(await poster.getAttribute('aria-hidden'), 'true');
    assert.equal((await toggle.innerText()).trim(), '暂停动态');
    assert.equal(await page.getByRole('button', { name: '暂停动态', exact: true }).count(), 1);
    assert.deepEqual(await toggle.evaluate((b) => [b.getAttribute('aria-pressed'), b.getAttribute('aria-label')]), [null, null]);

    // 点击暂停：定格当前帧，且 resize 后不崩溃
    await toggle.click();
    assert.equal((await toggle.innerText()).trim(), '恢复动态');
    assert.equal(await page.getByRole('button', { name: '恢复动态', exact: true }).count(), 1);
    assert.deepEqual(await toggle.evaluate((b) => [b.getAttribute('aria-pressed'), b.getAttribute('aria-label')]), [null, null]);

    const frozen1 = await page.evaluate(() => document.getElementById('meadow-canvas').toDataURL());
    await page.waitForTimeout(300);
    const frozen2 = await page.evaluate(() => document.getElementById('meadow-canvas').toDataURL());
    assert.equal(frozen2, frozen1, '暂停态应定格在当前帧');

    const widthBefore = await canvas.evaluate((el) => el.width);
    await page.setViewportSize({ width: 960, height: 640 });
    await page.waitForFunction((w) => document.getElementById('meadow-canvas').width !== w, widthBefore); // 慢机器上换尺寸会晚一点
    const resized1 = await page.evaluate(() => document.getElementById('meadow-canvas').toDataURL());
    await page.waitForTimeout(250);
    const resized2 = await page.evaluate(() => document.getElementById('meadow-canvas').toDataURL());
    assert.equal(resized2, resized1, '暂停态 resize 后仍应停留在冻结帧');

    // 跨刷新记忆暂停状态
    await page.reload({ waitUntil: 'networkidle' });
    await toggle.waitFor({ state: 'visible' });
    assert.equal((await toggle.innerText()).trim(), '恢复动态');

    // 再次点击恢复：淡入接管并恢复动态
    await toggle.click();
    await page.waitForSelector('#meadow-canvas.is-ready');
    assert.equal((await toggle.innerText()).trim(), '暂停动态');

    assert.deepEqual(errors, []);
    await context.close();
  });

  test('prefers-reduced-motion: reduce 优先级高于 localStorage playing，白昼窗内（?skyTime=12:30）默认静图且 0 次分层纹理请求', async () => {
    const { context, page, requests, errors } = await open('/?skyTime=12:30', {
      reducedMotion: 'reduce',
      init: () => {
        try {
          localStorage.setItem('backermrw:breeze', 'playing');
        } catch {}
      },
    });
    const toggle = page.locator('#breeze-toggle');
    await toggle.waitFor({ state: 'visible' });
    assert.equal(await page.locator('#meadow-hero').getAttribute('data-sky-tone'), 'day');
    assert.equal(await page.locator('#meadow-hero').getAttribute('data-sky-phase'), 'day');
    assert.equal((await toggle.innerText()).trim(), '恢复动态');
    assert.equal(
      await page.locator('#meadow-canvas').evaluate((el) => el.classList.contains('is-ready')),
      false,
    );
    for (const token of ['midground-desktop', 'midground-mobile', 'clouds', 'flora-atlas', 'cat-summer-sheet']) {
      assert.equal(
        requests.some((u) => u.includes(token)),
        false,
        `reduce 模式下白昼窗内不应拉取 ${token}`,
      );
    }
    assert.deepEqual(errors, []);
    await context.close();
  });

  test('prefers-reduced-motion: reduce 策略 A：白昼窗外（?skyTime=23:00）渲染单帧静态夜景且无持续 rAF，动态开关可恢复动态', async () => {
    const { context, page, requests, errors } = await open('/?skyTime=23:00', {
      reducedMotion: 'reduce',
    });
    const toggle = page.locator('#breeze-toggle');
    await page.waitForSelector('#meadow-canvas.is-ready');
    await toggle.waitFor({ state: 'visible' });

    assert.equal(await page.locator('#meadow-hero').getAttribute('data-sky-tone'), 'night');
    assert.equal(await page.locator('#meadow-hero').getAttribute('data-sky-phase'), 'night');
    assert.equal((await toggle.innerText()).trim(), '恢复动态');
    for (const token of ['midground-desktop', 'clouds', 'flora-atlas', 'cat-summer-sheet']) {
      assert.ok(
        requests.some((u) => u.includes(token)),
        `reduce 模式下白昼窗外应按需拉取 ${token}`,
      );
    }

    const frame1 = await page.evaluate(() => document.getElementById('meadow-canvas').toDataURL());
    await page.waitForTimeout(400);
    const frame2 = await page.evaluate(() => document.getElementById('meadow-canvas').toDataURL());
    assert.equal(frame2, frame1, 'reduce 窗外模式渲染 1 帧静态夜景后不应有持续 rAF 推进');

    // 点击动态开关可恢复动态
    await toggle.click();
    assert.equal((await toggle.innerText()).trim(), '暂停动态');

    assert.deepEqual(errors, []);
    await context.close();
  });

  test('多时刻昼夜切换（12:30 / 18:30 / 23:00）：画布就绪、属性正确、夜间标题与深靛毛玻璃胶囊对比度可读且零报错', async () => {
    const parseRgba = (cssColor) => {
      const m = cssColor.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
      assert.ok(m, `无法解析颜色: ${cssColor}`);
      return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
    };
    const relLum = ({ r, g, b }) => {
      const toLin = (c) => {
        const s = c / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
    };
    const contrast = (c1, c2) => {
      const [hi, lo] = [relLum(c1), relLum(c2)].sort((a, b) => b - a);
      return (hi + 0.05) / (lo + 0.05);
    };

    // 1. 白昼 12:30
    {
      const { context, page, errors } = await open('/?skyTime=12:30');
      await page.waitForSelector('#meadow-canvas.is-ready');
      assert.equal(await page.locator('#meadow-hero').getAttribute('data-sky-tone'), 'day');
      assert.equal(await page.locator('#meadow-hero').getAttribute('data-sky-phase'), 'day');
      const h1Color = await page.locator('.hero-copy h1').evaluate((el) => getComputedStyle(el).color);
      assert.equal(h1Color, 'rgb(39, 36, 32)');
      assert.deepEqual(errors, []);
      await context.close();
    }

    // 2. 黄昏 18:30
    {
      const { context, page, errors } = await open('/?skyTime=18:30');
      await page.waitForSelector('#meadow-canvas.is-ready');
      assert.equal(await page.locator('#meadow-hero').getAttribute('data-sky-phase'), 'dusk');
      assert.deepEqual(errors, []);
      await context.close();
    }

    // 3. 深夜 23:00
    {
      const { context, page, errors } = await open('/?skyTime=23:00');
      await page.waitForSelector('#meadow-canvas.is-ready');
      assert.equal(await page.locator('#meadow-hero').getAttribute('data-sky-tone'), 'night');
      assert.equal(await page.locator('#meadow-hero').getAttribute('data-sky-phase'), 'night');

      // 等待 0.6s CSS 过渡到达稳态
      await page.waitForFunction(() => {
        const h1 = document.querySelector('.hero-copy h1');
        const nav = document.querySelector('.hub-nav');
        const link = document.querySelector('.hub-nav a');
        return (
          h1 &&
          nav &&
          link &&
          getComputedStyle(h1).color === 'rgb(246, 242, 234)' &&
          getComputedStyle(link).color === 'rgb(246, 242, 234)' &&
          getComputedStyle(nav).backgroundColor.startsWith('rgba(18, 28, 46,')
        );
      });

      const styles = await page.evaluate(() => ({
        h1Color: getComputedStyle(document.querySelector('.hero-copy h1')).color,
        navBg: getComputedStyle(document.querySelector('.hub-nav')).backgroundColor,
        navLinkColor: getComputedStyle(document.querySelector('.hub-nav a')).color,
      }));
      const navBg = parseRgba(styles.navBg);
      const navInk = parseRgba(styles.navLinkColor);
      const h1Ink = parseRgba(styles.h1Color);
      assert.ok(navBg.r <= 25 && navBg.g <= 35 && navBg.b >= 40 && navBg.a >= 0.68, `夜间胶囊背景异常: ${styles.navBg}`);
      assert.ok(contrast(navInk, navBg) >= 4.5, `夜间胶囊对比度不足: ${contrast(navInk, navBg).toFixed(2)}`);
      assert.ok(contrast(h1Ink, { r: 14, g: 22, b: 38 }) >= 4.5, `夜间标题对比度不足: ${contrast(h1Ink, { r: 14, g: 22, b: 38 }).toFixed(2)}`);
      assert.deepEqual(errors, []);
      await context.close();
    }
  });

  for (const [width, height] of [[1280, 720], [1920, 1080], [390, 844], [844, 390]]) {
    test(`${width}×${height}：点击区只覆盖天空，草地、房子和账户入口不受影响`, async () => {
      const { context, page, errors } = await open('/?skyTime=12:30', { viewport: { width, height } });
      const hits = await page.evaluate(() => {
        const hero = document.getElementById('meadow-hero').getBoundingClientRect();
        const narrow = innerWidth <= 640;
        const scale = Math.max(hero.width / 1344, hero.height / 756);
        const at = (x, y) => {
          const px = hero.left + (hero.width - 1344 * scale) * (narrow ? 0.72 : 0.5) + x * scale;
          const py = hero.top + (hero.height - 756 * scale) * (innerWidth / innerHeight >= 9 / 5 ? 0.7 : 0.36) + y * scale;
          return document.elementFromPoint(px, py)?.closest('a')?.id ?? '';
        };
        const h1 = document.querySelector('.hero-copy h1').getBoundingClientRect();
        const nav = document.querySelector('.hub-nav a').getBoundingClientRect();
        const link = (el) => el?.closest('a')?.getAttribute('href') ?? '';
        return {
          sky: [[720, 300], [760, 390], [880, 250]].map(([x, y]) => at(x, y)),
          ground: [[720, 500], [850, 515], [900, 450], [940, 400]].map(([x, y]) => at(x, y)),
          title: link(document.elementFromPoint(h1.left + 20, h1.top + h1.height / 2)),
          nav: link(document.elementFromPoint(nav.left + nav.width / 2, nav.top + nav.height / 2)),
        };
      });
      assert.deepEqual(hits.sky, ['sky-link', 'sky-link', 'sky-link']);
      assert.deepEqual(hits.ground, ['', '', '', '']);
      assert.equal(hits.title, '/astro/', '标题后面也是天空');
      assert.equal(hits.nav, '/account');
      assert.deepEqual(errors, []);
      await context.close();
    });
  }

  const FLYING = () => document.documentElement.classList.contains('is-looking-up');
  /** 等首屏接管、过渡代码也下载好 */
  const readyToFly = async (page) => {
    await page.waitForSelector('#meadow-canvas.is-ready');
    await page.waitForFunction(() => performance.getEntriesByType('resource').some((e) => e.name.includes('sky-flight')));
  };

  test('点天空抬头进入 /astro/：没碰天空前不取 M31，返回后首页复原；键盘同样可用', async () => {
    const { context, page, errors, requests } = await open('/?skyTime=18:30');
    await readyToFly(page);
    assert.equal(requests.some((u) => /\/m31/.test(u)), false, '没有进入意图时不应请求 M31');
    await page.mouse.click(700, 200);
    await page.waitForFunction(FLYING);
    await page.waitForURL('**/astro/');
    assert.equal(await page.evaluate(() => 'fromSky' in document.documentElement.dataset), true, '到达后文字淡入');
    assert.equal(await page.evaluate(() => sessionStorage.getItem('backermrw:from-sky')), null, '标记只用一次');
    await page.reload();
    assert.equal(await page.evaluate(() => 'fromSky' in document.documentElement.dataset), false);
    await page.goBack();
    await page.waitForSelector('#meadow-canvas.is-ready');
    await page.waitForFunction(() => !document.querySelector('.sky-flight'));
    assert.equal(await page.evaluate(FLYING), false);
    assert.equal(await page.evaluate(() => document.querySelector('.hub-page').getBoundingClientRect().top), 0);
    assert.equal(await page.locator('.sky-hint').count() + await page.getByText('点一下天空').count(), 0, '首屏不放提示文字');
    await page.locator('#sky-link').focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'sky-link');
    assert.equal(await page.locator('#sky-link').getAttribute('aria-label'), '进入天文专题总览');
    await page.keyboard.press('Enter');
    await page.waitForURL('**/astro/');
    assert.deepEqual(errors, []);
    await context.close();
  });

  for (const [width, height, skyTime] of [[1440, 900, '12:30'], [1920, 1080, '22:00'], [390, 844, '18:30'], [844, 390, '12:30']]) {
    test(`${width}×${height}：抬头终帧的 M31 和天文页首帧位置、大小、图片文件都一致`, async () => {
      const { context, page, errors } = await open('/?skyTime=' + skyTime, {
        viewport: { width, height },
        init: () => {
          HTMLScriptElement.supports = () => false; // 不预取，否则瞬间换页，停不到终帧
          window.readPhoto = (selector) => {
            const img = document.querySelector(selector);
            const r = img.getBoundingClientRect();
            return { box: [r.x, r.y, r.width, r.height], src: img.currentSrc };
          };
          // 换页挂起时外面读不了页面，由页面自己记下提示出现那一刻的照片位置
          setInterval(() => {
            const tip = document.querySelector('.sky-flight .flight-status')?.textContent;
            if (tip) sessionStorage.setItem('last', JSON.stringify({ tip, ...window.readPhoto('.flight-photo img') }));
          }, 50);
        },
      });
      await readyToFly(page);
      await page.route('**/astro/', async (route) => {
        await new Promise((done) => setTimeout(done, 1800));
        await route.continue();
      });
      await page.mouse.click(width * 0.5, height * 0.3);
      await page.waitForURL('**/astro/');
      await page.waitForFunction(() => document.querySelector('.hero img').complete);
      const [last, first] = await page.evaluate(() => [JSON.parse(sessionStorage.getItem('last')), window.readPhoto('.hero img')]);
      assert.equal(last.tip, '正在打开天文…');
      last.box.forEach((v, k) => assert.ok(Math.abs(v - first.box[k]) <= 1, JSON.stringify({ last, first })));
      assert.equal(last.src, first.src);
      assert.deepEqual(errors, []);
      await context.close();
    });
  }

  test('抬头途中：连点不提前跳，Esc 取消并复原，之后再点一下立即过去', async () => {
    const { context, page, errors } = await open('/?skyTime=12:30');
    await readyToFly(page);
    await page.evaluate(() => { // 连点两下在同一刻发生，不受机器快慢影响
      const link = document.getElementById('sky-link');
      new MutationObserver((_, watch) => {
        if (!document.querySelector('.sky-flight') || !document.documentElement.classList.contains('is-looking-up')) return;
        watch.disconnect();
        document.getAnimations().forEach((a) => a.effect.target?.matches('.hub-page, .flight-layer, .flight-photo') && a.pause());
        link.click();
      }).observe(document.documentElement, { attributes: true });
      link.click();
    });
    await page.waitForFunction(FLYING);
    await page.waitForTimeout(300);
    assert.equal(new URL(page.url()).pathname, '/', '250 毫秒内的第二下不算数');
    assert.equal(await page.locator('.sky-flight').count(), 1);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.sky-flight'));
    assert.equal(await page.evaluate(FLYING), false);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.hub-page')).transform), 'none');
    assert.equal(await page.evaluate(() => sessionStorage.getItem('backermrw:from-sky')), null);

    await page.mouse.click(700, 200);
    await page.waitForFunction(FLYING);
    await page.evaluate(() => document.getAnimations().forEach((a) => a.pause())); // 定住动画：能过去只能是因为又点了一下
    await page.waitForTimeout(300);
    await page.mouse.click(500, 300);
    await page.waitForURL('**/astro/');
    assert.deepEqual(errors, []);
    await context.close();
  });

  for (const [width, height, skyTime] of [[1280, 720, '12:30'], [1280, 720, '23:00'], [360, 800, '12:30'], [360, 800, '23:00']]) {
    test(`${width}×${height} ${skyTime}：键盘选中天空时，四边的框线都看得清`, async () => {
      const { context, page } = await open('/?skyTime=' + skyTime, { viewport: { width, height } });
      await page.waitForSelector('#meadow-canvas.is-ready');
      for (let i = 0; i < 8 && await page.evaluate(() => document.activeElement.id !== 'sky-link'); i++) await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement.id), 'sky-link');
      const g = await page.locator('.sky-gate').boundingBox();
      const { data, info } = await sharp(await page.screenshot()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const luminance = (x, y) => {
        const i = (Math.round(y) * info.width + Math.round(x)) * 3;
        const [r, gr, b] = [0, 1, 2].map((n) => { const v = data[i + n] / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
        return 0.2126 * r + 0.7152 * gr + 0.0722 * b;
      };
      const midX = g.x + g.width / 2, midY = g.y + g.height / 2;
      const edges = { 上: (d) => [midX, g.y + d], 下: (d) => [midX, g.y + g.height - 1 - d], 左: (d) => [g.x + d, midY], 右: (d) => [g.x + g.width - 1 - d, midY] };
      for (const [name, at] of Object.entries(edges)) {
        const inside = luminance(...at(11)); // 框里侧的画面
        const best = Math.max(...[4, 5, 6, 7].map((d) => { const v = luminance(...at(d)); return (Math.max(v, inside) + 0.05) / (Math.min(v, inside) + 0.05); }));
        assert.ok(best >= 3, `${name}边对比度 ${best.toFixed(2)}`);
      }
      await context.close();
    });
  }

  for (const [width, height] of [[390, 844], [1280, 720]]) {
    test(`${width}×${height}：介绍里的三处词各到对应板块，不触发抬头，标题不被挡住`, async () => {
      const { context, page, errors } = await open('/?skyTime=12:30', { viewport: { width, height } });
      const links = page.locator('.hero-copy a');
      assert.equal(await page.locator('.hero-copy p').innerText(), '研究活动星系核与耀变体，也拍深空、写开源工具。');
      const rects = await links.evaluateAll((els) => els.map((a) => [...a.getClientRects()].map((r) => [r.left, r.top, r.right, r.bottom])));
      const all = rects.flat();
      for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
        const [a, b] = [all[i], all[j]];
        assert.ok(a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1], '两处点击范围重叠 ' + JSON.stringify([a, b]));
      }
      for (const [i, id] of ['research', 'photos', 'projects'].entries()) {
        if (i) {
          await page.goto(base + '/?skyTime=12:30');
        }
        await readyToFly(page);
        await page.evaluate(() => new MutationObserver(() => sessionStorage.setItem('flew', '1')).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] }));
        const [l, t, r2, b2] = rects[i][0];
        await page.mouse.click((l + r2) / 2, (t + b2) / 2);
        await page.waitForURL(`**/astro/#${id}`);
        await page.waitForLoadState('load');
        assert.equal(await page.evaluate(() => sessionStorage.getItem('flew')), null);
        const gap = await page.waitForFunction((v) => {
          const h = document.getElementById(v + '-title').getBoundingClientRect().top - document.querySelector('header .band').getBoundingClientRect().bottom;
          return scrollY > 0 && Math.abs(window.last - h) < 0.5 ? { h } : void (window.last = h);
        }, id, { polling: 100 }).then((v) => v.jsonValue());
        assert.ok(gap.h >= 12, `${id} 标题离导航 ${gap.h}`);
      }
      assert.deepEqual(errors, []);
      await context.close();
    });
  }

  test('暂停、减少动态、按住修饰键时，点天空是普通跳转', async () => {
    const noFlight = () => {
      window.flew = false;
      addEventListener('DOMContentLoaded', () => new MutationObserver(() => { if (document.querySelector('.sky-flight')) sessionStorage.setItem('flew', '1'); }).observe(document.body, { childList: true }));
    };
    const cases = [
      ['减少动态', { reducedMotion: 'reduce', init: noFlight }, async () => {}],
      ['暂停', { init: noFlight }, (page) => page.locator('#breeze-toggle').click()],
    ];
    await Promise.all(cases.map(async ([name, options, before]) => {
      const { context, page } = await open('/?skyTime=12:30', options);
      if (!options.reducedMotion) await readyToFly(page);
      await before(page);
      await page.mouse.click(700, 200);
      await page.waitForURL('**/astro/');
      assert.equal(await page.evaluate(() => sessionStorage.getItem('flew')), null, name);
      await context.close();
    }));
    const { context, page } = await open('/?skyTime=12:30');
    await readyToFly(page);
    const [tab] = await Promise.all([context.waitForEvent('page'), page.mouse.move(700, 200).then(() => page.keyboard.down('Control')).then(() => page.mouse.click(700, 200))]);
    await tab.waitForURL('**/astro/');
    assert.equal(new URL(page.url()).pathname, '/');
    assert.equal(await page.evaluate(FLYING), false);
    await context.close();
  });

  test('系统要求减少动态时，手动恢复了首页动态也不做整屏移动', async () => {
    const { context, page } = await open('/?skyTime=12:30', { reducedMotion: 'reduce' });
    await page.locator('#breeze-toggle').click();
    await readyToFly(page);
    await page.evaluate(() => new MutationObserver(() => sessionStorage.setItem('flew', '1')).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] }));
    await page.mouse.click(700, 200);
    await page.waitForURL('**/astro/');
    assert.equal(await page.evaluate(() => sessionStorage.getItem('flew')), null);
    await context.close();
  });

  for (const [name, change] of [
    ['旋转屏幕', (page) => page.setViewportSize({ width: 390, height: 844 })],
    ['打开减少动态', (page) => page.emulateMedia({ reducedMotion: 'reduce' })],
  ]) {
    test(`抬头途中${name}：不再播放，直接到天文页`, async () => {
      const { context, page, errors } = await open('/?skyTime=12:30', { viewport: { width: 844, height: 390 } });
      await readyToFly(page);
      await page.mouse.click(420, 60);
      await page.waitForFunction(FLYING);
      await page.evaluate(() => document.getAnimations().forEach((a) => a.pause())); // 定住动画：能过去只能是因为这次变化
      await change(page);
      await page.waitForURL('**/astro/');
      assert.deepEqual(errors, []);
      await context.close();
    });
  }

  test('过渡代码还没到时按 Esc 也能取消；等代码的时间算在“连点”里', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();
    let release;
    const arrived = new Promise((done) => (release = done));
    await page.route(/sky-flight/, async (route) => {
      await arrived;
      await route.continue();
    });
    await page.goto(base + '/?skyTime=12:30');
    await page.waitForSelector('#meadow-canvas.is-ready');
    await page.evaluate(() => {
      document.getElementById('sky-link').click();
      dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    await page.waitForTimeout(500); // 没取消的话 150 毫秒后就跳走了
    assert.equal(new URL(page.url()).pathname, '/');
    release();
    await readyToFly(page);
    assert.equal(await page.evaluate(FLYING), false);

    await page.evaluate(() => {
      const link = document.getElementById('sky-link');
      new MutationObserver((_, watch) => {
        if (!document.documentElement.classList.contains('is-looking-up')) return;
        watch.disconnect();
        document.getAnimations().forEach((a) => a.pause()); // 定住动画：能过去只能是因为第二下
        link.click();
      }).observe(document.documentElement, { attributes: true });
      link.click();
      const end = performance.now() + 260;
      while (performance.now() < end);
    });
    await page.waitForURL('**/astro/', { timeout: 5000 });
    await context.close();
  });

  test('照片来得晚、浏览器又忙时，等它完全显现再换页', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();
    await page.addInitScript(() => {
      addEventListener('beforeunload', () => {
        const photo = document.querySelector('.flight-photo');
        if (photo) sessionStorage.setItem('opacity', getComputedStyle(photo).opacity);
      });
      const real = window.setTimeout;
      window.setTimeout = (fn, ms, ...rest) => real(fn, ms === 400 ? 8000 : ms, ...rest); // 慢机器上也等得到照片
      new MutationObserver((_, watch) => {
        if (!document.querySelector('.flight-photo.is-ready')) return;
        watch.disconnect();
        const end = performance.now() + 150;
        while (performance.now() < end);
      }).observe(document, { subtree: true, attributes: true, attributeFilter: ['class'] });
    });
    // 点击前就开始下载，移动结束以后才到
    let release;
    const arrived = new Promise((done) => (release = done));
    await page.route(/\/m31/, async (route) => {
      await arrived;
      await route.continue();
    });
    await page.goto(base + '/?skyTime=12:30');
    await readyToFly(page);
    await page.mouse.click(700, 200);
    await page.waitForFunction(() => (window.moves?.length ? window.moves : (window.moves = document.getAnimations().filter((a) => a.effect.target?.matches('.flight-layer')))).some((a) => a.playState === 'finished'));
    release();
    await page.waitForURL('**/astro/');
    assert.equal(await page.evaluate(() => sessionStorage.getItem('opacity')), '1');
    await context.close();
  });

  test('换页没有发生时：再点一下重试；一直没发生就把首页还回来', async () => {
    const { context, page, errors } = await open('/?skyTime=12:30', {
      init: () => {
        HTMLScriptElement.supports = () => false;
        const real = window.setTimeout;
        window.setTimeout = (fn, ms, ...rest) => real(fn, ms === 10000 ? 2500 : ms, ...rest); // 不必真等十秒
      },
    });
    await readyToFly(page);
    let blocked = 1;
    await page.route('**/astro/', (route) => (blocked-- > 0 ? route.fulfill({ status: 204 }) : route.continue()));
    await page.mouse.click(700, 200);
    await page.waitForFunction(() => document.querySelector('.flight-status')?.textContent);
    await page.mouse.click(600, 300);
    await page.waitForURL('**/astro/');

    await page.goto(base + '/?skyTime=12:30');
    await readyToFly(page);
    blocked = 1;
    await page.mouse.click(700, 200);
    await page.waitForFunction(FLYING);
    await page.waitForFunction(() => !document.querySelector('.sky-flight'));
    assert.equal(await page.evaluate(FLYING), false);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.hub-page')).transform), 'none');
    assert.equal(await page.evaluate(() => sessionStorage.getItem('backermrw:from-sky')), null);

    // 页面只是来得太晚：首页还回去以后不能再突然跳走
    await page.unroute('**/astro/');
    await page.route('**/astro/', async (route) => {
      await new Promise((done) => setTimeout(done, 5500));
      await route.continue().catch(() => {});
    });
    await page.mouse.click(700, 200);
    await page.waitForTimeout(7500);
    assert.equal(new URL(page.url()).pathname, '/');
    assert.equal(await page.locator('.sky-flight').count(), 0);
    assert.deepEqual(errors, []);
    await context.close();
  });

  test('浏览器把首页整页存着、按返回直接取出时，也完全复原并能再次进入', async () => {
    // Playwright 默认关掉这个功能，单独开一个浏览器
    const cached = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'chrome', ignoreDefaultArgs: ['--disable-back-forward-cache'] });
    try {
      const page = await (await cached.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      await page.goto(base + '/?skyTime=12:30');
      await readyToFly(page);
      await page.evaluate(() => addEventListener('pageshow', (e) => { window.restored = e.persisted; }));
      await page.mouse.click(700, 200);
      await page.waitForURL('**/astro/');
      await page.goBack({ waitUntil: 'commit' });
      await page.waitForFunction(() => window.restored === true);
      await page.waitForFunction(() => !document.querySelector('.sky-flight'));
      assert.equal(await page.evaluate(FLYING), false);
      assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.hub-page')).transform), 'none');
      await page.mouse.click(700, 200);
      await page.waitForFunction(FLYING);
      await page.waitForURL('**/astro/');
      assert.deepEqual(errors, []);
    } finally {
      await cached.close();
    }
  });

  for (const [name, pattern] of [['过渡代码', /sky-flight/], ['M31 照片', /\/m31/]]) {
    test(`${name}加载失败时，点天空照样到天文页`, async () => {
      const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      await page.route(pattern, (route) => route.abort());
      await page.goto(base + '/?skyTime=12:30');
      await page.waitForSelector('#meadow-canvas.is-ready');
      await page.mouse.click(700, 200);
      await page.waitForURL('**/astro/');
      assert.deepEqual(errors, []);
      await context.close();
    });
  }

  for (const [width, height] of [[1440, 900], [390, 844], [820, 1180], [1024, 1366]]) {
    test(`${width}×${height}：夜里小猫在屋顶，点它不跳转，点旁边的天空照样进天文`, async () => {
      const { context, page, errors } = await open('/?skyTime=22:00', { viewport: { width, height } });
      await page.waitForSelector('#meadow-canvas.is-ready');
      const at = (x, y) => page.evaluate(([x, y]) => {
        const hero = document.getElementById('meadow-hero').getBoundingClientRect();
        const k = Math.max(hero.width / 1344, hero.height / 756);
        return [hero.left + (hero.width - 1344 * k) * (innerWidth <= 640 || innerWidth / innerHeight <= 1.1 ? 0.72 : 0.5) + x * k, hero.top + (hero.height - 756 * k) * 0.36 + y * k];
      }, [x, y]);
      const cat = await at(1008, 312);
      assert.ok(cat[0] > 20 && cat[0] < width - 20, '屋顶的小猫要在画面里');
      assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x, y).closest('a')?.id, cat), 'sky-link', '小猫背后是天空链接');
      await page.mouse.click(...cat);
      await page.waitForTimeout(400);
      assert.equal(new URL(page.url()).pathname, '/');
      // 暂停时也一样：不逗它，但也不跳走
      await page.locator('#breeze-toggle').click();
      await page.mouse.click(...cat);
      await page.waitForTimeout(200);
      assert.equal(new URL(page.url()).pathname, '/');
      await page.mouse.click(...await at(900, 300));
      await page.waitForURL('**/astro/');
      assert.deepEqual(errors, []);
      await context.close();
    });
  }

  test('夜里底图上的小猫被草地盖住，白天不盖：开场不会同时出现两只', async () => {
    for (const [time, visible] of [['22:00', 'visible'], ['12:30', 'hidden']]) {
      const { context, page } = await open('/?skyTime=' + time);
      assert.equal(await page.locator('.empty-lawn').evaluate((e) => getComputedStyle(e).visibility), visible, time);
      await context.close();
    }
  });

  test('夜里素材还在下载就按了暂停：到齐后照样画出此刻的静态画面', async () => {
    const { context, page } = await open('/?skyTime=22:00');
    let release;
    const held = new Promise((done) => { release = done; });
    await page.route('**/cat-summer-sheet*', async (route) => { await held; await route.continue(); });
    await page.reload({ waitUntil: 'commit' });
    await page.locator('#breeze-toggle').click();
    assert.equal(await page.locator('#meadow-canvas.is-ready').count(), 0);
    release();
    await page.waitForSelector('#meadow-canvas.is-ready');
    assert.equal(await page.locator('#breeze-toggle').innerText(), '恢复动态');
    await context.close();
  });

  test('暂停着跨过日落，小猫也会换到屋顶', async () => {
    const { context, page } = await open('/', { timezoneId: 'Asia/Shanghai' });
    await page.clock.install({ time: new Date('2027-01-17T07:00:00Z') });
    await page.goto(base + '/');
    await page.waitForSelector('#meadow-canvas.is-ready');
    await page.locator('#breeze-toggle').click();
    await page.clock.fastForward('07:00:00');
    await page.waitForFunction(() => document.getElementById('meadow-hero').dataset.cat === 'roof');
    const [x, y] = await page.evaluate(() => {
      const hero = document.getElementById('meadow-hero').getBoundingClientRect();
      const k = Math.max(hero.width / 1344, hero.height / 756);
      return [hero.left + (hero.width - 1344 * k) / 2 + 1008 * k, hero.top + (hero.height - 756 * k) * 0.36 + 312 * k];
    });
    // 点击被屋顶上的小猫接住，说明画的也是屋顶上那只
    assert.equal(await page.evaluate(([x, y]) => !document.getElementById('sky-link').dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y })), [x, y]), true);
    assert.equal(new URL(page.url()).pathname, '/');
    await context.close();
  });

  test('点小猫，它会回头看你再转回去，不跳转；暂停后点它没有反应', async (t) => {
    const { context, page, errors } = await open('/?skyTime=12:30');
    await settled(page);
    const view = placeIn(1280, 720);
    const [x, y] = view.to(822, 530);
    const got = await page.evaluate(async ([x, y, left, top, k]) => {
      const canvas = document.getElementById('meadow-canvas');
      const s = canvas.width / innerWidth;
      const g = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      // 头部（场景坐标 804–832 × 498–524），整块都在猫身上，不受背景影响
      const [w, h] = [Math.round(28 * k * s), Math.round(26 * k * s)];
      const read = () => { g.clearRect(0, 0, w, h); g.drawImage(canvas, (left + 804 * k) * s, (top + 498 * k) * s, w, h, 0, 0, w, h); return g.getImageData(0, 0, w, h).data; };
      const watch = async (ms) => {
        const from = read();
        let peak = 0, last = 0;
        for (const end = performance.now() + ms; performance.now() < end;) {
          await new Promise(requestAnimationFrame);
          last = read().reduce((sum, v, i) => sum + Math.abs(v - from[i]), 0) / (from.length * 0.75);
          peak = Math.max(peak, last);
        }
        return { peak, last };
      };
      const calm = await watch(1200);
      document.elementFromPoint(x, y).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
      return { calm: calm.peak, ...(await watch(1800)) };
    }, [x, y, view.offsetX, view.offsetY, view.scale]);
    t.diagnostic(JSON.stringify(got));
    assert.ok(got.peak >= got.calm * 3 && got.peak >= 5, `头部没有明显变化 ${JSON.stringify(got)}`);
    assert.ok(got.last < got.peak * 0.35, `没有复原 ${JSON.stringify(got)}`);
    assert.equal(new URL(page.url()).pathname, '/');
    await page.locator('#breeze-toggle').click();
    const still = await canvasUrl(page);
    await page.mouse.click(x, y);
    await page.waitForTimeout(300);
    assert.equal(await canvasUrl(page), still);
    assert.deepEqual(errors, []);
    await context.close();
  });

  for (const [width, height] of [[1280, 720], [1440, 900], [390, 844]]) {
    test(`${width}×${height}：海报上的小猫和画布上的小猫，左、上、右三边相差不超过 1 像素`, async (t) => {
      const view = placeIn(width, height);
      // 减少动态下手动恢复：小猫不呼吸，画的正好是静止帧
      const { context, page } = await open('/?skyTime=12:30', { viewport: { width, height }, deviceScaleFactor: 2, reducedMotion: 'reduce', init: watchCat });
      const [left, top] = view.to(SUMMER_LAWN_CAT[0], SUMMER_LAWN_CAT[1]);
      const clip = { x: Math.floor(left), y: Math.floor(top), width: Math.ceil(82 * view.scale), height: Math.ceil(74 * view.scale) };
      const shoot = async () => ({
        ...(await orangeBox(page, view, SUMMER_LAWN_CAT, 2, furry)),
        ...(await sharp(await page.screenshot({ clip })).greyscale().raw().toBuffer({ resolveWithObject: true })),
      });
      // 海报异步解码，网络空闲时未必已经画上
      await page.evaluate(async () => {
        await document.getElementById('meadow-poster').decode();
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      });
      const poster = await shoot();
      await page.locator('#breeze-toggle').click();
      await settled(page);
      await page.locator('#breeze-toggle').click();
      assert.deepEqual([...new Set(await page.evaluate(() => window.catFrames))], [0], '量的是静止的那一帧');
      const drawn = await shoot();
      await context.close();
      assert.ok(poster.count > 300 && drawn.count > 300, `两边都要看得到猫：海报 ${poster.count}，画布 ${drawn.count}`);

      // 海报比画布糊，只看颜色会把毛边算窄；取左、上、右三处边缘各自找最吻合的位移（CSS 像素）
      const { width: w } = poster.info;
      const shift = ([x, y, rw, rh]) => {
        const at = (v, from) => Math.round((v - from) * view.scale * 2);
        const [x0, y0, x1, y1] = [at(x, 794), at(y, 484), at(x + rw, 794), at(y + rh, 484)];
        let best = { sum: Infinity };
        for (let dy = -8; dy <= 8; dy++) for (let dx = -8; dx <= 8; dx++) {
          let sum = 0;
          for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) sum += Math.abs(poster.data[j * w + i] - drawn.data[(j + dy) * w + i + dx]);
          if (sum < best.sum) best = { sum, dx: dx / 2, dy: dy / 2 };
        }
        return best;
      };
      const edges = { 左: shift([802, 510, 22, 40]).dx, 上: shift([802, 492, 34, 24]).dy, 右: shift([838, 518, 24, 34]).dx };
      const box = poster.box.map((v, i) => drawn.box[i] - v);
      t.diagnostic(`边缘位移 ${JSON.stringify(edges)}；橘色外框差 左 ${box[0]} 上 ${box[1]} 右 ${box[2]} 下 ${box[3]}（下边有草遮挡）`);
      assert.ok(Object.values(edges).every((d) => Math.abs(d) <= 1), JSON.stringify(edges));
      // 手机取 780 宽的海报，毛边糊到量不准外框，只在同等清晰度的桌面尺寸核对
      if (width === 1280) assert.ok(box.slice(0, 3).every((d) => Math.abs(d) <= 1), `橘色外框 ${box}`);
    });
  }

  catActionTests('meadow', [0, 6, 7, 27, 8, 27, 7, 6, 0], 8);

  test('旧链接 /#research 直接到天文页的研究一节，不在历史里留下首页', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();
    await page.goto(base + '/astro/');
    await page.goto(base + '/#research');
    await page.waitForURL('**/astro/#research');
    await page.waitForFunction(() => Math.abs(document.getElementById('research').getBoundingClientRect().top - 80) < 4);
    await page.goBack();
    await page.waitForFunction(() => location.hash === '');
    assert.equal(new URL(page.url()).pathname, '/astro/');
    await context.close();
  });

  test('按访问者当地时间取天色：北京冬至 17:30 已入夜，夏至 17:30 还是白天', async () => {
    for (const [iso, phase, tone] of [
      ['2026-12-22T17:45:00+08:00', /^(twilight|night)$/, 'night'],
      ['2026-06-21T17:30:00+08:00', /^day$/, 'day'],
    ]) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Shanghai' });
      const page = await context.newPage();
      await page.clock.install({ time: new Date(iso) });
      await page.goto(base + '/');
      await page.waitForSelector('#meadow-canvas.is-ready'); // 素材到齐才开始流动，慢机器上不能先快进
      await page.clock.runFor(8000); // 天空从一个多小时前流到此刻
      const hero = page.locator('#meadow-hero');
      assert.match(await hero.getAttribute('data-sky-phase'), phase, iso);
      assert.equal(await hero.getAttribute('data-sky-tone'), tone, iso);
      await context.close();
    }
  });

  test('刚打开就暂停，天空停在此刻，不停在一个多小时前', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Shanghai' });
    const page = await context.newPage();
    await page.clock.install({ time: new Date('2026-12-22T17:45:00+08:00') });
    await page.goto(base + '/');
    await page.waitForSelector('#meadow-canvas.is-ready');
    await page.locator('#breeze-toggle').click();
    assert.equal(await page.locator('#breeze-toggle').innerText(), '恢复动态');
    assert.match(await page.locator('#meadow-hero').getAttribute('data-sky-phase'), /^(twilight|night)$/);
    await context.close();
  });

  test('禁用 JS 时底图完整可见，无失效开关，点天空照样到天文页', async () => {
    const { context, page } = await open('/', { javaScriptEnabled: false });
    for (const text of ['BackerMrW', '研究活动星系核与耀变体', '本站不设追踪']) {
      assert.ok(await page.getByText(text).first().isVisible(), text);
    }
    assert.ok(await page.locator('#meadow-poster').evaluate((img) => img.naturalWidth > 0));
    assert.equal(await page.locator('.scene-controls').innerText(), '本站不设追踪');
    assert.equal(await page.locator('#breeze-toggle').isVisible(), false);
    // 分隔点画在按钮的 ::before 上，按钮不生成盒子，点也就没有了
    const { button, note, controls, bottom } = await page.evaluate(() => {
      const box = (q) => document.querySelector(q).getBoundingClientRect();
      return { button: box('#breeze-toggle').width, note: box('.scene-controls .note').width, controls: box('.scene-controls').width, bottom: innerHeight - box('#meadow-hero').bottom };
    });
    assert.equal(button, 0);
    assert.ok(Math.abs(controls - note) < 0.5, `控件 ${controls}，文字 ${note}`);
    assert.ok(Math.abs(bottom) <= 1);
    await page.mouse.click(700, 200);
    await page.waitForURL('**/astro/');
    await context.close();
  });
});
// 冬季：静态服务器按 Worker 的规则改写首页（见文件开头），这里查画面与交互；真实链路在 tests/ui/winter.test.mjs
describe('框架主页 /：冬季', { concurrency: 4 }, () => {
  const url = (time) => '/?season=winter&skyTime=' + time;
  const minutes = (time) => time.split(':').reduce((h, m) => h * 60 + Number(m), 0);
  const groundAt = (time) => hexToRgb(groundColor(sampleSkyAtmosphere(minutes(time)), 'winter'));
  const skylineAt = (x) => {
    const i = Math.min(SKY_OUTLINE_WINTER.length - 2, Math.max(0, SKY_OUTLINE_WINTER.findLastIndex(([px]) => px <= x)));
    const [[x0, y0], [x1, y1]] = [SKY_OUTLINE_WINTER[i], SKY_OUTLINE_WINTER[i + 1]];
    return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
  };
  const named = (requests, token) => requests.filter((u) => new URL(u).pathname.includes(token));
  const SUMMER_ONLY = ['meadow-hero', '/midground-', 'empty-lawn', 'flora-atlas', 'cat-summer-sheet', 'meadow-cat'];
  /** 记下每片雪画在哪、每次整幅重绘：雪片贴图是唯一 16×16 的画布 */
  const watchSnow = () => {
    window.flakes = [];
    window.frames = 0;
    const { drawImage, clearRect } = CanvasRenderingContext2D.prototype;
    CanvasRenderingContext2D.prototype.drawImage = function (img, ...rest) {
      if (img instanceof HTMLCanvasElement && img.width === 16 && img.height === 16) window.flakes.push([rest[0] + rest[2] / 2, rest[1] + rest[3] / 2]);
      return drawImage.call(this, img, ...rest);
    };
    CanvasRenderingContext2D.prototype.clearRect = function (...rest) {
      if (this.canvas.id === 'meadow-canvas') { window.frames++; window.flakes = []; }
      return clearRect.call(this, ...rest);
    };
  };
  const LAWN_CAT = [782, 505, 82, 60];

  for (const [width, height] of [[360, 740], [390, 844], [844, 390], [1280, 720], [1440, 900]]) {
    test(`${width}×${height}：三个时刻铺满无接缝，标题在雪线上方，标题和胶囊对比度不低于 4.5`, async (t) => {
      const view = placeIn(width, height);
      for (const time of ['12:30', '18:30', '23:00']) {
        const { context, page, errors } = await open(url(time), { viewport: { width, height } });
        await settled(page);
        const got = await page.evaluate(() => {
          const hero = document.getElementById('meadow-hero').getBoundingClientRect();
          const root = document.documentElement;
          const lines = [...document.querySelectorAll('.hero-copy h1, .hero-copy p')].flatMap((el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            return [...range.getClientRects()].map((r) => [r.left, r.top, r.right, r.bottom]);
          });
          return {
            season: document.getElementById('meadow-hero').dataset.season,
            edges: [hero.top, hero.left, innerWidth - hero.right, innerHeight - hero.bottom, root.scrollWidth - innerWidth, root.scrollHeight - innerHeight],
            ground: getComputedStyle(root).backgroundColor, hub: getComputedStyle(document.querySelector('.hub-page')).backgroundColor,
            title: getComputedStyle(document.querySelector('.hero-copy h1')).color, note: getComputedStyle(document.querySelector('.scene-controls .note')).color,
            lines,
          };
        });
        assert.equal(got.season, 'winter');
        for (const v of got.edges) assert.ok(Math.abs(v) <= 1, `${time} ${got.edges}`);
        const ground = groundAt(time);
        const css = `rgb(${ground.r}, ${ground.g}, ${ground.b})`;
        assert.deepEqual([got.ground, got.hub], [css, css], '页面底色要接着雪地');

        for (const [l, , r, b] of got.lines) for (let x = l; x <= r; x += 4) {
          const line = view.to(0, skylineAt((x - view.offsetX) / view.scale))[1];
          assert.ok(b <= line, `${time} 文字底 ${b} 低于雪线 ${line}`);
        }
        const [nav, copy, controls] = await Promise.all(['.hub-nav', '.hero-copy', '.scene-controls'].map((q) => page.locator(q).boundingBox()));
        assert.ok(apart(nav, copy) && apart(controls, copy) && apart(controls, nav), JSON.stringify({ nav, copy, controls }));

        // 去掉字本身，量文字背后真实画出来的底
        await page.addStyleTag({ content: '.hero-copy *, .scene-controls * { color: transparent !important; text-decoration-color: transparent !important; transition: none !important }' });
        const shot = await luminanceMap(await page.screenshot());
        const parse = (c) => { const [r, g, b] = c.match(/\d+/g).map(Number); return relativeLuminance({ r, g, b }); };
        const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        const behind = (rects) => {
          const all = [];
          for (const [l, top, r, b] of rects) for (let y = Math.ceil(top); y < b; y++) for (let x = Math.ceil(l); x < r; x++) all.push(shot.at(x, y));
          return all.sort((a, b) => a - b);
        };
        const under = behind(got.lines);
        // 夜里字后面有真实的星点，取 99% 分位；白天和黄昏没有
        const title = Math.min(ratio(parse(got.title), under[Math.floor(under.length * 0.01)]), ratio(parse(got.title), under[Math.floor(under.length * 0.99)]));
        // 可见的底上下各缩进 5px，再避开描边和两端圆角
        const pill = behind([[controls.x + 12, controls.y + 7, controls.x + controls.width - 12, controls.y + controls.height - 7]]);
        const capsule = ratio(parse(got.note), pill.at(-1));
        // 底部 12 行与页面底色同一档明暗：雪坡有明有暗，看整行平均
        const want = relativeLuminance(ground);
        const rows = Array.from({ length: 12 }, (_, i) => {
          let sum = 0;
          for (let x = 0; x < shot.width; x++) sum += shot.at(x, shot.height - 1 - i);
          return ratio(sum / shot.width, want);
        });
        t.diagnostic(`${time} 标题 ${title.toFixed(2)} 胶囊 ${capsule.toFixed(2)} 底行/底色 ${Math.max(...rows).toFixed(2)}`);
        assert.ok(title >= 4.5, `${time} 标题对比度 ${title.toFixed(2)}`);
        assert.ok(capsule >= 4.5, `${time} 胶囊对比度 ${capsule.toFixed(2)}`);
        assert.ok(Math.max(...rows) <= 1.35, `${time} 底行与底色 ${Math.max(...rows).toFixed(2)}`);
        assert.deepEqual(errors, []);
        await context.close();
      }
    });
  }

  for (const [width, height, time] of [[1440, 900, '12:30'], [1440, 900, '18:56'], [390, 844, '23:00']]) {
    test(`${width}×${height} ${time}：下方有卡片时，雪地接卡片区色差不超过 4`, async (t) => {
      const { context, page } = await open(url(time), { viewport: { width, height } });
      await settled(page);
      const bottom = await page.evaluate(() => {
        document.querySelector('.hub-page').dataset.hasMore = 'true';
        const more = document.createElement('div');
        more.style.height = '240px';
        document.getElementById('main').appendChild(more);
        return Math.round(document.getElementById('meadow-hero').getBoundingClientRect().bottom);
      });
      const { data, info } = await sharp(await page.screenshot()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      assert.ok(bottom + 2 < info.height, '卡片区要露出来');
      const row = (y) => [0, 1, 2].map((c) => {
        let sum = 0;
        for (let x = 0; x < info.width; x++) sum += data[(y * info.width + x) * 3 + c];
        return sum / info.width;
      });
      const [above, below] = [row(bottom - 1), row(bottom + 2)];
      const delta = Math.max(...above.map((v, i) => Math.abs(v - below[i])));
      t.diagnostic(`色差 ${delta.toFixed(2)}`);
      assert.ok(delta <= 4, `接缝色差 ${delta.toFixed(2)} (${above} vs ${below})`);
      await context.close();
    });
  }

  test('390×844 手机夜里首次加载不超过 500 KB，不取夏季素材和桌面中景', async (t) => {
    const { context, page, requests, responses, errors } = await open(url('23:00'), { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true });
    await page.waitForSelector('#meadow-canvas.is-ready');
    // 抬头过渡的代码空闲时才下载，也算进首次加载
    await page.waitForFunction(() => ['star-faint', 'sky-flight', 'starfield-draw'].every((name) => performance.getEntriesByType('resource').some((e) => e.name.includes(name))));
    await page.waitForLoadState('networkidle');
    for (const u of requests) assert.ok(u.startsWith('data:') || new URL(u).origin === base, u);
    for (const token of [...SUMMER_ONLY, 'winter-midground-desktop']) assert.deepEqual(named(requests, token), []);
    for (const token of ['winter-midground-mobile', 'winter-cat', 'cat-winter-sheet', 'meadow-winter', 'milky-way']) assert.equal(named(requests, token).length, 1, token);
    const total = responses.reduce((sum, r) => sum + Number(r.headers()['content-length'] ?? 0), 0);
    t.diagnostic(`冬季手机夜间首次加载 ${(total / 1024).toFixed(1)} KB`);
    assert.ok(total > 0 && total <= 500 * 1024, `${Math.round(total / 1024)} KB`);
    assert.deepEqual(errors, []);
    await context.close();
  });

  test('禁用 JS：冬景海报和垫上小猫都在，没有失效按钮，点天空照样到天文页', async () => {
    const { context, page, requests } = await open('/?season=winter', { javaScriptEnabled: false });
    assert.match(await page.locator('#meadow-poster').evaluate((img) => img.naturalWidth > 0 && img.currentSrc), /\/winter-hero\./);
    assert.ok((await orangeBox(page, placeIn(1280, 720), LAWN_CAT)).count > 300, '看得到猫');
    assert.equal(await page.locator('.empty-lawn').evaluate((e) => getComputedStyle(e).display), 'none');
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor), 'rgb(217, 219, 222)');
    assert.equal(await page.locator('#breeze-toggle').isVisible(), false);
    for (const token of [...SUMMER_ONLY, 'winter-midground', 'cat-winter-sheet', 'meadow-winter']) assert.deepEqual(named(requests, token), []);
    await page.mouse.click(700, 200);
    await page.waitForURL('**/astro/');
    await context.close();
  });

  test('减少动态的白天：只多取一张冬猫；手动恢复后云和猫动，雪仍不画', async () => {
    const { context, page, requests, errors } = await open(url('12:30'), { reducedMotion: 'reduce', init: watchSnow });
    const toggle = page.locator('#breeze-toggle');
    assert.equal(await toggle.innerText(), '恢复动态');
    assert.equal(await page.locator('#meadow-canvas.is-ready').count(), 0);
    assert.ok((await orangeBox(page, placeIn(1280, 720), LAWN_CAT)).count > 300, '看得到猫');
    assert.equal(named(requests, 'winter-cat').length, 1);
    for (const token of [...SUMMER_ONLY, 'winter-midground', 'cat-winter-sheet', 'meadow-winter', 'clouds']) assert.deepEqual(named(requests, token), []);
    await toggle.click();
    await page.waitForSelector('#meadow-canvas.is-ready');
    assert.equal(named(requests, 'cat-winter-sheet').length, 1, '恢复后才取动作图集');
    const first = await canvasUrl(page);
    const frames = await page.evaluate(() => window.frames);
    await page.waitForFunction((n) => window.frames > n + 20, frames);
    assert.notEqual(await canvasUrl(page), first, '恢复后画面在动');
    assert.equal(await page.evaluate(() => window.flakes.length), 0, '减少动态下没有雪');
    assert.deepEqual(errors, []);
    await context.close();
  });

  test('减少动态的夜里：画一帧静景，猫在屋顶、没有雪，之后不再重绘', async () => {
    const { context, page, errors } = await open(url('23:00'), { reducedMotion: 'reduce', init: watchSnow });
    await page.waitForSelector('#meadow-canvas.is-ready');
    await page.waitForFunction(() => performance.getEntriesByType('resource').some((e) => e.name.includes('star-faint')));
    await page.waitForTimeout(300);
    const before = [await page.evaluate(() => window.frames), await canvasUrl(page)];
    await page.waitForTimeout(500);
    assert.deepEqual([await page.evaluate(() => window.frames), await canvasUrl(page)], before);
    assert.equal(await page.evaluate(() => window.flakes.length), 0);
    assert.equal(await page.locator('.winter-cat').isVisible(), false, '地上那只收起来');
    assert.deepEqual(errors, []);
    await context.close();
  });

  test('播放中途打开减少动态，雪立即消失', async () => {
    const { context, page } = await open(url('12:30'), { init: watchSnow });
    await settled(page);
    await page.waitForFunction(() => window.flakes.length > 40);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(() => document.getElementById('breeze-toggle').textContent === '恢复动态');
    assert.equal(await page.evaluate(() => window.flakes.length), 0);
    await context.close();
  });

  for (const [name, pattern] of [['中景图', /winter-midground/], ['冬季脚本', /meadow-winter/], ['云图', /clouds/]]) {
    test(`${name}加载失败：保留冬景海报和小猫，收起按钮，不重试`, async () => {
      const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const page = await context.newPage();
      const thrown = [];
      let tries = 0;
      page.on('pageerror', (e) => thrown.push(String(e)));
      await page.route(pattern, (route) => { tries++; return route.abort(); });
      await page.goto(base + url('12:30'), { waitUntil: 'networkidle' });
      await page.waitForFunction(() => !document.getElementById('meadow-canvas'));
      await page.waitForTimeout(800);
      assert.equal(tries, 1);
      assert.equal(await page.locator('#breeze-toggle').isVisible(), false);
      assert.match(await page.locator('#meadow-poster').evaluate((img) => img.currentSrc), /\/winter-hero\./);
      assert.ok((await orangeBox(page, placeIn(1280, 720), LAWN_CAT)).count > 300, '看得到猫');
      assert.deepEqual(thrown, []);
      await context.close();
    });
  }

  for (const [width, height] of [[1280, 720], [390, 844]]) {
    test(`${width}×${height}：静态小猫和画布上的小猫位置、大小相差不超过 1 像素`, async () => {
      const view = placeIn(width, height);
      const size = { viewport: { width, height }, deviceScaleFactor: 2 };
      const still = await open(url('12:30'), { ...size, reducedMotion: 'reduce' });
      const poster = await orangeBox(still.page, view, LAWN_CAT, 2);
      await still.context.close();
      const live = await open(url('12:30'), size);
      await settled(live.page);
      await live.page.locator('#breeze-toggle').click();
      const drawn = await orangeBox(live.page, view, LAWN_CAT, 2);
      await live.context.close();
      poster.box.forEach((v, i) => assert.ok(Math.abs(v - drawn.box[i]) <= 1, JSON.stringify({ poster, drawn })));
    });
  }

  for (const time of ['12:30', '23:00']) {
    test(`${time} 暂停：画布完全定住，点猫也不动；恢复后雪从原处继续`, async () => {
      const { context, page, errors } = await open(url(time), { init: watchSnow });
      await settled(page);
      await page.waitForFunction(() => window.flakes.length > 40 && window.frames > 30);
      if (time === '23:00') await page.waitForFunction(() => performance.getEntriesByType('resource').some((e) => e.name.includes('star-faint')));
      await page.waitForTimeout(400);
      const toggle = page.locator('#breeze-toggle');
      // 同一次任务里按下暂停，再读暂停前后两帧的雪
      const [moving, paused] = await page.evaluate(() => {
        const last = window.flakes;
        document.getElementById('breeze-toggle').click();
        return [last, window.flakes];
      });
      assert.equal(await toggle.innerText(), '恢复动态');
      assert.deepEqual(paused, moving, '停在原处，不跳也不消失');
      const frozen = await canvasUrl(page);
      await page.waitForTimeout(400);
      assert.equal(await canvasUrl(page), frozen);
      const [x, y] = placeIn(1280, 720).to(...(time === '12:30' ? [822, 540] : [1008, 312]));
      await page.mouse.click(x, y);
      await page.waitForTimeout(300);
      assert.equal(await canvasUrl(page), frozen, '暂停时点猫没有反应');
      assert.equal(new URL(page.url()).pathname, '/');
      const resumed = await page.evaluate(() => new Promise((done) => {
        const from = window.frames;
        document.getElementById('breeze-toggle').click();
        const check = () => (window.frames > from ? done(window.flakes) : requestAnimationFrame(check));
        requestAnimationFrame(check);
      }));
      // 一帧最多走 0.05 秒：近处的雪落 1.7 参考像素，加上横摆不到 3
      const jump = Math.max(...resumed.map(([fx, fy], i) => Math.hypot(fx - paused[i][0], fy - paused[i][1])));
      assert.equal(resumed.length, paused.length);
      assert.ok(jump < 6, `恢复时雪跳了 ${jump.toFixed(1)}`);
      await page.waitForFunction((f) => window.flakes.length && Math.abs(window.flakes[0][1] - f) > 1, paused[0][1]);
      assert.deepEqual(errors, []);
      await context.close();
    });
  }

  test('切到后台就停画，回来接着画', async () => {
    const { context, page } = await open(url('12:30'), { init: watchSnow });
    await settled(page);
    const hide = (hidden) => page.evaluate((v) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => v });
      document.dispatchEvent(new Event('visibilitychange'));
      return window.frames;
    }, hidden);
    const stopped = await hide(true);
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => window.frames), stopped);
    await hide(false);
    await page.waitForFunction((n) => window.frames > n + 5, stopped);
    await context.close();
  });

  test('点白天的小猫，它会抬头眯眼再复原，不跳转', async (t) => {
    const { context, page, errors } = await open(url('12:30'));
    await settled(page);
    const view = placeIn(1280, 720);
    const [x, y] = view.to(822, 540);
    // 量猫头附近一条：呼吸几乎不动，抬头眯眼约 1.3 秒后回到原样
    const got = await page.evaluate(async ([x, y, k]) => {
      const canvas = document.getElementById('meadow-canvas');
      const s = canvas.width / innerWidth;
      const g = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const [w, h] = [Math.round(70 * k * s), Math.round(24 * k * s)];
      const read = () => { g.clearRect(0, 0, w, h); g.drawImage(canvas, (x - 35 * k) * s, (y - 30 * k) * s, w, h, 0, 0, w, h); return g.getImageData(0, 0, w, h).data; };
      const watch = async (ms) => {
        const base = read();
        let peak = 0, last = 0;
        for (const end = performance.now() + ms; performance.now() < end;) {
          await new Promise(requestAnimationFrame);
          last = read().reduce((sum, v, i) => sum + Math.abs(v - base[i]), 0) / base.length;
          peak = Math.max(peak, last);
        }
        return { peak, last };
      };
      const calm = await watch(600);
      document.elementFromPoint(x, y).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
      return { calm: calm.peak, ...(await watch(1500)) };
    }, [x, y, view.scale]);
    t.diagnostic(JSON.stringify(got));
    assert.ok(got.peak >= got.calm * 1.5 && got.peak >= 0.5, `没有明显反应 ${JSON.stringify(got)}`);
    assert.ok(got.last < got.peak * 0.7, `没有复原 ${JSON.stringify(got)}`);
    assert.equal(new URL(page.url()).pathname, '/');
    assert.deepEqual(errors, []);
    await context.close();
  });

  catActionTests('winter', [0, 7, 18, 8, 18, 7, 0], 8);

  // 1440×900 和 390×844 会裁掉左右两侧，只剩小屋旁的一棵；844×390 三棵都在
  for (const [width, height, count] of [[1440, 900, 1], [390, 844, 1], [844, 390, 3]]) {
    test(`${width}×${height}：屋顶的猫、雪松尖和雪坡不是天空入口，旁边的天空是`, async () => {
      const { context, page, errors } = await open(url('23:00'), { viewport: { width, height } });
      await settled(page);
      const view = placeIn(width, height);
      const { data, info } = await sharp('src/assets/hub/winter-midground-desktop.webp').raw().toBuffer({ resolveWithObject: true });
      const treetop = (x) => { let y = 0; while (data[(y * info.width + x) * 4 + 3] < 128) y++; return y; };
      const linkAt = ([x, y]) => page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('a')?.id ?? '', [x, y]);
      const visible = ([x, y]) => x > 2 && x < width - 2 && y > 2 && y < height - 2;
      let trees = 0;
      for (const x of [62, 850, 1279]) {
        const tip = view.to(x, treetop(x) + 8), sky = view.to(x, treetop(x) - 45);
        if (!visible(tip)) continue;
        trees++;
        assert.equal(await linkAt(tip), '', `x=${x} 树尖`);
        if (visible(sky)) assert.equal(await linkAt(sky), 'sky-link', `x=${x} 树尖上方`);
      }
      assert.equal(trees, count, '画面里的雪松棵数');
      assert.equal(await linkAt(view.to(850, 500)), '', '雪坡');
      const cat = view.to(1008, 312);
      assert.ok(visible(cat));
      assert.equal(await linkAt(cat), 'sky-link', '小猫背后是天空链接');
      await page.mouse.click(...cat);
      await page.waitForTimeout(400);
      assert.equal(new URL(page.url()).pathname, '/');
      await page.mouse.click(...view.to(900, 300));
      await page.waitForURL('**/astro/');
      assert.deepEqual(errors, []);
      await context.close();
    });
  }

  test('暂停着跨过日落：猫换到屋顶，地上那只同时收起', async () => {
    const { context, page } = await open('/?season=winter', { timezoneId: 'Asia/Shanghai' });
    await page.clock.install({ time: new Date('2027-01-17T07:00:00Z') });
    await page.goto(base + '/?season=winter');
    await page.waitForSelector('#meadow-canvas.is-ready');
    const cats = async () => {
      const view = placeIn(1280, 720);
      return { lawn: (await orangeBox(page, view, LAWN_CAT)).count > 60, stat: await page.locator('.winter-cat').isVisible(), at: await page.locator('#meadow-hero').getAttribute('data-cat') };
    };
    await page.clock.runFor(8000);
    await page.locator('#breeze-toggle').click();
    assert.deepEqual(await cats(), { lawn: true, stat: true, at: 'lawn' });
    await page.clock.fastForward('07:00:00');
    await page.waitForFunction(() => document.getElementById('meadow-hero').dataset.cat === 'roof');
    assert.deepEqual(await cats(), { lawn: false, stat: false, at: 'roof' });
    await context.close();
  });

  for (const [width, height, time] of [[1280, 720, '12:30'], [1280, 720, '23:00'], [360, 800, '12:30'], [360, 800, '23:00']]) {
    test(`${width}×${height} ${time}：键盘选中天空时，雪地上四边的框线也看得清`, async () => {
      const { context, page } = await open(url(time), { viewport: { width, height } });
      await settled(page);
      for (let i = 0; i < 8 && await page.evaluate(() => document.activeElement.id !== 'sky-link'); i++) await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement.id), 'sky-link');
      const g = await page.locator('.sky-gate').boundingBox();
      const shot = await luminanceMap(await page.screenshot());
      const midX = Math.round(g.x + g.width / 2), midY = Math.round(g.y + g.height / 2);
      const edges = { 上: (d) => [midX, g.y + d], 下: (d) => [midX, g.y + g.height - 1 - d], 左: (d) => [g.x + d, midY], 右: (d) => [g.x + g.width - 1 - d, midY] };
      for (const [name, at] of Object.entries(edges)) {
        const inside = shot.at(...at(11));
        const best = Math.max(...[4, 5, 6, 7].map((d) => { const v = shot.at(...at(d)); return (Math.max(v, inside) + 0.05) / (Math.min(v, inside) + 0.05); }));
        assert.ok(best >= 3, `${name}边对比度 ${best.toFixed(2)}`);
      }
      await context.close();
    });
  }
});

describe('/astro/ 天文主题页', { concurrency: 4 }, () => {
  for (const [width, height] of [[360, 740], [768, 1024], [1440, 900], [844, 390]]) {
    test(`${width}×${height}：无横向滚动，灯箱照片不变形，关闭按钮在屏幕内`, async () => {
      const { context, page, errors } = await open('/astro/', { viewport: { width, height } });
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'night');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      assert.deepEqual(await page.locator('a[data-photo]').evaluateAll((els) => els.map((a) => a.dataset.photo.split(' ')[0])), ASTRO_PHOTO_CODES);
      for (let i = 0; i < ASTRO_PHOTO_CODES.length; i++) {
        await page.locator('a[data-photo]').nth(i).click();
        const image = page.locator('#lightbox img');
        await image.evaluate((img) => img.decode());
        const { shown, natural } = await image.evaluate((img) => {
          const r = img.getBoundingClientRect();
          return { shown: r.width / r.height, natural: img.naturalWidth / img.naturalHeight };
        });
        assert.ok(Math.abs(shown / natural - 1) < 0.01, `显示比例 ${shown}，原图比例 ${natural}`);
        const button = page.locator('#lightbox button');
        const box = await button.boundingBox();
        assert.ok(box.y >= 0 && box.y + box.height <= height && box.x + box.width <= width, JSON.stringify(box));
        await button.click();
      }
      assert.deepEqual(errors, []);
      await context.close();
    });
  }

  test('手机首次加载不超过 500 KB，且没有第三方请求', async () => {
    const { context, requests, responses } = await open('/astro/', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true });
    let total = 0;
    for (const url of requests) assert.ok(url.startsWith('data:') || new URL(url).origin === base, url);
    for (const r of responses) {
      total += Number(r.headers()['content-length'] ?? 0);
    }
    assert.ok(total > 0 && total <= 500 * 1024, `${Math.round(total / 1024)} KB`);
    await context.close();
  });

  test('灯箱：Esc 关闭并归还焦点，Ctrl+点击不拦截', async () => {
    const { context, page } = await open('/astro/');
    const link = page.locator('#photos a[data-photo]').first();
    await link.focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#lightbox').evaluate((d) => d.open), true);
    const first = GALLERY_PHOTOS[0];
    assert.equal(await page.locator('#lightbox-title').innerText(), `${first.code} ${first.name}，总曝光 ${formatExposure(first.exposureSeconds)}`);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#lightbox').evaluate((d) => d.open), false);
    assert.equal(await link.evaluate((a) => document.activeElement === a), true);
    await link.click({ modifiers: ['Control'] });
    assert.equal(await page.locator('#lightbox').evaluate((d) => d.open), false);
    await context.close();
  });

  test('导航跳转后标题不被挡住', async () => {
    const { context, page } = await open('/astro/', { reducedMotion: 'reduce' });
    for (const id of ['research', 'photos']) {
      await page.click(`nav a[href="#${id}"]`);
      const top = await page.locator(`#${id}-title`).evaluate((h) => h.getBoundingClientRect().top);
      assert.ok(top >= 64 && top < 260, `${id}: ${top}`);
    }
    await context.close();
  });

  test('首屏写明身份；M31 从首屏与摄影区均可打开大图', async () => {
    const { context, page } = await open('/astro/', { reducedMotion: 'reduce' });
    assert.equal(await page.locator('.hero .identity').innerText(), '天体物理方向硕士生');
    await page.locator('.hero').getByText('查看大图').click();
    assert.equal(await page.locator('#lightbox-title').innerText(), `${HERO_PHOTO.code} ${HERO_PHOTO.name}，总曝光 ${formatExposure(HERO_PHOTO.exposureSeconds)}`);
    await page.keyboard.press('Escape');
    await page.locator(`#photos a[data-photo^="${HERO_PHOTO.code} "]`).click();
    assert.equal(await page.locator('#lightbox-title').innerText(), `${HERO_PHOTO.code} ${HERO_PHOTO.name}，总曝光 ${formatExposure(HERO_PHOTO.exposureSeconds)}`);
    await page.keyboard.press('Escape');
    await context.close();
  });

  test('摄影区照片网格：桌面同行等高，手机上都是 3:2', async () => {
    const { context, page } = await open('/astro/');
    for (const [width, height] of [[1440, 900], [800, 400], [768, 1024], [690, 900], [390, 844]]) {
      await page.setViewportSize({ width, height });
      const cards = await page.locator('#photos figure img').evaluateAll((els) => els.map((img) => { const r = img.getBoundingClientRect(); return [r.width, r.height, r.top]; }));
      const [a, b, c] = cards;
      for (const item of cards) assert.ok(Math.abs(item[0] / item[1] - 1.5) < 0.01, `${width}: ${item}`);
      if (width > 960 && c) assert.ok(Math.abs(a[1] - b[1]) < 1 && Math.abs(a[2] - b[2]) < 1 && Math.abs(a[1] - c[1]) < 1 && Math.abs(a[2] - c[2]) < 1, `${width}: ${cards}`);
      else if (width > 680) assert.ok(Math.abs(a[1] - b[1]) < 1 && Math.abs(a[2] - b[2]) < 1, `${width}: ${cards}`);
      else assert.ok(b[2] >= a[2] + a[1] + 40, `${width}: ${cards}`);
    }
    await context.close();
  });

  for (const [font, sizes] of [[26, [[320, 700], [390, 700]]], [30, [[690, 900], [1024, 700]]], [32, [[320, 700], [360, 640]]]]) {
    test(`最小字号放大到 ${font}：首屏文字不碰导航、不被切掉，换底色及时，跳转的标题不被盖住`, async () => {
      const large = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'chrome', args: [`--blink-settings=minimumFontSize=${font}`] });
      try {
        for (const [width, height] of sizes) {
          const page = await (await large.newContext({ viewport: { width, height }, reducedMotion: 'reduce' })).newPage();
          await page.goto(base + '/astro/', { waitUntil: 'networkidle' });
          const { gap, right, photo } = await page.evaluate(() => {
            const text = document.createRange();
            text.selectNodeContents(document.querySelector('.hero .wrap'));
            const parts = [...text.getClientRects(), document.querySelector('.hero .credit svg').getBoundingClientRect()];
            const gap = document.querySelector('.hero h1').getBoundingClientRect().top - document.querySelector('header .band').getBoundingClientRect().bottom;
            const photo = document.querySelector('.hero .photo').getBoundingClientRect().height;
            return { gap, right: Math.max(...parts.map((r) => r.right), ...[...document.querySelectorAll('header a')].map((a) => a.getBoundingClientRect().right)), photo };
          });
          assert.ok(gap >= 0, `${width}: 大名字离导航 ${gap}`);
          assert.ok(right <= width, `${width}: 文字右边到 ${right}`);
          assert.ok(1 > Math.abs(photo - await page.evaluate(() => { const g = document.body.appendChild(document.createElement('i')); g.style.cssText = 'display:block;height:var(--photo-height)'; const h = g.offsetHeight; g.remove(); return h; })), '照片高度不随文字变');
          await page.evaluate((y) => scrollTo(0, y), gap);
          await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
          assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('header .band'), '::before').opacity), '1', String(width));
          for (const id of ['research', 'photos', 'projects']) {
            await page.goto(base + '/astro/#' + id);
            const space = await page.evaluate((v) => document.getElementById(v + '-title').getBoundingClientRect().top - document.querySelector('header .band').getBoundingClientRect().bottom, id);
            assert.ok(space >= 0, `${width} ${id}: 标题离导航 ${space}`);
          }
          await page.close();
        }
      } finally {
        await large.close();
      }
    });
  }

  for (const feature of ['animation-timeline', 'timeline-scope']) {
    test(`浏览器不支持 ${feature} 时，导航一直是实底`, async () => {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
      const page = await context.newPage();
      let replaced = 0;
      await page.route(/\.css$|\/astro\/$/, async (route) => {
        const response = await route.fetch();
        const body = (await response.text()).replaceAll(feature + ':', () => (replaced++, 'x-unsupported:'));
        await route.fulfill({ response, body });
      });
      await page.goto(base + '/astro/');
      assert.ok(replaced > 0);
      for (const y of [0, 900, 0]) {
        await page.evaluate((v) => scrollTo(0, v), y);
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
        assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('header .band'), '::before').opacity), '1', String(y));
      }
      await context.close();
    });
  }

  for (const [width, height] of [[230, 500], [390, 844], [844, 390], [1440, 900]]) {
    test(`${width}×${height}：首屏照片上导航透明，正文滚到后面时不透字`, async () => {
      const { context, page } = await open('/astro/', { viewport: { width, height }, reducedMotion: 'reduce' });
      const solid = () => page.evaluate(() => Number(getComputedStyle(document.querySelector('header .band'), '::before').opacity));
      assert.equal(await solid(), 0);
      // 首屏大名字的上沿碰到导航下沿的那一刻，底色已经不透明；再往下一直如此
      const touch = await page.evaluate(() => document.querySelector('.hero h1').getBoundingClientRect().top - document.querySelector('header .band').getBoundingClientRect().bottom);
      for (const y of [touch, touch + 200, touch + 900]) {
        await page.evaluate((v) => scrollTo(0, v), y);
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
        assert.equal(await solid(), 1, `滚到 ${Math.round(y)}`);
      }
      await context.close();
    });
  }

  test('星空会动，暂停后静止，刷新后仍暂停', async () => {
    const { context, page } = await open('/astro/');
    const first = await canvasData(page);
    await page.waitForTimeout(700);
    assert.notEqual(await canvasData(page), first);
    await page.click('#sky-toggle');
    assert.equal(await page.innerText('#sky-toggle'), '播放星空');
    await page.reload();
    assert.equal(await page.innerText('#sky-toggle'), '播放星空');
    const paused = await canvasData(page);
    await page.waitForTimeout(500);
    assert.equal(await canvasData(page), paused);
    await context.close();
  });

  test('系统减少动态时星空默认静止', async () => {
    const { context, page } = await open('/astro/', { reducedMotion: 'reduce' });
    const first = await canvasData(page);
    await page.waitForTimeout(500);
    assert.equal(await canvasData(page), first);
    assert.equal(await page.innerText('#sky-toggle'), '播放星空');
    await context.close();
  });

  test('之前选过播放，开启减少动态后仍静止', async () => {
    const { context, page } = await open('/astro/');
    await page.click('#sky-toggle');
    await page.click('#sky-toggle');
    assert.equal(await page.innerText('#sky-toggle'), '暂停星空');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.reload();
    const first = await canvasData(page);
    await page.waitForTimeout(500);
    assert.equal(await canvasData(page), first);
    await context.close();
  });

  test('禁用 JS 时内容完整，照片链接直达图片', async () => {
    const { context, page } = await open('/astro/', { javaScriptEnabled: false });
    for (const text of ['BackerMrW', '活动星系核与 TeV 耀变体的光变和偏振', 'siril-ipados']) assert.ok(await page.getByText(text).first().isVisible(), text);
    const links = await page.locator('a[data-photo]').evaluateAll((els) => els.map((a) => a.getAttribute('href')));
    assert.equal(links.length, ASTRO_PHOTO_CODES.length);
    for (const href of links) assert.match((await page.goto(base + href)).headers()['content-type'], /^image\//);
    await context.close();
  });
});

// ── 首页天空里的天体 ───────────────────────────────────────

/** 固定时刻里的目标；at 为参考坐标（1344×756） */
const SKY_TARGETS = [
  { name: 'M42', query: '?skyTime=23:00', at: [800, 127], path: '/astro/m42/', label: 'M42 猎户座大星云 →', deep: true },
  { name: '太阳', query: '?skyTime=17:00', at: [589, 240], path: '/astro/sun/', label: '太阳 →' },
  { name: '月亮', query: '?place=39.9,116.4&at=2026-07-21T13:00:00Z', at: [990, 251], path: '/astro/moon/', label: '月亮 →', deep: true },
  { name: '银河', query: '?place=39.9,116.4&at=2026-08-12T14:00:00Z', at: [760, 300], path: '/astro/deep-sky/', label: '银河 · 深空与银河 →', deep: true },
  { name: '半人马座 ω', query: '?place=31.2,121.5&at=2026-05-13T15:00:00Z', at: [749, 375], path: '/astro/deep-sky/', label: 'NGC 5139 半人马座 ω · 深空与银河 →', deep: true },
  { name: 'M31（南半球）', query: '?place=-34,150&at=2026-10-04T13:00:00Z', at: [741, 348], path: '/astro/m31/', label: 'M31 仙女座星系 →', deep: true },
  { name: '空白', query: '?skyTime=22:00', at: [900, 300], path: '/astro/', label: null, deep: true },
];
const skyTarget = (name) => SKY_TARGETS.find((t) => t.name === name);
const pathOf = (page) => new URL(page.url()).pathname;
const skyHref = (page) => page.locator('#sky-link').getAttribute('href');
const loaded = (page, name) => page.evaluate((n) => performance.getEntriesByType('resource').some((e) => e.name.includes(n)), name);
/** 首屏接管、过渡代码到位；夜里还要等暗星下载完并画进画面 */
const skyReady = async (page, deep) => {
  await page.waitForSelector('#meadow-canvas.is-ready');
  await page.waitForFunction((names) => names.every((n) => performance.getEntriesByType('resource').some((e) => e.name.includes(n))), ['sky-flight', ...(deep ? ['star-faint'] : [])]);
  // 细图分几帧画完才换上，画面连续几帧不再变慢后再算准备好
  await page.evaluate(() => new Promise((done) => { let n = 0; const tick = () => (++n < 40 ? requestAnimationFrame(tick) : done()); tick(); }));
};
/** 把鼠标移到目标上，直到链接换成它的地址 */
const aimAt = async (page, [x, y], path) => {
  for (let i = 0; i < 40; i++) {
    await page.mouse.move(x + (i % 2), y);
    if (await loaded(page, 'sky-targets') && await skyHref(page) === path) return;
    await page.waitForTimeout(100);
  }
  assert.fail(`悬停后链接仍是 ${await skyHref(page)}，应为 ${path}`);
};
/** 记下等待提示、过渡层和标签上出现过的文字，换页后仍能读到 */
const recordSky = () => {
  const seen = { tips: [], labels: [], layers: [] };
  window.skySeen = seen;
  const note = (list, value) => { if (value && !list.includes(value)) list.push(value); };
  const look = () => {
    document.querySelectorAll('.flight-status').forEach((el) => note(seen.tips, el.textContent));
    const aim = document.querySelector('.sky-aim');
    if (aim?.style.opacity === '1') note(seen.labels, aim.querySelector('span').textContent);
    for (const name of ['sky-flight', 'flight-layer', 'flight-sun']) if (document.querySelector('.' + name)) note(seen.layers, name);
    if (location.pathname === '/') sessionStorage.setItem('skySeen', JSON.stringify(seen));
  };
  if (location.pathname === '/') new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['style', 'class'] });
};
const skySeen = (page) => page.evaluate(() => JSON.parse(sessionStorage.getItem('skySeen')));
/** 不预取，否则瞬间换页 */
const noPrefetch = () => { HTMLScriptElement.supports = () => false; };
/** 落地页先回 204：不换页，画面停在过渡的最后一帧，好截图；之后再点一下就重新前往 */
const stayPut = async (page, path) => {
  const match = (url) => url.pathname === path;
  await page.route(match, (route) => route.fulfill({ status: 204 }));
  return () => page.unroute(match);
};
/** 过渡最后一帧与落地页首屏背景的最大色差；文字、照片、月面和星光闪烁都不参与比较 */
const landingGap = async (page, last) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload({ waitUntil: 'networkidle' });
  await page.addStyleTag({ content: 'header, main, footer, .hero .wrap, .hero picture, .moon-disc, #sky-toggle { visibility: hidden !important }' });
  const { width, height } = page.viewportSize();
  const tall = Math.min(height, Math.floor(await page.locator('.hero .photo').evaluate((el) => el.getBoundingClientRect().bottom)));
  const small = (png) => sharp(png).extract({ left: 0, top: 0, width, height: tall }).removeAlpha().resize(64, 36).raw().toBuffer();
  const [a, b] = await Promise.all([small(last), small(await page.screenshot())]);
  return a.reduce((max, v, i) => Math.max(max, Math.abs(v - b[i])), 0);
};
/** 真实触摸：经 DevTools 协议发出，浏览器自己决定算不算点击 */
const touchOn = async (page) => {
  const cdp = await page.context().newCDPSession(page);
  return (type, ...points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
};

describe('首页天空里的天体', { concurrency: 4 }, () => {
  const view = placeIn(1280, 720);

  for (const { name, query, at, path, label, deep } of SKY_TARGETS) {
    test(`${name}：悬停当场换地址，右键不跳转，Ctrl+点击开新标签页，点击到 ${path}`, async () => {
      const { context, page, errors, requests } = await open('/' + query, { init: recordSky });
      await skyReady(page, deep);
      const point = view.to(...at);
      const ground = view.to(700, 640);
      await aimAt(page, point, path);
      if (label) {
        await page.waitForFunction((text) => { const el = document.querySelector('.sky-aim'); return el?.style.opacity === '1' && el.textContent === text; }, label);
        const tip = await page.locator('.sky-aim').evaluate((el) => {
          const box = (n) => { const r = n.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; };
          return { hidden: el.getAttribute('aria-hidden'), events: getComputedStyle(el).pointerEvents, label: box(el.querySelector('span')), avoid: ['.hero-copy', '.hub-nav', '.scene-controls'].map((q) => box(document.querySelector(q))) };
        });
        assert.deepEqual([tip.hidden, tip.events], ['true', 'none']);
        assert.ok(tip.label.width > 0 && tip.label.x >= 11.5 && tip.label.x + tip.label.width <= 1268.5, JSON.stringify(tip.label));
        for (const box of tip.avoid) assert.ok(apart(tip.label, box), JSON.stringify(tip));
      } else {
        await page.waitForTimeout(250);
        assert.deepEqual((await skySeen(page))?.labels ?? [], [], '空白天空没有提示');
      }

      // 移开后复原
      await page.mouse.move(...ground);
      assert.equal(await skyHref(page), '/astro/');
      await page.waitForFunction(() => { const el = document.querySelector('.sky-aim'); return !el || getComputedStyle(el).opacity === '0'; });

      // 同一次事件里地址就已换好，这时标签还没出来
      const sync = await page.evaluate(([x, y]) => {
        const link = document.getElementById('sky-link');
        link.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', isPrimary: true, clientX: x, clientY: y }));
        return [link.getAttribute('href'), document.querySelector('.sky-aim')?.style.opacity === '1'];
      }, point);
      assert.deepEqual(sync, [path, false]);

      await page.mouse.click(...point, { button: 'right' });
      await page.waitForTimeout(250);
      assert.equal(pathOf(page), '/');
      assert.equal(await page.locator('.sky-flight').count(), 0);
      assert.equal(await skyHref(page), path, '右键复制到的是专题地址');
      await page.keyboard.press('Escape');

      await page.mouse.move(...ground);
      await aimAt(page, point, path);
      await page.keyboard.down('Control');
      const [tab] = await Promise.all([context.waitForEvent('page'), page.mouse.click(...point)]);
      await page.keyboard.up('Control');
      await tab.waitForURL('**' + path);
      await tab.close();
      assert.equal(pathOf(page), '/');
      assert.equal(requests.some((u) => u.includes('/_astro/m42.')), false, '首页不取 M42 大图');

      await aimAt(page, point, path);
      await page.mouse.click(...point);
      await page.waitForURL('**' + path);
      assert.deepEqual(errors, []);
      await context.close();
    });
  }

  test('鼠标按下后拖动再松开，不算点击', async () => {
    const { context, page, errors } = await open('/?skyTime=23:00', { init: recordSky });
    await skyReady(page, true);
    const [x, y] = view.to(800, 127);
    await aimAt(page, [x, y], '/astro/m42/');
    // 链接自带的拖拽会吞掉 click；直接补一个 click，确认位移保护本身有效
    await page.evaluate(([x, y]) => {
      const link = document.getElementById('sky-link');
      const fire = (type, dx) => link.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: 'mouse', pointerId: 1, isPrimary: true, detail: type === 'click' ? 1 : 0, clientX: x + dx, clientY: y }));
      fire('pointerdown', 0);
      fire('pointermove', 20);
      fire('pointerup', 0);
      window.dragPrevented = !fire('click', 0);
    }, [x, y]);
    assert.equal(await page.evaluate(() => window.dragPrevented), true);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 30, y + 10, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(500);
    assert.equal(pathOf(page), '/');
    assert.equal(await page.locator('.sky-flight').count(), 0);
    assert.deepEqual(errors, []);
    await context.close();
  });

  for (const [width, height, name] of [[1280, 720, '月亮'], [390, 844, 'M42']]) {
    test(`${width}×${height} 触屏：点一下直达${name}，先离开再点击也不丢目标`, async () => {
      const { query, at, path, label } = skyTarget(name);
      const { context, page, errors } = await open('/' + query, {
        viewport: { width, height }, hasTouch: true, isMobile: true,
        init: `(${recordSky})(); (${noPrefetch})();`,
      });
      await skyReady(page, true);
      await page.evaluate(() => {
        window.order = [];
        for (const type of ['pointerup', 'pointerleave', 'click']) document.getElementById('sky-link').addEventListener(type, () => window.order.push(type), true);
      });
      const release = await stayPut(page, path);
      await page.touchscreen.tap(...placeIn(width, height).to(...at));
      await page.waitForFunction(() => document.querySelector('.sky-flight'));
      assert.deepEqual(await page.evaluate(() => window.order), ['pointerup', 'pointerleave', 'click']);
      assert.equal(await skyHref(page), path);
      assert.deepEqual((await skySeen(page)).labels, [label], '点下去就显示点中了什么');
      await page.waitForFunction(() => document.querySelector('.sky-flight .flight-status')?.textContent);
      await release();
      await page.touchscreen.tap(width / 2, height / 2);
      await page.waitForURL('**' + path);
      assert.deepEqual(errors, []);
      await context.close();
    });
  }

  test('触屏：滑动、双指、被系统取消都不跳转，之后点一下照常', async () => {
    const { context, page, errors } = await open('/?skyTime=23:00', { hasTouch: true });
    await skyReady(page, true);
    const [x, y] = view.to(800, 127);
    const touch = await touchOn(page);
    const stays = async (what) => {
      await page.waitForTimeout(450);
      assert.equal(pathOf(page), '/', what);
      assert.equal(await page.locator('.sky-flight').count(), 0, what);
    };
    await touch('touchStart', [x, y]);
    for (const d of [10, 30, 60]) await touch('touchMove', [x, y + d]);
    await touch('touchEnd');
    await stays('滑动');
    await touch('touchStart', [x, y]);
    await touch('touchStart', [x, y], [x + 80, y + 40]);
    await touch('touchEnd');
    await stays('双指');
    await touch('touchStart', [x, y]);
    await touch('touchCancel');
    await stays('取消');
    await page.touchscreen.tap(x, y);
    await page.waitForURL('**/astro/m42/');
    assert.deepEqual(errors, []);
    await context.close();
  });

  test('辨认代码晚到 600 毫秒：先说正在辨认，再去正确的专题', async () => {
    const { context, page, errors } = await open('/?skyTime=23:00', { init: recordSky });
    await skyReady(page, true);
    await page.route(/sky-targets/, async (route) => { await new Promise((done) => setTimeout(done, 600)); await route.continue(); });
    await page.mouse.click(...view.to(800, 127));
    const tip = page.locator('.flight-status', { hasText: '正在辨认这里的天体…' });
    await tip.waitFor();
    assert.equal(await tip.getAttribute('role'), 'status');
    await page.mouse.click(...view.to(700, 200)); // 等待中再点，不改目标也不重复提交
    await page.waitForURL('**/astro/m42/');
    assert.deepEqual((await skySeen(page)).tips[0], '正在辨认这里的天体…');
    assert.deepEqual(errors, []);
    await context.close();
  });

  for (const [name, handler] of [
    ['下载失败', (route) => route.abort()],
    ['超过 1,200 毫秒', async (route) => { await new Promise((done) => setTimeout(done, 10000)); await route.continue().catch(() => {}); }],
  ]) {
    test(`辨认代码${name}：到总览的专题一节自己选，不送错页`, async () => {
      const { context, page } = await open('/?skyTime=23:00', { init: recordSky });
      const crashes = [];
      page.on('pageerror', (e) => crashes.push(String(e)));
      await skyReady(page, true);
      await page.route(/sky-targets/, handler);
      await page.mouse.click(...view.to(800, 127));
      await page.waitForURL('**/astro/#topics');
      assert.equal((await skySeen(page)).layers.length, 0, '没认出来时不飞行');
      await page.waitForFunction(() => { const r = document.getElementById('topics-title').getBoundingClientRect(); return r.top >= 64 && r.bottom <= innerHeight; }); // 平滑滚动，等它到位
      assert.deepEqual(crashes, []);
      await context.close();
    });
  }

  test('等待辨认时按 Esc：留在首页，提示收起，之后还能再点', async () => {
    const { context, page, errors } = await open('/?skyTime=23:00');
    await skyReady(page, true);
    await page.route(/sky-targets/, async (route) => { await new Promise((done) => setTimeout(done, 700)); await route.continue(); });
    const point = view.to(800, 127);
    await page.mouse.click(...point);
    await page.locator('.flight-status').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.flight-status').count(), 0);
    await page.waitForTimeout(1500);
    assert.equal(pathOf(page), '/');
    assert.equal(await page.locator('.sky-flight').count(), 0);
    await page.mouse.click(...point);
    await page.waitForURL('**/astro/m42/');
    assert.deepEqual(errors, []);
    await context.close();
  });

  test('没碰天空就不取辨认代码；正午天上没有目标，碰了也不取', async () => {
    const extra = (requests) => requests.filter((u) => /sky-targets|topic-visuals/.test(u));
    const idle = await open('/?skyTime=23:00');
    await skyReady(idle.page, true);
    await idle.page.waitForTimeout(5000);
    assert.deepEqual(extra(idle.requests), []);
    await idle.context.close();

    const noon = await open('/?skyTime=12:30');
    await skyReady(noon.page, false);
    for (const x of [500, 700, 900]) await noon.page.mouse.move(x, 200);
    await noon.page.waitForTimeout(400);
    await noon.page.mouse.click(700, 200);
    await noon.page.waitForURL('**/astro/');
    assert.deepEqual(extra(noon.requests), []);
    await noon.context.close();
  });

  for (const name of ['月亮', 'M42', '银河']) {
    test(`抬头去${name}：最后一帧的星空和背景与落地页一致，不多取 M31`, async (t) => {
      const { query, at, path } = skyTarget(name);
      const { context, page, errors, requests } = await open('/' + query, { init: `(${recordSky})(); (${noPrefetch})();` });
      await skyReady(page, true);
      const release = await stayPut(page, path);
      await page.mouse.click(...view.to(...at));
      const { slug, title } = ASTRO_TOPICS.find((topic) => topicPath(topic.slug) === path);
      await page.waitForFunction((text) => [...document.querySelectorAll('.sky-flight .flight-status')].some((el) => el.textContent === text), openingText(title));
      assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.flight-photo')).opacity), '1');
      await page.evaluate(() => { document.querySelector('.sky-flight .flight-status').style.visibility = 'hidden'; });
      const last = await page.screenshot();
      assert.deepEqual(requests.filter((u) => /\/_astro\/m(31|42)\./.test(u)), [], '照片由落地页自己取');
      await release();
      await page.mouse.click(640, 360);
      await page.waitForURL('**' + path);
      const worst = await landingGap(page, last);
      t.diagnostic(`${slug} 最大色差 ${worst}`);
      assert.ok(worst <= 6, `${slug}: ${worst}`);
      assert.deepEqual(errors, []);
      await context.close();
    });
  }

  for (const [width, height] of [[1280, 720], [1440, 1000]]) test(`${width}×${height} 去太阳页：从点击处铺开暖色，全程不出现整屏夜空`, async (t) => {
    const { query, at, path } = skyTarget('太阳');
    const { context, page, errors, requests } = await open('/' + query, { viewport: { width, height }, init: `(${recordSky})(); (${noPrefetch})();` });
    await skyReady(page, false);
    const release = await stayPut(page, path);
    const [x, y] = placeIn(width, height).to(...at);
    await page.evaluate(() => {
      const orig = Element.prototype.animate;
      Element.prototype.animate = function (...args) {
        const move = orig.apply(this, args);
        if (this.classList?.contains('flight-sun')) {
          Element.prototype.animate = orig;
          move.pause();
          window.sunMove = move;
        }
        return move;
      };
    });
    await page.mouse.click(x, y);
    await page.waitForFunction(() => window.sunMove);
    const night = async (png) => {
      const { data } = await sharp(png ?? await page.screenshot()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      let dark = 0;
      for (let i = 0; i < data.length; i += 3) if (Math.abs(data[i] - 20) + Math.abs(data[i + 1] - 22) + Math.abs(data[i + 2] - 31) <= 12) dark++;
      return dark / (data.length / 3);
    };
    for (const time of [0, 155, 310, 465, 619]) {
      await page.evaluate((v) => { window.sunMove.currentTime = v; }, time);
      const share = await night();
      t.diagnostic(`${time} 毫秒：夜空色占 ${(share * 100).toFixed(1)}%`);
      assert.ok(share < 0.35, `${time} 毫秒 ${share}`);
    }
    const spread = await page.evaluate(() => window.sunMove.effect.getKeyframes()[0].clipPath);
    const [ox, oy] = spread.match(/at ([\d.]+)px ([\d.]+)px/).slice(1).map(Number);
    assert.ok(Math.hypot(ox - x, oy - y) < 1.5, spread);
    await page.waitForSelector('.flight-sun .flight-photo');
    // 慢机器上截图前可能已经出现“正在打开…”，这里只比底色
    await page.evaluate(() => { document.querySelector('.sky-flight .flight-status').style.visibility = 'hidden'; });
    await page.evaluate(() => { window.sunMove.currentTime = 620; });
    const last = await page.screenshot();
    assert.equal((await skySeen(page)).layers.includes('flight-layer'), false, '不抬头');
    assert.deepEqual(requests.filter((u) => /\/_astro\/m31\./.test(u)), []);
    await page.evaluate(() => window.sunMove.play());
    await page.waitForFunction((text) => document.querySelector('.sky-flight .flight-status')?.textContent === text, openingText('太阳'));
    await release();
    await page.mouse.click(640, 360);
    await page.waitForURL('**' + path);
    assert.ok(await night(last) < 0.35);
    const worst = await landingGap(page, last);
    t.diagnostic(`太阳终帧最大色差 ${worst}`);
    assert.ok(worst <= 6, String(worst));
    assert.deepEqual(errors, []);
    await context.close();
  });

  test('每个目标的页面最多取一次；只有总览和 M31 才取 M31 照片', async () => {
    // 预取不一定出现在页面的请求记录里，单独开一个服务器数
    const hits = [];
    const own = await serve((req) => hits.push(new URL(req.url, 'http://x').pathname));
    try {
      for (const { name, query, at, path, deep } of SKY_TARGETS) {
        hits.length = 0;
        const { context, page } = await open('/' + query, { origin: own.origin });
        await skyReady(page, deep);
        const point = view.to(...at);
        await aimAt(page, point, path);
        await page.waitForTimeout(400); // 预取已经发出
        const before = hits.filter((p) => /^\/_astro\/m31\./.test(p)).length;
        assert.equal(before > 0, ['空白', 'M31（南半球）'].includes(name), `${name} 悬停时取 M31 照片 ${before} 次`);
        assert.equal(hits.filter((p) => /^\/_astro\/m42\./.test(p)).length, 0, name);
        await page.mouse.click(...point);
        await page.waitForURL('**' + path);
        await page.waitForLoadState('networkidle');
        assert.deepEqual(hits.filter((p) => p.startsWith('/astro')), [path], name);
        await context.close();
      }
    } finally {
      own.close();
    }
  });

  test('键盘在任何天象下都进总览，鼠标正停在月亮上也一样', async () => {
    for (const name of ['月亮', '太阳', 'M42']) {
      const { query, at, path, deep } = skyTarget(name);
      const { context, page, errors } = await open('/' + query);
      await skyReady(page, deep);
      await aimAt(page, view.to(...at), path);
      for (let i = 0; i < 8 && await page.evaluate(() => document.activeElement.id !== 'sky-link'); i++) await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement.id), 'sky-link');
      assert.equal(await skyHref(page), '/astro/', name);
      assert.equal(await page.getByRole('link', { name: '进入天文专题总览', exact: true }).count(), 1);
      await page.keyboard.press('Enter');
      await page.waitForURL('**/astro/');
      assert.deepEqual(errors, []);
      await context.close();
    }
  });

  for (const [name, options, prepare] of [
    ['暂停', {}, (page) => page.locator('#breeze-toggle').click()],
    ['减少动态', { reducedMotion: 'reduce' }, async () => {}],
  ]) {
    test(`${name}时：点月亮直接跳转，不飞行；点下去以后目标不再变`, async () => {
      const { query, at, path } = skyTarget('月亮');
      const { context, page, errors } = await open('/' + query, { ...options, init: recordSky });
      await page.waitForSelector('#meadow-canvas.is-ready');
      await page.waitForFunction(() => performance.getEntriesByType('resource').some((e) => e.name.includes('star-faint')));
      await page.waitForTimeout(300);
      await prepare(page);
      const point = view.to(...at);
      await aimAt(page, point, path);
      await page.waitForFunction(() => document.querySelector('.sky-aim')?.style.opacity === '1');
      if (options.reducedMotion) assert.equal(await page.locator('.sky-aim').evaluate((el) => getComputedStyle(el).transitionDuration), '0s', '提示没有渐变');
      const frozen = await page.evaluate(([x, y]) => {
        const link = document.getElementById('sky-link');
        addEventListener('click', (e) => e.preventDefault(), { once: true });
        const fire = (type, dx = 0) => link.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: 'mouse', pointerId: 1, isPrimary: true, detail: type === 'click' ? 1 : 0, clientX: x + dx, clientY: y }));
        fire('pointerdown');
        fire('pointerup');
        fire('click');
        fire('pointermove', -200);
        return [link.getAttribute('href'), document.querySelector('.sky-aim').style.opacity];
      }, point);
      assert.deepEqual(frozen, [path, '0']);
      await page.mouse.move(...view.to(700, 640));
      await aimAt(page, point, path);
      await page.mouse.click(...point);
      await page.waitForURL('**' + path);
      assert.deepEqual((await skySeen(page)).layers, []);
      assert.deepEqual(errors, []);
      await context.close();
    });
  }

  test('夜里停在屋顶小猫身上：地址仍是总览，没有提示，点它不跳转', async () => {
    const { context, page, errors } = await open('/?skyTime=23:00', { init: recordSky });
    await skyReady(page, true);
    await aimAt(page, view.to(800, 127), '/astro/m42/'); // 先锁定一个目标再移过去
    const cat = view.to(1008, 312);
    await page.mouse.move(...cat, { steps: 6 });
    assert.equal(await skyHref(page), '/astro/');
    await page.waitForFunction(() => { const el = document.querySelector('.sky-aim'); return !el || getComputedStyle(el).opacity === '0'; });
    await page.evaluate(() => { window.skySeen.labels.length = 0; sessionStorage.setItem('skySeen', JSON.stringify(window.skySeen)); });
    await page.waitForTimeout(250);
    assert.deepEqual((await skySeen(page))?.labels ?? [], [], '标签没有跟过来');
    await page.mouse.click(...cat);
    await page.waitForTimeout(400);
    assert.equal(pathOf(page), '/');
    assert.equal(await skyHref(page), '/astro/');
    assert.deepEqual(errors, []);
    await context.close();
  });
});

describe('天文子专题页', { concurrency: 4 }, () => {
  for (const { slug, title } of ASTRO_TOPICS) {
    const path = topicPath(slug);
    test(`${path}：三种宽度无横向滚动，手机首次加载不超过 500 KB，无第三方请求，零报错`, async (t) => {
      const { context, page, errors, requests, responses } = await open(path, { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true });
      assert.equal(await page.locator('h1').innerText(), title);
      for (const url of requests) assert.ok(url.startsWith('data:') || new URL(url).origin === base, url);
      const total = responses.reduce((sum, r) => sum + Number(r.headers()['content-length'] ?? 0), 0);
      t.diagnostic(`${path} 手机首次加载 ${(total / 1024).toFixed(1)} KB`);
      assert.ok(total > 0 && total <= 500 * 1024, `${Math.round(total / 1024)} KB`);
      assert.deepEqual(errors, []);
      await context.close();
      for (const [width, height] of [[360, 740], [768, 1024], [1440, 900]]) {
        const wide = await open(path, { viewport: { width, height } });
        assert.ok(await wide.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width} 横向滚动`);
        assert.deepEqual(wide.errors, []);
        await wide.context.close();
      }
    });
  }

  test('320 宽、最小字号 32：每个专题的导航都不溢出，不压住大标题', async () => {
    const large = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'chrome', args: ['--blink-settings=minimumFontSize=32'] });
    try {
      const page = await (await large.newContext({ viewport: { width: 320, height: 700 }, reducedMotion: 'reduce' })).newPage();
      for (const { slug } of ASTRO_TOPICS) {
        await page.goto(base + topicPath(slug), { waitUntil: 'networkidle' });
        const got = await page.evaluate(() => {
          const right = [...document.querySelectorAll('header a, header .crumb')].map((el) => el.getBoundingClientRect().right);
          const title = document.createRange();
          title.selectNodeContents(document.querySelector('h1'));
          return { right: Math.max(...right), title: Math.max(...[...title.getClientRects()].map((r) => r.right)), gap: document.querySelector('h1').getBoundingClientRect().top - document.querySelector('header .band').getBoundingClientRect().bottom };
        });
        assert.ok(got.right <= 320 && got.title <= 320 && got.gap >= 0, `${slug} ${JSON.stringify(got)}`);
      }
    } finally {
      await large.close();
    }
  });

  test('月亮页按此刻画月相；脚本没到时，3 秒后才露出上弦月和它的说明', async () => {
    const live = await open('/astro/moon/');
    await live.page.waitForSelector('#moon-canvas.is-ready');
    assert.match(await live.page.locator('#moon-phase-note').innerText(), /^此刻月相：(新月|蛾眉月|上弦月|盈凸月|满月|亏凸月|下弦月|残月)，照亮 \d+%\n按当前时间绘制的示意图，北在上，不是照片$/);
    assert.equal(await live.page.locator('svg.moon-static').isVisible(), false);
    assert.equal(await live.page.locator('p.moon-static').isVisible(), false);
    assert.ok(await live.page.locator('#moon-canvas').evaluate((c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 3 && v > 0)), '画了月面');
    assert.deepEqual(live.errors, []);
    await live.context.close();

    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();
    await page.route(/moon-page/, (route) => route.abort());
    await page.goto(base + '/astro/moon/');
    const shown = () => page.evaluate(() => [...document.querySelectorAll('.moon-static')].map((el) => getComputedStyle(el).visibility));
    assert.deepEqual(await shown(), ['hidden', 'hidden']);
    await page.waitForFunction(() => [...document.querySelectorAll('.moon-static')].every((el) => getComputedStyle(el).visibility === 'visible'), null, { timeout: 6000 });
    await context.close();
  });

  test('深空页照片按顺序排，首屏已有的照片不再重复', async () => {
    for (const [slug, photos] of [['deep-sky', DEEP_SKY_CODES], ['m31', ['M31']], ['m42', ['M42']], ['moon', []], ['sun', []]]) {
      const { context, page } = await open(topicPath(slug));
      assert.deepEqual(await page.locator('a[data-photo]').evaluateAll((els) => els.map((a) => a.dataset.photo.split(' ')[0])), photos, slug);
      if (photos.length) {
        await page.locator('a[data-photo]').first().click();
        assert.equal(await page.locator('#lightbox').evaluate((d) => d.open), true, slug);
        await page.keyboard.press('Escape');
      }
      await context.close();
    }
  });

  test('禁用 JS：五张卡片、太阳提示、静态月相和说明、页底导航都看得见、点得动', async () => {
    const { context, page } = await open('/astro/', { javaScriptEnabled: false });
    const cards = page.locator('#topics a[data-topic-card]');
    assert.deepEqual(await cards.evaluateAll((els) => els.map((a) => a.getAttribute('href'))), ASTRO_TOPICS.map((topic) => topicPath(topic.slug)));
    for (let i = 0; i < 5; i++) assert.ok(await cards.nth(i).isVisible());
    await cards.first().click();
    await page.waitForURL('**/astro/moon/');
    assert.ok(await page.locator('svg.moon-static').isVisible());
    assert.ok(await page.getByText('静态示意图，画的是上弦月，不代表今天的月相；不是照片').isVisible());
    for (const [i, { slug }] of ASTRO_TOPICS.entries()) {
      assert.equal(pathOf(page), topicPath(slug));
      const pager = page.locator('nav[aria-label="专题切换"]');
      const around = [ASTRO_TOPICS[i - 1], ASTRO_TOPICS[i + 1]].map((topic) => topic && topicPath(topic.slug));
      assert.deepEqual(await pager.locator('a').evaluateAll((els) => els.map((a) => a.getAttribute('href'))), [around[0], '/astro/', around[1]].filter(Boolean));
      if (slug === 'sun') {
        const warning = page.getByRole('note', { name: '不要直接看太阳' });
        assert.ok(await warning.isVisible());
        for (const text of ['ISO 12312-2', '巴德膜 OD 5.0', '墨镜、熏黑的玻璃']) assert.ok(await warning.getByText(text).isVisible(), text);
      }
      if (around[1]) await pager.locator('a.next').click();
      if (around[1]) await page.waitForURL('**' + around[1]);
    }
    await page.goto(base + '/?skyTime=23:00');
    await page.mouse.click(...placeIn(1280, 720).to(800, 127));
    await page.waitForURL('**/astro/');
    await context.close();
  });
});

// 逐个执行：各页面共用一个渲染进程，没有显卡时并行会互相卡死
describe('其他页面', () => {
  // 失败的测试走不到自己的 close，留着的页面会拖住后面的测试
  afterEach(() => Promise.all(browser.contexts().map((c) => c.close())));

  test('/agn/ 标题如实，说明贴图来源，能返回首页', async () => {
    const { context, page } = await open('/agn/', { init: skipDrawing });
    assert.equal(await page.innerText('h1'), '活动星系核示意');
    assert.doesNotMatch(await page.content(), /GRMHD/);
    assert.match(await page.locator('#aboutModal').textContent(), /不是数值模拟[\s\S]*AI 图像模型/);
    assert.equal(await page.locator('.back-link').getAttribute('href'), '/#research');
    await context.close();
  });

  test('/agn/ 键盘焦点不进入被遮住或隐藏的控件', async () => {
    const { context, page } = await open('/agn/', { viewport: { width: 800, height: 300 }, reducedMotion: 'reduce', init: skipDrawing });
    const focused = () => page.evaluate(() => document.activeElement.id);
    await page.locator('#btnAbout').focus();
    await page.keyboard.press('Enter');
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Shift+Tab');
      assert.ok(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement.closest('#aboutModal')), await focused());
    }
    await page.keyboard.press('Escape');
    assert.equal(await focused(), 'btnAbout');
    await page.locator('#btnCinema').focus();
    await page.keyboard.press('Enter');
    assert.equal(await focused(), 'btnPlayCinema');
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Tab');
      assert.ok(await page.evaluate(() => !document.activeElement.closest('.hud-layer')), await focused());
    }
    await context.close();
  });

  test('/agn/ 能画出画面，WebGL 丢失后显示提示', async () => {
    const { context, page, errors } = await open('/agn/', { viewport: { width: 320, height: 240 } });
    await clickPlay(page);
    await page.waitForFunction(() => /\d+ FPS/.test(document.getElementById('fpsBadge').textContent), null, { timeout: 90000 });
    assert.ok(await page.locator('#webglError').isHidden());
    assert.deepEqual(errors, []);
    await page.evaluate(() => document.getElementById('glCanvas').getContext('webgl').getExtension('WEBGL_lose_context').loseContext());
    await page.locator('#webglError').waitFor({ state: 'visible' });
    await context.close();
  });

  // 提示出现后，焦点只能停在提示里
  async function assertNoticeOwnsFocus(page) {
    await page.locator('#webglError').waitFor({ state: 'visible' });
    assert.ok(await page.evaluate(() => !!document.activeElement.closest('#webglError')));
    await page.keyboard.press('h');
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Tab');
      assert.ok(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement.closest('#webglError')));
    }
  }

  for (const [name, init] of [
    ['不支持 WebGL', () => { HTMLCanvasElement.prototype.getContext = () => null; }],
    ['着色器编译失败', () => { WebGLRenderingContext.prototype.getShaderParameter = () => false; }],
  ]) {
    test(`/agn/ ${name}时显示提示并接管焦点`, async () => {
      const { context, page, errors } = await open('/agn/', { init });
      await assertNoticeOwnsFocus(page);
      assert.deepEqual(errors.filter((e) => !e.startsWith('Shader error')), []);
      await context.close();
    });
  }

  test('/agn/ 说明打开时 WebGL 丢失，提示不被说明盖住', async () => {
    const { context, page } = await open('/agn/', { init: skipDrawing });
    await page.click('#btnAbout');
    await page.evaluate(() => document.getElementById('glCanvas').getContext('webgl').getExtension('WEBGL_lose_context').loseContext());
    await assertNoticeOwnsFocus(page);
    assert.ok(await page.locator('#aboutModal').isHidden());
    await context.close();
  });

  test('/agn/ 手机上收起参数、退出隐藏界面后，焦点回到看得见的按钮', async () => {
    const { context, page } = await open('/agn/', { viewport: { width: 360, height: 740 }, init: skipDrawing });
    const focused = () => page.evaluate(() => document.activeElement.id);
    await page.keyboard.press('h');
    assert.equal(await focused(), 'btnPlayCinema');
    await page.keyboard.press('Tab');
    assert.equal(await focused(), 'btnExitCinema');
    await page.keyboard.press('Enter');
    assert.equal(await focused(), 'btnToggleControlsMobile');
    await page.keyboard.press('Enter');
    await page.locator('#btnCloseControls').focus();
    await page.keyboard.press('Enter');
    assert.ok(await page.locator('#controlPanel').isHidden());
    assert.equal(await focused(), 'btnToggleControlsMobile');
    await page.locator('#btnAboutMobile').focus();
    await page.keyboard.press('h');
    await page.keyboard.press('h');
    assert.equal(await focused(), 'btnAboutMobile');
    await context.close();
  });

  test('/agn/ 打开后再开启减少动态，画面停下', async () => {
    const { context, page } = await open('/agn/', { init: skipDrawing });
    await clickPlay(page);
    const angle = () => page.locator('#phiSlider').inputValue();
    const first = await angle();
    await page.waitForFunction((v) => document.getElementById('phiSlider').value !== v, first);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForTimeout(1500); // 等视角缓动结束
    const stopped = await angle();
    await page.waitForTimeout(1000);
    assert.equal(await angle(), stopped);
    assert.equal(await page.locator('#btnAutoOrbit').textContent(), '播放时环绕：关');
    await context.close();
  });

  const canvasSize = (page) => page.evaluate(() => { const c = document.getElementById('glCanvas'); return [c.width, c.height]; });
  const waitForSize = (page, w, h) => page.waitForFunction(([w, h]) => {
    const c = document.getElementById('glCanvas');
    return document.getElementById('fpsBadge').textContent.startsWith('静止') && Math.abs(c.width - w) <= 1 && Math.abs(c.height - h) <= 1;
  }, [w, h]);

  for (const [dpr, width, height] of [[1, 1280, 720], [1.25, 801, 603], [2, 1440, 900], [3, 390, 844]]) {
    test(`/agn/ 像素比 ${dpr}：停稳后等于屏幕分辨率，改窗口后跟着变`, async () => {
      const { context, page } = await open('/agn/', { viewport: { width, height }, deviceScaleFactor: dpr, reducedMotion: 'reduce', init: skipDrawing });
      await waitForSize(page, width * dpr, height * dpr);
      assert.match(await page.locator('#fpsBadge').getAttribute('title'), /^画面静止。\d+×\d+，与窗口一致$/);
      await page.setViewportSize({ width: height, height: width }); // 横竖屏切换
      await waitForSize(page, height * dpr, width * dpr);
      await context.close();
    });
  }

  test('/agn/ 补到一半时拖动，立即放弃这次补画', async () => {
    const { context, page } = await open('/agn/', { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2, init: () => {
      window.strips = []; // 每次画场景的起始行
      WebGLRenderingContext.prototype.drawArrays = () => {};
      WebGLRenderingContext.prototype.readPixels = () => { const end = performance.now() + 20; while (performance.now() < end); };
      const scissor = WebGLRenderingContext.prototype.scissor;
      WebGLRenderingContext.prototype.scissor = function (x, y, w, h) {
        window.strips.push([y, w]);
        if (y > 0 && !window.interrupted) { // 第二块刚画完就滚轮缩放
          window.interrupted = window.strips.length;
          document.getElementById('glCanvas').dispatchEvent(new WheelEvent('wheel', { deltaY: 300, cancelable: true }));
        }
        scissor.call(this, x, y, w, h);
      };
    } });
    await page.waitForFunction(() => window.interrupted && window.strips.length > window.interrupted);
    const [row, width] = await page.evaluate(() => window.strips[window.interrupted]);
    assert.equal(row, 0);
    assert.ok(width < 3200, `${width}`);
    await waitForSize(page, 3200, 1800);
    await context.close();
  });

  test('/agn/ 暂停、补画、改窗口的过程中没有黑帧', async () => {
    // 场景换成纯色，软件渲染也画得快；光晕和尺寸切换走真实流程
    const { context, page } = await open('/agn/', { viewport: { width: 1200, height: 700 }, deviceScaleFactor: 2, init: () => {
      const { shaderSource } = WebGLRenderingContext.prototype;
      WebGLRenderingContext.prototype.shaderSource = function (shader, source) {
        shaderSource.call(this, shader, source.includes('uDiskTex') ? 'precision highp float; void main() { gl_FragColor = vec4(0.5, 0.3, 0.2, 0.0); }' : source);
      };
    } });
    const darkest = async () => {
      const shot = await page.screenshot({ clip: { x: 590, y: 330, width: 8, height: 8 } });
      return Math.min(...(await sharp(shot).stats()).channels.slice(0, 3).map((c) => c.min));
    };
    await clickPlay(page);
    const click = () => page.evaluate(() => document.getElementById('btnPlay').click());
    for (const step of [click, () => page.setViewportSize({ width: 1300, height: 800 }), click]) {
      await step();
      for (let i = 0; i < 5; i++) assert.ok(await darkest() > 40, `第 ${i} 次截图`);
    }
    await context.close();
  });

  test('/agn/ 显存放不下原生尺寸时缩小，并如实标注', async () => {
    const { context, page, errors } = await open('/agn/', { viewport: { width: 1280, height: 720 }, reducedMotion: 'reduce', init: () => {
      const proto = WebGLRenderingContext.prototype;
      proto.drawArrays = () => {};
      const { texImage2D, checkFramebufferStatus } = proto;
      let tooBig = false;
      proto.texImage2D = function (...args) {
        if (args.length === 9 && args[8] === null) tooBig = args[3] * args[4] > 700_000;
        return texImage2D.apply(this, args);
      };
      proto.checkFramebufferStatus = function (target) { return tooBig ? 0 : checkFramebufferStatus.call(this, target); };
    } });
    await page.waitForFunction(() => document.getElementById('fpsBadge').title.startsWith('画面静止'));
    const [w, h] = await canvasSize(page);
    assert.ok(w * h <= 700_000 && w * h > 300_000, `${w}×${h}`);
    assert.equal(await page.locator('#fpsBadge').getAttribute('title'), `画面静止。画面 ${w}×${h}，窗口 1280×720`);
    assert.deepEqual(errors, []);
    await page.setViewportSize({ width: 960, height: 700 }); // 缩到放得下的尺寸，恢复原生
    await waitForSize(page, 960, 700);
    await context.close();
  });

  // 按 30 Hz 的固定节奏推进时间，不受机器快慢影响，只数从点暂停到补完用了多久
  for (const [name, beforePause] of [['首次测速前', 3], ['已测速', 60]]) {
    test(`/agn/ 4K ${name}选预设后立即暂停，一秒内转到位并补清`, async () => {
      const { context, page } = await open('/agn/', { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2, init: () => {
        WebGLRenderingContext.prototype.drawArrays = () => {};
        WebGLRenderingContext.prototype.readPixels = () => { const end = performance.now() + 20; while (performance.now() < end); };
        let callback = null;
        window.requestAnimationFrame = (f) => { callback = f; return 1; };
        let now = performance.now();
        window.step = () => { const f = callback; callback = null; now += 1000 / 30; f?.(now); };
      } });
      const result = await page.evaluate((beforePause) => {
        const play = document.getElementById('btnPlay');
        for (let i = 0; play.disabled && i < 300; i++) window.step();
        if (play.disabled) throw new Error(document.getElementById('webglError').className + ' ' + document.getElementById('fpsBadge').textContent);
        play.click();
        for (let i = 0; i < beforePause; i++) window.step();
        document.querySelector('.preset-btn[data-theta="6"]').click();
        window.step();
        play.click();
        const canvas = document.getElementById('glCanvas');
        const badge = document.getElementById('fpsBadge');
        let frames = 0;
        while (!(canvas.width === 3840 && badge.title.startsWith('画面静止')) && frames < 300) { window.step(); frames++; }
        const target = document.querySelector('.preset-btn.active').dataset.theta;
        return { frames, theta: Number(document.getElementById('thetaSlider').value), target: Number(target) };
      }, beforePause);
      assert.ok(result.frames <= 30, JSON.stringify(result));
      assert.ok(Math.abs(result.theta - result.target) < 0.1, JSON.stringify(result));
      await context.close();
    });
  }

  // 记下每次把画面画到页面上时的画布宽度
  const recordFrames = () => {
    window.shown = [];
    const proto = WebGLRenderingContext.prototype;
    let toScreen = true;
    const { bindFramebuffer } = proto;
    proto.bindFramebuffer = function (target, fb) { toScreen = !fb; return bindFramebuffer.call(this, target, fb); };
    proto.drawArrays = function () { if (toScreen) window.shown.push(this.canvas.width); };
    proto.readPixels = () => { const end = performance.now() + 20; while (performance.now() < end); };
  };

  test('/agn/ 进来就是清晰的静止画面，不点播放不动，点了才转', async () => {
    const { context, page, errors } = await open('/agn/', { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2, init: recordFrames });
    await waitForSize(page, 3200, 1800);
    await page.waitForTimeout(800);
    assert.deepEqual(await page.evaluate(() => window.shown), [3200]); // 只画过一次，而且是清晰的
    assert.equal(await page.locator('#fpsBadge').textContent(), '静止 · 点播放转动');
    assert.equal(await page.locator('#phiSlider').inputValue(), '0');
    assert.equal(await page.locator('#btnPlay').innerText(), '播放');
    await page.click('#btnPlay');
    assert.equal(await page.locator('#btnPlay').innerText(), '暂停');
    await page.waitForFunction(() => Number(document.getElementById('phiSlider').value) > 1 && /^\d+ FPS · 流畅优先$/.test(document.getElementById('fpsBadge').textContent));
    await page.click('#btnPlay');
    await waitForSize(page, 3200, 1800);
    assert.deepEqual(errors, []);
    await context.close();
  });

  // 画图都很快的显卡。记下每次画到页面上时的画布宽度，以及用的是不是存好的光路
  const fastGpu = () => {
    window.frames = [];
    const proto = WebGLRenderingContext.prototype;
    const { bindFramebuffer, getUniformLocation, uniform1f } = proto;
    let toScreen = true;
    let phi = null; // 只有按存好的光路画时才传 uPhi
    let cached = false;
    proto.bindFramebuffer = function (target, fb) { toScreen = !fb; return bindFramebuffer.call(this, target, fb); };
    proto.getUniformLocation = function (p, n) { const l = getUniformLocation.call(this, p, n); if (n === 'uPhi' && l) phi = l; return l; };
    proto.uniform1f = function (l, v) { if (l && l === phi) cached = true; return uniform1f.call(this, l, v); };
    proto.drawArrays = function () {
      if (!toScreen) return;
      window.frames.push(`${this.canvas.width} ${cached ? '存好的' : '逐帧'}`);
      cached = false;
    };
  };

  test('/agn/ 播放时用存好的光路按原生分辨率画，只在视角变化时重新存', async () => {
    const { context, page, errors } = await open('/agn/', { viewport: { width: 1200, height: 700 }, deviceScaleFactor: 2, init: fastGpu });
    const slide = (id, value) => page.evaluate(([id, value]) => { const s = document.getElementById(id); s.value = value; s.dispatchEvent(new Event('input')); window.frames = []; }, [id, value]);
    const settled = () => page.waitForFunction(() => window.frames.length > 3 && window.frames.slice(-3).every((f) => f === '2400 存好的'));
    await clickPlay(page);
    await settled();
    for (const [id, value] of [['jetSlider', '0.2'], ['torusSlider', '0.1'], ['dopplerSlider', '0'], ['speedSlider', '2']]) {
      await slide(id, value);
      await page.waitForFunction(() => window.frames.length > 5);
      assert.deepEqual(await page.evaluate(() => [...new Set(window.frames)]), ['2400 存好的'], id);
    }
    assert.match(await page.locator('#fpsBadge').textContent(), /FPS$/);
    for (const [id, value] of [['thetaSlider', '34'], ['spinSlider', '0'], ['rollSlider', '170'], ['rollSlider', '-170']]) { // 滚转跨过 180 度也要能恢复
      await slide(id, value);
      await page.waitForFunction(() => window.frames.some((f) => f.endsWith('逐帧')));
      await settled();
    }
    assert.deepEqual(errors, []);
    await context.close();
  });

  test('/agn/ 每次等显卡都要多花十几毫秒的设备，也能很快存完光路', async () => {
    const { context, page } = await open('/agn/', { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2, init: `(${fastGpu})(); window.strips = 0;
      { const proto = WebGLRenderingContext.prototype, { scissor } = proto;
        proto.scissor = function (...a) { window.strips++; return scissor.apply(this, a); };
        proto.readPixels = () => { const end = performance.now() + 15; while (performance.now() < end); }; }` });
    await clickPlay(page);
    const strips = await page.evaluate(() => window.strips);
    await page.waitForFunction(() => window.frames.at(-1)?.endsWith('存好的'));
    assert.ok(await page.evaluate(() => window.strips) - strips <= 64);
    await context.close();
  });

  test('/agn/ 浏览器不能后台编译时，低清预览一出来就点播放，也会变清晰', async () => {
    const { context, page } = await open('/agn/', { viewport: { width: 1200, height: 700 }, deviceScaleFactor: 2, init: `(${fastGpu})();
      { const proto = WebGLRenderingContext.prototype, { getExtension } = proto;
        proto.getExtension = function (n) { return n === 'KHR_parallel_shader_compile' ? null : getExtension.call(this, n); };
        proto.readPixels = () => { const end = performance.now() + (window.clicked ? 2 : 250); while (performance.now() < end); };
        const wait = () => { const b = document.getElementById('btnPlay'); if (b && !b.disabled) { window.clicked = document.getElementById('glCanvas').width; b.click(); } else requestAnimationFrame(wait); };
        requestAnimationFrame(wait); }` });
    await page.waitForFunction(() => window.clicked, null, { timeout: 60000 });
    assert.ok(await page.evaluate(() => window.clicked) < 2400); // 确实是在低清预览时点的
    await page.waitForFunction(() => window.frames.at(-1) === '2400 存好的');
    await context.close();
  });

  test('/agn/ 主画面显存不够时先让出光路，暂停后仍是原生分辨率', async () => {
    const { context, page } = await open('/agn/', { viewport: { width: 1200, height: 700 }, deviceScaleFactor: 2, init: `(${fastGpu})();
      { const proto = WebGLRenderingContext.prototype, { texImage2D, checkFramebufferStatus } = proto; // 光路贴图在时，放不下更大的主画面
        let rays = 0, bad = false;
        proto.texImage2D = function (...a) {
          if (a.length === 9 && a[8] === null) {
            const size = a[3] * a[4];
            if (a[7] === 0x1406) rays = size;
            bad = a[7] === 0x1401 && size > 3_500_000 && rays > 1;
          }
          return texImage2D.apply(this, a);
        };
        proto.checkFramebufferStatus = function (t) { return bad ? 0 : checkFramebufferStatus.call(this, t); }; }` });
    await clickPlay(page);
    await page.waitForFunction(() => window.frames.at(-1) === '2400 存好的');
    await page.setViewportSize({ width: 1400, height: 800 });
    await page.waitForTimeout(500);
    await page.evaluate(() => document.getElementById('btnPlay').click());
    await waitForSize(page, 2800, 1600);
    await context.close();
  });

  // 某种类型的大贴图一律分配失败，并记下存光路的贴图先后要了多大
  const noMemory = (type) => `const { texImage2D, checkFramebufferStatus } = proto; let bad = false; window.rayWidths = [];
    proto.texImage2D = function (...a) {
      if (a.length === 9 && a[8] === null) { bad = a[7] === ${type} && a[3] > 1; if (a[7] === 0x1406) window.rayWidths.push(a[3]); }
      return texImage2D.apply(this, a);
    };
    proto.checkFramebufferStatus = function (t) { return bad ? 0 : checkFramebufferStatus.call(this, t); };`;
  for (const [name, breakIt] of [
    ['不支持浮点贴图', "const { getExtension } = proto; proto.getExtension = function (n) { return n === 'WEBGL_color_buffer_float' ? null : getExtension.call(this, n); };"],
    ['存光路的着色器编译失败', "const { shaderSource } = proto; proto.shaderSource = function (s, t) { return shaderSource.call(this, s, t.includes('#define RAYS') ? 'x' : t); };"],
    ['存光路的显存不够', noMemory(0x1406)], // FLOAT
    ['画气体的显存不够', noMemory(0x8d61)], // HALF_FLOAT_OES
  ]) {
    test(`/agn/ ${name}：退回逐帧全算，照常播放和补清`, async () => {
      const { context, page, errors } = await open('/agn/', { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2, init: `(${fastGpu})(); { const proto = WebGLRenderingContext.prototype; ${breakIt} }` });
      await clickPlay(page);
      await page.waitForFunction(() => Number(document.getElementById('phiSlider').value) > 3 && /FPS/.test(document.getElementById('fpsBadge').textContent));
      assert.ok(await page.evaluate(() => window.frames.length > 0 && window.frames.every((f) => f.endsWith('逐帧'))));
      await page.evaluate(() => document.getElementById('btnPlay').click());
      await waitForSize(page, 3200, 1800);
      const widths = await page.evaluate(() => window.rayWidths ?? []);
      assert.ok(widths.filter((w) => w > 1).length <= 3, `反复分配：${widths}`); // 一组三张，失败后不再重试
      if (widths.length) assert.equal(widths.at(-1), 1); // 占着的显存已释放
      assert.ok(await page.locator('#webglError').isHidden());
      assert.deepEqual(errors, []);
      await context.close();
    });
  }

  test('/agn/ 存好的光路画出来和全清晰画面一致', async () => {
    const { context, page, errors } = await open('/agn/', { viewport: { width: 320, height: 240 }, init: () => {
      const { getContext } = HTMLCanvasElement.prototype;
      HTMLCanvasElement.prototype.getContext = function (type, options) { return getContext.call(this, type, type === 'webgl' ? { ...options, preserveDrawingBuffer: true } : options); };
      // 每帧都当作过了 1/60 秒。否则没有显卡的机器会先降清晰度，尺寸不同就没法对比
      const raf = window.requestAnimationFrame.bind(window);
      let now = performance.now();
      let last = null;
      window.requestAnimationFrame = (f) => raf((time) => {
        if (time !== last) now += 1000 / 60; // 同一帧里的几个回调只算一次
        last = time;
        f(now);
      });
      window.cachedFrames = 0; // 只有按存好的光路画时才查 uPhi、传它
      const proto = WebGLRenderingContext.prototype;
      const { getUniformLocation, uniform1f } = proto;
      let phi = null;
      proto.getUniformLocation = function (p, n) { const l = getUniformLocation.call(this, p, n); if (n === 'uPhi' && l) phi = l; return l; };
      proto.uniform1f = function (l, v) { if (l && l === phi) window.cachedFrames++; return uniform1f.call(this, l, v); };
    } });
    await page.waitForFunction(() => !document.getElementById('btnPlay').disabled, null, { timeout: 90000 });
    const [playing, still] = await page.evaluate(async () => {
      const canvas = document.getElementById('glCanvas');
      const badge = document.getElementById('fpsBadge');
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      const play = document.getElementById('btnPlay');
      const slider = document.getElementById('phiSlider'); // 换个方位角，转错方向才看得出来
      slider.value = '60';
      slider.dispatchEvent(new Event('input'));
      await frame();
      while (Math.abs(Number(slider.value) - 60) > 0.05 || !badge.title.startsWith('画面静止') || canvas.width !== 320) await frame();
      window.cachedFrames = 0;
      play.click();
      while (window.cachedFrames < 3) await frame();
      const before = window.cachedFrames;
      while (window.cachedFrames === before) await frame();
      if (canvas.width !== 320) throw new Error(`画面只有 ${canvas.width} 像素宽，没法对比`);
      play.click(); // 停在刚画完的这一帧
      const shot = canvas.toDataURL();
      while (!badge.title.startsWith('画面静止')) await frame();
      return [shot, canvas.toDataURL()];
    });
    const [a, b] = await Promise.all([playing, still].map((url) => sharp(Buffer.from(url.split(',')[1], 'base64')).removeAlpha().raw().toBuffer()));
    assert.equal(a.length, b.length);
    const mean = a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length;
    const light = b.reduce((sum, v) => sum + v, 0) / b.length;
    assert.ok(light > 20, `画面太黑：${light}`);
    assert.ok(mean < 1, `平均差 ${mean}`);
    assert.deepEqual(errors, []);
    await context.close();
  });

  for (const [name, delay] of [['晚到', 4000], ['加载失败', null]]) {
    test(`/agn/ 贴图${name}：先用替代画面，全程不变糊`, async () => {
      const context = await browser.newContext({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 2 });
      await context.addInitScript(recordFrames);
      await context.addInitScript(() => {
        const { uniform1f, getUniformLocation } = WebGLRenderingContext.prototype;
        const blend = new Set(); // 几个着色器程序各有一个
        WebGLRenderingContext.prototype.getUniformLocation = function (p, n) { const l = getUniformLocation.call(this, p, n); if (n === 'uTexBlend') blend.add(l); return l; };
        WebGLRenderingContext.prototype.uniform1f = function (l, v) { if (blend.has(l)) window.blend = v; return uniform1f.call(this, l, v); };
      });
      const page = await context.newPage();
      await page.route(/\.webp/, async (route) => {
        if (delay === null) return route.abort();
        await new Promise((r) => setTimeout(r, delay));
        await route.continue().catch(() => {});
      });
      await page.goto(base + '/agn/', { waitUntil: 'commit' });
      await page.waitForFunction(() => window.shown?.length > 0);
      assert.equal(await page.evaluate(() => window.blend), 0); // 程序生成的吸积盘
      assert.ok(await page.locator('#btnPlay').isEnabled());
      if (delay !== null) await page.waitForFunction(() => window.blend === 1 && window.shown.length > 1);
      await page.waitForTimeout(300);
      assert.ok((await page.evaluate(() => window.shown)).every((w) => w === 1600));
      await context.close();
    });
  }

  test('/agn/ 空格播放和暂停，鼠标点过别的按钮后也一样，键盘焦点在按钮上时不抢', async () => {
    const { context, page } = await open('/agn/', { init: skipDrawing });
    const label = () => page.locator('#btnPlay').innerText();
    await page.waitForFunction(() => !document.getElementById('btnPlay').disabled);
    await page.click('.preset-btn[data-theta="34"]');
    await page.keyboard.press('Space');
    assert.equal(await label(), '暂停');
    await page.locator('#thetaSlider').focus();
    await page.keyboard.press('Space');
    assert.equal(await label(), '播放');
    await page.locator('#btnPlay').focus();
    await page.keyboard.press('Space'); // 只切换一次
    assert.equal(await label(), '暂停');
    await page.locator('#btnAutoOrbit').focus();
    await page.keyboard.press('Space');
    assert.equal(await label(), '暂停');
    assert.equal(await page.locator('#btnAutoOrbit').textContent(), '播放时环绕：关');
    await page.keyboard.press('h');
    assert.equal(await page.locator('#btnPlayCinema').innerText(), '暂停');
    await page.keyboard.press('Space');
    assert.equal(await page.locator('#btnPlayCinema').innerText(), '播放');
    await context.close();
  });

  test('/agn/ 鼠标收起参数后，焦点留在“参数”按钮上', async () => {
    const { context, page } = await open('/agn/', { init: skipDrawing });
    await page.click('#btnToggleControls');
    await page.click('#btnCloseControls');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'btnToggleControls');
    await context.close();
  });

  test('/agn/ 第一张画到一半切走再回来，仍然只出清晰画面', async () => {
    const { context, page } = await open('/agn/', { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2, init: `(${recordFrames})(); (() => {
      const raf = window.requestAnimationFrame.bind(window);
      let n = 0, stalled = false;
      const { scissor } = WebGLRenderingContext.prototype;
      WebGLRenderingContext.prototype.scissor = function (...a) { n++; return scissor.apply(this, a); };
      window.requestAnimationFrame = (f) => { // 画完两块后停 1.6 秒，像切到了别的标签页
        if (n < 2 || stalled) return raf(f);
        stalled = true;
        setTimeout(() => raf(f), 1600);
        return 0;
      };
    })()` });
    await waitForSize(page, 3200, 1800);
    assert.deepEqual(await page.evaluate(() => window.shown), [3200]);
    await context.close();
  });

  test('/agn/ 显卡特别慢时，先给一张低清画面，再补清', async () => {
    const { context, page } = await open('/agn/', { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2, init: `(${recordFrames})(); WebGLRenderingContext.prototype.readPixels = () => { const end = performance.now() + (window.shown.length ? 5 : 250); while (performance.now() < end); };` });
    await waitForSize(page, 3200, 1800);
    const shown = await page.evaluate(() => window.shown);
    assert.equal(shown.length, 2, `${shown}`);
    assert.ok(shown[0] < 3200 && shown[1] === 3200, `${shown}`);
    await context.close();
  });

  test('/agn/ 显存怎么都不够时显示提示，不一直载入', async () => {
    const { context, page } = await open('/agn/', { init: () => {
      WebGLRenderingContext.prototype.drawArrays = () => {};
      WebGLRenderingContext.prototype.checkFramebufferStatus = () => 0;
    } });
    await assertNoticeOwnsFocus(page);
    await context.close();
  });

  test('/agn/ 静止时拖动不关环绕，播放中拖动才关', async () => {
    const { context, page } = await open('/agn/', { init: skipDrawing });
    await page.waitForFunction(() => !document.getElementById('btnPlay').disabled);
    const drag = async () => { await page.mouse.move(700, 300); await page.mouse.down(); await page.mouse.move(760, 320, { steps: 3 }); await page.mouse.up(); };
    await drag();
    assert.equal(await page.locator('#btnAutoOrbit').innerText(), '播放时环绕：开');
    await page.click('#btnPlay');
    await drag();
    assert.equal(await page.locator('#btnAutoOrbit').textContent(), '播放时环绕：关');
    await context.close();
  });

  for (const [width, height] of [[320, 460], [320, 568], [375, 547], [360, 740], [390, 844]]) {
    test(`/agn/ ${width}×${height}：播放按钮够大、看得见，不挡黑洞`, async () => {
      const { context, page } = await open('/agn/', { viewport: { width, height }, init: skipDrawing });
      const box = await page.locator('#btnPlay').boundingBox();
      assert.ok(box.height >= 44 && box.x >= 0 && box.x + box.width <= width && box.y + box.height <= height, JSON.stringify(box));
      if (height > 640) assert.ok(box.y > height * 0.62, JSON.stringify(box)); // 光环下沿约在屏幕中心下方 12% 处
      else assert.equal(await page.evaluate(() => document.elementFromPoint(innerWidth / 2, innerHeight / 2).id), 'glCanvas'); // 至少不盖住黑洞中心
      await page.keyboard.press('h');
      assert.ok((await page.locator('#btnPlayCinema').boundingBox()).height >= 44);
      await context.close();
    });
  }

  test('/agn/ 浏览器不给精确尺寸时按像素比估算', async () => {
    const { context, page, errors } = await open('/agn/', { viewport: { width: 800, height: 600 }, deviceScaleFactor: 1.5, reducedMotion: 'reduce', init: () => {
      WebGLRenderingContext.prototype.drawArrays = () => {};
      Object.defineProperty(ResizeObserverEntry.prototype, 'devicePixelContentBoxSize', { get: () => [] });
    } });
    await waitForSize(page, 1200, 900);
    assert.deepEqual(errors, []);
    await context.close();
  });

  test('/agn/ 静止后不再绘制，拖动会打断补画，松手后补回', async () => {
    const { context, page } = await open('/agn/', { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2, init: slowGpu });
    await waitForSize(page, 3200, 1800);
    await page.evaluate(() => { window.draws = 0; WebGLRenderingContext.prototype.drawArrays = () => { window.draws++; }; });
    await page.waitForFunction(() => { // 后台存完光路就停
      const before = window.last;
      window.last = window.draws;
      return before === window.draws;
    }, null, { polling: 400 });
    await page.mouse.move(800, 400);
    await page.mouse.down();
    await page.mouse.move(900, 420, { steps: 5 });
    await page.waitForFunction(() => window.draws > 0 && document.getElementById('glCanvas').width < 3200);
    assert.match(await page.locator('#fpsBadge').textContent(), /流畅优先$/);
    const [w, h] = await canvasSize(page);
    assert.ok(Math.abs(w / h - 16 / 9) < 0.01, `${w}×${h}`);
    await page.mouse.up();
    await waitForSize(page, 3200, 1800);
    await context.close();
  });

  test('/agn/ 禁用 JS 时说明和贴图可见，没有失效的按钮', async () => {
    const { context, page } = await open('/agn/', { javaScriptEnabled: false, viewport: { width: 360, height: 740 } });
    for (const text of ['这是示意动画', '由 AI 图像模型']) assert.ok(await page.getByText(text).isVisible(), text);
    assert.ok(await page.locator('.hud-card noscript p').isVisible()); // getByText 不查 noscript 里的文字
    assert.equal(await page.locator('button:visible, input:visible').count(), 0);
    await page.locator('#previewSkyImg').scrollIntoViewIfNeeded();
    await page.waitForFunction(() => [...document.querySelectorAll('.asset-card img')].every((i) => i.naturalWidth > 0));
    await context.close();
  });

  for (const failedLayer of ['clouds', 'cat-summer-sheet', 'meadow-cat']) {
    test(`/ 分层纹理 ${failedLayer} 加载失败时静默移除画布、隐藏动态开关、保留静图且不重试`, async () => {
      const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const page = await context.newPage();
      const pageErrors = [];
      const consoleErrors = [];
      page.on('pageerror', (e) => pageErrors.push(String(e)));
      page.on('console', (m) => {
        if (m.type() === 'error') consoleErrors.push(m.text());
      });
      let abortCount = 0;
      await page.route(new RegExp(failedLayer), (route) => {
        abortCount++;
        return route.abort();
      });
      await page.goto(base + '/', { waitUntil: 'networkidle' });
      await page.waitForFunction(() => !document.getElementById('meadow-canvas'));
      await page.waitForTimeout(300);

      const state = await page.evaluate(() => ({
        hasCanvas: !!document.getElementById('meadow-canvas'),
        btnHidden: document.getElementById('breeze-toggle')?.hidden ?? false,
        posterVisible: (document.getElementById('meadow-poster')?.naturalWidth ?? 0) > 0,
        heroGap: Math.abs(innerHeight - document.getElementById('meadow-hero').getBoundingClientRect().bottom),
      }));
      assert.equal(await page.locator('#breeze-toggle').isVisible(), false);
      assert.equal(await page.locator('.scene-controls').innerText(), '本站不设追踪');
      assert.ok(state.heroGap <= 1, `画面离底边 ${state.heroGap}`);
      assert.equal(state.hasCanvas, false);
      assert.equal(state.btnHidden, true);
      assert.equal(state.posterVisible, true);
      assert.equal(abortCount, 1, `不应重试失败的 ${failedLayer} 纹理请求`);
      assert.deepEqual(pageErrors, []);
      assert.deepEqual(
        consoleErrors.filter((e) => !e.includes('Failed to load resource')),
        [],
      );
      await context.close();
    });
  }

  test('不存在的地址显示 404 页', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const response = await page.goto(base + '/nope/');
    assert.equal(response.status(), 404);
    assert.ok(await page.getByText('没有这个页面').isVisible());
    await context.close();
  });
});
