import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, register, verify, moved, email, password } from '../helpers/flow.mjs';
test('账户与后台守门', async (t) => {
  const { a, base } = await setup(t);
  await moved(a.get('/account'), '/auth/login?next=%2Faccount');
  async function hidden() {
    for (const r of [await a.get('/admin'), await a.post('/admin', {})]) {
      assert.equal(r.status, 404);
      const html = await r.text();
      for (const s of ['没有这个页面', '链接可能写错了，或者页面已经移走。', '返回首页'])
        assert.ok(html.includes(s));
    }
  }
  await hidden();
  await register(a);
  await verify(a, base);
  await moved(a.post('/auth/login', { email, password, next: '//evil.test' }), '/');
  await hidden();
  await moved(a.get('/auth/verify'), '/account');
  await moved(a.get('/auth/login?next=%2Fagn%2F'), '/agn/');
  for (const p of ['login', 'register', 'forgot']) await moved(a.get('/auth/' + p), '/');
});
