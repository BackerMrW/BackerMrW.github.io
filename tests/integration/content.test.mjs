import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, register, sent, email, verify, login, grant } from '../helpers/flow.mjs';
import { sql, client } from '../helpers/worker.mjs';
import { createHash } from 'node:crypto';
test('动态页内容与敏感数据存储', async (t) => {
  const { base } = await setup(t);
  const ip = '192.0.2.42',
    a = client(base, { ip });
  await register(a);
  const { token, link } = await sent(base);
  await a.post('/auth/forgot', { email });
  const reset = await sent(base);
  const deny = new RegExp(
    [
      '<script',
      'placeholder\\s*=',
      '敬请' + '期待',
      '待' + '补充',
      'lor' + 'em',
      'TO' + 'DO',
      'aria-labelledby="feature-',
    ].join('|'),
    'i',
  );
  async function page(path) {
    const r = await a.get(path);
    assert.equal(r.status, 200);
    assert.doesNotMatch(await r.text(), deny);
  }
  for (const path of [
    '/auth/login',
    '/auth/register',
    '/auth/forgot',
    '/auth/verify',
    link,
    reset.link,
  ])
    await page(path);
  await verify(a, base);
  grant(email, 0);
  await login(a);
  await page('/account');
  await page('/admin');
  const data = JSON.stringify(
    sql('SELECT * FROM auth_tokens;SELECT * FROM audit_logs;SELECT * FROM rate_limits'),
  );
  for (const raw of [token, reset.token, email, ip]) assert.ok(!data.includes(raw));
  for (const raw of [token, reset.token])
    assert.ok(data.includes(createHash('sha256').update(raw).digest('hex')));
  assert.deepEqual(sql('SELECT ip_address,user_agent FROM sessions'), [
    { ip_address: null, user_agent: null },
  ]);
});
