import type {
  Node,
  Settings,
  SettingsPatch,
  ExportBundle,
  Discovery,
  BackupSummary,
  NetworkScope,
  NodeUrls,
} from '@roamtab/shared';

export interface ScanResult {
  ok: boolean;
  discoveredAt: number | null;
  items: Discovery[];
  error?: string;
}

export interface SyncStatus {
  enabled: boolean;
  status: string | null;
  lastSyncedAt: number | null;
  lastError: string | null;
  etag: string | null;
  deviceId: string;
  capabilities: { etagSupported: boolean; etag: string | null; exists: boolean; note?: string } | null;
  conflictCount: number;
  pendingOps: number;
}

export interface SyncOutcome {
  ok: boolean;
  action: 'pushed' | 'pulled' | 'merged' | 'unchanged' | 'skipped';
  conflicts: number;
  error?: string;
}

export interface ConflictEntry {
  nodeId: string;
  field?: string;
  local: { p: number; c: number; id: string };
  remote: { p: number; c: number; id: string };
  resolution: 'local' | 'remote' | 'structure';
  detectedAt: number;
}

/** 创建/更新节点的入参：可选字段传 null 表示清空，缺省表示保持不变 */
export type NodeUpsert = Partial<
  Omit<Node, 'url' | 'iconUrl' | 'iconName' | 'iconRef' | 'network' | 'urls'>
> & {
  name: string;
  type: Node['type'];
  url?: string | null;
  network?: NetworkScope | null;
  urls?: NodeUrls | null;
  iconUrl?: string | null;
  iconName?: string | null;
  iconRef?: string | null;
};

export type PinInput = {
  name?: string;
  url: string;
  network?: NetworkScope;
  groupId?: string;
  iconName?: string;
  iconUrl?: string;
  iconType?: Node['iconType'];
};

export interface GroupResult {
  folder: Node;
  nodes: Node[];
}

// 未显式配置 VITE_API_BASE 时，跟随部署的 base path（Vite BASE_URL），以支持反代子路径
const BASE = (() => {
  const configured = import.meta.env.VITE_API_BASE as string | undefined;
  if (configured) return configured.replace(/\/$/, '');
  const base = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');
  return `${base}api`.replace(/\/$/, '');
})();

/** 可选 API 访问令牌：服务端设置 ROAMTAB_API_TOKEN 时，每个设备在此保存一次 */
const TOKEN_KEY = 'roamtab.apiToken';
export const AUTH_REQUIRED_EVENT = 'roamtab:auth-required';

export function getApiToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) || (import.meta.env.VITE_API_TOKEN as string | undefined) || '';
  } catch {
    return (import.meta.env.VITE_API_TOKEN as string | undefined) || '';
  }
}

export function setApiToken(token: string): void {
  try { localStorage.setItem(TOKEN_KEY, token.trim()); } catch { /* 隐私模式下忽略 */ }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const hasBody = init?.body !== undefined && init?.body !== null;
  const token = getApiToken();
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      // 仅在有请求体时声明 JSON，避免 DELETE/无 body 的 POST 被服务端以空 JSON 拒收
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (res.status === 401) {
    window.dispatchEvent(new CustomEvent(AUTH_REQUIRED_EVENT));
  }
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    try {
      const body = (await res.json()) as { error?: string; message?: string };
      message = body.error ?? body.message ?? message;
    } catch {
      // ignore
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export const api = {
  listNodes: () => request<Node[]>('/nodes'),
  createNode: (input: NodeUpsert) =>
    request<Node>('/nodes', { method: 'POST', body: JSON.stringify(input) }),
  updateNode: (id: string, patch: Partial<Omit<NodeUpsert, 'name' | 'type'>> & { name?: string; type?: Node['type'] }) =>
    request<Node>(`/nodes/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteNode: (id: string) =>
    request<{ ok: boolean }>(`/nodes/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  reorder: (items: Array<{ id: string; parentId: string | null; orderIndex: number }>) =>
    request<Node[]>('/nodes/reorder', { method: 'POST', body: JSON.stringify({ items }) }),
  groupNodes: (sourceId: string, targetId: string, name?: string) =>
    request<GroupResult>('/nodes/group', {
      method: 'POST',
      body: JSON.stringify({ sourceId, targetId, ...(name ? { name } : {}) }),
    }),
  ungroupFolder: (id: string) =>
    request<{ nodes: Node[] }>(`/nodes/${encodeURIComponent(id)}/ungroup`, {
      method: 'POST',
    }),
  moveNodeToGroup: (id: string, groupId: string) =>
    request<{ nodes: Node[] }>(`/nodes/${encodeURIComponent(id)}/group`, {
      method: 'POST',
      body: JSON.stringify({ groupId }),
    }),
  getSettings: () => request<Settings>('/settings'),
  saveSettings: (settings: SettingsPatch) =>
    request<Settings>('/settings', { method: 'PUT', body: JSON.stringify(settings) }),
  exportBundle: () => request<ExportBundle>('/export'),
  importBundle: (bundle: ExportBundle) =>
    request<{ imported: number; skipped: number; total: number }>('/import', {
      method: 'POST',
      body: JSON.stringify(bundle),
    }),
  uploadIcon: (input: { filename: string; mime: string; data: string }) =>
    request<{ ref: string; mime: string; size: number }>('/icons', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  /** 按网址抓取站点图标，返回保存后的本地图标 ref */
  fetchIcon: (url: string) =>
    request<{ ref: string; mime: string; size: number; sourceUrl: string }>('/icons/fetch', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),
  scanContainers: (refresh = false) =>
    request<ScanResult>(`/scan/containers${refresh ? '?refresh=1' : ''}`),
  pinDiscovery: (id: string, input: PinInput) =>
    request<Node>(`/discoveries/${encodeURIComponent(id)}/pin`, { method: 'POST', body: JSON.stringify(input) }),
  getSyncStatus: () => request<SyncStatus>('/sync/status'),
  syncNow: () => request<SyncOutcome>('/sync/push', { method: 'POST' }),
  getConflicts: () => request<ConflictEntry[]>('/sync/conflicts'),
  getBackups: () => request<BackupSummary[]>('/backups'),
  createBackup: () => request<BackupSummary>('/backups', { method: 'POST' }),
  deleteBackup: (id: string) => request<{ ok: boolean }>(`/backups/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  restoreBackup: (id: string) =>
    request<{ ok: boolean; nodes: Node[]; settings: Settings }>(`/backups/${encodeURIComponent(id)}/restore`, {
      method: 'POST',
    }),
};
