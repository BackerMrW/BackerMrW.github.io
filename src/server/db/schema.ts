import { sql } from 'drizzle-orm';
import { sqliteTable, text, integer, check, index, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { AUDIT_EVENT_LABELS } from '../audit/events.ts';
const id = () => text('id').primaryKey();
const time = (name: string) => integer(name, { mode: 'timestamp_ms' });
const dates = () => ({
  createdAt: time('created_at').notNull(),
  updatedAt: time('updated_at').notNull(),
});
const userId = () =>
  text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' });
const expiresAt = () => time('expires_at').notNull();
export const users = sqliteTable(
  'users',
  {
    id: id(),
    name: text('name').notNull(),
    email: text('email').notNull().unique(),
    emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
    image: text('image'),
    role: text('role').notNull().default('member'),
    ...dates(),
  },
  (t) => [
    check('users_role', sql`${t.role} in ('member','admin')`),
    index('users_created_at_idx').on(t.createdAt),
  ],
);
export const sessions = sqliteTable(
  'sessions',
  {
    id: id(),
    userId: userId(),
    token: text('token').notNull().unique(),
    expiresAt: expiresAt(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    ...dates(),
  },
  (t) => [
    index('sessions_user_id_idx').on(t.userId),
    index('sessions_expires_at_idx').on(t.expiresAt),
  ],
);
export const accounts = sqliteTable(
  'accounts',
  {
    id: id(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: userId(),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    scope: text('scope'),
    accessTokenExpiresAt: time('access_token_expires_at'),
    refreshTokenExpiresAt: time('refresh_token_expires_at'),
    password: text('password'),
    ...dates(),
  },
  (t) => [
    index('accounts_user_id_idx').on(t.userId),
    uniqueIndex('accounts_provider_account_uq').on(t.providerId, t.accountId),
  ],
);
export const verifications = sqliteTable(
  'verifications',
  {
    id: id(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: expiresAt(),
    ...dates(),
  },
  (t) => [index('verifications_identifier_idx').on(t.identifier)],
);
export const authTokens = sqliteTable(
  'auth_tokens',
  {
    id: id(),
    purpose: text('purpose').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    userId: userId(),
    expiresAt: expiresAt(),
    consumedAt: time('consumed_at'),
    createdAt: time('created_at').notNull(),
  },
  (t) => [
    check('auth_tokens_purpose', sql`${t.purpose} in ('verify_email','reset_password')`),
    index('auth_tokens_user_purpose_idx').on(t.userId, t.purpose),
    index('auth_tokens_expires_at_idx').on(t.expiresAt),
  ],
);
const related = (name: string) => text(name).references(() => users.id, { onDelete: 'set null' });
export const auditLogs = sqliteTable(
  'audit_logs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    at: time('at').notNull(),
    event: text('event').notNull(),
    actorUserId: related('actor_user_id'),
    targetUserId: related('target_user_id'),
    ipHash: text('ip_hash'),
    emailHash: text('email_hash'),
    meta: text('meta').notNull().default('{}'),
  },
  (t) => [
    check(
      'audit_logs_event',
      sql`${t.event} in (${sql.raw(
        Object.keys(AUDIT_EVENT_LABELS)
          .map((e) => "'" + e + "'")
          .join(','),
      )})`,
    ),
    index('audit_logs_at_idx').on(t.at),
    index('audit_logs_event_at_idx').on(t.event, t.at),
  ],
);
/** 邀请；id 只是半截链接，另一半是签名，见 auth/invites.ts */
export const invites = sqliteTable('invites', {
  id: id(),
  createdBy: related('created_by'),
  expiresAt: expiresAt(),
  usedAt: time('used_at'),
  usedBy: related('used_by'),
  createdAt: time('created_at').notNull(),
});
export const rateLimits = sqliteTable(
  'rate_limits',
  {
    key: text('key').primaryKey(),
    count: integer('count').notNull(),
    windowStart: time('window_start').notNull(),
    expiresAt: expiresAt(),
  },
  (t) => [index('rate_limits_expires_at_idx').on(t.expiresAt)],
);
