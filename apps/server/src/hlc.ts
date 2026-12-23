import type Database from 'better-sqlite3';
import type { HLC } from '@roamtab/shared';
import { SYSTEM_OWNER } from './owner.js';

/**
 * 服务端 HLC 生成器。deviceId 持久化到 sync_state（系统 owner 行），重启不变。
 * 启动时会读取库内已有的最大 HLC 作为起点，保证重启/时钟回拨后新产生的 HLC 仍严格大于历史值。
 */
export class HlcGenerator {
  private last: HLC;
  readonly deviceId: string;

  constructor(sqlite: Database.Database) {
    // 兼容旧库：device_id 行历史上没有 owner 维度，迁移后归属 'local'，这里统一归到系统行
    const row = sqlite
      .prepare("SELECT owner_id, device_id FROM sync_state WHERE key = 'device_id' LIMIT 1")
      .get() as { owner_id?: string; device_id?: string } | undefined;

    if (row?.device_id) {
      this.deviceId = row.device_id;
      if (row.owner_id !== SYSTEM_OWNER) {
        sqlite.prepare('DELETE FROM sync_state WHERE owner_id = ? AND key = ?').run(row.owner_id ?? '', 'device_id');
        sqlite
          .prepare("INSERT OR REPLACE INTO sync_state (owner_id, key, device_id) VALUES (?, 'device_id', ?)")
          .run(SYSTEM_OWNER, this.deviceId);
      }
    } else {
      this.deviceId = `srv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      sqlite
        .prepare("INSERT OR REPLACE INTO sync_state (owner_id, key, device_id) VALUES (?, 'device_id', ?)")
        .run(SYSTEM_OWNER, this.deviceId);
    }

    const max = sqlite
      .prepare(
        `SELECT hlc_p AS p, hlc_c AS c FROM (
           SELECT hlc_p, hlc_c FROM nodes
           UNION ALL SELECT hlc_p, hlc_c FROM tombstones
           UNION ALL SELECT hlc_p, hlc_c FROM folder_orders
         ) ORDER BY p DESC, c DESC LIMIT 1`,
      )
      .get() as { p: number; c: number } | undefined;

    this.last = max ? { p: max.p, c: max.c, id: this.deviceId } : { p: 0, c: 0, id: this.deviceId };
  }

  now(): HLC {
    const p = Math.max(Date.now(), this.last.p);
    const c = p === this.last.p ? this.last.c + 1 : 0;
    this.last = { p, c, id: this.deviceId };
    return { ...this.last };
  }

  observe(remote: HLC): void {
    const p = Math.max(Date.now(), this.last.p, remote.p);
    let c: number;
    if (p === this.last.p && p === remote.p) c = Math.max(this.last.c, remote.c) + 1;
    else if (p === this.last.p) c = this.last.c + 1;
    else if (p === remote.p) c = remote.c + 1;
    else c = 0;
    this.last = { p, c, id: this.deviceId };
  }
}
