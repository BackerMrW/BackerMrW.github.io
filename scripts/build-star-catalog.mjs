// 把 Yale Bright Star Catalogue 第 5 版（bsc5.dat，已解压）压成首页夜空用的小数据包
// 数据：Hoffleit & Warren 1991，http://tdc-www.harvard.edu/catalogs/bsc5.html
// 用法：node scripts/build-star-catalog.mjs <bsc5.dat>
import { readFileSync, writeFileSync } from 'node:fs';

const [, , input] = process.argv;
if (!input) {
  console.error('Usage: node scripts/build-star-catalog.mjs <bsc5.dat>');
  process.exit(1);
}
const MAX_MAG = 5;
const MIN_DEC = -50; // 场景纬度 39°，更南的星升不起来

const stars = [];
for (const line of readFileSync(input, 'latin1').split(/\r?\n/)) {
  const cut = (from, to) => line.slice(from - 1, to).trim();
  const mag = Number(cut(103, 107) || NaN);
  if (!cut(76, 77) || !(mag < MAX_MAG)) continue;
  const ra = (Number(cut(76, 77)) + Number(cut(78, 79)) / 60 + Number(cut(80, 83)) / 3600) * 15;
  const dec = (cut(84, 84) === '-' ? -1 : 1) * (Number(cut(85, 86)) + Number(cut(87, 88)) / 60 + Number(cut(89, 90)) / 3600);
  if (dec < MIN_DEC) continue;
  stars.push({ ra, dec, mag, bv: Number(cut(110, 114) || 0.6) });
}
stars.sort((a, b) => a.mag - b.mag);

// 每颗 32 位：赤经 12 位（0.088°）、赤纬 11 位（0.068°）、星等 6 位（0.11）、色指数 3 位
const bytes = new Uint8Array(stars.length * 4);
stars.forEach(({ ra, dec, mag, bv }, i) => {
  const q = (v, max) => Math.max(0, Math.min(max, Math.round(v)));
  const packed = ((Math.round((ra / 360) * 4096) % 4096) * 2 ** 20)
    + q(((dec + 50) / 140) * 2047, 2047) * 2 ** 9
    + q(((mag + 1.5) / 6.5) * 63, 63) * 2 ** 3
    + q(((bv + 0.3) / 2) * 7, 7);
  new DataView(bytes.buffer).setUint32(i * 4, packed);
});
writeFileSync('src/config/star-catalog.ts',
  `// 由 scripts/build-star-catalog.mjs 生成，勿手改。Yale Bright Star Catalogue 第 5 版，V < ${MAX_MAG}、赤纬 > ${MIN_DEC}°，共 ${stars.length} 颗，按亮度排序。\n` +
  `export const STAR_COUNT = ${stars.length};\nexport const STAR_DATA =\n  '${Buffer.from(bytes).toString('base64')}';\n`);
console.log(`${stars.length} stars, ${bytes.length} bytes`);
