// The Pipeline in the browser (plan Phase 2 "CrmPipeline"): a manager drags a card to the next stage (saved and
// audited), moves one with the keyboard, drops one into Lost (a reason is required) and onto Reserved (refused: it
// follows the unit); the list view's bulk bar assigns the selection (each assignment audited); an agent sees only their
// own cards. Staff are created per test in the dev database (tests/support/crm-auth.ts), signed in with a session
// cookie; leads go through the real /api/leads, and each test narrows the board to its own leads with the search.
import { randomBytes } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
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
const freshPhone = () => `0917 ${String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0')}`;
const randomIp = () => `198.51.100.${Math.floor(Math.random() * 250) + 1}`;
const lead = async (id: string) => (await conn.db.select().from(t.leads).where(eq(t.leads.id, id)))[0]!;
const audits = (id: string, action: string) =>
  conn.db
    .select()
    .from(t.auditEvents)
    .where(and(eq(t.auditEvents.entityId, id), eq(t.auditEvents.action, action)))
    .orderBy(desc(t.auditEvents.id));

/** Wide enough for all eight columns side by side (the board scrolls on narrower screens). */
const WIDE = { width: 2800, height: 1000 };

async function signedIn(
  browser: Browser,
  baseURL: string,
  role: Role,
  viewport = { width: 1440, height: 900 },
): Promise<{ page: Page; user: TestUser }> {
  const user = await makeStaff(conn.db, role, { name: `Board${tag()} Tester` });
  const c = await sessionCookie(conn.db, user.id);
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport });
  await context.addCookies([{ name: c.name, value: c.value, url: baseURL }]);
  await context.setExtraHTTPHeaders({ 'X-Real-IP': randomIp() });
  return { page: await context.newPage(), user };
}

/** A website enquiry through the real intake, named with `name`, placed at `stage` and owned by `owner`. */
async function websiteLead(
  page: Page,
  baseURL: string,
  name: string,
  set: { stage?: t.LeadStage; owner?: string | null } = {},
): Promise<string> {
  const res = await page.request.post('/api/leads', {
    headers: { Origin: baseURL, 'X-Real-IP': randomIp() },
    data: { form: 'brief', locale: 'en', page: '/properties', fields: { name, phone: freshPhone() }, website: '' },
  });
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { reference: string }).reference;
  await conn.db
    .update(t.leads)
    .set({ stage: set.stage ?? 'new', assignedUserId: set.owner ?? null, assignedTeamId: null })
    .where(eq(t.leads.id, id));
  return id;
}

const hydrated = (page: Page, selector: string) =>
  page.waitForFunction((sel) => {
    const el = document.querySelector(sel);
    return !!el && Object.keys(el).some((k) => k.startsWith('__reactProps'));
  }, selector);
/** Opens the Pipeline (narrowed to one test's leads by the search) and waits until its island is hydrated. */
async function open(page: Page, search: string, extra = '') {
  await page.goto(`/admin/pipeline?q=${encodeURIComponent(search)}${extra}`);
  await hydrated(page, 'main.content .seg button');
}
const settled = (page: Page) =>
  page.waitForFunction(() => !document.querySelector('main.content[aria-busy="true"]'), undefined, { timeout: 30_000 });
const column = (page: Page, name: string) => page.locator(`section.col[aria-label="${name}"]`);
const cardOf = (page: Page, id: string) => page.locator(`article.lc[data-lead="${id}"]`);

/** Drags a card by its header row and drops it on a column, with the mouse. */
async function dragTo(page: Page, id: string, columnName: string) {
  const from = (await cardOf(page, id).locator('> div').first().boundingBox())!;
  const to = (await column(page, columnName).boundingBox())!;
  await page.mouse.move(from.x + 20, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 20, { steps: 4 });
  await page.mouse.move(to.x + to.width / 2, to.y + 120, { steps: 12 });
  await page.mouse.up();
}

test('a card dragged to the next stage is saved and audited', async ({ browser, baseURL }) => {
  const { page, user } = await signedIn(browser, baseURL!, 'sales_manager');
  const name = `Drag ${tag()}`;
  const id = await websiteLead(page, baseURL!, name);
  await open(page, name);
  await expect(column(page, 'New').locator('article.lc')).toHaveCount(1);

  await dragTo(page, id, 'Contacted');
  await expect(page.locator('.toast[role="status"]')).toHaveText(`${id} moved to Contacted · logged in audit trail`);
  await expect(column(page, 'Contacted').locator(`article[data-lead="${id}"]`)).toBeVisible();
  await expect(column(page, 'New').locator('article.lc')).toHaveCount(0);
  await expect.poll(async () => (await lead(id)).stage).toBe('contacted');
  const [row] = await audits(id, 'lead.stage_changed');
  expect(row).toMatchObject({ userId: user.id, before: { stage: 'new' }, after: { stage: 'contacted' } });
  // The move outlives a reload, with the column's count.
  await settled(page);
  await page.reload();
  await expect(column(page, 'Contacted').locator('.colh span').first()).toHaveText('1');
  // A click on the card's name (no drag) still opens the customer profile.
  await cardOf(page, id).locator('a').click();
  await expect(page).toHaveURL(new RegExp(`/admin/leads/${id}$`));
});

test('the keyboard moves a focused card either way, and the focus stays on it', async ({ browser, baseURL }) => {
  const { page } = await signedIn(browser, baseURL!, 'sales_manager');
  const name = `Keys ${tag()}`;
  const id = await websiteLead(page, baseURL!, name, { stage: 'contacted' });
  await open(page, name);
  await cardOf(page, id).focus();
  await page.keyboard.press('ArrowRight');
  await expect(column(page, 'Qualified').locator(`article[data-lead="${id}"]`)).toBeVisible();
  await expect(cardOf(page, id)).toBeFocused();
  await expect.poll(async () => (await lead(id)).stage).toBe('qualified');
  await expect(page.locator('.toast')).toHaveText(`${id} moved to Qualified · logged in audit trail`);
  await settled(page);
  await page.keyboard.press('ArrowLeft');
  await expect(column(page, 'Contacted').locator(`article[data-lead="${id}"]`)).toBeVisible();
  await expect.poll(async () => (await lead(id)).stage).toBe('contacted');
  await expect(cardOf(page, id)).toBeFocused();
  // The card's → button moves it one stage on, as the design's does.
  await settled(page);
  await cardOf(page, id)
    .getByRole('button', { name: `Move ${name} to Qualified` })
    .click();
  await expect.poll(async () => (await lead(id)).stage).toBe('qualified');
  expect(await audits(id, 'lead.stage_changed')).toHaveLength(3);
});

test('a card dropped into Lost needs a reason; Reserved refuses a drop', async ({ browser, baseURL }) => {
  const { page, user } = await signedIn(browser, baseURL!, 'sales_manager', WIDE);
  const name = `Lose ${tag()}`;
  // Owned, so the card's footer shows the agent and the due line (an unowned card shows "Assign agent…").
  const id = await websiteLead(page, baseURL!, name, { stage: 'negotiation', owner: user.id });
  await open(page, name);

  // Reserved and Sold follow the unit: the server refuses, the card stays.
  await dragTo(page, id, 'Reserved');
  await expect(page.locator('.toast[role="alert"]')).toHaveText(
    'Reserving and selling happen in Units & reservations, with the unit.',
  );
  await expect(column(page, 'Negotiation').locator(`article[data-lead="${id}"]`)).toBeVisible();
  expect((await lead(id)).stage).toBe('negotiation');

  // Lost: the profile's dialog, in the card; no reason, no move.
  await dragTo(page, id, 'Lost');
  const dialog = cardOf(page, id).getByRole('dialog', { name: 'Mark lead as lost' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('select')).toBeFocused();
  await dialog.getByRole('button', { name: 'Confirm lost' }).click();
  await expect(dialog.getByText('Choose a loss reason to continue.')).toBeVisible();
  expect((await lead(id)).stage).toBe('negotiation');
  await dialog.locator('select').selectOption({ label: 'Budget too low' });
  await dialog.getByRole('button', { name: 'Confirm lost' }).click();
  await expect(page.locator('.toast[role="status"]')).toHaveText(
    `${id} marked lost · Budget too low · logged in audit trail`,
  );
  await expect(column(page, 'Lost').locator(`article[data-lead="${id}"]`)).toContainText('Lost · budget');
  await expect.poll(async () => (await lead(id)).stage).toBe('lost');
  expect(await lead(id)).toMatchObject({ lostReason: 'budget' });
  expect((await audits(id, 'lead.stage_changed'))[0]).toMatchObject({ after: { stage: 'lost', lostReason: 'budget' } });
  // The × button opens the same dialog; Escape closes it.
  const other = await websiteLead(page, baseURL!, `${name} two`, { stage: 'qualified' });
  await settled(page);
  await page.reload();
  await cardOf(page, other)
    .getByRole('button', { name: `Mark ${name} two as lost` })
    .click();
  await expect(cardOf(page, other).getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(cardOf(page, other).getByRole('dialog')).toHaveCount(0);
});

test('the list view selects leads and assigns them in bulk, each assignment audited', async ({ browser, baseURL }) => {
  const { page, user } = await signedIn(browser, baseURL!, 'sales_manager');
  const name = `Bulk ${tag()}`;
  const a = await websiteLead(page, baseURL!, `${name} one`);
  const b = await websiteLead(page, baseURL!, `${name} two`, { stage: 'qualified' });
  await open(page, name, '&view=list');
  const rows = page.locator('.tbl tbody tr');
  await expect(rows).toHaveCount(2);
  // The default sort is the pipeline's order: New before Qualified.
  await expect(rows.nth(0)).toContainText(a);
  await expect(page.locator('.bulk')).toHaveCount(0);
  await page.getByRole('checkbox', { name: `Select ${name} one` }).check();
  await page.getByRole('checkbox', { name: `Select ${name} two` }).check();
  await expect(page.locator('.bulk strong')).toHaveText('2 selected');
  await expect(rows.nth(0)).toHaveClass('sel');

  await page.locator('.bulk select').selectOption({ label: 'Hana G.' });
  await expect(page.locator('.toast')).toHaveText('2 leads assigned to Hana G.');
  await expect(page.locator('.bulk')).toHaveCount(0);
  await expect(rows.locator('td:nth-child(9) .av')).toHaveText(['HG', 'HG']);
  const [hana] = await conn.db.select({ id: t.users.id }).from(t.users).where(eq(t.users.name, 'Hana Girma'));
  for (const id of [a, b]) {
    await expect.poll(async () => (await lead(id)).assignedUserId).toBe(hana!.id);
    expect((await audits(id, 'lead.assigned'))[0]).toMatchObject({ userId: user.id, after: { userId: hana!.id } });
  }
  // Sorting is in the URL.
  await settled(page);
  await page.locator('label[data-qa-extra="sort"] select').selectOption('name');
  await expect(page).toHaveURL(/sort=name/);
  await expect(rows.nth(0)).toContainText(`${name} one`);
});

test('an agent sees only their own cards and can’t assign in bulk', async ({ browser, baseURL }) => {
  const { page, user } = await signedIn(browser, baseURL!, 'sales_agent');
  const someoneElse = await makeStaff(conn.db, 'sales_agent', { name: `Other${tag()} Agent` });
  const name = `Own ${tag()}`;
  const mine = await websiteLead(page, baseURL!, `${name} mine`, { owner: user.id, stage: 'contacted' });
  const theirs = await websiteLead(page, baseURL!, `${name} theirs`, { owner: someoneElse.id, stage: 'contacted' });
  await open(page, name);
  await expect(page.locator('article.lc')).toHaveCount(1);
  await expect(cardOf(page, mine)).toBeVisible();
  await expect(cardOf(page, theirs)).toHaveCount(0);
  // Their own card moves.
  await dragTo(page, mine, 'Qualified');
  await expect.poll(async () => (await lead(mine)).stage).toBe('qualified');
  // The list: the bulk bar's assignment and "Move to next stage" are a manager's.
  await settled(page);
  await open(page, name, '&view=list');
  await page.getByRole('checkbox', { name: `Select ${name} mine` }).check();
  await expect(page.locator('.bulk select')).toBeDisabled();
  await expect(page.locator('.bulk').getByRole('button', { name: 'Move to next stage' })).toBeDisabled();
  await expect(page.locator('.bulk').getByRole('button', { name: 'Export selected' })).toBeEnabled();
  // Another agent's lead is refused by the API too.
  const res = await page.request.post('/api/crm/pipeline/move', {
    headers: { Origin: baseURL! },
    data: { id: theirs, stage: 'qualified' },
  });
  expect(res.status()).toBe(403);
  expect((await lead(theirs)).stage).toBe('contacted');
});
