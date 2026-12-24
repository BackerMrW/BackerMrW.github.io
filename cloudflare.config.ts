export default {
  worker: {
    name: 'backermrw-site',
    compatibilityDate: '2026-12-01',
    compatibilityFlags: ['nodejs_compat'],
    entrypoint: './src/worker.ts',
    // www 由 Cloudflare 的跳转规则 301 到主域名，不绑到 Worker。
    domains: ['backermrw.com'],
    assets: {
      notFoundHandling: '404-page',
      // 浏览器导航请求（Sec-Fetch-Mode: navigate）未命中静态资源时，assets 层会直接回 404 页、
      // 不进 Worker；动态路由必须先交给 Worker。'/' 和 '/agn/' 要先查登录（src/worker.ts）。
      runWorkerFirst: ['/', '/agn/', '/auth/*', '/account', '/account/*', '/admin', '/admin/*', '/api/*'],
    },
    env: {
      DB: {
        type: 'd1',
        name: 'backermrw',
        id: '74d6df57-7ffe-4924-8469-41784d54b841',
      },
      ASSETS: { type: 'assets' },
      SITE_ORIGIN: { type: 'text', value: 'https://backermrw.com' },
      MAILER: { type: 'text', value: 'resend' },
      TEST_HOOKS: { type: 'text', value: '0' },
      // invite＝只有邀请链接能注册；open＝任何人都能注册
      REGISTRATION: { type: 'text', value: 'invite' },
      MAIL_FROM: { type: 'secret' },
      RESEND_API_KEY: { type: 'secret' },
      BETTER_AUTH_SECRET: { type: 'secret' },
      CSRF_SECRET: { type: 'secret' },
      IP_SALT: { type: 'secret' },
      EMAIL_SALT: { type: 'secret' },
    },
  },
};
