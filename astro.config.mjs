import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';

export default defineConfig({
  site: 'https://backermrw.com',
  output: 'static',
  adapter: cloudflare({ imageService: 'compile' }),
  session: false,
});
