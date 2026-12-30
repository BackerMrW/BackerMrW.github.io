import test from 'node:test';
import assert from 'node:assert/strict';
import { moonPhaseInfo } from '../../src/config/moon-phase.ts';

for (const [utc, name, percent, waxing] of [
  ['03T12:00', '蛾眉月', 14, true], ['06T23:56', '上弦月', 50, true],
  ['10T12:00', '盈凸月', 86, true], ['13T22:27', '满月', 100],
  ['17T12:00', '亏凸月', 87, false], ['21T20:31', '下弦月', 50, false],
  ['25T12:00', '残月', 18, false], ['29T12:36', '新月', 0],
]) {
  const date = `2025-01-${utc}Z`;
  test(`地心月相 ${date}：${name} ${percent}%`, () => {
    const phase = moonPhaseInfo(Date.parse(date));
    assert.equal(phase.name, name);
    assert.ok(phase.lit >= 0 && phase.lit <= 1);
    assert.equal(phase.percent, Math.round(phase.lit * 100));
    assert.ok(Math.abs(phase.percent - percent) <= 1, `${phase.percent}%`);
    assert.equal(phase.north, 0);
    if (waxing !== undefined) assert.equal(phase.waxing, waxing);
    if (name === '上弦月') assert.ok(Math.cos(phase.limb) > 0.8);
    if (name === '下弦月') assert.ok(Math.cos(phase.limb) < -0.8);
  });
}
