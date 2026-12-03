// The website's font tiers (scripts/fonts.ts, docs/porting.md "Performance lessons") on every public page:
// - no text in the first viewport uses a deferred weight (those are declared only after the first paint; on wide
//   screens, the SITE_WIDE_FACES are declared before the first layout);
// - the deferred weights are requested after the `load` event, not before;
// - the fixed UI copy renders from the locale's Noto Sans Ethiopic subset (no full 75-81 KB Ethiopic file);
// - after a language switch (client-side navigation) the Amharic text has its faces on its first frame.
import { expect, test, type Page } from '@playwright/test';
import { SITE_DEFERRED_FACES, SITE_WIDE_FACES, SITE_WIDE_MEDIA } from '../../src/lib/fonts.generated';
import { PUBLIC_PAGES } from '../../scripts/perf/pages';

/** "Family weight" of the faces declared after the first paint, at a viewport that is wide or not. */
const deferredFaces = (wide: boolean) => [
  ...new Set(
    SITE_DEFERRED_FACES.filter(([, url]) => !(wide && (SITE_WIDE_FACES as readonly string[]).includes(url))).map(
      ([family, , weight]) => `${family} ${weight}`,
    ),
  ),
];
const WIDTHS = [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
];

/**
 * The faces ("Family weight") used by text that is at least partly inside the first viewport, as the browser picks
 * them: the first family of the element's stack that covers the character (Noto Sans Ethiopic for Ethiopic text in a
 * Manrope stack), and the nearest declared weight (CSS Fonts 4 matching).
 */
const facesAboveTheFold = (page: Page) =>
  page.evaluate(() => {
    const declared: Record<string, number[]> = {
      Unbounded: [300, 400, 500, 600],
      Manrope: [400, 500, 600, 700, 800],
      'Noto Sans Ethiopic': [400, 500, 600],
    };
    const match = (ws: number[], w: number) => {
      if (ws.includes(w)) return w;
      const up = ws.filter((x) => x > w).sort((a, b) => a - b);
      const down = ws.filter((x) => x < w).sort((a, b) => b - a);
      if (w > 500) return up[0] ?? down[0]!;
      if (w < 400) return down[0] ?? up[0]!;
      return (w === 400 && ws.includes(500) ? 500 : undefined) ?? down[0] ?? up[0]!;
    };
    const used = new Set<string>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = (n.nodeValue ?? '').replace(/\s+/g, '');
      const el = n.parentElement;
      if (!text || !el || el.closest('script, style, noscript')) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      const inView = [...range.getClientRects()].some(
        (r) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth,
      );
      if (!inView || !el.checkVisibility({ visibilityProperty: true })) continue;
      const cs = getComputedStyle(el);
      const stack = cs.fontFamily.split(',').map((f) => f.trim().replace(/^["']|["']$/g, ''));
      for (const script of [/[ሀ-᎟ⶀ-⷟꬀-꬯]/u, /[^ሀ-᎟ⶀ-⷟꬀-꬯]/u]) {
        if (!script.test(text)) continue;
        const ethiopic = script.source.startsWith('[\\u1200');
        const family = stack.find((f) => declared[f] && (!ethiopic || f === 'Noto Sans Ethiopic'));
        if (family) used.add(`${family} ${match(declared[family]!, Number(cs.fontWeight))}`);
      }
    }
    return [...used].sort();
  });

for (const path of PUBLIC_PAGES) {
  test.describe(`fonts on ${path}`, () => {
    for (const viewport of WIDTHS) {
      test(`no deferred weight above the fold at ${viewport.width} px`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.goto(path);
        const used = await facesAboveTheFold(page);
        expect(used.length).toBeGreaterThan(0);
        const deferred = deferredFaces(await page.evaluate((m) => matchMedia(m).matches, SITE_WIDE_MEDIA));
        // A failure means this page shows a deferred weight in its first viewport: remove that weight from
        // SITE.deferred in scripts/fonts.ts (it then loads with the page), or, if only wide screens show it there, add
        // it to SITE.wide; then run `pnpm fonts`.
        expect(used.filter((f) => deferred.includes(f))).toEqual([]);
      });
    }

    test('deferred weights load after the page, the UI copy from the Ethiopic subset', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(path);
      await page.waitForFunction(() => 'gsFontsReady' in window);
      await page.evaluate(() => (window as unknown as { gsFontsReady: Promise<void> }).gsFontsReady);
      const fonts = await page.evaluate(() => {
        const loadAt = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
        return performance
          .getEntriesByType('resource')
          .filter((e) => e.name.endsWith('.woff2'))
          .map((e) => ({ file: new URL(e.name).pathname, start: e.startTime, load: loadAt.loadEventStart }));
      });
      const deferredUrls = new Set<string>(SITE_DEFERRED_FACES.map(([, url]) => url));
      for (const f of fonts.filter((x) => deferredUrls.has(x.file))) expect(f.start).toBeGreaterThanOrEqual(f.load);
      // Full Noto Sans Ethiopic files (no locale suffix) would mean UI copy outside the subset: re-run `pnpm fonts`.
      expect(fonts.map((f) => f.file).filter((f) => /noto-sans-ethiopic-ethiopic-\d+-normal\.woff2$/.test(f))).toEqual(
        [],
      );
    });
  });
}

test('a language switch has the Amharic faces on its first frame', async ({ page }) => {
  await page.goto('/');
  // The switch is a React island: wait until it has hydrated (React attaches its props to the DOM node).
  await page.waitForFunction(() =>
    Object.keys(document.querySelector('header.hdr .lang button') ?? {}).some((k) => k.startsWith('__reactProps')),
  );
  await page.evaluate(() => (window as unknown as { gsFontsReady: Promise<void> }).gsFontsReady);
  await page.evaluate(() => {
    const w = window as unknown as { firstAmFrame?: boolean };
    const tick = () => {
      const h1 = document.querySelector('h1');
      if (h1 && /[ሀ-᎟]/.test(h1.textContent ?? '')) {
        const cs = getComputedStyle(h1);
        w.firstAmFrame = document.fonts.check(`${cs.fontWeight} ${cs.fontSize} "Noto Sans Ethiopic"`, h1.textContent!);
      } else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.locator('header.hdr .lang button', { hasText: 'አማ' }).click();
  await page.waitForURL('**/am');
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { firstAmFrame?: boolean }).firstAmFrame))
    .toBe(true);
});
