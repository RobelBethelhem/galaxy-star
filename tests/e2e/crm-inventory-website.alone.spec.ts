// Units & reservations change what the website shows (plan Phase 3 "Done when"; acceptance criterion 9: one status,
// set in the CRM, shown everywhere). These tests change GS-P-0142's unit (Bole Sky B-1204) and Bole Sky's availability
// count, which the other browser tests read, so they run alone, after them (the `website-status` project in
// playwright.config.ts), and put the unit back to Available whatever happens.
// - Criterion 9: a Sales Manager reserves B-1204 in the CRM; the Properties grid, its map pin, the quick view and the
//   compare table, the property page, Home's carousel and the Projects list's count ("8 of 144") all show it at once;
//   releasing it (behind the confirmation dialog) makes them Available again. (The Properties map is the design's
//   illustrative one, whose pins this checks; the MapLibre map waits for the projects' coordinates and is not built.)
// - Expiry: past its expiry the reservation keeps the unit Reserved; the cron tells the manager (in the CRM and by
//   email); confirming the expiry makes the unit Available on the website.
// - CrmLead's "Reserve property" reserves through the same service; its "Release reservation…" opens the unit here
//   with the release dialog.
// - "Add unit" creates units in bulk (deleted again afterwards).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { and, desc, eq, like } from 'drizzle-orm';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { connect, databaseUrl, type Connection } from '../../scripts/lib/db';
import { loadEnv, ROOT } from '../../scripts/lib/env';
import type { Role } from '../../src/server/auth/permissions';
import * as t from '../../src/server/db/schema';
import { makeStaff, sessionCookie, type TestUser } from '../support/crm-auth';

const DAY = 86_400_000;
const LISTING = 'GS-P-0142';
const CODE = 'B-1204';

let conn: Connection;
test.beforeAll(() => {
  loadEnv();
  conn = connect(databaseUrl('dev'));
});
test.afterAll(async () => {
  await conn?.close();
});
test.describe.configure({ mode: 'serial' });

const tag = () => randomBytes(3).toString('hex');
const freshPhone = () => `0918 ${String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0')}`;
const randomIp = () => `198.51.100.${Math.floor(Math.random() * 250) + 1}`;
const unitRow = async () =>
  (
    await conn.db
      .select()
      .from(t.units)
      .where(and(eq(t.units.code, CODE), eq(t.units.projectId, 'bole')))
  )[0]!;

async function signedIn(browser: Browser, baseURL: string, role: Role): Promise<{ page: Page; user: TestUser }> {
  const user = await makeStaff(conn.db, role, { name: `Units${tag()} Tester` });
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
const settled = (page: Page) =>
  page.waitForFunction(() => !document.querySelector('main.content[aria-busy="true"]'), undefined, { timeout: 30_000 });
const seg = (page: Page, label: string) => page.locator('.seg[aria-label="Unit status"] button', { hasText: label });
const card = (page: Page) => page.locator('section[aria-labelledby="sel-h"]');

/** Puts B-1204 back to Available through the CRM's own API (a crashed run may have left it reserved). */
async function restore(page: Page) {
  const u = await unitRow();
  if (u.status === 'reserved') {
    const res = await page.request.post(`/api/crm/inventory/units/${u.id}/release`, {
      data: { reason: 'Browser test clean-up' },
    });
    expect(res.status()).toBe(200);
  } else if (u.status === 'sold') {
    const res = await page.request.post(`/api/crm/inventory/units/${u.id}/unsell`, {
      data: { reason: 'Browser test clean-up' },
    });
    expect(res.status()).toBe(200);
  }
  expect((await unitRow()).status).toBe('available');
}

/** A visitor's enquiry about GS-P-0142 (a lead to reserve the unit for). */
async function enquiry(page: Page, baseURL: string): Promise<string> {
  const res = await page.request.post('/api/leads', {
    headers: { Origin: baseURL, 'X-Real-IP': randomIp() },
    data: {
      form: 'request_info',
      locale: 'en',
      page: `/properties/${LISTING}`,
      fields: { name: `Unit Buyer ${tag()}`, phone: freshPhone() },
      context: { listingId: LISTING, unitType: '3 bed' },
      website: '',
    },
  });
  expect(res.status()).toBe(201);
  return ((await res.json()) as { reference: string }).reference;
}

/** Bole Sky's "Units left" on the Projects list ("9 of 144"). */
async function boleUnitsLeft(page: Page): Promise<string> {
  await page.goto('/projects?status=ready-to-move');
  const bole = page
    .locator('#results article.card')
    .filter({ has: page.getByRole('heading', { name: 'Bole Sky Residences' }) });
  return (await bole.locator('.pj-meta b').nth(1).textContent())!.trim();
}

/**
 * Every website surface that shows GS-P-0142's status says `status`, and Bole Sky shows `left` units left. A visitor of
 * their own each time (the compare tray is kept in the browser).
 */
async function websiteShows(browser: Browser, status: 'Available' | 'Reserved', left: string) {
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
  await context.setExtraHTTPHeaders({ 'X-Real-IP': randomIp() });
  const page = await context.newPage();
  // The Properties grid and the quick view.
  await page.goto('/properties');
  await hydrated(page, '#results .cimg-btn');
  const listing = page.locator('#results article.card').filter({ hasText: LISTING });
  await expect(listing.locator('.cimg > .st')).toHaveText(status);
  await listing.locator('.cimg-btn').click();
  const qv = page.getByRole('dialog', { name: '3 bed apartment at Bole Sky Residences' });
  await expect(qv.locator('.st').first()).toHaveText(status);
  // A reserved home offers the waitlist instead of a viewing.
  await expect(qv.locator('.seg2 button')).toHaveText(
    status === 'Reserved'
      ? ['Request info', 'Brochure', 'Waitlist']
      : ['Request info', 'Book viewing', 'Brochure', 'Payment plan'],
  );
  await page.keyboard.press('Escape');
  // The compare table.
  for (const id of [LISTING, 'GS-P-0143']) {
    await page.locator('#results article.card').filter({ hasText: id }).locator('.cmpk').click();
  }
  await page.getByRole('region', { name: 'Homes to compare' }).getByRole('button', { name: 'Compare now' }).click();
  const table = page.getByRole('dialog', { name: 'Compare homes' });
  await expect(table.locator('.trow').first().locator('.st').first()).toHaveText(status);
  await page.keyboard.press('Escape');
  // The map's pins (the design's illustrative map): a reserved home's pin is amber.
  await page.goto('/properties?view=map');
  const pin = page.locator('#results .ppin', { hasText: '21.4M' });
  if (status === 'Reserved') await expect(pin).toHaveClass(/\brs\b/);
  else await expect(pin).not.toHaveClass(/\brs\b/);
  // The property page.
  await page.goto(`/properties/${LISTING}`);
  await expect(page.locator('.gal-main .st').first()).toHaveText(status);
  // Home's carousel ("Available now": GS-P-0142 first).
  await page.goto('/');
  await expect(page.locator('#properties .hz-track > article.card').first().locator('.cimg > .st')).toHaveText(status);
  // The project's availability count.
  expect(await boleUnitsLeft(page)).toBe(left);
  await context.close();
}

/** Refreshes the website's cached pages through the CRM (a unit without a listing hidden and shown again). */
async function refreshWebsite(page: Page) {
  const [u] = await conn.db
    .select({ id: t.units.id })
    .from(t.units)
    .where(and(eq(t.units.projectId, 'summit'), eq(t.units.onWebsite, true)))
    .limit(1);
  for (const live of [false, true]) {
    const res = await page.request.post(`/api/crm/inventory/units/${u!.id}/website`, { data: { live } });
    expect(res.status()).toBe(200);
  }
}

test('“Add unit” checks the rows, then adds them all, Available, each in the audit trail', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const { page, user } = await signedIn(browser, baseURL!, 'sales_manager');
  const prefix = `E2E${tag().toUpperCase()}`;
  try {
    await page.goto('/admin/inventory');
    await hydrated(page, '.seg[aria-label="Unit status"] button');
    await page.getByRole('link', { name: 'Add unit' }).click();
    const box = page.locator('section[data-qa-extra="add-units"]');
    await hydrated(page, 'section[data-qa-extra="add-units"] .chipv');
    await box.getByLabel('Project').selectOption({ label: 'Summit Park Residences' });
    await box.getByLabel('Unit type').selectOption({ index: 0 });
    await box.getByLabel('From floor').fill('1');
    await box.getByLabel('To floor').fill('2');
    await box.getByLabel('Units per floor').fill('2');
    await box.getByLabel('Code pattern').fill(`${prefix}-{floor}{n}`);
    // "Add units" is never a dead button: before the rows are checked, it checks them and adds nothing yet.
    await box.getByRole('button', { name: 'Add units' }).click();
    await expect(box.getByRole('status')).toHaveText('4 units ready to add, all Available.');
    await expect(box.locator('tbody tr')).toHaveCount(4);
    await expect(box).toContainText('Nothing is added yet: look at the rows, then click “Add 4 units”.');
    expect(
      await conn.db
        .select()
        .from(t.units)
        .where(like(t.units.code, `${prefix}-%`)),
    ).toEqual([]);
    // "Check rows" does the same.
    await box.getByRole('button', { name: 'Check rows' }).click();
    await expect(box.getByRole('status')).toHaveText('4 units ready to add, all Available.');
    await box.getByRole('button', { name: 'Add 4 units' }).click();
    await expect(box.getByRole('status')).toHaveText('4 units added, all Available · recorded in the audit trail');
    const made = await conn.db
      .select()
      .from(t.units)
      .where(like(t.units.code, `${prefix}-%`));
    expect(made.map((m) => m.code).sort()).toEqual([
      `${prefix}-0101`,
      `${prefix}-0102`,
      `${prefix}-0201`,
      `${prefix}-0202`,
    ]);
    expect(made.every((m) => m.status === 'available' && m.projectId === 'summit')).toBe(true);
    const audits = await conn.db
      .select()
      .from(t.auditEvents)
      .where(and(eq(t.auditEvents.action, 'unit.created'), eq(t.auditEvents.userId, user.id)));
    expect(audits).toHaveLength(4);

    // The CSV: a row to fix keeps every row out.
    const type = await box.getByLabel('Unit type').inputValue();
    await box.getByRole('button', { name: 'CSV upload' }).click();
    await box
      .getByLabel('Or paste the rows')
      .fill(`project,code,unit_type\nsummit,${prefix}-0101,${type}\nsummit,${prefix}-0301,${type}`);
    await box.getByRole('button', { name: 'Check rows' }).click();
    await expect(box.getByRole('alert')).toHaveText(
      '1 of 2 rows need a fix: nothing is added until every row is right.',
    );
    await expect(box.locator('tbody tr').first()).toContainText(
      `Summit Park Residences already has a unit ${prefix}-0101.`,
    );
    // With a row to fix, "Add units" checks again and still adds nothing.
    await box.getByRole('button', { name: 'Add units' }).click();
    await expect(box.getByRole('alert')).toHaveText(
      '1 of 2 rows need a fix: nothing is added until every row is right.',
    );
    expect(
      await conn.db
        .select()
        .from(t.units)
        .where(like(t.units.code, `${prefix}-03%`)),
    ).toEqual([]);
  } finally {
    // The test's units go again (the other browser tests count Summit's units); the next status change refreshes the
    // website's cached pages.
    await conn.db.delete(t.units).where(like(t.units.code, `${prefix}-%`));
    await refreshWebsite(page);
  }
});

test('criterion 9: reserving GS-P-0142’s unit shows Reserved everywhere on the website; releasing it, Available', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(240_000);
  const { page } = await signedIn(browser, baseURL!, 'sales_manager');
  const site = await (await browser.newContext({ reducedMotion: 'reduce' })).newPage();
  await site.setExtraHTTPHeaders({ 'X-Real-IP': randomIp() });
  await restore(page);
  try {
    const before = await boleUnitsLeft(site);
    const [available, total] = before.split(' of ').map(Number) as [number, number];
    await websiteShows(browser, 'Available', before);
    const leadId = await enquiry(page, baseURL!);

    // In the CRM: B-1204 → Reserved, for the new lead.
    await page.goto(`/admin/inventory?unit=${CODE}`);
    await hydrated(page, '.seg[aria-label="Unit status"] button');
    await expect(page.locator('#sel-h')).toHaveText(`${CODE} · Bole Sky Residences`);
    await seg(page, 'Reserved').click();
    const dialog = page.getByRole('dialog', { name: 'Reserve unit' });
    await dialog.getByLabel('Lead').selectOption(leadId);
    await dialog.getByRole('textbox', { name: 'Notes' }).fill('Deposit TT-4410');
    await dialog.getByRole('button', { name: 'Confirm reservation' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(card(page).getByText(`Reserved for Unit Buyer`, { exact: false })).toContainText(leadId);
    await expect(seg(page, 'Reserved')).toHaveClass('rs on');
    await expect(page.locator('.sync')).toContainText('updated just now');
    await expect(page.locator('.audit .au').first()).toContainText('Available → Reserved');
    await settled(page);
    expect((await unitRow()).status).toBe('reserved');

    await websiteShows(browser, 'Reserved', `${available - 1} of ${total}`);

    // Release, behind the confirmation dialog.
    await page.reload();
    await hydrated(page, '.seg[aria-label="Unit status"] button');
    await seg(page, 'Available').click();
    const confirm = page.getByRole('alertdialog', { name: 'Confirm status change' });
    await expect(confirm.locator('strong')).toHaveText('Release this reservation?');
    await confirm.getByRole('button', { name: 'Keep as is' }).click();
    await expect(confirm).toHaveCount(0);
    expect((await unitRow()).status).toBe('reserved');
    await seg(page, 'Available').click();
    await confirm.getByRole('button', { name: 'Release reservation' }).click();
    await expect(seg(page, 'Available')).toHaveClass('av on');
    await expect(page.locator('.audit .au').first()).toContainText('Reserved → Available');
    await settled(page);
    expect((await unitRow()).status).toBe('available');
    const [lead] = await conn.db.select().from(t.leads).where(eq(t.leads.id, leadId));
    expect(lead!.stage).toBe('negotiation');

    await websiteShows(browser, 'Available', before);
  } finally {
    await restore(page);
  }
});

test('expiry: the unit stays Reserved and the manager is told; confirming the expiry makes it Available', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(180_000);
  const { page, user } = await signedIn(browser, baseURL!, 'sales_manager');
  const site = await (await browser.newContext({ reducedMotion: 'reduce' })).newPage();
  await restore(page);
  try {
    const leadId = await enquiry(page, baseURL!);
    const u = await unitRow();
    const today = new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
    const week = new Date(Date.now() + 7 * DAY + 3 * 3_600_000).toISOString().slice(0, 10);
    const reserved = await page.request.post(`/api/crm/inventory/units/${u.id}/reserve`, {
      data: { lead: leadId, startsOn: today, expiresOn: week, agent: `u:${user.id}` },
    });
    expect(reserved.status()).toBe(201);
    // Time passes: the reservation's expiry is behind us.
    const [r] = await conn.db
      .select()
      .from(t.reservations)
      .where(and(eq(t.reservations.unitId, u.id), eq(t.reservations.status, 'active')));
    await conn.db
      .update(t.reservations)
      .set({ startsAt: new Date(Date.now() - 8 * DAY), expiresAt: new Date(Date.now() - 3_600_000) })
      .where(eq(t.reservations.id, r!.id));

    const outbox = resolve(ROOT, process.env.MAIL_OUTBOX || join('storage', 'mail'));
    const mailsBefore = new Set(existsSync(outbox) ? readdirSync(outbox) : []);
    const cron = await page.request.post('/api/cron/reservation-expiry', {
      headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
    });
    expect(cron.status()).toBe(200);
    expect(((await cron.json()) as { reservations: string[] }).reservations).toContain(r!.id);
    const told = await conn.db
      .select()
      .from(t.notifications)
      .where(and(eq(t.notifications.userId, user.id), eq(t.notifications.kind, 'reservation.expired')))
      .orderBy(desc(t.notifications.id));
    expect(told[0]!.title).toContain(`${CODE} · `);
    const mails = readdirSync(outbox)
      .filter((f) => !mailsBefore.has(f))
      .map((f) => JSON.parse(readFileSync(join(outbox, f), 'utf8')) as { to: string; subject: string });
    expect(mails.some((m) => m.to === user.email && m.subject.includes(CODE))).toBe(true);
    // Told once: the next run has nothing new.
    const again = await page.request.post('/api/cron/reservation-expiry', {
      headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
    });
    expect(((await again.json()) as { reservations: string[] }).reservations).not.toContain(r!.id);

    // The website still shows Reserved; the CRM flags it.
    await site.goto(`/properties/${LISTING}`);
    await expect(site.locator('.gal-main .st').first()).toHaveText('Reserved');
    await page.goto(`/admin/inventory?unit=${CODE}`);
    await hydrated(page, '.seg[aria-label="Unit status"] button');
    await expect(card(page)).toContainText('Expired: awaiting decision');
    await card(page).getByRole('button', { name: 'Confirm expiry' }).click();
    const confirm = page.getByRole('alertdialog', { name: 'Confirm status change' });
    await expect(confirm.locator('strong')).toHaveText(`Confirm ${CODE}’s reservation has expired?`);
    await confirm.getByRole('button', { name: 'Confirm expiry' }).click();
    await expect(seg(page, 'Available')).toHaveClass('av on');
    await settled(page);
    expect((await unitRow()).status).toBe('available');
    const [closed] = await conn.db.select().from(t.reservations).where(eq(t.reservations.id, r!.id));
    expect(closed!.status).toBe('expired');

    await site.goto(`/properties/${LISTING}`);
    await expect(site.locator('.gal-main .st').first()).toHaveText('Available');
  } finally {
    await restore(page);
  }
});

test('the customer profile reserves its unit through Units & reservations, and releases it there', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const { page } = await signedIn(browser, baseURL!, 'sales_manager');
  await restore(page);
  try {
    const leadId = await enquiry(page, baseURL!);
    await page.goto(`/admin/leads/${leadId}`);
    await hydrated(page, '.steps button');
    await page.getByRole('button', { name: 'Reserve property' }).click();
    const dialog = page.getByRole('dialog', { name: 'Reserve property' });
    await expect(dialog.locator('strong')).toContainText(`Reserve ${CODE} for`);
    await expect(dialog.locator('[data-qa-extra="reserve-note"]')).toHaveCount(0);
    await dialog.getByRole('textbox', { name: 'Notes' }).fill('Deposit by bank transfer');
    await dialog.getByRole('button', { name: 'Confirm reservation' }).click();
    await expect(page.locator('section[aria-labelledby="rs-h"] .alert')).toContainText(`${CODE} reserved until`);
    expect((await unitRow()).status).toBe('reserved');
    const [lead] = await conn.db.select().from(t.leads).where(eq(t.leads.id, leadId));
    expect(lead!.stage).toBe('reserved');

    // "Release reservation…" opens the unit with the release dialog.
    await page.getByRole('link', { name: 'Release reservation…' }).click();
    await page.waitForURL((url) => url.pathname === '/admin/inventory' && url.search.includes('act=release'));
    await hydrated(page, '.seg[aria-label="Unit status"] button');
    const confirm = page.getByRole('alertdialog', { name: 'Confirm status change' });
    await confirm.getByRole('button', { name: 'Release reservation' }).click();
    await expect(seg(page, 'Available')).toHaveClass('av on');
    await settled(page);
    expect((await unitRow()).status).toBe('available');
  } finally {
    await restore(page);
  }
});
