// 把依巴谷星表（ESA 1997，VizieR I/239/hip_main）压成首页夜空用的两个小数据包
// 数据：https://vizier.cfa.harvard.edu/viz-bin/asu-tsv?-source=I/239/hip_main&-out=HIP,RAICRS,DEICRS,Vmag,B-V&Vmag=<8&-out.max=60000
// 用法：node scripts/build-star-catalog.mjs <下载的 tsv>
import { readFileSync, writeFileSync } from 'node:fs';

const [, , input] = process.argv;
if (!input) {
  console.error('Usage: node scripts/build-star-catalog.mjs <hip.tsv>');
  process.exit(1);
}
const BRIGHT_MAG = 5.5; // 逐帧画、会闪的亮星
const MAX_MAG = 7.5; // 极好的夜空里肉眼的极限；这些只点进银河那张图

const stars = [];
for (const line of readFileSync(input, 'latin1').split(/\r?\n/)) {
  const [hip, ra, dec, mag, bv] = line.split('\t').map((v) => v.trim());
  if (!/^\d+$/.test(hip) || !ra || !dec || !mag || !(Number(mag) < MAX_MAG)) continue;
  stars.push({ ra: Number(ra), dec: Number(dec), mag: Number(mag), bv: Number(bv || 0.6) });
}
stars.sort((a, b) => a.mag - b.mag);

const q = (v, max) => Math.max(0, Math.min(max, Math.round(v)));
const col = ({ ra }) => Math.round((ra / 360) * 4096) % 4096;
const row = ({ dec }) => q(((dec + 90) / 180) * 2047, 2047);
const tint = ({ bv }) => q(((bv + 0.3) / 2) * 7, 7);

// 亮星每颗 32 位：赤经 12 位（0.088°）、赤纬 11 位（0.088°）、星等 6 位（0.13）、色指数 3 位，按亮度排序
const packBright = (list) => {
  const bytes = Buffer.alloc(list.length * 4);
  list.forEach((s, i) => bytes.writeUInt32BE(col(s) * 2 ** 20 + row(s) * 2 ** 9 + q(((s.mag + 1.5) / 8.2) * 63, 63) * 8 + tint(s), i * 4));
  return bytes;
};
// 暗星按位置排序只存间隔（变长整数），再加一字节：星等 5 位（5.5 起，0.065 一档）、色指数 3 位
const packFaint = (list) => {
  const bytes = [];
  let last = 0;
  for (const [key, s] of list.map((s) => [row(s) * 4096 + col(s), s]).sort((a, b) => a[0] - b[0])) {
    let gap = key - last;
    last = key;
    for (; gap > 127; gap >>= 7) bytes.push((gap & 127) | 128);
    bytes.push(gap, q(((s.mag - BRIGHT_MAG) / 2) * 31, 31) * 8 + tint(s));
  }
  return Buffer.from(bytes);
};
const write = (file, list, range, bytes) => {
  writeFileSync(file,
    `// 由 scripts/build-star-catalog.mjs 生成，勿手改。依巴谷星表（ESA 1997），${range}，共 ${list.length} 颗。\n` +
    `export const STAR_COUNT = ${list.length};\nexport const STAR_DATA =\n  '${bytes.toString('base64')}';\n`);
  console.log(`${file}: ${list.length} stars, ${bytes.length} bytes`);
};
const bright = stars.filter((s) => s.mag < BRIGHT_MAG), faint = stars.filter((s) => s.mag >= BRIGHT_MAG);
write('src/config/star-catalog.ts', bright, `V < ${BRIGHT_MAG}`, packBright(bright));
write('src/config/star-faint.ts', faint, `${BRIGHT_MAG} ≤ V < ${MAX_MAG}`, packFaint(faint));
