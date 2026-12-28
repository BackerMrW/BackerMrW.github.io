import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { setup, register, verify, moved, email, password } from '../helpers/flow.mjs';

/** 原样发送路径；fetch 会先把 /./ 之类规范化 */
const raw = (base, path, cookie) =>
  new Promise((resolve, reject) => {
    const { hostname, port } = new URL(base);
    request({ hostname, port, path, headers: { cookie, 'sec-fetch-mode': 'navigate' } }, (res) => {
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
    mark: 'data-theme="hearth"',
    others: ['/?x=1', '/index.html', '/index', '//', '/./', '/%2e/', '/agn/..', '/%69ndex.html', '/index.html/'],
  },
  {
    path: '/astro/',
    mark: 'id="research"',
    others: [
      '/astro/?x=1', '/astro', '/astro/index.html', '/astro/index', '/astro.html', '/astro//',
      '//astro/', '/./astro/', '/%61stro/', '/astro%2F', '/ASTRO/',
      '/auth/../astro/', '/_astro/../astro/', '/auth/%2e%2e/astro/',
    ],
  },
  {
    path: '/agn/',
    mark: 'id="btnPlay"',
    others: ['/agn/?x=1', '/agn', '/agn/index.html', '/agn/index', '/agn.html', '/agn//', '//agn/', '/./agn/', '/%61gn/', '/agn%2F', '/AGN/'],
  },
];

test('主页、天文和 /agn/ 要登录才能看', async (t) => {
  const { base, a, b } = await setup(t);
  const gate = (path) => '/auth/login?next=' + encodeURIComponent(path);
  const checkVariants = async (others, cookie = '') => {
    for (const other of others) {
      const r = await raw(base, other, cookie);
      assert.notEqual(r.status, 200, other);
      for (const { mark } of PAGES) assert.ok(!r.body.includes(mark), other);
    }
  };
  for (const { path, others } of PAGES) {
    const guest = await moved(a.get(path), gate(path));
    assert.equal(guest.headers.get('cache-control'), 'private, no-store');
    assert.equal(await guest.text(), '');
    await moved(a.get(path, { headers: { cookie: 'bmw.session_token=forged.value' } }), gate(path));
    await moved(a.get(path, { method: 'HEAD' }), gate(path));
    await moved(a.get(path + '?x=1'), gate(path + '?x=1'));
    await checkVariants(others);
  }

  // 没登录的人分享任何链接，卡片都取自登录页：用站名和介绍，不写「登录」
  const login = await (await a.get('/auth/login')).text();
  assert.ok(login.includes('<title>登录 · BackerMrW</title>'));
  assert.ok(login.includes('<meta property="og:title" content="BackerMrW">'));
  for (const name of ['name="description"', 'property="og:description"'])
    assert.ok(login.includes(`<meta ${name} content="研究活动星系核与耀变体，也拍深空、写开源工具。">`), name);

  // 登录后回到原来要看的页面
  await register(a);
  await verify(a, base);
  const blocked = await a.get('/astro/?x=1');
  const next = new URL(blocked.headers.get('location'), base).searchParams.get('next');
  await moved(a.post('/auth/login', { email, password, next }), '/astro/?x=1');
  for (const { path, mark } of PAGES.flatMap((p) => [p, { ...p, path: p.path + '?x=1' }])) {
    const page = await a.get(path);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('cache-control'), 'private, no-store');
    assert.equal(page.headers.get('x-frame-options'), 'DENY');
    assert.match(page.headers.get('content-type'), /^text\/html/);
    const html = await page.text();
    assert.ok(html.includes(mark), path);
    // 大致坐标只给要画星空的首页
    const places = [...html.matchAll(/<meta name="sky-place" content="([^"]*)">/g)].map((m) => m[1]);
    if (new URL(path, base).pathname !== '/') assert.deepEqual(places, [], path);
    else assert.match(places.join('|'), /^-?\d+(\.\d)?,-?\d+(\.\d)?$/, path);
    assert.ok(![...page.headers].some(([k, v]) => places[0] && (k + v).includes(places[0])), '坐标不进响应头');
  }

  // HEAD 照常返回，不经过坐标改写
  const head = await a.get('/', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('cache-control'), 'private, no-store');
  assert.equal(await head.text(), '');

  // 退出后立即失效，其他访客不受影响
  const oldCookie = Object.entries(a.cookies()).map(([k, v]) => k + '=' + v).join('; ');
  assert.ok(oldCookie);
  await a.post('/auth/logout');
  for (const { path, others } of PAGES) {
    await checkVariants([path, ...others], oldCookie);
    await moved(a.get(path), gate(path));
    await moved(b.get(path), gate(path));
  }
});
