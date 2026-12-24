import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, registration, verify, email } from '../helpers/flow.mjs';
test('各账户状态的响应一致', async (t) => {
  const { a, base } = await setup(t);
  async function response(p, data) {
    const r = await a.post('/auth/' + p, data);
    const html = (await r.text()).replace(/name="_csrf"[^>]+/g, '');
    return [r.status, r.headers.get('location'), html];
  }
  async function sample() {
    return [
      await response('verify', { intent: 'resend', email }),
      await response('forgot', { email }),
      await response('login', { email, password: 'wrong' }),
    ];
  }
  const before = await sample();
  assert.deepEqual(
    before.map((x) => x[0]),
    [303, 303, 401],
  );
  const first = await response('register', registration);
  assert.equal(first[0], 303);
  assert.deepEqual(await response('register', registration), first);
  assert.deepEqual(await sample(), before);
  await verify(a, base);
  assert.deepEqual(await response('register', registration), first);
  assert.deepEqual(await sample(), before);
});
