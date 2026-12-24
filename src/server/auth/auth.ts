import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { drizzle } from 'drizzle-orm/d1';
import * as schema from '../db/schema.ts';
import { isHttpsOrigin, type AppEnv } from '../platform/env.ts';
import { hashPassword, verifyPassword } from './password.ts';
export function createAuth(env: AppEnv) {
  const db = drizzle(env.DB, { schema });
  return betterAuth({
    baseURL: env.SITE_ORIGIN,
    basePath: '/api/auth', // 不挂载 HTTP 路由，只用 auth.api.* 服务端调用
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [env.SITE_ORIGIN],
    database: drizzleAdapter(db, { provider: 'sqlite', schema, usePlural: true }),
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      autoSignIn: false,
      minPasswordLength: 12,
      maxPasswordLength: 256, // 本项目按码点 ≤128 校验，UTF-16 长度可能到 256，以本项目校验为准
      password: {
        hash: hashPassword,
        verify: ({ hash, password }) => verifyPassword(hash, password),
      },
    },
    emailVerification: { sendOnSignUp: false, sendOnSignIn: false }, // 验证邮件由本项目自管
    user: { additionalFields: { role: { type: 'string', defaultValue: 'member', input: false } } },
    session: {
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: false },
    },
    verification: { storeIdentifier: 'hashed' },
    rateLimit: { enabled: false }, // 限流由本项目 rate_limits 表实现
    advanced: {
      cookiePrefix: 'bmw',
      useSecureCookies: isHttpsOrigin(env.SITE_ORIGIN),
      ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] },
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', path: '/' },
    },
    databaseHooks: {
      session: {
        create: { before: async (s) => ({ data: { ...s, ipAddress: null, userAgent: null } }) },
      },
    },
  });
}
