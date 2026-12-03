// `pnpm perf [paths…] [--runs=3]`: Lighthouse (mobile preset) on the production build, checked against the budget.
//
// Measures the way production serves the site (docs/plan.md §7): it starts the standalone server and, in front of it,
// the production proxy (Caddy from deploy/caddy in Docker, config scripts/perf/Caddyfile) on https://localhost:3143,
// so Lighthouse sees HTTPS, HTTP/2 and Caddy's zstd/brotli compression. Docker must be running; everything started
// here is stopped and removed at the end (also on Ctrl+C). Each page gets one discarded warm-up run first (it fills
// the image optimiser's cache, like the first visitors after a deploy). PERF_BASE_URL measures another server as is
// (no local server, no Caddy). Writes HTML/JSON reports to reports/lighthouse/ and exits 1 if a page misses the
// budget. Run `pnpm build` first.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as chromeLauncher from 'chrome-launcher';
import lighthouse from 'lighthouse';
import { httpsGet, startCaddy, type RunningProxy } from '../lib/caddy.ts';
import { ROOT, startServer, type RunningServer } from '../lib/server.ts';
import { BUDGET, PUBLIC_PAGES } from './pages.ts';

const args = process.argv.slice(2);
const runs = Number(args.find((a) => a.startsWith('--runs='))?.slice(7) ?? 1);
const paths = args.filter((a) => a.startsWith('/'));
const pages = paths.length ? paths : PUBLIC_PAGES;

type Result = { path: string; performance: number; accessibility: number; lcpMs: number; cls: number; tbtMs: number };

let server: RunningServer | null = null;
let proxy: RunningProxy | null = null;
let chrome: chromeLauncher.LaunchedChrome | null = null;
async function cleanUp() {
  try {
    chrome?.kill();
  } catch {
    // Windows sometimes refuses to delete Chrome's temp profile; harmless.
  }
  chrome = null;
  await proxy?.stop();
  proxy = null;
  await server?.stop();
  server = null;
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void cleanUp().finally(() => process.exit(130)));
}

const results: Result[] = [];
const allRuns = new Map<string, Result[]>();
let origin = process.env.PERF_BASE_URL ?? '';
try {
  if (!origin) {
    // PERF_PORT moves the server (and Caddy, 41 above it) when another run holds the default ports.
    const port = Number(process.env.PERF_PORT || 3102);
    server = await startServer({ port });
    proxy = await startCaddy({ upstreamPort: port, port: port + 41 });
    origin = proxy.origin;
    // Caddy compresses only responses the app sent uncompressed: a build with NEXT_COMPRESS=true would be measured
    // with Next.js's gzip instead of production's brotli.
    const doc = await httpsGet(`${origin}/`, { 'accept-encoding': 'br, gzip' });
    if (doc.headers['content-encoding'] !== 'br') {
      throw new Error(
        `Caddy served "/" with content-encoding ${doc.headers['content-encoding'] ?? 'none'}, not br. ` +
          'Rebuild without NEXT_COMPRESS=true (`pnpm build`).',
      );
    }
  }
  chrome = await chromeLauncher.launch({
    chromeFlags: ['--headless=new', '--disable-gpu', '--ignore-certificate-errors', '--disable-quic'],
  });
  const outDir = join(ROOT, 'reports', 'lighthouse');
  mkdirSync(outDir, { recursive: true });

  for (const path of pages) {
    const attempts: (Result & { reports: string[] })[] = [];
    for (let i = proxy ? -1 : 0; i < runs; i++) {
      const out = await lighthouse(origin + path, {
        port: chrome.port,
        output: ['html', 'json'],
        logLevel: 'error',
        onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'],
      });
      if (!out) throw new Error(`Lighthouse returned no result for ${path}`);
      const { lhr } = out;
      if (lhr.runtimeError) throw new Error(`${path}: ${lhr.runtimeError.message}`);
      if (i < 0) continue; // warm-up
      if (proxy) {
        const doc = (lhr.audits['network-requests']?.details as { items?: { protocol?: string }[] } | undefined)
          ?.items?.[0];
        if (doc?.protocol !== 'h2') throw new Error(`${path}: served over ${doc?.protocol ?? '?'}, expected h2`);
      }
      attempts.push({
        path,
        performance: Math.round((lhr.categories.performance?.score ?? 0) * 100),
        accessibility: Math.round((lhr.categories.accessibility?.score ?? 0) * 100),
        lcpMs: lhr.audits['largest-contentful-paint']?.numericValue ?? Infinity,
        cls: lhr.audits['cumulative-layout-shift']?.numericValue ?? Infinity,
        tbtMs: lhr.audits['total-blocking-time']?.numericValue ?? Infinity,
        reports: out.report as string[],
      });
    }
    allRuns.set(
      path,
      attempts.map(({ reports: _r, ...r }) => r),
    );
    // Median run by performance score.
    attempts.sort((a, b) => a.performance - b.performance);
    const median = attempts[Math.floor(attempts.length / 2)]!;
    const name = path === '/' ? 'home' : path.replace(/^\//, '').replace(/[/?&=]/g, '_');
    writeFileSync(join(outDir, `${name}.report.html`), median.reports[0]!);
    writeFileSync(join(outDir, `${name}.report.json`), median.reports[1]!);
    const { reports: _reports, ...result } = median;
    results.push(result);
  }
} finally {
  await cleanUp();
}

const misses: string[] = [];
const mark = (ok: boolean) => (ok ? ' ' : '✗');
console.log(
  `\nLighthouse, mobile (${runs} run${runs > 1 ? 's, median' : ''})  ${origin}` +
    `${process.env.PERF_BASE_URL ? '' : '  (through Caddy: HTTPS, HTTP/2, brotli)'}`,
);
console.log('page                 perf   a11y    LCP s    CLS     TBT ms');
for (const r of results) {
  const checks = {
    perf: r.performance >= BUDGET.performance,
    a11y: r.accessibility >= BUDGET.accessibility,
    lcp: r.lcpMs < BUDGET.lcpMs,
    cls: r.cls < BUDGET.cls,
    tbt: r.tbtMs < BUDGET.tbtMs,
  };
  for (const [k, ok] of Object.entries(checks)) if (!ok) misses.push(`${r.path}: ${k}`);
  console.log(
    `${r.path.padEnd(20)} ${String(r.performance).padStart(3)}${mark(checks.perf)}  ${String(r.accessibility).padStart(4)}${mark(checks.a11y)}  ` +
      `${(r.lcpMs / 1000).toFixed(2).padStart(6)}${mark(checks.lcp)}  ${r.cls.toFixed(3).padStart(6)}${mark(checks.cls)}  ` +
      `${Math.round(r.tbtMs).toString().padStart(6)}${mark(checks.tbt)}`,
  );
  if (runs > 1) {
    const each = allRuns.get(r.path) ?? [];
    console.log(
      `${''.padEnd(20)} runs (perf/LCP/TBT): ${each
        .map((x) => `${x.performance}/${(x.lcpMs / 1000).toFixed(2)}s/${Math.round(x.tbtMs)}ms`)
        .join('  ')}`,
    );
  }
}
console.log(
  `\nBudget: perf ≥ ${BUDGET.performance}, a11y ≥ ${BUDGET.accessibility}, LCP < ${BUDGET.lcpMs / 1000} s, ` +
    `CLS < ${BUDGET.cls}, TBT < ${BUDGET.tbtMs} ms. Reports: reports/lighthouse/`,
);
if (misses.length) {
  console.error(`\nBudget missed: ${misses.join(', ')}`);
  process.exit(1);
}
console.log('All pages within budget.');
