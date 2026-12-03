// `pnpm qa <page> [--variant=a,b] [--theme=dark|light] [--width=1440]`: compares one of our pages (or chrome
// states) with the reference render of its design file (registry: tests/visual/qa-pages.ts; docs/porting.md "QA").
//
// For every variant × theme × width it captures both sides (reduced motion unless the variant asks for motion,
// frozen clock, fonts and images loaded) and writes to docs/qa/<page>/:
//   <variant>-<theme>-<width>.jpg   reference | ours | pixel diff (git-ignored)
//   report.json                     mismatch % and DOM-structure differences per variant (committed)
// Exits 1 when a variant has DOM differences or more mismatched pixels than its pass mark (0.5 % by default).
//
// Starts its own `next dev` on port 3220 (QA_PORT) with QA_UNOPTIMIZED_IMAGES=1 (next/image then serves the original
// files, like the reference), building into .next-qa (QA_DIST_DIR, e.g. .next-qa2 when another server holds .next-qa)
// so it can run next to `pnpm dev`; or uses QA_BASE_URL (a dev server started with QA_UNOPTIMIZED_IMAGES=1).
//
// CRM screens (`crm: true` in the registry) are captured signed in as a Super Admin of the dev database (a QA user,
// tests/support/crm-auth.ts `ensureStaff`; random password, session cookie only) with the theme in the crm-theme cookie.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Browser } from '@playwright/test';
import sharp from 'sharp';
import { ROOT, loadEnv } from '../lib/env.ts';
import {
  QA_PAGES,
  VIEWPORT_HEIGHT,
  type QaPage,
  type QaSide,
  type QaTheme,
  type QaVariant,
} from '../../tests/visual/qa-pages.ts';
import { EXTRACT_DOM, diffDom, type DomNode } from './dom.ts';
import { connect, databaseUrl } from '../lib/db.ts';
import { ensureStaff, sessionCookie } from '../../tests/support/crm-auth.ts';
import { and, asc, eq } from 'drizzle-orm';
import type { Role } from '../../src/server/auth/permissions.ts';
import * as t from '../../src/server/db/schema/index.ts';
import { comparePixels, sideBySide } from './pixels.ts';

const FROZEN_TIME = new Date('2026-11-02T09:00:00Z');
const DEFAULT_PASS = 0.5;
const DOM_OPTIONS = {
  // `still` (motion off) and `io` (reveals) are root state classes; the reference sets `still`, ours never does.
  ignoreClasses: ['still', 'io'],
  skipTags: ['script', 'style', 'link', 'noscript', 'template'],
};

// ── Arguments ────────────────────────────────────────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const opt = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const list = (name: string) => opt(name)?.split(',').filter(Boolean);
const pageKey = args.find((a) => !a.startsWith('--'));
if (!pageKey || !QA_PAGES[pageKey]) {
  console.error(`Usage: pnpm qa <page> [--variant=a,b] [--theme=dark|light] [--width=1440|390]`);
  console.error(`Pages: ${Object.keys(QA_PAGES).join(', ')}`);
  process.exit(1);
}
const qaPage: QaPage = QA_PAGES[pageKey]!;
const onlyVariants = list('variant');
const onlyThemes = list('theme') as QaTheme[] | undefined;
const onlyWidths = list('width')?.map(Number);

// ── Dev server ───────────────────────────────────────────────────────────────────────────────────────────────
type Server = { origin: string; stop: () => void };

async function waitFor(url: string, timeoutMs: number, alive: () => boolean = () => true) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (!alive()) throw new Error('the dev server exited');
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // not listening yet
    }
    if (Date.now() > deadline) throw new Error(`${url} did not answer within ${timeoutMs / 1000} s`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

async function startServer(): Promise<Server> {
  if (process.env.QA_BASE_URL) return { origin: process.env.QA_BASE_URL.replace(/\/$/, ''), stop: () => {} };
  loadEnv();
  if (!existsSync(join(ROOT, 'public', 'fonts'))) {
    execFileSync(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts', 'fonts.ts')], { stdio: 'inherit' });
  }
  const port = Number(process.env.QA_PORT ?? 3220);
  const child = spawn(
    process.execPath,
    [join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next'), 'dev', '--port', String(port)],
    {
      cwd: ROOT,
      env: { ...process.env, QA_UNOPTIMIZED_IMAGES: '1', NEXT_DIST_DIR: process.env.QA_DIST_DIR || '.next-qa' },
      stdio: ['ignore', 'ignore', 'inherit'],
    },
  );
  const origin = `http://localhost:${port}`;
  const stop = () => {
    if (child.exitCode !== null || !child.pid) return;
    // next dev runs the server in a child process: end the whole tree.
    if (process.platform === 'win32') {
      try {
        execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      } catch {
        // already gone
      }
    } else child.kill('SIGTERM');
  };
  try {
    await waitFor(`${origin}/dev/design`, 180_000, () => child.exitCode === null);
  } catch (e) {
    stop();
    throw e;
  }
  return { origin, stop };
}

// ── Capture ──────────────────────────────────────────────────────────────────────────────────────────────────
type Shot = { png: Buffer; dom: DomNode | null };

/**
 * The signed-in session for CRM screens: a QA Super Admin in the dev database (created once, no known password). With
 * `viewAs`, a session of its own "viewing as" that role (for Sales Agent, as the first active agent by name, as the
 * Dashboard's select picks), set on the session row as `viewAsAction` sets it (QA's own session: not audited).
 */
async function crmSession(viewAs?: Role): Promise<{ name: string; value: string }> {
  loadEnv();
  const conn = connect(databaseUrl('dev'));
  try {
    const user = await ensureStaff(conn.db, {
      email: 'qa-super-admin@crm-test.invalid',
      name: 'QA Super Admin',
      role: 'super_admin',
    });
    const c = await sessionCookie(conn.db, user.id, { hours: 6 });
    if (viewAs) {
      const [person] =
        viewAs === 'sales_agent'
          ? await conn.db
              .select({ id: t.users.id })
              .from(t.users)
              .where(and(eq(t.users.role, 'sales_agent'), eq(t.users.active, true), eq(t.users.banned, false)))
              .orderBy(asc(t.users.name))
              .limit(1)
          : [];
      await conn.db
        .update(t.sessions)
        .set({ viewAsRole: viewAs, viewAsUserId: person?.id ?? null })
        .where(eq(t.sessions.token, c.token));
    }
    return { name: c.name, value: c.value };
  } finally {
    await conn.close();
  }
}
let session: { name: string; value: string } | null = null;
const viewAsSessions = new Map<Role, { name: string; value: string }>();
async function sessionFor(variant: QaVariant): Promise<{ name: string; value: string }> {
  if (!variant.viewAs) return session!;
  if (!viewAsSessions.has(variant.viewAs)) viewAsSessions.set(variant.viewAs, await crmSession(variant.viewAs));
  return viewAsSessions.get(variant.viewAs)!;
}
const ROOT_SELECTOR = qaPage.crm ? '.crm' : '.gs';

async function capture(
  browser: Browser,
  origin: string,
  side: QaSide,
  variant: QaVariant,
  theme: QaTheme,
  width: number,
): Promise<Shot> {
  const context = await browser.newContext({
    viewport: { width, height: VIEWPORT_HEIGHT[width] ?? 900 },
    deviceScaleFactor: 1,
    reducedMotion: variant.motion ? 'no-preference' : 'reduce',
    ...(qaPage.timezoneId ? { timezoneId: qaPage.timezoneId } : {}),
  });
  try {
    if (side === 'ours' && qaPage.crm) {
      await context.addCookies([
        { ...(await sessionFor(variant)), url: origin },
        { name: 'crm-theme', value: theme, url: origin },
      ]);
    } else if (side === 'ours') {
      await context.addInitScript({
        content: `try{localStorage.setItem('gs-theme',${JSON.stringify(theme)})}catch(e){}`,
      });
    }
    const page = await context.newPage();
    await page.clock.install({ time: FROZEN_TIME });
    const url =
      side === 'reference'
        ? `${origin}/dev/design/${qaPage.design}${theme === 'light' ? 'Light' : ''}${variant.motion ? '' : '?motion=off'}`
        : `${origin}${variant.path ?? qaPage.path}`;
    const res = await page.goto(url, { waitUntil: 'load', timeout: 180_000 });
    if (!res?.ok()) throw new Error(`${url} → HTTP ${res?.status()}`);
    if (side === 'reference') {
      await page.waitForFunction('document.documentElement.dataset.dcReady === "1"');
    } else {
      // Hydrated with the preset theme on the root. React hydrates the tree progressively, so wait until it has
      // attached its props to the menu button island (or the page's `ready` element) and to every image: the capture below switches lazy images to
      // eager, and doing that before React reaches them is a hydration mismatch (the dev overlay then draws an
      // "Issue" badge into the screenshot).
      await page.waitForFunction(
        `(function () {
          var hydrated = function (el) {
            return Object.keys(el).some(function (k) { return k.indexOf('__reactProps') === 0; });
          };
          var btn = document.querySelector(${JSON.stringify(qaPage.ready ?? 'header.hdr .menu-btn')});
          var root = document.querySelector(${JSON.stringify(ROOT_SELECTOR)});
          var themed = ${qaPage.crm ? `root && root.classList.contains('light') === ${theme === 'light'}` : `root && root.classList.contains(${JSON.stringify(theme)})`};
          return !!btn && !!root && hydrated(btn) && Array.prototype.every.call(root.querySelectorAll('img'), hydrated)
            && themed;
        })()`,
      );
    }
    if (variant.setup) await variant.setup(page, side);
    // Approved additions (data-qa-extra) are not part of the design: left out of the pixel comparison too.
    if (qaPage.crm && side === 'ours' && !variant.oursOnly) {
      await page.addStyleTag({ content: '[data-qa-extra]{display:none!important}' });
    }
    if (qaPage.css && !variant.oursOnly) await page.addStyleTag({ content: qaPage.css });
    if (variant.hide?.length) {
      await page.addStyleTag({ content: `${variant.hide.join(',')}{visibility:hidden!important}` });
    }
    const target = variant.target ?? null;
    // Focus rings are not part of the design; load every image (lazy ones too) and the fonts they use.
    await page.evaluate(`(async () => {
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      const scope = ${target ? `document.querySelector(${JSON.stringify(target)})` : 'document'} || document;
      const imgs = Array.from(scope.querySelectorAll('img'));
      imgs.forEach((img) => { if (img.loading === 'lazy') img.loading = 'eager'; });
      await Promise.all(imgs.map((img) => img.complete ? null : new Promise((done) => {
        img.addEventListener('load', done, { once: true });
        img.addEventListener('error', done, { once: true });
      })));
      await Promise.all(imgs.map((img) => img.decode ? img.decode().catch(() => null) : null));
      // Our pages declare their below-the-fold weights after the first paint (src/lib/site-fonts.ts).
      if (window.gsFontsReady) await window.gsFontsReady;
      await document.fonts.ready;
    })()`);
    const mask = (variant.mask ?? []).map((s) => page.locator(s));
    const options = { animations: 'disabled', caret: 'hide', mask } as const;
    let png: Buffer;
    if (!target) png = await page.screenshot({ ...options, fullPage: true });
    else if (variant.viewport) png = await page.screenshot(options);
    else {
      // The element's box in page coordinates, edges rounded the way Chromium snaps painted content (Playwright's
      // element screenshot floors them, which shifts content above a fractional offset by one pixel).
      await page.locator(target).first().waitFor();
      // Content above the target (different on the two sides) can leave it at a fractional offset, and Chromium then
      // snaps the text inside to other pixel rows. Shift a statically positioned target onto whole pixels first.
      await page.evaluate(`(function () {
        var el = document.querySelector(${JSON.stringify(target)});
        if (getComputedStyle(el).position !== 'static') return;
        var r = el.getBoundingClientRect();
        var dy = Math.round(r.top + window.scrollY) - (r.top + window.scrollY);
        var dx = Math.round(r.left + window.scrollX) - (r.left + window.scrollX);
        if (Math.abs(dy) < 0.001 && Math.abs(dx) < 0.001) return;
        el.style.position = 'relative';
        el.style.top = dy + 'px';
        el.style.left = dx + 'px';
      })()`);
      const box = (await page.evaluate(`(function () {
        var r = document.querySelector(${JSON.stringify(target)}).getBoundingClientRect();
        var x = r.left + window.scrollX, y = r.top + window.scrollY;
        return { x: Math.round(x), y: Math.round(y), width: Math.round(x + r.width) - Math.round(x),
                 height: Math.round(y + r.height) - Math.round(y) };
      })()`)) as { x: number; y: number; width: number; height: number };
      png = await page.screenshot({ ...options, fullPage: true, clip: box });
    }
    const domOptions = {
      ...DOM_OPTIONS,
      ignoreClasses: [...DOM_OPTIONS.ignoreClasses, ...(qaPage.ignoreClasses ?? [])],
      skipSelectors: [...(qaPage.domSkip ?? []), ...(variant.domSkip ?? [])],
      ignoreClassesIn: qaPage.ignoreClassesIn ?? {},
    };
    const dom = (await page.evaluate(
      `(${EXTRACT_DOM})(${JSON.stringify(target ?? ROOT_SELECTOR)}, ${JSON.stringify(domOptions)})`,
    )) as DomNode | null;
    return { png, dom };
  } finally {
    await context.close();
  }
}

/** Chromium on this machine occasionally crashes a tab ("Target crashed"): try a capture up to three times. */
async function retry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= attempts || !/crash|context was destroyed|closed/i.test(String(e))) throw e;
      console.log(`    (retrying after: ${String(e).split(String.fromCharCode(10))[0]})`);
    }
  }
}

// ── Run ──────────────────────────────────────────────────────────────────────────────────────────────────────
type Result = {
  variant: string;
  theme: QaTheme;
  width: number;
  mismatchPercent: number;
  mismatchedPixels: number;
  size: { reference: [number, number]; ours: [number, number] };
  domDifferences: string[];
  passMark: number;
  pass: boolean;
  image: string;
  /** An approved addition captured for review only (`oursOnly`): no reference, not scored. */
  review?: boolean;
};

const outDir = join(ROOT, 'docs', 'qa', pageKey);
mkdirSync(outDir, { recursive: true });
const variants = (qaPage.variants ?? [{ name: 'page' }]).filter((v) => !onlyVariants || onlyVariants.includes(v.name));
if (!variants.length) {
  console.error(`No variant matches ${onlyVariants?.join(', ')}`);
  process.exit(1);
}

const server = await startServer();
if (qaPage.crm) session = await crmSession();
// Grayscale text anti-aliasing on both sides: Chromium picks LCD (coloured) anti-aliasing per layer, which depends on
// what else the page composites, not on the markup being compared.
const browser = await chromium.launch({ args: ['--disable-lcd-text'] });
const results: Result[] = [];
try {
  for (const variant of variants) {
    for (const theme of variant.themes ?? qaPage.themes ?? (['dark', 'light'] as QaTheme[])) {
      if (onlyThemes && !onlyThemes.includes(theme)) continue;
      for (const width of variant.widths ?? qaPage.widths ?? [1440, 390]) {
        if (onlyWidths && !onlyWidths.includes(width)) continue;
        const label = `${variant.name}-${theme}-${width}`;
        const shoot = (side: QaSide) => retry(() => capture(browser, server.origin, side, variant, theme, width));
        if (variant.oursOnly) {
          const ours = await shoot('ours');
          const image = `${label}.jpg`;
          await sharp(ours.png, { limitInputPixels: false })
            .resize({ width: Math.min(1200, width), withoutEnlargement: true })
            .jpeg({ quality: 78, mozjpeg: true })
            .toFile(join(outDir, image));
          const size = sharp(ours.png);
          const meta = await size.metadata();
          results.push({
            variant: variant.name,
            theme,
            width,
            mismatchPercent: 0,
            mismatchedPixels: 0,
            size: { reference: [0, 0], ours: [meta.width ?? 0, meta.height ?? 0] },
            domDifferences: [],
            passMark: 0,
            pass: true,
            image,
            review: true,
          });
          console.log(`◇ ${label.padEnd(34)}  review only (an approved addition, no design to compare)`);
          continue;
        }
        const [ref, ours] = await Promise.all([shoot('reference'), shoot('ours')]);
        const pixels = comparePixels(ref.png, ours.png);
        if (process.env.QA_KEEP_PNG === '1') {
          // Full-resolution captures for close inspection (git-ignored).
          const raw = join(ROOT, 'tests', 'visual', '.cache', 'qa', pageKey);
          mkdirSync(raw, { recursive: true });
          writeFileSync(join(raw, `${label}-reference.png`), ref.png);
          writeFileSync(join(raw, `${label}-ours.png`), ours.png);
        }
        const image = `${label}.jpg`;
        await sideBySide(pixels, join(outDir, image));
        const domDifferences =
          ref.dom && ours.dom
            ? diffDom(ref.dom, ours.dom)
            : [
                `${ref.dom ? '' : 'reference'}${!ref.dom && !ours.dom ? ' and ' : ''}${ours.dom ? '' : 'ours'}: target not found`,
              ];
        const passMark = variant.maxMismatch ?? DEFAULT_PASS;
        const mismatchPercent = Math.round(pixels.mismatchPercent * 1000) / 1000;
        results.push({
          variant: variant.name,
          theme,
          width,
          mismatchPercent,
          mismatchedPixels: pixels.mismatchedPixels,
          size: { reference: pixels.referenceSize, ours: pixels.oursSize },
          domDifferences,
          passMark,
          pass: domDifferences.length === 0 && mismatchPercent <= passMark,
          image,
        });
        const r = results[results.length - 1]!;
        console.log(
          `${r.pass ? '✓' : '✗'} ${label.padEnd(34)} ${mismatchPercent.toFixed(3).padStart(7)} %   DOM ${domDifferences.length}` +
            (pixels.referenceSize.join('x') !== pixels.oursSize.join('x')
              ? `   size ${pixels.referenceSize.join('x')} → ${pixels.oursSize.join('x')}`
              : ''),
        );
        for (const d of domDifferences.slice(0, 20)) console.log(`    ${d}`);
        if (domDifferences.length > 20) console.log(`    … ${domDifferences.length - 20} more in report.json`);
      }
    }
  }
} finally {
  await browser.close();
  server.stop();
}

// Merge into the existing report, so running one variant keeps the others' latest results.
const reportFile = join(outDir, 'report.json');
const previous: { results?: Result[] } = existsSync(reportFile) ? JSON.parse(readFileSync(reportFile, 'utf8')) : {};
const key = (r: Result) => `${r.variant}|${r.theme}|${r.width}`;
const fresh = new Set(results.map(key));
const order = (qaPage.variants ?? [{ name: 'page' }]).map((v) => v.name);
const merged = [
  // Variants no longer in the registry are dropped.
  ...(previous.results ?? []).filter((r) => !fresh.has(key(r)) && order.includes(r.variant)),
  ...results,
].sort(
  (a, b) => order.indexOf(a.variant) - order.indexOf(b.variant) || a.theme.localeCompare(b.theme) || b.width - a.width,
);
writeFileSync(
  reportFile,
  `${JSON.stringify(
    {
      page: pageKey,
      design: qaPage.design,
      path: qaPage.path,
      generatedAt: new Date().toISOString(),
      passMarkDefault: DEFAULT_PASS,
      summary: {
        variants: merged.filter((r) => !r.review).length,
        passing: merged.filter((r) => r.pass && !r.review).length,
        review: merged.filter((r) => r.review).length,
        domDifferences: merged.reduce((n, r) => n + r.domDifferences.length, 0),
        worstMismatchPercent: Math.max(0, ...merged.map((r) => r.mismatchPercent)),
      },
      results: merged,
    },
    null,
    2,
  )}\n`,
);

const failed = results.filter((r) => !r.pass);
console.log(
  `\nQA ${pageKey} (${qaPage.design} ↔ ${qaPage.path}): ${results.length - failed.length}/${results.length} passing. ` +
    `Images and report.json in docs/qa/${pageKey}/ (reference | ours | diff).`,
);
process.exit(failed.length ? 1 : 0);
