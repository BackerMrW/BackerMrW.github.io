import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, grant, register, verify, login } from '../helpers/flow.mjs';
test('管理员授权、统计与脱敏', async (t) => {
  const { base, a } = await setup(t);
  const to = 'admin@sample.' + 'com';
  grant('', 2);
  await register(a, to);
  grant(to, 1);
  await verify(a, base, to);
  assert.match(grant(to, 0), /已将该用户设为管理员/);
  assert.match(grant(to, 0), /已经是管理员/);
  await login(a, to);
  const r = await a.get('/admin');
  assert.equal(r.status, 200);
  const html = await r.text();
  for (const label of [
    '已注册',
    '已验证',
    '活跃会话',
    '24 小时失败登录',
    '管理员角色已设置',
    '登录成功',
    'a***@sample.',
  ])
    assert.ok(html.includes(label), label);
  assert.deepEqual(
    Array.from(html.matchAll(/<dd[^>]*>\s*(\d+)\s*<\/dd>/g), (m) => m[1]).slice(0, 4),
    ['1', '1', '1', '0'],
  );
  assert.doesNotMatch(html, /[\w.+-]+@[\w-]+\.(com|me|cn|org|net)\b|aria-labelledby="feature-/);
});
