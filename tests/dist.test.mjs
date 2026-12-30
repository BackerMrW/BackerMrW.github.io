// 检查构建产物：隐私、体积、调参面板没有混进线上；静态页与 /agn/ 产物与基线一致
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, extname } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import sharp from 'sharp';
import { HUB_GROUND_WINTER } from '../src/config/meadow-scene.ts';
import { TOPIC_SLUGS } from '../src/config/astro-topics.ts';

// @astrojs/cloudflare@15 的产物：客户端静态资源与预渲染页面在 assets/，Worker 服务端包在 bundle/
const DIST_CLIENT = '.cloudflare/output/v1/workers/default/assets';
const DIST_SERVER = '.cloudflare/output/v1/workers/default/bundle';

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : join(dir, e.name)));
const client = walk(DIST_CLIENT);
const server = walk(DIST_SERVER);
const source = ['src', 'public'].flatMap(walk);
// 本站自研、会被提交的全部文件
const own = [
  ...['src', 'public', 'migrations', 'scripts'].flatMap(walk),
  ...['wrangler.jsonc', 'cloudflare.config.ts', 'drizzle.config.ts', '.dev.vars.example'],
];
const isText = (f) =>
  ['.html', '.js', '.mjs', '.css', '.svg', '.txt', '.ts', '.astro', '.md', '.glsl', '.sql', '.json', '.jsonc'].includes(extname(f)) ||
  basename(f).startsWith('.dev.vars') ||
  basename(f) === '_headers';
const isPhoto = (f) => ['.jpg', '.webp', '.avif'].includes(extname(f));
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const baseline = JSON.parse(readFileSync('tests/fixtures/static-baseline.json', 'utf8'));

const LOCAL_PATH = /[A-Z]:[\\/](Users|Daily)|\/home\/|\/Users\//;
const EMAIL = /[\w.+-]+@[\w-]+\.(com|me|cn|org|net)\b/;

test('源码和产物里没有本机路径或邮箱', () => {
  for (const f of [...client, ...own].filter(isText)) {
    const text = readFileSync(f, 'utf8');
    assert.doesNotMatch(text, LOCAL_PATH, f);
    assert.doesNotMatch(text, EMAIL, f);
  }
});

test('服务端包没有本机路径、本地密钥或未经核准的邮箱字面量', () => {
  // 服务端包打进了第三方 node_modules 代码，对全部顶级域逐个命中做精确校验：
  // 只允许已人工核准的两处第三方保留文本（各最多出现 1 次），任何其他邮箱或多余命中一律失败。
  const SERVER_EMAIL = /[\w.+-]+@[\w-]+(?:\.[a-z]{2,})+/gi;
  const ALLOWED_VENDOR_EMAILS = [
    {
      email: ['bibig', 'me.com'].join('@'),
      context: new RegExp(`Copyright \\(c\\) 2013 Bibig <${['bibig', 'me\\.com'].join('@')}>`),
      max: 1,
      seen: 0,
    },
    {
      email: ['user', 'example.com'].join('@'),
      context: new RegExp(`example:\\s*"${['user', 'example\\.com'].join('@')}"`),
      max: 1,
      seen: 0,
    },
  ];
  const secrets = existsSync('.dev.vars')
    ? readFileSync('.dev.vars', 'utf8')
        .split(/\r?\n/)
        .map((l) => l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/))
        .filter((m) => m && m[2].length >= 8 && !['SITE_ORIGIN', 'MAILER', 'TEST_HOOKS'].includes(m[1]))
        .map((m) => m[2].replace(/^["']|["']$/g, ''))
    : [];
  for (const f of server.filter((f) => isText(f) || extname(f) === '.map')) {
    const text = readFileSync(f, 'utf8');
    assert.doesNotMatch(text, LOCAL_PATH, f);
    for (const s of secrets) assert.ok(!text.includes(s), `${f} 含 .dev.vars 中的值`);
    for (const m of text.matchAll(SERVER_EMAIL)) {
      const addr = m[0].toLowerCase();
      const snippet = text.slice(Math.max(0, m.index - 40), m.index + m[0].length + 20);
      const entry = ALLOWED_VENDOR_EMAILS.find((e) => e.email === addr && e.context.test(snippet));
      assert.ok(entry, `${f} 含未经核准的邮箱字面量: ${addr}`);
      entry.seen++;
      assert.ok(entry.seen <= entry.max, `${f} 中已核准邮箱出现次数超限: ${addr} (${entry.seen})`);
    }
  }
  assert.ok(!server.some((f) => basename(f).startsWith('.dev.vars')), '服务端包里有 .dev.vars');
});

test('照片不带 EXIF / XMP / GPS', async () => {
  for (const f of [...client, ...source].filter(isPhoto)) {
    const meta = await sharp(f).metadata();
    assert.ok(!meta.exif && !meta.xmp && !meta.iptc, f);
  }
});

test('调参面板不在产物里', () => {
  for (const f of client.filter(isText)) assert.doesNotMatch(readFileSync(f, 'utf8'), /star-tuner|sky:config/, f);
});

test('没有占位文字', () => {
  for (const f of client.filter((f) => f.endsWith('.html')))
    assert.doesNotMatch(readFileSync(f, 'utf8'), /敬请期待|待补充|lorem|TODO/i, f);
});

/** 脚本连同它静态引入的分块；动态 import 的不算 */
const withStaticImports = (file, seen = new Set()) => {
  if (seen.has(file)) return seen;
  seen.add(file);
  const code = readFileSync(join(DIST_CLIENT, '_astro', file), 'utf8');
  for (const [, dep] of code.matchAll(/(?:^|[;}\n])\s*(?:import|export)\s*(?:[\w*{}$,\s]+from\s*)?["']\.\/([^"']+\.js)["']/g)) withStaticImports(dep, seen);
  return seen;
};
const gzipOf = (files) => gzipSync(files.map((f) => readFileSync(join(DIST_CLIENT, '_astro', f), 'utf8')).join('\n')).length;

/** 一页的内联脚本加首包，压缩后多大 */
const pageScripts = (html) => {
  const inline = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
  const names = new Set([...html.matchAll(/<script[^>]*src="\/_astro\/([^"]+)"/g)].flatMap((m) => [...withStaticImports(m[1])]));
  return gzipSync([inline, ...[...names].map((f) => readFileSync(join(DIST_CLIENT, '_astro', f), 'utf8'))].join('\n')).length;
};

test('小猫、冬景和抬头过渡单独成块、按需加载，各不超过 5 KB', (t) => {
  const scripts = readdirSync(join(DIST_CLIENT, '_astro')).filter((f) => f.endsWith('.js'));
  const home = readFileSync(join(DIST_CLIENT, 'index.html'), 'utf8');
  const first = withStaticImports(home.match(/src="\/_astro\/([^"]+\.js)"/)[1]);
  for (const name of ['meadow-cat', 'meadow-winter', 'sky-flight']) {
    const file = scripts.find((f) => f.startsWith(name));
    assert.ok(file, name);
    assert.ok(!first.has(file), `${name} 不应进首包`);
    const size = gzipOf([...withStaticImports(file)].filter((f) => !first.has(f)));
    t.diagnostic(`${name}: ${size} 字节`);
    assert.ok(size <= 5 * 1024, `${name}: ${size} 字节`);
  }
});

test('两季小猫各带各的动作：共享块不进首页、不含动作数据，每季未压缩不超过 11,000 字节', (t) => {
  const scripts = readdirSync(join(DIST_CLIENT, '_astro')).filter((f) => f.endsWith('.js'));
  const home = readFileSync(join(DIST_CLIENT, 'index.html'), 'utf8');
  const first = withStaticImports(home.match(/src="\/_astro\/([^"]+\.js)"/)[1]);
  const code = (f) => readFileSync(join(DIST_CLIENT, '_astro', f), 'utf8');
  const [shared, summer, winter] = ['cat-clips', 'meadow-cat', 'meadow-winter'].map((name) => {
    const found = scripts.filter((f) => f.startsWith(name + '.'));
    assert.equal(found.length, 1, `${name} 应恰好一块：${found}`);
    return found[0];
  });
  assert.ok(![...first].some((f) => f.startsWith('cat-clips')), '共享块不应进首包');
  assert.match(code(summer), /idle_tail/);
  assert.match(code(winter), /winter_doze/);
  assert.doesNotMatch(code(summer), /winter_doze/, '夏季块里有冬季动作');
  assert.doesNotMatch(code(winter), /idle_tail/, '冬季块里有夏季动作');
  assert.doesNotMatch(code(shared), /idle_tail|winter_doze/, '共享块里有动作数据');
  for (const [name, file] of [['meadow-cat', summer], ['meadow-winter', winter]]) {
    const files = [...withStaticImports(file)].filter((f) => !first.has(f));
    assert.ok(files.includes(shared), `${name} 应引用共享块`);
    const size = files.reduce((sum, f) => sum + statSync(join(DIST_CLIENT, '_astro', f)).size, 0);
    t.diagnostic(`${name} + cat-clips 未压缩: ${size} 字节`);
    assert.ok(size <= 11000, `${name}: ${size} 字节`);
  }
});

test('天空命中单独成块、不进首包，不带夜空和星表代码；落地背景再单独一块', (t) => {
  const scripts = readdirSync(join(DIST_CLIENT, '_astro')).filter((f) => f.endsWith('.js'));
  const home = readFileSync(join(DIST_CLIENT, 'index.html'), 'utf8');
  const first = withStaticImports(home.match(/src="\/_astro\/([^"]+\.js)"/)[1]);
  const code = (files) => [...files].map((f) => readFileSync(join(DIST_CLIENT, '_astro', f), 'utf8')).join('\n');
  const [targets, visuals, night] = ['sky-targets', 'topic-visuals', 'night-sky'].map((name) => {
    const found = scripts.filter((f) => f.startsWith(name + '.'));
    assert.equal(found.length, 1, `${name} 应恰好一块：${found}`);
    assert.ok(!first.has(found[0]), `${name} 不应进首包`);
    return found[0];
  });
  const own = [...withStaticImports(targets)].filter((f) => !first.has(f));
  const size = gzipOf(own);
  t.diagnostic(`sky-targets: ${size} 字节`);
  // 上限取设计定稿 §6 的 4,096；接口契约 §6.1 的 3,072 在不减功能时压不到
  assert.ok(size <= 4 * 1024, `sky-targets: ${size} 字节`);
  assert.ok(!own.includes(visuals), '落地背景要等点击或锁定后才取');
  const art = gzipOf([visuals]);
  t.diagnostic(`topic-visuals: ${art} 字节`);
  assert.ok(art <= 1536, `topic-visuals: ${art} 字节`);

  // 银河坐标轴（meadow-stars）和月晕颜色（night-sky）各取一处字面量当记号，先确认记号本身有效
  assert.deepEqual([...withStaticImports(targets)].filter((f) => /^(night-sky|moon-face|meadow-stars|star-)/.test(f)), []);
  for (const mark of ['192.85948', 'rgba(206, 216, 240']) {
    assert.ok(code(withStaticImports(night)).includes(mark), `记号 ${mark} 已失效，要换一个`);
    assert.ok(!code(own).includes(mark), `sky-targets 带进了夜空代码：${mark}`);
  }
  for (const word of ['omega-cen', '深空与银河']) {
    assert.ok(code(own).includes(word), word);
    assert.ok(!code(first).includes(word), `首包里有 ${word}`);
  }
});

const topicHtml = (slug) => readFileSync(join(DIST_CLIENT, 'astro', slug, 'index.html'), 'utf8');

test('五个子专题页：脚本不超过 15 KB，一个账户链接，照片浮层只在有照片的页面', (t) => {
  assert.deepEqual(readdirSync(join(DIST_CLIENT, 'astro'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort(), [...TOPIC_SLUGS].sort());
  for (const slug of TOPIC_SLUGS) {
    const html = topicHtml(slug);
    const count = (re) => [...html.matchAll(re)].length;
    const size = pageScripts(html);
    t.diagnostic(`/astro/${slug}/ 脚本: ${size} 字节`);
    assert.ok(size > 0 && size <= 15 * 1024, `${slug}: ${size} 字节`);
    assert.equal(count(/<a\b[^>]*\bhref="\/account"/g), 1, `${slug} 账户链接`);
    assert.equal(count(/<main\b[^>]*\sdata-topic="([^"]+)"/g), 1, slug);
    assert.ok(html.includes(`data-topic="${slug}"`), slug);
    assert.ok(!html.includes('id="research"'), slug);
    const boxes = ['moon', 'sun'].includes(slug) ? 0 : 1;
    assert.equal(count(/\sid="lightbox"/g), boxes, `${slug} 浮层`);
    assert.equal(count(/<a\b[^>]*\sdata-photo="/g) > 0, boxes === 1, `${slug} 照片链接`);
  }
  const overview = readFileSync(join(DIST_CLIENT, 'astro', 'index.html'), 'utf8');
  assert.deepEqual([...overview.matchAll(/\sdata-topic-card="([^"]+)"/g)].map((m) => m[1]), [...TOPIC_SLUGS]);
  assert.equal([...overview.matchAll(/\sid="lightbox"/g)].length, 1);
  assert.doesNotMatch(overview, /\sdata-topic=/);
});

test('太阳页的安全提示一字不差地写在 HTML 里；深空页通往 /agn/', () => {
  const aside = topicHtml('sun').match(/<aside\b[^>]*\srole="note"[^>]*>([\s\S]*?)<\/aside>/);
  assert.ok(aside, '缺少安全提示');
  assert.match(aside[0], /aria-labelledby="sun-warning-title"/);
  const lines = [...aside[1].matchAll(/<(h2|p|li)\b[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => m[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
  assert.deepEqual(lines, [
    '不要直接看太阳',
    '不要用肉眼、相机取景器、双筒镜或望远镜直接看太阳。几秒钟就可能造成永久的视力损伤，而且当时不会觉得疼。',
    '肉眼看：戴符合 ISO 12312-2 的日食眼镜。它不能和望远镜、双筒镜一起用。',
    '望远镜看：在物镜最前端装好目视用的太阳滤光膜（如巴德膜 OD 5.0），每次用前检查有没有破损和松动；寻星镜也要装膜或盖住。',
    '墨镜、熏黑的玻璃、胶片底片和装在目镜端的小滤镜都不安全。',
  ]);
  assert.match(topicHtml('deep-sky'), /<a\b[^>]*href="\/agn\/"/);
  assert.ok(topicHtml('m31').includes('首页的天空朝正南，在北半球看不到 M31，所以从总览进入。'));
});

test('夜空只在天黑时按需下载：绘制和亮星不超过 18 KB，暗星 70 KB，银河贴图 45 KB', (t) => {
  const files = readdirSync(join(DIST_CLIENT, '_astro'));
  const home = readFileSync(join(DIST_CLIENT, 'index.html'), 'utf8');
  const first = withStaticImports(home.match(/src="\/_astro\/([^"]+\.js)"/)[1]);
  for (const [name, limit] of [['night-sky', 18], ['star-faint', 70]]) {
    const file = files.find((f) => f.startsWith(name));
    assert.ok(file && !first.has(file), name);
    const size = gzipOf([...withStaticImports(file)].filter((f) => !first.has(f)));
    t.diagnostic(`${name}: ${size} 字节`);
    assert.ok(size <= limit * 1024, `${name}: ${size} 字节`);
  }
  const map = readFileSync(join(DIST_CLIENT, '_astro', files.find((f) => f.startsWith('milky-way')))).length;
  assert.ok(map <= 45 * 1024, `银河贴图 ${map} 字节`);
});

test('构建出的首页恒为夏季，冬季地址只放在 data 属性里等 Worker 改写', () => {
  const html = readFileSync(join(DIST_CLIENT, 'index.html'), 'utf8');
  assert.deepEqual([...html.matchAll(/\sdata-season="([^"]*)"/g)].map((m) => m[1]), ['meadow']);
  const hero = [...html.matchAll(/<section\b[^>]*\sid="meadow-hero"[^>]*>/g)];
  const poster = [...html.matchAll(/<img\b[^>]*\sid="meadow-poster"[^>]*>/g)];
  assert.deepEqual([hero.length, poster.length], [1, 1], '首屏和海报各恰好一个');
  assert.ok(hero[0].index < poster[0].index && poster[0].index < html.indexOf('</section>', hero[0].index), '海报在首屏里面');
  assert.doesNotMatch(poster[0][0], /winter/);
  assert.doesNotMatch(html, /<link\b[^>]*winter/, '不预取冬季素材');
  const attr = (name) => hero[0][0].match(new RegExp(`\\s${name}="([^"]+)"`))?.[1];
  const srcset = attr('data-winter-srcset').match(/^(\/_astro\/[\w.-]+\.webp) 780w, (\/_astro\/[\w.-]+\.webp) 1344w$/);
  assert.ok(srcset, attr('data-winter-srcset'));
  const layers = Object.values(JSON.parse(attr('data-winter-layers').replaceAll('&quot;', '"')));
  assert.equal(layers.length, 3);
  for (const url of [attr('data-winter-src'), srcset[1], srcset[2], ...layers]) assert.ok(existsSync(join(DIST_CLIENT, url)), url);
});

test('首页冬季底色的字面量等于 HUB_GROUND_WINTER', () => {
  const css = readFileSync('src/pages/index.astro', 'utf8');
  const rules = [...css.matchAll(/\[data-season='winter'\][^{]*\{([^}]*)\}/g)].map((m) => m[1]);
  assert.equal(rules.length, 2, 'html 与 .hub-page 各一条');
  for (const rule of rules) assert.equal(rule.match(/var\(--hub-ground, (#[0-9a-f]{6})\)/)?.[1], HUB_GROUND_WINTER);
});

test('活动星系核示意只在天文页有入口', () => {
  assert.doesNotMatch(readFileSync(join(DIST_CLIENT, 'index.html'), 'utf8'), /href="\/agn\//);
  assert.match(readFileSync(join(DIST_CLIENT, 'astro', 'index.html'), 'utf8'), /href="\/agn\/"/);
});

test('首页与 /astro/ 脚本压缩后各自不超过 15 KB', (t) => {
  for (const [label, rel] of [['/', 'index.html'], ['/astro/', join('astro', 'index.html')]]) {
    const size = pageScripts(readFileSync(join(DIST_CLIENT, rel), 'utf8'));
    t.diagnostic(`${label}: ${size} 字节`);
    assert.ok(size > 0 && size <= 15 * 1024, `${label}: ${size} 字节`);
  }
});

test('首页与 /astro/ 导航末尾有「账户」，脚本集合与基线一致', () => {
  const unhash = (src) => basename(src).replace(/\.[\w-]+(\.\w+)$/, '$1');
  for (const [key, rel] of [['home', 'index.html'], ['astro', join('astro', 'index.html')]]) {
    const html = readFileSync(join(DIST_CLIENT, rel), 'utf8');
    const account = [...html.matchAll(/<a\b[^>]*\bhref="\/account"[^>]*>([\s\S]*?)<\/a>/g)];
    assert.equal(account.length, 1, `${key} 应恰好有一个 /account 链接`);
    assert.equal(account[0][1].trim(), '账户');
    const externalScripts = [...html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)].map((m) => unhash(m[1])).sort();
    const inlineScriptHashes = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => sha256(m[1])).sort();
    assert.deepEqual(externalScripts, [...baseline[key].externalScripts].sort(), `${key} externalScripts`);
    assert.deepEqual(inlineScriptHashes, [...baseline[key].inlineScriptHashes].sort(), `${key} inlineScriptHashes`);
  }
});

test('/agn/ 产物与基线一致', () => {
  const html = readFileSync(join(DIST_CLIENT, 'agn', 'index.html'), 'utf8');
  const normalized = html.replace(/\/_astro\/([^/"]+?)\.[^./"]+(\.[a-z0-9]+)/gi, '$1$2');
  assert.equal(sha256(normalized), baseline.agn.normalizedHtmlSha256, 'agn/index.html');
  const refs = [
    ...[...html.matchAll(/<script[^>]*\bsrc="(\/_astro\/[^"]+\.js)"/g)].map((m) => m[1]),
    ...[...html.matchAll(/<link[^>]*\bhref="(\/_astro\/[^"]+\.css)"/g)].map((m) => m[1]),
  ];
  const assets = Object.fromEntries(
    refs.map((r) => [basename(r).replace(/\.[\w-]+(\.\w+)$/, '$1'), sha256(readFileSync(join(DIST_CLIENT, r)))]),
  );
  assert.deepEqual(assets, baseline.agn.assets);
});

test('动态页没有被预渲染，客户端产物不含 better-auth', () => {
  for (const dir of ['auth', 'account', 'admin', 'api']) assert.equal(existsSync(join(DIST_CLIENT, dir)), false, dir);
  for (const f of client.filter(isText)) assert.ok(!readFileSync(f, 'utf8').includes('better-auth'), f);
});

test('源文件总量不超过 15 MB', () => {
  const total = source.reduce((n, f) => n + statSync(f).size, 0);
  assert.ok(total < 15 * 1024 * 1024, `${total}`);
});

test('颜色对比度不低于 4.5，输入框边框不低于 3（night 与 hearth 双主题）', () => {
  const lum = (h) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const checkPalette = (file, fgs, bgs, fieldPairs) => {
    const css = readFileSync(file, 'utf8');
    const hex = (n) => {
      const m = css.match(new RegExp(`--${n}: (#[0-9a-f]{6})`));
      assert.ok(m, `${file} 缺少 --${n}`);
      return m[1];
    };
    const contrast = (fg, bg) => {
      const [a, b] = [lum(hex(fg)), lum(hex(bg))].sort((x, y) => y - x);
      return (a + 0.05) / (b + 0.05);
    };
    for (const fg of fgs)
      for (const bg of bgs) {
        const ratio = contrast(fg, bg);
        assert.ok(ratio >= 4.5, `${file}: ${fg} / ${bg} = ${ratio.toFixed(2)}`);
      }
    for (const [fg, bg] of fieldPairs) {
      const ratio = contrast(fg, bg);
      assert.ok(ratio >= 3.0, `${file}: ${fg} / ${bg} = ${ratio.toFixed(2)}`);
    }
  };
  checkPalette(
    'src/styles/tokens/night.css',
    ['star-100', 'star-300', 'core-gold', 'arm-blue', 'rose-300', 'leaf-300'],
    ['night-900', 'night-800'],
    [['night-500', 'night-800'], ['night-500', 'night-900']],
  );
  checkPalette(
    'src/styles/tokens/hearth.css',
    ['hearth-text', 'hearth-muted', 'hearth-accent', 'hearth-warm', 'hearth-danger', 'hearth-ok'],
    ['hearth-bg', 'hearth-card', 'hearth-elev'],
    [['hearth-field-line', 'hearth-bg'], ['hearth-field-line', 'hearth-card'], ['hearth-field-line', 'hearth-elev']],
  );
  checkPalette(
    'src/styles/tokens/hearth.css',
    ['hearth-on-accent'],
    ['hearth-accent'],
    [],
  );
});
