// 预渲染页不经过 Astro 中间件，默认在 Worker 校验会话。
import { isGatedPath } from './config/themes.ts';
import { handle } from '@astrojs/cloudflare/handler';
import { PATHS, safeNext, withNext } from './config/routes.ts';
import { createAuth } from './server/auth/auth.ts';
import { getEnv } from './server/platform/env.ts';

type Handle = typeof handle;

async function gated(url: URL, ...[request, env, context]: Parameters<Handle>): Promise<Response> {
  let response: Response;
  let cookies: string[] = [];
  try {
    const session = await createAuth(getEnv()).api.getSession({
      headers: request.headers,
      returnHeaders: true,
    });
    cookies = session.headers.getSetCookie();
    const page = session.response
      ? await handle(request, env, context)
      : new Response(null, { status: 303, headers: { Location: withNext(PATHS.login, safeNext(url.pathname + url.search)) } });
    response = new Response(page.body, page);
  } catch (error) {
    // 查不了登录状态时不放行
    console.error('gate', error instanceof Error ? error.name : 'Error');
    response = new Response('<h1>服务暂时不可用</h1><p>服务暂时不可用，请稍后重试。</p>', {
      status: 500,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }
  response.headers.set('Cache-Control', 'private, no-store');
  for (const cookie of cookies) response.headers.append('Set-Cookie', cookie);
  return response;
}

export default {
  fetch: ((request, env, context) => {
    const url = new URL(request.url);
    // astro dev 不设门槛，本地改页面不用先建库登录；构建产物里 DEV 恒为 false
    return !import.meta.env.DEV && isGatedPath(url.pathname)
      ? gated(url, request, env, context)
      : handle(request, env, context);
  }) satisfies Handle,
};
