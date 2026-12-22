import { defineConfig } from 'drizzle-kit';

/**
 * 仅供开发者用 drizzle-kit 查看 schema 差异（不会作为迁移入口）。
 * 迁移唯一真源：src/db/migrations.ts，由 applyMigrations() 在服务启动与 db:migrate 中共用。
 */

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'sqlite',
  dbCredentials: {
    url: process.env.DB_PATH ?? './data/roamtab.db',
  },
});
