# backermrw.com

多主题个人空间，使用 [Astro](https://astro.build) + Cloudflare Workers + D1 构建。

- `/`：框架主页（暖纸风格，汇总各主题入口）
- `/astro/`：天文主题（天空专题、研究、深空摄影、开源工具）
- `/astro/moon/`、`/astro/m31/`、`/astro/m42/`、`/astro/deep-sky/`、`/astro/sun/`：天文子专题，从首页天空里对应的天体或总览卡片进入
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
| 深空摄影照片 | `src/content/photos/`，图片放 `src/assets/photos/`；`hero: true` 的那张在天文总览里只出现在首屏；`topics` 决定归入哪些子专题；支持用 `npm run photo:import -- --src <成片或目录> --exposure <总曝光>` 一键高清导入 |
| 天文子专题的名称、顺序、对应天体 | `src/config/astro-topics.ts`；简介、参数和正文在 `src/content/astro-topics/<slug>.md` |
| 开源项目 | `src/content/projects/` |

照片和插画放进来前先清除 EXIF/XMP/IPTC 元数据，原片不要提交。深空成片建议直接用一键导入脚本处理（自动转 4:4:4 高清无元数据 JPEG、保留最高 3200px 锐度、灯箱直出零二次压缩、自动同步 `M42`/`M31` 模糊底图与全仓 15 MB 预算校验）：

```bash
# 更新已有目标（必须明确填写核实后的总曝光；其他未填字段沿用原值）
npm run photo:import -- --src "<成片路径或 astroimg 输出目录>" --slug m42 --exposure 3h10m

# 新增深空目标（自动分配顺序并归入 deep-sky，3 张及以上摄影区自动切为多列网格）
npm run photo:import -- --src "<成片路径或 astroimg 输出目录>" --code SH2-190 --name 心脏星云 --exposure 4h --alt "心脏星云 SH2-190：..."
```

## 新增一个主题

1. 在 `src/pages/<id>/index.astro` 新建主题页面，使用 `<Base title="..." theme="...">`。
2. 如需独立色板，在 `src/styles/tokens/<skin>.css` 新增主题变量并在 `src/styles/tokens.css` 引入。
3. 在 `src/config/themes.ts` 的 `THEMES` 追加一条记录（`entry: 'card'` 会在顶栏和主页橱窗列出；`'sky'` 留给点首屏天空进入的天文），并在 `src/config/routes.ts` 同步路径，主页入口、顶栏导航、账户页入口与登录门槛会自动生效（Worker 采用默认拦截机制，新主题默认需登录）。

## 天文子专题

专题登记在 `src/config/astro-topics.ts` 的 `ASTRO_TOPICS`，总览卡片、页面、面包屑、上一／下一专题、路由和首页天空的去向都从这里生成。

- **字段**：`title` 用于卡片、大标题、首页悬停标签和等待文案，`crumb` 是面包屑短名，`order` 决定先后，`status: 'draft'` 时不生成页面，也不参与天空命中。
- **对应天体**：`sky` 列出这个专题认领的目标，可填 `sun`、`moon`、`milky-way` 或 `meadow-stars.ts` 里 `SMUDGES` 每行末尾的编号（如 `m45`）。`catalog-rest` 收下没有被其他已发布专题认领的深空天体，所以新增 `m45` 专题后，昴星团会自动从「深空与银河」移过去。
- **新增专题**：在 `TOPIC_SLUGS` 和 `ASTRO_TOPICS` 各加一项，写好 `src/content/astro-topics/<slug>.md`（缺了构建会报错），在 `src/components/TopicHero.astro` 加首屏画面，在 `src/config/topic-visuals.ts` 加背景。首屏和首页过渡的最后一帧共用这一段背景，不要在别处另写一份。
- **照片归属**：照片的 `topics` 填专题编号，可填多个，不填时归入 `deep-sky`。目前只有深空页列出照片；M31、M42 页的照片在首屏。
- **太阳页的安全提示**写在 `src/pages/astro/[slug].astro`，`dist.test.mjs` 逐字核对，改文案要同时改测试。

## 替换主页首屏底图、分层素材或循环视频

- **换底图与分层动态素材**：首屏默认使用 Canvas2D 五层物理动态引擎（晴空、双层飘云、静止中景小屋、地面云影与点缀草簇、会动的小猫），素材位于 `src/assets/hub/`（`meadow-hero.webp`、`midground-desktop.webp`、`midground-mobile.webp`、`clouds.webp`、`flora-atlas.webp`、`cat-summer-sheet.webp`）。银河贴图 `milky-way.webp` 单独生成，见下文「首屏天空」。更新源图后运行 `node scripts/build-meadow-assets.mjs --src <源图目录>` 即可自动剥离元数据、压缩并核验移动端体积预算；运行 `node scripts/build-meadow-assets.mjs --check-only` 可校验现有产物。只换其中几张时加 `--only <键[,键]>`（如 `--only catSummer`，键名见 `meadow-scene.ts` 的预算表），其他文件不动。
- **换循环视频**：把无声循环 `.webm` / `.mp4` 放入 `public/`（或打包静态资源）并在 `src/config/themes.ts` 的 `HUB_HERO.video` 填入路径，首页首屏会自动优先切换为 `<video muted loop playsinline>`，不加载分层纹理，画面右下角的「暂停动态」按钮同步控制播放与暂停。
- **小猫**：每一帧都是整只猫，按时间表换帧。平时轻微呼吸，隔几秒到十几秒做一个小动作：白天有甩尾、动耳、望天、舔爪、打哈欠、偷看，夜里在屋顶甩尾、看星、动耳；鼠标停一会儿或点一下，它会回头看你或歪头，白天连点三下会打个哈欠再看你。减少动态时手动恢复，只保留幅度小的动作，不呼吸。图集 `cat-summer-sheet.webp` 为 864×864，6×6 格，每格 144×144，格序就是帧号；换图时网格不能变，脚本遇到尺寸不符会报错，不会缩放。网格、落点（`SUMMER_CAT_SHEET`）、动作表和点击范围在 `src/config/cat-summer.ts`，两季共用的播放规则在 `src/config/cat-clips.ts`（都是纯函数，单元测试直接核对），绘制在 `src/scripts/meadow-cat.ts`。静态底图 `meadow-hero.webp` 里也画着同一位置的小猫，挪动位置或换掉第 0 帧后要重新合成底图，否则动态画面接管时会跳一下；夜里小猫在屋顶，底图上的那只由 `empty-lawn.webp`（从 `midground-desktop.webp` 裁出的同一块草地，边缘羽化）盖住，要一起换。
- **交互示意归属**：`SATELLITES` 里填了 `parent` 的示意只从所属主题页进入；不填则会单独列在主页和账户页。

## 冬季首屏

北半球当地 12、1、2 月，南半球当地 6、7、8 月，首页换成雪景：飘雪、暖窗雪光，白天小猫蹲在雪坡的毛垫上，夜里坐在屋脊看星。南北纬 23.5° 以内全年是草地。

- **判定**：只在服务端做一次。`src/worker.ts` 用与星空相同的位置估算当地月份（`src/config/meadow-clock.ts` 的 `resolveSeason`），是冬天就把首屏的 `data-season` 和海报地址一起换掉；没有位置，或冬季地址没通过校验时，整页保持草地。前端只读 `data-season`，页面开着不会换季，刷新后更新。位置来自网络出口，走香港、新加坡等热带出口访问时看到的是草地。
- **本地查看**：加 `?season=winter` 或 `?season=meadow` 指定季节，其他值按位置和日期判断；可与 `?skyTime=23:00` 同用。只在 `npm run dev` 或主机名为 `localhost`、`127.0.0.1` 时有效，线上忽略。
- **素材**：`src/assets/hub/` 的 `winter-hero.webp`（海报，里面不画猫）、`winter-midground-desktop.webp`、`winter-midground-mobile.webp`（天空透明）、`winter-cat.webp`（静态图，睁眼蹲猫和毛垫两块，供无 JS、减少动态和动态画面接管前使用）、`cat-winter-sheet.webp`（动作图集，1120×544，7×3 格，每格 160×160，最下面一行放毛垫），云和银河与草地共用。源图命名为 `winter-hero`、`winter-midground`、`winter-cat`、`cat-winter-sheet`，运行 `node scripts/build-meadow-assets.mjs --season winter --src <源图目录>` 压缩并核验，`--season winter --check-only` 只校验现有产物；体积上限在 `meadow-scene.ts` 的 `WINTER_ASSET_BUDGETS`。
- **换图后要同步**：海报最后一行的平均色写进 `HUB_GROUND_WINTER`（`meadow-sky.ts`）和 `src/pages/index.astro` 的两处字面量；中景轮廓写进 `SKY_OUTLINE_WINTER`；猫的网格、落点、毛垫位置和动作表在 `src/config/cat-winter.ts`，静态图的分区在 `src/scripts/meadow-winter.ts`，静态小猫的位置在 `MeadowHero.astro` 的 `.winter-cat`，三处要一致；静态图的蹲猫要和图集第 0 帧出自同一张原图。测试会逐项核对。
- **减少动态**：系统要求减少动态时不下雪，手动点「恢复动态」后云和猫会动，雪仍不画。

## 首屏天空

天空按访客所在地此刻的真实天象变化。位置由服务端取 Cloudflare 按网络出口估算的经纬度，舍入到 0.1° 后写进首页的 `<meta name="sky-place">`（`src/server/platform/place.ts`），不弹定位请求，本站代码不保存、不写日志；取不到、或和浏览器时区差 3 小时以上（多半走了代理）时按时区推算。`src/config/meadow-clock.ts` 由位置和时刻算出当天日出日落，映射到场景时间（06:00 日出、18:30 日落）；`src/config/meadow-sky.ts` 的 `SKY_KEYFRAMES` 是一天里的配色，想调颜色改这里。本地加 `?skyTime=18:30` 可固定在某个场景时间，加 `?place=31.2,121.5&at=2026-08-13T13:30Z` 可查看任意地点和时刻。

夜空的计算在 `src/config/meadow-stars.ts`，绘制在 `src/scripts/night-sky.ts`，天黑时才下载。北半球朝正南、南半球朝正北，仰角约 0–62°；星、金星、火星、木星、土星、月亮的位置和月相、银河都是真实的（单元测试与 NASA Horizons 核对，误差小于 0.5°），太阳在画面里的路径为构图而定。日落后约 45 分钟到日出前约 45 分钟，小猫坐在屋脊上（`cat-summer.ts`、`cat-winter.ts` 里 `places.roof` 为落点）。

数据来源：

- 星表：[依巴谷星表](https://cdsarc.cds.unistra.fr/viz-bin/cat/I/239)（ESA 1997，SP-1200），由 `scripts/build-star-catalog.mjs` 压成 `star-catalog.ts`（逐帧绘制的亮星）和 `star-faint.ts`（V 等到 7.5 的暗星）。仙女座星系、猎户座大星云等几个肉眼可见的天体写在 `meadow-stars.ts` 的 `SMUDGES`。
- 银河贴图：由 `scripts/build-milky-way.py` 从 [Gaia DR3](https://www.cosmos.esa.int/gaia) 的恒星亮度算出，暗带是真实的尘埃。This work has made use of data from the European Space Agency (ESA) mission Gaia, processed by the Gaia Data Processing and Analysis Consortium (DPAC). 贴图和星表都按 [CC BY-NC 3.0 IGO](https://creativecommons.org/licenses/by-nc/3.0/igo/) 使用，不可商用。

点击天空的范围由 `src/config/meadow-scene.ts` 的 `SKY_OUTLINE` 决定；换了中景图要同步更新，单元测试会核对它和图片的轮廓。

点空白天空进 `/astro/`；点到此刻画面里画着的太阳、月亮、深空天体或银河，进对应的子专题。判定在 `src/config/sky-hit.ts`（纯函数，单元测试直接核对），阈值都在 `SKY_HIT`：天体要亮到肉眼看得出才算，进入和退出用两个数，边缘不会来回跳；银河的进入值保证它最多占整片天空的 35%，调低前先跑单元测试。悬停标签、地址同步和预取在 `src/scripts/sky-targets.ts`，指针碰到天空、并且此刻可能有目标时才下载；1.2 秒内没下载到就去 `/astro/#topics` 让人自己选。键盘和读屏激活一律进总览。首页朝正南取景，北半球看不到 M31，所以它主要从总览进入。

点天空后的抬头过渡在 `src/scripts/sky-flight.ts`：首屏画完、浏览器空闲时才下载；鼠标停在天空、键盘聚焦或按下时才预取要去的那一页，去总览或 M31 时才取 M31 照片。去太阳页不抬头，从点击处铺开暖色。终点画面与 `/astro/` 首屏共用 `M31Picture.astro`、`starfield-draw.ts` 和 `--photo-height`，改天文页首屏时一起改这些，浏览器测试会核对两边误差不超过 1 像素。暂停、减少动态、新标签页打开时都是普通跳转。

## 登录门槛

所有非公开静态页面（包括 `/`、`/astro/`、`/agn/` 及未来新增主题）默认由 `src/worker.ts` 拦截，未登录 303 跳转至 `/auth/login`。

## 注册

现在只接受邀请：管理员在 `/admin` 生成链接，一条只能注册一个账户，7 天内有效。要改成任何人都能注册，把 `cloudflare.config.ts` 和 `wrangler.jsonc` 里的 `REGISTRATION` 改成 `open`。

## 部署

合并到 `main` 后，GitHub Actions 会自动构建、运行全套测试、执行 D1 迁移并部署到 Cloudflare Workers。

`/agn/` 是示意动画，不是数值模拟；其中吸积盘和星空贴图由 AI 图像模型 Nano Banana 生成。
