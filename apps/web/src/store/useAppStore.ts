import { create } from 'zustand';
import type { IconGroup, Node, Settings, SettingsPatch, SearchEngine, ExportBundle } from '@roamtab/shared';
import { DEFAULT_GROUP_ID, DEFAULT_SETTINGS, mergeSettings } from '@roamtab/shared';
import { readLocalSnapshot, saveLocalSnapshot } from '../lib/local-snapshot';
import {
  api,
  type ScanResult,
  type SyncStatus,
  type SyncOutcome,
  type ConflictEntry,
  type NodeUpsert,
  type PinInput,
} from '../lib/api';

interface AppState {
  nodes: Node[];
  settings: Settings;
  /** 当前展示的图标分组（仅本设备 UI 状态，持久化在 localStorage） */
  activeGroupId: string;
  loading: boolean;
  error: string | null;
  /** API 不可达时展示本地快照（只读浏览） */
  offline: boolean;

  // RoamDock 扫描状态
  scan: ScanResult | null;
  scanning: boolean;

  // 同步状态
  syncStatus: SyncStatus | null;
  conflicts: ConflictEntry[];
  syncing: boolean;
  lastSyncOutcome: SyncOutcome | null;

  load: (opts?: { silent?: boolean }) => Promise<boolean>;
  clearError: () => void;
  addNode: (input: NodeUpsert) => Promise<boolean>;
  editNode: (id: string, patch: Partial<Omit<NodeUpsert, 'name' | 'type'>> & { name?: string; type?: Node['type'] }) => Promise<boolean>;
  removeNode: (id: string) => Promise<boolean>;
  reorderNodes: (items: Array<{ id: string; parentId: string | null; orderIndex: number }>) => Promise<void>;
  groupNodes: (sourceId: string, targetId: string) => Promise<Node | null>;
  moveNodeToGroup: (id: string, groupId: string) => Promise<boolean>;
  ungroupFolder: (id: string) => Promise<boolean>;
  toggleFolder: (id: string) => Promise<void>;
  saveSettings: (patch: SettingsPatch) => Promise<boolean>;
  resetSettings: () => Promise<boolean>;
  setActiveGroup: (id: string) => void;
  addGroup: (name: string) => Promise<string | null>;
  renameGroup: (id: string, name: string) => Promise<boolean>;
  importBundle: (bundle: ExportBundle) => Promise<{ imported: number; skipped: number } | null>;
  setEngine: (id: string) => Promise<void>;
  getEngine: () => SearchEngine;
  scanContainers: (refresh?: boolean) => Promise<void>;
  pinDiscovery: (id: string, input: PinInput) => Promise<boolean>;
  /** 批量固定发现项（逐个提交，全部完成后统一刷新一次节点列表） */
  pinDiscoveries: (items: Array<{ id: string; input: PinInput }>) => Promise<{ ok: number; failed: number; error: string | null }>;
  refreshSync: () => Promise<void>;
  syncNow: () => Promise<void>;
  loadConflicts: () => Promise<void>;
}

function errMsg(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

const ACTIVE_GROUP_KEY = 'roamtab:active-group';

function readActiveGroup(): string {
  try {
    if (typeof window === 'undefined') return DEFAULT_GROUP_ID;
    return window.localStorage.getItem(ACTIVE_GROUP_KEY) || DEFAULT_GROUP_ID;
  } catch {
    return DEFAULT_GROUP_ID;
  }
}

function writeActiveGroup(id: string): void {
  try {
    window.localStorage.setItem(ACTIVE_GROUP_KEY, id);
  } catch {
    // 隐私模式等场景下 localStorage 不可用，忽略即可
  }
}

/** 把 PATCH 语义（undefined 保持不变、null 清空）应用到本地节点，供乐观更新使用 */
function applyNodePatch(
  node: Node,
  patch: Partial<Omit<NodeUpsert, 'name' | 'type'>> & { name?: string; type?: Node['type'] },
): Node {
  const next: Record<string, unknown> = { ...node };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (value === null) delete next[key];
    else next[key] = value;
  }
  return next as unknown as Node;
}

function newGroupId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `group-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// 本地写操作序号：任何写操作（乐观更新 / 设置保存 / 删除等）都会递增。
// 全量 load() 若在写操作之前发起，返回时数据可能已过期，直接丢弃，避免把刚保存的修改冲掉
// （典型场景：WebDAV 自动同步完成推送的 SSE 触发 load()，与编辑保存并发）。
let mutationSeq = 0;
let loadSeq = 0;

export const useAppStore = create<AppState>((set, get) => ({
  nodes: [],
  settings: DEFAULT_SETTINGS,
  activeGroupId: readActiveGroup(),
  loading: true,
  error: null,
  offline: false,
  scan: null,
  scanning: false,
  syncStatus: null,
  conflicts: [],
  syncing: false,
  lastSyncOutcome: null,

  load: async (opts) => {
    const silent = opts?.silent === true;
    const myLoad = ++loadSeq;
    const startSeq = mutationSeq;
    // 该次请求是否已过期：出现了更新的一次 load，或等待期间发生了本地写操作
    const stale = () => myLoad !== loadSeq || startSeq !== mutationSeq;
    try {
      if (!silent) set({ loading: true, error: null });
      const [nodes, settings] = await Promise.all([api.listNodes(), api.getSettings()]);
      // 过期响应直接丢弃，不能用旧快照盖掉刚保存的图标 / 设置
      if (stale()) {
        if (!silent) set({ loading: false });
        return false;
      }
      const groups =
        Array.isArray(settings.groups) && settings.groups.length > 0 ? settings.groups : DEFAULT_SETTINGS.groups;
      const saved = get().activeGroupId;
      const activeGroupId = groups.some((g) => g.id === saved) ? saved : groups[0].id;
      writeActiveGroup(activeGroupId);
      saveLocalSnapshot(nodes, settings);
      set({ nodes, settings, activeGroupId, loading: false, offline: false });
      return true;
    } catch (err) {
      // 过期请求出错同样不覆盖当前状态
      if (stale()) {
        if (!silent) set({ loading: false });
        return false;
      }
      // 需要登录时由账号弹窗承接，不在背景显示离线/报错横幅，也避免展示旧快照
      if ((err as { code?: string }).code === 'SESSION_REQUIRED') {
        set({ loading: false, error: null, offline: false });
        return false;
      }
      // 服务不可达时用最近一次成功加载的本地快照渲染，避免首屏空白
      const snapshot = readLocalSnapshot();
      if (snapshot) {
        const groups =
          Array.isArray(snapshot.settings.groups) && snapshot.settings.groups.length > 0
            ? snapshot.settings.groups
            : DEFAULT_SETTINGS.groups;
        const saved = get().activeGroupId;
        const activeGroupId = groups.some((g) => g.id === saved) ? saved : groups[0].id;
        set({
          nodes: snapshot.nodes,
          settings: snapshot.settings,
          activeGroupId,
          loading: false,
          offline: true,
          error: null,
        });
      } else {
        set({ error: errMsg(err, '加载失败'), loading: false, offline: true });
      }
      return false;
    }
  },

  clearError: () => set({ error: null }),

  addNode: async (input) => {
    mutationSeq++;
    try {
      const node = await api.createNode(input);
      set((s) => ({ nodes: [...s.nodes, node], error: null }));
      return true;
    } catch (err) {
      set({ error: errMsg(err, '创建失败') });
      return false;
    }
  },

  editNode: async (id, patch) => {
    mutationSeq++;
    // 乐观更新：先在本地应用修改（弹窗可立即关闭、网格即时变化），请求失败再回滚该节点
    const previous = get().nodes.find((n) => n.id === id);
    if (previous) {
      set((s) => ({
        nodes: s.nodes.map((n) => (n.id === id ? applyNodePatch(n, patch) : n)),
        error: null,
      }));
    }
    try {
      const updated = await api.updateNode(id, patch);
      set((s) => ({ nodes: s.nodes.map((n) => (n.id === id ? updated : n)), error: null }));
      return true;
    } catch (err) {
      if (previous) {
        set((s) => ({
          nodes: s.nodes.map((n) => (n.id === id ? previous : n)),
          error: errMsg(err, '更新失败'),
        }));
      } else {
        set({ error: errMsg(err, '更新失败') });
      }
      return false;
    }
  },

  removeNode: async (id) => {
    mutationSeq++;
    const snapshot = get().nodes;
    const target = snapshot.find((n) => n.id === id);
    if (!target) return false;

    // 乐观移除：本地先移除图标；文件夹的直接子节点按服务端规则提升到同分组根级末尾
    const children =
      target.type === 'folder' ? snapshot.filter((n) => n.parentId === id) : [];
    let nextNodes = snapshot.filter((n) => n.id !== id);
    if (children.length > 0) {
      const groupId = target.groupId ?? null;
      const rootMax = nextNodes
        .filter((n) => n.parentId === null && (n.groupId ?? null) === groupId)
        .reduce((max, n) => Math.max(max, n.orderIndex), -1);
      const promoted = new Map(
        children
          .slice()
          .sort((a, b) => a.orderIndex - b.orderIndex || a.id.localeCompare(b.id))
          .map((child, i) => [
            child.id,
            { ...child, parentId: null, groupId: groupId ?? undefined, orderIndex: rootMax + 1 + i },
          ]),
      );
      nextNodes = nextNodes.map((n) => promoted.get(n.id) ?? n);
    }
    set({ nodes: nextNodes, error: null });
    try {
      await api.deleteNode(id);
      // 不再每次删除都全量拉取：服务端变更通过 SSE 合并去抖后统一刷新一次，
      // 连续快速删除时不会反复覆盖整份节点列表导致卡顿
      return true;
    } catch (err) {
      // 删除失败：恢复被删节点及被提升子节点的原归属
      set((s) => {
        const byId = new Map(snapshot.map((n) => [n.id, n]));
        const restored = s.nodes.map((n) => {
          const orig = byId.get(n.id);
          return orig && orig.parentId === id ? orig : n;
        });
        if (!restored.some((n) => n.id === id)) restored.push(target);
        return { nodes: restored, error: errMsg(err, '删除失败') };
      });
      return false;
    }
  },

  reorderNodes: async (items) => {
    mutationSeq++;
    const previous = get().nodes;
    // 乐观更新：先按 items 重排 parentId/orderIndex
    const patchMap = new Map(items.map((i) => [i.id, i]));
    const optimistic = previous.map((n) => {
      const p = patchMap.get(n.id);
      return p ? { ...n, parentId: p.parentId, orderIndex: p.orderIndex } : n;
    });
    set({ nodes: optimistic, error: null });
    try {
      const serverNodes = await api.reorder(items);
      // 用服务端返回的 HLC 覆盖，保证同步字段正确
      const serverMap = new Map(serverNodes.map((n) => [n.id, n]));
      set((s) => ({ nodes: s.nodes.map((n) => serverMap.get(n.id) ?? n) }));
    } catch (err) {
      set({
        nodes: previous,
        error: errMsg(err, '排序保存失败'),
      });
    }
  },

  groupNodes: async (sourceId, targetId) => {
    mutationSeq++;
    try {
      const result = await api.groupNodes(sourceId, targetId);
      set({ nodes: result.nodes, error: null });
      return result.folder;
    } catch (err) {
      set({ error: errMsg(err, '合并为文件夹失败') });
      return null;
    }
  },

  moveNodeToGroup: async (id, groupId) => {
    mutationSeq++;
    try {
      const result = await api.moveNodeToGroup(id, groupId);
      set({ nodes: result.nodes, error: null });
      return true;
    } catch (err) {
      set({ error: errMsg(err, '移动到分组失败') });
      return false;
    }
  },

  ungroupFolder: async (id) => {
    mutationSeq++;
    try {
      const result = await api.ungroupFolder(id);
      set({ nodes: result.nodes, error: null });
      return true;
    } catch (err) {
      set({ error: errMsg(err, '释放分组失败') });
      return false;
    }
  },

  toggleFolder: async (id) => {
    mutationSeq++;
    const previous = get().nodes;
    const node = previous.find((n) => n.id === id);
    if (!node) return;
    const nextExpanded = !node.isExpanded;
    set({ nodes: previous.map((n) => (n.id === id ? { ...n, isExpanded: nextExpanded } : n)) });
    try {
      const updated = await api.updateNode(id, { isExpanded: nextExpanded });
      set((s) => ({ nodes: s.nodes.map((n) => (n.id === id ? updated : n)) }));
    } catch (err) {
      set({
        nodes: previous,
        error: errMsg(err, '折叠状态保存失败'),
      });
    }
  },

  saveSettings: async (patch) => {
    mutationSeq++;
    const previous = get().settings;
    // 乐观应用，界面即时响应；以服务端返回为准
    set({ settings: mergeSettings(previous, patch), error: null });
    try {
      const merged = await api.saveSettings(patch);
      set({ settings: merged, error: null });
      // 同步开关/间隔可能变化，刷新状态以驱动按钮可用性
      void get().refreshSync();
      return true;
    } catch (err) {
      set({ settings: previous, error: errMsg(err, '保存设置失败') });
      return false;
    }
  },

  resetSettings: async () => {
    mutationSeq++;
    const previous = get().settings;
    // 仅重置外观与行为设置，保留 WebDAV 同步配置与凭据、网络配置，以及用户已建的图标分组
    const patch: SettingsPatch = { ...DEFAULT_SETTINGS };
    delete patch.webdav;
    delete patch.groups;
    delete patch.network;
    set({ settings: mergeSettings(previous, patch), error: null });
    try {
      const merged = await api.saveSettings(patch);
      set({ settings: merged, error: null });
      void get().refreshSync();
      return true;
    } catch (err) {
      set({ settings: previous, error: errMsg(err, '重置设置失败') });
      return false;
    }
  },

  setActiveGroup: (id) => {
    if (!get().settings.groups.some((g) => g.id === id)) return;
    writeActiveGroup(id);
    set({ activeGroupId: id });
  },

  addGroup: async (name) => {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const id = newGroupId();
    const groups: IconGroup[] = [...get().settings.groups, { id, name: trimmed }];
    const ok = await get().saveSettings({ groups });
    if (!ok) return null;
    get().setActiveGroup(id);
    return id;
  },

  renameGroup: async (id, name) => {
    const trimmed = name.trim();
    if (!trimmed) return false;
    const groups: IconGroup[] = get().settings.groups.map((g) =>
      g.id === id ? { ...g, name: trimmed } : g,
    );
    return get().saveSettings({ groups });
  },

  importBundle: async (bundle) => {
    mutationSeq++;
    try {
      const result = await api.importBundle(bundle);
      await get().load({ silent: true });
      set({ error: null });
      return { imported: result.imported, skipped: result.skipped };
    } catch (err) {
      set({ error: errMsg(err, '导入失败') });
      return null;
    }
  },

  setEngine: async (id) => {
    const previous = get().settings;
    set({ settings: { ...previous, activeEngineId: id } });
    try {
      const merged = await api.saveSettings({ activeEngineId: id });
      set({ settings: merged });
    } catch (err) {
      set({ settings: previous, error: errMsg(err, '切换搜索引擎失败') });
    }
  },

  getEngine: () => {
    const { settings } = get();
    return settings.engines.find((e) => e.id === settings.activeEngineId) ?? settings.engines[0];
  },

  scanContainers: async (refresh = false) => {
    try {
      set({ scanning: true });
      const result = await api.scanContainers(refresh);
      set({ scan: result });
    } catch (err) {
      set({
        scan: { ok: false, discoveredAt: null, items: [], error: errMsg(err, '扫描失败') },
      });
    } finally {
      set({ scanning: false });
    }
  },

  pinDiscovery: async (id, input) => {
    try {
      await api.pinDiscovery(id, input);
      await get().load({ silent: true });
      set({ error: null });
      return true;
    } catch (err) {
      set({ error: errMsg(err, '固定失败') });
      return false;
    }
  },

  pinDiscoveries: async (items) => {
    let ok = 0;
    let failed = 0;
    let lastError: string | null = null;
    for (const item of items) {
      try {
        await api.pinDiscovery(item.id, item.input);
        ok += 1;
      } catch (err) {
        failed += 1;
        lastError = errMsg(err, '固定失败');
      }
    }
    if (ok > 0) await get().load({ silent: true });
    set({ error: failed > 0 ? lastError : null });
    return { ok, failed, error: lastError };
  },

  refreshSync: async () => {
    try {
      set({ syncStatus: await api.getSyncStatus() });
    } catch {
      // 同步状态获取失败不应影响主界面
    }
  },

  syncNow: async () => {
    try {
      set({ syncing: true, error: null });
      const outcome = await api.syncNow();
      set({ lastSyncOutcome: outcome });
      // 同步可能合并了远端节点，静默刷新本地列表、状态与冲突日志
      await Promise.all([get().load({ silent: true }), get().refreshSync(), get().loadConflicts()]);
    } catch (err) {
      set({
        lastSyncOutcome: { ok: false, action: 'skipped', conflicts: 0, error: errMsg(err, '同步失败') },
      });
    } finally {
      set({ syncing: false });
    }
  },

  loadConflicts: async () => {
    try {
      set({ conflicts: await api.getConflicts() });
    } catch {
      set({ conflicts: [] });
    }
  },
}));
