// Follow-ups & visits in the browser (plan Phase 3 "CrmSchedule"; Req §5.5): a visitor books a viewing through the
// property page's form API; the manager finds it on the calendar as Scheduled (requested), confirms it, reschedules it
// (agreed with the customer), and once it has happened closes it as Completed with an outcome whose next step becomes
// the lead's follow-up. An agent sees only the visits they lead; the week is in the URL. Staff are created per test in
// the dev database (tests/support/crm-auth.ts) and signed in with a session cookie.
import { randomBytes } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { connect, databaseUrl, type Connection } from '../../scripts/lib/db';
import { mondayOf, weekKey } from '../../src/lib/crm/schedule';
import { addisDate, hhmm } from '../../src/lib/crm/time';
import type { Role } from '../../src/server/auth/permissions';
import * as t from '../../src/server/db/schema';
import { makeStaff, sessionCookie, type TestUser } from '../support/crm-auth';

const DAY = 86_400_000;
const HOUR = 3_600_000;

let conn: Connection;
test.beforeAll(() => {
  conn = connect(databaseUrl('dev'));
});
test.afterAll(async () => {
  await conn?.close();
});

const tag = () => randomBytes(3).toString('hex');
const freshPhone = () => `0916 ${String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0')}`;
const randomIp = () => `198.51.100.${Math.floor(Math.random() * 250) + 1}`;
const visit = async (id: string) => (await conn.db.select().from(t.siteVisits).where(eq(t.siteVisits.id, id)))[0]!;
const audits = (id: string, action: string) =>
  conn.db
    .select()
    .from(t.auditEvents)
    .where(and(eq(t.auditEvents.entityId, id), eq(t.auditEvents.action, action)))
    .orderBy(desc(t.auditEvents.id));

async function signedIn(browser: Browser, baseURL: string, role: Role): Promise<{ page: Page; user: TestUser }> {
  const user = await makeStaff(conn.db, role, { name: `Visit${tag()} Tester` });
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
/** Waits until the page has re-rendered from the server after an action or a URL change. */
const settled = (page: Page) =>
  page.waitForFunction(() => !document.querySelector('main.content[aria-busy="true"]'), undefined, { timeout: 30_000 });
const drawer = (page: Page) => page.locator('aside.drawer');

test('a website booking appears as requested, is confirmed, rescheduled and completed with its follow-up', async ({
  browser,
  baseURL,
}) => {
  const { page } = await signedIn(browser, baseURL!, 'sales_manager');
  // The visitor books a viewing of GS-P-0142 (Bole Sky B-1204) from its property page, weeks ahead at 11:30.
  const day = addisDate(new Date(Date.now() + (20 + Math.floor(Math.random() * 60)) * DAY));
  const name = `Visit Booker ${tag()}`;
  const res = await page.request.post('/api/leads', {
    headers: { Origin: baseURL!, 'X-Real-IP': randomIp() },
    data: {
      form: 'book_viewing',
      locale: 'en',
      page: '/properties/GS-P-0142',
      fields: { name, phone: freshPhone(), date: day, time: '11:30' },
      context: { listingId: 'GS-P-0142', unitType: '3 bed' },
      website: '',
    },
  });
  expect(res.status()).toBe(201);
  const leadId = ((await res.json()) as { reference: string }).reference;
  const [request] = await conn.db.select().from(t.siteVisits).where(eq(t.siteVisits.leadId, leadId));
  expect(request).toMatchObject({ status: 'scheduled', createdBy: null, listingId: 'GS-P-0142' });
  const id = request!.id;

  // On the calendar, in its week: Scheduled, 11:30–12:30, at Bole Sky B-1204.
  await page.goto(`/admin/schedule?week=${weekKey(day)}&visit=${id}`);
  await hydrated(page, '.stbtns button');
  const card = page.locator('.ev.on');
  await expect(card).toContainText(name);
  await expect(card).toContainText('11:30–12:30 · Bole Sky · B-1204');
  await expect(card).toContainText('Scheduled');
  await expect(drawer(page)).toContainText(id);
  await expect(drawer(page)).toContainText('Booked from the website property page.');
  await expect(page.locator('.stbtns button.on')).toHaveText('Scheduled');

  // Confirmed.
  await page.locator('.stbtns button', { hasText: 'Confirmed' }).click();
  await expect(drawer(page).getByRole('status')).toContainText(`${id} confirmed`, { timeout: 30_000 });
  await settled(page);
  await expect(card).toContainText('Confirmed');
  expect((await visit(id)).status).toBe('confirmed');

  // Rescheduled to 14:00, agreed with the customer: still Confirmed, audited.
  await page.getByRole('button', { name: 'Reschedule' }).click();
  const form = page.locator('form[aria-label^="Reschedule"]');
  await form.getByLabel('Time (Addis)').fill('14:00');
  await form.getByLabel('Confirmed with the customer').check();
  await form.getByRole('button', { name: 'Save new time' }).click();
  await expect(drawer(page).getByRole('status')).toContainText(`${id} moved to`, { timeout: 30_000 });
  await settled(page);
  await expect(page.locator('.ev.on')).toContainText('14:00–15:00');
  const moved = await visit(id);
  expect(moved.status).toBe('confirmed');
  expect(hhmm(moved.at)).toBe('14:00');
  expect(await audits(id, 'visit.rescheduled')).toHaveLength(1);

  // It has taken place (the test moves it to two hours ago): Completed, with what happened and the next step.
  const at = new Date(Date.now() - 2 * HOUR);
  await conn.db.update(t.siteVisits).set({ at }).where(eq(t.siteVisits.id, id));
  await page.goto(`/admin/schedule?week=${weekKey(addisDate(at))}&visit=${id}`);
  await hydrated(page, '.stbtns button');
  await page.locator('.stbtns button', { hasText: 'Completed' }).click();
  const outcome = page.locator('form[aria-label="Mark Completed"]');
  await outcome.getByRole('button', { name: 'Save · Completed' }).click();
  await expect(outcome.getByRole('alert')).toHaveText('Write what happened at the visit.');
  await outcome.getByLabel('What happened?').fill('Liked the view; wants the payment plan.');
  await expect(outcome.getByLabel('Next step for the lead')).toHaveValue('after_viewing');
  await expect(outcome.getByLabel('Lead stage')).toHaveValue('site_visit');
  await outcome.getByRole('button', { name: 'Save · Completed' }).click();
  await expect(drawer(page).getByRole('status')).toContainText(
    `${id} completed · follow-up “Follow up after viewing”`,
    {
      timeout: 30_000,
    },
  );
  await settled(page);
  await expect(page.locator('.ev.on')).toContainText('Completed');
  await expect(page.locator('.stbtns button.on')).toHaveText('Completed');
  expect(await visit(id)).toMatchObject({ status: 'completed', outcome: 'Liked the view; wants the payment plan.' });
  const [task] = await conn.db.select().from(t.tasks).where(eq(t.tasks.leadId, leadId));
  expect(task).toMatchObject({ kind: 'after_viewing', title: 'Follow up after viewing', completedAt: null });
  const [lead] = await conn.db.select().from(t.leads).where(eq(t.leads.id, leadId));
  expect(lead!.stage).toBe('site_visit');
  expect((await audits(id, 'visit.status_changed')).map((a) => (a.after as { status: string }).status)).toEqual([
    'completed',
    'confirmed',
  ]);

  // The follow-up is in the task list (Upcoming), with its lead.
  await page.locator('section[aria-labelledby="fu-h"] .seg button', { hasText: 'Upcoming' }).click();
  await page.waitForURL((u) => u.search.includes('tasks=up'));
  await settled(page);
  await expect(page.locator('section[aria-labelledby="fu-h"] .fu', { hasText: leadId })).toContainText(
    'Follow up after viewing',
  );
});

test('an agent sees only the visits they lead; the week is in the URL', async ({ browser, baseURL }) => {
  const a = await signedIn(browser, baseURL!, 'sales_agent');
  const b = await signedIn(browser, baseURL!, 'sales_agent');
  const nextMonday = addisDate(new Date(mondayOf(new Date()).getTime() + 7 * DAY));
  // Each agent books a visit next week on a lead of their own, through the API (their own page's session).
  const book = async (who: { page: Page; user: TestUser }, time: string) => {
    const res = await who.page.request.post('/api/leads', {
      headers: { Origin: baseURL!, 'X-Real-IP': randomIp() },
      data: {
        form: 'brief',
        locale: 'en',
        page: '/properties',
        fields: { name: `Agent Lead ${tag()}`, phone: freshPhone() },
        website: '',
      },
    });
    const lead = ((await res.json()) as { reference: string }).reference;
    await conn.db.update(t.leads).set({ assignedUserId: who.user.id }).where(eq(t.leads.id, lead));
    const booked = await who.page.request.post('/api/crm/visits', {
      headers: { Origin: baseURL! },
      data: { lead, property: 'p:sarbet', type: 'on_site', date: nextMonday, time, minutes: 60 },
    });
    expect(booked.status()).toBe(201);
    return ((await booked.json()) as { id: string }).id;
  };
  const mine = await book(a, '09:00');
  const theirs = await book(b, '09:00');
  expect((await visit(mine)).agentId).toBe(a.user.id);

  await a.page.goto(`/admin/schedule?week=${nextMonday}`);
  await hydrated(a.page, '.seg[aria-label="Week"] button');
  await expect(a.page.locator('.seg[aria-label="Week"] button.on')).toContainText('Next week');
  const ids = async () =>
    a.page.locator('.ev').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''));
  const own = await conn.db.select().from(t.siteVisits).where(eq(t.siteVisits.agentId, a.user.id));
  expect(own).toHaveLength(1);
  expect((await ids()).length).toBe(1);
  await expect(a.page.locator('.ev')).toContainText('09:00–10:00 · Sarbet Heights');
  // The Agent filter is theirs alone; asking for the other agent's visit by ID shows their own.
  await expect(a.page.locator('main.content label', { hasText: 'Agent' }).locator('select')).toBeDisabled();
  await a.page.goto(`/admin/schedule?week=${nextMonday}&visit=${theirs}`);
  await hydrated(a.page, '.stbtns button');
  await expect(drawer(a.page)).toContainText(mine);
  await expect(drawer(a.page)).not.toContainText(theirs);
  // …and its status can't be changed through the API either.
  const refused = await a.page.request.post(`/api/crm/visits/${theirs}/status`, {
    headers: { Origin: baseURL! },
    data: { status: 'confirmed' },
  });
  expect(refused.status()).toBe(403);

  // The week buttons move through the URL: back to this week (no parameter), then next week again.
  await a.page.locator('.seg[aria-label="Week"] button', { hasText: 'This week' }).click();
  await a.page.waitForURL((u) => !u.search.includes('week='));
  await settled(a.page);
  await expect(a.page.locator('.seg[aria-label="Week"] button.on')).toContainText('This week');
  await a.page.locator('.seg[aria-label="Week"] button', { hasText: 'Next week' }).click();
  await a.page.waitForURL((u) => u.search.includes(`week=${nextMonday}`));
  await settled(a.page);
  await expect(a.page.locator('.ev')).toHaveCount(1);
  // Any day of a week in the URL means its week.
  const wednesday = addisDate(new Date(Date.parse(`${nextMonday}T12:00:00Z`) + 2 * DAY));
  await a.page.goto(`/admin/schedule?week=${wednesday}`);
  await hydrated(a.page, '.seg[aria-label="Week"] button');
  await expect(a.page.locator('.seg[aria-label="Week"] button.on')).toContainText('Next week');
});
