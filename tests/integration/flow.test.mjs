import test from 'node:test';
import assert from 'node:assert/strict';
import {
  setup,
  register,
  login,
  verify,
  sent,
  email,
  password,
  changed,
  moved,
} from '../helpers/flow.mjs';
import { sql, client } from '../helpers/worker.mjs';
test('账户全流程与吊销', async (t) => {
  const { base, a, b } = await setup(t);
  await register(a);
  const first = await sent(base);
  for (let i = 0; i < 2; i++) assert.equal((await a.get(first.link)).status, 200);
  assert.equal(sql('SELECT email_verified FROM users')[0].email_verified, 0);
  await verify(a, base);
  assert.equal(
    (await a.post('/auth/verify', { intent: 'confirm', token: first.token })).status,
    400,
  );
  await login(a);
  await login(b);
  assert.match(await (await a.get('/account')).text(), /测试用户/);
  await moved(
    a.post('/account', { intent: 'nickname', nickname: '新昵称' }),
    '/account?notice=nickname_updated',
  );
  assert.match(await (await a.get('/account')).text(), /新昵称/);
  const guest = client(base);
  await moved(guest.post('/auth/forgot', { email }), '/auth/forgot?notice=sent');
  const staleReset = await sent(base);
  assert.equal((await a.get(staleReset.link)).status, 200);
  await moved(
    a.post('/account', { intent: 'password', currentPassword: password, ...changed }),
    '/account?notice=password_updated',
  );
  assert.equal((await a.get(staleReset.link)).status, 400);
  assert.equal((await a.get('/account')).status, 200);
  await moved(b.get('/account'), '/auth/login?next=%2Faccount');
  await moved(a.post('/auth/logout'), '/auth/login?notice=logged_out');
  assert.ok(!a.cookies()['bmw.session_token']);
  await moved(a.post('/auth/forgot', { email }), '/auth/forgot?notice=sent');
  const reset = await sent(base);
  await login(b, email, changed.newPassword);
  await login(a, email, changed.newPassword);
  assert.equal((await a.get(reset.link)).status, 200);
  assert.equal(sql('SELECT count(*) AS n FROM sessions')[0].n, 2);
  await moved(
    a.post('/auth/reset', {
      token: reset.token,
      newPassword: password,
      confirmNewPassword: password,
    }),
    '/auth/login?notice=password_reset',
  );
  for (const c of [a, b]) await moved(c.get('/account'), '/auth/login?next=%2Faccount');
  assert.equal((await a.get(reset.link)).status, 400);
  await login(a);
});
