import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, member, login, moved, email, password } from '../helpers/flow.mjs';
import { client, sql } from '../helpers/worker.mjs';

const others = { intent: 'logout_others' };
const logoutOthers = (a) => moved(a.post('/account', others), '/account?notice=others_logged_out');

test('退出其他登录只影响自己的其他会话', async (t) => {
  const { base, a, b } = await setup(t);
  const c = client(base);
  await member(a, base);
  await login(b);
  await member(c, base, 'other@sample.test');
  const sessions = () => sql('SELECT id FROM sessions ORDER BY id');
  const before = sessions();
  assert.equal(before.length, 3);
  assert.equal((await a.post('/account', { ...others, _csrf: 'wrong' })).status, 403);
  assert.deepEqual(sessions(), before);
  await logoutOthers(a);
  assert.equal(sessions().length, 2);
  await moved(b.get('/account'), '/auth/login?next=%2Faccount');
  for (const who of [a, c]) assert.equal((await who.get('/account')).status, 200);
  const logs = sql(`SELECT email,meta,ip_hash FROM audit_logs a JOIN users u ON u.id=a.actor_user_id
    WHERE event='logged_out'`);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].email, email);
  assert.deepEqual(JSON.parse(logs[0].meta), { scope: 'others' });
  assert.match(logs[0].ip_hash, /^[a-f0-9]{64}$/);

  for (let i = 1; i < 10; i++) await logoutOthers(a);
  await login(b);
  assert.equal((await b.post('/account', others)).status, 429);
  assert.equal((await a.get('/account')).status, 200);
  await logoutOthers(c);
  const [limit] = sql(
    "SELECT expires_at-window_start AS duration FROM rate_limits WHERE key LIKE 'logout_others:user:%'",
  );
  assert.equal(limit.duration, 3600000);
});

test('提交途中被别处退出：什么都不改，回到登录页', async (t) => {
  const { base, a, b } = await setup(t);
  await member(b, base);
  const [{ id }] = sql('SELECT id FROM sessions');
  // 按用户的限流计数在鉴权之后、执行之前写入，借它让 a 恰好在这中间被 b 退出
  sql(`CREATE TRIGGER race AFTER INSERT ON rate_limits WHEN NEW.key LIKE '%:user:%'
    BEGIN DELETE FROM sessions WHERE id<>'${id}'; END`);
  const newPassword = password + '-new';
  for (const data of [
    { intent: 'password', currentPassword: password, newPassword, confirmNewPassword: newPassword },
    others,
    { intent: 'nickname', nickname: 'x' }, // 校验失败会重新显示账户页，也不能再列出登录
  ]) {
    await login(a); // 密码没变才能登录
    await moved(a.post('/account', data), '/auth/login?next=%2Faccount');
    assert.equal((await b.get('/account')).status, 200, data.intent);
  }
  const [logs] = sql("SELECT count(*) AS n FROM audit_logs WHERE event IN ('logged_out','password_changed')");
  assert.equal(logs.n, 0);
});

test('登录列表排除过期会话，当前登录最早时仍排在前五条之首', async (t) => {
  const { base, a } = await setup(t);
  await member(a, base);
  const now = Date.now();
  const [counts] = sql(`WITH extra(n) AS (VALUES (1),(2),(3),(4),(5),(6))
    INSERT INTO sessions(id,user_id,token,expires_at,created_at,updated_at)
    SELECT 'extra'||n,user_id,'token'||n,CASE WHEN n=6 THEN 0 ELSE expires_at END,
      ${now}+n,${now}+n FROM sessions CROSS JOIN extra;
    SELECT count(*) AS total,sum(expires_at>${now}) AS active FROM sessions`);
  assert.deepEqual(counts, { total: 7, active: 6 });
  const page = await a.get('/account');
  assert.equal(page.status, 200);
  const html = await page.text();
  const list = html.match(/<ul\b[^>]*class="logins"[^>]*>([\s\S]*?)<\/ul>/)?.[1] ?? '';
  const items = [...list.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)];
  assert.equal(items.length, 5);
  assert.match(items[0][1], /当前登录/);
  assert.equal(items.filter((m) => m[1].includes('当前登录')).length, 1);
  assert.match(html, /共有\s*6\s*处有效登录/);
  assert.match(html, /<[^>]*\bname="intent"[^>]*value="logout_others"/);
});
