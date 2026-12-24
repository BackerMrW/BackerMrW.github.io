import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, email, password, registration, verify, login } from '../helpers/flow.mjs';
import { mailbox } from '../helpers/worker.mjs';
test('邮箱静默、IP 与用户限流', async (t) => {
  const { base, a, b } = await setup(t);
  for (let i = 1; i <= 6; i++) {
    const r = await a.post('/auth/register', registration);
    assert.equal(r.status, i <= 5 ? 303 : 429);
  }
  assert.equal((await mailbox(base, email)).length, 3);
  await verify(a, base);
  await login(a);
  for (const address of [email, 'missing@site.test'])
    for (let i = 1; i <= 6; i++) {
      const r = await b.post('/auth/login', { email: address, password: password + 'x' });
      assert.equal(r.status, i <= 5 ? 401 : 429);
    }
  for (const [intent, max] of [
    ['nickname', 10],
    ['password', 5],
  ])
    for (let i = 1; i <= max + 1; i++)
      assert.equal((await a.post('/account', { intent })).status, i <= max ? 400 : 429);
});
