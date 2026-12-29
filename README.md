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
| 主页首屏底图 | `src/assets/hub/meadow-hero.webp`，冬季为 `winter-hero.webp`（无元数据 WebP） |
| 深空摄影照片 | `src/content/photos/`，图片放 `src/assets/photos/`；`hero: true` 的那张只在天文页首屏出现 |
| 开源项目 | `src/content/projects/` |

照片和插画放进来前先清除 EXIF/XMP/IPTC 元数据并压缩，原片不要提交。

## 新增一个主题

1. 在 `src/pages/<id>/index.astro` 新建主题页面，使用 `<Base title="..." theme="...">`。
2. 如需独立色板，在 `src/styles/tokens/<skin>.css` 新增主题变量并在 `src/styles/tokens.css` 引入。
3. 在 `src/config/themes.ts` 的 `THEMES` 追加一条记录（`entry: 'card'` 会在顶栏和主页橱窗列出；`'sky'` 留给点首屏天空进入的天文），并在 `src/config/routes.ts` 同步路径，主页入口、顶栏导航、账户页入口与登录门槛会自动生效（Worker 采用默认拦截机制，新主题默认需登录）。

## 替换主页首屏底图、分层素材或循环视频

- **换底图与分层动态素材**：首屏默认使用 Canvas2D 五层物理动态引擎（晴空、双层飘云、静止中景小屋、地面云影与点缀草簇、会动的小猫），素材位于 `src/assets/hub/`（`meadow-hero.webp`、`midground-desktop.webp`、`midground-mobile.webp`、`clouds.webp`、`flora-atlas.webp`、`cat-rig.webp`）。银河贴图 `milky-way.webp` 单独生成，见下文「首屏天空」。更新源图后运行 `node scripts/build-meadow-assets.mjs --src <源图目录>` 即可自动剥离元数据、压缩并核验移动端体积预算；运行 `node scripts/build-meadow-assets.mjs --check-only` 可校验现有产物。
- **换循环视频**：把无声循环 `.webm` / `.mp4` 放入 `public/`（或打包静态资源）并在 `src/config/themes.ts` 的 `HUB_HERO.video` 填入路径，首页首屏会自动优先切换为 `<video muted loop playsinline>`，不加载分层纹理，画面右下角的「暂停动态」按钮同步控制播放与暂停。
- **小猫**：平时只有全身缓慢呼吸，每隔十几秒单耳轻抖一次；鼠标停一会儿或点一下，两只耳朵连弹两下。头、身体和尾巴的姿势固定。动作节奏和各部件在图集里的位置都在 `src/config/cat-rig.ts`（纯函数，单元测试直接核对），绘制与逗猫互动在 `src/scripts/meadow-cat.ts`。静态底图 `meadow-hero.webp` 里也画着同一位置的小猫，挪动位置（`CAT_ATLAS.base`）或换图集后要重新合成底图，否则动态画面接管时会跳一下；夜里小猫在屋顶，底图上的那只由 `empty-lawn.webp`（从 `midground-desktop.webp` 裁出的同一块草地，边缘羽化）盖住，要一起换。
- **交互示意归属**：`SATELLITES` 里填了 `parent` 的示意只从所属主题页进入；不填则会单独列在主页和账户页。

## 冬季首屏

北半球当地 12、1、2 月，南半球当地 6、7、8 月，首页换成雪景：飘雪、暖窗雪光，白天小猫蹲在雪坡的毛垫上，夜里坐在屋脊看星。南北纬 23.5° 以内全年是草地。

- **判定**：只在服务端做一次。`src/worker.ts` 用与星空相同的位置估算当地月份（`src/config/meadow-clock.ts` 的 `resolveSeason`），是冬天就把首屏的 `data-season` 和海报地址一起换掉；没有位置，或冬季地址没通过校验时，整页保持草地。前端只读 `data-season`，页面开着不会换季，刷新后更新。位置来自网络出口，走香港、新加坡等热带出口访问时看到的是草地。
- **本地查看**：加 `?season=winter` 或 `?season=meadow` 指定季节，其他值按位置和日期判断；可与 `?skyTime=23:00` 同用。只在 `npm run dev` 或主机名为 `localhost`、`127.0.0.1` 时有效，线上忽略。
- **素材**：`src/assets/hub/` 的 `winter-hero.webp`（海报，里面不画猫）、`winter-midground-desktop.webp`、`winter-midground-mobile.webp`（天空透明）、`winter-cat.webp`（蹲猫、坐猫、毛垫三块），云和银河与草地共用。源图命名为 `winter-hero`、`winter-midground`、`winter-cat`，运行 `node scripts/build-meadow-assets.mjs --season winter --src <源图目录>` 压缩并核验，`--season winter --check-only` 只校验现有产物；体积上限在 `meadow-scene.ts` 的 `WINTER_ASSET_BUDGETS`。
- **换图后要同步**：海报最后一行的平均色写进 `HUB_GROUND_WINTER`（`meadow-sky.ts`）和 `src/pages/index.astro` 的两处字面量；中景轮廓写进 `SKY_OUTLINE_WINTER`；猫的分区和落点在 `src/scripts/meadow-winter.ts`，静态小猫的位置在 `MeadowHero.astro` 的 `.winter-cat`，两处要一致。测试会逐项核对。
- **减少动态**：系统要求减少动态时不下雪，手动点「恢复动态」后云和猫会动，雪仍不画。

## 首屏天空

天空按访客所在地此刻的真实天象变化。位置由服务端取 Cloudflare 按网络出口估算的经纬度，舍入到 0.1° 后写进首页的 `<meta name="sky-place">`（`src/server/platform/place.ts`），不弹定位请求，本站代码不保存、不写日志；取不到、或和浏览器时区差 3 小时以上（多半走了代理）时按时区推算。`src/config/meadow-clock.ts` 由位置和时刻算出当天日出日落，映射到场景时间（06:00 日出、18:30 日落）；`src/config/meadow-sky.ts` 的 `SKY_KEYFRAMES` 是一天里的配色，想调颜色改这里。本地加 `?skyTime=18:30` 可固定在某个场景时间，加 `?place=31.2,121.5&at=2026-08-13T13:30Z` 可查看任意地点和时刻。

夜空的计算在 `src/config/meadow-stars.ts`，绘制在 `src/scripts/night-sky.ts`，天黑时才下载。北半球朝正南、南半球朝正北，仰角约 0–62°；星、金星、火星、木星、土星、月亮的位置和月相、银河都是真实的（单元测试与 NASA Horizons 核对，误差小于 0.5°），太阳在画面里的路径为构图而定。日落后约 45 分钟到日出前约 45 分钟，小猫坐在屋脊上（`cat-rig.ts` 的 `CAT_ROOF`）。

数据来源：

- 星表：[依巴谷星表](https://cdsarc.cds.unistra.fr/viz-bin/cat/I/239)（ESA 1997，SP-1200），由 `scripts/build-star-catalog.mjs` 压成 `star-catalog.ts`（逐帧绘制的亮星）和 `star-faint.ts`（V 等到 7.5 的暗星）。仙女座星系、猎户座大星云等几个肉眼可见的天体写在 `meadow-stars.ts` 的 `SMUDGES`。
- 银河贴图：由 `scripts/build-milky-way.py` 从 [Gaia DR3](https://www.cosmos.esa.int/gaia) 的恒星亮度算出，暗带是真实的尘埃。This work has made use of data from the European Space Agency (ESA) mission Gaia, processed by the Gaia Data Processing and Analysis Consortium (DPAC). 贴图和星表都按 [CC BY-NC 3.0 IGO](https://creativecommons.org/licenses/by-nc/3.0/igo/) 使用，不可商用。

点击天空的范围由 `src/config/meadow-scene.ts` 的 `SKY_OUTLINE` 决定；换了中景图要同步更新，单元测试会核对它和图片的轮廓。

点天空后的抬头过渡在 `src/scripts/sky-flight.ts`：首屏画完、浏览器空闲时才下载；鼠标停在天空、聚焦或按下时才预取天文页和 M31。终点画面与 `/astro/` 首屏共用 `M31Picture.astro`、`starfield-draw.ts` 和 `--photo-height`，改天文页首屏时一起改这些，浏览器测试会核对两边误差不超过 1 像素。暂停、减少动态、新标签页打开时都是普通跳转。

## 登录门槛

所有非公开静态页面（包括 `/`、`/astro/`、`/agn/` 及未来新增主题）默认由 `src/worker.ts` 拦截，未登录 303 跳转至 `/auth/login`。

## 注册

现在只接受邀请：管理员在 `/admin` 生成链接，一条只能注册一个账户，7 天内有效。要改成任何人都能注册，把 `cloudflare.config.ts` 和 `wrangler.jsonc` 里的 `REGISTRATION` 改成 `open`。

## 部署

合并到 `main` 后，GitHub Actions 会自动构建、运行全套测试、执行 D1 迁移并部署到 Cloudflare Workers。

`/agn/` 是示意动画，不是数值模拟；其中吸积盘和星空贴图由 AI 图像模型 Nano Banana 生成。
