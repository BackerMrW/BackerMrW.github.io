import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import sharp from 'sharp';
import { TOPIC_SLUGS } from '../src/config/astro-topics.ts';

const VALID_TOPICS = new Set(TOPIC_SLUGS);
const SOURCE_LIMIT_BYTES = 15 * 1024 * 1024;
const IMAGE_EXTS = new Set(['.tif', '.tiff', '.png', '.jpg', '.jpeg', '.webp']);

/** 解析曝光时长：支持纯秒数（9240）或人类格式（2h34m、1h 25m 30s、45m、2.5h） */
export function parseDurationSeconds(input) {
  if (typeof input === 'number') {
    if (Number.isInteger(input) && input > 0) return input;
    throw new Error(`Invalid exposure seconds: ${input}`);
  }
  const s = String(input ?? '').trim();
  if (!s) throw new Error('Exposure is empty');
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    if (n > 0) return n;
    throw new Error(`Exposure must be positive: ${s}`);
  }
  const re = /(\d+(?:\.\d+)?)\s*(hours|hour|hrs|hr|h|小时|minutes|minute|mins|min|m|分钟|分|seconds|second|secs|sec|s|秒)/gi;
  let total = 0;
  let matched = '';
  for (const m of s.matchAll(re)) {
    const val = Number(m[1]);
    const unit = m[2].toLowerCase();
    matched += m[0];
    if (['h', 'hr', 'hrs', 'hour', 'hours', '小时'].includes(unit)) total += val * 3600;
    else if (['m', 'min', 'mins', 'minute', 'minutes', '分', '分钟'].includes(unit)) total += val * 60;
    else total += val;
  }
  const leftover = s.replace(re, '').trim();
  if (!matched || leftover.length > 0 || total <= 0) {
    throw new Error(`Cannot parse exposure duration: "${s}"`);
  }
  return Math.round(total);
}

/** 从天体编号推导默认 slug，例如 "SH2-190" -> "sh2-190"、"NGC 7331" -> "ngc7331" */
export function slugifyCode(code) {
  const slug = String(code ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new Error(`Invalid slug derived from "${code}"`);
  return slug;
}

/** 支持直接传图像文件，或传 astroimg 运行目录（优先选 final_rgb_16bit.tif） */
export function resolveSourceInput(srcPath) {
  const abs = resolve(srcPath);
  if (!existsSync(abs)) throw new Error(`Source not found: ${abs}`);
  const st = statSync(abs);
  if (!st.isDirectory()) {
    if (!IMAGE_EXTS.has(extname(abs).toLowerCase())) {
      throw new Error(`Unsupported image format: ${basename(abs)} (supported: tif/tiff/png/jpg/webp)`);
    }
    return { imagePath: abs, runMeta: null };
  }

  let runMeta = null;
  const runJson = join(abs, 'run.json');
  if (existsSync(runJson)) {
    try {
      runMeta = JSON.parse(readFileSync(runJson, 'utf8'));
    } catch {
      runMeta = null;
    }
  }
  for (const preferred of ['final_rgb_16bit.tif', 'final_rgb_16bit.tiff', 'final_rgb_16bit.png', 'final_rgb_preview.jpg']) {
    const candidate = join(abs, preferred);
    if (existsSync(candidate)) return { imagePath: candidate, runMeta };
  }
  const images = readdirSync(abs)
    .filter((f) => IMAGE_EXTS.has(extname(f).toLowerCase()))
    .map((f) => ({ path: join(abs, f), mtime: statSync(join(abs, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  if (!images.length) throw new Error(`No supported finished image found in directory: ${abs}`);
  return { imagePath: images[0].path, runMeta };
}

function parseFrontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const body = m[1];
  const out = {};
  const field = (k) => body.match(new RegExp(`^${k}:\\s*(.+)$`, 'm'))?.[1]?.trim();
  const unquote = (v) => (v && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) ? v.slice(1, -1) : v);
  if (field('code')) out.code = unquote(field('code'));
  if (field('name')) out.name = unquote(field('name'));
  if (field('exposureSeconds')) out.exposureSeconds = Number(field('exposureSeconds'));
  if (field('image')) out.image = unquote(field('image'));
  if (field('alt')) out.alt = unquote(field('alt'));
  if (field('order')) out.order = Number(field('order'));
  if (field('featured')) out.featured = field('featured') === 'true';
  if (field('hero')) out.hero = field('hero') === 'true';
  const topicsMatch = body.match(/^topics:\s*\r?\n((?:\s*-\s*.+\r?\n?)*)/m);
  if (topicsMatch) {
    out.topics = [...topicsMatch[1].matchAll(/^\s*-\s*(.+)$/gm)].map((x) => unquote(x[1].trim()));
  }
  return out;
}

function yamlScalar(v) {
  const s = String(v);
  if (/[:#"'[\]{},&*?|>!%@`]|^\s|\s$/.test(s)) return JSON.stringify(s);
  return s;
}

function formatPhotoMarkdown(data) {
  const lines = [
    '---',
    `code: ${yamlScalar(data.code)}`,
    `name: ${yamlScalar(data.name)}`,
    `exposureSeconds: ${data.exposureSeconds}`,
    `image: ${data.image}`,
    `alt: ${yamlScalar(data.alt)}`,
    `order: ${data.order}`,
  ];
  if (data.featured) lines.push('featured: true');
  if (data.hero) lines.push('hero: true');
  lines.push('topics:');
  for (const t of data.topics) lines.push(`  - ${t}`);
  lines.push('---', '');
  return lines.join('\n');
}

function walkSize(dir, overrides = new Map()) {
  if (!existsSync(dir)) return 0;
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) total += walkSize(full, overrides);
    else total += overrides.has(full) ? overrides.get(full) : statSync(full).size;
  }
  return total;
}

/** 编码为高清晰度 4:4:4 无元数据 JPEG（保留处理后成片锐度与星云细节，绝不放大原图） */
async function encodeFinishedPlate(inputPath, { maxEdge = 3200, quality = 94 } = {}) {
  const base = sharp(inputPath, { limitInputPixels: false }).autoOrient();
  const srcMeta = await base.metadata();
  if (!srcMeta.width || !srcMeta.height) throw new Error(`Unreadable image dimensions: ${inputPath}`);

  let pipe = base.toColorspace('srgb').removeAlpha();
  if (maxEdge > 0 && Math.max(srcMeta.width, srcMeta.height) > maxEdge) {
    pipe = pipe.resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true, kernel: sharp.kernel.lanczos3 });
  }
  const buffer = await pipe.jpeg({ quality, chromaSubsampling: '4:4:4', mozjpeg: true }).toBuffer();
  const outMeta = await sharp(buffer).metadata();
  if (outMeta.exif || outMeta.xmp || outMeta.iptc) {
    throw new Error('Metadata strip verification failed: EXIF/XMP/IPTC still present');
  }
  return {
    buffer,
    srcSize: `${srcMeta.width}x${srcMeta.height}`,
    outSize: `${outMeta.width}x${outMeta.height}`,
    width: outMeta.width,
    height: outMeta.height,
    bytes: buffer.length,
  };
}

async function makeBlurDataUri(buffer) {
  const tiny = await sharp(buffer).resize({ width: 28 }).blur(1.2).webp({ quality: 58 }).toBuffer();
  const meta = await sharp(tiny).metadata();
  if (meta.exif || meta.xmp || meta.iptc) throw new Error('Blur placeholder unexpectedly contains metadata');
  return `data:image/webp;base64,${tiny.toString('base64')}`;
}

/** 生成派生封面/竖版裁切（登录页侧图、入口卡片、OG 分享图等），强制去元数据 */
async function encodeCoverDerivative(inputPath, { width, height, format = 'webp', quality = 86 }) {
  const pipe = sharp(inputPath, { limitInputPixels: false })
    .autoOrient()
    .toColorspace('srgb')
    .removeAlpha()
    .resize({ width, height, fit: 'cover', position: 'centre', kernel: sharp.kernel.lanczos3 });
  const buffer =
    format === 'jpeg'
      ? await pipe.jpeg({ quality, chromaSubsampling: '4:4:4', mozjpeg: true }).toBuffer()
      : await pipe.webp({ quality, effort: 6 }).toBuffer();
  const meta = await sharp(buffer).metadata();
  if (meta.exif || meta.xmp || meta.iptc) {
    throw new Error(`Derived ${format} unexpectedly contains metadata`);
  }
  return { buffer, width: meta.width, height: meta.height, bytes: buffer.length };
}

export async function importAstroPhoto(opts) {
  const root = resolve(opts.root ?? '.');
  const maxEdge = opts.maxEdge ?? 3200;
  const quality = opts.quality ?? 94;
  const dryRun = Boolean(opts.dryRun);

  const { imagePath, runMeta } = resolveSourceInput(opts.src);
  const slug = opts.slug ? slugifyCode(opts.slug) : opts.code ? slugifyCode(opts.code) : '';
  if (!slug) throw new Error('Missing --slug or --code');

  const photosDir = join(root, 'src', 'assets', 'photos');
  const contentDir = join(root, 'src', 'content', 'photos');
  const mdPath = join(contentDir, `${slug}.md`);
  const jpgPath = join(photosDir, `${slug}.jpg`);
  const isUpdate = existsSync(mdPath);
  const existing = isUpdate ? parseFrontmatter(readFileSync(mdPath, 'utf8')) : {};

  // 计算下一个可用 order
  let maxOrder = 0;
  if (existsSync(contentDir)) {
    for (const f of readdirSync(contentDir).filter((x) => x.endsWith('.md'))) {
      const fm = parseFrontmatter(readFileSync(join(contentDir, f), 'utf8'));
      if (Number.isFinite(fm.order) && fm.order > maxOrder) maxOrder = fm.order;
    }
  }

  const code = opts.code ?? existing.code;
  const name = opts.name ?? existing.name;
  // A new source may have different contributing frames. Never silently inherit an old image's exposure.
  if (opts.exposure === undefined) {
    throw new Error(`Missing --exposure for photo "${slug}"; provide the verified total exposure even for updates`);
  }
  const exposureSeconds = parseDurationSeconds(opts.exposure);
  const alt = opts.alt ?? existing.alt;
  if (!code) throw new Error(`Missing --code for new photo "${slug}"`);
  if (!name) throw new Error(`Missing --name for new photo "${slug}"`);
  if (!Number.isInteger(exposureSeconds) || exposureSeconds <= 0) {
    throw new Error(`Missing valid --exposure for photo "${slug}"`);
  }
  if (!alt) throw new Error(`Missing --alt description for new photo "${slug}"`);

  let topics;
  if (opts.topics !== undefined) {
    topics = (Array.isArray(opts.topics) ? opts.topics : String(opts.topics).split(','))
      .map((s) => s.trim())
      .filter(Boolean);
  } else if (existing.topics?.length) {
    topics = existing.topics;
  } else {
    topics = VALID_TOPICS.has(slug) ? [slug, 'deep-sky'] : ['deep-sky'];
  }
  if (!topics.length) throw new Error('topics cannot be empty');
  const badTopics = topics.filter((t) => !VALID_TOPICS.has(t));
  if (badTopics.length) throw new Error(`Unknown topic slug(s): ${badTopics.join(', ')} (valid: ${TOPIC_SLUGS.join(', ')})`);

  const order = opts.order !== undefined ? Number(opts.order) : existing.order ?? maxOrder + 1;
  if (!Number.isFinite(order)) throw new Error(`Invalid --order: ${opts.order}`);
  const featured = opts.featured !== undefined ? Boolean(opts.featured) : Boolean(existing.featured);
  const hero = existing.hero === true;

  const encoded = await encodeFinishedPlate(imagePath, { maxEdge, quality });
  const mdText = formatPhotoMarkdown({
    code,
    name,
    exposureSeconds,
    image: `../../assets/photos/${slug}.jpg`,
    alt,
    order,
    featured,
    hero,
    topics,
  });

  const plannedWrites = new Map([
    [resolve(jpgPath), encoded.buffer],
    [resolve(mdPath), Buffer.from(mdText, 'utf8')],
  ]);
  const updatedFiles = [`src/assets/photos/${slug}.jpg`, `src/content/photos/${slug}.md`];

  // 同步 M42 模糊底图与账户页入口卡片封面
  const visualsPath = join(root, 'src', 'config', 'topic-visuals.ts');
  if (slug === 'm42') {
    if (existsSync(visualsPath)) {
      const blur = await makeBlurDataUri(encoded.buffer);
      const prev = readFileSync(visualsPath, 'utf8');
      const re = /(const M42_BLUR =\r?\n\s*)'data:image\/webp;base64,[^']+';/;
      if (!re.test(prev)) throw new Error('Failed to locate M42_BLUR in src/config/topic-visuals.ts');
      const next = prev.replace(re, `$1'${blur}';`);
      plannedWrites.set(resolve(visualsPath), Buffer.from(next, 'utf8'));
      updatedFiles.push('src/config/topic-visuals.ts');
    }
    const m42EntryPath = join(root, 'src', 'assets', 'app', 'm42-entry.webp');
    if (existsSync(m42EntryPath)) {
      const entry = await encodeCoverDerivative(imagePath, { width: 760, height: 570, format: 'webp', quality: 86 });
      plannedWrites.set(resolve(m42EntryPath), entry.buffer);
      updatedFiles.push('src/assets/app/m42-entry.webp');
    }
  }

  // 同步 M31 宽/竖图、模糊底图、登录/注册侧图与 OG 分享图
  const m31PicPath = join(root, 'src', 'components', 'M31Picture.astro');
  let portraitEncoded = null;
  if (slug === 'm31') {
    const portraitOut = join(photosDir, 'm31-portrait.jpg');
    const portraitSource = opts.portrait ? resolveSourceInput(opts.portrait).imagePath : null;
    if (portraitSource) {
      portraitEncoded = await encodeFinishedPlate(portraitSource, { maxEdge: Math.min(maxEdge || 2400, 2400), quality });
      plannedWrites.set(resolve(portraitOut), portraitEncoded.buffer);
      updatedFiles.push('src/assets/photos/m31-portrait.jpg');
    } else if (existsSync(portraitOut)) {
      // 未显式指定竖版图时，从全分辨率源图居中裁切 1122×1604 竖版，保证手机首屏与宽图同步更新
      portraitEncoded = await encodeCoverDerivative(imagePath, { width: 1122, height: 1604, format: 'jpeg', quality });
      plannedWrites.set(resolve(portraitOut), portraitEncoded.buffer);
      updatedFiles.push('src/assets/photos/m31-portrait.jpg');
    }

    if (existsSync(m31PicPath)) {
      let picText = readFileSync(m31PicPath, 'utf8');
      const blurWide = await makeBlurDataUri(encoded.buffer);
      const wideRe = /(const blurWide = )'data:image\/webp;base64,[^']+';/;
      if (!wideRe.test(picText)) throw new Error('Failed to locate blurWide in src/components/M31Picture.astro');
      picText = picText.replace(wideRe, `$1'${blurWide}';`);
      if (portraitEncoded) {
        const blurTall = await makeBlurDataUri(portraitEncoded.buffer);
        const tallRe = /(const blurTall = )'data:image\/webp;base64,[^']+';/;
        if (!tallRe.test(picText)) throw new Error('Failed to locate blurTall in src/components/M31Picture.astro');
        picText = picText.replace(tallRe, `$1'${blurTall}';`);
      }
      plannedWrites.set(resolve(m31PicPath), Buffer.from(picText, 'utf8'));
      updatedFiles.push('src/components/M31Picture.astro');
    }

    const m31GatePath = join(root, 'src', 'assets', 'app', 'm31-gate.webp');
    if (existsSync(m31GatePath)) {
      const gate = await encodeCoverDerivative(portraitSource ?? imagePath, { width: 920, height: 1315, format: 'webp', quality: 86 });
      plannedWrites.set(resolve(m31GatePath), gate.buffer);
      updatedFiles.push('src/assets/app/m31-gate.webp');
    }

    const ogPath = join(root, 'public', 'og.jpg');
    if (existsSync(ogPath)) {
      const og = await encodeCoverDerivative(imagePath, { width: 1200, height: 630, format: 'jpeg', quality: 88 });
      plannedWrites.set(resolve(ogPath), og.buffer);
      updatedFiles.push('public/og.jpg');
    }
  }

  // 校验 src + public 总大小不超过 15 MB（与 dist.test.mjs 同口径）
  const overrides = new Map([...plannedWrites.entries()].map(([p, buf]) => [p, buf.length]));
  let newFilesExtra = 0;
  for (const [p, len] of overrides) {
    if (!existsSync(p)) newFilesExtra += len;
  }
  const projectedTotal = walkSize(join(root, 'src'), overrides) + walkSize(join(root, 'public'), overrides) + newFilesExtra;
  if (projectedTotal >= SOURCE_LIMIT_BYTES) {
    throw new Error(
      `Source budget exceeded: ${(projectedTotal / 1024 / 1024).toFixed(2)} MB >= 15.00 MB limit (try lowering --max-edge or --quality)`,
    );
  }

  if (!dryRun) {
    await mkdir(photosDir, { recursive: true });
    await mkdir(contentDir, { recursive: true });
    for (const [p, buf] of plannedWrites) {
      await writeFile(p, buf);
    }
  }

  return {
    mode: isUpdate ? 'update' : 'create',
    dryRun,
    slug,
    code,
    name,
    exposureSeconds,
    topics,
    order,
    sourceImage: imagePath,
    runMetaSource: runMeta?.source ?? null,
    srcSize: encoded.srcSize,
    outSize: encoded.outSize,
    photoKB: Number((encoded.bytes / 1024).toFixed(1)),
    portraitKB: portraitEncoded ? Number((portraitEncoded.bytes / 1024).toFixed(1)) : null,
    metadataClean: true,
    repoSourceMB: Number((projectedTotal / 1024 / 1024).toFixed(2)),
    repoBudgetMB: 15,
    updatedFiles,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const { values } = parseArgs({
    options: {
      src: { type: 'string' },
      slug: { type: 'string' },
      code: { type: 'string' },
      name: { type: 'string' },
      exposure: { type: 'string' },
      alt: { type: 'string' },
      topics: { type: 'string' },
      order: { type: 'string' },
      featured: { type: 'boolean' },
      'no-featured': { type: 'boolean' },
      portrait: { type: 'string' },
      'max-edge': { type: 'string' },
      quality: { type: 'string' },
      root: { type: 'string' },
      'dry-run': { type: 'boolean' },
      json: { type: 'boolean' },
    },
  });

  if (!values.src) {
    console.error(
      'Usage: node scripts/import-astro-photo.mjs --src <file|astroimgRunDir> [--slug <slug>] [--code <M42>] [--name <名称>] --exposure <9240|2h34m> [--alt <图注>] [--topics <csv>] [--order <n>] [--max-edge 3200] [--quality 94] [--portrait <file>] [--dry-run] [--json]',
    );
    process.exit(1);
  }

  const featured = values.featured ? true : values['no-featured'] ? false : undefined;
  const maxEdge = values['max-edge'] !== undefined ? Number(values['max-edge']) : 3200;
  const quality = values.quality !== undefined ? Number(values.quality) : 94;

  try {
    const result = await importAstroPhoto({
      src: values.src,
      slug: values.slug,
      code: values.code,
      name: values.name,
      exposure: values.exposure,
      alt: values.alt,
      topics: values.topics,
      order: values.order,
      featured,
      portrait: values.portrait,
      maxEdge,
      quality,
      root: values.root,
      dryRun: values['dry-run'],
    });
    if (values.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(
        `[${result.dryRun ? 'DRY-RUN ' : ''}${result.mode.toUpperCase()}] ${result.code} ${result.name} (${result.slug})`,
      );
      console.log(`  Source : ${result.sourceImage} (${result.srcSize})`);
      console.log(`  Output : ${result.outSize}, ${result.photoKB} KB, 4:4:4 JPEG, metadata clean`);
      console.log(`  Budget : ${result.repoSourceMB} MB / ${result.repoBudgetMB} MB`);
      console.log(`  Files  : ${result.updatedFiles.join(', ')}`);
    }
  } catch (err) {
    console.error(`Import failed: ${err.message}`);
    process.exit(1);
  }
}
