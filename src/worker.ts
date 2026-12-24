// Worker 入口。首页是预渲染的静态文件，不经过 Astro 中间件，登录门槛只能加在这里；
// 其余请求原样交给 Astro。'/' 必须列在 runWorkerFirst 里，否则静态层会绕过这里直接返回首页。
import { handle } from '@astrojs/cloudflare/handler';
import { PATHS, withNext } from './config/routes.ts';
import { createAuth } from './server/auth/auth.ts';
import { getEnv } from './server/platform/env.ts';

type Handle = typeof handle;

async function home(...[request, env, context]: Parameters<Handle>): Promise<Response> {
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
      : new Response(null, { status: 303, headers: { Location: withNext(PATHS.login, PATHS.home) } });
    response = new Response(page.body, page);
  } catch (error) {
    // 查不了登录状态时不放行
    console.error('home', error instanceof Error ? error.name : 'Error');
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
  fetch: ((request, env, context) =>
    // astro dev 不设门槛，本地改页面不用先建库登录；构建产物里 DEV 恒为 false
    !import.meta.env.DEV && new URL(request.url).pathname === PATHS.home
      ? home(request, env, context)
      : handle(request, env, context)) satisfies Handle,
};
