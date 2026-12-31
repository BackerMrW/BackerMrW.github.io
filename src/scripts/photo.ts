import type { CollectionEntry } from 'astro:content';
import { formatExposure } from './format';

/** 照片大图链接的属性：直接指向导入的高清成片（零二次压缩），浮层脚本按 data-* 打开，无脚本时直达原图 */
export async function photoLink({ code, name, image, alt, exposureSeconds }: CollectionEntry<'photos'>['data']) {
  const exposure = `总曝光 ${formatExposure(exposureSeconds)}`;
  const label = `${code} ${name}，${exposure}`;
  return {
    exposure,
    attrs: { href: image.src, 'data-photo': label, 'data-alt': alt, 'data-ratio': image.width / image.height, 'aria-label': `查看大图：${label}` },
  };
}
