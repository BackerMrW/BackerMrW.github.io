import test from 'node:test';
import assert from 'node:assert/strict';
import { PATHS, ROUTES, matchRoute, withNext } from '../../src/config/routes.ts';
test('路由表与跳转参数', () => {
  for (const id of ['home', 'astro', 'agn']) assert.equal(PATHS[id], ROUTES[id].path);
  const expected = [
    ['home', '/', 'GET', true, 'member', null],
    ['astro', '/astro/', 'GET', true, 'member', null],
    ['agn', '/agn/', 'GET', true, 'member', null],
    ['astro:moon', '/astro/moon/', 'GET', true, 'member', null],
    ['astro:m31', '/astro/m31/', 'GET', true, 'member', null],
    ['astro:m42', '/astro/m42/', 'GET', true, 'member', null],
    ['astro:deep-sky', '/astro/deep-sky/', 'GET', true, 'member', null],
    ['astro:sun', '/astro/sun/', 'GET', true, 'member', null],
    ['notFound', '/404', 'GET', true, 'public', null],
    ['login', '/auth/login', 'GET,POST', false, 'guest', 'same-origin'],
    ['register', '/auth/register', 'GET,POST', false, 'guest', 'strict-origin'],
    ['verify', '/auth/verify', 'GET,POST', false, 'public', 'strict-origin'],
    ['forgot', '/auth/forgot', 'GET,POST', false, 'guest', 'same-origin'],
    ['reset', '/auth/reset', 'GET,POST', false, 'public', 'strict-origin'],
    ['logout', '/auth/logout', 'POST', false, 'public', 'same-origin'],
    ['account', '/account', 'GET,POST', false, 'member', 'same-origin'],
    ['admin', '/admin', 'GET,POST', false, 'admin', 'same-origin'],
    ['apiHealth', '/api/health', 'GET', false, 'public', 'same-origin'],
    ['apiTestMailbox', '/api/test/mailbox', 'GET,POST', false, 'public', 'same-origin'],
  ];
  assert.deepEqual(
    Object.values(ROUTES).map((r) => [
      r.id,
      r.path,
      r.methods.join(','),
      r.prerender,
      r.access,
      r.referrerPolicy,
    ]),
    expected,
  );
  for (const [id, path] of expected) assert.equal(matchRoute(path + '/'), ROUTES[id]);
  assert.equal(matchRoute('/account/x'), null);
  assert.equal(withNext('/x', null), '/x');
  assert.equal(withNext('/x', '/a'), '/x?next=%2Fa');
  assert.equal(withNext('/x?q=1', '/a?b=2'), '/x?q=1&next=%2Fa%3Fb%3D2');
});
