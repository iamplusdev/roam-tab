import { createDb } from './index.js';
import { applyMigrations } from './apply-migrations.js';

const dbPath = process.env.DB_PATH ?? './data/roamtab.db';
const { sqlite } = createDb(dbPath);
const applied = applyMigrations(sqlite, { info: (message) => console.log(`[migrate] ${message}`) });
sqlite.close();
console.log(`[migrate] done (${applied.length} new)`);
