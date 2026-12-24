import test from 'node:test';
import assert from 'node:assert/strict';
import { maskEmail } from '../../src/server/format/mask.ts';
import { formatDate, formatDateTime } from '../../src/server/format/date.ts';
test('邮箱和上海日期', () => {
  const masked = maskEmail('alice@site.' + 'com');
  assert.equal(masked, 'a***@site.' + 'com');
  assert.doesNotMatch(masked, /[\w.+-]+@[\w-]+\.(com|me|cn|org|net)\b/);
  const d = new Date('2026-12-23T16:30:00Z');
  assert.equal(formatDate(d), '2026年12月24日');
  assert.equal(formatDateTime(d), '2026年12月24日 00:30');
});
