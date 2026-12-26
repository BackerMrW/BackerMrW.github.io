import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { setup, register, verify, moved, email, password } from '../helpers/flow.mjs';

// 部署中的一两分钟里，部分节点还没有新文件。那时的 404 若带上长期缓存，访客的浏览器会记住一年
test('存在的构建文件长期缓存，找不到的不缓存', async (t) => {
  const { base, a } = await setup(t);
  const files = readdirSync('.cloudflare/output/v1/workers/default/assets/_astro');
  for (const ext of ['.css', '.js', '.webp', '.woff2']) {
    const r = await fetch(base + '/_astro/' + files.find((f) => f.endsWith(ext)));
    assert.equal(r.status, 200, ext);
    assert.equal(r.headers.get('cache-control'), 'public, max-age=31536000, immutable', ext);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff', ext);
    await r.arrayBuffer();
    const again = await fetch(r.url, { headers: { 'if-none-match': r.headers.get('etag') } });
    assert.equal(again.status, 304, ext);
  }
  for (const path of ['/_astro/gone.css', '/_astro/gone.js?x=1', '/_astro/a/gone.webp', '/_astro/'])
    for (const init of [{}, { method: 'HEAD' }, { headers: { 'sec-fetch-mode': 'navigate' } }]) {
      const r = await fetch(base + path, { ...init, redirect: 'manual' });
      assert.equal(r.status, 404, path);
      assert.equal(r.headers.get('cache-control'), 'no-store', path);
      assert.equal(r.headers.get('x-content-type-options'), 'nosniff', path);
    }

  // 登录后打开不存在的页面，仍是站内的 404 页
  await register(a);
  await verify(a, base);
  await moved(a.post('/auth/login', { email, password }), '/');
  for (const path of ['/nope', '/nope/deep/']) {
    const r = await a.get(path);
    assert.equal(r.status, 404, path);
    assert.equal(r.headers.get('cache-control'), 'private, no-store', path);
    assert.match(await r.text(), /没有这个页面/, path);
  }
});
