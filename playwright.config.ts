import { defineConfig, devices } from '@playwright/test';
import { mkdirSync } from 'node:fs';

/** E2E 使用独立数据库与端口，不触碰本地预览数据（apps/server/data/roamtab.db） */
const PORT = 3100;
const DB_PATH = './.workbuddy/tmp/e2e/roamtab.db';
mkdirSync('./.workbuddy/tmp/e2e', { recursive: true });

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
    { name: 'chrome', use: { ...devices['Desktop Chrome'], channel: 'chrome', headless: true } },
  ],
  webServer: {
    command: 'node apps/server/dist/index.js',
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
});
