// Projects in the browser, without changing a project (plan Phase 3 "CrmProjects"; the publish and site update flow the
// website shows is in crm-projects-website.alone.spec.ts, run alone): the status tabs, the search and the selected
// project live in the URL, the editor's tab too (`?tab=`); edits are a draft previewed live until "Discard"; the payment
// plan can't be published unless it totals 100% (nothing is sent); availability is read-only; the preview switches
// site theme; the launch list shows the website's sign-ups; a Viewer sees everything and changes nothing.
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
  const user = await makeStaff(conn.db, role, { name: `Projects${tag()} Tester` });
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
const editor = (page: Page) => page.locator('aside[aria-label="Edit project"] > section').first();
const heading = (page: Page) => editor(page).locator('h2.ct');
const footer = (page: Page) => editor(page).locator('> div').last().locator('.sub');

test('status tabs, search, the selected project and the editor tab live in the URL', async ({ browser, baseURL }) => {
  const { page } = await signedIn(browser, baseURL!, 'sales_manager');
  await page.goto('/admin/projects');
  await hydrated(page);
  await expect(page.locator('h1')).toHaveText('Projects');
  // The design's default: Sarbet Heights on Construction.
  await expect(heading(page)).toHaveText('Sarbet Heights');
  await expect(editor(page).getByRole('tab', { name: 'Construction' })).toHaveAttribute('aria-selected', 'true');

  // A status tab; the editor keeps its project (the design's `sel`).
  await page.locator('.tabs2[aria-label="Status"] button', { hasText: /^Coming soon/ }).click();
  await settled(page);
  expect(query(page)).toContain('status=coming-soon');
  await expect(page.locator('section[aria-label="Projects"] button.row')).toHaveCount(1);
  await expect(heading(page)).toHaveText('Sarbet Heights');

  // A row opens its project.
  await page.locator('section[aria-label="Projects"] button.row', { hasText: 'Summit Park Residences' }).click();
  await settled(page);
  await expect(heading(page)).toHaveText('Summit Park Residences');
  expect(query(page)).toContain('project=summit-park-residences');
  await expect(page.locator('section[aria-label="Projects"] button.row.on')).toHaveAttribute('aria-pressed', 'true');

  // An editor tab: in the URL without a reload, and kept on reload.
  await editor(page).getByRole('tab', { name: 'Launch list' }).click();
  await expect.poll(() => query(page)).toContain('tab=list');
  await page.reload();
  await hydrated(page);
  await expect(editor(page).getByRole('tab', { name: 'Launch list' })).toHaveAttribute('aria-selected', 'true');
  // The launch list: the sign-ups before the CRM and the website's (GS-000132, Liya Haile).
  await expect(editor(page).locator('.kv2 > div').first()).toContainText('On the launch list');
  await expect(editor(page).locator('.tbl tbody tr').first()).toContainText('Liya Haile');
  await expect(editor(page).getByRole('link', { name: 'Liya Haile' })).toHaveAttribute(
    'href',
    '/admin/leads/GS-000132',
  );

  // The top bar's search.
  await page.goto('/admin/projects');
  await hydrated(page);
  await page.getByPlaceholder('Search leads, listings, projects, articles…').fill('Ayat');
  await page.keyboard.press('Enter');
  await page.waitForURL(/q=Ayat/);
  await settled(page);
  await expect(page.locator('section[aria-label="Projects"] button.row')).toHaveCount(2);
});

test('a draft is previewed live until Discard; a payment plan off 100% is never sent', async ({ browser, baseURL }) => {
  const { page } = await signedIn(browser, baseURL!, 'content_editor');
  const posts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/api/crm/projects')) posts.push(r.url());
  });
  await page.goto('/admin/projects?tab=overview');
  await hydrated(page);
  const preview = page.locator('section[aria-labelledby="pv-h"]');
  await editor(page).getByLabel('Project name').fill('Sarbet Heights Tower');
  await expect(heading(page)).toHaveText('Sarbet Heights Tower');
  await expect(preview.locator('.wb strong').first()).toHaveText('Sarbet Heights Tower');
  await expect(footer(page)).toHaveText('Unsaved changes · preview updates live');

  // Construction: the slider moves the building graphic and the preview.
  await editor(page).getByRole('tab', { name: 'Construction' }).click();
  await editor(page).locator('input[type="range"]').fill('75');
  await expect(editor(page).locator('label.f', { hasText: 'Overall progress' })).toContainText(
    'Overall progress · 75%',
  );
  await expect(editor(page).locator('.flr i.d')).toHaveCount(11);
  await expect(preview).toContainText('75%');

  // The payment plan at 95%: the design's error, and "Publish changes" goes back to it without sending anything.
  await editor(page).getByRole('tab', { name: 'Payment plan' }).click();
  await editor(page).getByLabel('Down payment %').fill('25');
  await expect(editor(page).locator('.sla.bad')).toHaveText(
    'The three parts add up to 95% — they must total 100% before publishing.',
  );
  await editor(page).getByRole('tab', { name: 'Overview' }).click();
  await editor(page).getByRole('button', { name: 'Publish changes' }).click();
  await expect(page.locator('.toast')).toHaveText('Fix the payment plan: it must total 100%');
  await expect(editor(page).getByRole('tab', { name: 'Payment plan' })).toHaveAttribute('aria-selected', 'true');
  expect(posts).toEqual([]);

  // Discard: everything as it was.
  await editor(page).getByRole('button', { name: 'Discard' }).click();
  await expect(heading(page)).toHaveText('Sarbet Heights');
  await expect(editor(page).locator('.sla.bad')).toHaveCount(0);
  await expect(footer(page)).toHaveText('All changes published');

  // Availability is computed from the units: read-only, with its note.
  await editor(page).getByRole('tab', { name: 'Units & pricing' }).click();
  const avail = editor(page).getByLabel('Available Studio');
  await expect(avail).toHaveAttribute('readonly', '');
  await expect(editor(page).locator('#avail-note')).toContainText('Availability is counted from the units');

  // The preview in the light site theme.
  await preview.getByRole('button', { name: 'Light site' }).click();
  await expect(preview.locator('.prevw')).toHaveClass(/\blt\b/);
  expect(posts).toEqual([]);
});

test('a Viewer sees every project and changes nothing', async ({ browser, baseURL }) => {
  const { page } = await signedIn(browser, baseURL!, 'viewer');
  await page.goto('/admin/projects?tab=overview');
  await hydrated(page);
  await expect(page.getByRole('button', { name: '+ New project' })).toBeDisabled();
  await expect(editor(page).getByRole('button', { name: 'Publish changes' })).toBeDisabled();
  await expect(editor(page).getByLabel('Project name')).toHaveAttribute('readonly', '');
  await expect(editor(page).getByRole('button', { name: 'Published on the Projects page' })).toBeDisabled();
  await editor(page).getByRole('tab', { name: 'Waitlist & followers' }).click();
  await expect(editor(page).getByRole('button', { name: 'Message waitlist' })).toBeDisabled();
  const res = await page.request.post('/api/crm/projects/sarbet', { data: { tag: 'x' } });
  expect(res.status()).toBe(403);
});
