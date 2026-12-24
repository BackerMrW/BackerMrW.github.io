import test from 'node:test';
import assert from 'node:assert/strict';
import {
  setup,
  register,
  login,
  verify,
  sent,
  email,
  password,
  changed,
  moved,
} from '../helpers/flow.mjs';
async function failure(p, status) {
  const r = await p;
  assert.equal(r.status, status);
  assert.equal(r.headers.get('location'), null);
  const html = await r.text();
  assert.match(html, /role="alert"/);
  assert.equal(html.match(/\bautofocus\b/g)?.length, 1);
  for (const [tag] of html.matchAll(/<input[^>]*type="password"[^>]*>/g))
    assert.doesNotMatch(tag, /\svalue=/);
}
test('成功跳转与失败重渲染', async (t) => {
  const { base, a, b } = await setup(t);
  for (const path of ['login', 'register', 'forgot', 'verify', 'reset'])
    await failure(a.post('/auth/' + path, {}), 400);
  await register(a);
  await failure(a.post('/auth/login', { email, password: 'wrong' }), 401);
  await failure(a.post('/auth/login', { email, password }), 403);
  const old = await sent(base);
  await moved(a.post('/auth/verify', { intent: 'resend', email }), '/auth/verify?notice=sent');
  await failure(a.post('/auth/verify', { intent: 'confirm', token: old.token }), 400);
  // 确认态 CSRF 失败：403 重渲染失效态（role="alert"、唯一 autofocus、统一文案），且不消费 token
  const fresh = await sent(base);
  const expired = await a.post('/auth/verify', { intent: 'confirm', token: fresh.token, _csrf: 'wrong' });
  const expiredHtml = await expired.clone().text();
  await failure(Promise.resolve(expired), 403);
  assert.match(expiredHtml, /<div id="notice"[^>]*role="alert"[^>]*>页面已过期，请重新提交。<\/div>/);
  await verify(a, base);
  await login(a);
  await failure(
    a.post('/account', { intent: 'password', currentPassword: 'wrong', ...changed }),
    401,
  );
  await failure(a.post('/account', { intent: 'nickname', nickname: 'x' }), 400);
  await moved(
    a.post('/account', { intent: 'nickname', nickname: '星空' }),
    '/account?notice=nickname_updated',
  );
  await moved(
    a.post('/account', { intent: 'password', currentPassword: password, ...changed }),
    '/account?notice=password_updated',
  );
  await moved(a.post('/auth/logout'), '/auth/login?notice=logged_out');
  await moved(a.post('/auth/forgot', { email }), '/auth/forgot?notice=sent');
  const { token } = await sent(base);
  await failure(a.post('/auth/reset', { token }), 400);
  await moved(a.post('/auth/reset', { token, ...changed }), '/auth/login?notice=password_reset');
  await failure(a.post('/auth/reset', { token, ...changed }), 400);
  for (let i = 0; i < 5; i++) await failure(b.post('/auth/register', {}), 400);
  await failure(b.post('/auth/register', {}), 429);
});
