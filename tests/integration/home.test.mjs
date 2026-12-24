import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { setup, register, verify, moved, email, password } from '../helpers/flow.mjs';

/** 原样发送路径；fetch 会先把 /./ 之类规范化 */
const raw = (base, path) =>
  new Promise((resolve, reject) => {
    const { hostname, port } = new URL(base);
    request({ hostname, port, path, headers: { 'sec-fetch-mode': 'navigate' } }, (res) => {
      let body = '';
      res.on('data', (b) => (body += b)).on('end', () => resolve({ status: res.statusCode, location: res.headers.location, body }));
    })
      .on('error', reject)
      .end();
  });
const MARK = 'id="research"'; // 只在首页正文里出现

test('首页要登录才能看', async (t) => {
  const { base, a, b } = await setup(t);
  const gate = '/auth/login?next=%2F';
  const guest = await moved(a.get('/'), gate);
  assert.equal(guest.headers.get('cache-control'), 'private, no-store');
  assert.equal(await guest.text(), '');
  await moved(a.get('/', { headers: { cookie: 'bmw.session_token=forged.value' } }), gate);
  await moved(a.get('/', { method: 'HEAD' }), gate);
  // 换写法也拿不到正文
  for (const path of ['/?x=1', '/index.html', '/index', '//', '/./', '/%2e/', '/agn/..', '/%69ndex.html', '/index.html/']) {
    const r = await raw(base, path);
    assert.notEqual(r.status, 200, path);
    assert.ok(!r.body.includes(MARK), path);
  }
  assert.equal((await a.get('/agn/')).status, 200);

  // 登录后回到首页
  await register(a);
  await verify(a, base);
  await moved(a.post('/auth/login', { email, password, next: '/' }), '/');
  const home = await a.get('/');
  assert.equal(home.status, 200);
  assert.equal(home.headers.get('cache-control'), 'private, no-store');
  assert.equal(home.headers.get('x-frame-options'), 'DENY');
  assert.match(home.headers.get('content-type'), /^text\/html/);
  assert.ok((await home.text()).includes(MARK));

  // 退出后立即失效，其他访客不受影响
  await a.post('/auth/logout');
  await moved(a.get('/'), gate);
  await moved(b.get('/'), gate);
});
