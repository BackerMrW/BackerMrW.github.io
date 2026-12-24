import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeEmail,
  normalizeNickname,
  codePointLength,
  validateFields,
  summary,
} from '../../src/server/validation/fields.ts';
function check(data, opts) {
  const f = new FormData();
  for (const [k, v] of Object.entries(data)) f.set(k, v);
  return validateFields(f, Object.keys(data), opts);
}
test('文本规范化和码点边界', () => {
  assert.equal(normalizeEmail(' A@X.TEST '), 'a@x.test');
  assert.equal(normalizeNickname(' e\u0301星 '), 'é星');
  assert.equal(codePointLength('😀星'), 2);
  for (const email of ['a@', '@x.test', 'a b@x.test', 'a'.repeat(250) + '@x.test'])
    assert.equal(check({ email }).ok, false);
  assert.ok(check({ email: ' A@X.TEST ' }).ok);
  for (const nickname of ['星', '星'.repeat(33), '星\x00星', '星\u2028星', '星\u2029星'])
    assert.equal(check({ nickname }).ok, false);
  assert.ok(check({ nickname: '😀'.repeat(32) }).ok);
  for (const n of [11, 12, 128, 129])
    assert.equal(check({ password: '😀'.repeat(n) }).ok, n === 12 || n === 128);
  assert.equal(check({ password: 'short' }).fieldErrors.password, '密码需为 12 到 128 个字符。');
  assert.ok(check({ password: ' ' }, { loginPassword: true }).ok);
  assert.equal(
    summary(check({ password: 'abc', confirmPassword: 'def' }).fieldErrors),
    '有 2 处需要修改。',
  );
  assert.equal(summary(check({ currentPassword: '' }).fieldErrors), '有 1 处需要修改。');
});
