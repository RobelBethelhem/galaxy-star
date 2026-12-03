// The Leads inbox in the browser (plan Phase 2 "Done when"; docs/lead-attribution.md §1, §5, §11): a website enquiry
// from an Instagram ad appears in the inbox with its source and journey; the source filter; assignment (the agent then
// sees it, another agent is refused); notes and the next follow-up; merging two duplicates; Qualify → pipeline; a
// staff-created lead needs "How did they hear about us?". Staff are created per test in the dev database
// (tests/support/crm-auth.ts) and signed in with a session cookie; leads go through the real /api/leads.
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { connect, databaseUrl, type Connection } from '../../scripts/lib/db';
import type { Role } from '../../src/server/auth/permissions';
import * as t from '../../src/server/db/schema';
import { makeStaff, sessionCookie, type TestUser } from '../support/crm-auth';

let conn: Connection;
test.beforeAll(() => {
  conn = connect(databaseUrl('dev'));
});
test.afterAll(async () => {
  await conn?.close();
});

const tag = () => randomBytes(3).toString('hex');
const freshPhone = () => `0914 ${String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0')}`;
const randomIp = () => `198.51.100.${Math.floor(Math.random() * 250) + 1}`;
const lead = async (id: string) => (await conn.db.select().from(t.leads).where(eq(t.leads.id, id)))[0]!;

/** A staff member with a unique, recognisable short name ("Agent3fa2c1 T."), signed in by session cookie. */
async function signedIn(
  browser: Browser,
  baseURL: string,
  role: Role,
): Promise<{ page: Page; user: TestUser; short: string }> {
  const first = `${role === 'sales_manager' ? 'Manager' : 'Agent'}${tag()}`;
  const user = await makeStaff(conn.db, role, { name: `${first} Tester` });
  const c = await sessionCookie(conn.db, user.id);
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
  await context.addCookies([{ name: c.name, value: c.value, url: baseURL }]);
  await context.setExtraHTTPHeaders({ 'X-Real-IP': randomIp() });
  return { page: await context.newPage(), user, short: `${first} T.` };
}

/** Opens the inbox and waits until its island is hydrated. */
async function inbox(page: Page, query = '') {
  await page.goto(`/admin/leads${query}`);
  await page.waitForFunction(() => {
    const el = document.querySelector('.tabs2 button');
    return !!el && Object.keys(el).some((k) => k.startsWith('__reactProps'));
  });
}
/** Waits until the inbox has re-rendered from the server after a URL change or an action. */
const settled = (page: Page) =>
  page.waitForFunction(() => !document.querySelector('main.content[aria-busy="true"]'), undefined, { timeout: 30_000 });
const panel = (page: Page) => page.locator('aside.r');

/** A website enquiry through the real intake ("Tell us your brief": nobody owns it until someone assigns it). */
async function websiteLead(page: Page, baseURL: string, name: string, phone = freshPhone()): Promise<string> {
  const res = await page.request.post('/api/leads', {
    headers: { Origin: baseURL, 'X-Real-IP': randomIp() },
    data: { form: 'brief', locale: 'en', page: '/properties', fields: { name, phone }, website: '' },
  });
  expect(res.status()).toBe(201);
  return ((await res.json()) as { reference: string }).reference;
}

test('a website enquiry from an Instagram ad appears with its source and journey, and the source filter finds it', async ({
  browser,
  baseURL,
}) => {
  // The visitor: an Instagram ad link on a phone, then "Tell us your brief" on Properties.
  const context = await browser.newContext({
    reducedMotion: 'reduce',
    viewport: { width: 390, height: 844 },
    isMobile: true,
  });
  await context.setExtraHTTPHeaders({ 'X-Real-IP': randomIp() });
  const visitor = await context.newPage();
  const sent = visitor.waitForResponse((r) => r.url().endsWith('/api/t') && r.request().method() === 'POST', {
    timeout: 30_000,
  });
  await visitor.goto('/properties?utm_source=instagram&utm_medium=paid_social&utm_campaign=sky_living_q4');
  await visitor.waitForFunction(() => (window as unknown as { __gs?: { booted?: boolean } }).__gs?.booted === true);
  await visitor.mouse.move(8, 8);
  await visitor.mouse.move(16, 16);
  expect((await sent).status()).toBe(204);
  await visitor.waitForFunction(() => {
    const el = document.querySelector('#request .btn-gold');
    return !!el && Object.keys(el).some((k) => k.startsWith('__reactProps'));
  });
  const name = `Instagram Buyer ${tag()}`;
  const brief = visitor.locator('#request');
  await brief.getByLabel('Full name *').fill(name);
  await brief.getByLabel('WhatsApp *').fill(freshPhone());
  const answered = visitor.waitForResponse((r) => r.url().endsWith('/api/leads') && r.request().method() === 'POST');
  await brief.getByRole('button', { name: 'Send my brief' }).click();
  const id = ((await (await answered).json()) as { reference: string }).reference;
  await context.close();

  // The manager finds it in the inbox, with where it came from.
  const { page } = await signedIn(browser, baseURL!, 'sales_manager');
  await inbox(page);
  await expect(page.locator('section.l button.row', { hasText: id })).toBeVisible();
  await page.locator('section.l button.row', { hasText: id }).click();
  await expect(panel(page).locator('strong').first()).toHaveText(name);
  await settled(page);
  const facts = panel(page).locator('dl.kvl');
  await expect(facts).toContainText('instagram / paid_social / sky_living_q4');
  await expect(facts).toContainText('Original source');
  await expect(facts).toContainText('Instagram · paid social · sky_living_q4');
  await expect(facts).toContainText('Landing page');
  const journey = panel(page).locator('ol.tl2');
  await expect(journey).toContainText('Clicked an Instagram ad · sky_living_q4');
  await expect(journey).toContainText('Submitted “Tell us your brief”');
  await expect(panel(page).locator('#jr-h + .sub')).toHaveText(/^1 visit · \d+ pages?$/);

  // "Came from: Instagram" keeps it; "Came from: TikTok" (when the data has it) or a channel without it drops it.
  await page.getByLabel('Came from').selectOption('source:instagram');
  await expect(page).toHaveURL(/source=instagram/);
  await settled(page);
  await expect(page.locator('section.l button.row', { hasText: id })).toBeVisible();
  await expect(page.locator('section.l button.row', { hasText: 'GS-000130' })).toHaveCount(0); // Google organic
  await page.getByLabel('Came from').selectOption('channel:organic_search');
  await settled(page);
  await expect(page.locator('section.l button.row', { hasText: id })).toHaveCount(0);
});

test('assignment: the agent then sees the lead, another agent is refused', async ({ browser, baseURL }) => {
  const manager = await signedIn(browser, baseURL!, 'sales_manager');
  const agent = await signedIn(browser, baseURL!, 'sales_agent');
  const other = await signedIn(browser, baseURL!, 'sales_agent');
  const id = await websiteLead(manager.page, baseURL!, `Assign Me ${tag()}`);

  await inbox(manager.page, `?lead=${id}`);
  await expect(panel(manager.page).locator('.sub').first()).toContainText(id);
  await panel(manager.page).getByLabel('Owner').selectOption({ label: agent.short });
  await expect(manager.page.locator('.toast')).toHaveText(`${id} assigned to ${agent.short} · ${agent.short} notified`);
  expect(await lead(id)).toMatchObject({ assignedUserId: agent.user.id });

  await inbox(agent.page);
  await expect(agent.page.locator('section.l button.row', { hasText: id })).toBeVisible();
  expect((await agent.page.request.get(`/api/crm/leads/${id}`)).status()).toBe(200);

  expect((await other.page.request.get(`/api/crm/leads/${id}`)).status()).toBe(403);
  await inbox(other.page, `?lead=${id}&status=all`);
  await expect(other.page.locator('section.l button.row', { hasText: id })).toHaveCount(0);
  await expect(other.page.locator('aside.r')).not.toContainText(id);
  // Agents can't assign either.
  const refused = await other.page.request.post(`/api/crm/leads/${id}/assign`, {
    headers: { Origin: baseURL! },
    data: { owner: `u:${other.user.id}` },
  });
  expect(refused.status()).toBe(403);
});

test('notes and the next follow-up', async ({ browser, baseURL }) => {
  const { page, user } = await signedIn(browser, baseURL!, 'sales_manager');
  const id = await websiteLead(page, baseURL!, `Notes Lead ${tag()}`);
  await inbox(page, `?lead=${id}`);
  await panel(page).getByLabel('Add a note').fill('Budget 20M; wants a 3 bed in Bole by June.');
  await panel(page)
    .getByRole('combobox', { name: /^Next step/ })
    .selectOption('WhatsApp tomorrow 10:00');
  await panel(page).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.toast')).toHaveText('Saved · reminder created for you');
  await expect(panel(page).getByLabel('Add a note')).toHaveValue('');
  await settled(page);
  const notes = panel(page).locator('.blk');
  await expect(notes.nth(0)).toContainText('Budget 20M; wants a 3 bed in Bole by June.');
  await expect(notes.nth(1)).toContainText('Next step');
  await expect(notes.nth(1)).toContainText('WhatsApp tomorrow 10:00');
  const [task] = await conn.db.select().from(t.tasks).where(eq(t.tasks.leadId, id));
  expect(task).toMatchObject({ ownerId: user.id, title: 'WhatsApp', completedAt: null });
  // Due tomorrow at 10:00 in Addis Ababa (07:00 UTC).
  expect(task!.dueAt.toISOString()).toMatch(/T07:00:00\.000Z$/);
});

test('merge two duplicates: the notice, the confirmation, history kept', async ({ browser, baseURL }) => {
  const { page } = await signedIn(browser, baseURL!, 'sales_manager');
  const phone = freshPhone();
  const name = `Twice Enquired ${tag()}`;
  const first = await websiteLead(page, baseURL!, name, phone);
  const second = await websiteLead(page, baseURL!, name, phone);
  expect((await lead(second)).duplicateOf).toBe(first);

  await inbox(page, `?lead=${second}&status=all`);
  const notice = panel(page).locator('.note2');
  await expect(notice).toContainText(`Possible duplicate: Same phone as ${first}`);
  await notice.getByRole('button', { name: 'Merge records' }).click();
  const dialog = panel(page).getByRole('alertdialog');
  await expect(dialog).toContainText(`Merge ${first} into ${second}?`);
  await dialog.getByRole('button', { name: 'Merge records' }).click();
  await expect(page.locator('.toast')).toHaveText('Merged with the earlier record · history kept');
  await expect(notice).toHaveCount(0);
  expect(await lead(first)).toMatchObject({ mergedInto: second });
  expect(await lead(second)).toMatchObject({ duplicateOf: null, mergedInto: null });
  await settled(page);
  await expect(page.locator('section.l button.row', { hasText: first })).toHaveCount(0);
});

test('Qualify → pipeline', async ({ browser, baseURL }) => {
  const { page } = await signedIn(browser, baseURL!, 'sales_manager');
  const id = await websiteLead(page, baseURL!, `Qualify Lead ${tag()}`);
  await inbox(page, `?lead=${id}`);
  await panel(page).getByRole('button', { name: 'Qualify → pipeline' }).click();
  await expect(page.locator('.toast')).toHaveText(`${id} moved to the pipeline as Qualified`);
  await expect(panel(page).locator('.p').first()).toHaveText('Qualified');
  const row = await lead(id);
  expect(row.stage).toBe('qualified');
  expect(row.assignedUserId).not.toBeNull(); // the suggested person
  // In the pipeline's data: the open opportunities (qualified, site visit, negotiation).
  const res = await page.request.get('/api/crm/leads?status=all&q=' + encodeURIComponent(id));
  const { leads } = (await res.json()) as { leads: { id: string; statusTxt: string }[] };
  expect(leads).toEqual([expect.objectContaining({ id, statusTxt: 'Qualified' })]);
  // It left the Open list.
  await settled(page);
  await inbox(page);
  await expect(page.locator('section.l button.row', { hasText: id })).toHaveCount(0);
});

test('a staff-created lead needs "How did they hear about us?"', async ({ browser, baseURL }) => {
  const { page } = await signedIn(browser, baseURL!, 'sales_manager');
  await inbox(page);
  await page.locator('header.top').getByRole('link', { name: 'New lead' }).click();
  const form = page.locator('#new-lead');
  await expect(form).toBeVisible();
  const name = `Walk In ${tag()}`;
  await form.getByLabel('Full name *').fill(name);
  await form.getByLabel('Phone or WhatsApp').fill(freshPhone());
  await form.getByRole('button', { name: 'Add lead' }).click();
  await expect(form.locator('#nl-heard-e')).toHaveText('Choose how they heard about us.');
  await expect(form.getByLabel('How did they hear about us? *')).toHaveAttribute('aria-invalid', 'true');
  expect(await conn.db.select().from(t.leads).where(eq(t.leads.name, name))).toHaveLength(0);

  // The server refuses it too.
  const refused = await page.request.post('/api/crm/leads', {
    headers: { Origin: baseURL! },
    data: { name, phone: freshPhone() },
  });
  expect(refused.status()).toBe(400);
  expect(await refused.json()).toMatchObject({ errors: { heard: 'Choose how they heard about us.' } });

  await form.getByLabel('How did they hear about us? *').selectOption({ label: 'Walk-in (sales gallery or site)' });
  await form.getByRole('textbox', { name: 'Detail' }).fill('Sales gallery, Bole Road');
  await form.getByRole('button', { name: 'Add lead' }).click();
  await expect(page.locator('.toast')).toContainText(' added');
  await expect(form).toHaveCount(0);
  await settled(page);
  await expect(panel(page).locator('strong').first()).toHaveText(name);
  await expect(panel(page).locator('#cap-h')).toHaveText('Added in the CRM');
  const [row] = await conn.db.select().from(t.leads).where(eq(t.leads.name, name));
  expect(row).toMatchObject({
    captureForm: 'manual',
    source: 'walk_in',
    channel: 'offline',
    sourceDetail: 'Sales gallery, Bole Road',
  });
});
