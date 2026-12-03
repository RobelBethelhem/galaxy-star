// `pnpm dc:baselines`: reference screenshots of all 20 boards, both themes, at 1440 and 390 px, with motion off and
// the clock frozen (docs/plan.md §2.4). Written to tests/visual/.cache/baselines/ (git-ignored, regenerated on demand).
import { readdirSync } from 'node:fs';
import { test } from '@playwright/test';

const boards = readdirSync('docs/design-handoff/design')
  .filter((f) => f.endsWith('.dc.html') && !f.endsWith('Light.dc.html'))
  .map((f) => f.slice(0, -'.dc.html'.length));

test.describe('baselines', () => {
  for (const board of boards) {
    for (const theme of ['dark', 'light'] as const) {
      for (const width of [1440, 390]) {
        test(`${board} ${theme} ${width}`, async ({ page }) => {
          await page.emulateMedia({ reducedMotion: 'reduce' });
          await page.clock.install({ time: new Date('2026-11-02T09:00:00Z') });
          await page.setViewportSize({ width, height: 900 });
          await page.goto(`/dev/design/${board}?theme=${theme}&motion=off`);
          await page.waitForFunction(() => document.documentElement.dataset.dcReady === '1');
          await page.evaluate(() => document.fonts.ready);
          await page.screenshot({
            path: `tests/visual/.cache/baselines/${board}-${theme}-${width}.png`,
            fullPage: true,
            animations: 'disabled',
          });
        });
      }
    }
  }
});
