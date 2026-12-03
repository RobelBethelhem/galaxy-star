// Phase 0 "done when": the reference renderer renders all 40 design variants without errors.
import { readdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const names = readdirSync('docs/design-handoff/design')
  .filter((f) => f.endsWith('.dc.html'))
  .map((f) => f.slice(0, -'.dc.html'.length));

for (const name of names) {
  test(`renders ${name}`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console: ${m.text()}`);
    });
    page.on('requestfailed', (r) => errors.push(`request failed: ${r.url()}`));
    page.on('response', (r) => {
      if (r.status() >= 400) errors.push(`HTTP ${r.status()}: ${r.url()}`);
    });

    await page.goto(`/dev/design/${name}`);
    await page.waitForFunction(() => {
      const d = document.documentElement.dataset;
      return d.dcReady === '1' || d.dcError !== undefined;
    });
    expect(await page.evaluate(() => document.documentElement.dataset.dcError ?? null)).toBeNull();
    // The design's root element is there, with its theme class.
    const root = page.locator('body .gs, body .crm').first();
    await expect(root).toBeVisible();
    if (name.endsWith('Light')) await expect(root).toHaveClass(/\blight\b/);
    expect(await page.locator('body *').count()).toBeGreaterThan(50);
    expect(errors).toEqual([]);
  });
}
