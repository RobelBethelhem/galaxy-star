import { defineConfig, devices } from '@playwright/test';

/**
 * Port 3210 by default (a server already listening there is reused). E2E_PORT + E2E_DIST_DIR start a separate dev
 * server instead, e.g. when the one on 3210 belongs to someone else or runs stale code:
 *   E2E_PORT=3230 E2E_DIST_DIR=.next-build pnpm test:e2e
 */
const PORT = Number(process.env.E2E_PORT || 3210);
const DIST_DIR = process.env.E2E_DIST_DIR;

/**
 * Browser tests: the reference renderer renders all 40 designs (tests/visual/designs.spec.ts), the reference baselines
 * (`pnpm dc:baselines`) and the website's behaviour (tests/e2e). Visual parity is `pnpm qa <page>` (scripts/qa).
 */
export default defineConfig({
  testDir: 'tests/visual',
  timeout: 120_000,
  workers: 3,
  reporter: [['list']],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1440, height: 900 },
  },
  projects: [
    // Compiles the public pages one at a time first (tests/e2e/warm-up.setup.ts: a cold `next dev` races on its
    // prerender manifest when several `[locale]` pages are first requested at once).
    // Its teardown, `website-status`, runs after every test that needs it has finished (see below).
    { name: 'warm-up', testDir: 'tests/e2e', testMatch: 'warm-up.setup.ts', teardown: 'website-status' },
    { name: 'designs', testMatch: 'designs.spec.ts', dependencies: ['warm-up'] },
    { name: 'baselines', testMatch: 'baselines.spec.ts' },
    // Behaviour of the ported website (chrome, pages): tests/e2e.
    {
      name: 'e2e',
      testDir: 'tests/e2e',
      testMatch: '*.spec.ts',
      testIgnore: '*.alone.spec.ts',
      dependencies: ['warm-up'],
    },
    // Units & reservations changing what the website shows (criterion 9: GS-P-0142 reserved, then released; an expired
    // reservation confirmed): run alone, after the other browser tests, which read the same units' statuses and the
    // projects' availability counts. `pnpm test:e2e crm-inventory-website` runs it by itself.
    { name: 'website-status', testDir: 'tests/e2e', testMatch: '*.alone.spec.ts', workers: 1 },
  ],
  webServer: {
    command: `pnpm exec next dev --port ${PORT}`,
    ...(DIST_DIR ? { env: { NEXT_DIST_DIR: DIST_DIR } } : {}),
    url: `http://localhost:${PORT}/dev/design`,
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
