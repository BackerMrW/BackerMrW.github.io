import type { APIRoute } from 'astro';
import { getEnv } from '../../server/platform/env.ts';
export const prerender = false;
export const GET: APIRoute = async () => {
  try {
    await getEnv().DB.prepare('SELECT 1').first();
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false }, { status: 503 });
  }
};
