import type Database from 'better-sqlite3';
import { HlcGenerator } from './hlc.js';

/**
 * 首次启动时写入示例图标，让起始页开箱可见（参考 iTab 的两行网格）。
 * 仅在 nodes 表为空时执行。
 */
export function seedIfEmpty(sqlite: Database.Database, hlc: HlcGenerator): void {
  const count = sqlite.prepare('SELECT COUNT(*) AS n FROM nodes').get() as { n: number };
  if (count.n > 0) return;

  const now = Date.now();

  const icons: Array<[string, string, string]> = [
    ['GitHub', 'https://github.com', 'github'],
    ['Figma', 'https://www.figma.com', 'figma'],
    ['Vercel', 'https://vercel.com', 'vercel'],
    ['React', 'https://react.dev', 'react'],
    ['Java 学习', 'https://www.oracle.com/java', 'java'],
    ['Gmail', 'https://mail.google.com', 'gmail'],
    ['CSDN', 'https://www.csdn.net', 'csdn'],
    ['Idea 项目', 'https://www.jetbrains.com/idea', 'idea'],
    ['ShieldsIO', 'https://shields.io', 'shields'],
    ['飞书', 'https://www.feishu.cn', 'feishu'],
    ['力扣', 'https://leetcode.cn', 'leetcode'],
    ['WPS', 'https://www.wps.cn', 'wps'],
    ['Arco Design', 'https://arco.design', 'arco'],
    ['Ant Design Vue', 'https://antdv.com', 'antdv'],
  ];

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
