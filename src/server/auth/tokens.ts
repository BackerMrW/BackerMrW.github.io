import { sha256Hex, base64url } from '../security/hmac.ts';
type Purpose = 'verify_email' | 'reset_password';
export async function issue(db: D1Database, user: string, purpose: Purpose) {
  const token = base64url(crypto.getRandomValues(new Uint8Array(32))),
    now = Date.now();
  await db.batch([
    db
      .prepare('DELETE FROM auth_tokens WHERE user_id=? AND purpose=? AND consumed_at IS NULL')
      .bind(user, purpose),
    db
      .prepare(
        'INSERT INTO auth_tokens(id,purpose,token_hash,user_id,expires_at,created_at) VALUES(?,?,?,?,?,?)',
      )
      .bind(
        crypto.randomUUID(),
        purpose,
        await sha256Hex(token),
        user,
        now + (purpose === 'verify_email' ? 86400000 : 1800000),
        now,
      ),
  ]);
  return token;
}
export async function lookup(db: D1Database, token: string, purpose: Purpose, consume = false) {
  if (!/^[\w-]{43}$/.test(token)) return null;
  const where = ' WHERE token_hash=? AND purpose=? AND consumed_at IS NULL AND expires_at>?';
  const now = Date.now(),
    args = [await sha256Hex(token), purpose, now];
  return consume
    ? db
        .prepare('UPDATE auth_tokens SET consumed_at=?' + where + ' RETURNING user_id')
        .bind(now, ...args)
        .first<string>('user_id')
    : db
        .prepare('SELECT user_id FROM auth_tokens' + where)
        .bind(...args)
        .first<string>('user_id');
}
