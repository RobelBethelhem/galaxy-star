// The Dashboard in the browser (plan Phase 2 "CrmDashboard": criteria 6, 10, 12): a new website enquiry raises the
// agent's "New leads" for today and tops Recent leads (each agent sees only their own figures); an overdue follow-up
// shows, links to the Pipeline's overdue filter and is ticked off from the card (saved and audited); a Super Admin
// "View as" an agent sees that agent's figures with the banners and can't change anything (audited); a Viewer gets the
// design's read-only banner. Staff are created per test in the dev database (tests/support/crm-auth.ts), signed in with
// a session cookie; leads go through the real /api/leads.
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
const freshPhone = () => `0919 ${String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0')}`;
const randomIp = () => `198.51.100.${Math.floor(Math.random() * 250) + 1}`;
const audits = (id: string, action: string) =>
  conn.db
    .select()
    .from(t.auditEvents)
    .where(and(eq(t.auditEvents.entityId, id), eq(t.auditEvents.action, action)))
    .orderBy(desc(t.auditEvents.id));

async function signedIn(
  browser: Browser,
  baseURL: string,
  role: Role,
  name = `Dash${tag()} Tester`,
): Promise<{ page: Page; user: TestUser }> {
  const user = await makeStaff(conn.db, role, { name });
  const c = await sessionCookie(conn.db, user.id);
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
  await context.addCookies([{ name: c.name, value: c.value, url: baseURL }]);
  await context.setExtraHTTPHeaders({ 'X-Real-IP': randomIp() });
  return { page: await context.newPage(), user };
}

/** A website enquiry through the real intake, owned by `owner` (no desk). */
async function websiteLead(page: Page, baseURL: string, name: string, owner: string): Promise<string> {
  const res = await page.request.post('/api/leads', {
    headers: { Origin: baseURL, 'X-Real-IP': randomIp() },
    data: { form: 'brief', locale: 'en', page: '/properties', fields: { name, phone: freshPhone() }, website: '' },
  });
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { reference: string }).reference;
  await conn.db.update(t.leads).set({ assignedUserId: owner, assignedTeamId: null }).where(eq(t.leads.id, id));
  return id;
}

const hydrated = (page: Page, selector: string) =>
  page.waitForFunction((sel) => {
    const el = document.querySelector(sel);
    return !!el && Object.keys(el).some((k) => k.startsWith('__reactProps'));
  }, selector);
async function open(page: Page, query = '') {
  await page.goto(`/admin/dashboard${query}`);
  await hydrated(page, '.seg[aria-label="Date range"] button');
}
const kpiValue = (page: Page, label: string) =>
  page.locator('.kpi', { has: page.locator('.kl', { hasText: label }) }).locator('.kv');
const recentRows = (page: Page) => page.locator('section[aria-labelledby="rl-h"] tbody tr');
const roleBanner = (page: Page) => page.locator('.banner:not([data-qa-extra])');

test('a website enquiry raises the agent’s new leads for today and tops Recent leads', async ({ browser, baseURL }) => {
  const { page, user } = await signedIn(browser, baseURL!, 'sales_agent');
  const other = await makeStaff(conn.db, 'sales_agent', { name: `Other${tag()} Agent` });
  await open(page, '?range=today');
  await expect(page.locator('main .sub').first()).toContainText('All projects · Today');
  await expect(kpiValue(page, 'New leads')).toHaveText('0');
  await expect(recentRows(page).locator('a')).toHaveCount(0);
  await expect(roleBanner(page)).toContainText('Sales Agent view — only leads, follow-ups and visits assigned to you');
  // The design hides the pipeline value from agents.
  await expect(page.locator('.kpi .kl', { hasText: 'Pipeline value' })).toHaveCount(0);

  const name = `Dash Enquiry ${tag()}`;
  const id = await websiteLead(page, baseURL!, name, user.id);
  // Another agent's enquiry: not in this agent's figures.
  await websiteLead(page, baseURL!, `Not Mine ${tag()}`, other.id);
  await open(page, '?range=today');
  await expect(kpiValue(page, 'New leads')).toHaveText('1');
  await expect(recentRows(page)).toHaveCount(1);
  const row = recentRows(page).first();
  await expect(row).toContainText(name);
  await expect(row.locator('.sub').first()).toHaveText(new RegExp(`^${id} · (Just now|\\d+ min ago)$`));
  await expect(row.locator('.p')).toHaveText('New');
  await expect(page.locator('#team strong').first()).toHaveText(user.name);

  // The range lives in the URL.
  await page.locator('.seg[aria-label="Date range"] button', { hasText: '7 days' }).click();
  await expect(page).toHaveURL(/range=7d/);
  await expect(page.locator('section[aria-labelledby="fun-h"] .sub').first()).toHaveText(
    'Last 7 days · stage-to-stage conversion',
  );
  await row.locator('a').click();
  await expect(page).toHaveURL(new RegExp(`/admin/leads/${id}$`));
});

test('an overdue follow-up shows, links to the Pipeline and is ticked off from the card', async ({
  browser,
  baseURL,
}) => {
  const { page, user } = await signedIn(browser, baseURL!, 'sales_agent');
  const name = `Dash Overdue ${tag()}`;
  const id = await websiteLead(page, baseURL!, name, user.id);
  const title = `Call back ${tag()}`;
  const [created] = await conn.db
    .insert(t.tasks)
    .values({
      leadId: id,
      ownerId: user.id,
      kind: 'call',
      title,
      dueAt: new Date(Date.now() - 26 * 3_600_000),
      createdBy: null,
    })
    .$returningId();
  await open(page);
  const card = page.locator('section[aria-labelledby="fu-h"]');
  const item = card.locator('.fu', { hasText: title });
  await expect(item.locator('.p')).toHaveText(/^Overdue (1 day|2 days)$/);
  await expect(item.locator('.sub')).toHaveText(`${name} · ${id} · ${user.name.split(' ')[0]} T.`);
  await expect(card.locator('.ch .sub')).toHaveText('1 overdue · 0 today');
  const overdue = page.locator('a.kpi', { has: page.locator('.kl', { hasText: 'Overdue follow-ups' }) });
  await expect(overdue).toHaveClass(/alert/);
  await expect(overdue.locator('.kv')).toHaveText('1');
  await expect(overdue).toHaveAttribute('href', '/admin/pipeline?due=over');

  // Ticked off: saved through the task endpoint and audited; the card keeps it, done.
  await item.getByRole('button', { name: `Mark done: ${title}` }).click();
  await expect(item).toHaveClass(/done/);
  await expect(item.locator('.p')).toHaveText('Done');
  await expect
    .poll(async () => (await conn.db.select().from(t.tasks).where(eq(t.tasks.id, created!.id)))[0]!.completedAt)
    .not.toBeNull();
  expect((await audits(id, 'task.completed'))[0]).toMatchObject({ userId: user.id });
  await page.waitForFunction(() => !document.querySelector('main.content[aria-busy="true"]'));
  await expect(card.locator('.ch .sub')).toHaveText('0 overdue · 0 today');
  await expect(overdue.locator('.kv')).toHaveText('0');
  // Unticked: open (and overdue) again.
  await item.getByRole('button', { name: `Mark not done: ${title}` }).click();
  await expect(item.locator('.p')).toHaveText(/^Overdue/);
  await expect
    .poll(async () => (await conn.db.select().from(t.tasks).where(eq(t.tasks.id, created!.id)))[0]!.completedAt)
    .toBeNull();

  // The overdue KPI opens the Pipeline's overdue filter, with the lead on it.
  await page.waitForFunction(() => !document.querySelector('main.content[aria-busy="true"]'));
  await overdue.click();
  await expect(page).toHaveURL(/\/admin\/pipeline\?due=over$/);
  await expect(page.locator(`article.lc[data-lead="${id}"]`)).toBeVisible();
});

test('a Super Admin viewing as an agent sees the agent’s figures, read-only, with the banners', async ({
  browser,
  baseURL,
}) => {
  const { page, user: admin } = await signedIn(browser, baseURL!, 'super_admin');
  const agent = await makeStaff(conn.db, 'sales_agent', { name: `Viewed${tag()} Agent` });
  const name = `Dash Viewed ${tag()}`;
  const id = await websiteLead(page, baseURL!, name, agent.id);
  const title = `Viewed task ${tag()}`;
  const [created] = await conn.db
    .insert(t.tasks)
    .values({
      leadId: id,
      ownerId: agent.id,
      kind: 'call',
      title,
      dueAt: new Date(Date.now() - 3_600_000),
      createdBy: null,
    })
    .$returningId();

  await open(page, '?range=today');
  const viewAs = page.locator('header.top label', { hasText: 'View as' }).locator('select');
  await expect(viewAs).toHaveValue('super_admin');
  await expect(viewAs).toBeEnabled();
  await expect(roleBanner(page)).toHaveCount(0);

  // Sales Agent, then this agent in the person select (an addition: agents see only their own records).
  await viewAs.selectOption({ label: 'Sales Agent' });
  const person = page.locator('[data-qa-extra="view-as-person"] select');
  await expect(person).toBeVisible();
  await person.selectOption({ label: agent.name });
  const readOnly = page.locator('.banner[data-qa-extra="view-as"]');
  await expect(readOnly).toContainText(`Viewing as ${agent.name} (Sales Agent): read-only.`);
  await expect(roleBanner(page)).toContainText('Sales Agent view');
  await expect(kpiValue(page, 'New leads')).toHaveText('1');
  await expect(recentRows(page)).toHaveCount(1);
  await expect(recentRows(page).first()).toContainText(name);
  await expect(page.locator('.side .sub').last()).toHaveText('Sales Agent');
  // Nothing can be changed: the tick is disabled, and the API refuses it.
  const item = page.locator('.fu', { hasText: title });
  await expect(item.locator('button.cb')).toBeDisabled();
  await expect(page.locator('header.top a.btn-gold')).toHaveCount(0);
  const refused = await page.request.post(`/api/crm/leads/${id}/tasks/${created!.id}`, {
    headers: { Origin: baseURL! },
    data: { action: 'done' },
  });
  expect(refused.status()).toBe(403);
  expect((await conn.db.select().from(t.tasks).where(eq(t.tasks.id, created!.id)))[0]!.completedAt).toBeNull();
  // Audited, with the real person as the actor.
  await expect.poll(async () => (await audits(agent.id, 'view_as.started')).length).toBe(1);
  expect((await audits(agent.id, 'view_as.started'))[0]).toMatchObject({
    userId: admin.id,
    after: { role: 'sales_agent', userId: agent.id },
  });

  await readOnly.getByRole('button', { name: 'Stop viewing as' }).click();
  await expect(readOnly).toHaveCount(0);
  await expect(viewAs).toHaveValue('super_admin');
  await expect(roleBanner(page)).toHaveCount(0);
  await expect.poll(async () => (await audits(agent.id, 'view_as.ended')).length).toBe(1);
});

test('a Viewer gets the read-only banner and can’t tick follow-ups or switch roles', async ({ browser, baseURL }) => {
  const { page } = await signedIn(browser, baseURL!, 'viewer');
  await open(page);
  await expect(roleBanner(page)).toHaveText(
    'Read-only management view — no edits, exports are logged in the audit trail.',
  );
  await expect(page.locator('header.top label', { hasText: 'View as' }).locator('select')).toBeDisabled();
  await expect(page.locator('header.top label', { hasText: 'View as' }).locator('select')).toHaveValue('viewer');
  await expect(page.locator('header.top a.btn-gold')).toHaveCount(0);
  const ticks = page.locator('.fu button.cb');
  for (const box of await ticks.all()) await expect(box).toBeDisabled();
  await expect(page.locator('.kpi .kl', { hasText: 'Pipeline value' })).toHaveCount(1);
});
