// tests/ui 共用工具：启动 worker、开浏览器、用 HTTP 客户端准备账户再把 cookie 交给浏览器。
// 文件名不以 .test.mjs 结尾，不会被 test:ui 的通配符当作测试执行。
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright-core';
import { client, mailbox, sql, startWorker } from '../helpers/worker.mjs';

export { startWorker };

export const PASSWORD = 'ui-test-passphrase-01';

export function launchBrowser() {
  return chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'chrome' });
}

/** 每个测试文件一个独立的测试 IP，避免限流互相影响（TEST_HOOKS=1 时读 x-test-ip） */
export function testIp() {
  const b = randomBytes(3);
  return `10.${b[0]}.${b[1]}.${b[2]}`;
}

/** 运行时拼接的 .test 保留域邮箱，源码不出现邮箱字面量 */
export function testEmail(tag) {
  return `ui-${tag}-${randomBytes(4).toString('hex')}` + '@' + 'site.test';
}

/** 新的浏览器上下文：默认禁用 JS（动态页本就零 JS，借此证明无 JS 可用） */
export async function newContext(browser, { ip, cookies, width = 1280, height = 800, js = false } = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    javaScriptEnabled: js,
    extraHTTPHeaders: ip ? { 'x-test-ip': ip } : {},
  });
  if (cookies) await context.addCookies(cookies);
  return context;
}

/** 用 HTTP 客户端完成注册 → 取信 → 验证 → 登录，返回可交给浏览器的 cookie */
export async function createUser(base, { ip, tag, admin = false }) {
  const email = testEmail(tag);
  const http = client(base, { ip });
  let res = await http.post('/auth/register', { nickname: `界面${tag}`, email, password: PASSWORD, confirmPassword: PASSWORD });
  if (res.status !== 303) throw new Error(`注册失败 ${res.status}`);
  const mails = await mailbox(base, email);
  const link = mails.flatMap((m) => m.links).find((l) => l.includes('/auth/verify?token='));
  if (!link) throw new Error('没有收到验证邮件');
  const url = new URL(link);
  await http.get(url.pathname + url.search);
  res = await http.post('/auth/verify', { intent: 'confirm', token: url.searchParams.get('token') });
  if (res.status !== 303) throw new Error(`验证失败 ${res.status}`);
  if (admin) grantAdmin(email);
  res = await http.post('/auth/login', { email, password: PASSWORD });
  if (res.status !== 303) throw new Error(`登录失败 ${res.status}`);
  return { email, http, cookies: toBrowserCookies(base, http.cookies()) };
}

/** 直接改测试库角色（与 admin:grant 同一条 UPDATE）；经 helpers/worker.mjs 的 sql()，与 startWorker 共用同一 --persist-to 目录 */
export function grantAdmin(email) {
  if (!/^[a-z0-9.@-]+$/.test(email)) throw new Error('测试邮箱格式不符');
  sql(`UPDATE users SET role = 'admin', updated_at = ${Date.now()} WHERE email = '${email}'`);
  if (sql(`SELECT role FROM users WHERE email = '${email}'`)[0]?.role !== 'admin') throw new Error('提权失败');
}

export function toBrowserCookies(base, jar) {
  return Object.entries(jar).map(([name, value]) => ({ name, value, url: base }));
}

/** 取得一个有效的重置链接（路径＋查询串） */
export async function resetLink(base, { ip, email }) {
  const http = client(base, { ip });
  const res = await http.post('/auth/forgot', { email });
  if (res.status !== 303) throw new Error(`找回失败 ${res.status}`);
  const link = (await mailbox(base, email)).flatMap((m) => m.links).find((l) => l.includes('/auth/reset?token='));
  if (!link) throw new Error('没有收到重置邮件');
  const url = new URL(link);
  return url.pathname + url.search;
}

/** 一个格式合法但不存在的 token（43 位 base64url） */
export const BOGUS_TOKEN = 'A'.repeat(43);
