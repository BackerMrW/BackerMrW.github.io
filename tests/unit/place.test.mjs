import test from 'node:test';
import assert from 'node:assert/strict';
import { placeOf } from '../../src/server/platform/place.ts';

test('visitor place is rounded to 0.1° and refused when incomplete or out of range', () => {
  assert.equal(placeOf({ latitude: '31.22222', longitude: '121.45806' }), '31.2,121.5');
  assert.equal(placeOf({ latitude: '-33.86785', longitude: '151.20732' }), '-33.9,151.2');
  assert.equal(placeOf({ latitude: '-0.01', longitude: '0' }), '0,0');
  for (const cf of [undefined, null, {}, { latitude: '31' }, { latitude: '', longitude: '1' }, { latitude: 'x', longitude: '1' },
    { latitude: '91', longitude: '0' }, { latitude: '0', longitude: '-180.5' }, { latitude: 'Infinity', longitude: '0' }, { latitude: '0x10', longitude: '2' }, { latitude: '1e1', longitude: '2' }]) {
    assert.equal(placeOf(cf), null, JSON.stringify(cf));
  }
});
