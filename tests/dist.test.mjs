// 检查构建产物：隐私、体积、调参面板没有混进线上；静态页与 /agn/ 产物与基线一致
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, extname } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import sharp from 'sharp';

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
  // 服务端包打进了第三方 node_modules 代码，只允许已人工核准的两处第三方保留文本
  // （MIT 许可证版权头、Better Auth OpenAPI 示例字段），其他任何邮箱命中一律失败。
  const ALLOWED_VENDOR_EMAIL_LINES = [
    /Copyright \(c\) 2013 Bibig <bibig@me\./,
    /example:\s*"user@example\./,
  ];
  const EMAIL_GLOBAL = new RegExp(EMAIL.source, 'g');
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
    if (EMAIL.test(text)) {
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (!EMAIL_GLOBAL.test(lines[i])) continue;
        EMAIL_GLOBAL.lastIndex = 0;
        const ok = ALLOWED_VENDOR_EMAIL_LINES.some((re) => re.test(lines[i]));
        assert.ok(ok, `${f}:${i + 1} 含未经核准的邮箱字面量`);
      }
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

test('首页脚本压缩后不超过 15 KB', () => {
  const html = readFileSync(join(DIST_CLIENT, 'index.html'), 'utf8');
  const inline = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
  const files = [...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => readFileSync(join(DIST_CLIENT, m[1]), 'utf8'));
  const size = gzipSync([inline, ...files].join('\n')).length;
  assert.ok(size > 0 && size <= 15 * 1024, `${size} 字节`);
});

test('首页导航末尾有「登录」，脚本集合与基线一致', () => {
  const html = readFileSync(join(DIST_CLIENT, 'index.html'), 'utf8');
  const login = [...html.matchAll(/<a\b[^>]*\bhref="\/auth\/login"[^>]*>([\s\S]*?)<\/a>/g)];
  assert.equal(login.length, 1, '首页应恰好有一个 /auth/login 链接');
  assert.equal(login[0][1].trim(), '登录');
  const unhash = (src) => basename(src).replace(/\.[\w-]+(\.\w+)$/, '$1');
  const externalScripts = [...html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)].map((m) => unhash(m[1])).sort();
  const inlineScriptHashes = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => sha256(m[1])).sort();
  assert.deepEqual(externalScripts, [...baseline.home.externalScripts].sort());
  assert.deepEqual(inlineScriptHashes, [...baseline.home.inlineScriptHashes].sort());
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

test('颜色对比度不低于 4.5，输入框边框不低于 3', () => {
  const css = readFileSync('src/styles/tokens.css', 'utf8');
  const hex = (n) => css.match(new RegExp(`--${n}: (#[0-9a-f]{6})`))[1];
  const lum = (h) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (fg, bg) => {
    const [a, b] = [lum(hex(fg)), lum(hex(bg))].sort((x, y) => y - x);
    return (a + 0.05) / (b + 0.05);
  };
  for (const fg of ['star-100', 'star-300', 'core-gold', 'arm-blue', 'rose-300', 'leaf-300'])
    for (const bg of ['night-900', 'night-800']) {
      const ratio = contrast(fg, bg);
      assert.ok(ratio >= 4.5, `${fg} / ${bg} = ${ratio.toFixed(2)}`);
    }
  const field = contrast('night-500', 'night-800');
  assert.ok(field >= 3.0, `night-500 / night-800 = ${field.toFixed(2)}`);
});
