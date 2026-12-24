import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, registration } from '../helpers/flow.mjs';
import { sql } from '../helpers/worker.mjs';
test('拒绝无效令牌和来源且不写库', async (t) => {
  const { a, base } = await setup(t);
  const path = '/auth/register';
  const html = await (await a.get(path)).text();
  const token = html.match(/name="_csrf"[^>]*value="([^"]+)"/)[1];
  for (const _csrf of [undefined, 'wrong'])
    assert.equal((await a.post(path, { ...registration, _csrf })).status, 403);
  for (const headers of [{ Origin: 'https://evil.test' }, {}]) {
    const r = await fetch(base + path, {
      method: 'POST',
      headers: { ...headers, Cookie: 'bmw.csrf=' + a.cookies()['bmw.csrf'] },
      body: new URLSearchParams({ ...registration, _csrf: token }),
      redirect: 'manual',
    });
    assert.equal(r.status, 403);
  }
  for (const table of ['users', 'audit_logs', 'rate_limits', 'auth_tokens'])
    assert.deepEqual(sql('SELECT * FROM ' + table), []);
});
