// 带 token 的页面在真实浏览器里能提交：Origin 由浏览器按 Referrer-Policy 生成，HTTP 客户端测不出来
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { client, mailbox } from '../helpers/worker.mjs';
import { createUser, launchBrowser, newContext, PASSWORD, resetLink, startWorker, testEmail, testIp } from './_support.mjs';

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

async function submit(page, name) {
  await Promise.all([page.waitForNavigation(), page.click(`main button:has-text("${name}")`)]);
  const url = new URL(page.url());
  return url.pathname + url.search;
}

test('重新发送验证邮件，再从邮件链接完成验证', async () => {
  const email = testEmail('verify');
  const res = await client(base, { ip }).post('/auth/register', { nickname: '界面验证', email, password: PASSWORD, confirmPassword: PASSWORD });
  assert.equal(res.status, 303);
  const context = await newContext(browser, { ip });
  const page = await context.newPage();
  await page.goto(base + '/auth/verify');
  await page.fill('#email', email);
  assert.equal(await submit(page, '发送'), '/auth/verify?notice=sent');
  const links = (await mailbox(base, email)).flatMap((m) => m.links).filter((l) => l.includes('/auth/verify?token='));
  assert.equal(links.length, 2);
  await page.goto(links.at(-1));
  assert.equal(await submit(page, '完成验证'), '/auth/login?notice=verified');
  await context.close();
});

test('从邮件链接设置新密码', async () => {
  const { email } = await createUser(base, { ip, tag: 'reset' });
  const context = await newContext(browser, { ip });
  const page = await context.newPage();
  await page.goto(base + (await resetLink(base, { ip, email })));
  await page.fill('#newPassword', PASSWORD + '-new');
  await page.fill('#confirmNewPassword', PASSWORD + '-new');
  assert.equal(await submit(page, '保存新密码'), '/auth/login?notice=password_reset');
  await context.close();
});
