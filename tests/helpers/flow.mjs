import assert from 'node:assert/strict';
import { client, startWorker, mailbox, sql } from './worker.mjs';
import { hashPassword } from '../../src/server/auth/password.ts';
import { spawnSync } from 'node:child_process';
export const email = 'member@sample.test',
  password = 'valid password 1',
  nickname = '测试用户',
  registration = { email, password, nickname, confirmPassword: password };
export const changed = { newPassword: 'changed password', confirmNewPassword: 'changed password' };
export async function setup(t, options) {
  const w = await startWorker(options);
  t.after(w.stop);
  return { base: w.base, a: client(w.base), b: client(w.base) };
}
export async function sent(base, to = email) {
  const link = (await mailbox(base, to)).at(-1).links[0];
  return { link, token: new URL(link).searchParams.get('token') };
}
export async function moved(p, location) {
  const r = await p;
  assert.equal(r.status, 303, location);
  assert.equal(r.headers.get('location'), location);
  return r;
}
export async function register(a, to = email) {
  await moved(
    a.post('/auth/register', { ...registration, email: to }),
    '/auth/register?notice=sent',
  );
}
export async function verify(a, base, to = email) {
  const link = (await mailbox(base, to))
    .flatMap((m) => m.links)
    .findLast((url) => new URL(url).pathname === '/auth/verify');
  const token = new URL(link).searchParams.get('token');
  await moved(a.post('/auth/verify', { token, intent: 'confirm' }), '/auth/login?notice=verified');
}
export async function login(a, to = email, pw = password) {
  return moved(a.post('/auth/login', { email: to, password: pw }), '/account');
}
export async function member(a, base, to = email) {
  await register(a, to);
  await verify(a, base, to);
  return login(a, to);
}
export function grant(to, code) {
  const r = spawnSync(process.execPath, ['scripts/grant-admin.mjs'], {
    env: { ...process.env, GRANT_TEST_STATE: '1', ADMIN_EMAIL: to },
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(r.status, code, r.stdout + r.stderr);
  if (to) assert.ok(!(r.stdout + r.stderr).includes(to));
  return r.stdout + r.stderr;
}
/** 邀请制下没有第一个邀请人，直接写库造一个已验证的管理员 */
export async function seedAdmin(to) {
  const hash = await hashPassword(password),
    now = Date.now();
  sql(`INSERT INTO users(id,name,email,email_verified,role,created_at,updated_at) VALUES('seed','站长','${to}',1,'admin',${now},${now});
INSERT INTO accounts(id,account_id,provider_id,user_id,password,created_at,updated_at) VALUES('seed','seed','credential','seed','${hash}',${now},${now})`);
}
