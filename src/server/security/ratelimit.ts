const limits = {
  login: { ip: [20, 10], email: [5, 15] },
  register: { ip: [5, 60], email: [3, 60] },
  resend: { ip: [5, 60], email: [3, 60] },
  forgot: { ip: [5, 60], email: [3, 60] },
  reset: { ip: [10, 60] },
  password: { user: [5, 15] },
  logout_others: { user: [10, 60] },
  nickname: { user: [10, 60] },
} as const;
export type Action = keyof typeof limits;
export async function limited(
  db: D1Database,
  action: Action,
  dim: 'ip' | 'email' | 'user',
  subject: string,
  checkOnly = false,
) {
  const rule: Record<string, readonly number[]> = limits[action];
  const [max, minutes] = rule[dim],
    now = Date.now(),
    key = [action, dim, subject].join(':');
  if (checkOnly)
    return (
      ((await db
        .prepare('SELECT count FROM rate_limits WHERE key=? AND expires_at>?')
        .bind(key, now)
        .first<number>('count')) ?? 0) >= max
    );
  const count = await db
    .prepare(
      `INSERT INTO rate_limits(key,count,window_start,expires_at) VALUES(?,1,?,?)
ON CONFLICT(key) DO UPDATE SET
count=CASE WHEN expires_at<=excluded.window_start THEN 1 ELSE count+1 END,
window_start=CASE WHEN expires_at<=excluded.window_start THEN excluded.window_start ELSE window_start END,
expires_at=CASE WHEN expires_at<=excluded.window_start THEN excluded.expires_at ELSE expires_at END RETURNING count`,
    )
    .bind(key, now, now + minutes * 60000)
    .first<number>('count');
  if (count === null) throw new Error('rate_limits');
  return count > max;
}
