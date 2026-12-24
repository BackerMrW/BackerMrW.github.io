import type { AppEnv } from '../platform/env.ts';
import { base64url, sign, timingSafeEqual } from '../security/hmac.ts';
import { stringValue } from '../validation/fields.ts';
const TTL = 7 * 86400000;
export interface Invite {
  id: string;
  url: string;
  expiresAt: number;
}
// 链接 = 随机 id + 密钥签名。库里只存 id：泄库拿不到可用链接，后台又能随时重新显示。
async function signature(env: AppEnv, id: string) {
  return base64url(new Uint8Array(await sign(env.BETTER_AUTH_SECRET, 'invite:' + id)));
}
async function parse(env: AppEnv, raw: unknown) {
  const m = stringValue(raw).match(/^([\w-]{22})\.([\w-]{43})$/);
  return m && timingSafeEqual(await signature(env, m[1]), m[2]) ? m[1] : null;
}
export async function createInvite(env: AppEnv, admin: string) {
  const now = Date.now();
  await env.DB.prepare('INSERT INTO invites(id,created_by,expires_at,created_at) VALUES(?,?,?,?)')
    .bind(base64url(crypto.getRandomValues(new Uint8Array(16))), admin, now + TTL, now)
    .run();
}
export async function revokeInvite(env: AppEnv, id: string) {
  await env.DB.prepare('DELETE FROM invites WHERE id=? AND used_at IS NULL').bind(id).run();
}
/** 还能用的邀请，新的在前 */
export async function listInvites(env: AppEnv): Promise<Invite[]> {
  const rows = await env.DB.prepare(
    'SELECT id,expires_at FROM invites WHERE used_at IS NULL AND expires_at>? ORDER BY created_at DESC,rowid DESC',
  )
    .bind(Date.now())
    .all<{ id: string; expires_at: number }>();
  return Promise.all(
    rows.results.map(async ({ id, expires_at }) => ({
      id,
      url: env.SITE_ORIGIN + '/auth/register?invite=' + id + '.' + (await signature(env, id)),
      expiresAt: expires_at,
    })),
  );
}
export async function inviteExpiry(env: AppEnv, raw: unknown) {
  const id = await parse(env, raw);
  if (!id) return null;
  return env.DB.prepare(
    'SELECT expires_at FROM invites WHERE id=? AND used_at IS NULL AND expires_at>?',
  )
    .bind(id, Date.now())
    .first<number>('expires_at');
}
/** 占用邀请并返回 id；同一链接并发提交时只有一次成功 */
export async function claimInvite(env: AppEnv, raw: unknown) {
  const id = await parse(env, raw),
    now = Date.now();
  return id
    ? env.DB.prepare(
        'UPDATE invites SET used_at=? WHERE id=? AND used_at IS NULL AND expires_at>? RETURNING id',
      )
        .bind(now, id, now)
        .first<string>('id')
    : null;
}
/** 注册没成功时退回 */
export async function releaseInvite(env: AppEnv, id: string) {
  await env.DB.prepare('UPDATE invites SET used_at=NULL WHERE id=? AND used_by IS NULL').bind(id).run();
}
export async function linkInvite(env: AppEnv, id: string, user: string) {
  await env.DB.prepare('UPDATE invites SET used_by=? WHERE id=?').bind(user, id).run();
}
