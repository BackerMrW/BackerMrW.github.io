# backermrw.com

个人主页，用 [Astro](https://astro.build) 生成的静态站点。

## 本地运行

需要 Node 22.23.4 或更高版本。

```bash
npm install
npm run dev      # 本地预览，右下角有星空调参面板
npm run build    # 类型检查并构建到 dist/
npm test         # 检查 dist/，需要先构建；没有 Chrome 时可设 BROWSER_CHANNEL=msedge
```

## 改哪里

| 想改什么 | 文件 |
| --- | --- |
| 名字、标语、链接、研究介绍、板块开关和顺序 | `src/config/site.ts` |
| 星空的数量、亮度、冷暖、光变 | `src/config/starfield.ts` |
| 颜色、字体、圆角、宽度 | `src/styles/tokens.css` |
| 照片 | `src/content/photos/`，一张一个文件，图片放 `src/assets/photos/` |
| 注册和登录页的照片、账户页的两张入口图 | `src/assets/app/`，要先自己压成小图 |
| 开源项目 | `src/content/projects/`，一个一个文件 |

照片先导出成长边 2400 像素、不带元数据的 JPEG 再放进来，原片不要提交。

## 加一个板块

1. 在 `src/modules/` 写组件，接收 `id` 和 `title`。
2. 在 `src/pages/index.astro` 的 `registry` 登记。
3. 在 `src/config/site.ts` 的 `modules` 加一行，导航会自动更新。

## 登录门槛

首页和 `/agn/` 要登录才能看，由 `src/worker.ts` 检查。

## 注册

现在只接受邀请：管理员在 `/admin` 生成链接，一条只能注册一个账户，7 天内有效。要改成任何人都能注册，把 `cloudflare.config.ts` 和 `wrangler.jsonc` 里的 `REGISTRATION` 改成 `open`。

## 部署

合并到 `main` 后，GitHub Actions 会构建、测试并发布到 GitHub Pages。仓库 Settings → Pages 的 Source 要保持为 **GitHub Actions**。

`/agn/` 是示意动画，不是数值模拟；其中吸积盘和星空贴图由 AI 图像模型 Nano Banana 生成。
