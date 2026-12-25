import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      reportsDirectory: './coverage',
      include: [
        'src/services/account-service.ts',
        'src/services/sync-service.ts',
        'src/services/icon-fetch-service.ts',
        'src/services/scan-service.ts',
        'src/services/icon-service.ts',
        'src/services/webdav-client.ts',
        'src/services/secret-store.ts',
        'src/owner.ts',
        'src/hlc.ts',
      ],
      thresholds: {
        lines: 90,
        functions: 90,
        statements: 90,
        branches: 80,
      },
    },
  },
});
