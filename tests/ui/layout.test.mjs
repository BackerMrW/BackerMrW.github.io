// 360px 视口：首页与全部动态页无横向滚动；可点击元素 ≥ 44px；后台窄屏为卡片列表（contract §10.5）
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { BOGUS_TOKEN, createUser, launchBrowser, newContext, resetLink, startWorker, testIp } from './_support.mjs';

let worker, browser, base, member, admin;
const ip = testIp();

before(async () => {
  worker = await startWorker();
  base = worker.base;
  browser = await launchBrowser();
  member = await createUser(base, { ip, tag: 'layoutm' });
  admin = await createUser(base, { ip, tag: 'layouta', admin: true });
});
after(async () => {
  await browser?.close();
  await worker?.stop();
});

/** 页面中可见的可点击元素里，宽或高不足 44px 的 */
const smallTargets = (page, scope) =>
  page.evaluate((scope) => {
    const els = document.querySelectorAll(`${scope} a[href], ${scope} button, ${scope} input:not([type="hidden"]), ${scope} select, ${scope} textarea`);
    const bad = [];
    for (const el of els) {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (r.width === 0 && r.height === 0) continue; // 不可见（如窄屏隐藏的表格）
      if (style.visibility === 'hidden') continue;
      if (r.width < 44 || r.height < 44) bad.push(`${el.tagName.toLowerCase()}「${(el.textContent || el.getAttribute('name') || '').trim()}」${Math.round(r.width)}×${Math.round(r.height)}`);
    }
    return bad;
  }, scope);

async function check(cookies, path, { scope = 'body', status } = {}) {
  const context = await newContext(browser, { ip, cookies, width: 360, height: 740 });
  const page = await context.newPage();
  const res = await page.goto(base + path, { waitUntil: 'load' });
  if (status) assert.equal(res.status(), status, path);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(width <= 360, `${path} scrollWidth=${width}`);
  assert.deepEqual(await smallTargets(page, scope), [], path);
  await context.close();
}

describe('360px 布局', () => {
  test('首页：无横向滚动，导航项 ≥ 44px', async () => {
    await check(member.cookies, '/', { scope: 'header', status: 200 });
  });

  const guestPages = [
    ['/auth/login', 200],
    ['/auth/login?notice=logged_out', 200],
    ['/auth/register', 200],
    ['/auth/register?notice=sent', 200],
    ['/auth/verify', 200],
    ['/auth/verify?notice=sent', 200],
    [`/auth/verify?token=${BOGUS_TOKEN}`, 400],
    ['/auth/forgot', 200],
    ['/auth/forgot?notice=sent', 200],
    [`/auth/reset?token=${BOGUS_TOKEN}`, 400],
    ['/admin', 404],
  ];
  for (const [path, status] of guestPages) {
    test(`未登录 ${path}`, async () => {
      await check(null, path, { status });
    });
  }

  test('有效重置链接的表单页', async () => {
    const path = await resetLink(base, { ip, email: member.email });
    await check(null, path, { status: 200 });
  });

  test('成员 /account 与 /account?notice=nickname_updated', async () => {
    await check(member.cookies, '/account', { status: 200 });
    await check(member.cookies, '/account?notice=nickname_updated', { status: 200 });
  });

  test('成员访问 /admin 为 404，布局同样合格', async () => {
    await check(member.cookies, '/admin', { status: 404 });
  });

  test('管理员 /account 与 /admin', async () => {
    await check(admin.cookies, '/account', { status: 200 });
    await check(admin.cookies, '/admin', { status: 200 });
  });

  test('登录失败重渲染（状态条＋错误）同样无横向滚动', async () => {
    const context = await newContext(browser, { ip, width: 360, height: 740 });
    const page = await context.newPage();
    await page.goto(base + '/auth/login');
    await page.fill('#email', member.email);
    await page.fill('#password', 'wrong-passphrase-000');
    await Promise.all([page.waitForNavigation(), page.click('button[type="submit"]:has-text("登录")')]);
    assert.ok((await page.evaluate(() => document.documentElement.scrollWidth)) <= 360);
    assert.deepEqual(await smallTargets(page, 'body'), []);
    await context.close();
  });
});

describe('后台窄屏', () => {
  async function admin360(width) {
    const context = await newContext(browser, { ip, cookies: admin.cookies, width, height: 800 });
    const page = await context.newPage();
    await page.goto(base + '/admin');
    const state = await page.evaluate(() => ({
      tables: [...document.querySelectorAll('main table')].map((t) => getComputedStyle(t).display),
      lists: [...document.querySelectorAll('main ul.rows')].map((u) => ({
        display: getComputedStyle(u).display,
        cards: u.querySelectorAll(':scope > li > dl').length,
        items: u.querySelectorAll(':scope > li').length,
      })),
    }));
    await context.close();
    return state;
  }

  test('< 640px：表格隐藏，每条记录一个 <dl> 卡片', async () => {
    const s = await admin360(360);
    assert.ok(s.tables.length >= 2, '最近用户与最近审计都有数据时应各有一张表');
    for (const d of s.tables) assert.equal(d, 'none');
    assert.equal(s.lists.length, s.tables.length);
    for (const l of s.lists) {
      assert.notEqual(l.display, 'none');
      assert.ok(l.items > 0);
      assert.equal(l.cards, l.items);
    }
  });

  test('639px 仍为卡片，640px 起为表格', async () => {
    for (const d of (await admin360(639)).tables) assert.equal(d, 'none');
    const wide = await admin360(640);
    for (const d of wide.tables) assert.notEqual(d, 'none');
    for (const l of wide.lists) assert.equal(l.display, 'none');
  });
});
