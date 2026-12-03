// Website listings in the browser, without changing a listing (plan Phase 3 "CrmListings"; the publish flow the website
// shows is in crm-listings-website.alone.spec.ts, run alone): the type tabs and the search live in the URL; a row's
// title selects its listing at once (`?listing=` follows), the editor's tabs too (`?tab=`); Units & reservations' "Edit
// listing content" link opens the listing; edits are a draft previewed live until "Discard"; the status is read-only
// with its link to Units & reservations; the preview switches site theme; a Viewer sees everything and changes nothing.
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
  const user = await makeStaff(conn.db, role, { name: `Listings${tag()} Tester` });
  const c = await sessionCookie(conn.db, user.id);
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
  await context.addCookies([{ name: c.name, value: c.value, url: baseURL }]);
  return { page: await context.newPage(), user };
}
const hydrated = (page: Page) =>
  page.waitForFunction(() => {
    const el = document.querySelector('.tabs2[aria-label="Editor"] button');
    return !!el && Object.keys(el).some((k) => k.startsWith('__reactProps'));
  });
const settled = (page: Page) =>
  page.waitForFunction(() => !document.querySelector('main.content[aria-busy="true"]'), undefined, { timeout: 30_000 });
const query = (page: Page) => new URL(page.url()).search;
const editor = (page: Page) => page.locator('aside[aria-label="Edit listing"] > section').first();
const heading = (page: Page) => editor(page).locator('h2.ct');

test('type tabs, search, the selected listing and the editor tab live in the URL', async ({ browser, baseURL }) => {
  const { page } = await signedIn(browser, baseURL!, 'content_editor');
  await page.goto('/admin/listings');
  await hydrated(page);
  await expect(page.locator('h1')).toHaveText('Website listings');
  await expect(heading(page)).toHaveText('3 bed apartment · Bole Sky Residences');

  // A type tab.
  await page.locator('.tabs2[aria-label="Type"] button', { hasText: /^Villas/ }).click();
  await settled(page);
  expect(query(page)).toContain('type=villa');
  await expect(page.locator('.tabs2[aria-label="Type"] button.on')).toHaveText(/^Villas\d+$/);
  const titles = await page.locator('section[aria-label="Listings"] .row button strong').allTextContents();
  expect(titles.length).toBeGreaterThan(0);
  expect(titles.every((x) => /villa/i.test(x))).toBe(true);
  // The editor keeps its listing (the design keeps `sel` whatever the tab).
  await expect(heading(page)).toHaveText('3 bed apartment · Bole Sky Residences');

  // A row's title selects its listing at once; the URL follows without a reload.
  await page.getByRole('button', { name: /^Edit 4 bed villa at CMC Garden Villas/ }).click();
  await expect(heading(page)).toHaveText('4 bed villa · CMC Garden Villas');
  await expect.poll(() => query(page)).toContain('listing=GS-P-0301');
  // An editor tab.
  await editor(page).getByRole('tab', { name: 'Floor plans' }).click();
  await expect.poll(() => query(page)).toContain('tab=plans');
  await expect(editor(page).locator('.mplan')).toBeVisible();
  // Reloading keeps all three.
  await page.reload();
  await hydrated(page);
  await expect(heading(page)).toHaveText('4 bed villa · CMC Garden Villas');
  await expect(editor(page).getByRole('tab', { name: 'Floor plans' })).toHaveAttribute('aria-selected', 'true');

  // The top bar's search narrows the list.
  await page.getByPlaceholder('Search leads, listings, projects, articles…').fill('Kazanchis');
  await page.keyboard.press('Enter');
  await page.waitForURL(/q=Kazanchis/);
  await settled(page);
  await expect(page.locator('section[aria-label="Listings"] .row')).toHaveCount(0);
  await page.locator('.tabs2[aria-label="Type"] button', { hasText: /^All/ }).click();
  await settled(page);
  await expect(page.locator('section[aria-label="Listings"] .row')).toHaveCount(2);
});

test('Units & reservations’ link opens the listing; the status is read-only with its link back', async ({
  browser,
  baseURL,
}) => {
  const { page } = await signedIn(browser, baseURL!, 'sales_manager');
  await page.goto('/admin/inventory?unit=B-1204');
  await page.getByRole('link', { name: 'Edit listing content' }).click();
  await page.waitForURL(/\/admin\/listings\?listing=GS-P-0142/);
  await hydrated(page);
  await expect(heading(page)).toHaveText('3 bed apartment · Bole Sky Residences');
  const status = editor(page).getByLabel('Status');
  await expect(status).toBeDisabled();
  await expect(editor(page).getByLabel('Bedrooms')).toHaveAttribute('readonly', '');
  await editor(page).getByRole('link', { name: 'open unit B-1204 ↗' }).click();
  await page.waitForURL(/\/admin\/inventory\?unit=B-1204/);
});

test('edits are a draft, previewed live, until Discard; the preview switches site theme', async ({
  browser,
  baseURL,
}) => {
  const { page } = await signedIn(browser, baseURL!, 'content_editor');
  await page.goto('/admin/listings?listing=GS-P-0143');
  await hydrated(page);
  const foot = editor(page).locator('> div').last();
  await expect(foot.locator('.sub')).toHaveText('All changes published');
  const title = editor(page).getByLabel('Listing title');
  await title.fill('2 bed apartment with a view');
  await expect(foot.locator('.sub')).toHaveText('Unsaved changes · preview updates live');
  await expect(editor(page).locator('.ch .sub')).toContainText('last edited now (unsaved)');
  const preview = page.locator('section[aria-labelledby="pv-h"]');
  await expect(preview.locator('.wb strong')).toHaveText('2 bed apartment with a view · Bole Sky Residences');
  // "Show price" off: the preview says "Price on request".
  await editor(page).getByRole('tab', { name: 'Visibility & SEO' }).click();
  await editor(page).getByRole('button', { name: 'Show price' }).click();
  await expect(preview.locator('.wp')).toHaveText('ETB Price on request');
  await expect(editor(page).locator('.serp2 .t')).toContainText(
    '2 bed apartment with a view in Bole · Price on request',
  );
  // Picking another listing asks first.
  page.once('dialog', (d) => void d.dismiss());
  await page.getByRole('button', { name: /^Edit 3 bed apartment at Bole Sky Residences/ }).click();
  await expect(heading(page)).toHaveText('2 bed apartment with a view · Bole Sky Residences');
  await foot.getByRole('button', { name: 'Discard' }).click();
  await expect(foot.locator('.sub')).toHaveText('All changes published');
  await expect(preview.locator('.wp')).toHaveText('ETB 16.2M');
  await preview.getByRole('button', { name: 'Light site' }).click();
  await expect(preview.locator('.prevw')).toHaveClass(/\blt\b/);
});

test('a Viewer sees every listing and changes nothing; a Sales Agent may not edit through the API', async ({
  browser,
  baseURL,
}) => {
  const { page } = await signedIn(browser, baseURL!, 'viewer');
  await page.goto('/admin/listings');
  await hydrated(page);
  expect(await page.locator('section[aria-label="Listings"] .row').count()).toBeGreaterThanOrEqual(18);
  // The switched-off buttons look like any other, so the screen says why they do nothing, and who can.
  await expect(page.locator('[data-qa-extra="view-only"]')).toHaveText(
    'View only: your role (Viewer / Management) can look at this screen but not add or change anything on it, so the buttons that would are switched off. A Super Admin, Sales Manager or Content Editor can.',
  );
  await expect(page.getByRole('button', { name: '+ New listing' })).toBeDisabled();
  await expect(page.locator('section[aria-label="Listings"] button.sw2').first()).toBeDisabled();
  await expect(editor(page).getByRole('button', { name: 'Publish changes' })).toBeDisabled();
  await expect(editor(page).getByLabel('Listing title')).toHaveAttribute('readonly', '');
  const res = await page.request.post('/api/crm/listings/GS-P-0142/publish', { data: { published: false } });
  expect(res.status()).toBe(403);
  const agent = await signedIn(browser, baseURL!, 'sales_agent');
  const r2 = await agent.page.request.post('/api/crm/listings/GS-P-0142', { data: { title: 'Nope' } });
  expect(r2.status()).toBe(403);
  // The agent is told the same on Website listings ("+ New listing" does nothing for them), but not in their own
  // Leads inbox, where they work on their own leads.
  await agent.page.goto('/admin/listings');
  await expect(agent.page.locator('[data-qa-extra="view-only"]')).toContainText('your role (Sales Agent)');
  await agent.page.goto('/admin/leads');
  await expect(agent.page.locator('header.top')).toBeVisible();
  await expect(agent.page.locator('[data-qa-extra="view-only"]')).toHaveCount(0);
});
