# backermrw.com

多主题个人空间，使用 [Astro](https://astro.build) + Cloudflare Workers + D1 构建。

- `/`：框架主页（暖纸风格，汇总各主题入口）
- `/astro/`：天文主题（研究、深空摄影、开源工具）
- `/agn/`：活动星系核交互示意（独立 WebGL 文档）
- `/auth/*`、`/account`、`/admin`：登录与账户管理（保持深色星空风格）

## 本地运行

需要 Node 22.23.4 或更高版本。

```bash
npm install
npm run dev      # 本地预览（跳过登录门槛，/astro/ 右下角有星空调参面板）
npm run build    # 类型检查并构建到 .cloudflare/
npm test         # 检查构建产物与浏览器表现；没有 Chrome 时可设 BROWSER_CHANNEL=msedge
```

## 改哪里

| 想改什么 | 文件 |
| --- | --- |
| 主题列表、主页开场与首屏视频槽位 | `src/config/themes.ts` |
| 天文页名字、标语、链接、研究介绍、板块开关 | `src/config/site.ts` |
| 星空的数量、亮度、冷暖、光变 | `src/config/starfield.ts` |
| 颜色、字体、圆角、宽度（分 `night` / `hearth`） | `src/styles/tokens/` |
| 主页首屏底图 | `src/assets/hub/meadow-hero.webp`（无元数据 WebP） |
| 深空摄影照片 | `src/content/photos/`，图片放 `src/assets/photos/` |
| 开源项目 | `src/content/projects/` |

照片和插画放进来前先清除 EXIF/XMP/IPTC 元数据并压缩，原片不要提交。

## 新增一个主题

1. 在 `src/pages/<id>/index.astro` 新建主题页面，使用 `<Base title="..." theme="...">`。
2. 如需独立色板，在 `src/styles/tokens/<skin>.css` 新增主题变量并在 `src/styles/tokens.css` 引入。
3. 在 `src/config/themes.ts` 的 `THEMES` 追加一条记录（`entry: 'card'` 会在顶栏和主页橱窗列出；`'sky'` 留给点首屏天空进入的天文），并在 `src/config/routes.ts` 同步路径，主页入口、顶栏导航、账户页入口与登录门槛会自动生效（Worker 采用默认拦截机制，新主题默认需登录）。

## 替换主页首屏底图、分层素材或循环视频

- **换底图与分层动态素材**：首屏默认使用 Canvas2D 五层物理动态引擎（晴空、双层飘云、静止中景小屋、地面云影与点缀草簇、4 分件猫咪），素材位于 `src/assets/hub/`（`meadow-hero.webp`、`midground-desktop.webp`、`midground-mobile.webp`、`clouds.webp`、`flora-atlas.webp`、`cat-rig.webp`）。更新源图后运行 `node scripts/build-meadow-assets.mjs --src <源图目录>` 即可自动剥离元数据、压缩并核验移动端体积预算；运行 `node scripts/build-meadow-assets.mjs --check-only` 可校验现有产物。
- **换循环视频**：把无声循环 `.webm` / `.mp4` 放入 `public/`（或打包静态资源）并在 `src/config/themes.ts` 的 `HUB_HERO.video` 填入路径，首页首屏会自动优先切换为 `<video muted loop playsinline>`，不加载分层纹理，页脚「暂停微风」按钮同步控制播放与暂停。

## 首屏天空

天空按访问者当地时间连续变化，不请求定位：`src/config/meadow-clock.ts` 由时区和日期算出当天日出日落，把本地时钟映射到场景时间（06:00 日出、18:30 日落），同时给出恒星时和月龄；`src/config/meadow-sky.ts` 的 `SKY_KEYFRAMES` 是一天里的配色，想调颜色改这里。本地加 `?skyTime=18:30` 可固定在某个场景时间查看。

夜空里的星按真实位置画，数据来自 [Yale Bright Star Catalogue 第 5 版](http://tdc-www.harvard.edu/catalogs/bsc5.html)，由 `scripts/build-star-catalog.mjs` 压成 `src/config/star-catalog.ts`，天黑时才下载。月相是真实的，太阳和月亮在画面里的路径为构图而定。

点击天空的范围由 `src/config/meadow-scene.ts` 的 `SKY_OUTLINE` 决定；换了中景图要同步更新，单元测试会核对它和图片的轮廓。

## 登录门槛

所有非公开静态页面（包括 `/`、`/astro/`、`/agn/` 及未来新增主题）默认由 `src/worker.ts` 拦截，未登录 303 跳转至 `/auth/login`。

## 注册

现在只接受邀请：管理员在 `/admin` 生成链接，一条只能注册一个账户，7 天内有效。要改成任何人都能注册，把 `cloudflare.config.ts` 和 `wrangler.jsonc` 里的 `REGISTRATION` 改成 `open`。

## 部署

合并到 `main` 后，GitHub Actions 会自动构建、运行全套测试、执行 D1 迁移并部署到 Cloudflare Workers。

`/agn/` 是示意动画，不是数值模拟；其中吸积盘和星空贴图由 AI 图像模型 Nano Banana 生成。
