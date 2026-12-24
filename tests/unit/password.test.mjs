import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hashPassword,
  verifyPassword,
  needsRehash,
  DUMMY_HASH,
} from '../../src/server/auth/password.ts';
test('版本化哈希、随机盐和验证', async () => {
  const p = '密 码'.repeat(6),
    a = await hashPassword(p);
  assert.match(a, /^\$pbkdf2-sha256\$v1\$100000\$[\w-]{22}\$[\w-]{43}$/);
  assert.notEqual(a, await hashPassword(p));
  assert.ok(await verifyPassword(a, p));
  assert.equal(await verifyPassword(a, p + ' '), false);
  assert.equal(await verifyPassword('unknown', p), false);
  assert.equal(needsRehash(a), false);
  assert.ok(needsRehash('unknown'));
  assert.ok(await verifyPassword(DUMMY_HASH, 'dummy-password'));
});
