# RoamTab 软件设计文档（初版 v0.1）

------

## 1. 文档信息

| 项         | 内容                                                         |
| :--------- | :----------------------------------------------------------- |
| 产品名     | **RoamTab**（中文名：**漫签**）                              |
| 文档版本   | v0.1（初版，用于对齐架构与开发范围）                         |
| 产品形态   | Docker 部署的全栈 Web 应用，暂不做浏览器扩展                 |
| 一句话定位 | Docker 部署的自托管起始页：扫描容器快速添加图标，WebDAV 多端同步，内外网自动切换 |
| Slogan     | 网络漫游，一页归位                                           |
| 目标读者   | 产品、前端、后端、运维/自托管用户                            |

------

## 2. 背景与目标

### 2.1 背景

iTab、FlatNas、Homepage、Heimdall 等产品分别覆盖了起始页、内外网切换、容器发现等能力，但常见痛点包括：

- 图标需要手动逐个添加，自托管服务多时维护成本高；
- 多端数据同步依赖账号体系或手动导出；
- 内网、组网（Tailscale/ZeroTier）、外网之间切换需要手动改地址；
- 容器化部署的服务发现与起始页之间缺少直接衔接。

### 2.2 产品目标

RoamTab 第一版聚焦四件事：

1. **聚合搜索**：一个搜索框，多搜索引擎切换；
2. **图标管理**：链接/文件夹的增删改、图标上传与降级；
3. **文件夹分组与自由拖拽**：根级排序、图标拖入/拖出文件夹、文件夹内排序；
4. **Docker 容器扫描 + WebDAV 同步 + 内外网自动切换**：
   - 扫描运行中的 Docker 容器，一键固定为图标；
   - 通过 WebDAV 在多端同步节点与设置；
   - 浏览器端可达性探测，在局域网、组网、外网候选地址间自动选路。

### 2.3 非目标（第一版不做）

- 浏览器扩展、自动替换新标签页；
- 账号体系与云端托管同步服务；
- 自动发现 Tailscale/ZeroTier 地址（由用户录入候选地址）；
- 完整的团队协作、权限管理；
- 移动端原生应用。

------

## 3. 术语

| 术语      | 含义                                                   |
| :-------- | :----------------------------------------------------- |
| Node      | 起始页上的一个节点，类型为 `link` 或 `folder`          |
| Discovery | Docker 扫描得到的“发现项”，尚未固定为 Node             |
| Candidate | 某个服务的候选访问地址，带 `scope` 标签                |
| scope     | 候选地址范围：`lan` 局域网、`tailnet` 组网、`wan` 外网 |
| RoamProbe | 浏览器端可达性探测模块                                 |
| RoamSync  | 后端 WebDAV 同步模块                                   |
| RoamScan  | 后端 Docker 容器扫描模块                               |
| RoamDock  | 前端“扫描结果 → 固定为图标”的发现项面板                |

------

## 4. 总体架构

### 4.1 架构图（逻辑）

text

```
┌─────────────────────────────────────────────┐
│                 浏览器端                      │
│  React + Vite + dnd-kit + Zustand            │
│  ├─ 搜索栏 / 引擎切换                         │
│  ├─ 图标网格 / 文件夹 / 拖拽                   │
│  ├─ RoamDock 发现项面板                       │
│  └─ RoamProbe 候选地址探测                     │
└───────────────────┬─────────────────────────┘
                    │ HTTPS/HTTP JSON API
┌───────────────────▼─────────────────────────┐
│              RoamTab 后端                     │
│  Node.js + Fastify + TypeScript               │
│  ├─ /api/nodes CRUD / 排序                    │
│  ├─ RoamScan：dockerode + 只读代理             │
│  ├─ RoamSync：WebDAV 客户端 + 合并             │
│  ├─ 设置 / 导出导入                            │
│  └─ SQLite 本地缓存 + data/icons               │
└───────┬───────────────────────┬──────────────┘
        │                       │
┌───────▼────────┐      ┌───────▼──────────────┐
│ Docker Engine  │      │ WebDAV 服务           │
│ 经只读代理访问  │      │ 坚果云/Nextcloud 等    │
└────────────────┘      └──────────────────────┘
```



### 4.2 关键架构决策

| 决策             | 结论                                                         |
| :--------------- | :----------------------------------------------------------- |
| 前后端形态       | 全栈 Web，后端轻量 Fastify 服务，前端重交互 SPA              |
| 持久化           | SQLite 作为本地主存储与离线缓存；WebDAV 作为多端同步介质     |
| WebDAV 访问位置  | 放在后端，消除浏览器 CORS 问题                               |
| Docker API 访问  | 通过只读代理访问，**不直接挂载 `/var/run/docker.sock`**      |
| 内外网判定       | 不以 IP 判定，改为浏览器端候选地址可达性探测；后端只辅助生成候选 |
| 发现项与正式数据 | Discovery 不参与 WebDAV 同步，固定后才转为 Node              |
| 图标             | 外部 favicon / 内置图标 / 上传图标三类；上传图标存后端 `data/icons` |
| 拖拽             | dnd-kit，扁平化 Node 模型 + `parentId` + `orderIndex`        |

------

## 5. 技术栈

| 层            | 选型                                    | 说明                             |
| :------------ | :-------------------------------------- | :------------------------------- |
| 前端框架      | React 18 + TypeScript                   | 生态成熟，dnd-kit 支持最好       |
| 构建          | Vite                                    | 快速开发与构建                   |
| 拖拽          | `@dnd-kit/core` + `@dnd-kit/sortable`   | Headless、可访问性好、支持跨容器 |
| 前端状态      | Zustand                                 | 轻量，适合高频拖拽状态           |
| 样式          | Tailwind CSS + Radix UI / shadcn/ui     | 快速构建起始页 UI                |
| 模糊搜索      | Fuse.js                                 | 客户端筛选图标标题与 URL         |
| 后端框架      | Fastify + TypeScript                    | 轻量、插件体系成熟               |
| Docker 客户端 | dockerode                               | Node.js Docker API 客户端        |
| WebDAV 客户端 | `webdav`（npm）                         | 后端运行，支持 ETag 条件请求     |
| 本地存储      | SQLite（better-sqlite3 或 Drizzle ORM） | 单文件，适合 Docker 挂载卷       |
| 容器镜像      | `node:22-alpine` 多阶段构建             | 控制镜像体积                     |
| 包管理        | pnpm workspace                          | 前后端共享类型                   |

------

## 6. 数据模型

### 6.1 Node（扁平树）

所有图标和文件夹放在同一张表/同一个数组中，用 `parentId` 和 `orderIndex` 表达层级与顺序。

typescript

```
interface Node {
  id: string;                 // 业务唯一 ID，不使用数组索引
  type: 'link' | 'folder';
  parentId: string | null;    // null 表示根级
  orderIndex: number;         // 同级排序
  name: string;

  // link 专有
  url?: string;               // 当前主地址
  candidates?: Candidate[];   // 备选地址，用于内外网切换
  iconType?: 'favicon' | 'builtin' | 'upload';
  iconUrl?: string;           // favicon 或外部图标 URL
  iconName?: string;          // 内置图标名
  iconRef?: string;           // 上传图标在 data/icons 下的引用

  // folder 专有
  isExpanded?: boolean;

  // 同步与生命周期
  createdAt: number;
  updatedAt: number;
  deleted?: boolean;          // 墓碑
  deletedAt?: number;
}
```



### 6.2 Candidate

typescript

```
interface Candidate {
  url: string;
  scope: 'lan' | 'tailnet' | 'wan';
  priority: number;           // 同 scope 内优先级
  lastReachableAt?: number;
  lastFailedAt?: number;
}
```



### 6.3 Discovery（发现项）

typescript

```
interface Discovery {
  containerId: string;
  containerName: string;
  image: string;
  inferredUrl: string;
  labeledUrl?: string;
  suggestedName: string;
  suggestedIcon?: string;
  group?: string;
  ports: Array<{ private: number; public: number; type: string }>;
  discoveredAt: number;
}
```



**约束**：Discovery 不参与 WebDAV 同步，仅由后端扫描刷新。

### 6.4 Settings

typescript

```
interface Settings {
  activeEngineId: string;
  engines: SearchEngine[];
  theme: 'light' | 'dark' | 'system';
  layout: 'grid' | 'list';
  webdav?: {
    url: string;
    username: string;
    // 密码仅后端保存，API 不返回明文
    remotePath: string;
    enabled: boolean;
  };
  probe: {
    lanTimeoutMs: number;      // 默认 500
    tailnetTimeoutMs: number;  // 默认 1500
    wanTimeoutMs: number;      // 默认 2500
    cacheTtlMs: number;        // 默认 5–10 分钟
  };
}
```



### 6.5 SQLite 表（初版）

| 表                | 用途                         |
| :---------------- | :--------------------------- |
| `nodes`           | Node 当前状态                |
| `node_tombstones` | 删除墓碑，保留 30 天         |
| `settings`        | 设置 JSON                    |
| `sync_state`      | 上次同步 ETag、时间、状态    |
| `discoveries`     | 最近一次扫描结果，可覆盖刷新 |
| `icon_files`      | 上传图标元数据与哈希         |

------

## 7. 前端设计

### 7.1 页面结构

- **顶部搜索区**：搜索输入框 + 引擎切换条；
- **主内容区**：图标网格，支持文件夹展开；
- **发现项面板（RoamDock）**：扫描结果列表，一键固定；
- **设置页**：搜索引擎、WebDAV、探测参数、导入导出；
- **右键菜单**：编辑、删除、复制链接、设为候选等。

### 7.2 搜索引擎

- `SearchEngine` 包含 `id、name、urlTemplate、icon`；
- `urlTemplate` 使用 `%s` 占位，提交时 `replace('%s', encodeURIComponent(query))`；
- 支持 Tab 键循环切换引擎；当前引擎写入设置；
- 如果输入本身是合法 URL，直接跳转而非搜索。

### 7.3 拖拽设计

使用 dnd-kit，分三种场景：

1. **根级排序**：`SortableContext` + `rectSortingStrategy`，`onDragEnd` 用 `arrayMove` 更新 `orderIndex`；
2. **图标拖入/拖出文件夹**：`onDragOver` 判断 `active` 为 link、`over` 为 folder，更新 `parentId` 与 `orderIndex`；
3. **文件夹内排序**：每个展开文件夹独立 `SortableContext`，避免多层嵌套冲突。

关键约束：

- `SortableContext` 的 `items` 使用业务唯一 `id`，不用索引；
- 使用 `DragOverlay` 避免容器裁剪；
- 拖拽激活时才加 `user-select: none` 和 `touch-action: none`；
- 设置拖拽阈值，避免单击误触。

### 7.4 图标管理

图标来源优先级：

1. 用户上传图标 → 存后端 `data/icons`，Node 存 `iconRef`；
2. 内置图标库按镜像名/域名匹配 → `iconName`；
3. 外部 favicon URL → `iconUrl`；
4. 加载失败降级为域名首字母 + 背景色。

### 7.5 RoamProbe 可达性探测

- 每个服务维护 `Candidate[]`；
- 探测顺序：`lan` → `tailnet` → `wan`；
- 错峰并发：先试高优先级，超时后启动下一个，先通先用；
- 蜂窝网络（`navigator.connection?.type === 'cellular'`）跳过 `lan` 和 `tailnet`；
- 探测结果缓存 5–10 分钟；`online/offline`、网络变化时清空缓存；
- 业务请求遇到网络层错误时标记当前地址可疑并后台重探；
- **混合内容过滤**：页面为 HTTPS 时，HTTP 候选直接标记为不可用并跳过，避免无意义等待；
- IPv4/IPv6 回退交给浏览器 Happy Eyeballs，前端只记录可达性辅助排序，不自行实现连接回退。

------

## 8. 后端设计

### 8.1 API 概览

| 方法   | 路径                       | 说明                           |
| :----- | :------------------------- | :----------------------------- |
| GET    | `/api/nodes`               | 获取全部 Node                  |
| POST   | `/api/nodes`               | 新建 Node                      |
| PATCH  | `/api/nodes/:id`           | 更新 Node                      |
| DELETE | `/api/nodes/:id`           | 软删除，写墓碑                 |
| POST   | `/api/nodes/reorder`       | 批量更新 `parentId/orderIndex` |
| GET    | `/api/scan/containers`     | 扫描运行中容器，返回 Discovery |
| POST   | `/api/discoveries/:id/pin` | 将发现项固定为 Node            |
| GET    | `/api/settings`            | 获取设置（WebDAV 密码脱敏）    |
| PUT    | `/api/settings`            | 更新设置                       |
| POST   | `/api/sync/pull`           | 从 WebDAV 拉取并合并           |
| POST   | `/api/sync/push`           | 将本地状态推送到 WebDAV        |
| GET    | `/api/sync/status`         | 同步状态与最近错误             |
| GET    | `/api/export`              | 导出 JSON                      |
| POST   | `/api/import`              | 导入 JSON                      |

### 8.2 RoamScan：Docker 容器扫描

**调用方式**：dockerode 连接只读代理，不直接挂载 socket。

**扫描流程**：

1. 调用 `GET /containers/json`，只取运行中容器；
2. 从 `Ports` 中筛选常见 Web 端口：`80, 443, 3000, 5000, 8000, 8080, 8443, 9000, 9090` 等；若容器只有一个 `PublicPort`，即使不在列表中也保留；
3. 构造 `http://<host>:<port>`，443 或 TLS 线索时尝试 `https://`；
4. 名称优先取 `com.docker.compose.service` 标签，否则取容器名去前导 `/`；
5. 图标用镜像名去 registry 前缀和 tag 后匹配内置图标库；
6. 解析 `homepage.*` 标签作为增强：`homepage.name`、`homepage.icon`、`homepage.group`、`homepage.href`；
7. 解析 Traefik/Caddy 标签中的 `Host()` / `PathPrefix()` 生成反代地址；
8. 无标签时回退到端口推断。

**安全边界**：

- 使用默认拒绝、显式白名单的只读代理，只开放 `GET /containers/json` 和 `GET /containers/{id}/json`；
- 不使用 `docker-socket-proxy` 的 `CONTAINERS=1` 宽泛配置；
- 不将 Docker API 暴露为无 TLS/认证的 TCP 端口；
- 文档明确提示用户：不要直接挂载 `/var/run/docker.sock`。

### 8.3 RoamSync：WebDAV 同步

**同步对象**：`nodes.json`（Node 与设置）为主；上传图标按内容哈希存 `icons/` 目录，初版可后置。

**写入策略**：

- 读取远端文件时记录 `ETag`；
- 上传使用 `If-Match: <etag>` 条件请求；
- 收到 `412 Precondition Failed` 时进入冲突处理：重新读取远端 → 字段级 LWW 合并 → 用新 ETag 重试；
- 删除使用墓碑 `deleted: true + deletedAt`，保留 30 天，防止离线设备复活；
- 文件夹 `orderIndex` 冲突时以远端或 `updatedAt` 较新一侧整体采用，避免逐项合并导致顺序错乱。

**本地缓存与离线队列**：

- SQLite 是本地主存储，WebDAV 不可用时应用仍可正常读写；
- 离线期间变更记录队列，恢复后按序重放；
- 轮询间隔建议 30–60 秒起步，避免高频请求触发按请求计费的 WebDAV 配额问题；
- 触发时机：启动、`online/offline` 事件、定时轮询、用户手动同步。

**凭据安全**：

- WebDAV 密码仅后端保存，API 返回时脱敏；
- 建议用户使用应用专用密码；
- 导出 JSON 不包含 WebDAV 密码。

------

## 9. 内外网切换与 Docker 扫描的衔接

流程如下：

1. 后端 RoamScan 为每个 Discovery 生成服务侧候选入口（端口映射地址、标签反代地址）；
2. 用户在前端 RoamDock 点击“固定”；
3. 前端 RoamProbe 从当前浏览器环境对候选入口做错峰竞速；
4. 可达入口写入 Node 的 `url`，其余保留为 `candidates`；
5. 后续网络变化时 RoamProbe 重新探测并切换。

**原则**：Docker 扫描负责“发现什么服务”，浏览器探测负责“从哪条路访问”。后端探测不能替代浏览器实测，因为用户浏览器可达性才是最终依据。

------

## 10. 安全设计

| 风险                | 措施                                                         |
| :------------------ | :----------------------------------------------------------- |
| Docker API 权限过大 | 只读白名单代理，不挂 socket，不开放无认证 TCP                |
| WebDAV 凭据泄露     | 仅后端保存，API 脱敏，导出不含密码，建议应用专用密码         |
| 上传图标恶意文件    | 限制类型与大小，按内容哈希存储，不执行                       |
| 同步覆盖丢失        | ETag 条件上传 + 412 合并 + 墓碑                              |
| 混合内容            | 前端过滤 HTTPS 页面下的 HTTP 候选，设置页提示用户为内网服务启用 HTTPS |
| 发现项污染同步      | Discovery 不参与 WebDAV 同步                                 |
| XSS                 | 图标 URL 与名称输出转义，限制 `javascript:` 等协议           |

------

## 11. 部署形态

### 11.1 Docker Compose 示例（初版）

yaml

```
services:
  roamtab:
    image: ghcr.io/<you>/roamtab:latest
    ports:
      - "8080:8080"
    volumes:
      - ./data:/app/data
    environment:
      - ROAMTAB_DOCKER_PROXY_URL=http://docker-socket-proxy:2375
    depends_on:
      - docker-socket-proxy

  docker-socket-proxy:
    image: tecnativa/docker-socket-proxy
    environment:
      # 仅按白名单开放，具体配置需按代理版本确认
      - CONTAINERS=0
      - POST=0
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
```



> 注意：`docker-socket-proxy` 的配置需按实际版本调整，确保只允许 `GET /containers/json` 与 `GET /containers/{id}/json`。若无法做到最小权限，换用默认拒绝型代理或自建极简代理。

### 11.2 数据卷

- `/app/data/roamtab.db`：SQLite；
- `/app/data/icons/`：上传图标；
- 建议用户定期备份 `data` 目录，并配合 WebDAV 同步。

------

## 12. 非功能需求

| 项       | 目标                                           |
| :------- | :--------------------------------------------- |
| 首屏加载 | 本地部署下 < 1s 可交互                         |
| 拖拽     | 60fps 流畅，无明显卡顿                         |
| 扫描     | 100 个运行中容器内 < 2s 返回                   |
| 同步     | 增量同步，单次请求体尽量小                     |
| 可用性   | WebDAV 不可用时本地功能不受影响                |
| 可访问性 | dnd-kit 键盘拖拽、焦点样式、右键菜单可键盘操作 |
| 兼容性   | 现代 Chrome/Edge/Firefox/Safari                |

------

## 13. 开发计划（初版）

| 阶段   | 内容                                                         | 预估   |
| :----- | :----------------------------------------------------------- | :----- |
| 阶段 1 | Monorepo 骨架、Fastify + SQLite、搜索栏、手动图标 CRUD       | 1–2 周 |
| 阶段 2 | dnd-kit 拖拽核心：根级排序、拖入/拖出文件夹、持久化          | 1–2 周 |
| 阶段 3 | RoamScan：只读代理、无标签推断、标签增强、RoamDock 固定      | 1 周   |
| 阶段 4 | RoamSync：WebDAV 条件上传、LWW 合并、墓碑、离线队列、导出导入 | 1 周   |
| 阶段 5 | RoamProbe 衔接、图标降级、右键菜单、键盘可访问性、打磨       | 1 周   |

------

## 14. 风险与限制

1. **Docker 代理配置复杂**：`docker-socket-proxy` 的宽泛配置存在安全风险，文档需给出明确的白名单方案；若用户不愿配置代理，可关闭扫描功能，不影响其他能力。
2. **WebDAV 服务差异**：不同服务对 ETag、条件请求、路径规范支持不一致，需要做兼容性测试与降级。
3. **混合内容**：HTTPS 页面访问 HTTP 内网服务仍会被浏览器阻止，第一版只能提示与过滤，不能绕过。
4. **多内网候选依赖用户配置**：纯 Web 无法自动发现 Tailscale/ZeroTier 地址，候选地址需用户录入或从容器扫描结果导入。
5. **图标同步体积**：上传图标同步到 WebDAV 可能增加流量，初版可先同步元数据，图标文件按需后置。
6. **命名查重**：`RoamTab` 上线前需检查 GitHub、npm、Docker 镜像、域名与商标占用。

------

## 15. 待定项

- 上传图标是否首版纳入 WebDAV 同步，还是仅同步元数据；
- WebDAV 轮询间隔与失败退避策略的具体参数；
- Docker 扫描是否支持多 Docker 主机（初版仅本机代理）；
- 是否提供内置图标库的离线包；
- 是否需要简单的访问密码保护（自托管公网暴露场景）。

------

**结论**：RoamTab 初版采用“React 前端 + Fastify 后端 + SQLite 本地存储 + WebDAV 同步 + 只读 Docker 代理扫描 + 浏览器端可达性探测”的架构。核心边界是：**Docker 扫描负责发现，浏览器探测负责选路，WebDAV 负责多端同步，SQLite 负责本地可用性**。第一版优先保证搜索、图标管理、文件夹拖拽三条主线可用，再叠加扫描、同步与内外网切换。