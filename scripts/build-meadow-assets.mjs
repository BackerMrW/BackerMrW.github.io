import { existsSync } from 'node:fs';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import sharp from 'sharp';
import { MEADOW_ASSET_BUDGETS, WINTER_ASSET_BUDGETS } from '../src/config/meadow-scene.ts';

const { values: { src, out, season, only, 'check-only': checkOnly } } = parseArgs({
  options: {
    src: { type: 'string' },
    out: { type: 'string', default: 'src/assets/hub' },
    season: { type: 'string', default: 'meadow' },
    only: { type: 'string' },
    'check-only': { type: 'boolean' },
  },
});
if (season !== 'meadow' && season !== 'winter') {
  console.error('Invalid --season, expected meadow or winter');
  process.exit(1);
}
const budgets = season === 'winter' ? WINTER_ASSET_BUDGETS : MEADOW_ASSET_BUDGETS;
const allKeys = Object.keys(budgets);
let selectedKeys = allKeys;
if (only !== undefined) {
  const parts = only.split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) {
    console.error(`Invalid --only: empty value. Available keys: ${allKeys.join(', ')}`);
    process.exit(1);
  }
  const unknown = parts.filter((k) => !allKeys.includes(k));
  if (unknown.length > 0) {
    console.error(`Unknown --only key(s): ${unknown.join(', ')}. Available keys: ${allKeys.join(', ')}`);
    process.exit(1);
  }
  const set = new Set(parts);
  if (set.has('posterMobile') && !set.has('posterDesktop')) {
    console.error(`Invalid --only: posterMobile requires posterDesktop. Available keys: ${allKeys.join(', ')}`);
    process.exit(1);
  }
  selectedKeys = allKeys.filter((k) => set.has(k));
}
if (!checkOnly && !src) {
  console.error('Usage: node scripts/build-meadow-assets.mjs (--src <sourceDir> | --check-only) [--out <outDir>] [--season meadow|winter] [--only <key,key>]');
  process.exit(1);
}

const EXACT_SIZE_KEYS = new Set(['catSummer', 'catWinter']);

function source(name) {
  for (const extension of ['png', 'webp', 'jpg']) {
    const path = join(src, name + '.' + extension);
    if (existsSync(path)) return path;
  }
  throw new Error('Missing source: ' + name);
}

async function encode(input, rule, exactSize = false) {
  const base = sharp(input).autoOrient();
  if (exactSize) {
    const meta = await base.metadata();
    if (meta.width !== rule.width || meta.height !== rule.height) {
      throw new Error(`Exact size mismatch: got ${meta.width}x${meta.height}, expected ${rule.width}x${rule.height}`);
    }
  }
  const image = exactSize ? base : base.resize(rule.width, rule.height, { fit: 'fill' });
  if (!rule.alpha) image.removeAlpha();
  let data;
  for (const quality of [82, 78, 74, 70, 66, 62]) {
    data = await image.webp({ quality, alphaQuality: 85 }).toBuffer();
    if (data.length <= rule.maxBytes) break;
  }
  return data;
}

async function inspect(input, rule) {
  const meta = await sharp(input).metadata();
  const bytes = Buffer.isBuffer(input) ? input.length : (await stat(input)).size;
  const clean = !meta.exif && !meta.xmp && !meta.iptc;
  const pass = clean && meta.format === 'webp' && meta.hasAlpha === rule.alpha &&
    meta.width === rule.width && meta.height === rule.height && bytes <= rule.maxBytes;
  return {
    size: meta.width + '×' + meta.height, format: meta.format, alpha: meta.hasAlpha,
    bytes, KB: (bytes / 1024).toFixed(2), metadata: clean ? 'clean' : 'present', result: pass ? 'PASS' : 'FAIL',
  };
}

const rows = [];
const sources = season === 'winter'
  ? {
      posterDesktop: 'winter-hero',
      midgroundDesktop: 'winter-midground',
      midgroundMobile: 'winter-midground',
      cat: 'winter-cat',
      catWinter: 'cat-winter-sheet',
    }
  : {
      posterDesktop: 'poster',
      midgroundDesktop: 'midground',
      midgroundMobile: 'midground',
      clouds: 'clouds',
      floraAtlas: 'flora-atlas',
      catSummer: 'cat-summer-sheet',
    };
const pending = new Map();
let poster;
for (const key of selectedKeys) {
  const rule = budgets[key];
  const path = join(out, rule.filename);
  const row = { file: rule.filename, maxKB: rule.maxBytes / 1024 };
  rows.push(row);
  try {
    // The 780w poster is only a sample. Astro creates the actual responsive file.
    const sample = key === 'posterMobile';
    if (sample && !poster) throw new Error('Desktop poster unavailable');
    const input = sample
      ? await encode(poster, rule)
      : checkOnly
        ? path
        : await encode(source(sources[key]), rule, EXACT_SIZE_KEYS.has(key));
    Object.assign(row, await inspect(input, rule));
    if (key === 'posterDesktop') poster = input;
    if (!sample && !checkOnly) pending.set(path, { input, rule, row });
  } catch (error) {
    Object.assign(row, { result: 'FAIL', error: error.message });
  }
}

const passed = () => rows.every(row => row.result === 'PASS');
if (!checkOnly && passed()) {
  await mkdir(out, { recursive: true });
  for (const [path, { input, rule, row }] of pending) {
    try {
      await writeFile(path, input);
      Object.assign(row, await inspect(path, rule));
    } catch (error) {
      Object.assign(row, { result: 'FAIL', error: error.message });
    }
  }
}
console.table(rows);
if (!passed()) process.exitCode = 1;
