import { defineConfig, devices } from '@playwright/test';
import { mkdirSync } from 'node:fs';

/** E2E 使用独立数据库与端口，不触碰本地预览数据（apps/server/data/roamtab.db） */
const PORT = 3100;
const ACCOUNTS_PORT = 3101;
const DB_PATH = './.workbuddy/tmp/e2e/roamtab.db';
const ACCOUNTS_DB_PATH = './.workbuddy/tmp/e2e/accounts.db';
mkdirSync('./.workbuddy/tmp/e2e', { recursive: true });

const browser = { ...devices['Desktop Chrome'], channel: 'chrome', headless: true };

/** 每次从干净数据库启动：清空主套件（含 WAL/密钥）与账号套件数据库，保证断言可重复 */
function resetDbServerCommand(dbPath: string): string {
  const reset = [dbPath, `${dbPath}-wal`, `${dbPath}-shm`, `${dbPath}.key`];
  const list = reset.map((f) => `'${f}'`).join(',');
  return `node -e "const fs=require('fs');for(const f of [${list}])try{fs.rmSync(f)}catch{}" && node apps/server/dist/index.js`;
}

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  expect: { timeout: 6_000 },
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? [['github'], ['list']] : [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'main', use: browser, testIgnore: '**/accounts.spec.ts' },
    { name: 'accounts', use: { ...browser, baseURL: `http://127.0.0.1:${ACCOUNTS_PORT}` }, testMatch: '**/accounts.spec.ts' },
  ],
  webServer: [
    {
      command: resetDbServerCommand(DB_PATH),
      env: {
        NODE_ENV: 'production',
        DB_PATH,
        PORT: String(PORT),
        HOST: '127.0.0.1',
        LOG_LEVEL: 'warn',
      },
      url: `http://127.0.0.1:${PORT}/api/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    {
      // 账号套件使用独立库与强制登录模式，避免影响主套件的无账号开箱即用断言
      command: resetDbServerCommand(ACCOUNTS_DB_PATH),
      env: {
        NODE_ENV: 'production',
        DB_PATH: ACCOUNTS_DB_PATH,
        PORT: String(ACCOUNTS_PORT),
        HOST: '127.0.0.1',
        LOG_LEVEL: 'warn',
        ROAMTAB_ACCOUNTS: '1',
        ROAMTAB_ALLOW_REGISTRATION: '1',
      },
      url: `http://127.0.0.1:${ACCOUNTS_PORT}/api/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
  ],
});
