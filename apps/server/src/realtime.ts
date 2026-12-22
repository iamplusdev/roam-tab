export type ChangeKind = 'nodes' | 'settings' | 'sync';

/** 极简服务端事件总线：写操作与后台同步完成后推送给已连接的前端 */
export class RealtimeBus {
  private listeners = new Set<(payload: string) => void>();

  subscribe(fn: (payload: string) => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  publish(kind: ChangeKind): void {
    if (this.listeners.size === 0) return;
    const payload = JSON.stringify({ kind, ts: Date.now() });
    for (const fn of this.listeners) {
      try { fn(payload); } catch { /* 单个连接写失败不影响其它连接 */ }
    }
  }

  get size(): number {
    return this.listeners.size;
  }
}
