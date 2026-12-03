import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // Tests run server code directly (as React Server Components would): use the package's server entry.
      'server-only': fileURLToPath(new URL('./node_modules/server-only/empty.js', import.meta.url)),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    // Outside the project: a running `pnpm dev` (Turbopack) watches node_modules/.vitest-cache, and a test run's
    // constant writes there left it "waiting for the filesystem to settle", with every new route answering 500.
    fsModuleCachePath: join(tmpdir(), 'galaxy-star-vitest-cache'),
    environment: 'node',
    // Database tests share one MySQL test database: run files one at a time, in a single worker process. Node 22.17 on
    // this Windows build sometimes crashes natively while starting a worker; one long-lived worker avoids most starts.
    fileParallelism: false,
    maxWorkers: 1,
    isolate: false,
    testTimeout: 30_000,
    hookTimeout: 180_000,
  },
});
