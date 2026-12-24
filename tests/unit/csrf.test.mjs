import test from 'node:test';
import assert from 'node:assert/strict';
import { newCsrfCookieValue, signCsrf, verifyCsrf } from '../../src/server/security/csrf.ts';
test('绑定密钥、cookie 与会话', async () => {
  const c = newCsrfCookieValue(),
    s = await signCsrf('secret', c, 'id');
  assert.equal(c.length, 43);
  assert.ok(await verifyCsrf('secret', c, 'id', s));
  for (const args of [
    ['other', c, 'id', s],
    ['secret', c, '', s],
    ['secret', newCsrfCookieValue(), 'id', s],
    ['secret', c, 'id', null],
  ])
    assert.equal(await verifyCsrf(...args), false);
  for (let i = 0; i < s.length; i++)
    assert.equal(
      await verifyCsrf(
        'secret',
        c,
        'id',
        s.slice(0, i) + (s[i] === 'A' ? 'B' : 'A') + s.slice(i + 1),
      ),
      false,
    );
});
