import { defineConfig } from 'vitest/config';

// base './' → 빌드 결과물을 어떤 하위 경로(NAS 웹 스테이션 등)에 올려도 동작
export default defineConfig({
  base: './',
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 800,
  },
  server: { host: true },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
