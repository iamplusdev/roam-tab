# RoamTab · 漫签

> Docker 部署的自托管起始页（浏览器导航站）：聚合搜索、图标管理、文件夹拖拽、Docker 容器扫描、WebDAV 多端同步。数据完全自持，无订阅、无强制账号体系。

[![Docker Image Version](https://img.shields.io/docker/v/iamplusdev/roam-tab?sort=semver&label=docker%20hub)](https://hub.docker.com/r/iamplusdev/roam-tab)
[![Docker Pulls](https://img.shields.io/docker/pulls/iamplusdev/roam-tab)](https://hub.docker.com/r/iamplusdev/roam-tab)
[![GitHub](https://img.shields.io/badge/source-GitHub-181717?logo=github)](https://github.com/iamplusdev/roam-tab)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/iamplusdev/roam-tab/blob/main/LICENSE)

## 功能特性

- **聚合搜索**：/ 聚焦搜索框，支持多搜索引擎切换与直接粘贴 URL 跳转
- **图标管理**：按地址抓取图标（favicon / apple-touch-icon / og:image）、上传本地图片、填写图标链接，或使用内置品牌图标（125 个官方品牌 SVG，离线可用）
- **网络配置**：设置里填写外网V4 / 外网V6 / 局域网 / 组网地址（局域网 / 组网请带实际端口），用于网络检测与添加图标时自动补全基础地址；点击图标优先使用当前检测到的网络环境对应地址（未配置时回退到可达范围中延迟最低的地址），检测会结合客户端来源 IP，HTTPS 页面无法探测本地 http 地址时也能识别当前网络（适合 fnOS / NAS 的 Docker 部署）
- **整理与交互**：自由拖拽移动/排序、拖入文件夹、右键「合并为文件夹…」显式合并、右键「编辑模式」（快速移动 + 右上角 × 快速删除）、固定、右键菜单与完整键盘操作、图标背景自定义与透明、每行最多 16 个图标、浅色/深色主题与壁纸
- **桌面小组件**：「添加图标 → 小组件」可添加天气与日历组件，支持 `1×1` / `2×2` / `4×2` 尺寸切换与详情弹窗；天气由服务端代理 Open-Meteo（实时数据需容器可访问外网），支持城市搜索与当前位置定位（需 HTTPS 或 localhost），日历含公历/农历/干支生肖/节气节日、2025～2027 法定节假日与调休、今天标识与「返回今天」，以及宜忌/星座/月相/物候等黄历详情（本地离线计算）
- **Docker 容器扫描**：发现运行中的容器，支持多选批量固定为图标（配合只读 docker-socket-proxy 代理）
- **WebDAV 多端同步**：HLC 冲突合并、离线队列、冲突日志可追溯；WebDAV 密码使用 AES-256-GCM 加密存储
- **本地账号（可选）**：按账号隔离工作区数据，首个注册账号为管理员，可管理成员、禁用/删除账号与重置恢复码
- **书签导入与新手引导**：设置中心可导入 Chrome / Edge / Firefox / Safari 导出的书签 HTML
- **PWA 与离线兜底**：可安装到桌面，Service Worker 不缓存 API，本地快照保障首屏可用

## 快速开始

### 单容器运行

```bash
docker run -d --name roamtab \
  -p 3001:3001 \
  -v roamtab-data:/app/data \
  --restart unless-stopped \
  iamplusdev/roam-tab:latest
```

打开 `http://localhost:3001` 即可使用。

> **更换宿主机端口**：只改 `-p` 左侧即可，例如 `-p 8080:3001` 后访问 `http://localhost:8080`，容器内始终监听 3001；Compose 设 `ROAMTAB_PORT=8080`。修改端口映射后需要删除并重建容器（`docker rm -f roamtab` 后重新 `docker run`）才会生效，不要只改 `PORT` 环境变量；若映射后仍无法访问，先执行 `docker port roamtab` 与 `curl -I http://127.0.0.1:8080/api/health` 排查，完整步骤见 [GitHub README](https://github.com/iamplusdev/roam-tab#readme)。

> 单容器镜像只包含应用本体。如果需要「容器发现」扫描本机 Docker 容器，可以：① 使用下方 Compose（会同时启动只读的 `docker-socket-proxy` 代理）；② 仍用 `docker run`，另外启动一个只读代理容器：
>
> ```bash
> docker network create roamtab-net
> # 代理脚本来自仓库 docker-proxy/server.mjs（也可本地 docker build -t roamtab-docker-proxy ./docker-proxy）
> docker run -d --name roamtab-docker-proxy --network roamtab-net --restart unless-stopped --read-only \
>   -v /var/run/docker.sock:/var/run/docker.sock:ro \
>   -v "$PWD/docker-proxy/server.mjs:/app/server.mjs:ro" -w /app -e PROXY_PORT=2375 \
>   node:22-slim node server.mjs
> # 应用容器额外加入同一网络并配置 ROAMTAB_DOCKER_PROXY_URL
> docker run -d --name roamtab --network roamtab-net \
>   -p 3001:3001 -v roamtab-data:/app/data \
>   -e ROAMTAB_DOCKER_PROXY_URL=http://roamtab-docker-proxy:2375 \
>   --restart unless-stopped iamplusdev/roam-tab:latest
> ```
>
> 代理仅放行 `GET /containers/json`、不映射主机端口；完整说明见 [GitHub README](https://github.com/iamplusdev/roam-tab#readme)。
>
> **不推荐方案（风险自负）**：也可以只挂载 socket 并设置 `ROAMTAB_DOCKER_SOCKET=/var/run/docker.sock` 直接连接 Docker API，无需代理容器：
>
> ```bash
> docker run -d --name roamtab -p 3001:3001 -v roamtab-data:/app/data \
>   -v /var/run/docker.sock:/var/run/docker.sock:ro \
>   -e ROAMTAB_DOCKER_SOCKET=/var/run/docker.sock \
>   --restart unless-stopped iamplusdev/roam-tab:latest
> ```
>
> ⚠️ `docker.sock` 等于宿主机 root 控制权，`:ro` 只读挂载并不能限制通过 socket 发起的 API 调用（可启动特权容器、挂载宿主机目录）。RoamTab 只会发送 `GET /containers/json`，但一旦应用出现 RCE / SSRF 漏洞即可借此接管宿主机；仅建议可信的单用户内网或本机自用，公网 / 多用户 / NAS 共享环境请使用只读代理或 Compose。

### Docker Compose（含容器扫描）

在仓库根目录获取 [`docker-compose.yml`](https://github.com/iamplusdev/roam-tab/blob/main/docker-compose.yml) 后：

```bash
export ROAMTAB_IMAGE=iamplusdev/roam-tab:latest
docker compose pull roamtab
docker compose up -d --no-build
```

Compose 会同时启动应用与极简只读代理：代理只读挂载 `/var/run/docker.sock`，不映射主机端口，仅放行 `GET /containers/json`。若 NAS 无法挂载 docker.sock，容器扫描会自动禁用，其余功能不受影响。

## 镜像标签与架构

| 标签 | 说明 |
| :-- | :-- |
| `latest` | 最新稳定版（正式版本发布时更新，预发布标签不会覆盖） |
| `0.3.7` | 指定语义化版本 |
| `0.3` | 当前次版本的最新补丁 |

- 支持架构：`linux/amd64`、`linux/arm64`
- 数据持久化：所有数据位于 `/app/data`（SQLite 数据库、加密密钥 `roamtab.db.key`、`icons/` 图标及备份快照）；Compose 固定使用命名卷 `roamtab-data`，`docker compose down`、重建容器、升级/重新拉取镜像或重新安装（不删除卷）都不会丢失数据；`docker compose down -v`、`docker volume rm roamtab-data` 或未挂载 `/app/data` 的 `docker run` 才会清空
- 镜像内置健康检查：每 30 秒请求 `http://127.0.0.1:3001/api/health`，`docker ps` 可查看 `healthy` / `unhealthy`

## 环境变量

| 变量 | 默认值 | 说明 |
| :-- | :-- | :-- |
| `PORT` | `3001` | 监听端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `DB_PATH` | `/app/data/roamtab.db` | SQLite 数据库路径 |
| `ROAMTAB_BASE_PATH` | `/` | 反向代理子路径前缀（推荐使用子域名，留空即可） |
| `ROAMTAB_DOCKER_PROXY_URL` | 空（扫描禁用） | 容器扫描（推荐）：只读 Docker 代理地址，如 `http://docker-socket-proxy:2375` |
| `ROAMTAB_DOCKER_SOCKET` | 空（不启用） | ⚠️ 高风险：直接连接 Docker Unix Socket 路径（如 `/var/run/docker.sock`），显式设置后才启用且优先于代理地址；等于把宿主机 Docker 控制权交给容器，仅限可信单用户环境 |
| `ROAMTAB_API_TOKEN` | 空（不鉴权） | 可选 API 访问令牌；设置后 `/api/*`（health 除外）需携带 `Authorization: Bearer <token>` |
| `ROAMTAB_ALLOWED_ORIGINS` | 空 | 跨域写操作来源白名单（逗号分隔，`*` 表示放行全部） |
| `ROAMTAB_STRICT_ORIGIN` | `1` | 设为 `0` 关闭写操作同源 Origin 校验 |
| `ROAMTAB_SECRET_KEY` | 空（自动生成） | WebDAV 密码加密密钥（32 字节 hex 或 base64）；留空时自动生成到 `<DB_PATH>.key` |
| `ROAMTAB_ACCOUNTS` | `auto` | `auto`：无账号时开放访问，注册首个账号后自动要求登录；`1`：始终要求登录；`0`：关闭账号体系 |
| `ROAMTAB_ALLOW_REGISTRATION` | `auto` | `auto`：仅允许创建首个账号；`1`：允许自助注册多个账号；`0`：禁止自助注册 |
| `NODE_ENV` | `production` | 镜像内已设为 `production` |
| `LOG_LEVEL` | `info` | 日志级别 |

## 数据备份与升级

```bash
# 备份命名卷 roamtab-data（建议先停应用，确保 SQLite WAL 数据完整落盘）
docker compose stop roamtab
docker run --rm -v roamtab-data:/data -v "$PWD:/backup" alpine \
  tar -czf /backup/roamtab-backup.tar.gz -C /data .
docker compose start roamtab
```

> 重新安装或迁移机器前请先备份整个卷；若只需要迁移业务数据，也可以在设置里导出 JSON 快照（不含 WebDAV 明文密码）。注意数据卷中的 `roamtab.db.key` 用于解密 WebDAV 密码，丢失后需重新填写 WebDAV 密码，其余数据不受影响。

升级步骤：

1. 先备份数据卷（数据库、`roamtab.db.key` 与 `icons/`）；
2. 拉取新镜像并重建容器：`docker compose pull roamtab && docker compose up -d --no-build`；
3. `docker compose ps` 确认状态为 `healthy`，并检查页面数据；
4. 回滚：迁移只向前执行，若新版本已执行不兼容迁移，停容器后用升级前备份恢复整个数据目录，再换回旧版本镜像。

详细说明见仓库 [README](https://github.com/iamplusdev/roam-tab/blob/main/README.md)（含反向代理、HTTPS、WebDAV 同步、账号与安全配置）与 [更新日志](https://github.com/iamplusdev/roam-tab/blob/main/CHANGELOG.md)。

## 安全建议

- 生产环境建议只监听内网，由反向代理终结 TLS 后对外提供访问
- 不要把 Docker socket 直接暴露给容器，使用仓库自带的只读代理
- 通过公网访问时建议启用本地账号或设置 `ROAMTAB_API_TOKEN`，并妥善保管数据卷中的 `roamtab.db.key`（丢失后已加密的 WebDAV 密码无法解密）
- 导出快照与 API 响应均不包含 WebDAV 明文密码

## 源码与许可

- 源码仓库：[github.com/iamplusdev/roam-tab](https://github.com/iamplusdev/roam-tab)
- 许可协议：[MIT License](https://github.com/iamplusdev/roam-tab/blob/main/LICENSE)
