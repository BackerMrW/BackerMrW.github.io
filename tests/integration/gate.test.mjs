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
      res.on('data', (b) => (body += b)).on('end', () => resolve({ status: res.statusCode, body }));
    })
      .on('error', reject)
      .end();
  });
// mark 只在该页正文里出现；others 是同一页面的其他写法，都不能拿到正文
const PAGES = [
  {
    path: '/',
    mark: 'id="research"',
    others: ['/?x=1', '/index.html', '/index', '//', '/./', '/%2e/', '/agn/..', '/%69ndex.html', '/index.html/'],
  },
  {
    path: '/agn/',
    mark: 'id="btnPlay"',
    others: ['/agn/?x=1', '/agn', '/agn/index.html', '/agn/index', '/agn.html', '/agn//', '//agn/', '/./agn/', '/%61gn/', '/agn%2F', '/AGN/'],
  },
];

test('首页和 /agn/ 要登录才能看', async (t) => {
  const { base, a, b } = await setup(t);
  const gate = (path) => '/auth/login?next=' + encodeURIComponent(path);
  for (const { path, mark, others } of PAGES) {
    const guest = await moved(a.get(path), gate(path));
    assert.equal(guest.headers.get('cache-control'), 'private, no-store');
    assert.equal(await guest.text(), '');
    await moved(a.get(path, { headers: { cookie: 'bmw.session_token=forged.value' } }), gate(path));
    await moved(a.get(path, { method: 'HEAD' }), gate(path));
    for (const other of others) {
      const r = await raw(base, other);
      assert.notEqual(r.status, 200, other);
      assert.ok(!r.body.includes(mark), other);
    }
  }

  // 登录后回到原来要看的页面
  await register(a);
  await verify(a, base);
  const blocked = await a.get('/agn/');
  const next = new URL(blocked.headers.get('location'), base).searchParams.get('next');
  await moved(a.post('/auth/login', { email, password, next }), '/agn/');
  for (const { path, mark } of PAGES) {
    const page = await a.get(path);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('cache-control'), 'private, no-store');
    assert.equal(page.headers.get('x-frame-options'), 'DENY');
    assert.match(page.headers.get('content-type'), /^text\/html/);
    assert.ok((await page.text()).includes(mark), path);
  }

  // 退出后立即失效，其他访客不受影响
  await a.post('/auth/logout');
  for (const { path } of PAGES) {
    await moved(a.get(path), gate(path));
    await moved(b.get(path), gate(path));
  }
});
