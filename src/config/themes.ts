import { site } from './site.ts';

export type ThemeSkin = 'hearth' | 'night';
export type ThemeId = 'astro';
export type SatelliteId = 'agn';
export type CoverKey = 'hub' | ThemeId | SatelliteId;

export interface ThemeDef {
  readonly id: ThemeId;
  /** 规范路径，必须以 `/` 开头并以 `/` 结尾，如 `/astro/` */
  readonly path: `/${string}/`;
  /** 导航与大卡标题，如 `天文` */
  readonly title: string;
  /** 主页主题大卡描述文案 */
  readonly description: string;
  /** 主页主题大卡行动语，如 `进入天文` */
  readonly cta: string;
  /** 账户页入口副文，如 `研究、深空摄影与开源工具` */
  readonly accountNote: string;
  /** 页面主题皮肤 */
  readonly skin: ThemeSkin;
  /** 前端静态图映射键，不直接 import 图片 */
  readonly coverKey: CoverKey;
  /** 主页入口：'sky' 点首屏天空进入（最多一个），'card' 在顶栏与橱窗里列出 */
  readonly entry: 'sky' | 'card';
  /** 设为 false 时自动从主页与账户入口隐藏 */
  readonly enabled: boolean;
}

export interface SatelliteDef {
  readonly id: SatelliteId;
  /** 所属主题：填了就只从那个主题页进入，主页和账户页不再单独列出 */
  readonly parent?: ThemeId;
  readonly path: `/${string}/`;
  readonly title: string;
  readonly description: string;
  readonly cta: string;
  readonly accountNote: string;
  readonly coverKey: CoverKey;
  readonly enabled: boolean;
}

export interface AccountEntry {
  readonly id: 'home' | ThemeId | SatelliteId;
  readonly href: string;
  readonly title: string;
  readonly description: string;
  readonly coverKey: CoverKey;
}

export interface HubHeroVideo {
  /** 可选 WebM 循环视频路径（位于 public/ 或静态资源 URL）；留空则回退 WebGL 风浪着色器 */
  readonly webm?: string;
  /** 可选 MP4 循环视频路径（Safari 兜底） */
  readonly mp4?: string;
}

export interface HubHeroConfig {
  readonly title: string;
  readonly lede: string;
  /** lede 里可以点的词，按出现顺序写；text 必须是 lede 的原文 */
  readonly ledeLinks: readonly { readonly text: string; readonly href: string }[];
  /** 可选循环视频配置；不填或字段全空时默认启用 WebGL 原画内部风浪着色器 */
  readonly video: HubHeroVideo | null;
  readonly toggleLabel: {
    readonly pause: string;
    readonly resume: string;
  };
  readonly footerNote: string;
}

export const HUB_HERO: HubHeroConfig = {
  title: 'BackerMrW',
  lede: site.description,
  ledeLinks: [
    { text: '活动星系核与耀变体', href: '/astro/#research' },
    { text: '拍深空', href: '/astro/#photos' },
    { text: '开源工具', href: '/astro/#projects' },
  ],
  video: null,
  toggleLabel: {
    pause: '暂停动态',
    resume: '恢复动态',
  },
  footerNote: '本站不设追踪',
};

export const THEMES: readonly ThemeDef[] = [
  {
    id: 'astro',
    path: '/astro/',
    title: '天文',
    description: '活动星系核与 TeV 耀变体的光变和偏振；自己拍的深空摄影；开源工具。',
    cta: '进入天文专题总览',
    accountNote: '研究、深空摄影与开源工具',
    skin: 'night',
    coverKey: 'astro',
    entry: 'sky',
    enabled: true,
  },
];

export const SATELLITES: readonly SatelliteDef[] = [
  {
    id: 'agn',
    parent: 'astro',
    path: '/agn/',
    title: '活动星系核示意',
    description: '拖动视角，查看吸积盘、尘埃环与喷流。',
    cta: '打开示意',
    accountNote: '拖动视角，查看吸积盘、尘埃环与喷流',
    coverKey: 'agn',
    enabled: true,
  },
];

export function activeThemes(): readonly ThemeDef[] {
  return THEMES.filter((item) => item.enabled);
}

/** 点首屏天空进入的主题 */
export function skyTheme(): ThemeDef | undefined {
  return activeThemes().find((item) => item.entry === 'sky');
}

/** 在顶栏与主页橱窗里单独列出的主题 */
export function cardThemes(): readonly ThemeDef[] {
  return activeThemes().filter((item) => item !== skyTheme());
}

export function activeSatellites(): readonly SatelliteDef[] {
  return SATELLITES.filter((item) => item.enabled);
}

/** 不属于任何主题、需要在主页和账户页单独列出的示意 */
export function standaloneSatellites(): readonly SatelliteDef[] {
  return activeSatellites().filter((item) => !item.parent);
}

export function accountEntries(): readonly AccountEntry[] {
  return [
    { id: 'home', href: '/', title: '主页', description: '草地首页，天空随时间变化', coverKey: 'hub' },
    ...[...activeThemes(), ...standaloneSatellites()].map(({ id, path, title, accountNote, coverKey }) => ({
      id, href: path, title, description: accountNote, coverKey,
    })),
  ];
}

export function isGatedPath(pathname: string): boolean {
  // 先排除歧义路径，避免公开前缀掩盖编码或点段。
  if (/[%\\\x00-\x1f\x7f]|\/\/|\/\.{1,2}(\/|$)/.test(pathname)) return true;
  return !(
    pathname.startsWith('/_astro/') ||
    pathname === '/favicon.svg' ||
    pathname === '/og.jpg' ||
    pathname === '/robots.txt' ||
    /^\/(auth|account|admin|api)(\/|$)/.test(pathname)
  );
}
