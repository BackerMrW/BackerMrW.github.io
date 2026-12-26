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
      // 不排除 /_astro/*：排除后找不到的文件也会套上 _headers 的一年缓存，见 src/worker.ts
      runWorkerFirst: ['/*', '!/favicon.svg', '!/og.jpg', '!/robots.txt'],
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
