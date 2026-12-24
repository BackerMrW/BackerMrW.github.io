import test from 'node:test';
import assert from 'node:assert/strict';
import { can } from '../../src/server/rbac/policy.ts';
test('权限矩阵', () => {
  for (const role of [null, 'admin', 'member'])
    for (const p of ['account:view', 'account:update', 'admin:view'])
      assert.equal(
        can(role ? { role } : null, p),
        role !== null && (p !== 'admin:view' || role === 'admin'),
      );
});
