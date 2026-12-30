import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASTRO_TOPICS, TOPIC_SLUGS, openingText, publishedTopics, topicForTarget, topicNeighbours, topicPath,
} from '../../src/config/astro-topics.ts';
import { SMUDGES } from '../../src/config/meadow-stars.ts';

test('五个专题的顺序、字段、路径和绑定唯一', () => {
  const rows = [
    ['moon', '月亮', '月亮', ['moon']],
    ['m31', 'M31 仙女座星系', 'M31', ['m31']],
    ['m42', 'M42 猎户座大星云', 'M42', ['m42']],
    ['deep-sky', '深空与银河', '深空', ['catalog-rest', 'milky-way']],
    ['sun', '太阳', '太阳', ['sun']],
  ];
  assert.deepEqual(TOPIC_SLUGS, rows.map(([slug]) => slug));
  assert.deepEqual(ASTRO_TOPICS, rows.map(([slug, title, crumb, sky], i) =>
    ({ slug, title, crumb, sky, order: i + 1, status: 'published' })));
  for (const keys of [TOPIC_SLUGS, ASTRO_TOPICS.map(t => t.order), ASTRO_TOPICS.flatMap(t => t.sky)])
    assert.equal(new Set(keys).size, keys.length);
  for (const slug of TOPIC_SLUGS) assert.equal(topicPath(slug), `/astro/${slug}/`);
});

test('专属优先于兜底，草稿不认领，日月和银河不回退到星表', () => {
  const ids = SMUDGES.map(row => row[7]);
  assert.deepEqual(ids, ['m31', 'm42', 'lmc', 'smc', 'm45', 'm44', 'ngc869', 'omega-cen']);
  for (const id of ids) assert.equal(topicForTarget(id).slug, ['m31', 'm42'].includes(id) ? id : 'deep-sky');
  const extra = { ...ASTRO_TOPICS[1], slug: 'm45', title: 'M45 昴星团', crumb: 'M45', sky: ['m45'], order: 6 };
  assert.equal(topicForTarget('m45', [...ASTRO_TOPICS, extra]), extra);
  const draft = ASTRO_TOPICS.map(t => t.slug === 'deep-sky' ? { ...t, sky: ['catalog-rest'] } : { ...t, status: 'draft' });
  assert.equal(topicForTarget('m42', draft).slug, 'deep-sky');
  for (const id of ['moon', 'sun', 'milky-way']) assert.equal(topicForTarget(id, draft), null);
  assert.equal(topicForTarget('m45', []), null);
});

test('按发布顺序导航，不改入参，不循环，跳过草稿', () => {
  const [moon, m31, m42, deep, sun] = ASTRO_TOPICS;
  const topics = Object.freeze([sun, deep, { ...m42, status: 'draft' }, m31, moon]);
  assert.deepEqual(publishedTopics(topics), [moon, m31, deep, sun]);
  assert.deepEqual(topicNeighbours('moon'), { prev: null, next: m31 });
  assert.deepEqual(topicNeighbours('sun'), { prev: deep, next: null });
  assert.deepEqual(topicNeighbours('m31', topics), { prev: moon, next: deep });
  assert.deepEqual(topicNeighbours('m42', topics), { prev: null, next: null });
  assert.equal(openingText('月亮'), '正在打开月亮…');
  assert.equal(openingText('M31 仙女座星系'), '正在打开 M31 仙女座星系…');
});
