import { migrations } from './migrations.js';
import { createDb } from './index.js';

const dbPath = process.env.DB_PATH ?? './data/roamtab.db';
const { sqlite } = createDb(dbPath);

sqlite.exec(`
  CREATE TABLE IF NOT EXISTS schema_migrations (
    version TEXT PRIMARY KEY,
    applied_at INTEGER NOT NULL
  );
`);

const applied = new Set(
  (sqlite.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: string }>).map(
    (r) => r.version,
  ),
);

for (const migration of migrations) {
  if (applied.has(migration.version)) continue;
  console.log(`[migrate] applying ${migration.version}`);
  sqlite.transaction(() => {
    sqlite.exec(migration.sql);
    sqlite
      .prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)')
      .run(migration.version, Date.now());
  })();
}

sqlite.close();
console.log('[migrate] done');
