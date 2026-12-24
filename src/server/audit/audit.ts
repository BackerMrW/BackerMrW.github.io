import type { AuditEvent } from './events.ts';
import { runInBackground } from '../platform/env.ts';
export async function writeAudit(
  db: D1Database,
  entry: {
    event: AuditEvent;
    actorUserId?: string | null;
    targetUserId?: string | null;
    ipHash?: string | null;
    emailHash?: string | null;
    meta?: Record<string, string | number | boolean>;
  },
) {
  await db
    .prepare(
      'INSERT INTO audit_logs(at,event,actor_user_id,target_user_id,ip_hash,email_hash,meta) VALUES(?,?,?,?,?,?,?)',
    )
    .bind(
      Date.now(),
      entry.event,
      entry.actorUserId ?? null,
      entry.targetUserId ?? null,
      entry.ipHash ?? null,
      entry.emailHash ?? null,
      JSON.stringify(entry.meta ?? {}),
    )
    .run();
}
export function cleanup(db: D1Database) {
  const now = Date.now(),
    day = 86400000;
  runInBackground(
    db.batch([
      db.prepare('DELETE FROM audit_logs WHERE at<?').bind(now - 180 * day),
      db.prepare('DELETE FROM rate_limits WHERE expires_at<?').bind(now),
      db.prepare('DELETE FROM auth_tokens WHERE expires_at<?').bind(now - day),
      db.prepare('DELETE FROM invites WHERE used_at IS NULL AND expires_at<?').bind(now - day),
    ]),
  );
}
