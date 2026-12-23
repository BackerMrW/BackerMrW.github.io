// 检查构建产物：隐私、体积、调参面板没有混进线上
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import sharp from 'sharp';

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : join(dir, e.name)));
const dist = walk('dist');
const source = ['src', 'public'].flatMap(walk);
const isText = (f) => ['.html', '.js', '.css', '.svg', '.txt', '.ts', '.astro', '.md', '.glsl'].includes(extname(f));
const isPhoto = (f) => ['.jpg', '.webp', '.avif'].includes(extname(f));

test('源码和产物里没有本机路径或邮箱', () => {
  for (const f of [...dist, ...source].filter(isText)) {
    const text = readFileSync(f, 'utf8');
    assert.doesNotMatch(text, /[A-Z]:[\\/](Users|Daily)|\/home\/|\/Users\//, f);
    assert.doesNotMatch(text, /[\w.+-]+@[\w-]+\.(com|me|cn|org|net)\b/, f);
  }
});

test('照片不带 EXIF / XMP / GPS', async () => {
  for (const f of [...dist, ...source].filter(isPhoto)) {
    const meta = await sharp(f).metadata();
    assert.ok(!meta.exif && !meta.xmp && !meta.iptc, f);
  }
});

test('调参面板不在产物里', () => {
  for (const f of dist.filter(isText)) assert.doesNotMatch(readFileSync(f, 'utf8'), /star-tuner|sky:config/, f);
});

test('没有占位文字', () => {
  for (const f of dist.filter((f) => f.endsWith('.html')))
    assert.doesNotMatch(readFileSync(f, 'utf8'), /敬请期待|待补充|lorem|TODO/i, f);
});

test('首页脚本压缩后不超过 15 KB', () => {
  const html = readFileSync('dist/index.html', 'utf8');
  const inline = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
  const files = [...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => readFileSync(join('dist', m[1]), 'utf8'));
  const size = gzipSync([inline, ...files].join('\n')).length;
  assert.ok(size > 0 && size <= 15 * 1024, `${size} 字节`);
});

test('源文件总量不超过 15 MB', () => {
  const total = source.reduce((n, f) => n + statSync(f).size, 0);
  assert.ok(total < 15 * 1024 * 1024, `${total}`);
});

test('颜色对比度不低于 4.5', () => {
  const css = readFileSync('src/styles/tokens.css', 'utf8');
  const hex = (n) => css.match(new RegExp(`--${n}: (#[0-9a-f]{6})`))[1];
  const lum = (h) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  for (const fg of ['star-100', 'star-300', 'core-gold', 'arm-blue'])
    for (const bg of ['night-900', 'night-800']) {
      const [a, b] = [lum(hex(fg)), lum(hex(bg))].sort((x, y) => y - x);
      const ratio = (a + 0.05) / (b + 0.05);
      assert.ok(ratio >= 4.5, `${fg} / ${bg} = ${ratio.toFixed(2)}`);
    }
});
