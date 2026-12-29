# Changelog

本项目遵循 [语义化版本](https://semver.org/lang/zh-CN/)，格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)。

## [Unreleased]

### 新增

- **点击图标按最低延迟打开**：配置网络后，网络检测会测量各可达范围的实测延迟；点击图标或右键「打开」时在可达地址中选择延迟最低的地址，延迟相同时按 局域网 → 外网V4 → 外网V6 → 组网 兜底，手动指定范围仍优先。网络标识下拉与文案同步说明该策略。新增 shared 单测与 Playwright E2E 用例。

### 修复

- **容器固定使用配置地址 + 容器端口**：配置的网络地址带端口（如 RoamTab 自身的 `192.168.2.11:3001`）时，固定单个容器 / 批量添加会用容器已发布端口替换该端口（协议默认端口省略），只带路径的反代地址保持原样由用户补充；新增 shared 单测并补充 E2E 校验。
- **网络检测更准确**：新增 `GET /api/network/client` 返回服务端观测到的客户端 IP 候选（`X-Forwarded-For` / `X-Real-IP` / 连接地址），前端结合网络配置按同网段 / 组网 / 公网推断当前网络范围（shared 新增 `classifyClientIp`）。当 HTTPS 页面被混合内容限制无法探测 `http://` 局域网 / 组网地址，或局域网地址漏写端口导致探测失败时，仍能正确识别当前网络，并用本次请求耗时兜底延迟；图标地址选择与右键菜单同步结合推断出的范围与实测延迟选地址。网络配置页补充局域网 / 组网需带实际端口的提示。新增 shared 单测、服务端接口单测与 Playwright E2E 用例。

## [0.3.4] - 2026-12-28

### 新增

- **网络配置**：设置中心新增「网络配置」分区，可填写外网V4 / 外网V6 / 局域网 / 组网对应 NAS / 宿主机的基础访问地址（支持带端口或路径的反代地址，自动补全协议与 IPv6 方括号）；网络检测会优先探测这些地址，不再依赖图标已有地址；容器固定、批量添加与自定义添加图标时自动填入对应范围的基础地址并自动追加已发布端口，剩余路径 / 端口由用户补充；`Settings.network` 参与设置保存、导出与快照，重置设置时保留。新增网络配置 shared 单测与 Playwright E2E 用例。

### 变更

- 版本号统一升至 `0.3.4`；发布镜像起包含网络配置功能（适配 fnOS 等 NAS 的 Docker 部署）。

## [0.3.3] - 2026-12-25

### 新增

- **容器发现多选批量添加**：扫描结果支持逐项勾选 / 全选后「批量添加」为图标，弹窗按当前访问主机与容器已发布端口自动生成访问地址（本机回环与单标签主机名默认按局域网 http 处理），可切换地址范围并逐条修改；未发布端口的容器可手动填写反代等地址，校验失败会定位到具体行；逐个提交后统一刷新，已固定容器自动跳过。新增 Playwright E2E 用例覆盖勾选、默认地址生成、手动覆盖与请求体。
- README / Docker Hub 说明补充「使用宿主机其他端口」：`-p 8080:3001` 映射写法、Compose `ROAMTAB_PORT`、重建容器与常见无法访问的排查步骤。

### 变更

- 版本号统一升至 `0.3.3`；发布镜像起包含容器发现多选批量添加与自定义宿主机端口说明。

## [0.3.2] - 2026-12-25

### 新增

- **容器扫描直连 Docker Socket（默认关闭，高风险可选）**：新增环境变量 `ROAMTAB_DOCKER_SOCKET`，显式设置后 `ScanService` 通过本机 Docker Unix Socket 直接请求 `GET /containers/json`，无需额外代理容器（同时配置时优先于 `ROAMTAB_DOCKER_PROXY_URL`，支持 `unix://` 前缀）。该方式等于把宿主机 Docker 控制权交给容器（`:ro` 挂载不限制 API 调用），README / Docker Hub 说明与前端扫描面板均已标注风险，推荐仍使用只读代理；新增 `scan-service` 15 项单测并纳入覆盖率统计。

### 文档

- README 新增「单容器 Docker 部署（docker run）」章节：完整启动命令、健康检查、数据持久化与升级重建步骤、宿主机目录挂载、可选环境变量及容器扫描说明；补充通过自定义网络 + 只读 `docker-proxy` 代理在 `docker run` 方式下启用容器扫描的完整命令，以及直接挂载 Docker Socket 的方式 B 与安全风险警示（同步到 `README.dockerhub.md`、前端「发现」面板提示）。

### 修复

- Compose 数据卷固定命名为 `roamtab-data`（`name: roamtab-data`），不再随 Compose 项目目录名变化，重新安装 / 重建容器 / 换目录部署都复用同一数据卷；修正 README 备份命令中写错的卷名。

### 变更

- 版本号统一升至 `0.3.2`；发布镜像起包含 `ROAMTAB_DOCKER_SOCKET` 开关与单容器 `docker run` 部署文档。

## [0.3.1] - 2026-12-23

### 新增

- **Docker Hub 发布通道**：发布工作流（`.github/workflows/release.yml`）在推送 `v*` 标签时同时向 Docker Hub（`iamplusdev/roam-tab`）与 GHCR 推送 `linux/amd64` + `linux/arm64` 双架构镜像（语义化版本、次版本与 `latest`，预发布标签不覆盖 `latest`），并自动用 `README.dockerhub.md` 更新 Docker Hub 仓库描述与完整 README。凭据读取仓库 Variables / Secrets（`DOCKERHUB_USERNAME`、`DOCKERHUB_TOKEN`，未配置令牌时警告并仅推 GHCR）。
- **Dockerfile 构建校验**：CI 在测试与 E2E 通过后执行单架构镜像构建（不推送），确保依赖与构建产物可正常打包。
- **Docker Hub 专用说明**：新增 `README.dockerhub.md`（功能特性、快速开始、镜像标签与架构、环境变量、备份升级、安全建议），README 补充 Docker Hub 拉取与发布凭据配置说明。

### 变更

- 版本号统一升至 `0.3.1`；GitHub Release 创建改为幂等，重复运行不再因 Release 已存在而失败。

## [0.3.0] - 2026-12-23

### 新增

- **按账号数据隔离**：图标、分组与设置、上传图标、备份快照、冲突日志、待同步队列与 WebDAV 配置均按 `owner_id` 独立存储（迁移 `0009_owner_scope`，旧数据归属 `local` 并在首个账号注册时整体认领）；每个账号拥有独立 WebDAV 密码分键与自动同步实例。无账号模式行为不变。
- **管理员账号管理**：首个注册账号为管理员，可在账号中心查看所有账号及图标数、新建成员账号（一次性返回恢复码）、禁用/启用成员（立即下线并禁止登录）、重置成员恢复码、删除成员及其全部数据；不能禁用/删除当前登录账号，且始终保留至少一个可用管理员。新增 `/api/auth/users*` 接口。
- **浏览器书签导入**：设置 → 备份与恢复中选择浏览器导出的书签 HTML，解析嵌套文件夹、仅导入 http(s)、按 URL 去重、单次最多 2000 条；解析器 `parseBookmarkHtml` 位于 `@roamtab/shared`。
- **首次使用引导**：首屏非模态引导卡片（新建图标 / 导入书签 / 自定义外观 / 暂不需要），关闭状态本地记忆，极简模式下不显示。
- **发布链路**：推送 `v*` 标签触发 `.github/workflows/release.yml`，构建 `linux/amd64` + `linux/arm64` 镜像推送 GHCR 并创建 GitHub Release；`Dockerfile` 与 `docker-compose.yml` 内置 `/api/health` 健康检查；README 增加已发布镜像、升级与回滚文档。
- **工程闭环**：服务端接入 Vitest + v8 覆盖率（50 项单测：账号、同步、WebDAV 客户端、图标存储/抓取、凭据加密、HLC，阈值行/语句 90%、函数 90%、分支 80%）；根目录 ESLint 9 flat config（TypeScript + React Hooks，`pnpm lint`）；Dependabot 配置（npm / GitHub Actions / Docker）；CI 增加 lint 与覆盖率产物上传。

### 修复

- WebDAV 客户端 PUT 时鉴权头被请求 `init.headers` 覆盖，带账号密码的 WebDAV 写入可能返回 401；现合并保留 `Authorization` 与 `If-Match`。
- 按网址抓取图标时，相对图标地址改为基于重定向后的最终页面地址解析（此前基于初始地址，重定向站点会抓取失败）。
- 旧版 WebDAV 明文密码迁移在已有加密记录时未清除 `sync_state` 遗留明文行，现始终清理。
- Service Worker（`sw.js`）中冗余的 `try/catch` 已清理。

### 变更

- `/api-icons/*` 要求登录会话并按账号归属校验，响应缓存头由 `immutable` 改为 `Cache-Control: private`。
- 版本号统一升至 `0.3.0`。

## [0.2.0] - 2026-12-23

### 新增

- 本地账号体系：注册（首个账号为管理员）、登录、登出、用户名 + 恢复码自助重置密码、已登录修改密码与重新生成恢复码；密码与恢复码使用 `scrypt` 加盐哈希，会话令牌仅存 SHA-256 哈希，支持 `HttpOnly` Cookie 与 Bearer 令牌，登录/注册/重置按 IP 限流。
- 内置站点图标整理：125 个站点固化为官方品牌 SVG（构建时内联、运行时零外网依赖），统一为品牌色底 + 官方图形；多色图标保留原色。
- 按地址抓取图标（favicon / apple-touch-icon / og:image）、上传本地图片、填写图标链接三种图标来源。
- 初始图标改为热门分类前 20 个热门站点。
- 首个分组默认名由「默认分组」改为「主页」，老库设置自动迁移。

### 变更

- 内置品牌图标 chunk 约 74KB gzip，主包约 113KB gzip。

## [0.1.0] - 2026-12-22

### 新增

- Docker 部署的自托管起始页：弹窗/标签页打开方式、聚合搜索、多分组与侧栏、文件夹与拖拽合并、自由布局、网络延迟检测。
- 四类地址范围（外网 V4 / 外网 V6 / 局域网 / 组网）与统一优先级策略、多地址右键子菜单。
- Docker 容器扫描与一键固定（只读代理）。
- WebDAV 多端同步：HLC 记录级 LWW、墓碑、冲突日志、离线队列、412 重试；WebDAV 凭据 AES-256-GCM 加密存储。
- 工程闭环：GitHub Actions CI、Playwright E2E、Fastify JSON Schema 校验、统一迁移入口。
- 安全与体验：可选 API 令牌、同源写校验、PWA 离线快照、SSE 状态推送、上传与抓取图标、懒加载与体积优化。
- Logo「环游标签 Orbit Tab」落地侧栏头像与 favicon。
