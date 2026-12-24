import { defineMiddleware } from 'astro:middleware';
import { matchRoute, safeNext, withNext, PATHS, DEFAULT_AFTER_LOGIN } from './config/routes.ts';
import { getEnv, isHttpsOrigin } from './server/platform/env.ts';
import { createAuth } from './server/auth/auth.ts';
import { newCsrfCookieValue, signCsrf } from './server/security/csrf.ts';
import { timingSafeEqual } from './server/security/hmac.ts';
import { can } from './server/rbac/policy.ts';
export const onRequest = defineMiddleware(async (ctx, next) => {
  if (ctx.isPrerendered) return next();
  const { request, url, locals, cookies } = ctx,
    { method, headers } = request;
  locals.requestId = crypto.randomUUID();
  const route = matchRoute(url.pathname);
  let renew: string[] = [];
  async function handle() {
    const env = getEnv();
    if (!route || route.prerender) return next();
    const denied = () =>
      new Response(null, { status: 405, headers: { Allow: route.methods.join(', ') } });
    const allowed = route.methods.some((m) => m === method);
    if (!allowed && route.access !== 'admin') return denied();
    const post = method === 'POST';
    if (post && Number(headers.get('content-length')) > 16384)
      return new Response(null, { status: 413 });
    if (route.id === 'apiHealth') return next();
    if (route.id === 'apiTestMailbox' && env.TEST_HOOKS !== '1')
      return new Response(null, { status: 404 });
    if (
      post &&
      route.id !== 'apiTestMailbox' &&
      route.access !== 'admin' &&
      !/^(application\/x-www-form-urlencoded|multipart\/form-data)(;|$)/i.test(
        headers.get('content-type') ?? '',
      )
    )
      return new Response(null, { status: 415 });
    const session = await createAuth(env).api.getSession({ headers, returnHeaders: true });
    renew = session.headers.getSetCookie();
    const data = session.response;
    locals.user = data
      ? {
          id: data.user.id,
          email: data.user.email,
          emailVerified: data.user.emailVerified,
          nickname: data.user.name,
          role: data.user.role === 'admin' ? 'admin' : 'member',
          createdAt: data.user.createdAt,
        }
      : null;
    locals.session = data ? { id: data.session.id, expiresAt: data.session.expiresAt } : null;
    // 非管理员无论用什么方法、发什么内容，看到的都是同一个 404
    const isAdmin = can(locals.user, 'admin:view');
    if (route.access === 'admin' && (!allowed || (post && !isAdmin)))
      return isAdmin ? denied() : next();
    const secure = isHttpsOrigin(env.SITE_ORIGIN),
      name = secure ? '__Host-bmw.csrf' : 'bmw.csrf';
    let value = cookies.get(name)?.value;
    if (!value || !/^[-\w]{43}$/.test(value)) {
      value = newCsrfCookieValue();
      cookies.set(name, value, {
        httpOnly: true,
        secure,
        sameSite: 'lax',
        path: '/',
        maxAge: 604800,
      });
    }
    locals.csrfToken = await signCsrf(env.CSRF_SECRET, value, locals.session?.id ?? '');
    locals.form = null;
    locals.csrfValid = true;
    if (post) {
      try {
        locals.form = await request.clone().formData();
      } catch {
        return new Response(null, { status: 400 });
      }
      const source = headers.has('origin')
        ? headers.get('origin') === url.origin
        : headers.get('sec-fetch-site') === 'same-origin';
      const submitted = locals.form.get('_csrf');
      locals.csrfValid =
        source && typeof submitted === 'string' && timingSafeEqual(locals.csrfToken, submitted);
    }
    if (route.access === 'member' && !locals.user)
      return ctx.redirect(withNext(PATHS.login, safeNext(url.pathname + url.search)), 303);
    if (route.access === 'guest' && locals.user)
      return ctx.redirect(
        safeNext((locals.form ?? url.searchParams).get('next')) ?? DEFAULT_AFTER_LOGIN,
        303,
      );
    return next();
  }
  let response: Response;
  try {
    response = await handle();
  } catch (error) {
    console.error(locals.requestId, error instanceof Error ? error.name : 'Error');
    response = url.pathname.startsWith('/api/')
      ? Response.json({ ok: false }, { status: 500 })
      : new Response('<h1>服务暂时不可用</h1><p>服务暂时不可用，请稍后重试。</p>', {
          status: 500,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
  }
  const h = response.headers;
  for (const [k, v] of Object.entries({
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy':
      "default-src 'self'; script-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    'Referrer-Policy': route?.referrerPolicy ?? 'same-origin',
    'X-Frame-Options': 'DENY',
    'X-Robots-Tag': 'noindex, nofollow',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'X-Request-Id': locals.requestId,
  }))
    h.set(k, v);
  if (url.pathname.startsWith('/api/')) h.set('Content-Type', 'application/json; charset=utf-8');
  const replaced = h.getSetCookie().map((v) => v.split('=')[0]);
  for (const cookie of renew)
    if (!replaced.includes(cookie.split('=')[0])) h.append('Set-Cookie', cookie);
  return response;
});
