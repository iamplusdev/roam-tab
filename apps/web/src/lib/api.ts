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
import type { CityResult, WeatherData } from './weather';
import { bumpIconRevision } from './icon-revision';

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
  urls?: NodeUrls | null;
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

/** 当前标签页的客户端标识：随写请求上报，服务端广播变更时带回，前端据此忽略自己触发的 SSE 回声 */
const CLIENT_ID = (() => {
  try {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  } catch {
    // 忽略：非安全上下文下 randomUUID 可能不可用
  }
  return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
})();

export function getClientId(): string {
  return CLIENT_ID;
}

/** 可选 API 访问令牌：服务端设置 ROAMTAB_API_TOKEN 时，每个设备在此保存一次 */
const TOKEN_KEY = 'roamtab.apiToken';
export const AUTH_REQUIRED_EVENT = 'roamtab:auth-required';
/** 账号会话失效/未登录：前端弹出账号弹窗 */
export const SESSION_REQUIRED_EVENT = 'roamtab:session-required';

export interface AccountInfo {
  id: string;
  username: string;
  displayName: string;
  role: 'admin' | 'user';
  createdAt: number;
}

export interface AdminUser extends AccountInfo {
  disabled: boolean;
  updatedAt: number;
  nodeCount: number;
}

export interface AuthState {
  accountsEnabled: boolean;
  authRequired: boolean;
  hasAccounts: boolean;
  authenticated: boolean;
  user: AccountInfo | null;
  allowRegistration: boolean;
}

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

async function rawRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const hasBody = init?.body !== undefined && init?.body !== null;
  const token = getApiToken();
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    credentials: 'same-origin',
    headers: {
      // 仅在有请求体时声明 JSON，避免 DELETE/无 body 的 POST 被服务端以空 JSON 拒收
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'X-RoamTab-Client': CLIENT_ID,
      ...(init?.headers ?? {}),
    },
  });
  let body: { error?: string; message?: string; code?: string } | null = null;
  try {
    body = (await res.json()) as { error?: string; message?: string; code?: string };
  } catch {
    // ignore
  }
  if (!res.ok) {
    const message = body?.error ?? body?.message ?? `${res.status} ${res.statusText}`;
    const err = new Error(message) as Error & { code?: string; status?: number };
    err.code = body?.code;
    err.status = res.status;
    throw err;
  }
  return body as T;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  try {
    return await rawRequest<T>(path, init);
  } catch (err) {
    const code = (err as { code?: string }).code;
    if ((err as { status?: number }).status === 401) {
      window.dispatchEvent(new CustomEvent(code === 'SESSION_REQUIRED' ? SESSION_REQUIRED_EVENT : AUTH_REQUIRED_EVENT));
    }
    throw err;
  }
}

/** 账号接口自身不触发登录弹窗，避免登录失败时循环弹出 */
export const networkApi = {
  /** 服务端观测到的客户端 IP 候选（用于辅助判断当前网络） */
  client: () => rawRequest<{ ips: string[] }>('/network/client'),
};

export const authApi = {
  state: () => rawRequest<AuthState>('/auth/state'),
  register: (input: { username: string; password: string; displayName?: string }) =>
    rawRequest<{ user: AccountInfo; token: string; recoveryCode: string }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  login: (input: { username: string; password: string }) =>
    rawRequest<{ user: AccountInfo; token: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  logout: () => rawRequest<{ ok: boolean }>('/auth/logout', { method: 'POST' }),
  me: () => rawRequest<{ user: AccountInfo }>('/auth/me'),
  resetPassword: (input: { username: string; recoveryCode: string; newPassword: string }) =>
    rawRequest<{ ok: boolean }>('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  changePassword: (input: { currentPassword: string; newPassword: string }) =>
    rawRequest<{ ok: boolean }>('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  regenerateRecoveryCode: (input: { password: string }) =>
    rawRequest<{ recoveryCode: string }>('/auth/recovery-code', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  // ---- 管理员：账号管理 ----
  listUsers: () => rawRequest<{ users: AdminUser[] }>('/auth/users'),
  createUser: (input: { username: string; password: string; displayName?: string }) =>
    rawRequest<{ user: AccountInfo; recoveryCode: string }>('/auth/users', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  setUserDisabled: (id: string, disabled: boolean) =>
    rawRequest<{ ok: boolean }>(`/auth/users/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ disabled }),
    }),
  resetUserRecoveryCode: (id: string) =>
    rawRequest<{ recoveryCode: string }>(`/auth/users/${encodeURIComponent(id)}/recovery-code`, {
      method: 'POST',
    }),
  deleteUser: (id: string) =>
    rawRequest<{ ok: boolean }>(`/auth/users/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};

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
  uploadIcon: async (input: { filename: string; mime: string; data: string }) => {
    const result = await request<{ ref: string; mime: string; size: number }>('/icons', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    // 内容相同的图标 ref 不变，通知已渲染的同 ref 图标重新加载
    bumpIconRevision(result.ref);
    return result;
  },
  getWeather: (lat: number, lon: number) =>
    request<WeatherData>(`/widgets/weather?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`),
  searchCities: (q: string) =>
    request<{ cities: CityResult[] }>(`/widgets/cities?q=${encodeURIComponent(q)}`),
  reverseGeocode: (lat: number, lon: number) =>
    request<{ name: string | null }>(
      `/widgets/reverse-geocode?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`,
    ),
  uploadWallpaper: (input: { filename?: string; mime: string; data: string }) =>
    request<{ ref: string; mime: string; size: number; url: string }>('/wallpapers', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  /** 按网址抓取站点图标，返回保存后的本地图标 ref */
  fetchIcon: async (url: string) => {
    const result = await request<{ ref: string; mime: string; size: number; sourceUrl: string }>('/icons/fetch', {
      method: 'POST',
      body: JSON.stringify({ url }),
    });
    // 抓取到的图标与节点原先引用的 ref 相同（例如导入后缺失的图标文件被补齐）时，
    // 也通知已渲染的图标重新加载，避免要刷新页面才显示
    bumpIconRevision(result.ref);
    return result;
  },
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
