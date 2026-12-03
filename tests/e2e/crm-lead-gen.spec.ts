// Lead capture & campaigns end to end (plan Phase 3 "CrmLeadGen"; docs/lead-attribution.md §4, §11): Marketing builds
// a link in the CRM and saves it as a short tracked link for a placement; a visitor opens /go/<code>, lands on the
// page with the link's UTM tags and sends a website form; the new lead carries the link's source, campaign and
// placement, in the database and in the customer profile, and the link's row counts the click and the lead.
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { connect, databaseUrl, type Connection } from '../../scripts/lib/db';
import { loadEnv } from '../../scripts/lib/env';
import * as t from '../../src/server/db/schema';
import { makeStaff, sessionCookie } from '../support/crm-auth';

let conn: Connection;
test.beforeAll(() => {
  loadEnv();
  conn = connect(databaseUrl('dev'));
});
test.afterAll(async () => {
  await conn?.close();
});

const tag = () => randomBytes(3).toString('hex');
const randomIp = () => `198.51.100.${Math.floor(Math.random() * 250) + 1}`;
const freshPhone = () => `0911 ${String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0')}`;

async function marketing(browser: Browser, baseURL: string): Promise<Page> {
  const user = await makeStaff(conn.db, 'marketing', { name: `LeadGen${tag()} Marketer` });
  const c = await sessionCookie(conn.db, user.id);
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
  await context.addCookies([{ name: c.name, value: c.value, url: baseURL }]);
  await context.setExtraHTTPHeaders({ 'X-Real-IP': randomIp() });
  return context.newPage();
}
const hydrated = (page: Page, selector: string) =>
  page.waitForFunction((s) => {
    const el = document.querySelector(s);
    return !!el && Object.keys(el).some((k) => k.startsWith('__reactProps'));
  }, selector);

test('a tracked link made in the CRM attributes the website lead it brings, and counts it', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(240_000);
  const code = `e2e-${tag()}`;
  const placement = `Instagram bio · E2E ${code}`;

  // Marketing: the builder → "Save to campaign".
  const crm = await marketing(browser, baseURL!);
  await crm.goto('/admin/lead-capture');
  await hydrated(crm, '.forms .pickbtn');
  const builder = crm.locator('section[aria-labelledby="ub-h"]');
  // The builder's fields by their label's first words (a select's label also holds its options' text).
  const field = (label: string) =>
    builder
      .locator('label.lbl')
      .filter({ hasText: new RegExp(`^${label}`) })
      .locator('select, input')
      .first();
  await field('Page').selectOption({ label: 'Properties' });
  await field('Source').selectOption('instagram');
  await field('Medium').selectOption('bio_link');
  await field('Campaign').fill('Sky Living');
  await field('Content').fill('E2E bio');
  await field('Placement').fill(placement);
  await field('Short code').fill(code);
  await expect(builder.locator('.link').first()).toContainText(
    '/properties?utm_source=instagram&utm_medium=bio_link&utm_campaign=sky_living_q4&utm_content=e2e_bio',
  );
  await builder.getByRole('button', { name: 'Save to campaign' }).click();
  await expect(builder.locator('[data-qa-extra="short-link"]')).toContainText(`/go/${code}`);
  await expect(crm.locator('[data-qa-extra="status"]')).toContainText('Saved · ');
  const [link] = await conn.db.select().from(t.campaignLinks).where(eq(t.campaignLinks.code, code));
  expect(link).toMatchObject({ placement, destination: '/properties', utmSource: 'instagram', utmMedium: 'bio_link' });
  // Its QR code downloads as an SVG.
  const qr = await crm.request.get(`/api/crm/links/${link!.id}/qr`);
  expect(qr.headers()['content-type']).toMatch(/^image\/svg\+xml/);

  // A visitor opens the short link and sends "Tell us your brief".
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
  await context.setExtraHTTPHeaders({ 'X-Real-IP': randomIp() });
  const site = await context.newPage();
  const beacon = site.waitForResponse((r) => r.url().endsWith('/api/t') && r.request().method() === 'POST', {
    timeout: 60_000,
  });
  await site.goto(`/go/${code}`);
  expect(new URL(site.url()).pathname).toBe('/properties');
  expect(Object.fromEntries(new URL(site.url()).searchParams)).toMatchObject({
    utm_source: 'instagram',
    utm_medium: 'bio_link',
    utm_campaign: 'sky_living_q4',
    utm_content: 'e2e_bio',
  });
  await site.waitForFunction(() => (window as unknown as { __gs?: { booted?: boolean } }).__gs?.booted === true);
  await site.mouse.move(8, 8);
  await site.mouse.move(16, 16);
  expect((await beacon).status()).toBe(204);
  await hydrated(site, '#request .btn-gold');
  const brief = site.locator('#request');
  const name = `LeadGen E2E ${code}`;
  await brief.getByLabel('Full name *').fill(name);
  await brief.getByLabel('WhatsApp *').fill(freshPhone());
  const response = site.waitForResponse((r) => r.url().endsWith('/api/leads') && r.request().method() === 'POST');
  await brief.getByRole('button', { name: 'Send my brief' }).click();
  const body = (await (await response).json()) as { ok: boolean; reference: string };
  expect(body.ok).toBe(true);
  await context.close();

  // The lead carries the link's source, campaign and placement…
  const [lead] = await conn.db.select().from(t.leads).where(eq(t.leads.id, body.reference));
  expect(lead).toMatchObject({
    name,
    source: 'instagram',
    campaign: 'sky_living_q4',
    sourceDetail: placement,
  });
  // …in the customer profile…
  await crm.goto(`/admin/leads/${body.reference}`);
  await expect(crm.locator('main')).toContainText(`/go/${code} · ${placement}`);
  await expect(crm.locator('main')).toContainText('sky_living_q4');

  // …and the link's row counts the click and the lead.
  await crm.goto(`/admin/lead-capture?q=${code}`);
  await hydrated(crm, '.forms .pickbtn, [data-qa-extra="no-forms"]');
  const row = crm.locator('section[aria-labelledby="tl-h"] tbody tr', { hasText: `/go/${code}` });
  await expect(row).toHaveCount(1);
  const cells = row.locator('td');
  await expect(cells.nth(4)).toHaveText('1'); // clicks
  await expect(cells.nth(5)).toHaveText('1'); // leads
  await crm.context().close();
});
