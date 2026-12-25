import http from 'node:http';
import { eq } from 'drizzle-orm';
import type { Discovery } from '@roamtab/shared';
import type { DB } from '../db/index.js';
import { discoveries } from '../db/schema.js';

/** Docker Engine /containers/json 的最小响应结构（只取需要的字段） */
interface DockerContainerSummary {
  Id: string;
  Names?: string[];
  Ports?: Array<{ PrivatePort: number; PublicPort?: number; Type?: string }>;
}

/** Docker 响应的最大读取字节数（防止异常响应占满内存） */
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

export const SCAN_NOT_CONFIGURED_ERROR =
  '未配置容器扫描（ROAMTAB_DOCKER_PROXY_URL 或 ROAMTAB_DOCKER_SOCKET）';

export interface ScanResult {
  /** 扫描是否可用（端点可达） */
  ok: boolean;
  /** 上次成功扫描时间 */
  discoveredAt: number | null;
  items: Discovery[];
  /** 扫描不可用时的原因 */
  error?: string;
}

/**
 * 容器扫描的接入方式：
 * - proxy：通过极简只读 HTTP 代理访问 Docker（推荐，权限最小）
 * - socket：直接连接本机 Docker Unix Socket（显式配置才启用，等于把 Docker 控制权交给本容器，风险高）
 */
export type ScanEndpoint =
  | { kind: 'proxy'; url: string }
  | { kind: 'socket'; path: string };

/** 规范 socket 路径：去掉空白与 `unix://` 前缀，空串视为未配置 */
export function normalizeSocketPath(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  if (/^unix:\/\//i.test(value)) {
    const rest = value.slice('unix://'.length);
    return rest || null;
  }
  return value;
}

/**
 * 从环境变量解析扫描端点：显式配置 `ROAMTAB_DOCKER_SOCKET` 时走 socket（优先），
 * 否则走 `ROAMTAB_DOCKER_PROXY_URL` 代理；都未配置时返回 null（扫描禁用）。
 */
export function scanEndpointFromEnv(env: NodeJS.ProcessEnv = process.env): ScanEndpoint | null {
  const socketPath = normalizeSocketPath(env.ROAMTAB_DOCKER_SOCKET);
  if (socketPath) return { kind: 'socket', path: socketPath };
  const proxyUrl = env.ROAMTAB_DOCKER_PROXY_URL?.trim();
  if (proxyUrl) return { kind: 'proxy', url: proxyUrl.replace(/\/+$/, '') };
  return null;
}

export class ScanService {
  constructor(
    private db: DB,
    private endpoint: ScanEndpoint | null,
    private timeoutMs = 3000,
  ) {}

  /** 读取上次成功扫描的缓存（不触发网络请求） */
  cached(): ScanResult {
    const rows = this.db.select().from(discoveries).all();
    const items = rows.map(rowToDiscovery);
    const discoveredAt = items.length ? Math.max(...items.map((i) => i.discoveredAt)) : null;
    return {
      ok: this.endpoint !== null,
      discoveredAt,
      items,
      ...(this.endpoint === null ? { error: SCAN_NOT_CONFIGURED_ERROR } : {}),
    };
  }

  /** 触发一次扫描：向 Docker 查询运行中容器，解析后整表覆盖写库；失败时降级返回缓存 */
  async scan(): Promise<ScanResult> {
    if (!this.endpoint) {
      return { ...this.cached(), ok: false, error: SCAN_NOT_CONFIGURED_ERROR };
    }
    try {
      const raw =
        this.endpoint.kind === 'proxy'
          ? await this.fetchViaProxy(this.endpoint.url)
          : await this.fetchViaSocket(this.endpoint.path);
      if (!Array.isArray(raw)) throw new Error('返回格式错误');
      const summaries = raw as DockerContainerSummary[];

      const items = parseContainers(summaries);
      const now = Date.now();
      this.db.transaction((tx) => {
        tx.delete(discoveries).run();
        for (const item of items) {
          tx.insert(discoveries)
            .values({
              containerId: item.containerId,
              name: item.name,
              portsJson: JSON.stringify(item.ports),
              discoveredAt: now,
            })
            .run();
        }
      });
      return { ok: true, discoveredAt: now, items };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      return { ...this.cached(), ok: false, error: `扫描失败：${reason}` };
    }
  }

  /** 通过只读 HTTP 代理请求 /containers/json */
  private async fetchViaProxy(baseUrl: string): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/containers/json?all=0`, {
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`代理返回 HTTP ${res.status}`);
      return (await res.json()) as unknown;
    } finally {
      clearTimeout(timer);
    }
  }

  /** 直接通过 Docker Unix Socket 请求 GET /containers/json?all=0（仅只读接口） */
  private fetchViaSocket(socketPath: string): Promise<unknown> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const done = (fn: () => void) => {
        if (settled) return;
        settled = true;
        fn();
      };

      const req = http.request(
        {
          socketPath,
          agent: false,
          path: '/containers/json?all=0',
          method: 'GET',
          timeout: this.timeoutMs,
          headers: { Host: 'docker', Accept: 'application/json' },
        },
        (res) => {
          const status = res.statusCode ?? 0;
          if (status < 200 || status >= 300) {
            res.resume();
            req.destroy();
            done(() => reject(new Error(`Docker Socket 返回 HTTP ${status}`)));
            return;
          }
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > MAX_RESPONSE_BYTES) {
              req.destroy();
              done(() => reject(new Error('响应过大')));
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () => {
            let parsed: unknown;
            try {
              parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            } catch {
              done(() => reject(new Error('返回格式错误')));
              return;
            }
            done(() => resolve(parsed));
          });
          res.on('error', (err) => done(() => reject(err)));
        },
      );

      req.on('timeout', () => {
        done(() => reject(new Error('请求超时')));
        req.destroy();
      });
      req.on('error', (err) => done(() => reject(err)));
      req.end();
    });
  }

  /** 按容器 ID 取一条发现项 */
  get(containerId: string): Discovery | null {
    const row = this.db.select().from(discoveries).where(eq(discoveries.containerId, containerId)).get();
    return row ? rowToDiscovery(row) : null;
  }
}

/** 固定为 Node 时要用到的原始发现项（含容器 ID，供去重判断） */
export function rowToDiscovery(row: typeof discoveries.$inferSelect): Discovery {
  return {
    containerId: row.containerId,
    name: row.name,
    ports: JSON.parse(row.portsJson) as Discovery['ports'],
    discoveredAt: row.discoveredAt,
  };
}

/** 从 Docker 原始响应提取名称与端口，不做标签解析、不做 URL 推断 */
export function parseContainers(raw: DockerContainerSummary[]): Discovery[] {
  const now = Date.now();
  return raw.map((c) => {
    // Docker 对同一端口可能同时返回 IPv4/IPv6 两条绑定，按 (private,type,public) 去重
    const seen = new Set<string>();
    const ports: Discovery['ports'] = [];
    for (const p of c.Ports ?? []) {
      const type = (p.Type === 'udp' ? 'udp' : 'tcp') as 'tcp' | 'udp';
      const key = `${p.PrivatePort}/${type}/${p.PublicPort ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      ports.push({
        private: p.PrivatePort,
        ...(p.PublicPort !== undefined ? { public: p.PublicPort } : {}),
        type,
      });
    }
    return {
      containerId: c.Id,
      name: (c.Names?.[0] ?? c.Id).replace(/^\//, ''),
      ports,
      discoveredAt: now,
    };
  });
}
