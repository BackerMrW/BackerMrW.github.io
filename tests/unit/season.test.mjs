import assert from 'node:assert/strict';
import test from 'node:test';
import { allowSeasonOverride, parseSeasonOverride, resolveSeason } from '../../src/config/meadow-scene.ts';

test('winter covers three local months in each hemisphere, including the tropic boundaries', () => {
  for (const [lat, winterMonths] of [
    [40, [12, 1, 2]], [-34, [6, 7, 8]], [23.5, [12, 1, 2]], [-23.5, [6, 7, 8]],
    [23.4, []], [-23.4, []], [0, []],
  ]) {
    for (let month = 1; month <= 12; month++) {
      const at = Date.UTC(2026, month - 1, 15);
      const expected = winterMonths.includes(month) ? 'winter' : 'meadow';
      assert.equal(resolveSeason({ lat, lon: 0 }, at), expected, `lat ${lat}, month ${month}`);
    }
  }
});

test('the local month changes on opposite sides of the date line, without rounding longitude', () => {
  const east = { lat: 40, lon: 179.9 }, west = { lat: 40, lon: -179.9 };
  // 东西各差 24 秒才到整 12 小时。
  const noon = Date.UTC(2026, 10, 30, 12);
  assert.equal(resolveSeason(east, noon), 'meadow');
  assert.equal(resolveSeason(east, noon + 24000), 'winter');
  assert.equal(resolveSeason(west, noon + 24000), 'meadow');
  const march = Date.UTC(2027, 2, 1, 12);
  assert.equal(resolveSeason(west, march - 25000), 'winter');
  assert.equal(resolveSeason(west, march - 24000), 'meadow');
  assert.equal(resolveSeason(east, march - 25000), 'meadow');
});

test('only explicit seasons override location; absent or invalid values use auto', () => {
  const january = Date.UTC(2027, 0, 15);
  const north = { lat: 40, lon: 0 };
  assert.equal(resolveSeason(null, january), 'meadow');
  for (const season of ['winter', 'meadow']) {
    assert.equal(parseSeasonOverride(season), season);
    for (const place of [null, north, { lat: 0, lon: 0 }]) {
      assert.equal(resolveSeason(place, january, season), season);
    }
  }
  for (const raw of [undefined, null, '', 'auto', 'Winter', 'MEADOW', ' winter', 'winter ', 'summer']) {
    const override = parseSeasonOverride(raw);
    assert.equal(override, 'auto');
    assert.equal(resolveSeason(north, january, override), 'winter');
    assert.equal(resolveSeason(null, january, override), 'meadow');
  }
});

test('season overrides are local or DEV only', () => {
  for (const host of ['localhost', '127.0.0.1']) assert.equal(allowSeasonOverride(false, host), true);
  for (const host of ['backermrw.com', 'localhost.evil.com', '127.0.0.1.example', 'localhost.', '[::1]', '']) {
    assert.equal(allowSeasonOverride(false, host), false, host);
    assert.equal(allowSeasonOverride(true, host), true, host);
  }
});
