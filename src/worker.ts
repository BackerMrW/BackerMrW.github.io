// 预渲染页不经过 Astro 中间件，默认在 Worker 校验会话。
import { isGatedPath } from './config/themes.ts';
import { handle } from '@astrojs/cloudflare/handler';
import { PATHS, safeNext, withNext } from './config/routes.ts';
import { createAuth } from './server/auth/auth.ts';
import { getEnv } from './server/platform/env.ts';
import { placeOf } from './server/platform/place.ts';

type Handle = typeof handle;

/** 构建文件原样转发；404 不许缓存，否则部署中晚到的文件会被访客的浏览器记成一年都找不到 */
async function buildAsset(request: Request): Promise<Response> {
  const asset = await getEnv().ASSETS.fetch(request);
  if (asset.status !== 404) return asset;
  const missing = new Response(asset.body, asset);
  missing.headers.set('Cache-Control', 'no-store');
  return missing;
}

/** 首页的星空按访客所在地算：把大致坐标写进 <head>，页面脚本自己读 */
function withPlace(page: Response, request: Request): Response {
  const place = placeOf(request.cf as IncomingRequestCfProperties | undefined);
  if (!place || page.status !== 200 || !page.headers.get('Content-Type')?.startsWith('text/html')) return page;
  return new HTMLRewriter()
    .on('head', { element: (head) => void head.append(`<meta name="sky-place" content="${place}">`, { html: true }) })
    .transform(page);
}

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
    if (session.response && request.method === 'GET' && url.pathname === '/') response = withPlace(response, request);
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
  fetch: (async (request, env, context) => {
    const url = new URL(request.url);
    if (!import.meta.env.DEV && url.pathname.startsWith('/_astro/')) return buildAsset(request);
    // astro dev 不设门槛，本地改页面不用先建库登录；构建产物里 DEV 恒为 false
    return !import.meta.env.DEV && isGatedPath(url.pathname)
      ? gated(url, request, env, context)
      : handle(request, env, context);
  }) satisfies Handle,
};
