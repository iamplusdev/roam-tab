import type Database from 'better-sqlite3';
import { HOT_SITE_SEEDS } from '@roamtab/shared';
import { HlcGenerator } from './hlc.js';

/**
 * 首次启动时写入示例图标，让起始页开箱可见（参考 iTab 的两行网格）。
 * 仅在 nodes 表为空时执行。
 */
export function seedIfEmpty(sqlite: Database.Database, hlc: HlcGenerator): void {
  const count = sqlite.prepare('SELECT COUNT(*) AS n FROM nodes').get() as { n: number };
  if (count.n > 0) return;

  const now = Date.now();

  // 与「添加图标 → 热门」分类前 20 项保持一致（共享 HOT_SITE_SEEDS 单一来源）
  const icons: Array<[string, string, string]> = HOT_SITE_SEEDS.map((s) => [s.name, s.url, s.brand]);

  const insert = sqlite.prepare(`
    INSERT INTO nodes (
      id, type, parent_id, order_index, name, url, icon_type, icon_name,
      hlc_p, hlc_c, hlc_id, created_at, deleted
    ) VALUES (?, 'link', NULL, ?, ?, ?, 'builtin', ?, ?, ?, ?, ?, 0)
  `);

  sqlite.transaction(() => {
    icons.forEach(([name, url, iconName], i) => {
      const h = hlc.now();
      insert.run(
        `seed-${iconName}`,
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
