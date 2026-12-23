# RoamTab 技术方案（v0.2 收敛版）

> 基于《RoamTab 软件设计文档（初版 v0.1）》与技术评审意见修订。本版为初版开发的执行依据，v0.1 保留作为背景与决策溯源。

## 0. 相对 v0.1 的范围收敛

| 编号 | 决策 | 带来的主要变化 |
| :-- | :-- | :-- |
| C1 | 初版不做内外网探测，部署在 NAS Docker，经反向代理访问 | 删除 RoamProbe / Candidate / scope；Node 只保留单一 `url`；CORS、混合内容、Happy Eyeballs、探测参数全部移除；新增反代配置与 base path 处理 |
| C2 | WebDAV 采用推荐的正确性模型 | `updatedAt` → HLC；字段级 LWW → 记录级 LWW；新增结构合并、永久墓碑、操作队列、冲突日志、能力探测降级 |
| C3 | Docker 扫描只需容器名与端口 | Discovery 大幅简化；删除标签解析与图标推断；只读代理仅放行 `GET /containers/json`；消除 inspect 端点泄露容器 Env 的风险 |

**结论先行**：v0.1 的"发现—选路—同步"三段式收敛为 **"发现—固定—同步"**。选路由用户通过反向代理地址的一次性配置承担，系统不再做运行时路径决策。

---

## 1. 产品边界（修订）

### 1.1 初版做

1. 聚合搜索：一个搜索框，多搜索引擎切换；
2. 图标管理：Node 增删改、图标上传与降级；
3. 文件夹分组与自由拖拽：根级排序、拖入/拖出文件夹、文件夹内排序；
4. Docker 容器扫描：**列出运行中容器的名称与端口**，用户一键固定为图标并填写访问地址；
5. WebDAV 多端同步：HLC 合并 + 冲突日志 + 离线队列。

### 1.2 初版不做（含 v0.1 非目标）

- 浏览器扩展、自动替换新标签页；
- 云端托管同步与团队协作（本地可选账号提供按账号隔离的独立工作区与管理员账号管理，数据仍保存在本地 SQLite，见 README「本地账号」）；
- 移动端原生应用；
- **内外网自动切换、多候选地址、Tailscale/ZeroTier 地址发现（C1 新增）**；
- **容器标签解析、图标自动推断、反向代理地址自动推导（C3 新增）**。

---

## 2. 总体架构

```
┌──────────────────────────────────────────┐
│ 浏览器端                                  │
│ React 18 + Vite + dnd-kit + Zustand       │
│ ├ 搜索栏 / 引擎切换                        │
│ ├ 图标网格 / 文件夹 / 拖拽                 │
│ ├ RoamDock：发现项（名称 + 端口）          │
│ └ 设置页 / 冲突日志查看                    │
└──────────────────┬───────────────────────┘
                   │ HTTPS（经反向代理统一入口）
┌──────────────────▼───────────────────────┐
│ 反向代理（NAS DSM / Caddy / NPM）         │
│ TLS 终结 · 可选 Basic Auth · 子域名入口    │
└──────────────────┬───────────────────────┘
                   │ HTTP 内网
┌──────────────────▼───────────────────────┐
│ RoamTab 后端：Fastify + TypeScript         │
│ ├ /api/nodes CRUD / 排序                  │
│ ├ RoamScan：dockerode → 极简只读代理       │
│ ├ RoamSync：HLC 四阶段合并 + WebDAV         │
│ ├ 设置 / 导出导入 / 冲突日志                │
│ └ SQLite + data/icons                     │
└────────┬─────────────────────┬────────────┘
         │                     │
┌────────▼──────────┐  ┌───────▼────────────┐
│ Docker Engine     │  │ WebDAV 服务         │
│ 极简只读代理       │  │ 坚果云 / Nextcloud  │
│ 仅 GET /containers/json │                 │
└───────────────────┘  └────────────────────┘
```

### 2.1 关键架构决策（修订）

| 决策 | 结论 |
| :-- | :-- |
| 前后端形态 | 全栈 Web，轻量 Fastify 后端 + 重交互 SPA |
| 持久化 | SQLite 本地主存储；WebDAV 为多端同步介质 |
| WebDAV 访问位置 | 后端，规避浏览器 CORS；凭据仅后端保存 |
| 访问入口 | **反向代理统一入口**，应用本身只监听内网端口；推荐子域名，不推荐子路径 |
| Docker API 访问 | 极简只读代理，默认拒绝，**仅放行 `GET /containers/json`** |
| 内外网判定 | **初版删除**，用户为每个服务填写一个反代地址 |
| 发现项与正式数据 | Discovery 不参与同步；固定后转为 Node |
| 同步正确性 | HLC 记录级 LWW + 结构整组采用 + 永久墓碑 + 合并后修复 |
| 图标 | 外部 favicon / 内置图标 / 上传图标 / 按地址抓取（favicon / apple-touch-icon / og:image）；**不做容器镜像推断** |
| 拖拽 | dnd-kit，扁平 Node + `parentId` + `orderIndex` |

---

## 3. 数据模型（修订）

### 3.1 HLC 混合逻辑时钟（新增）

```ts
interface HLC {
  p: number;    // 物理毫秒
  c: number;    // 同一毫秒内的逻辑计数
  id: string;   // 设备 ID，全序兜底
}

interface HLCState {
  last: HLC;
  deviceId: string;
}

// 本地写事件
function nowHlc(state: HLCState): HLC {
  const p = Math.max(Date.now(), state.last.p);
  const c = p === state.last.p ? state.last.c + 1 : 0;
  state.last = { p, c, id: state.deviceId };
  return state.last;
}

// 观察到远端时间戳
function observeHlc(state: HLCState, remote: HLC): HLC {
  const p = Math.max(Date.now(), state.last.p, remote.p);
  let c: number;
  if (p === state.last.p && p === remote.p) c = Math.max(state.last.c, remote.c) + 1;
  else if (p === state.last.p) c = state.last.c + 1;
  else if (p === remote.p) c = remote.c + 1;
  else c = 0;
  state.last = { p, c, id: state.deviceId };
  return state.last;
}

function cmpHlc(a: HLC, b: HLC): number {
  if (a.p !== b.p) return a.p - b.p;
  if (a.c !== b.c) return a.c - b.c;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
```

`id` 使任意两台设备对"谁更新"的判断完全一致，这是收敛的前提，物理时间戳做不到。

### 3.2 Node（简化）

```ts
interface Node {
  id: string;
  type: 'link' | 'folder';
  parentId: string | null;
  orderIndex: number;
  name: string;

  // link 专有——C1 后只剩单一地址
  url?: string;
  iconType?: 'favicon' | 'builtin' | 'upload';
  iconUrl?: string;
  iconName?: string;
  iconRef?: string;

  // folder 专有
  isExpanded?: boolean;

  // 同步与生命周期
  hlc: HLC;                 // 取代 createdAt/updatedAt 的裁决字段
  createdAt: number;        // 仅用于展示
  deleted?: boolean;
  deletedAt?: number;
}
```

**相比 v0.1 删除**：`candidates`、`lastReachableAt`、`lastFailedAt` 及整个 Candidate 接口。

### 3.3 Discovery（大幅简化，C3）

```ts
interface Discovery {
  containerId: string;
  name: string;             // 容器名去掉前导 "/"
  ports: Array<{
    private: number;
    public?: number;        // 未发布端口时为 undefined
    type: 'tcp' | 'udp';
  }>;
  discoveredAt: number;
}
```

**删除**：`image`、`inferredUrl`、`labeledUrl`、`suggestedName`、`suggestedIcon`、`group`。端口不再做白名单筛选，全部列出；无 `PublicPort` 的容器照样列出，供用户参考。

### 3.4 FolderOrder（新增，结构合并单元）

```ts
interface FolderOrder {
  folderId: string;         // 根级固定为 "root"
  ids: string[];            // 该文件夹下完整、有序的子节点 ID 列表
  hlc: HLC;                 // 整组版本号
}
```

### 3.5 Tombstone / ConflictLog / SyncMeta（新增）

```ts
interface Tombstone {
  nodeId: string;
  hlc: HLC;                 // 严格大于该节点最后一次修改的 HLC
  deletedAt: number;
}

interface ConflictLog {
  nodeId: string;
  field?: keyof Node;
  local: HLC;
  remote: HLC;
  resolution: 'local' | 'remote' | 'structure';
  detectedAt: number;
}

interface SyncMeta {
  schemaVersion: 1;         // 导出格式版本，避免后续格式变更破坏历史备份
  deviceId: string;
  hlc: HLC;
  baseETag?: string;
  lastSyncedAt?: number;
}
```

### 3.6 Settings（修订：删除 probe 块）

```ts
interface Settings {
  activeEngineId: string;
  engines: SearchEngine[];
  theme: 'light' | 'dark' | 'system';
  layout: 'grid' | 'list';
  webdav?: {
    url: string;
    username: string;
    remotePath: string;
    enabled: boolean;
    // 密码仅后端保存，API 不返回明文；不参与 WebDAV 同步内容
  };
  sync: {
    intervalMs: number;     // 默认 30_000
  };
}
```

### 3.7 SQLite 表（修订）

| 表 | 用途 |
| :-- | :-- |
| `nodes` | Node 当前状态（含 `hlc` 字段） |
| `tombstones` | 永久墓碑（不再 30 天清理） |
| `folder_orders` | 结构版本 |
| `conflict_log` | 冲突记录，供 UI 展示 |
| `settings` | 设置 JSON |
| `sync_state` | ETag、时间、能力探测结果、最近错误 |
| `discoveries` | 最近一次扫描结果 |
| `icon_files` | 上传图标元数据与哈希 |
| `op_queue` | 离线操作队列（存操作，不存状态） |

---

## 4. RoamScan：极简容器扫描（C3）

### 4.1 扫描流程

1. 调用 `GET /containers/json?all=0`，只取运行中容器；
2. 从每个容器提取 `Id`、`Names[0]`（去前导 `/`）、`Ports[]`；
3. 不做端口白名单、不做 URL 推断、不解析任何标签；
4. 写入 `discoveries` 表（整表覆盖刷新）；
5. 前端 RoamDock 展示"名称 + 端口列表"，用户点击固定时填写访问地址（通常是反代地址）。

**为什么不再推断 URL**：反代路径由用户的 NAS 反代规则决定，后端无从得知；强行推断 `http://host:port` 在反代场景下 100% 错误，不如交给用户填一次。

### 4.2 只读代理：最小权限

**推荐方案：自建极简代理**（约 30 行，只放行一个端点）。示例：

```js
import http from 'node:http';

const allow = 'GET /containers/json';
http.createServer((req, res) => {
  const path = (req.url || '').split('?')[0];
  if (`${req.method} ${path}` !== allow) {
    res.writeHead(403).end('forbidden');
    return;
  }
  const upstream = http.request(
    { socketPath: '/var/run/docker.sock', path: req.url, method: 'GET', headers: { Host: 'docker' } },
    (r) => { res.writeHead(r.statusCode || 502, { 'content-type': 'application/json' }); r.pipe(res); }
  );
  upstream.on('error', () => res.writeHead(502).end());
  upstream.end();
}).listen(2375, '0.0.0.0');
```

- 该容器**不映射主机端口**，只挂在 compose 内网，供 RoamTab 访问；
- `/var/run/docker.sock` 以 `:ro` 挂载；
- 默认拒绝彻底消除 inspect 端点泄露容器环境变量（数据库密码、API Key）的风险。

**备选方案**：`tecnativa/docker-socket-proxy` 设 `CONTAINERS=1`、`POST=0`、`PUT=0`、`DELETE=0`。配置简单，但仍暴露 `GET /containers/{id}/json`（含 Env），仅在能接受该风险时使用。

**v0.1 Compose 勘误**：示例中的 `CONTAINERS=0` 会拒绝容器访问，扫描功能完全不可用，必须改为 `CONTAINERS=1`。

### 4.3 失败降级

代理不可达或 Docker socket 挂载失败时，扫描功能关闭但不影响其他能力；设置页提供"扫描已禁用"的明确状态提示。

---

## 5. RoamSync：WebDAV 合并引擎（C2）

### 5.1 同步单元

单个 `nodes.json` 全量文件，内含完整快照：

```ts
interface SyncSnapshot {
  meta: SyncMeta;
  nodes: Node[];
  tombstones: Tombstone[];
  orders: FolderOrder[];
  conflicts: ConflictLog[];
}
```

节点规模下全量文件可接受；"增量"目标改为**通过 If-Match 避免无谓覆盖**，而非缩小请求体。导出 JSON 同样携带 `schemaVersion`。

### 5.2 四阶段合并流水线（合并后必跑，顺序固定）

```ts
interface MergeResult {
  snapshot: SyncSnapshot;
  conflicts: ConflictLog[];
}

function mergeSnapshot(local: SyncSnapshot, remote: SyncSnapshot, state: HLCState): MergeResult {
  observeHlc(state, remote.meta.hlc);
  const conflicts: ConflictLog[] = [];

  // 阶段 1：记录合并——按 id 取 HLC 大者，整条覆盖，不做字段级合并
  const records = mergeRecords(local.nodes, remote.nodes, conflicts);

  // 阶段 2：结构合并——按 folderId 取 HLC 大者，整组采用；HLC 相同时按 ids 字典序裁决
  const orders = mergeOrders(local.orders, remote.orders);

  // 阶段 3：墓碑处理——墓碑 HLC 严格大于节点 HLC 才判删；败者墓碑丢弃，孤儿墓碑保留
  const { nodes, tombstones } = applyTombstones(records, local.tombstones, remote.tombstones);

  // 阶段 4：一致性修复——孤儿挂根、环断开、orderIndex 规整、悬空图标降级
  const tree = repairTree(nodes, orders, conflicts);

  return { snapshot: {
    meta: { ...remote.meta, hlc: nowHlc(state) },
    nodes: tree, tombstones, orders: tree.orders, conflicts
  }, conflicts };
}
```

**阶段 1 的设计取舍**：整条覆盖避免"Frankenstein 节点"（name 来自 A、url 来自 B），代价是两端同时改同一节点不同字段会丢一边——记录到冲突日志并在 UI 提示，不自动合并。

**阶段 3 的防复活约束**：删除时必须写 `hlc = 递增后的节点 HLC`（严格大于最后一次修改），否则迟到的旧更新能把已删节点复活。墓碑**永久保留**——30 天清理在存在离线设备时仍会复活。

**阶段 4 的修复项**：

1. `parentId` 指向不存在或非 folder → 挂回根级；
2. 沿 `parentId` 链回溯检测环 → 断开并挂回根级；
3. 每个文件夹的 `ids` 过滤掉已删/不属于该文件夹的项，去重、补齐遗漏、重排为连续整数，并回写 Node 的 `orderIndex`；
4. `iconRef` 指向不存在文件 → 降级为首字母图标。

以上均为纯函数，便于属性测试。

### 5.3 离线队列：存操作，不存状态

```ts
interface Op {
  id: string;
  hlc: HLC;
  type: 'upsert' | 'move' | 'delete';
  nodeId: string;
  payload?: Partial<Node>;
}
```

离线期间把操作追加到 `op_queue`；网络恢复后按 HLC 顺序重放到本地快照，再走同一套 `mergeSnapshot`。直接重放"最终状态"会抹掉离线期间其他端新建的节点，且无法正确丢弃迟到的旧操作。

### 5.4 同步协议与降级

**写入**：`PUT` 带 `If-Match: <baseETag>`；收到 412 → 拉取远端 → `mergeSnapshot` → 用新 ETag 重试，最多 3 次，仍失败则记录错误并保留本地状态。

**能力探测**：同步前 `HEAD` 远端文件：

- 返回 ETag → 标准模式（If-Match 乐观锁）；
- 无 ETag（如部分坚果云配置）→ 降级为"拉取比对 + 短窗口乐观锁"，并在设置页标注"该服务端同步保障较弱"；
- 明确不支持条件请求 → 提示用户，不静默降级为全量覆盖。

**触发时机**：启动、`online` 事件、手动同步、定时轮询（默认 30s，失败指数退避至 5min）。

**凭据安全**：密码仅后端保存；API 返回脱敏；导出 JSON 与同步快照均不包含 WebDAV 密码。

---

## 6. 前端设计（修订）

- **页面结构**：顶部搜索区 / 图标网格 / RoamDock 发现项面板 / 设置页 / **冲突日志入口** / 右键菜单。
- **搜索引擎**：`urlTemplate` 用 `%s` 占位，提交时 `replaceAll('%s', encodeURIComponent(query))`；输入本身是合法 URL 则直接跳转。
- **拖拽**：与 v0.1 一致；`SortableContext` 的 `items` 用业务 ID；`DragOverlay`；拖拽激活时才加 `user-select/touch-action: none`；设置激活阈值。
- **固定发现项**：RoamDock 点击固定 → 弹出表单（名称预填容器名、地址留空由用户填写、图标可选）→ 创建 Node。
- **冲突提示**：设置页/状态栏显示冲突数量与详情（节点、双方 HLC、采用的分辨率）。

### 6.1 反向代理适配（C1 新增）

- **首选子域名**（如 `roamtab.example.com` → `http://roamtab:3000`）：零 base path 问题；
- **若用子路径**（如 `/roamtab`）：需同时配置 Vite `base`、构建产物静态资源路径、Fastify 路由前缀与 API base，并在 `ROAMTAB_BASE_PATH` 环境变量中统一；文档给出完整示例，但明确标注为进阶用法；
- 后端开启 `trustProxy`，使反代后的客户端 IP 正确（`fastify({ trustProxy: true })`）；
- 反代层可选 Basic Auth，作为公网暴露时的访问控制兜底。

---

## 7. 后端 API（修订）

| 方法 | 路径 | 说明 |
| :-- | :-- | :-- |
| GET / POST | `/api/nodes` | 列表 / 新建 |
| PATCH / DELETE | `/api/nodes/:id` | 更新（写 HLC）/ 软删除（写墓碑） |
| POST | `/api/nodes/reorder` | 批量更新 `parentId/orderIndex`，写 `FolderOrder` |
| GET | `/api/scan/containers` | 扫描，返回名称 + 端口的 Discovery |
| POST | `/api/discoveries/:id/pin` | 固定为 Node（需提交 URL 与名称） |
| GET / PUT | `/api/settings` | 设置（密码脱敏） |
| POST | `/api/sync/pull` · `/api/sync/push` | 同步 |
| GET | `/api/sync/status` | 状态、最近错误、冲突数 |
| GET | `/api/sync/conflicts` | 冲突日志（新增） |
| GET / POST | `/api/export` · `/api/import` | 导入导出（带 `schemaVersion`） |

删除项：v0.1 中所有探测/候选地址相关接口（原本即无独立 API，此处确认不再引入）。

---

## 8. 部署形态（修订）

### 8.1 Docker Compose

```yaml
services:
  roamtab:
    image: ghcr.io/<you>/roamtab:latest
    expose:
      - "3000"
    volumes:
      - ./data:/app/data
    environment:
      - ROAMTAB_DOCKER_PROXY_URL=http://docker-socket-proxy:2375
      - ROAMTAB_BASE_PATH=/
    depends_on:
      - docker-socket-proxy

  docker-socket-proxy:
    build: ./docker-proxy      # 第 4.2 节极简代理
    read_only: true
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
    networks:
      - internal
```

要点：

- 基础镜像用 `node:22-slim`（非 alpine），规避 `better-sqlite3` 原生模块编译问题；
- Drizzle 以 better-sqlite3 为 driver，migration 用 drizzle-kit；
- 端口不直接映射到公网，只经反代暴露；
- NAS（群晖 DSM）路径：`/var/run/docker.sock` 在 Container Manager 中可用；若不可挂载则禁用扫描。

### 8.2 反向代理示例

Caddy（独立容器）：

```
roamtab.example.com {
  reverse_proxy roamtab:3000
  basicauth {
    user $HASHED_PASSWORD
  }
}
```

DSM 内置反向代理：来源 `roamtab.example.com` / 目标 `http://localhost:3000`，按需开启访问控制。TLS 证书由反代层管理，RoamTab 自身不处理 HTTPS。

### 8.3 数据卷

`/app/data/roamtab.db`、`/app/data/icons/`。建议定期备份 `data` 目录。

---

## 9. 安全设计（修订）

| 风险 | 措施 |
| :-- | :-- |
| Docker API 权限过大 | 极简默认拒绝代理，仅 `GET /containers/json`；不暴露 inspect，消除 Env 泄露 |
| WebDAV 凭据泄露 | 仅后端保存、AES-256-GCM 加密存 `app_secrets`（密钥为 `<DB>.key` 或 `ROAMTAB_SECRET_KEY`）、API 脱敏、导出与同步快照均不含密码；旧版 `sync_state.etag` 明文启动时自动迁移抹除；建议应用专用密码 |
| 同步覆盖丢失 | If-Match + 412 合并 + HLC 记录级裁决 + 永久墓碑 + 冲突日志 |
| 上传图标恶意文件 | 限制类型与大小，按内容哈希存储，不执行 |
| 按网址抓取图标 SSRF | 仅 http(s)、限制重定向与响应大小、拒绝云元数据地址；写接口受 API token 与同源 Origin 保护，内网 / 组网站点按需放行 |
| 发现项污染同步 | Discovery 不参与 WebDAV |
| XSS | 图标 URL 与名称输出转义，限制 `javascript:` 等协议 |
| 任意网页发起写操作 | 写操作同源 `Origin` 校验（无 Origin 的服务端调用放行），`ROAMTAB_ALLOWED_ORIGINS` 白名单放行跨域写，`ROAMTAB_STRICT_ORIGIN=0` 可关闭；CORS 跨域读仍全放行 |
| 公网暴露 | 反代 TLS + Basic Auth，或应用内可选 `ROAMTAB_API_TOKEN`（Bearer / `X-RoamTab-Token`，health 除外）；建议仅内网/VPN 访问 |

**删除项**：混合内容、HTTP 候选过滤（C1 后不再有浏览器直连内网服务的场景）。

---

## 10. 测试策略（新增）

1. **合并引擎属性测试（最关键，已落地）**：随机生成操作序列并以不同顺序/交错投放，断言所有端收敛到同一快照；覆盖墓碑不复活、环修复、结构冲突。
2. **纯函数单测（已落地）**：`cmpHlc` / `nowHlc` / `observeHlc` / `mergeRecords` / `mergeOrders` / `applyTombstones` / `repairTree`，另含地址归一化与统一网络优先级/可达性选择；共 30 项，由 CI 执行。
3. **WebDAV 兼容性矩阵（待补）**：坚果云、Nextcloud、Baikal 等，验证 ETag 能力探测与两条降级路径。
4. **扫描单测（待补）**：用固定 `containers/json` fixture 验证名称与端口提取；验证代理对非白名单路径返回 403。
5. **E2E（Playwright，部分落地）**：`e2e/app.spec.ts` 使用系统 Chrome + 独立数据库，13 项用例覆盖首屏、初始图标 seed、按地址抓取图标（含危险协议 / 元数据拦截）、API 边界、凭据脱敏、单/多地址右键菜单、畸形请求拒绝、按需加载、上传图标、PWA 离线快照、状态推送、搜索与设置中心；CI 中自动执行。拖拽三场景、固定发现项、导入导出用例待补。

---

## 11. 非功能需求与验收标准（修订）

| 项 | 目标 | 验收方法 |
| :-- | :-- | :-- |
| 首屏加载 | NAS 本地 < 1s 可交互 | 本地网络实测；Vite 构建产物主包约 110KB gzip（设置/网址导航/编辑弹窗与品牌图标按需加载） |
| 拖拽 | 60fps，无明显卡顿 | 开发者工具 Performance 录制 |
| 扫描 | 100 容器 < 2s | 构造 fixture 实测 |
| 同步收敛 | 属性测试全通过；冲突可在 UI 查到 | Vitest + 手动多端模拟 |
| 可用性 | WebDAV 不可用时本地功能不受影响 | 断网/停 WebDAV 实测 |
| 可访问性 | dnd-kit 键盘拖拽、焦点样式、右键菜单可键盘操作 | 键盘走查 |
| 兼容性 | Chrome / Edge / Firefox / Safari 现代版 | 冒烟测试 |

---

## 12. 开发计划（修订）

| 阶段 | 内容 | 预估 |
| :-- | :-- | :-- |
| 阶段 1 | Monorepo 骨架、Fastify + SQLite + Drizzle migration、搜索栏、Node CRUD、反代 base path 预留 | 1–2 周 |
| 阶段 2 | dnd-kit 拖拽核心：根级排序、拖入/拖出、持久化、FolderOrder | 1–2 周 |
| 阶段 3 | RoamScan 极简版（名称 + 端口）、极简只读代理、RoamDock 固定 | 0.5–1 周 |
| 阶段 4 | RoamSync：HLC 四阶段合并、墓碑、操作队列、冲突日志、能力探测降级、导入导出 | 1.5–2 周 |
| 阶段 5 | 图标降级、右键菜单、键盘可访问性、反代部署文档、打磨 | 1 周 |

**变化说明**：阶段 3 因裁剪而缩短；阶段 4 因引入正确性模型而延长，这是必要的投入——合并逻辑错误会导致数据丢失，代价远高于多花一周。

---

## 13. 风险与待定项（修订）

### 13.1 风险

1. **反向代理子路径**：配置不当会导致静态资源与 API 404；默认推荐子域名规避。
2. **WebDAV 服务差异**：ETag/条件请求支持不一；已设计能力探测与降级，但需实测矩阵。
3. **HLC 实现正确性**：并发交错下最容易出错；以属性测试兜底，不靠人工推理。
4. **Docker socket 权限**：极简代理需自行维护；若用户改用宽泛代理，文档明确风险自负。
5. **命名查重**：上线前检查 GitHub、npm、镜像、域名与商标。

### 13.2 待定项

- ~~上传图标是否纳入 WebDAV 同步~~ → **已定：不纳入**。图标文件为本地资产（内容哈希存储于 `data/icons/`、`icon_files` 表），快照只同步 `iconRef` 元数据；他端缺文件时前端降级为首字母图标，避免改动快照格式与 HLC 合并引擎。
- WebDAV 能力探测失败时的默认策略（提示 vs 只读模式）；
- ~~是否提供内置图标库离线包~~ → **已定**：simple-icons 矢量内联，站点品牌库拆为按需 chunk，随 PWA 静态缓存离线可用；
- NAS 多 Docker 主机支持（初版仅本机 socket）；
- 二级认证方式（Basic Auth vs 反代层 SSO）。

---

## 14. 结论

初版架构收敛为：**React SPA + Fastify/SQLite 后端 + 极简 Docker 只读代理（仅名称与端口）+ WebDAV HLC 四阶段合并 + NAS 反向代理统一入口**。

三条主线依次落地：搜索与图标管理 → 文件夹拖拽 → 容器扫描；随后接入 WebDAV 同步。核心不变量是：**SQLite 保证本地可用，WebDAV 保证多端收敛，HLC 保证合并正确，反向代理保证安全访问**。原计划推迟的「多网地址自动切换」已落地为四范围地址表 + 延迟探测 + 统一优先级策略；额外补齐了可选 API 令牌与凭据加密、PWA 离线快照、上传图标、SSE 状态推送与 CI/E2E 闭环。
