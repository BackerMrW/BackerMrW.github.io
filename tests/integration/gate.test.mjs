import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { TOPIC_SLUGS } from '../../src/config/astro-topics.ts';
import { setup, register, verify, member, moved, email, password } from '../helpers/flow.mjs';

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
    path: '/astro/moon/',
    mark: 'data-topic="moon"',
    others: [
      '/astro/moon/?x=1', '/astro/moon', '/astro/moon.html', '/astro/moon/index.html', '/astro/moon/index',
      '/astro//moon/', '/astro/%6doon/', '/astro/moon%2F', '/ASTRO/moon/', '/astro/./moon/', '/auth/../astro/moon/',
    ],
  },
  {
    path: '/agn/',
    mark: 'id="btnPlay"',
    others: ['/agn/?x=1', '/agn', '/agn/index.html', '/agn/index', '/agn.html', '/agn//', '//agn/', '/./agn/', '/%61gn/', '/agn%2F', '/AGN/'],
  },
];

// 只读实际展示的 img 属性，不能把 section 上未启用的备用地址当作已切换。
function homePoster(html) {
  const hero = html.match(/<section\b[^>]*\sid="meadow-hero"[^>]*>/)?.[0];
  const image = html.match(/<img\b[^>]*\sid="meadow-poster"[^>]*>/)?.[0];
  assert.ok(hero && image, '缺少首屏或海报');
  return {
    season: hero.match(/\sdata-season="([^"]+)"/)?.[1],
    src: image.match(/\ssrc="([^"]+)"/)?.[1],
    srcset: image.match(/\ssrcset="([^"]+)"/)?.[1],
  };
}

async function homeHtml(a, season) {
  const page = await a.get('/?season=' + season);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('cache-control'), 'private, no-store');
  const html = await page.text();
  assert.match(html, /<\/html>\s*$/);
  const place = html.match(/<meta name="sky-place" content="([^"]+)">/)?.[1];
  assert.ok(place, '仍要注入星空位置');
  for (const [key, value] of page.headers) {
    assert.ok(!value.includes(place), '坐标不进响应头');
    assert.doesNotMatch(key + ':' + value, /season|winter|meadow|sky-place/i);
  }
  return html;
}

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

test('子专题页：登录后回到原来要看的那一页；没有的专题先要登录，登录后才是 404', async (t) => {
  const { base, a } = await setup(t);
  await register(a);
  await verify(a, base);
  await moved(a.get('/astro/nope/'), '/auth/login?next=%2Fastro%2Fnope%2F');
  const blocked = await moved(a.get('/astro/moon/'), '/auth/login?next=%2Fastro%2Fmoon%2F');
  const next = new URL(blocked.headers.get('location'), base).searchParams.get('next');
  await moved(a.post('/auth/login', { email, password, next }), '/astro/moon/');
  assert.equal((await a.get('/astro/nope/')).status, 404);
  for (const slug of TOPIC_SLUGS) {
    const page = await a.get(`/astro/${slug}/`);
    assert.equal(page.status, 200, slug);
    assert.equal(page.headers.get('cache-control'), 'private, no-store', slug);
    const html = await page.text();
    assert.ok(html.includes(`data-topic="${slug}"`), slug);
    assert.ok(!html.includes('sky-place'), `${slug} 不应带坐标`);
  }
});

test('首页季节仅在登录后改写，标记和两档海报同步切换', async (t) => {
  const { base, a } = await setup(t);
  const guest = await a.get('/?season=winter');
  assert.equal(guest.status, 303);
  assert.equal(new URL(guest.headers.get('location'), base).pathname, '/auth/login');
  assert.equal(guest.headers.get('cache-control'), 'private, no-store');
  assert.equal(await guest.text(), '');
  await member(a, base);

  const html = await homeHtml(a, 'winter');
  const src = html.match(/\sdata-winter-src="([^"]+)"/)?.[1];
  const srcset = html.match(/\sdata-winter-srcset="([^"]+)"/)?.[1];
  assert.match(src, /^\/_astro\/winter-hero\.[\w.-]+\.webp$/);
  assert.match(srcset, /^\/_astro\/winter-hero\.[\w.-]+\.webp 780w, \/_astro\/winter-hero\.[\w.-]+\.webp 1344w$/);
  assert.deepEqual(homePoster(html), { season: 'winter', src, srcset });

  const summer = homePoster(await homeHtml(a, 'meadow'));
  assert.equal(summer.season, 'meadow');
  assert.match(summer.src, /^\/_astro\/meadow-hero\.[\w.-]+\.webp$/);
  assert.match(summer.srcset, /^\/_astro\/meadow-hero\.[\w.-]+\.webp 780w, \/_astro\/meadow-hero\.[\w.-]+\.webp 1344w$/);
});

test('冬季 srcset 损坏时整组保留夏季，正文不截断', async (t) => {
  const { base, a } = await setup(t, {
    patchHome(html) {
      const attr = /data-winter-srcset="[^"]+"/;
      assert.match(html, attr, '构建首页必须先有冬季地址');
      return html.replace(attr, 'data-winter-srcset="broken"');
    },
  });
  await member(a, base);
  const summer = homePoster(await homeHtml(a, 'meadow'));
  assert.equal(summer.season, 'meadow');
  assert.match(summer.src, /\/meadow-hero\./);
  assert.match(summer.srcset, /780w, .*1344w$/);
  const html = await homeHtml(a, 'winter');
  assert.match(html, /data-winter-srcset="broken"/);
  assert.deepEqual(homePoster(html), summer);
});
