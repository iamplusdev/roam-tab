import type { SyncSnapshot } from '@roamtab/shared';

export interface WebDavCredentials {
  url: string;
  remotePath: string;
  username?: string;
  password?: string;
}

export interface DavProbe {
  /** 服务端是否返回 ETag（决定能否用 If-Match 乐观锁） */
  etagSupported: boolean;
  /** 远端文件当前 ETag（不存在时为 null） */
  etag: string | null;
  /** 远端文件是否存在 */
  exists: boolean;
  /** HEAD 不被支持时的降级原因 */
  note?: string;
}

export interface DavFetchResult {
  snapshot: SyncSnapshot | null;
  etag: string | null;
}

export interface DavPutResult {
  ok: boolean;
  etag: string | null;
  /** 412 冲突：需要拉取远端合并后重试 */
  conflict: boolean;
}

function normalizePath(base: string, remotePath: string): string {
  const b = base.replace(/\/+$/, '');
  const p = `/${remotePath.replace(/^\/+/, '')}`;
  return `${b}${p}`;
}

function authHeader(creds: WebDavCredentials): string | undefined {
  if (!creds.username && !creds.password) return undefined;
  const user = creds.username ?? '';
  const pass = creds.password ?? '';
  return `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
}

/**
 * 极简 WebDAV 客户端：只做 GET/HEAD/PUT 三个动作，冲突合并交给 SyncService。
 * 不内置重试循环——412 由 SyncService 按"拉取→合并→用新 ETag 重试"处理。
 */
export class WebDavClient {
  constructor(private creds: WebDavCredentials, private timeoutMs = 8000) {}

  private get target(): string {
    return normalizePath(this.creds.url, this.creds.remotePath);
  }

  private async request(method: string, init: RequestInit = {}): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const headers: Record<string, string> = {
        ...(authHeader(this.creds) ? { Authorization: authHeader(this.creds)! } : {}),
        ...(init.headers as Record<string, string> | undefined),
      };
      // init 在 headers 之前展开，确保带上鉴权头与 If-Match 合并后不被覆盖
      return await fetch(this.target, { ...init, method, headers, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  /** HEAD 探测：ETag 能力 + 远端文件当前状态 */
  async probe(): Promise<DavProbe> {
    try {
      const res = await this.request('HEAD');
      if (res.status === 404) {
        return { etagSupported: false, etag: null, exists: false };
      }
      if (!res.ok) {
        throw new Error(`HEAD 返回 HTTP ${res.status}`);
      }
      const etag = res.headers.get('etag');
      return {
        etagSupported: etag !== null,
        etag: etag ?? null,
        exists: true,
        ...(etag === null ? { note: '服务端未返回 ETag，将使用拉取比对降级模式' } : {}),
      };
    } catch (err) {
      // HEAD 失败（405/501/网络错误）→ 降级：不做能力判断，走拉取比对
      return {
        etagSupported: false,
        etag: null,
        exists: false,
        note: `HEAD 探测失败：${err instanceof Error ? err.message : String(err)}，降级为拉取比对模式`,
      };
    }
  }

  /** 拉取远端快照。404 返回 snapshot=null（首次同步） */
  async pull(): Promise<DavFetchResult> {
    const res = await this.request('GET');
    if (res.status === 404) return { snapshot: null, etag: null };
    if (!res.ok) throw new Error(`GET 返回 HTTP ${res.status}`);
    const text = await res.text();
    if (!text.trim()) return { snapshot: null, etag: res.headers.get('etag') };
    let snapshot: SyncSnapshot;
    try {
      snapshot = JSON.parse(text) as SyncSnapshot;
    } catch {
      throw new Error('远端快照不是合法 JSON');
    }
    if (!snapshot.meta || !Array.isArray(snapshot.nodes)) {
      throw new Error('远端快照格式不正确');
    }
    return { snapshot, etag: res.headers.get('etag') };
  }

  /**
   * 写入快照。
   * - 标准模式：带 If-Match: baseETag，服务端校验失败返回 412
   * - 降级模式（无 ETag）：不带 If-Match，调用方须在写入前完成拉取比对缩短冲突窗口
   */
  async push(snapshot: SyncSnapshot, baseETag: string | null): Promise<DavPutResult> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (baseETag) headers['If-Match'] = baseETag;
    const res = await this.request('PUT', {
      body: JSON.stringify(snapshot),
      headers,
    });
    if (res.status === 412) return { ok: false, etag: null, conflict: true };
    if (!res.ok) throw new Error(`PUT 返回 HTTP ${res.status}`);
    return { ok: true, etag: res.headers.get('etag'), conflict: false };
  }
}
