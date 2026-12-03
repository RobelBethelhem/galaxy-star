// Compiles the public pages on the test dev server one at a time before the browser tests start. On a cold
// `next dev`, the first concurrent renders of `[locale]` routes race on .next/prerender-manifest.json (one request
// rewrites it while another parses it: "Unexpected end of JSON input", HTTP 500), which failed whichever test opened a
// page first. Sequential first requests avoid that race; later requests do not touch the file.
import { expect, test as setup } from '@playwright/test';
import { PUBLIC_PAGES } from '../../scripts/perf/pages';

setup('compile the public pages one by one', async ({ request }) => {
  setup.setTimeout(600_000);
  for (const path of PUBLIC_PAGES) {
    const res = await request.get(path, { timeout: 300_000 });
    expect(res.status(), path).toBe(200);
  }
});
