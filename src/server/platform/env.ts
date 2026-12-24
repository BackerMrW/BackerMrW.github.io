import { env, waitUntil } from 'cloudflare:workers';
export type MailerKind = 'console' | 'memory' | 'resend';
export interface AppEnv {
  DB: D1Database;
  ASSETS: Fetcher;
  SITE_ORIGIN: string;
  MAILER: MailerKind;
  MAIL_FROM: string; // 发件地址，仅 resend 必填
  RESEND_API_KEY: string; // 仅 resend 必填
  BETTER_AUTH_SECRET: string; // ≥ 32 字符
  CSRF_SECRET: string; // ≥ 32 字符
  IP_SALT: string; // ≥ 32 字符
  EMAIL_SALT: string; // ≥ 32 字符
  TEST_HOOKS: '0' | '1'; // 缺省视为 '0'
  REGISTRATION: 'invite' | 'open'; // 缺省视为 'invite'
}
export class ConfigError extends Error {}

export function isHttpsOrigin(origin: string) {
  return new URL(origin).protocol === 'https:';
}
export function isProductionOrigin(origin: string) {
  return isHttpsOrigin(origin) && !['localhost', '127.0.0.1'].includes(new URL(origin).hostname);
}
export function runInBackground(task: Promise<unknown>) {
  waitUntil(task);
}
export function getEnv(): AppEnv {
  const e = env as unknown as AppEnv;
  const origin = e.SITE_ORIGIN;
  if (!URL.canParse(origin) || new URL(origin).origin !== origin || !/^https?:/.test(origin))
    throw new ConfigError('SITE_ORIGIN');
  if (!e.DB) throw new ConfigError('DB');
  if (!e.ASSETS) throw new ConfigError('ASSETS');
  for (const key of ['BETTER_AUTH_SECRET', 'CSRF_SECRET', 'IP_SALT', 'EMAIL_SALT'] as const)
    if (typeof e[key] !== 'string' || e[key].length < 32) throw new ConfigError(key);
  const hooks = e.TEST_HOOKS ?? '0';
  if (!['0', '1'].includes(hooks) || (isProductionOrigin(origin) && hooks !== '0'))
    throw new ConfigError('TEST_HOOKS');
  if (
    !['memory', 'console', 'resend'].includes(e.MAILER) ||
    (isProductionOrigin(origin) && e.MAILER !== 'resend') ||
    (e.MAILER === 'memory' && hooks !== '1')
  )
    throw new ConfigError('MAILER');
  if (e.MAILER === 'resend')
    for (const key of ['MAIL_FROM', 'RESEND_API_KEY'] as const)
      if (!e[key]?.trim()) throw new ConfigError(key);
  const registration = e.REGISTRATION ?? 'invite';
  if (!['invite', 'open'].includes(registration)) throw new ConfigError('REGISTRATION');
  return { ...e, TEST_HOOKS: hooks, REGISTRATION: registration };
}
