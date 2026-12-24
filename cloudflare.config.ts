export default {
  worker: {
    name: 'backermrw-site',
    compatibilityDate: '2026-12-01',
    compatibilityFlags: ['nodejs_compat'],
    entrypoint: '@astrojs/cloudflare/entrypoints/server',
    assets: {
      notFoundHandling: '404-page',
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
