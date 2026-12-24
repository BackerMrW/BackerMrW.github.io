export type Method = 'GET' | 'POST';
export type Access = 'public' | 'guest' | 'member' | 'admin';
export type RouteId =
  | 'home' | 'agn' | 'notFound'
  | 'login' | 'register' | 'verify' | 'forgot' | 'reset' | 'logout'
  | 'account' | 'admin' | 'apiHealth' | 'apiTestMailbox';

export interface RouteDef {
  id: RouteId;
  path: string;
  methods: readonly Method[];
  prerender: boolean;
  access: Access;
  referrerPolicy: 'same-origin' | 'no-referrer' | null;
}

export const PATHS = {
  home: '/',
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

export const DEFAULT_AFTER_LOGIN = '/account' as const;

export const ROUTES: Readonly<Record<RouteId, RouteDef>> = {
  home: { id: 'home', path: '/', methods: ['GET'], prerender: true, access: 'public', referrerPolicy: null },
  agn: { id: 'agn', path: '/agn/', methods: ['GET'], prerender: true, access: 'public', referrerPolicy: null },
  notFound: { id: 'notFound', path: '/404', methods: ['GET'], prerender: true, access: 'public', referrerPolicy: null },
  login: { id: 'login', path: '/auth/login', methods: ['GET', 'POST'], prerender: false, access: 'guest', referrerPolicy: 'same-origin' },
  register: { id: 'register', path: '/auth/register', methods: ['GET', 'POST'], prerender: false, access: 'guest', referrerPolicy: 'same-origin' },
  verify: { id: 'verify', path: '/auth/verify', methods: ['GET', 'POST'], prerender: false, access: 'public', referrerPolicy: 'no-referrer' },
  forgot: { id: 'forgot', path: '/auth/forgot', methods: ['GET', 'POST'], prerender: false, access: 'guest', referrerPolicy: 'same-origin' },
  reset: { id: 'reset', path: '/auth/reset', methods: ['GET', 'POST'], prerender: false, access: 'public', referrerPolicy: 'no-referrer' },
  logout: { id: 'logout', path: '/auth/logout', methods: ['POST'], prerender: false, access: 'public', referrerPolicy: 'same-origin' },
  account: { id: 'account', path: '/account', methods: ['GET', 'POST'], prerender: false, access: 'member', referrerPolicy: 'same-origin' },
  admin: { id: 'admin', path: '/admin', methods: ['GET'], prerender: false, access: 'admin', referrerPolicy: 'same-origin' },
  apiHealth: { id: 'apiHealth', path: '/api/health', methods: ['GET'], prerender: false, access: 'public', referrerPolicy: 'same-origin' },
  apiTestMailbox: { id: 'apiTestMailbox', path: '/api/test/mailbox', methods: ['GET', 'POST'], prerender: false, access: 'public', referrerPolicy: 'same-origin' },
};

export function matchRoute(pathname: string): RouteDef | null {
  const norm = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  for (const r of Object.values(ROUTES)) {
    const target = r.path.length > 1 && r.path.endsWith('/') ? r.path.slice(0, -1) : r.path;
    if (norm === target) return r;
  }
  return null;
}

export function safeNext(_raw: unknown): string | null {
  return null;
}

export function withNext(path: string, next: string | null): string {
  if (!next) return path;
  const sep = path.includes('?') ? '&' : '?';
  return `${path}${sep}next=${encodeURIComponent(next)}`;
}
