# RoamTab · 漫签

Docker 部署的自托管起始页：聚合搜索、图标管理、文件夹拖拽、Docker 容器扫描、WebDAV 多端同步。

> 当前进度：**v0.3.9** —— 阶段 1–5 功能完成，并补齐本地账号与按账号数据隔离、管理员账号管理、浏览器书签导入、首次使用引导、Docker Hub / GHCR 多架构镜像发布与健康检查、单容器 `docker run` 部署（可选只读代理或直连 Docker Socket 容器扫描，支持发现结果多选批量添加为图标）、网络配置（按填写的外网 / 局域网 / 组网地址探测并自动补全图标地址，点击图标优先按当前检测到的网络环境打开）、图标背景自定义与透明、自由拖拽移动与右键合并文件夹、每行最多 16 个图标与图标去白边、编辑模式快速移动/删除、天气 / 日历小组件与高分辨率显示优化，以及图标盒子固定高度、滚轮分组切换、组件拖拽浮层与高分辨率字体优化，ESLint / 服务端单测覆盖率 / Dependabot 工程闭环。

## 键盘操作与可访问性

- 图标网格：`Enter` 打开链接（文件夹则为展开/折叠），`Space` 启动键盘拖拽，方向键选位，`Esc` 取消
- 右键菜单：打开后自动聚焦第一项，`↑/↓` 切换、`Home/End` 跳转、`Enter` 执行、`Esc` 关闭；多地址时「打开」直接按当前检测网络打开，「选择其他地址打开」「复制链接」子菜单支持 `→` 进入、`←`/`Esc` 返回，单地址时直接执行
- 弹窗（添加/编辑、固定、设置）：`Esc` 关闭，`Tab` 在弹窗内循环，关闭后焦点回到触发元素
- 搜索：`/` 聚焦搜索框，输入框内 `Tab` 切换搜索引擎，`Enter` 提交；可直接粘贴 URL 跳转
- 图标降级：favicon / 抓取 / 上传图标加载失败自动回退为首字母或内置图标；favicon 留空时自动尝试站点 `/favicon.ico`
- 新增图标支持三种图标来源：按地址抓取（站点 favicon / apple-touch-icon / og:image）、上传本地图片、填写图标链接（favicon URL），另可用内置 / 首字母图标；抓取按钮在填写地址后可用，成功后自动保存为本地图标
- 图标外观：设置中心「图标」可调整大小、形状、圆角、间距、名称样式；**图标背景**支持「跟随图标」或「自定义」纯色，并可调不透明度（0 即透明，只显示图标图形，品牌图标自动改用品牌色着色）；favicon / 上传图片类图标默认不叠加白底、边框与内边距，内置品牌与文件夹图标也去掉了描边；悬停只让图标轻抬放大，不再出现整块白色背景框；每行最多展示 16 个图标（超宽或小图标设置下也不会超过 16 列）


## 首次引导与浏览器书签导入

- **首次引导卡片**：新用户首屏显示非模态引导卡片，提供「新建图标」「导入浏览器书签」「自定义外观」「暂不需要」快捷入口（极简模式下不显示）；关闭状态记录在 `localStorage`（`roamtab:onboarding-dismissed`）。
- **浏览器书签导入**：在「设置 → 备份与恢复 → 从浏览器导入书签」选择浏览器导出的书签 HTML 文件（Chrome / Edge / Firefox / Safari 均支持），在浏览器内解析嵌套文件夹中的全部链接后导入；仅导入 `http(s)` 地址、按 URL 去重、缺标题回退为地址、单次最多 2000 条，解析逻辑在 `@roamtab/shared` 的 `parseBookmarkHtml`（含 5 项单测），导入走与备份相同的 `POST /api/import` 并按当前账号归属。

## 已实现的 WebDAV 同步（阶段 4）

- 合并正确性：HLC 记录级 LWW（整条覆盖）+ FolderOrder 结构整组采用 + 永久墓碑防复活 + 合并后一致性修复（孤儿挂根、环断开、orderIndex 规整）
- 冲突可追溯：字段级冲突与结构冲突写入 `conflict_log`，设置页「冲突日志」标签可查
- 同步协议：HEAD 探测 ETag → GET 拉取 → 合并 → PUT 带 If-Match；412 时重新拉取合并并重试（最多 3 次）
- 降级：服务端无 ETag 时自动退化为"拉取比对 + 不带 If-Match 推送"，并在状态卡片提示保障较弱
- 离线队列：节点变更写 `op_queue`（存操作），同步成功后清空；online 事件、定时轮询（30s，失败指数退避至 5min）自动触发
- 凭据安全：WebDAV 密码以 AES-256-GCM 加密存于 `app_secrets`（密钥为 `<DB_PATH>.key` 或 `ROAMTAB_SECRET_KEY`），旧版 `sync_state.etag` 明文在启动时自动迁移并抹除；API、导出与同步快照均不含明文
- 冲突日志保留最近 200 条；墓碑常态永久保留，仅数量超过 10000 时清理 180 天前的最旧项
- 合并引擎与地址策略均为纯函数：`@roamtab/shared` 53 项单测/属性测试覆盖收敛性、墓碑不复活、环修复、四范围优先级、可达性选择、设置兼容迁移与书签解析

## 已实现的容器扫描（阶段 3）

- 容器发现面板位于**设置中心 → 容器发现**分区：列出运行中容器的**名称与端口**，支持重新扫描与缓存读取（侧栏「容器」按钮或 `#dock` 直达）
- 一键固定：填访问地址后转为正式图标；按容器 ID 幂等，重复固定不会产生重复节点
- 极简只读代理：`docker-proxy/` 默认拒绝，仅放行 `GET /containers/json`，消除 inspect 端点泄露容器环境变量的风险
- 失败降级：代理不可达时扫描关闭并给出明确提示，不影响其它功能

## 已实现的拖拽（阶段 2）

- 根级图标排序与自由移动（拖拽后批量 `reorder` 持久化）；拖拽过程中网格图标不再实时挤动，落点完全由指针命中的格子/图标决定，避免位置漂移；自由布局下可拖到任意空白格子并保留原格子空位，拖到另一个链接图标上只调整位置/排序（悬停提示「松开移动到此」）
- 图标拖入文件夹：直接拖到文件夹图标或展开的文件夹面板上松手即可移入（悬停提示「松开移入文件夹」）
- 图标拖出文件夹：拖回根级图标上即可移出
- 合并为文件夹：右键根级链接图标 →「合并为文件夹…」，选择另一个链接图标确认（`POST /api/nodes/group`，所选目标在前、源图标在后，合并后弹出命名弹窗）；拖拽不再自动合并，避免挪位置时误触
- 编辑模式：右键图标 →「编辑模式」（原「编辑」更名为「编辑信息」），进入后点击图标不会打开链接，拖动可快速调整位置，每个图标右上角显示 × 可快速删除；顶部提示条「完成」或 `Esc` 退出
- 快速删除：删除采用本地乐观更新（删除文件夹时子节点立即提升到根级末尾），连续删除不再逐个全量刷新，服务端变更合并去抖后统一刷新一次
- 文件夹内排序：每个展开文件夹是独立排序区
- 文件夹展开/折叠（状态持久化）；删除文件夹时子节点自动移回根级
- 键盘拖拽（dnd-kit KeyboardSensor）与拖拽激活阈值（6px，避免误触）

## 地址范围：外网V4 / 外网V6 / 局域网 / 组网

- `Node.network` 字段（`public4 | public6 | lan | mesh`，迁移 `0003_node_network`，旧 `public` 按地址归一化为 V4/V6），引用于 shared 的 `NetworkScope`
- 添加/编辑图标与固定容器时可选四个范围：**外网V4**、**外网V6**（IPv6 字面量）、**局域网**（`10/192.168/172.16-31/169.254`、`.local/.lan/.home` 等）、**组网**（Tailscale `100.64-127` / `*.ts.net` / `fd7a:115c:a1e0:` 等）；外网补 `https://`，内网/组网补 `http://`
- `detectNetworkScope(url)` 按主机名推断范围，与当前选择不一致时表单给出「识别为 xx · 切换」快捷切换
- 搜索框直接粘贴地址时按推断范围补全协议并打开；`normalizeLinkUrl` 拒绝非 http(s) 地址
- 多地址：同一图标可同时保存四个范围的地址（`Node.urls`，迁移 `0005_node_urls`，`url` 为主地址、`network` 为主地址所属范围）；编辑弹窗分别编辑各自地址，已填写的范围带圆点标记
- **统一策略**：`ADDRESS_PRIORITY = ['lan','public4','public6','mesh']`（局域网 → 外网V4 → 外网V6 → 组网，最后组网），环境判定 `detectNetworkEnv`、探测顺序、地址选择、菜单展示共用这一份顺序；`pickNodeAddress` 优先使用当前检测到的网络环境（或用户手动指定的范围）对应地址，已明确环境但未配置该范围地址时回退到图标主地址（不因其它范围延迟更低而切到另一环境）；仅在尚未确定环境时按可达性延迟最低挑选
- **网络分析与延迟检测**：首屏按**设置 → 网络配置**中填写的各范围基础地址与节点配置的地址分级并发探测（`no-cors` GET，1.5s 超时），并请求服务端 `GET /api/network/client` 按客户端来源 IP 辅助判断当前所处范围（同网段 → 局域网、`100.64/10` → 组网、公网 → 外网），记录各范围最快 RTT 与检测时间；点击图标或右键「打开」时始终使用当前检测到的网络环境（或手动指定范围）对应地址，未配置该环境地址时回退到图标主地址，保证与左上角网络标识一致。左上角胶囊显示当前网络与延迟、信号色，可手动覆盖或「重测」。自动刷新 60s 有效期 + 失败指数退避至 5min，可见性/联网状态变化才触发重测，避免定时强制刷全部地址
- **网络配置（设置 → 网络配置）**：可填写外网V4 / 外网V6 / 局域网 / 组网下 NAS / 宿主机的基础访问地址（如 `http://192.168.2.11:3001`、`https://v4.example.com`、`[240e:3b7::1]`），自动补全协议并规范化 IPv6；外网V4 / 外网V6 走子域名反向代理，端口非必填且添加容器时不会自动追加或替换容器端口，局域网 / 组网地址需带 RoamTab 实际端口；网络检测优先探测这些地址，并辅以客户端 IP 判断（即使 HTTPS 页面被浏览器阻止探测 `http://` 局域网地址也能识别当前网络，反代请保留 `X-Forwarded-For` / `X-Real-IP`）；固定容器 / 批量添加时按已填写的网络配置为四个环境生成默认地址，局域网 / 组网使用配置地址的主机与容器已发布端口（配置地址中的端口会被容器端口替换，仅带路径的反代地址保持原样由用户补充），外网V4 / 外网V6 直接使用配置的子域名反代地址；自定义添加图标时四个网络环境地址默认为空，需要时可手动点「填入网络配置地址」或自行填写。适用于 fnOS / NAS 的 Docker 部署（通过反代域名或容器内地址访问时，自动推断主机不可靠的场景）。`Settings.network` 随设置保存、导出与快照，重置设置时保留。
- 右键菜单：单地址时「打开」「复制链接」为普通项直接执行；多地址时「打开」直接按当前网络地址执行（与点击图标一致），「选择其他地址打开」「复制链接」展开二级菜单，列出四个范围地址并标注延迟与当前网络
- 合并引擎的字段级冲突检测包含 `network` 与 `urls`；后端 create/update/restore 均校验枚举值并清洗地址表
- 工具函数：`normalizeNodeUrls`（清洗并按范围补全协议）、`withPrimaryUrl`（主地址写入地址表）、`resolveNodeAddresses`（解析可用地址）、`publicScopeOfUrl`（旧 `public` 归类）

## 图标分组

- 侧栏「添加分组」创建新分组（弹窗可命名，默认「分组 N」），创建后自动切换到新分组；双击底部分组指示点可重命名
- 鼠标滚轮在页面任意位置上下滚动都可在不同分组之间循环切换（弹窗/网格内容超出时保留内部滚动、到边界才切换分组）（420ms 冷却 + 累计阈值，触控板惯性不会连续翻页）；也可点击底部分组指示点切换
- 拖动根级图标（链接或整个文件夹）时，底部分组切换条变为目标分组栏，拖到对应分组胶囊上松手即可移入该分组（文件夹会连同子项一起迁移，追加到目标分组末尾）
- 分组切换条悬浮在底部一言上方（一言关闭时贴近底部），可在设置 → 布局 → 「显示分组切换」中关闭显示（`settings.showGroupSwitcher`，滚轮切换不受影响）
- `settings.groups` 保存分组列表（至少一个，默认 `default`）；`Node.groupId`（迁移 `0004_node_group`）标记所属分组，缺省或未知分组回落到第一个分组
- 新建图标 / 固定容器自动归入当前分组；合并成文件夹或移入文件夹时继承文件夹分组，删除文件夹后子项回到同一分组
- 合并引擎的字段级冲突检测包含 `groupId`；重置设置不会清空已建分组

## 小组件（天气 / 日历）

通过「添加图标 → 小组件」添加，与图标一样支持拖拽排序、分组、进入分组、编辑模式与备份/导出（迁移 `0011_widget_nodes`）；右键组件可切换 `1×1` / `2×2` / `4×2` 尺寸、打开详情或删除，点击组件直接打开详情。

- **天气**：数据来自 [Open-Meteo](https://open-meteo.com/)（Forecast / Air Quality / Geocoding），由服务端代理 `/api/widgets/weather`、`/api/widgets/cities` 并按坐标缓存 10 分钟（城市搜索 1 小时），前端缓存 5 分钟。`1×1` 显示城市与温度，`2×2` 增加天气图标、AQI 与当日最高/最低，`4×2` 增加未来 6 日预报；详情页支持搜索切换城市、搜索框右侧「定位」按钮获取当前定位（服务端 `/api/widgets/reverse-geocode` 反查中文地名，需通过 HTTPS 或 localhost 访问才能使用浏览器定位）、逐小时气温折线、7 日预报及湿度 / 气压 / 降水 / 日出日落 / 体感 / 风力。需能访问 Open-Meteo 才能获取实时天气，失败时组件显示提示，不影响其余功能。
- **日历**：公历、农历、干支纪年/月/日、生肖、二十四节气与传统/法定节日由本地 `lunar-javascript` 计算（完全离线可用）；法定节假日与调休（「休 / 班」标记）内置 2025～2027 年国务院办公厅安排，未收录年份不臆测调休。`1×1` 显示周几与日期，`2×2` 显示年月、大号日期、第几天/第几周与农历，`4×2` 增加当月月历；详情页支持切换年月、「返回今天」、今天标识、节假日跳转、「全年放假安排」视图，以及生肖、星座、月相、物候、宜忌、喜神/阳贵神/阴贵神方位、冲煞、纳音、彭祖百忌等黄历信息。
- 组件代码按需懒加载（黄历计算 chunk 不会进入首屏主包）。

## 视觉风格

- 对齐 iTab 的明亮通透风格：天空蓝渐变 + 雪山层次壁纸（5 套预设，支持上传或外链自定义图片，失败自动回退）、白色磨砂搜索胶囊、无胶囊的轻量日期与底部一言、透明圆角文件夹磁贴、右侧玻璃工具栏
- 内置品牌图标共 168 个站点：125 个已固化为官方品牌 SVG（ChatGPT / 抖音 / 飞书 / WPS / QQ 邮箱 / 百度网盘 / DeepSeek / 淘宝 / CSDN 等，构建时内联、运行时零外网依赖），其余无官方矢量源的站点使用品牌色渐变字块
- 深色主题自动切换为深色玻璃控件；设置中心为右侧抽屉，弹窗统一 Portal 到 `body` 并使用弹窗栈

## 技术栈

- 前端：React 18 + Vite + TypeScript + Tailwind CSS + Zustand
- 后端：Fastify + TypeScript + better-sqlite3 + Drizzle ORM
- 包管理：pnpm workspace（Node ≥ 22）
- 加载策略：设置中心、网址导航、编辑弹窗按交互懒加载；首屏主包约 113KB gzip（拆分前 192KB）；初始 20 个图标即热门站点品牌，品牌 chunk（约 74KB gzip，含 125 个固化品牌 SVG）随首屏加载，其余站点品牌按需补齐

## 本地开发

```bash
# 安装依赖（corepack 提供 pnpm）
corepack pnpm install

# 启动前后端（前端 5173，后端 3001）
corepack pnpm dev

# 打开 http://localhost:5173
```

开发模式下 Vite 会把 `/api` 代理到后端，无需配置 CORS。

## 类型检查、测试与构建

```bash
corepack pnpm lint             # ESLint 9 flat config（TypeScript + React Hooks）
corepack pnpm typecheck        # 三端 tsc --noEmit
corepack pnpm test             # shared 38 项单测/属性测试 + server 50 项单测（v8 覆盖率阈值：行/语句 90%、函数 90%、分支 80%）
corepack pnpm build            # shared / server / web
corepack pnpm test:e2e         # Playwright E2E（系统 Chrome，独立 DB 与 3100/3101 端口）
corepack pnpm verify           # 以上步骤一次跑完
```

合并引擎的属性测试（fast-check）会随机生成操作序列，验证任意顺序下多端收敛、墓碑不复活、修复后树无环——这是同步正确性的主要保障，改动合并逻辑后务必运行。服务端单测（`apps/server/test/`，Vitest）覆盖账号服务（注册认领、管理员边界、禁用/删除、恢复码、限流）、WebDAV 客户端与同步主流程（412 重试、降级、owner 隔离、自动同步退避）、图标存储与抓取（SSRF 拒绝、重定向、候选优先级）、凭据加密与 HLC。GitHub Actions（`.github/workflows/ci.yml`）在 push / PR 时执行 lint → typecheck → test → build → E2E → Docker 镜像构建校验，并上传服务端覆盖率报告；`.github/dependabot.yml` 每周检查 npm 与 Docker 依赖、每月检查 GitHub Actions。E2E 共 29 项，分两个套件——主套件 23 项覆盖首屏、初始图标 seed、按地址抓取图标、API 边界、凭据脱敏、单/多地址右键菜单、畸形请求拒绝、按需加载、上传图标、PWA 离线快照、状态推送、搜索与设置中心、浏览器书签导入、容器发现多选批量添加、网络配置与探测/容器四环境默认地址、客户端 IP 辅助识别、点击与右键打开按当前检测网络环境、图标背景自定义透明、自由拖拽移动与右键合并文件夹、每行最多 16 个图标、编辑模式与快速删除、整页无滚动条；账号套件 6 项（`e2e/accounts.spec.ts`，独立 3101 端口、每次重建的账号测试库）覆盖注册/登录、恢复码重置密码、改密与重新生成恢复码、会话守卫、账号数据隔离与管理员账号管理、前端弹窗流程。使用 `.workbuddy/tmp/e2e/` 下的独立数据库，不影响本地预览数据。

## 数据库迁移

迁移唯一真源是 `apps/server/src/db/migrations.ts`，由 `applyMigrations()` 在**服务启动**与 `corepack pnpm db:migrate` CLI 中共用；版本号记录在 `schema_migrations`。`drizzle.config.ts` 只用于开发者查看 schema 差异，不作为迁移入口。

## 生产运行（单容器）

```bash
# 1. 构建
corepack pnpm -r build

# 2. 后端同时托管前端产物
cd apps/server
NODE_ENV=production \
WEB_DIST_DIR=../web/dist \
DB_PATH=./data/roamtab.db \
PORT=3001 \
node dist/index.js
```

访问 `http://localhost:3001`。SQLite 数据库位于 `apps/server/data/roamtab.db`。

## 单容器 Docker 部署（docker run）

只需要应用本体、不需要容器扫描时，可以直接用 `docker run` 启动（镜像支持 `linux/amd64` 与 `linux/arm64`）：

```bash
docker run -d --name roamtab \
  -p 3001:3001 \
  -v roamtab-data:/app/data \
  --restart unless-stopped \
  iamplusdev/roam-tab:latest
```

访问 `http://localhost:3001`。镜像已内置 `HEALTHCHECK`（30 秒探测 `/api/health`），`docker ps` 的状态列会显示 `healthy`。

- **数据持久化**：`/app/data` 保存全部数据（SQLite 数据库、`roamtab.db.key` 密钥、`icons/` 图标），`-v roamtab-data:/app/data` 不能省略。升级时重新拉取镜像，删除旧容器后用同一条 `docker run` 命令重建即可保留数据：

  ```bash
  docker pull iamplusdev/roam-tab:latest
  docker rm -f roamtab
  # 再用上面的 docker run 命令启动
  ```

- **使用宿主机目录**（便于直接备份与迁移机器）：把挂载参数改为 `-v /volume1/docker/roamtab-data:/app/data`，目录需可写。
- **可选环境变量**：在命令中追加 `-e`，例如启用访问令牌与固定密钥：

  ```bash
  docker run -d --name roamtab -p 3001:3001 \
    -v roamtab-data:/app/data --restart unless-stopped \
    -e ROAMTAB_API_TOKEN=change-me \
    -e ROAMTAB_SECRET_KEY=<64位hex或base64的32字节密钥> \
    iamplusdev/roam-tab:latest
  ```

  其它变量（`ROAMTAB_ACCOUNTS`、`ROAMTAB_ALLOWED_ORIGINS`、`ROAMTAB_BASE_PATH` 等）见下方「关键环境变量」。
- **使用宿主机其他端口**：端口映射格式是 `-p <宿主机端口>:<容器端口>`，容器内固定监听 `3001`，只需改冒号左侧，例如 `-p 8080:3001` 后访问 `http://<宿主机IP>:8080`；Compose 则设置 `ROAMTAB_PORT=8080`（映射右侧仍为 3001）。不要只改 `-e PORT=...` 而不同步右侧映射；应用内页面、API 与健康检查都跟随当前访问地址，不依赖固定端口。

  如果映射后仍无法访问，按以下顺序排查：

  1. `docker port roamtab` 确认映射存在（应输出 `3001/tcp -> 0.0.0.0:8080`）。修改端口后必须删除并重建容器（`docker rm -f roamtab` 后重新 `docker run`，或 `docker compose up -d`），直接 `docker start` 旧容器或只改 compose 文件不会更新端口映射。
  2. 在宿主机执行 `curl -I http://127.0.0.1:<端口>/api/health`，返回 `200` 说明应用正常，问题在网络 / 浏览器侧；若失败查看 `docker logs --tail 50 roamtab` 与 `docker ps` 中的健康状态。
  3. 确认宿主机端口未被其他程序占用：Linux 用 `ss -lntp | grep :<端口>`，Windows 用 `netstat -ano | findstr :<端口>`；被占用时换一个端口或停掉占用进程。
  4. 从局域网其他设备访问时，确认映射没有写成 `-p 127.0.0.1:8080:3001`（那样只有本机能连），并放行宿主机防火墙；访问 `http://<宿主机局域网IP>:<端口>`。
  5. 前面还有反向代理时，若保存等写操作返回 403「跨源写操作被拒绝」，把浏览器地址栏的完整来源（含端口）加入 `ROAMTAB_ALLOWED_ORIGINS`。
  6. 如果该地址端口以前运行过其他带 Service Worker 的应用，旧缓存可能拦截页面：在浏览器开发者工具中注销该来源的 Service Worker（或清除站点数据 / 换一个端口）后重试。
- **容器扫描（可选）**：单容器默认不包含 `docker-socket-proxy`，容器扫描会自动禁用，其余功能不受影响。想保留容器扫描时，只需额外启动一个只读代理容器，并让应用通过 `ROAMTAB_DOCKER_PROXY_URL` 指向它：

  ```bash
  # 1. 创建专用网络（默认 bridge 下容器名无法互相解析，必须使用自定义网络）
  docker network create roamtab-net

  # 2. 启动极简只读代理：仅放行 GET /containers/json，不映射任何主机端口，docker.sock 只读挂载
  #    无需构建镜像：用官方 node 镜像直接运行仓库里的 docker-proxy/server.mjs
  #    （在仓库根目录执行；也可把 server.mjs 拷到任意目录后把挂载源改成该路径）
  docker run -d --name roamtab-docker-proxy --network roamtab-net \
    --restart unless-stopped --read-only \
    -v /var/run/docker.sock:/var/run/docker.sock:ro \
    -v "$PWD/docker-proxy/server.mjs:/app/server.mjs:ro" \
    -w /app -e PROXY_PORT=2375 \
    node:22-slim node server.mjs
  #    也可以本地构建后运行：docker build -t roamtab-docker-proxy ./docker-proxy
  #    docker run -d --name roamtab-docker-proxy --network roamtab-net --restart unless-stopped \
  #      --read-only -v /var/run/docker.sock:/var/run/docker.sock:ro roamtab-docker-proxy

  # 3. 启动应用并指向代理（其余参数与上面的单容器命令一致）
  docker run -d --name roamtab --network roamtab-net \
    -p 3001:3001 \
    -v roamtab-data:/app/data \
    -e ROAMTAB_DOCKER_PROXY_URL=http://roamtab-docker-proxy:2375 \
    --restart unless-stopped \
    iamplusdev/roam-tab:latest
  ```

  访问 `http://localhost:3001` 后，在「发现」（容器扫描）面板点扫描即可；也可用 `curl "http://localhost:3001/api/scan/containers?refresh=1"` 验证，应返回 `"ok":true` 及运行中的容器列表。若 Docker Socket 路径不是 `/var/run/docker.sock`（如 rootless 或 NAS 自定义路径），修改代理的挂载源即可；代理不映射主机端口，只能从 `roamtab-net` 内部访问。如果不想维护代理容器，直接用下方 Compose 部署即可。

  **方式 B：直接挂载 Docker Socket（⚠️ 不推荐，风险自负）**

  如果确实只想运行一个容器，可以显式设置 `ROAMTAB_DOCKER_SOCKET` 并挂载 `docker.sock`：RoamTab 会通过 Unix Socket 直接调用 Docker 的 `GET /containers/json`，不再需要代理容器。该开关默认关闭，只有显式配置才会启用。

  ```bash
  docker run -d --name roamtab \
    -p 3001:3001 \
    -v roamtab-data:/app/data \
    -v /var/run/docker.sock:/var/run/docker.sock:ro \
    -e ROAMTAB_DOCKER_SOCKET=/var/run/docker.sock \
    --restart unless-stopped \
    iamplusdev/roam-tab:latest
  ```

  > **⚠️ 安全风险**：`/var/run/docker.sock` 是 Docker Engine 的完整控制面，拿到它基本等价于拥有宿主机 root 权限（可创建特权容器、挂载宿主机任意目录、进入任意容器）。`:ro` 只读挂载只限制 socket 文件本身，**不会**限制通过已连接 socket 发起的 API 调用；挂载之后，本容器内能执行代码的任何进程都能控制宿主机 Docker。RoamTab 只向它发送 `GET /containers/json`，但应用一旦出现远程代码执行、SSRF 等漏洞，攻击者即可借此接管宿主机。因此该方式**仅建议在可信的单用户内网或仅本机自用时启用**；多用户、公网或 NAS 共享环境请使用方式 A 的只读代理或 Compose 部署。`ROAMTAB_DOCKER_SOCKET` 与 `ROAMTAB_DOCKER_PROXY_URL` 同时配置时以 socket 为准（不建议同时配置）；支持 `unix:///var/run/docker.sock` 写法与 Windows 命名管道。

## Docker Compose 部署（含容器扫描）

根目录 `docker-compose.yml` 同时启动应用与极简只读代理：

```bash
# 方式一：本地构建
docker compose up -d --build

# 方式二：直接拉取已发布镜像（Docker Hub）
export ROAMTAB_IMAGE=iamplusdev/roam-tab:latest
docker compose pull roamtab
docker compose up -d --no-build
# 访问 http://localhost:3001（生产建议只监听内网并经反代暴露）
```

代理服务 `docker-proxy/` 只读挂载 `/var/run/docker.sock`，不映射主机端口，仅放行 `GET /containers/json`；应用的 `ROAMTAB_DOCKER_PROXY_URL` 指向它。若 NAS 环境无法挂载 docker.sock，容器扫描会自动禁用，其余功能不受影响。如果不需要容器扫描、想用更轻量的单容器方式，见上方「单容器 Docker 部署（docker run）」。

Compose 支持两个覆盖变量：

| 变量 | 默认值 | 说明 |
| :-- | :-- | :-- |
| `ROAMTAB_PORT` | `3001` | 宿主机监听端口 |
| `ROAMTAB_DATA_DIR` | 命名卷 `roamtab-data` | 数据目录；默认用固定命名卷（SQLite WAL 在跨系统挂载上不可靠）。例如 `ROAMTAB_DATA_DIR=/volume1/docker/roamtab-data docker compose up -d` |

数据持久化说明：

- 所有持久化数据都在容器内 `/app/data`：SQLite 数据库（`roamtab.db` 及 WAL 文件）、WebDAV 密码加密密钥 `roamtab.db.key`、上传/抓取图标 `icons/`、上传壁纸 `wallpapers/`，账号、设置、备份快照存在数据库中。
- Compose 数据卷名固定为 `roamtab-data`（`name: roamtab-data`，不受项目目录名影响）。`docker compose down`、重建容器、`docker compose pull && up -d --no-build` 升级镜像、重新安装 Compose 项目（只要不删除卷）都不会丢失数据；数据库迁移在启动时自动执行。
- **会清空数据**的操作：`docker compose down -v`、`docker volume rm roamtab-data`、`docker system prune --volumes`；以及用 `docker run` 运行时忘记挂载 `-v roamtab-data:/app/data`。重新安装/迁移机器前请先备份（或把 `ROAMTAB_DATA_DIR` 指向宿主机固定目录）。
- 旧版 Compose（卷名为 `<项目目录名>_roamtab-data`，如 `roam-tab_roamtab-data`）升级到固定卷名时，可先复制旧卷数据：

```bash
docker compose down
docker volume create roamtab-data
docker run --rm -v <旧卷名>:/from:ro -v roamtab-data:/to alpine sh -c 'cp -a /from/. /to/'
docker compose up -d
```

数据备份（默认命名卷）：

```bash
# 在容器运行时从容器内拷出数据库（WAL 模式建议先停容器或用 sqlite3 .backup）
docker compose stop roamtab
docker run --rm -v roamtab-data:/data -v "$PWD:/backup" alpine \
  tar -czf /backup/roamtab-backup.tar.gz -C /data .
docker compose start roamtab
```

也可以在「设置」里用导出功能（`GET /api/export`）导出 JSON 快照，导出文件不含 WebDAV 密码。

构建提示（受限网络）：

- 拉取 `node:22-slim` 慢或超时：先用镜像源拉取再打成同名标签，例如 `docker pull docker.1panel.live/library/node:22-slim && docker tag docker.1panel.live/library/node:22-slim node:22-slim`
- `apt-get` 默认使用阿里云 Debian 镜像源；海外环境可用 `--build-arg APT_MIRROR=deb.debian.org` 覆盖（`docker compose build --build-arg APT_MIRROR=deb.debian.org`）
- WSL 内 Docker daemon 若配置了不可达的 `HTTP_PROXY`，daemon 拉镜像会超时；请改用可用的代理地址或移除该代理配置（`/etc/systemd/system/docker.service.d/`）

### 已发布镜像与升级

CI/CD 分两部分：

- **CI（`.github/workflows/ci.yml`）**：每次 push / PR 在 lint、类型检查、单测、构建与 E2E 全部通过后，额外执行一次单架构镜像构建（`push: false`，`linux/amd64`），用于校验 Dockerfile 与依赖可正常打包。
- **CD（`.github/workflows/release.yml`）**：推送 `v*` 标签后构建 `linux/amd64` + `linux/arm64` 双架构镜像，同时推送到 **Docker Hub**（`iamplusdev/roam-tab`）与 **GHCR**（`ghcr.io/iamplusdev/roam-tab`），每次推送都会带上版本号标签（如 `0.3.9`）、次版本号与 `latest`（预发布标签不覆盖 `latest`），并用 `README.dockerhub.md` 更新 Docker Hub 仓库描述与完整 README；不创建 GitHub Release。Compose 内置健康检查（`/api/health`，30 秒间隔），`docker compose ps` 会显示 `healthy` / `unhealthy`。

发布凭据在 GitHub 仓库的 **Settings → Secrets and variables → Actions** 中配置（Variables 与 Secrets 均可，Variables 优先）：

| 名称 | 必填 | 说明 |
| :-- | :-- | :-- |
| `DOCKERHUB_USERNAME` | 否 | Docker Hub 用户名，缺省回退为 `iamplusdev`（兼容别名 `DOCKER_USERNAME`） |
| `DOCKERHUB_TOKEN` | 是 | Docker Hub Access Token（建议 Read/Write/Delete 权限，用于推送镜像及更新仓库描述；兼容别名 `DOCKER_TOKEN`）。未配置时工作流会给出警告并仅推送 GHCR |
| `DOCKERHUB_REPOSITORY` | 否 | 镜像仓库名，缺省 `iamplusdev/roam-tab` |

```bash
# 用发布镜像运行（不本地构建），Docker Hub 与 GHCR 任选其一
export ROAMTAB_IMAGE=iamplusdev/roam-tab:v0.3.9
# 或：export ROAMTAB_IMAGE=ghcr.io/iamplusdev/roam-tab:v0.3.9
docker compose pull roamtab
docker compose up -d --no-build
```

Docker Hub 仓库页的完整说明由 `README.dockerhub.md` 维护：push 到 `main` 或发布 `v*` 标签时都会自动同步仓库描述与 README（Docker Hub 短描述上限约 100 字节，修改时请保持简短）。

升级步骤（数据库迁移在服务启动时自动执行，版本记录在 `schema_migrations`）：

1. 先备份数据（数据库、`<DB_PATH>.key`、`data/icons/` 与 `data/wallpapers/`，见上方备份命令）；
2. 把 `ROAMTAB_IMAGE` 改为新版本并 `docker compose pull roamtab`，或 `docker compose up -d --build` 本地重建；
3. `docker compose up -d` 后用 `docker compose ps` 确认 `healthy`，并检查 `/api/health` 与页面数据；
4. 回滚：迁移只向前执行，若新版本已执行了不兼容迁移，请停容器后用升级前备份恢复整个数据目录，再把镜像换回旧版本；仅回退镜像而保留新库可能导致启动失败。

## 反向代理部署

应用本身只监听内网端口，由反向代理终结 TLS 并对外提供访问。推荐**子域名**方式。

关键环境变量：

| 变量 | 默认值 | 说明 |
| :-- | :-- | :-- |
| `PORT` | `3001` | 监听端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `DB_PATH` | `./data/roamtab.db` | SQLite 路径 |
| `WEB_DIST_DIR` | 自动解析到 `apps/web/dist` | 前端产物目录 |
| `ROAMTAB_BASE_PATH` | `/` | 反代子路径前缀（进阶，推荐留空用子域名） |
| `ROAMTAB_DOCKER_PROXY_URL` | 空（扫描禁用） | 容器扫描（推荐）：极简只读代理地址，如 `http://docker-socket-proxy:2375` |
| `ROAMTAB_DOCKER_SOCKET` | 空（不启用） | ⚠️ 高风险：直接连接 Docker Unix Socket 的路径（如 `/var/run/docker.sock`，支持 `unix://` 前缀），显式设置后才启用且优先于 `ROAMTAB_DOCKER_PROXY_URL`；相当于把宿主机 Docker 控制权交给本容器，仅限可信单用户环境，详见「单容器 Docker 部署」的方式 B 风险说明 |
| `ROAMTAB_API_TOKEN` | 空（不鉴权） | 可选 API 访问令牌；设置后所有 `/api/*` 请求（health 除外）须带 `Authorization: Bearer <token>`，前端首次 401 会弹窗输入并保存在本设备 |
| `ROAMTAB_ALLOWED_ORIGINS` | 空 | 允许跨域写操作的来源白名单（逗号分隔，如 `https://a.example.com,https://b.example.com`）；`*` 表示完全放行 |
| `ROAMTAB_STRICT_ORIGIN` | `1`（开启） | 设为 `0` 关闭写操作同源 Origin 校验（回到旧版全放行行为） |
| `ROAMTAB_SECRET_KEY` | 空（自动生成） | WebDAV 密码加密密钥，32 字节（64 位 hex 或 base64）；留空时自动生成到 `<DB_PATH>.key` |
| `NODE_ENV` | 非 `production` 即为开发模式 | 生产设为 `production` |
| `LOG_LEVEL` | `info` | 日志级别 |

若必须用子路径（如 `/roamtab`），前端构建和后端路由需使用同一个 `ROAMTAB_BASE_PATH`，并在反代层把该前缀转发到后端。详见技术方案文档第 6.1 节。

### Caddy 示例（子域名，自动 HTTPS）

```caddyfile
roamtab.example.com {
    reverse_proxy 127.0.0.1:3001
}
```

### Nginx 示例（子域名，由 certbot 等管证书）

```nginx
server {
    listen 443 ssl http2;
    server_name roamtab.example.com;

    ssl_certificate     /etc/letsencrypt/live/roamtab.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/roamtab.example.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

### 子路径示例（进阶，如 `https://nas.example.com/roamtab/`）

1. 构建前端时设置 `ROAMTAB_BASE_PATH=/roamtab`（Vite `base` 同步），运行时环境变量保持一致；
2. 反代把 `/roamtab/` 前缀原样转发到后端（不要剥掉前缀）；
3. 后端已开启 `trustProxy`，真实客户端 IP 与协议由 `X-Forwarded-*` 识别。

```nginx
location /roamtab/ {
    proxy_pass http://127.0.0.1:3001/roamtab/;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

> 访问控制：默认对**写操作**做同源 `Origin` 校验（允许 curl 等无 Origin 的请求），跨域读与静态资源仍全放行。公网暴露时建议启用本地账号或叠加反代层 Basic Auth（Caddy `basicauth`、Nginx `auth_basic`）／仅内网 VPN 访问；需要第三方前端跨域写入时配置 `ROAMTAB_ALLOWED_ORIGINS`。WebDAV 密码用 AES-256-GCM 加密存于 `app_secrets`，密钥默认在 `<DB_PATH>.key`，**备份数据库时请一并备份该密钥文件**，否则重启后需重新填写密码。

### 本地账号（可选）

账号数据全部保存在本地 SQLite，无邮件服务、无云端依赖。**每个账号拥有相互隔离的独立工作区**（图标、分组设置、上传图标、备份快照、WebDAV 配置与同步状态均按账号隔离，互相不可见）；首个注册的账号为**管理员**，并自动继承无账号时期的本地数据，之后注册/创建的账号各自获得一份初始热门图标：

| 环境变量 | 默认 | 说明 |
| :-- | :-- | :-- |
| `ROAMTAB_ACCOUNTS` | `auto` | `auto`：无账号时开放访问，注册首个账号后自动要求登录；`1`：始终要求登录；`0`：关闭账号体系 |
| `ROAMTAB_ALLOW_REGISTRATION` | `auto` | `auto`：仅允许创建首个账号；`1`：允许任何人注册多个账号；`0`：禁止自助注册 |

- **管理员**：在账号中心可查看所有账号及其图标数量、新建成员账号（生成一次性恢复码）、禁用/启用成员（禁用后立即下线且不可登录）、为成员重置恢复码、删除成员及其全部数据；不能禁用或删除当前登录账号，且始终保留至少一个可用管理员。
- **密码**：`scrypt` 加盐哈希（16B 盐 / 64B 派生），不存明文；会话令牌仅以 SHA-256 哈希落库，浏览器侧使用 `HttpOnly; SameSite=Lax` Cookie（也支持 Bearer 令牌供 API 调用）。
- **忘记密码**：注册时一次性下发**恢复码**（服务端仅存哈希，不提供邮件找回），在「重置密码」页用「用户名 + 恢复码 + 新密码」自助重置，重置后所有设备会话失效；已登录可在账号中心修改密码或重新生成恢复码。
- **防爆破**：登录 / 注册 / 重置按客户端 IP 限流（60 秒内最多 12 次）。
- 可选叠加 `ROAMTAB_API_TOKEN`（设备令牌）使用；两者同时开启时须先通过设备令牌校验，再完成账号登录。
- **升级兼容**：迁移 `0009_owner_scope` 为所有工作区表增加 `owner_id`，旧数据归属本地工作区 `local`，首个账号注册时整体认领（含 WebDAV 密码迁移），升级不丢数据；无账号模式仍使用 `local` 工作区，行为不变。

## API 概览

| 方法 | 路径 | 说明 |
| :-- | :-- | :-- |
| GET | `/api/nodes` | 节点列表 |
| POST | `/api/nodes` | 新建节点 |
| PATCH | `/api/nodes/:id` | 更新节点 |
| DELETE | `/api/nodes/:id` | 软删除（写墓碑） |
| POST | `/api/nodes/reorder` | 批量排序（阶段 2 使用） |
| GET | `/api/scan/containers?refresh=1` | 容器扫描（不带 refresh 读缓存） |
| POST | `/api/discoveries/:id/pin` | 固定发现项为图标（幂等） |
| GET / PUT | `/api/settings` | 设置（WebDAV 密码脱敏，经 `webdavPassword` 单独保存） |
| GET / POST | `/api/export` · `/api/import` | 导入导出（带 schemaVersion） |
| POST | `/api/sync/pull` · `/api/sync/push` | 执行一次完整同步（拉取+合并+推送） |
| GET | `/api/sync/status` | 同步状态、ETag、能力探测、冲突数、待同步操作数 |
| GET | `/api/sync/conflicts` | 冲突日志 |
| POST | `/api/icons` | 上传图标（base64，≤512KB，按内容哈希去重） |
| POST | `/api/icons/fetch` | 按网址抓取图标（解析 favicon / apple-touch-icon / og:image，仅 http(s)） |
| GET | `/api-icons/:ref` | 读取上传 / 抓取图标（按账号校验归属，`Cache-Control: private`） |
| GET | `/api/events` | SSE 变更推送（写操作 / 后台同步完成后按需刷新） |
| GET | `/api/health` | 健康检查 |
| GET | `/api/auth/state` | 账号状态（是否启用/需登录/可注册/当前用户） |
| POST | `/api/auth/register` · `/api/auth/login` · `/api/auth/logout` | 注册（一次性返回恢复码）／登录／登出 |
| GET | `/api/auth/me` | 当前登录用户 |
| POST | `/api/auth/reset-password` | 用户名 + 恢复码重置密码（吊销全部会话） |
| POST | `/api/auth/change-password` · `/api/auth/recovery-code` | 已登录修改密码／重新生成恢复码 |
| GET / POST | `/api/auth/users` | 管理员：查看账号列表／新建成员账号（一次性返回恢复码） |
| PATCH / DELETE | `/api/auth/users/:id` | 管理员：禁用或启用成员／删除成员及其全部数据 |
| POST | `/api/auth/users/:id/recovery-code` | 管理员：为成员重置恢复码 |

## 文档

- `docs/RoamTab 软件设计文档（初版 v0.1）.md`：原始设计
- `docs/RoamTab 技术方案（v0.2 收敛版）.md`：当前执行方案

## 离线可用、上传图标与实时更新

- **PWA**：`manifest.webmanifest` + `sw.js` 缓存页面与静态资源（API、`/api-icons/` 与 `/api-wallpapers/` 永不缓存），可安装为独立窗口应用。
- **本地快照**：每次成功加载后把节点与脱敏设置写入 localStorage；服务不可达时以最近快照渲染首屏并显示「当前离线（只读浏览）」，避免白屏，恢复后可点「重试连接」。离线不做写队列，避免与 HLC 同步产生冲突。
- **上传图标**：编辑弹窗的「图标来源 → 上传图标」支持 PNG / JPEG / WebP / GIF / SVG（≤512KB），服务端校验文件魔数、按 SHA-256 哈希去重存到 `data/icons/`，元数据记入 `icon_files`。**图标文件不纳入 WebDAV 快照**（技术方案 13.2 待定项结论），其它设备缺文件时自动降级为首字母图标。
- **上传壁纸**：设置 → 主题/壁纸 → 预览图下「上传图片」支持 PNG / JPEG / WebP / GIF / AVIF / SVG（≤8MB），服务端校验文件魔数、按 SHA-256 哈希去重存到 `data/wallpapers/`，元数据记入 `wallpaper_files` 并按账号隔离；上传后自动应用，遮罩与模糊度设置同样生效。也可以继续填写外部图片 URL。**壁纸文件同样不纳入 WebDAV 快照**，仅同步 `wallpaper.imageUrl` 引用，其它设备缺少本地文件时自动回退预设壁纸。
- **按地址抓取图标**：新增图标弹窗填写访问地址后点「根据地址抓取图标」，服务端请求页面解析 `link[rel*=icon]`、`apple-touch-icon`、og:image 并回退 `/favicon.ico`，按分值依次下载、校验魔数后存入本地图标库（与上传共用去重）；支持 ICO / PNG / JPEG / WebP / GIF / SVG，限制重定向与响应大小，拒绝云元数据地址，内网 / 组网站点可抓取（该接口受 API token 与同源 Origin 保护）。
- **状态推送**：服务端在写操作与后台 WebDAV 同步完成后经 SSE 广播变更，前端合并 250ms 内的事件后按需刷新，取代定时全量轮询；断线按 1s → 30s 指数退避重连。

## 数据说明

- 首次启动自动写入「添加图标 → 热门」分类的前 20 个站点作为初始图标（与 `@roamtab/shared` 的 `HOT_SITE_SEEDS` 单一来源），数据库非空时不重复写入。
- `data/roamtab.db`（SQLite）、`data/roamtab.db.key`（凭据加密密钥）、`data/icons/`（上传图标）、`data/wallpapers/`（上传壁纸）都属于本地资产，备份时需一并保留。
- 每次节点变更都会写入 `op_queue`（离线队列基础）和 HLC 时间戳，为阶段 4 的 WebDAV 同步预留。
