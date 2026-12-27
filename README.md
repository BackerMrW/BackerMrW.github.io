# backermrw.com

多主题个人空间，使用 [Astro](https://astro.build) + Cloudflare Workers + D1 构建。

- `/`：框架主页（暖纸风格，汇总各主题入口）
- `/astro/`：天文主题（研究、深空摄影、开源工具）
- `/agn/`：活动星系核交互示意（独立 WebGL 文档，属于天文，从 `/astro/` 的「研究」进入）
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
| 主题列表、主页开场与首屏视频槽位；介绍里哪些词可以点（`ledeLinks`） | `src/config/themes.ts` |
| 名字、身份、一句话介绍（主页、网页描述和分享卡片共用）、链接、研究介绍、板块开关 | `src/config/site.ts` |
| 星空的数量、亮度、冷暖、光变 | `src/config/starfield.ts` |
| 颜色、字体、圆角、宽度（分 `night` / `hearth`） | `src/styles/tokens/` |
| 主页首屏底图 | `src/assets/hub/meadow-hero.webp`（无元数据 WebP） |
| 深空摄影照片 | `src/content/photos/`，图片放 `src/assets/photos/`；`hero: true` 的那张只在天文页首屏出现 |
| 开源项目 | `src/content/projects/` |

照片和插画放进来前先清除 EXIF/XMP/IPTC 元数据并压缩，原片不要提交。

## 新增一个主题

1. 在 `src/pages/<id>/index.astro` 新建主题页面，使用 `<Base title="..." theme="...">`。
2. 如需独立色板，在 `src/styles/tokens/<skin>.css` 新增主题变量并在 `src/styles/tokens.css` 引入。
3. 在 `src/config/themes.ts` 的 `THEMES` 追加一条记录（`entry: 'card'` 会在顶栏和主页橱窗列出；`'sky'` 留给点首屏天空进入的天文），并在 `src/config/routes.ts` 同步路径，主页入口、顶栏导航、账户页入口与登录门槛会自动生效（Worker 采用默认拦截机制，新主题默认需登录）。

## 替换主页首屏底图、分层素材或循环视频

- **换底图与分层动态素材**：首屏默认使用 Canvas2D 五层物理动态引擎（晴空、双层飘云、静止中景小屋、地面云影与点缀草簇、会动的小猫），素材位于 `src/assets/hub/`（`meadow-hero.webp`、`midground-desktop.webp`、`midground-mobile.webp`、`clouds.webp`、`flora-atlas.webp`、`cat-rig.webp`）。更新源图后运行 `node scripts/build-meadow-assets.mjs --src <源图目录>` 即可自动剥离元数据、压缩并核验移动端体积预算；运行 `node scripts/build-meadow-assets.mjs --check-only` 可校验现有产物。
- **换循环视频**：把无声循环 `.webm` / `.mp4` 放入 `public/`（或打包静态资源）并在 `src/config/themes.ts` 的 `HUB_HERO.video` 填入路径，首页首屏会自动优先切换为 `<video muted loop playsinline>`，不加载分层纹理，页脚「暂停动态」按钮同步控制播放与暂停。
- **小猫**：姿势、动作节奏和各部件在图集里的位置都在 `src/config/cat-rig.ts`（纯函数，单元测试直接核对），绘制与逗猫互动在 `src/scripts/meadow-cat.ts`。静态底图 `meadow-hero.webp` 里也画着同一位置的小猫，挪动位置（`CAT_ATLAS.base`）或换图集后要重新合成底图，否则动态画面接管时会跳一下。
- **交互示意归属**：`SATELLITES` 里填了 `parent` 的示意只从所属主题页进入；不填则会单独列在主页和账户页。

## 首屏天空

天空按访问者当地时间连续变化，不请求定位：`src/config/meadow-clock.ts` 由时区和日期算出当天日出日落，把本地时钟映射到场景时间（06:00 日出、18:30 日落），同时给出恒星时和月龄；`src/config/meadow-sky.ts` 的 `SKY_KEYFRAMES` 是一天里的配色，想调颜色改这里。本地加 `?skyTime=18:30` 可固定在某个场景时间查看。

夜空里的星按真实位置画，数据来自 [Yale Bright Star Catalogue 第 5 版](http://tdc-www.harvard.edu/catalogs/bsc5.html)，由 `scripts/build-star-catalog.mjs` 压成 `src/config/star-catalog.ts`，天黑时才下载。月相是真实的，太阳和月亮在画面里的路径为构图而定。

点击天空的范围由 `src/config/meadow-scene.ts` 的 `SKY_OUTLINE` 决定；换了中景图要同步更新，单元测试会核对它和图片的轮廓。

点天空后的抬头过渡在 `src/scripts/sky-flight.ts`：首屏画完、浏览器空闲时才下载；鼠标停在天空、聚焦或按下时才预取天文页和 M31。终点画面与 `/astro/` 首屏共用 `M31Picture.astro`、`starfield-draw.ts` 和 `--photo-height`，改天文页首屏时一起改这些，浏览器测试会核对两边误差不超过 1 像素。暂停、减少动态、新标签页打开时都是普通跳转。

## 登录门槛

所有非公开静态页面（包括 `/`、`/astro/`、`/agn/` 及未来新增主题）默认由 `src/worker.ts` 拦截，未登录 303 跳转至 `/auth/login`。

## 注册

现在只接受邀请：管理员在 `/admin` 生成链接，一条只能注册一个账户，7 天内有效。要改成任何人都能注册，把 `cloudflare.config.ts` 和 `wrangler.jsonc` 里的 `REGISTRATION` 改成 `open`。

## 部署

合并到 `main` 后，GitHub Actions 会自动构建、运行全套测试、执行 D1 迁移并部署到 Cloudflare Workers。

`/agn/` 是示意动画，不是数值模拟；其中吸积盘和星空贴图由 AI 图像模型 Nano Banana 生成。
