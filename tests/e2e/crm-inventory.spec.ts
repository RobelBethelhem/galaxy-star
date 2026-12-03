// Units & reservations in the browser, without changing a unit (plan Phase 3 "CrmInventory"; the changes the website
// shows are in crm-inventory-website.alone.spec.ts, run alone): the project tiles, status chips, search and pages live
// in the URL; a row selects its unit at once (`?unit=` follows); the status buttons open the design's dialogs and
// "Keep as is" / "Cancel" close them; an agent sees another agent's reservation by its lead's ID, with its buttons
// disabled; Marketing changes nothing; a Content Editor can't open the screen. Staff are created per test in the dev
// database (tests/support/crm-auth.ts) and signed in with a session cookie.
import { randomBytes } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { connect, databaseUrl, type Connection } from '../../scripts/lib/db';
import type { Role } from '../../src/server/auth/permissions';
import { makeStaff, sessionCookie, type TestUser } from '../support/crm-auth';

let conn: Connection;
test.beforeAll(() => {
  conn = connect(databaseUrl('dev'));
});
test.afterAll(async () => {
  await conn?.close();
});

const tag = () => randomBytes(3).toString('hex');
async function signedIn(browser: Browser, baseURL: string, role: Role): Promise<{ page: Page; user: TestUser }> {
  const user = await makeStaff(conn.db, role, { name: `Units${tag()} Viewer` });
  const c = await sessionCookie(conn.db, user.id);
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
  await context.addCookies([{ name: c.name, value: c.value, url: baseURL }]);
  return { page: await context.newPage(), user };
}
const hydrated = (page: Page) =>
  page.waitForFunction(() => {
    const el = document.querySelector('.seg[aria-label="Unit status"] button');
    return !!el && Object.keys(el).some((k) => k.startsWith('__reactProps'));
  });
const settled = (page: Page) =>
  page.waitForFunction(() => !document.querySelector('main.content[aria-busy="true"]'), undefined, { timeout: 30_000 });
const query = (page: Page) => new URL(page.url()).search;
const rows = (page: Page) => page.locator('.tbl tbody tr');
const seg = (page: Page, label: string) => page.locator('.seg[aria-label="Unit status"] button', { hasText: label });

test('filters, search and the selected unit live in the URL', async ({ browser, baseURL }) => {
  const { page } = await signedIn(browser, baseURL!, 'sales_manager');
  await page.goto('/admin/inventory');
  await hydrated(page);
  await expect(page.locator('h1')).toHaveText('Properties & reservations');
  await expect(page.locator('#u-h')).toHaveText('Units · all projects');
  await expect(rows(page)).toHaveCount(50);
  await expect(page.locator('[data-qa-extra="pager"] .sub')).toContainText('Showing 1–50 of');

  // A status chip.
  await page.locator('.chipv', { hasText: /^Reserved · / }).click();
  await settled(page);
  expect(query(page)).toContain('status=reserved');
  await expect(page.locator('.chipv.on')).toHaveText(/^Reserved · \d+$/);
  await expect(rows(page).locator('.p')).toHaveText(Array((await rows(page).count()) as number).fill('Reserved'));

  // A project tile, and again to show every project.
  await page.locator('.proj', { hasText: 'Bole Sky Residences' }).click();
  await settled(page);
  expect(query(page)).toContain('project=bole');
  await expect(page.locator('#u-h')).toHaveText('Units · Bole Sky Residences');
  await expect(page.locator('.proj[aria-pressed="true"]')).toHaveCount(1);
  await expect(rows(page).locator('.rowbtn')).toContainText(['D-1516']);
  await page.locator('.proj', { hasText: 'Bole Sky Residences' }).click();
  await settled(page);
  expect(query(page)).not.toContain('project=');

  // Search (the top bar), then a row: the unit shows at once and the URL follows.
  await page.locator('.chipv', { hasText: /^All · / }).click();
  await settled(page);
  await page.locator('header.top input[type="search"]').fill('PH-1801');
  await page.locator('header.top input[type="search"]').press('Enter');
  await page.waitForURL((u) => u.search.includes('q=PH-1801'));
  await expect(rows(page)).toHaveCount(1);
  await rows(page).first().locator('.rowbtn').click();
  await expect(page.locator('#sel-h')).toHaveText('PH-1801 · Bole Sky Residences');
  await expect(rows(page).first()).toHaveClass('on');
  await expect.poll(() => query(page)).toContain('unit=PH-1801');
  await expect(page.locator('.preview .st')).toHaveText('Available');
  await expect(page.getByRole('link', { name: 'Open public page ↗' })).toHaveAttribute('href', '/properties/GS-P-0151');

  // A reload keeps it all.
  await page.reload();
  await hydrated(page);
  await expect(page.locator('#sel-h')).toHaveText('PH-1801 · Bole Sky Residences');
  await expect(page.locator('header.top input[type="search"]')).toHaveValue('PH-1801');
});

test('the status buttons open the design’s dialogs, which close without changing anything', async ({
  browser,
  baseURL,
}) => {
  const { page } = await signedIn(browser, baseURL!, 'sales_manager');
  await page.goto('/admin/inventory?unit=PH-1801');
  await hydrated(page);
  await seg(page, 'Reserved').click();
  const reserve = page.getByRole('dialog', { name: 'Reserve unit' });
  await expect(reserve.locator('strong')).toHaveText('Reserve PH-1801 against a lead');
  await expect(reserve.getByLabel('Lead')).toBeFocused();
  await expect(reserve.getByLabel('Responsible agent')).toBeVisible();
  await reserve.getByRole('button', { name: 'Cancel' }).click();
  await expect(reserve).toHaveCount(0);

  await seg(page, 'Sold').click();
  const confirm = page.getByRole('alertdialog', { name: 'Confirm status change' });
  await expect(confirm.locator('strong')).toHaveText('Mark PH-1801 as sold?');
  await expect(confirm.locator('.sub')).toHaveText(
    'The website will show Sold and the unit leaves search results. Only Sales Managers can reverse this.',
  );
  await page.keyboard.press('Escape');
  await expect(confirm).toHaveCount(0);

  await page.goto('/admin/inventory?unit=D-1516');
  await hydrated(page);
  const box = page.locator('section[aria-labelledby="sel-h"] > div[style*="--r-247-194-90"]');
  await expect(box.locator('strong')).toHaveText('Reserved for Bethlehem Assefa · GS-000117');
  await expect(box.getByRole('link', { name: 'Open lead' })).toHaveAttribute('href', '/admin/leads/GS-000117');
  await seg(page, 'Available').click();
  await expect(confirm.locator('strong')).toHaveText('Release this reservation?');
  await confirm.getByRole('button', { name: 'Keep as is' }).click();
  await expect(box).toBeVisible();
  await expect(page.locator('.audit .au').first()).toContainText('Available → Reserved');
});

test('an agent sees another agent’s reservation by the lead’s ID; Marketing changes nothing; Content Editors can’t open it', async ({
  browser,
  baseURL,
}) => {
  const agent = await signedIn(browser, baseURL!, 'sales_agent');
  await agent.page.goto('/admin/inventory?unit=D-1516');
  await hydrated(agent.page);
  const box = agent.page.locator('section[aria-labelledby="sel-h"] > div[style*="--r-247-194-90"]');
  await expect(box.locator('strong')).toHaveText('Reserved for GS-000117');
  await expect(box.getByRole('button', { name: 'Extend 7 days' })).toBeDisabled();
  await expect(seg(agent.page, 'Available')).toBeDisabled();
  await expect(seg(agent.page, 'Sold')).toBeDisabled();
  await expect(agent.page.locator('.tbl .tog').first()).toBeDisabled();
  await expect(agent.page.getByRole('link', { name: 'Add unit' })).toHaveCount(0);

  const marketing = await signedIn(browser, baseURL!, 'marketing');
  await marketing.page.goto('/admin/inventory?unit=PH-1801');
  await hydrated(marketing.page);
  for (const label of ['Reserved', 'Sold']) await expect(seg(marketing.page, label)).toBeDisabled();
  const refused = await marketing.page.request.post(
    '/api/crm/inventory/units/00000000-0000-0000-0000-000000000000/reserve',
    {
      data: {},
    },
  );
  expect(refused.status()).toBe(403);

  const editor = await signedIn(browser, baseURL!, 'content_editor');
  await editor.page.goto('/admin/inventory');
  await expect(editor.page).toHaveURL(/\/admin\/forbidden/);
});
