import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, seedAdmin, moved, login, registration, verify, email, password } from '../helpers/flow.mjs';
import { client, mailbox, sql } from '../helpers/worker.mjs';

import { formatDateTime } from '../../src/server/format/date.ts';

const ADMIN = 'owner@sample.test';
const links = async (admin) =>
  [...(await (await admin.get('/admin')).text()).matchAll(/<code[^>]*>([^<]+)<\/code>/g)].map((m) => new URL(m[1].trim()));
const invited = (url) => url.searchParams.get('invite');
const users = () => sql("SELECT count(*) AS n FROM users WHERE id<>'seed'")[0].n;

test('邀请制', async (t) => {
  const { base, a: admin, b: guest } = await setup(t, { registration: 'invite' });
  await seedAdmin(ADMIN);
  await login(admin, ADMIN);
  const register = (invite, who = client(base), data = {}) =>
    who.post('/auth/register', { ...registration, ...data, ...(invite === undefined ? {} : { invite }) });
  const pages = [];
  async function closed(response, status, text) {
    const r = await response,
      html = await r.text();
    assert.equal(r.status, status);
    pages.push({ html, text });
    assert.ok(!html.includes('name="password"'));
  }
  const NONE = '目前凭邀请注册',
    BAD = '邀请链接不能用了';

  await t.test('没有邀请或邀请是假的，注册不了', async () => {
    await closed(guest.get('/auth/register'), 200, NONE);
    await closed(register(undefined), 400, NONE);
    for (const fake of ['', 'x', 'A'.repeat(22) + '.' + 'A'.repeat(43)]) {
      await closed(guest.get('/auth/register?invite=' + fake), 400, BAD);
      await closed(register(fake), 400, BAD);
    }
    assert.equal(users(), 0);
  });

  await t.test('只有管理员能生成', async () => {
    for (const type of ['application/x-www-form-urlencoded', 'application/json']) {
      const r = await fetch(base + '/admin', {
        method: 'POST',
        headers: { Origin: base, 'content-type': type },
        body: 'intent=invite_create',
        redirect: 'manual',
      });
      assert.equal(r.status, 404);
    }
    assert.equal((await admin.post('/admin', { intent: 'invite_create', _csrf: 'wrong' })).status, 403);
    assert.equal((await admin.post('/admin', { intent: 'other' })).status, 400);
    assert.deepEqual(await links(admin), []);
  });

  await t.test('一条链接只能注册一个账户，并发也一样', async () => {
    await moved(admin.post('/admin', { intent: 'invite_create' }), '/admin?notice=invite_created');
    const [link] = await links(admin);
    assert.equal(link.origin + link.pathname, base + '/auth/register');
    const invite = invited(link);
    assert.ok((await (await guest.get(link.pathname + link.search)).text()).includes(`value="${invite}"`));
    // 填错不会用掉邀请，重填时邀请还在表单里
    const wrong = await register(invite, guest, { password: 'short' });
    assert.equal(wrong.status, 400);
    assert.ok((await wrong.text()).includes(`value="${invite}"`));
    assert.equal((await links(admin)).length, 1);

    const results = await Promise.all(
      [email, 'second@sample.test', 'third@sample.test'].map((to) => register(invite, client(base), { email: to })),
    );
    assert.deepEqual(results.map((r) => r.status).sort(), [303, 400, 400]);
    assert.equal(users(), 1);
    assert.deepEqual(await links(admin), []);
    await closed(guest.get(link.pathname + link.search), 400, BAD);
    const [row] = sql('SELECT i.created_by,u.email FROM invites i JOIN users u ON u.id=i.used_by');
    assert.equal(row.created_by, 'seed');
    await verify(guest, base, row.email);
    await moved(guest.post('/auth/login', { email: row.email, password }), '/');
  });

  await t.test('作废和过期的链接不能用', async () => {
    await admin.post('/admin', { intent: 'invite_create' });
    await admin.post('/admin', { intent: 'invite_create' });
    const [first, second] = (await links(admin)).map(invited);
    await moved(
      admin.post('/admin', { intent: 'invite_revoke', invite: first.split('.')[0] }),
      '/admin?notice=invite_revoked',
    );
    await closed(register(first), 400, BAD);
    sql(`UPDATE invites SET expires_at=${Date.now() - 1} WHERE used_at IS NULL`);
    await closed(register(second), 400, BAD);
    assert.deepEqual(await links(admin), []);
    assert.equal(users(), 1);
  });

  await t.test('已注册的邮箱：响应一致，也会用掉邀请', async () => {
    await admin.post('/admin', { intent: 'invite_create' });
    const [link] = await links(admin);
    const [{ email: taken }] = sql("SELECT email FROM users WHERE id<>'seed'");
    await moved(register(invited(link), client(base), { email: taken }), '/auth/register?notice=sent');
    assert.match((await mailbox(base, taken)).at(-1).subject, /./);
    assert.deepEqual(await links(admin), []);
    assert.equal(users(), 1);
  });

  await t.test('缺少邀请和邀请失效的提示', () => {
    for (const { html, text } of pages) assert.ok(html.includes(text), text);
  });

  await t.test('注册表单显示邀请到期时间', async () => {
    await admin.post('/admin', { intent: 'invite_create' });
    const [link] = await links(admin);
    const [{ expires_at }] = sql('SELECT expires_at FROM invites WHERE used_at IS NULL ORDER BY expires_at DESC');
    const html = await (await client(base).get(link.pathname + link.search)).text();
    assert.ok(html.includes(formatDateTime(new Date(expires_at))));
  });

  // 库里只有半截链接，签名不落库
  assert.deepEqual(Object.keys(sql('SELECT * FROM invites LIMIT 1')[0]).sort(), [
    'created_at', 'created_by', 'expires_at', 'id', 'used_at', 'used_by',
  ]);
});
