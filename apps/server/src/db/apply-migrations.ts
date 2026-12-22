import type { Database } from 'better-sqlite3';
import { migrations } from './migrations.js';

export interface MigrationLog {
  info: (message: string) => void;
}

/**
 * 迁移唯一入口：服务启动与 `pnpm db:migrate` CLI 共用。
 * 每次迁移与其版本号在同一事务内写入，避免半应用状态。
 */
export function applyMigrations(sqlite: Database, log?: MigrationLog): string[] {
  sqlite.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version TEXT PRIMARY KEY,
    applied_at INTEGER NOT NULL
  );`);
  const applied = new Set(
    (sqlite.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: string }>).map(
      (r) => r.version,
    ),
  );
  const fresh: string[] = [];
  for (const migration of migrations) {
    if (applied.has(migration.version)) continue;
    log?.info(`applying migration ${migration.version}`);
    sqlite.transaction(() => {
      sqlite.exec(migration.sql);
      sqlite
        .prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)')
        .run(migration.version, Date.now());
    })();
    fresh.push(migration.version);
  }
  return fresh;
}
