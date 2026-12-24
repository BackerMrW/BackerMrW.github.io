import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Astro 会把页面的绝对源路径（$$file）与清单里的 absoluteServerDir 写进 Worker 服务端包。
// Workers 运行时不读这些路径（见 astro/dist/core/app/manifest.js 的注释），构建结束后把项目根
// 改写为根相对形式，避免本机路径进入部署产物。只处理服务端目录，客户端产物不动。
function stripLocalPaths() {
  // 服务端输出目录由适配器决定，从 Vite 各环境（除 client 外）的 writeBundle 里收集
  const serverDirs = new Set();
  const collect = {
    name: 'strip-local-paths:collect',
    apply: 'build',
    writeBundle(options) {
      if (this.environment?.name !== 'client' && options.dir) serverDirs.add(options.dir);
    },
  };
  return {
    name: 'strip-local-paths',
    hooks: {
      'astro:config:setup': ({ updateConfig }) => updateConfig({ vite: { plugins: [collect] } }),
      'astro:build:done': ({ logger }) => {
        const root = fileURLToPath(new URL('.', import.meta.url)).replace(/[\\/]+$/, '');
        const forms = [
          [pathToFileURL(root).href, 'file://'],
          [root.replaceAll('\\', '\\\\'), ''],
          [root.replaceAll('\\', '/'), ''],
          [root, ''],
        ];
        const walk = (dir) =>
          readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : join(dir, e.name)));
        let changed = 0;
        const files = [...serverDirs].filter((d) => existsSync(d)).flatMap(walk);
        for (const file of [...new Set(files)].filter((f) => ['.mjs', '.js', '.json', '.map'].includes(extname(f)))) {
          const code = readFileSync(file, 'utf8');
          let out = code;
          for (const [from, to] of forms) out = out.replaceAll(from, to);
          if (out !== code) {
            writeFileSync(file, out);
            changed++;
          }
        }
        logger.info(`removed project root from ${changed} file(s) in ${serverDirs.size} server output dir(s)`);
      },
    },
  };
}

export default defineConfig({
  site: 'https://backermrw.com',
  output: 'static',
  adapter: cloudflare({ imageService: 'compile' }),
  session: false,
  integrations: [stripLocalPaths()],
});
