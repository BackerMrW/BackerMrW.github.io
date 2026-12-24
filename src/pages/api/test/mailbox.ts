import type { APIRoute } from 'astro';
import { getEnv } from '../../../server/platform/env.ts';
import { memoryOutbox, links } from '../../../server/mail/mailer.ts';
export const prerender = false;
export const GET: APIRoute = ({ url }) =>
  getEnv().TEST_HOOKS === '1'
    ? Response.json(
        memoryOutbox
          .list()
          .filter((m) => m.to === url.searchParams.get('to'))
          .map(({ to, subject, text }) => ({ to, subject, text, links: links(text) })),
      )
    : new Response(null, { status: 404 });
export const POST: APIRoute = ({ locals }) => {
  if (getEnv().TEST_HOOKS !== '1') return new Response(null, { status: 404 });
  if (!locals.csrfValid) return new Response(null, { status: 403 });
  memoryOutbox.clear();
  return new Response(null, { status: 204 });
};
