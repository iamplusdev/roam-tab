import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema.js';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export type DB = ReturnType<typeof createDb>['db'];

export function createDb(dbPath: string) {
  const fullPath = resolve(dbPath);
  mkdirSync(dirname(fullPath), { recursive: true });
  const sqlite = new Database(fullPath);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  const db = drizzle(sqlite, { schema });
  return { db, sqlite };
}

export { schema };
