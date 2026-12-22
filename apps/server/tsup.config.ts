import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  target: 'node22',
  outDir: 'dist',
  clean: true,
  // workspace 源码包必须内联，否则产物运行时找不到 src 子模块的相对引用
  noExternal: ['@roamtab/shared'],
});
