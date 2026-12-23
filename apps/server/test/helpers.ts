import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from '../src/db/schema.js';
import { applyMigrations } from '../src/db/apply-migrations.js';
import { HlcGenerator } from '../src/hlc.js';

export type TestDb = ReturnType<typeof createTestContext>;

/** 内存 SQLite + 完整迁移 + HLC：每个测试独立一份，互不污染 */
export function createTestContext() {
  const sqlite = new Database(':memory:');
  sqlite.pragma('foreign_keys = ON');
  applyMigrations(sqlite);
  const db = drizzle(sqlite, { schema });
  const hlc = new HlcGenerator(sqlite);
  return { sqlite, db, hlc };
}

export function countRows(sqlite: Database.Database, table: string, where = '1=1', ...params: unknown[]): number {
  const row = sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get(...params) as { n: number };
  return row.n;
}
