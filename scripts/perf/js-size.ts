// JavaScript downloaded on first load of each public page, from the production build.
// Runs after `next build` (`pnpm build`), or on its own: `pnpm perf:js [paths…]` (PERF_BASE_URL to use a running server).
// Writes reports/js-size.json and prints the change since the previous report.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { ROOT, startServer } from '../lib/server.ts';
import { PUBLIC_PAGES } from './pages.ts';

type PageReport = { path: string; files: number; raw: number; gzip: number; brotli: number; htmlGzip: number };

const paths = process.argv.slice(2).filter((a) => a.startsWith('/'));
const pages = paths.length ? paths : PUBLIC_PAGES;
const server = process.env.PERF_BASE_URL ? null : await startServer({ port: 3101 });
const origin = process.env.PERF_BASE_URL ?? server!.origin;

const gz = (b: Buffer) => gzipSync(b, { level: 9 }).length;
const br = (b: Buffer) => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
const body = async (url: string) => {
  const res = await fetch(url, { headers: { 'accept-encoding': 'identity' } });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
};

const cache = new Map<string, Buffer>();
const lenisInFirstLoad: string[] = [];
const captureInFirstLoad: string[] = [];
const currencyInFirstLoad: string[] = [];
const reports: PageReport[] = [];
try {
  for (const path of pages) {
    const html = await body(origin + path);
    // Skip `noModule` scripts (Next.js's legacy polyfills): browsers with ES module support never download them.
    const srcs = [...html.toString('utf8').matchAll(/<script([^>]*)\ssrc="([^"]+)"([^>]*)>/g)]
      .filter((m) => !/nomodule/i.test(m[1]! + m[3]!))
      .map((m) => m[2]!);
    const unique = [...new Set(srcs)];
    let raw = 0;
    let gzip = 0;
    let brotli = 0;
    for (const src of unique) {
      const url = new URL(src, origin).href;
      if (!cache.has(url)) cache.set(url, await body(url));
      const b = cache.get(url)!;
      // The motion layer (Lenis) is loaded on demand on desktops only (CLAUDE.md): never in the first-load JS.
      if (b.includes('smoothWheel')) lenisInFirstLoad.push(`${path}: ${src}`);
      // The visit capture and its classifier load once the page is idle (docs/lead-attribution.md §3): never here.
      if (b.includes('li_fat_id')) captureInFirstLoad.push(`${path}: ${src}`);
      // The currency converter loads only for a visitor who chose a currency (src/lib/currency-boot.ts): never here.
      if (b.includes('/api/rates')) currencyInFirstLoad.push(`${path}: ${src}`);
      raw += b.length;
      gzip += gz(b);
      brotli += br(b);
    }
    reports.push({ path, files: unique.length, raw, gzip, brotli, htmlGzip: gz(html) });
  }
} finally {
  await server?.stop();
}

const file = join(ROOT, 'reports', 'js-size.json');
const previous: { pages: PageReport[] } | null = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
const kb = (n: number) => (n / 1024).toFixed(1).padStart(7);
const delta = (path: string, now: number) => {
  const before = previous?.pages.find((p) => p.path === path)?.gzip;
  if (before === undefined) return '';
  const d = now - before;
  return Math.abs(d) < 52 ? '   ±0' : `${d > 0 ? '+' : '−'}${(Math.abs(d) / 1024).toFixed(1)} KB`;
};

console.log('\nJavaScript on first load (production build)');
console.log('page                 files   raw KB  gzip KB    br KB   html gz KB   Δ gzip');
for (const r of reports) {
  console.log(
    `${r.path.padEnd(20)} ${String(r.files).padStart(5)} ${kb(r.raw)}  ${kb(r.gzip)}  ${kb(r.brotli)}      ${kb(r.htmlGzip)}   ${delta(r.path, r.gzip)}`,
  );
}
mkdirSync(join(ROOT, 'reports'), { recursive: true });
writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), origin, pages: reports }, null, 2));
console.log(`\nSaved reports/js-size.json`);
if (lenisInFirstLoad.length) {
  console.error('\n✗ Lenis is part of the first-load JavaScript (it must stay a desktop-only dynamic import):');
  for (const l of lenisInFirstLoad) console.error(`  ${l}`);
}
if (captureInFirstLoad.length) {
  console.error(
    '\n✗ The visit capture is part of the first-load JavaScript (it must stay a dynamic import, track.ts):',
  );
  for (const l of captureInFirstLoad) console.error(`  ${l}`);
}
if (currencyInFirstLoad.length) {
  console.error(
    '\n✗ The currency converter is part of the first-load JavaScript (it must stay a dynamic import, currency-boot.ts):',
  );
  for (const l of currencyInFirstLoad) console.error(`  ${l}`);
}
if (lenisInFirstLoad.length || captureInFirstLoad.length || currencyInFirstLoad.length) process.exit(1);
