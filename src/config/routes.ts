import { THEMES, SATELLITES, type ThemeId, type SatelliteId } from './themes.ts';
import { publishedTopics, topicPath, type TopicSlug } from './astro-topics.ts';

export type Method = 'GET' | 'POST';
export type Access = 'public' | 'guest' | 'member' | 'admin';
//  public：任何人；guest：已登录访问则 303 → safeNext(next) ?? DEFAULT_AFTER_LOGIN
//  member：未登录 303 → /auth/login?next=<当前路径>；admin：非管理员（含未登录）由页面返回 notFound
export type RouteId =
  | 'home'
  | ThemeId
  | SatelliteId
  | `astro:${TopicSlug}`
  | 'notFound'
  | 'login'
  | 'register'
  | 'verify'
  | 'forgot'
  | 'reset'
  | 'logout'
  | 'account'
  | 'admin'
  | 'apiHealth'
  | 'apiTestMailbox';

export interface RouteDef {
  id: RouteId;
  path: string; // 规范路径，不带尾斜杠（根与静态内容目录 除外）
  methods: readonly Method[];
  prerender: boolean;
  access: Access;
  // null＝静态页，由 public/_headers 管。strict-origin 用于 URL 带 token 的页面：只发来源、不发路径；
  // 不能用 no-referrer，浏览器会因此把表单 POST 的 Origin 发成 null，过不了中间件的来源校验
  referrerPolicy: 'same-origin' | 'strict-origin' | null;
}

export const PATHS = {
  home: '/',
  astro: '/astro/',
  agn: '/agn/',
  login: '/auth/login',
  register: '/auth/register',
  verify: '/auth/verify',
  forgot: '/auth/forgot',
  reset: '/auth/reset',
  logout: '/auth/logout',
  account: '/account',
  admin: '/admin',
} as const;
export const DEFAULT_AFTER_LOGIN = PATHS.home;
export const ROUTES: Readonly<Record<RouteId, RouteDef>> = {
  home: {
    id: 'home',
    path: PATHS.home,
    methods: ['GET'],
    prerender: true,
    access: 'member',
    referrerPolicy: null,
  },
  ...Object.fromEntries(
    [...THEMES, ...SATELLITES].map(({ id, path }) => [
      id,
      { id, path, methods: ['GET'], prerender: true, access: 'member', referrerPolicy: null } satisfies RouteDef,
    ]),
  ) as unknown as Record<ThemeId | SatelliteId, RouteDef>,
  ...Object.fromEntries(
    publishedTopics().map(({ slug }): [RouteId, RouteDef] => {
      const id = `astro:${slug}` as const;
      return [id, { id, path: topicPath(slug), methods: ['GET'], prerender: true, access: 'member', referrerPolicy: null }];
    }),
  ) as Record<`astro:${TopicSlug}`, RouteDef>,
  notFound: {
    id: 'notFound',
    path: '/404',
    methods: ['GET'],
    prerender: true,
    access: 'public',
    referrerPolicy: null,
  },
  login: {
    id: 'login',
    path: '/auth/login',
    methods: ['GET', 'POST'],
    prerender: false,
    access: 'guest',
    referrerPolicy: 'same-origin',
  },
  register: {
    id: 'register',
    path: '/auth/register',
    methods: ['GET', 'POST'],
    prerender: false,
    access: 'guest',
    referrerPolicy: 'strict-origin',
  },
  verify: {
    id: 'verify',
    path: '/auth/verify',
    methods: ['GET', 'POST'],
    prerender: false,
    access: 'public',
    referrerPolicy: 'strict-origin',
  },
  forgot: {
    id: 'forgot',
    path: '/auth/forgot',
    methods: ['GET', 'POST'],
    prerender: false,
    access: 'guest',
    referrerPolicy: 'same-origin',
  },
  reset: {
    id: 'reset',
    path: '/auth/reset',
    methods: ['GET', 'POST'],
    prerender: false,
    access: 'public',
    referrerPolicy: 'strict-origin',
  },
  logout: {
    id: 'logout',
    path: '/auth/logout',
    methods: ['POST'],
    prerender: false,
    access: 'public',
    referrerPolicy: 'same-origin',
  },
  account: {
    id: 'account',
    path: '/account',
    methods: ['GET', 'POST'],
    prerender: false,
    access: 'member',
    referrerPolicy: 'same-origin',
  },
  admin: {
    id: 'admin',
    path: '/admin',
    methods: ['GET', 'POST'],
    prerender: false,
    access: 'admin',
    referrerPolicy: 'same-origin',
  },
  apiHealth: {
    id: 'apiHealth',
    path: '/api/health',
    methods: ['GET'],
    prerender: false,
    access: 'public',
    referrerPolicy: 'same-origin',
  },
  apiTestMailbox: {
    id: 'apiTestMailbox',
    path: '/api/test/mailbox',
    methods: ['GET', 'POST'],
    prerender: false,
    access: 'public',
    referrerPolicy: 'same-origin',
  },
};
const strip = (p: string) => p.replace(/\/+$/, '') || '/';
export function matchRoute(pathname: string) {
  return Object.values(ROUTES).find((r) => strip(r.path) === strip(pathname)) ?? null;
}
export function safeNext(raw: unknown): string | null {
  if (
    typeof raw !== 'string' ||
    raw.length > 512 ||
    !raw.startsWith('/') ||
    raw.startsWith('//') ||
    /[\\\x00-\x1f\x7f\s]/u.test(raw)
  )
    return null;
  try {
    if (decodeURIComponent(raw) !== raw) return null;
    const u = new URL(raw, 'https://origin.invalid');
    if (
      u.origin !== 'https://origin.invalid' ||
      u.pathname.startsWith('//') ||
      /^\/(auth|api)(\/|$)/.test(u.pathname)
    )
      return null;
    return u.pathname + u.search + u.hash;
  } catch {
    return null;
  }
}
export function withNext(path: string, next: string | null) {
  return next === null
    ? path
    : path + (path.includes('?') ? '&' : '?') + 'next=' + encodeURIComponent(next);
}
