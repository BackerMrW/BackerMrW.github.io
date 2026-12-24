import type { APIRoute } from 'astro';
import { getEnv } from '../../server/platform/env.ts';
import { createAuth } from '../../server/auth/auth.ts';
import { writeAudit } from '../../server/audit/audit.ts';
export const prerender = false;
export const POST: APIRoute = async ({ request, locals }) => {
  if (!locals.csrfValid) return new Response('页面已过期，请重新提交。', { status: 403 });
  const env = getEnv();
  const out = await createAuth(env).api.signOut({ headers: request.headers, returnHeaders: true });
  await writeAudit(env.DB, { event: 'logged_out', actorUserId: locals.user?.id });
  const headers = new Headers({ Location: '/auth/login?notice=logged_out' });
  for (const c of out.headers.getSetCookie()) headers.append('Set-Cookie', c);
  return new Response(null, { status: 303, headers });
};
