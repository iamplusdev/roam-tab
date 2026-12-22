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

export interface ScanResult {
  /** 扫描是否可用（代理可达） */
  ok: boolean;
  /** 上次成功扫描时间 */
  discoveredAt: number | null;
  items: Discovery[];
  /** 扫描不可用时的原因 */
  error?: string;
}

export class ScanService {
  constructor(
    private db: DB,
    private proxyUrl: string | null,
    private timeoutMs = 3000,
  ) {}

  /** 读取上次成功扫描的缓存（不触发网络请求） */
  cached(): ScanResult {
    const rows = this.db.select().from(discoveries).all();
    const items = rows.map(rowToDiscovery);
    const discoveredAt = items.length ? Math.max(...items.map((i) => i.discoveredAt)) : null;
    return {
      ok: this.proxyUrl !== null,
      discoveredAt,
      items,
      ...(this.proxyUrl === null ? { error: '未配置 Docker 代理（ROAMTAB_DOCKER_PROXY_URL）' } : {}),
    };
  }

  /** 触发一次扫描：调用极简代理，解析后整表覆盖写库；失败时降级返回缓存 */
  async scan(): Promise<ScanResult> {
    if (!this.proxyUrl) {
      return { ...this.cached(), ok: false, error: '未配置 Docker 代理（ROAMTAB_DOCKER_PROXY_URL）' };
    }
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      let res: Response;
      try {
        res = await fetch(`${this.proxyUrl.replace(/\/$/, '')}/containers/json?all=0`, {
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
      if (!res.ok) throw new Error(`代理返回 HTTP ${res.status}`);
      const raw = (await res.json()) as DockerContainerSummary[];
      if (!Array.isArray(raw)) throw new Error('代理返回格式错误');

      const items = parseContainers(raw);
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
