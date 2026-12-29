// 季节素材互不串用：经真实 Worker 改写首页，检查浏览器实际发出的请求
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createUser, launchBrowser, newContext, startWorker, testIp } from './_support.mjs';

let worker, browser, base, member;
const ip = testIp();

before(async () => {
  worker = await startWorker();
  base = worker.base;
  browser = await launchBrowser();
  member = await createUser(base, { ip, tag: 'winter' });
});
after(async () => {
  await browser?.close();
  await worker?.stop();
});

/** 打开首页，返回去掉哈希的素材名 */
async function visit(query, { js = true, ...size } = {}) {
  const context = await newContext(browser, { ip, cookies: member.cookies, js, ...size });
  const page = await context.newPage();
  const urls = [], errors = [];
  page.on('request', (r) => urls.push(new URL(r.url())));
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const res = await page.goto(base + '/?' + query, { waitUntil: 'networkidle' });
  assert.equal(res.status(), 200);
  if (js) {
    await page.waitForSelector('#meadow-canvas.is-ready');
    // 点一下小猫、暂停再恢复，确认后续也不补取别的季节
    await page.locator('#breeze-toggle').click();
    await page.locator('#breeze-toggle').click();
    await page.waitForLoadState('networkidle');
  }
  const names = () => urls.filter((u) => u.pathname.startsWith('/_astro/')).map((u) => u.pathname.slice(8).split('.')[0]);
  return { context, page, names, errors };
}

const SUMMER_ONLY = ['meadow-hero', 'midground-desktop', 'midground-mobile', 'empty-lawn', 'flora-atlas', 'cat-summer-sheet', 'meadow-cat'];
const SIZES = [['desktop', { width: 1280, height: 800 }], ['mobile', { width: 390, height: 844 }]];

describe('首页按季节只下载自己的素材', () => {
  for (const [tier, size] of SIZES) for (const time of ['12:30', '23:00']) {
    test(`冬季 ${tier} ${time}：没有任何夏季素材请求`, async () => {
      const { context, page, names, errors } = await visit(`season=winter&skyTime=${time}`, size);
      const got = names();
      assert.deepEqual(got.filter((n) => SUMMER_ONLY.includes(n)), []);
      for (const name of ['winter-hero', `winter-midground-${tier}`, 'winter-cat', 'cat-winter-sheet', 'meadow-winter', 'clouds']) assert.ok(got.includes(name), `缺少 ${name}: ${got}`);
      assert.ok(!got.includes(`winter-midground-${tier === 'mobile' ? 'desktop' : 'mobile'}`), '中景只取一档');
      assert.equal(got.includes('milky-way'), time === '23:00');
      assert.equal(await page.locator('#meadow-hero').getAttribute('data-season'), 'winter');
      assert.match(await page.locator('#meadow-poster').evaluate((img) => img.currentSrc), /\/winter-hero\./);
      assert.deepEqual(errors, []);
      await context.close();
    });

    test(`夏季 ${tier} ${time}：没有任何冬季素材请求`, async () => {
      const { context, page, names, errors } = await visit(`season=meadow&skyTime=${time}`, size);
      const got = names();
      assert.deepEqual(got.filter((n) => n.includes('winter')), []);
      for (const name of ['meadow-hero', `midground-${tier}`, 'flora-atlas', 'cat-summer-sheet', 'meadow-cat']) assert.ok(got.includes(name), `缺少 ${name}: ${got}`);
      assert.equal(await page.locator('#meadow-hero').getAttribute('data-season'), 'meadow');
      assert.deepEqual(errors, []);
      await context.close();
    });
  }

  test('冬季无 JS：Worker 换好海报，垫上有猫，仍不取夏季素材', async () => {
    const { context, page, names } = await visit('season=winter', { js: false });
    assert.deepEqual([...new Set(names())].filter((n) => /hero|midground|lawn|flora|cat|meadow/.test(n)).sort(), ['winter-cat', 'winter-hero']);
    assert.ok(await page.locator('.winter-cat').isVisible());
    assert.equal(await page.locator('#breeze-toggle').isVisible(), false);
    await context.close();
  });
});
