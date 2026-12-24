import test from 'node:test';
import assert from 'node:assert/strict';
import { FEATURES, featuresFor } from '../../src/features/registry.ts';
test('过滤插槽、权限与开关并保序', (t) => {
  assert.deepEqual(FEATURES, []);
  t.after(() => FEATURES.splice(0));
  const f = { slot: 'account', enabled: true, permission: 'account:view' };
  FEATURES.push(
    { ...f, id: 'a' },
    { ...f, id: 'b', enabled: false },
    { ...f, id: 'c', slot: 'admin' },
    { ...f, id: 'd', permission: 'admin:view' },
    { ...f, id: 'e' },
  );
  assert.deepEqual(
    featuresFor('account', { role: 'member' }).map((x) => x.id),
    ['a', 'e'],
  );
  assert.deepEqual(
    featuresFor('account', { role: 'admin' }).map((x) => x.id),
    ['a', 'd', 'e'],
  );
});
