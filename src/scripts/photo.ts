import { getImage } from 'astro:assets';
import type { CollectionEntry } from 'astro:content';
import { formatExposure } from './format';

/** 照片大图链接的属性：浮层脚本按 data-* 打开，没有脚本时直接打开图片 */
export async function photoLink({ code, name, image, alt, exposureSeconds }: CollectionEntry<'photos'>['data']) {
  const exposure = `总曝光 ${formatExposure(exposureSeconds)}`;
  const full = await getImage({ src: image, format: 'webp', width: 2000, quality: 66 });
  const label = `${code} ${name}，${exposure}`;
  return {
    exposure,
    attrs: { href: full.src, 'data-photo': label, 'data-alt': alt, 'data-ratio': image.width / image.height, 'aria-label': `查看大图：${label}` },
  };
}
