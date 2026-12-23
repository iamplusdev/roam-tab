import type Database from 'better-sqlite3';
import { HOT_SITE_SEEDS } from '@roamtab/shared';
import { HlcGenerator } from './hlc.js';
import { LOCAL_OWNER } from './owner.js';

/**
 * 首次启动时写入示例图标，让起始页开箱可见（参考 iTab 的两行网格）。
 * 仅在本地工作区为空且尚不存在任何账号时执行；首个账号注册后会认领这份数据。
 */
export function seedIfEmpty(sqlite: Database.Database, hlc: HlcGenerator): void {
  const accounts = sqlite.prepare('SELECT COUNT(*) AS n FROM auth_users').get() as { n: number };
  if (accounts.n > 0) return;
  seedWorkspace(sqlite, hlc, LOCAL_OWNER);
}

/**
 * 为指定工作区写入热门前 20 个初始图标（幂等：该工作区已有节点时跳过）。
 * 新注册账号各自获得一份初始图标，与其它账号互不可见。
 */
export function seedWorkspace(sqlite: Database.Database, hlc: HlcGenerator, ownerId: string): void {
  const count = sqlite
    .prepare('SELECT COUNT(*) AS n FROM nodes WHERE owner_id = ?')
    .get(ownerId) as { n: number };
  if (count.n > 0) return;

  const now = Date.now();

  // 与「添加图标 → 热门」分类前 20 项保持一致（共享 HOT_SITE_SEEDS 单一来源）
  const icons: Array<[string, string, string]> = HOT_SITE_SEEDS.map((s) => [s.name, s.url, s.brand]);

  const insert = sqlite.prepare(`
    INSERT INTO nodes (
      id, owner_id, type, parent_id, order_index, name, url, icon_type, icon_name,
      hlc_p, hlc_c, hlc_id, created_at, deleted
    ) VALUES (?, ?, 'link', NULL, ?, ?, ?, 'builtin', ?, ?, ?, ?, ?, 0)
  `);

  sqlite.transaction(() => {
    icons.forEach(([name, url, iconName], i) => {
      const h = hlc.now();
      const id = ownerId === LOCAL_OWNER ? `seed-${iconName}` : `seed-${ownerId}-${iconName}`;
      insert.run(
        id,
        ownerId,
        i,
        name,
        url,
        iconName,
        h.p,
        h.c,
        h.id,
        now,
      );
    });
  })();
}
