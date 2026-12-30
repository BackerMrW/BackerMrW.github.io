import test from 'node:test';
import assert from 'node:assert/strict';
import {
  THEMES, SATELLITES, HUB_HERO, activeThemes, activeSatellites, cardThemes, skyTheme, standaloneSatellites, accountEntries, isGatedPath,
} from '../../src/config/themes.ts';

test('主页首屏与主题、交互示意分组', () => {
  assert.deepEqual(HUB_HERO, {
    title: 'BackerMrW',
    lede: '研究活动星系核与耀变体，也拍深空、写开源工具。',
    ledeLinks: [
      { text: '活动星系核与耀变体', href: '/astro/#research' },
      { text: '拍深空', href: '/astro/#photos' },
      { text: '开源工具', href: '/astro/#projects' },
    ],
    video: null,
    toggleLabel: { pause: '暂停动态', resume: '恢复动态' },
    footerNote: '本站不设追踪',
  });
  assert.deepEqual(activeThemes(), THEMES);
  assert.deepEqual(activeSatellites(), SATELLITES);
  assert.equal(THEMES[0].skin, 'night');
  // 天文从首屏天空进入，不在顶栏和橱窗重复列出
  assert.equal(skyTheme().id, 'astro');
  assert.equal(skyTheme().path, '/astro/');
  assert.equal(skyTheme().cta, '进入天文专题总览');
  assert.deepEqual(cardThemes(), []);
  assert.equal(SATELLITES[0].cta, '打开示意');
  // 活动星系核示意属于天文，只从天文页进入
  assert.equal(SATELLITES[0].parent, 'astro');
  assert.deepEqual(standaloneSatellites(), []);
  // 五个子专题不作为独立主题进入账户页。
  assert.deepEqual(accountEntries(), [
    { id: 'home', href: '/', title: '主页', description: '草地首页，天空随时间变化', coverKey: 'hub' },
    { id: 'astro', href: '/astro/', title: '天文', description: '研究、深空摄影与开源工具', coverKey: 'astro' },
  ]);
});

test('关闭入口时同步隐藏，静态路径仍受保护', () => {
  for (const [item, active] of [[THEMES[0], activeThemes], [SATELLITES[0], activeSatellites]]) {
    const enabled = item.enabled;
    try {
      item.enabled = false;
      assert.deepEqual(active(), []);
      assert.ok(!accountEntries().some(({ id }) => id === item.id));
      assert.equal(isGatedPath(item.path), true);
    } finally {
      item.enabled = enabled;
    }
  }
});

test('不属于任何主题的示意仍会单独列出', () => {
  const extra = { ...SATELLITES[0], id: 'other', path: '/other/', parent: undefined };
  SATELLITES.push(extra);
  try {
    assert.deepEqual(standaloneSatellites(), [extra]);
    assert.ok(accountEntries().some(({ id }) => id === 'other'));
  } finally {
    SATELLITES.pop();
  }
});

test('以后新增的主题以卡片列出，不抢天空入口', () => {
  const extra = { ...THEMES[0], id: 'next', path: '/next/', entry: 'card' };
  THEMES.push(extra);
  try {
    assert.equal(skyTheme().id, 'astro');
    assert.deepEqual(cardThemes(), [extra]);
    THEMES[0].enabled = false;
    assert.equal(skyTheme(), undefined);
    assert.deepEqual(cardThemes(), [extra]);
  } finally {
    THEMES[0].enabled = true;
    THEMES.pop();
  }
});

test('仅透传无歧义的公开资产和动态路由', () => {
  for (const path of ['/_astro/', '/_astro/a.js', '/favicon.svg', '/og.jpg', '/robots.txt'])
    assert.equal(isGatedPath(path), false, path);
  for (const root of ['/auth', '/account', '/admin', '/api']) {
    for (const suffix of ['', '/', '/a/b']) assert.equal(isGatedPath(root + suffix), false);
    for (const path of [root + 'x', root.toUpperCase(), '/' + root]) assert.equal(isGatedPath(path), true);
  }
  for (const root of ['/auth/', '/account/', '/admin/', '/api/', '/_astro/']) {
    for (const suffix of ['%', '%61', '%2F', '%2e%2e/astro/', '\\', '/a', '.', '..', './a', 'a/../b', '\0', '\n', '\x1f', '\x7f'])
      assert.equal(isGatedPath(root + suffix), true, root + suffix);
  }
  for (const path of [
    '/', '/index.html', '/index', '//', '/./', '/%2e/', '/agn/..', '/%69ndex.html', '/index.html/',
    '/future/', '/404', '/_astro', '/_ASTRO/a', '/favicon.svg/', '/OG.jpg', '/robots.txt.bak',
    '/auth/../astro/', '/_astro/../astro/', '/auth/%2e%2e/astro/',
  ]) assert.equal(isGatedPath(path), true, path);
  for (const slug of ['moon', 'm31', 'm42', 'deep-sky', 'sun']) {
    const root = `/astro/${slug}`;
    for (const suffix of ['', '/', '/index.html', '/index', '.html', '//', '%2F'])
      assert.equal(isGatedPath(root + suffix), true, root + suffix);
    const encoded = '%' + slug.charCodeAt(0).toString(16) + slug.slice(1);
    for (const path of [`/astro//${slug}/`, `/astro/${encoded}/`, `/ASTRO/${slug}/`])
      assert.equal(isGatedPath(path), true, path);
  }
  for (const name of ['astro', 'agn']) {
    const root = '/' + name;
    for (const suffix of ['', '/', '/index.html', '/index', '.html', '//', '%2F'])
      assert.equal(isGatedPath(root + suffix), true);
    for (const path of ['/' + root, '/.' + root, '/%61' + name.slice(1), root.toUpperCase()])
      assert.equal(isGatedPath(path + '/'), true, path);
  }
});
