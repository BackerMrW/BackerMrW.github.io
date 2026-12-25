// 构建期封面资源映射（仅供 Astro 页面与组件使用；严禁被 Node 单测直接导入）
import type { ImageMetadata } from 'astro';
import hubCover from '../assets/hub/meadow-hero.webp';
import astroCover from '../assets/app/m31-gate.webp';
import astroEntryCover from '../assets/app/m42-entry.webp';
import agnCover from '../assets/app/agn-entry.webp';
import type { CoverKey } from './themes';

/** 主页主题与次级示意封面 */
export const HUB_COVERS: Record<CoverKey, ImageMetadata> = {
  hub: hubCover,
  astro: astroCover,
  agn: agnCover,
};

/** 账户页入口卡片封面 */
export const ACCOUNT_COVERS: Record<CoverKey, ImageMetadata> = {
  hub: hubCover,
  astro: astroEntryCover,
  agn: agnCover,
};
