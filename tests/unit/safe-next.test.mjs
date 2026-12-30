import test from 'node:test';
import assert from 'node:assert/strict';
import { safeNext } from '../../src/config/routes.ts';
test('仅允许规范化后仍安全的站内路径', () => {
  for (const value of [
    null,
    1,
    '',
    '//evil.test',
    '/\\x',
    '/x\\y',
    'https://evil.test',
    '/x\x00',
    '/x\x7f',
    '/ x',
    '/\n',
    '/%2F',
    '/%252f',
    '/%',
    '/auth',
    '/api',
    '/auth/a',
    '/x/../api/a',
    '/x/..//evil.test',
    '/' + 'a'.repeat(512),
  ])
    assert.equal(safeNext(value), null);
  for (const value of ['/', '/agn/', '/a?b=c#d', '/admin', '/author', '/' + 'a'.repeat(511)])
    assert.equal(safeNext(value), value);
  assert.equal(safeNext('/a/../b'), '/b');
  for (const path of ['/astro/moon/', '/astro/m31/', '/astro/m42/', '/astro/deep-sky/', '/astro/sun/'])
    assert.equal(safeNext(path), path);
});
