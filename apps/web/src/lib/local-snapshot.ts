import type { Node, Settings } from '@roamtab/shared';

/**
 * 本地只读快照：API 不可达（自托管服务停机 / 断网）时用最近一次成功加载的数据渲染首屏。
 * 只存节点与设置，不含 WebDAV 密码（API 已脱敏）；写操作仍走服务端，避免离线冲突。
 */
const KEY = 'roamtab:local-snapshot';
const VERSION = 1;
/** 快照体积上限，避免超出 localStorage 配额（约 5MB） */
const MAX_BYTES = 1_500_000;

export interface LocalSnapshot {
  version: number;
  savedAt: number;
  nodes: Node[];
  settings: Settings;
}

export function saveLocalSnapshot(nodes: Node[], settings: Settings): void {
  try {
    const payload: LocalSnapshot = { version: VERSION, savedAt: Date.now(), nodes, settings };
    const json = JSON.stringify(payload);
    if (json.length > MAX_BYTES) return;
    window.localStorage.setItem(KEY, json);
  } catch {
    // 配额不足 / 隐私模式：离线降级不可用，但在线功能不受影响
  }
}

export function readLocalSnapshot(): LocalSnapshot | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LocalSnapshot;
    if (parsed?.version !== VERSION || !Array.isArray(parsed.nodes) || !parsed.settings) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearLocalSnapshot(): void {
  try { window.localStorage.removeItem(KEY); } catch { /* ignore */ }
}
