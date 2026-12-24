import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, member } from '../helpers/flow.mjs';
test('响应头、方法与 cookie', async (t) => {
  const { base, a } = await setup(t);
  for (const path of ['/', '/agn/'])
    assert.equal((await a.get(path)).headers.get('set-cookie'), null);
  function check(r, policy = 'same-origin') {
    const h = r.headers;
    for (const [name, v] of Object.entries({
      'cache-control': 'no-store',
      'x-frame-options': 'DENY',
      'referrer-policy': policy,
      'x-content-type-options': 'nosniff',
      'x-robots-tag': 'noindex, nofollow',
      'permissions-policy': 'camera=(), microphone=(), geolocation=()',
    }))
      assert.equal(h.get(name), v);
    assert.match(h.get('content-security-policy'), /script-src 'none'/);
    assert.ok(h.get('x-request-id'));
  }
  function cookie(r, name, max) {
    const c = r.headers.getSetCookie().find((c) => c.startsWith(name + '='));
    for (const s of ['httponly', 'samesite=lax', 'path=/', 'max-age=' + max])
      assert.ok(c.toLowerCase().includes(s));
    assert.doesNotMatch(c, /domain=|; secure/i);
  }
  // 浏览器导航请求带 Sec-Fetch-Mode: navigate；动态路由必须进 Worker，而不是被静态 404 页截走
  for (const p of ['/auth/login', '/auth/register', '/auth/verify', '/auth/forgot', '/account', '/admin', '/api/health']) {
    const r = await fetch(base + p, {
      redirect: 'manual',
      headers: { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', accept: 'text/html' },
    });
    assert.ok(r.headers.get('x-request-id'), p + ' 未进入 Worker');
  }
  const login = await a.get('/auth/login');
  check(login);
  cookie(login, 'bmw.csrf', 604800);
  for (const p of ['verify', 'reset']) check(await a.get('/auth/' + p + '?token=x'), 'strict-origin');
  for (const r of [
    await a.get('/auth/logout'),
    await fetch(base + '/auth/login', { method: 'PUT' }),
  ]) {
    assert.equal(r.status, 405);
    assert.ok(r.headers.get('allow'));
    check(r);
  }
  const success = await member(a, base);
  check(success);
  cookie(success, 'bmw.session_token', 2592000);
});
