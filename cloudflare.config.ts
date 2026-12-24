export default {
  worker: {
    name: 'backermrw-site',
    compatibilityDate: '2026-12-01',
    compatibilityFlags: ['nodejs_compat'],
    entrypoint: '@astrojs/cloudflare/entrypoints/server',
    assets: {
      notFoundHandling: '404-page',
      // 浏览器导航请求（Sec-Fetch-Mode: navigate）未命中静态资源时，assets 层会直接回 404 页、
      // 不进 Worker；动态路由必须先交给 Worker。
      runWorkerFirst: ['/auth/*', '/account', '/account/*', '/admin', '/admin/*', '/api/*'],
    },
    env: {
      DB: {
        type: 'd1',
        name: 'backermrw',
        id: '00000000-0000-0000-0000-000000000000',
      },
      ASSETS: { type: 'assets' },
      SITE_ORIGIN: { type: 'text', value: 'https://backermrw.com' },
      MAILER: { type: 'text', value: 'resend' },
      TEST_HOOKS: { type: 'text', value: '0' },
      MAIL_FROM: { type: 'secret' },
      RESEND_API_KEY: { type: 'secret' },
      BETTER_AUTH_SECRET: { type: 'secret' },
      CSRF_SECRET: { type: 'secret' },
      IP_SALT: { type: 'secret' },
      EMAIL_SALT: { type: 'secret' },
    },
  },
};
