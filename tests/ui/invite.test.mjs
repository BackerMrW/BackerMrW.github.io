// 邀请制：管理员在后台生成链接，对方用链接注册（禁用 JS）
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { login, password, seedAdmin } from '../helpers/flow.mjs';
import { client } from '../helpers/worker.mjs';
import { launchBrowser, newContext, startWorker, testEmail, testIp, toBrowserCookies } from './_support.mjs';

let worker, browser, base, cookies;
const ip = testIp();

before(async () => {
  worker = await startWorker({ registration: 'invite' });
  base = worker.base;
  browser = await launchBrowser();
  const email = testEmail('owner'),
    http = client(base, { ip });
  await seedAdmin(email);
  await login(http, email);
  cookies = toBrowserCookies(base, http.cookies());
});
after(async () => {
  await browser?.close();
  await worker?.stop();
});

const click = (page, name) =>
  Promise.all([page.waitForNavigation(), page.click(`main button:has-text("${name}")`)]);
const layout = (page) =>
  page.evaluate(() => ({
    wide: document.documentElement.scrollWidth > innerWidth,
    small: [...document.querySelectorAll('main :is(button, a)')].filter((b) => {
      const r = b.getBoundingClientRect();
      return r.width < 44 || r.height < 44;
    }).length,
  }));

test('生成链接，用它注册，链接随即失效', async () => {
  const owner = await newContext(browser, { ip, cookies, width: 360, height: 740 });
  const admin = await owner.newPage();
  await admin.goto(base + '/account');
  await Promise.all([admin.waitForNavigation(), admin.click('main a:has-text("管理邀请")')]);
  assert.equal(new URL(admin.url()).pathname, '/admin');
  await click(admin, '生成邀请链接');
  assert.equal(await admin.innerText('#notice'), '邀请链接已生成，可以在下面复制。');
  assert.deepEqual(await layout(admin), { wide: false, small: 0 });
  if (process.env.SHOTS) await admin.screenshot({ path: process.env.SHOTS + '/admin.png' });
  const link = (await admin.innerText('.invites code')).trim();

  const context = await newContext(browser, { ip, width: 360, height: 740 });
  const page = await context.newPage();
  await page.goto(base + '/auth/register');
  assert.equal(await page.innerText('h1'), '目前凭邀请注册');
  assert.deepEqual(await layout(page), { wide: false, small: 0 });
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/closed.png' });
  await page.goto(link);
  assert.match(await page.innerText('main'), /邀请有效，北京时间 \d{4}年\d+月\d+日 \d\d:\d\d 前可用/);
  await page.fill('#nickname', '受邀的人');
  await page.fill('#email', testEmail('guest'));
  await page.fill('#password', password);
  await page.fill('#confirmPassword', password);
  await click(page, '创建账户');
  assert.equal(new URL(page.url()).search, '?notice=sent');
  await page.goto(link);
  assert.equal(await page.innerText('h1'), '邀请链接不能用了');
  assert.deepEqual(await layout(page), { wide: false, small: 0 });

  await admin.reload();
  assert.equal(await admin.locator('.invites').count(), 0);
  await click(admin, '生成邀请链接');
  await click(admin, '作废');
  assert.equal(await admin.innerText('#notice'), '邀请链接已作废。');
  assert.equal(await admin.locator('.invites').count(), 0);
  await owner.close();
  await context.close();
});
