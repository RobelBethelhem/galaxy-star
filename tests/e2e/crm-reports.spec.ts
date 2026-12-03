// "Reports, roles & audit" in the browser (plan Phase 2 "CrmReports", Phase 3 reports; criteria 12, 13): a Super
// Admin invites someone (the dialog's validation, the email in the dev outbox), who accepts and appears active;
// changing their role shows in the audit log; deactivating them signs them out at once; a report filtered by agent
// and grouped by campaign downloads a CSV whose total is the screen's (audited); an agent sees only their own figures
// and none of the users, roles and audit sections; "View as" shows its read-only banner on every CRM screen. Staff are
// created per test in the dev database (tests/support/crm-auth.ts), signed in with a session cookie.
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { and, desc, eq } from 'drizzle-orm';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { connect, databaseUrl, type Connection } from '../../scripts/lib/db';
import { ROOT } from '../../scripts/lib/env';
import type { Role } from '../../src/server/auth/permissions';
import * as t from '../../src/server/db/schema';
import { makeStaff, randomPassword, sessionCookie, testEmail, type TestUser } from '../support/crm-auth';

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

async function browserFor(browser: Browser, baseURL: string, cookie?: { name: string; value: string }) {
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
  if (cookie) await context.addCookies([{ ...cookie, url: baseURL }]);
  await context.setExtraHTTPHeaders({ 'X-Real-IP': randomIp() });
  return context.newPage();
}
async function signedIn(browser: Browser, baseURL: string, role: Role, name = `Rep${tag()} Tester`) {
  const user = await makeStaff(conn.db, role, { name });
  const c = await sessionCookie(conn.db, user.id);
  return { page: await browserFor(browser, baseURL, c), user, session: c };
}

const hydrated = (page: Page, selector: string) =>
  page.waitForFunction((sel) => {
    const el = document.querySelector(sel);
    return !!el && Object.keys(el).some((k) => k.startsWith('__reactProps'));
  }, selector);
async function open(page: Page, query = '') {
  await page.goto(`/admin/reports${query}`);
  await hydrated(page, 'nav.rl button');
}
/** The server has rendered the URL the island asked for. */
const settled = (page: Page) => page.waitForFunction(() => !document.querySelector('main.content[aria-busy="true"]'));
const reportSub = (page: Page) => page.locator('section[aria-labelledby="rp-h"] strong + .sub').first();
const usersCard = (page: Page) => page.locator('section[aria-labelledby="us-h"]');
const auditCard = (page: Page) => page.locator('section[aria-labelledby="au-h"]');

/** The newest email in the dev outbox for one address. */
async function lastMailTo(email: string): Promise<{ subject: string; text: string }> {
  const dir = join(ROOT, process.env.MAIL_OUTBOX || join('storage', 'mail'));
  let found: { to: string; subject: string; text: string } | undefined;
  await expect
    .poll(
      () => {
        found = readdirSync(dir)
          .sort()
          .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as { to: string; subject: string; text: string })
          .filter((m) => m.to === email)
          .at(-1);
        return !!found;
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  return found!;
}

/** A website enquiry through the real intake, owned by `owner`, with the attribution the test needs. */
async function websiteLead(page: Page, baseURL: string, owner: string, set: Partial<typeof t.leads.$inferInsert> = {}) {
  const res = await page.request.post('/api/leads', {
    headers: { Origin: baseURL, 'X-Real-IP': randomIp() },
    data: {
      form: 'brief',
      locale: 'en',
      page: '/properties',
      fields: { name: `Report Lead ${tag()}`, phone: freshPhone() },
      website: '',
    },
  });
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { reference: string }).reference;
  await conn.db
    .update(t.leads)
    .set({ assignedUserId: owner, assignedTeamId: null, latestCampaign: null, ...set })
    .where(eq(t.leads.id, id));
  return id;
}

test('a Super Admin invites someone, who accepts, then changes their role (audited) and deactivates them', async ({
  browser,
  baseURL,
}) => {
  const { page } = await signedIn(browser, baseURL!, 'super_admin', `Rep${tag()} Admin`);
  await open(page);
  // The invite dialog (an addition): its validation, then the invitation.
  await page.getByRole('link', { name: 'Invite user' }).click();
  const dialog = page.getByRole('dialog', { name: 'Invite user' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Send invitation' }).click();
  await expect(dialog.getByText('Enter the person’s full name.')).toBeVisible();
  await expect(dialog.getByText('Enter a valid email address.')).toBeVisible();
  await expect(dialog.getByText('Choose a role.')).toBeVisible();
  const name = `Invited${tag()} Person`;
  const email = testEmail('e2e reports invite');
  await dialog.getByLabel('Full name').fill(name);
  await dialog.getByLabel('Email').fill(email);
  await dialog.getByLabel('Role').selectOption('sales_agent');
  await dialog.getByLabel('Team (optional)').selectOption('sarbet');
  await dialog.getByRole('button', { name: 'Send invitation' }).click();
  await expect(dialog.getByRole('status')).toContainText(`Invitation sent to ${email}`);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toHaveCount(0);
  const row = usersCard(page).locator('tbody tr', { hasText: email });
  await expect(row).toContainText(/invited · link valid until/);

  // They accept from the email and land on the dashboard.
  const mail = await lastMailTo(email);
  const link = /https?:\/\/[^\s]+\/admin\/invite\/([\w-]+)/.exec(mail.text)!;
  const invited = await browserFor(browser, baseURL!);
  await invited.goto(`/admin/invite/${link[1]}`);
  await hydrated(invited, 'form button[type="submit"]');
  const password = randomPassword();
  await invited.getByLabel('Full name').fill(name);
  await invited.getByLabel('Choose a password').fill(password);
  await invited.getByLabel('Repeat the password').fill(password);
  await invited.getByRole('button', { name: 'Create my account' }).click();
  await invited.waitForURL(/\/admin\/dashboard/);

  // Active now, in the users table.
  await page.reload();
  await hydrated(page, 'nav.rl button');
  await expect(row.locator('td').nth(3)).toHaveText('now');
  await expect(row.locator('.p')).toHaveText('Off');

  // Change their role: at once, and in the audit log (found with the top bar's search).
  await row.getByLabel(`Role for ${name}`).selectOption('viewer');
  await expect(usersCard(page).locator('[data-qa-extra="users-status"]')).toHaveText(
    `${name} is now Viewer / Management`,
  );
  await page.getByPlaceholder('Search reports, users, audit events…').fill(name);
  await page.getByPlaceholder('Search reports, users, audit events…').press('Enter');
  await page.waitForURL(/[?&]q=/);
  await settled(page);
  await auditCard(page).getByRole('button', { name: 'Users & exports' }).click();
  await page.waitForURL(/[?&]au=user/);
  await settled(page);
  const change = auditCard(page).locator('tbody tr', { hasText: 'Role Sales Agent → Viewer / Management' });
  await expect(change).toHaveCount(1);
  await expect(change.locator('.p')).toHaveText('User change');
  await expect(change.locator('td').nth(3)).toHaveText(name);

  // Deactivate (confirmed): their next request is signed out.
  await usersCard(page)
    .locator('tbody tr', { hasText: email })
    .getByRole('button', { name: /^Deactivate / })
    .click();
  await usersCard(page)
    .locator('tbody tr', { hasText: email })
    .getByRole('button', { name: 'Deactivate', exact: true })
    .click();
  await expect(usersCard(page).locator('[data-qa-extra="users-status"]')).toHaveText(
    `${name} is deactivated and signed out`,
  );
  await invited.goto('/admin/dashboard');
  await expect(invited).toHaveURL(/\/admin\/login/);
  const [user] = await conn.db.select().from(t.users).where(eq(t.users.email, email));
  const actions = (
    await conn.db
      .select({ action: t.auditEvents.action })
      .from(t.auditEvents)
      .where(eq(t.auditEvents.entityId, user!.id))
  ).map((a) => a.action);
  expect(actions).toEqual(
    expect.arrayContaining(['user.invited', 'user.invite_accepted', 'user.role_changed', 'user.deactivated']),
  );
});

test('a report filtered by agent and grouped by campaign downloads a CSV with the screen’s total', async ({
  browser,
  baseURL,
}) => {
  const { page, user: admin } = await signedIn(browser, baseURL!, 'super_admin');
  const agent = await makeStaff(conn.db, 'sales_agent', { name: `Camp${tag()} Agent` });
  for (const campaign of ['sky_living_q4', 'sky_living_q4', null]) {
    await websiteLead(page, baseURL!, agent.id, { campaign });
  }
  await open(page, `?report=source&agent=u:${agent.id}`);
  await expect(page.locator('nav.rl button.on')).toHaveText(/^Marketing source/);
  await expect(reportSub(page)).toHaveText('Leads · total 3');
  // Group by campaign (an addition): Sky Living 2, No campaign 1.
  await page.locator('[data-qa-extra="source-options"]').getByLabel('Group by').selectOption('campaign');
  await page.waitForURL(/[?&]by=campaign/);
  await settled(page);
  const bars = page.locator('.brow');
  await expect(bars).toHaveCount(2);
  await expect(bars.nth(0)).toContainText('Sky Living');
  await expect(page.locator('section[aria-labelledby="rp-h"] table').first().locator('thead th').first()).toHaveText(
    'Campaign',
  );

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).first().click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^galaxy-star-source-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv$/);
  await expect(page.getByRole('button', { name: 'CSV ready ✓' })).toBeVisible();
  const lines = readFileSync((await file.path())!, 'utf8')
    .replace(/^﻿/, '')
    .trimEnd()
    .split('\r\n');
  expect(lines[0]).toMatch(/^"Campaign","Leads","Share \(%\)","Qualified",/);
  expect(lines[1]).toMatch(/^"Sky Living","2","67",/);
  expect(lines.at(-1)).toBe('"Total","3","100"');
  const [row] = await conn.db
    .select()
    .from(t.auditEvents)
    .where(and(eq(t.auditEvents.userId, admin.id), eq(t.auditEvents.action, 'report.exported')))
    .orderBy(desc(t.auditEvents.id))
    .limit(1);
  expect(row).toMatchObject({
    entityId: 'report:source',
    after: { count: 2, total: 3, filters: { agent: agent.id, by: 'campaign', touch: 'first' } },
  });
});

test('an agent sees only their own figures, and no users, roles or audit', async ({ browser, baseURL }) => {
  const { page, user } = await signedIn(browser, baseURL!, 'sales_agent');
  const other: TestUser = await makeStaff(conn.db, 'sales_agent', { name: `Other${tag()} Agent` });
  await websiteLead(page, baseURL!, user.id, { stage: 'contacted' });
  await websiteLead(page, baseURL!, user.id);
  await websiteLead(page, baseURL!, other.id);
  await open(page, `?report=leads&agent=u:${other.id}`);
  await expect(reportSub(page)).toHaveText('Leads · total 2');
  await expect(page.locator('.brow', { hasText: 'Contacted' }).locator('strong')).toHaveText('1');
  // The Agent filter shows only themself, disabled.
  const agentSelect = page.locator('label', { has: page.locator('span', { hasText: /^Agent$/ }) }).locator('select');
  await expect(agentSelect).toBeDisabled();
  await expect(agentSelect.locator('option')).toHaveText([`${user.name.split(' ')[0]} T.`]);
  for (const id of ['ro-h', 'us-h', 'sec-h', 'au-h', 'ac-h']) await expect(page.locator(`#${id}`)).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Invite user' })).toHaveCount(0);
  const nav = page.getByRole('complementary', { name: 'CRM navigation' });
  await expect(nav.getByRole('link', { name: 'Reports' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Users, roles & audit' })).toHaveCount(0);
  // Their CSV is their own; the users API and the audit log refuse them.
  const csv = await page.request.get(`/api/crm/reports/leads/csv?agent=u:${other.id}`);
  expect(csv.headers()['x-report-total']).toBe('2');
  expect((await page.request.get('/api/crm/users')).status()).toBe(403);
  expect((await page.request.get('/api/crm/audit/export')).status()).toBe(403);
});

test('“View as” shows its read-only banner on every CRM screen, with the way back', async ({ browser, baseURL }) => {
  const { page, session } = await signedIn(browser, baseURL!, 'super_admin');
  await conn.db
    .update(t.sessions)
    .set({ viewAsRole: 'viewer', viewAsUserId: null })
    .where(eq(t.sessions.token, session.token));
  const banner = page.locator('.banner[data-qa-extra="view-as"]');
  for (const path of ['/admin/reports', '/admin/pipeline', '/admin/leads']) {
    await page.goto(path);
    await expect(banner).toContainText('Viewing as Viewer / Management: read-only.');
  }
  // A Viewer has reports but no users section.
  await page.goto('/admin/reports');
  await expect(page.locator('#us-h')).toHaveCount(0);
  await hydrated(page, '.banner[data-qa-extra="view-as"] button');
  await banner.getByRole('button', { name: 'Stop viewing as' }).click();
  await expect(banner).toHaveCount(0);
  await expect(page.locator('#us-h')).toBeVisible();
});
