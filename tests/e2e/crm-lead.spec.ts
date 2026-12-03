// The customer profile in the browser (plan Phase 2 "CrmLead"; docs/lead-attribution.md §1, §3.3): a website visitor
// from a tracked link sends a brief; the manager opens the lead from the inbox and sees its source, every visit and
// the journey; stages move (audited), "mark lost" needs a reason, reopening is for a Sales Manager (an agent is
// refused), tasks are added and completed, notes and calls land on the timeline. Staff are created per test in the
// dev database (tests/support/crm-auth.ts), signed in with a session cookie; leads go through the real /api/leads.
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
const freshPhone = () => `0915 ${String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0')}`;
const randomIp = () => `198.51.100.${Math.floor(Math.random() * 250) + 1}`;
const lead = async (id: string) => (await conn.db.select().from(t.leads).where(eq(t.leads.id, id)))[0]!;
const audits = (id: string, action: string) =>
  conn.db
    .select()
    .from(t.auditEvents)
    .where(and(eq(t.auditEvents.entityId, id), eq(t.auditEvents.action, action)))
    .orderBy(desc(t.auditEvents.id));

async function signedIn(browser: Browser, baseURL: string, role: Role): Promise<{ page: Page; user: TestUser }> {
  const user = await makeStaff(conn.db, role, { name: `Profile${tag()} Tester` });
  const c = await sessionCookie(conn.db, user.id);
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
  await context.addCookies([{ name: c.name, value: c.value, url: baseURL }]);
  await context.setExtraHTTPHeaders({ 'X-Real-IP': randomIp() });
  return { page: await context.newPage(), user };
}

const hydrated = (page: Page, selector: string) =>
  page.waitForFunction((sel) => {
    const el = document.querySelector(sel);
    return !!el && Object.keys(el).some((k) => k.startsWith('__reactProps'));
  }, selector);
/** Opens the profile and waits until its island is hydrated. */
async function profile(page: Page, id: string) {
  await page.goto(`/admin/leads/${id}`);
  await hydrated(page, '.steps button');
}
/** Waits until the page has re-rendered from the server after an action. */
const settled = (page: Page) =>
  page.waitForFunction(() => !document.querySelector('main.content[aria-busy="true"]'), undefined, { timeout: 30_000 });
const timeline = (page: Page) => page.locator('section[aria-labelledby="tl-h"] ol.tl');
const header = (page: Page) => page.locator('main.content > .card');

/** A website enquiry through the real intake, owned by `owner` when given. */
async function websiteLead(page: Page, baseURL: string, owner?: TestUser): Promise<string> {
  const res = await page.request.post('/api/leads', {
    headers: { Origin: baseURL, 'X-Real-IP': randomIp() },
    data: {
      form: 'brief',
      locale: 'en',
      page: '/properties',
      fields: { name: `Profile Lead ${tag()}`, phone: freshPhone() },
      website: '',
    },
  });
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { reference: string }).reference;
  if (owner) await conn.db.update(t.leads).set({ assignedUserId: owner.id }).where(eq(t.leads.id, id));
  return id;
}

test('opened from the inbox, a lead from a tracked link shows its source, its visits and its journey', async ({
  browser,
  baseURL,
}) => {
  // The visitor: the Instagram bio link on a phone, a look at Properties, a saved home, then "Tell us your brief".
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
  await visitor.goto('/go/ig-bio');
  await visitor.waitForFunction(() => (window as unknown as { __gs?: { booted?: boolean } }).__gs?.booted === true);
  await visitor.mouse.move(8, 8);
  await visitor.mouse.move(16, 16);
  expect((await sent).status()).toBe(204);
  expect(new URL(visitor.url()).pathname).toBe('/projects/bole-sky-residences');
  await visitor.goto('/properties');
  await hydrated(visitor, '#request .btn-gold');
  await visitor.locator('#results article.card').filter({ hasText: 'GS-P-0302' }).locator('.heart').click();
  const name = `Bio Link Buyer ${tag()}`;
  const brief = visitor.locator('#request');
  await brief.getByLabel('Full name *').fill(name);
  await brief.getByLabel('WhatsApp *').fill(freshPhone());
  const answered = visitor.waitForResponse((r) => r.url().endsWith('/api/leads') && r.request().method() === 'POST');
  await brief.getByRole('button', { name: 'Send my brief' }).click();
  const id = ((await (await answered).json()) as { reference: string }).reference;
  await context.close();

  // The manager opens it from the inbox.
  const { page } = await signedIn(browser, baseURL!, 'sales_manager');
  await page.goto(`/admin/leads?lead=${id}&status=all`);
  await hydrated(page, '.tabs2 button');
  await page.locator('aside.r').getByRole('link', { name: 'Open profile' }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/leads/${id}$`));
  await hydrated(page, '.steps button');
  await expect(page.locator('h1')).toHaveText(name);
  await expect(header(page)).toContainText(`${id} · `);
  await expect(header(page)).toContainText('from Instagram bio');

  const source = page.locator('section[aria-labelledby="a-h"]');
  await expect(source.locator('dd').nth(0)).toHaveText('Instagram');
  await expect(source.locator('dd').nth(1)).toHaveText('Sky Living · Facebook Lead Ads');
  await expect(source.locator('dd').nth(2)).toHaveText(/^Instagram bio · \d+ \w{3}$/);
  await expect(source.locator('dd').nth(4)).toHaveText(/^\d+ · \d+ sessions?$/);
  await expect(source).toContainText('Tracked link');
  await expect(source).toContainText('/go/ig-bio · Instagram bio');
  await expect(source.locator('.utm')).toContainText('utm_campaign=sky_living_q4');
  await expect(source.locator('.utm')).toContainText('landing=/projects/bole-sky-residences');
  await expect(source).toContainText('Visit 1');
  await expect(source).toContainText('Opened an Instagram link · Instagram bio · sky_living_q4 → Project page');

  // The journey on the timeline: the saved home (Website), then the enquiry; the filter shows only the website's.
  await expect(timeline(page)).toContainText('Saved a home');
  await expect(timeline(page)).toContainText('GS-P-0302');
  await expect(timeline(page).locator('li').filter({ hasText: 'Saved a home' })).toContainText('Website');
  await expect(timeline(page)).toContainText('Lead created');
  await page.getByRole('button', { name: 'Website journey' }).click();
  await expect(timeline(page)).not.toContainText('Lead created');
  await expect(timeline(page)).toContainText('Saved a home');
});

test('stages move (audited); Reserved is refused; mark lost needs a reason; reopen is for a Sales Manager', async ({
  browser,
  baseURL,
}) => {
  const agent = await signedIn(browser, baseURL!, 'sales_agent');
  const manager = await signedIn(browser, baseURL!, 'sales_manager');
  const id = await websiteLead(agent.page, baseURL!, agent.user);
  const { page } = agent;
  await profile(page, id);

  await page.locator('.steps button', { hasText: 'Qualified' }).click();
  await expect(page.locator('.steps button.cur')).toHaveText('Qualified');
  await expect(timeline(page).locator('li').first()).toContainText('Stage changed');
  await expect(timeline(page).locator('li').first()).toContainText('New → Qualified · logged in audit trail');
  await expect(timeline(page).locator('li.ev.new')).toHaveCount(1);
  await settled(page);
  expect(await lead(id)).toMatchObject({ stage: 'qualified' });
  expect((await audits(id, 'lead.stage_changed'))[0]).toMatchObject({
    userId: agent.user.id,
    before: { stage: 'new' },
    after: { stage: 'qualified' },
  });

  // Reserved follows the unit: refused here, with the reason on screen.
  await page.locator('.steps button', { hasText: 'Reserved' }).click();
  await expect(page.locator('main .alert.warn[role="alert"]')).toHaveText(
    'Reserving and selling happen in Units & reservations, with the unit.',
  );
  await expect(page.locator('.steps button.cur')).toHaveText('Qualified');

  // Mark lost: no reason → the design's error; a reason → lost, the outcome card.
  await page.getByRole('button', { name: 'Mark lost' }).click();
  const dialog = page.getByRole('dialog', { name: 'Mark lead as lost' });
  await dialog.getByRole('button', { name: 'Confirm lost' }).click();
  await expect(dialog).toContainText('Choose a loss reason to continue.');
  expect(await lead(id)).toMatchObject({ stage: 'qualified' });
  await dialog.getByRole('combobox').selectOption({ label: 'Financing not available' });
  await dialog.getByRole('button', { name: 'Confirm lost' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(header(page).locator('.p-lost')).toHaveText('Lost');
  const outcome = page.locator('section[aria-labelledby="oc-h"]');
  await expect(outcome).toContainText('Lost · Financing not available. Included in the Lost Lead report.');
  await settled(page);
  expect(await lead(id)).toMatchObject({ stage: 'lost', lostReason: 'financing' });

  // The agent can't reopen (disabled, and the API refuses); the manager can.
  await expect(outcome.getByRole('button', { name: 'Reopen lead' })).toBeDisabled();
  const refused = await page.request.post(`/api/crm/leads/${id}/reopen`, { headers: { Origin: baseURL! }, data: {} });
  expect(refused.status()).toBe(403);
  await profile(manager.page, id);
  await manager.page.getByRole('button', { name: 'Reopen lead' }).click();
  await expect(manager.page.locator('.steps button.cur')).toHaveText('Qualified');
  await expect(manager.page.locator('section[aria-labelledby="oc-h"]')).toHaveCount(0);
  await expect(timeline(manager.page).locator('li').first()).toContainText('Back to Qualified');
  await settled(manager.page);
  expect(await lead(id)).toMatchObject({ stage: 'qualified', lostReason: null });
  expect((await audits(id, 'lead.reopened'))[0]).toMatchObject({ userId: manager.user.id });

  // Another agent can't open it.
  const other = await signedIn(browser, baseURL!, 'sales_agent');
  await other.page.goto(`/admin/leads/${id}`);
  await expect(other.page).toHaveURL(/\/admin\/forbidden$/);
});

test('tasks are added and completed; notes and calls land on the timeline', async ({ browser, baseURL }) => {
  const { page, user } = await signedIn(browser, baseURL!, 'sales_manager');
  const id = await websiteLead(page, baseURL!, user);
  await profile(page, id);
  const followUp = page.locator('section[aria-labelledby="nf-h"]');
  await expect(followUp).toContainText('No follow-up planned');

  // Add next action: "Send brochure", tomorrow 18:00 (the defaults).
  await followUp.getByRole('button', { name: 'Send brochure' }).click();
  await followUp.getByRole('button', { name: 'Add “Send brochure” task' }).click();
  await expect(followUp.locator('.task strong')).toHaveText('Send brochure');
  await expect(followUp.locator('.task .p')).toHaveText('Tomorrow 18:00');
  await expect(timeline(page).locator('li').first()).toContainText('Task created');
  await settled(page);
  const [task] = await conn.db.select().from(t.tasks).where(eq(t.tasks.leadId, id));
  expect(task).toMatchObject({ kind: 'send_brochure', ownerId: user.id, completedAt: null });

  // Mark done → "Done" with Undo; undo; done again.
  await followUp.getByRole('button', { name: 'Mark done' }).click();
  await expect(followUp.locator('.task .p')).toHaveText('Done');
  await expect(followUp.getByRole('button', { name: 'Undo' })).toBeVisible();
  await settled(page);
  expect((await conn.db.select().from(t.tasks).where(eq(t.tasks.id, task!.id)))[0]!.completedAt).not.toBeNull();
  await followUp.getByRole('button', { name: 'Undo' }).click();
  await expect(followUp.locator('.task .p')).toHaveText('Tomorrow 18:00');
  await settled(page);
  expect((await conn.db.select().from(t.tasks).where(eq(t.tasks.id, task!.id)))[0]!.completedAt).toBeNull();
  await followUp.getByRole('button', { name: 'Mark done' }).click();
  await expect(followUp.locator('.task .p')).toHaveText('Done');
  await settled(page);
  expect((await audits(id, 'task.completed')).length).toBe(2);

  // A note, then a call log (which answers a new lead: New → Contacted).
  const log = page.locator('section[aria-labelledby="log-h"]');
  await log.getByLabel('Activity text').fill('Prefers a high floor; decides with his sister.');
  await log.getByRole('button', { name: 'Save note' }).click();
  await expect(timeline(page).locator('li').first()).toContainText('Note added');
  await expect(timeline(page).locator('li').first()).toContainText('Prefers a high floor; decides with his sister.');
  await expect(log.getByLabel('Activity text')).toHaveValue('');
  await settled(page);
  await log.getByRole('tab', { name: 'Call log' }).click();
  await log.getByLabel('Activity text').fill('Called: 8 min, sends ID documents tomorrow.');
  await log.getByRole('button', { name: 'Save call log' }).click();
  await expect(timeline(page)).toContainText('Call log added');
  await expect(page.locator('.steps button.cur')).toHaveText('Contacted');
  await settled(page);
  expect(await lead(id)).toMatchObject({ stage: 'contacted' });
  const kinds = (
    await conn.db.select({ kind: t.leadActivities.kind }).from(t.leadActivities).where(eq(t.leadActivities.leadId, id))
  ).map((a) => a.kind);
  expect(kinds).toEqual(expect.arrayContaining(['task', 'note', 'call', 'stage_change']));
  // After a reload the entries are the server's.
  await profile(page, id);
  await expect(timeline(page)).toContainText('Prefers a high floor; decides with his sister.');
  await expect(timeline(page).locator('li.ev.new')).toHaveCount(0);
});
