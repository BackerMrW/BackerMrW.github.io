// 账户页：退出其他登录、内容入口、窄屏布局（禁用 JS）
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { client } from '../helpers/worker.mjs';
import { createUser, launchBrowser, newContext, PASSWORD, startWorker, testIp } from './_support.mjs';

let worker, browser, base;
const ip = testIp();

before(async () => {
  worker = await startWorker();
  base = worker.base;
  browser = await launchBrowser();
});
after(async () => {
  await browser?.close();
  await worker?.stop();
});

async function open(cookies, width = 360) {
  const context = await newContext(browser, { ip, cookies, width, height: 740 });
  const page = await context.newPage();
  await page.goto(base + '/account');
  return page;
}

test('退出其他登录：别处失效，当前保留', async () => {
  const { email, http, cookies } = await createUser(base, { ip, tag: 'others' });
  const other = client(base, { ip });
  await other.post('/auth/login', { email, password: PASSWORD });

  const page = await open(cookies);
  assert.equal(await page.locator('.logins li').count(), 2);
  assert.match(await page.locator('.logins li').first().innerText(), /当前登录/);
  assert.equal(await page.locator('.logins b').count(), 1);
  await Promise.all([page.waitForNavigation(), page.click('main button:has-text("退出其他登录")')]);
  assert.equal(await page.innerText('#notice'), '其他登录已退出。');
  assert.equal(await page.locator('.logins').count(), 0);
  assert.match(await page.innerText('main'), /只有当前这一处登录。/);
  assert.equal((await other.get('/account')).status, 303);
  assert.equal((await http.get('/account')).status, 200);
  await page.context().close();
});

test('内容入口；开放注册时管理员也没有「管理邀请」；宽屏 3 列 / 窄屏 1 列', async () => {
  const { cookies } = await createUser(base, { ip, tag: 'entry', admin: true });
  const page = await open(cookies, 1280);
  assert.deepEqual(
    await page.locator('main a').evaluateAll((els) => els.map((a) => a.getAttribute('href'))),
    ['/', '/astro/', '/agn/'],
  );
  const wideCols = await page.locator('.entries li').evaluateAll((els) => new Set(els.map((el) => Math.round(el.getBoundingClientRect().top))).size);
  assert.equal(wideCols, 1, '宽屏应为单行 3 列');
  await page.setViewportSize({ width: 360, height: 740 });
  const narrowRows = await page.locator('.entries li').evaluateAll((els) => new Set(els.map((el) => Math.round(el.getBoundingClientRect().top))).size);
  assert.equal(narrowRows, 3, '窄屏应为 1 列 3 行');
  await page.goto(base + '/auth/reset?token=x');
  assert.equal(await page.getAttribute('main a', 'href'), '/account');
  await page.context().close();
});

test('360px：最长昵称、错误提示和展开的改密表单都不撑破页面', async () => {
  const { http, cookies } = await createUser(base, { ip, tag: 'long' });
  const page = await open(cookies);
  const width = () => page.evaluate(() => document.documentElement.scrollWidth);
  // 后三个昵称整串都算一个字，不能换行
  for (const nickname of ['W'.repeat(32), Array(16).fill('👩').join('\u200d'), 'a' + '\u0301'.repeat(31), '\u0e01' + '\u0e33'.repeat(31)]) {
    assert.equal((await http.post('/account', { intent: 'nickname', nickname })).status, 303);
    await page.reload();
    await page.click('summary');
    assert.equal(await width(), 360, nickname);
  }
  await page.fill('#nickname', '  x  ');
  await Promise.all([page.waitForNavigation(), page.click('main button:has-text("保存昵称")')]);
  assert.equal(await page.getAttribute('#nickname', 'aria-invalid'), 'true');
  assert.equal(await width(), 360);
  await page.context().close();
});
