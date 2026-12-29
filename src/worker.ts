// 预渲染页不经过 Astro 中间件，默认在 Worker 校验会话。
import { isGatedPath } from './config/themes.ts';
import { handle } from '@astrojs/cloudflare/handler';
import {
  allowSeasonOverride, parseSeasonOverride, parseWinterPoster, resolvePlace, resolveSeason, type WinterPoster,
} from './config/meadow-scene.ts';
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

/** 首页只在服务端判季节；星空仍由页面脚本读取大致坐标。 */
function withHome(page: Response, request: Request, url: URL): Response {
  try {
    if (request.method !== 'GET' || url.pathname !== '/' || page.status !== 200 ||
        !/^text\/html(?:\s*;|$)/i.test(page.headers.get('Content-Type') ?? '')) return page;
    const place = placeOf(request.cf as IncomingRequestCfProperties | undefined);
    const override = allowSeasonOverride(import.meta.env.DEV, url.hostname)
      ? parseSeasonOverride(url.searchParams.get('season')) : 'auto';
    const season = resolveSeason(place ? resolvePlace(place, true) : null, Date.now(), override);
    if (!place && season === 'meadow') return page;

    const rewriter = new HTMLRewriter();
    if (place) {
      rewriter.on('head', {
        element: (head) => void head.append(`<meta name="sky-place" content="${place}">`, { html: true }),
      });
    }
    if (season === 'winter') {
      // section 先于它唯一的海报到达；只在本次请求内传递整组校验通过的地址。
      let poster: WinterPoster | null = null;
      rewriter.on('section#meadow-hero', {
        element(hero) {
          poster = parseWinterPoster(
            hero.getAttribute('data-winter-src'), hero.getAttribute('data-winter-srcset'), import.meta.env.DEV,
          );
          if (poster) hero.setAttribute('data-season', 'winter');
        },
      });
      rewriter.on('img#meadow-poster', {
        element(img) {
          if (!poster) return;
          img.setAttribute('src', poster.src);
          img.setAttribute('srcset', poster.srcset);
        },
      });
    }
    return rewriter.transform(page);
  } catch {
    // 只兜底同步初始化；流式回调不能抛错，否则会截断正文。
    return page;
  }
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
    if (session.response) response = withHome(response, request, url);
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
    if (!import.meta.env.DEV && isGatedPath(url.pathname)) return gated(url, request, env, context);
    const page = await handle(request, env, context);
    return import.meta.env.DEV ? withHome(page, request, url) : page;
  }) satisfies Handle,
};
