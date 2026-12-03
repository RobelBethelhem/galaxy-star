// Lead source attribution in the browser (docs/lead-attribution.md §11, website tests): the visit capture classifies
// each visit, sends its touchpoint and journey events with sendBeacon, links them to the lead a form creates, and
// /go/<code> tracked links count clicks and attribute the visit. Each test is a new browser (a new visitor); leads are
// checked in the dev database. Plus: no public page makes a request to another site.
import { and, eq, sql } from 'drizzle-orm';
import { expect, test, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';
import { connect, databaseUrl, type Connection } from '../../scripts/lib/db';
import { PUBLIC_PAGES } from '../../scripts/perf/pages';
import * as t from '../../src/server/db/schema';

let conn: Connection;
test.beforeAll(() => {
  conn = connect(databaseUrl('dev'));
});
test.afterAll(async () => {
  await conn?.close();
});

const DAY = 86_400_000;
const INSTAGRAM =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 302.0.0.23.114 (iPhone14,2; iOS 17_0; en_US; en; scale=3.00; 1170x2532; 521470935)';
const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const PHONE_VIEWPORT = { width: 390, height: 844 };

/** A new visitor: a fresh browser context, with its own documentation-range IP (the APIs' rate limits are per IP). */
async function visitor(browser: Browser, options: BrowserContextOptions = {}): Promise<Page> {
  const context = await browser.newContext({ reducedMotion: 'reduce', ...options });
  await context.setExtraHTTPHeaders({ 'X-Real-IP': `198.51.100.${Math.floor(Math.random() * 250) + 1}` });
  return context.newPage();
}

/** Resolves when the visit beacon (POST /api/t) has been answered. */
const beacon = (page: Page) =>
  page.waitForResponse((r) => r.url().endsWith('/api/t') && r.request().method() === 'POST', { timeout: 30_000 });

/** Goes to a page and waits for its visit capture to report the session. */
async function land(page: Page, path: string, referer?: string) {
  const sent = beacon(page);
  await page.goto(path, referer ? { referer } : undefined);
  // Like a visitor: the first pointer movement starts the capture (without one it starts 5 s after load).
  await page.waitForFunction(() => (window as unknown as { __gs?: { booted?: boolean } }).__gs?.booted === true);
  await page.mouse.move(8, 8);
  await page.mouse.move(16, 16);
  expect((await sent).status()).toBe(204);
}

const visitorId = (page: Page) => page.evaluate(() => localStorage.getItem('gs_vid'));
/** A fresh Ethiopian mobile number per lead, so the duplicate rule only matches where a test wants it to. */
const freshPhone = () => `0911 ${String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0')}`;

/** Properties → "Tell us your brief": returns the lead it created. */
async function sendBrief(page: Page, phone = freshPhone(), name = `Attribution E2E ${Date.now()}`) {
  if (!new URL(page.url()).pathname.endsWith('/properties')) await page.goto('/properties');
  await page.waitForFunction(() => {
    const el = document.querySelector('#request .btn-gold');
    return !!el && Object.keys(el).some((k) => k.startsWith('__reactProps'));
  });
  const brief = page.locator('#request');
  await brief.getByLabel('Full name *').fill(name);
  await brief.getByLabel('WhatsApp *').fill(phone);
  const response = page.waitForResponse((r) => r.url().endsWith('/api/leads') && r.request().method() === 'POST');
  await brief.getByRole('button', { name: 'Send my brief' }).click();
  const body = (await (await response).json()) as { ok: boolean; reference: string };
  expect(body.ok).toBe(true);
  const [lead] = await conn.db.select().from(t.leads).where(eq(t.leads.id, body.reference));
  return lead!;
}

const touchpointsOf = (vid: string) =>
  conn.db.select().from(t.touchpoints).where(eq(t.touchpoints.visitorId, vid)).orderBy(t.touchpoints.occurredAt);

async function clicks(code: string): Promise<number> {
  const [row] = await conn.db
    .select({ n: sql<number>`coalesce(sum(${t.linkClicksDaily.clicks}), 0)` })
    .from(t.linkClicksDaily)
    .innerJoin(t.campaignLinks, eq(t.campaignLinks.id, t.linkClicksDaily.linkId))
    .where(eq(t.campaignLinks.code, code));
  return Number(row?.n ?? 0);
}

test('an Instagram in-app visit with fbclid and no UTM → Instagram, organic social', async ({ browser }) => {
  const page = await visitor(browser, { userAgent: INSTAGRAM, viewport: PHONE_VIEWPORT, isMobile: true });
  await land(page, '/properties?fbclid=PAZXh0bgNhZW0CMTEAAaZ');
  const vid = (await visitorId(page))!;
  expect(vid).toMatch(/^[0-9a-f]{32}$/);
  // The first-party cookie holds the same ID (13 months), and nothing else about the person.
  const cookie = (await page.context().cookies()).find((c) => c.name === 'gs_vid');
  expect(cookie?.value).toBe(vid);
  expect(cookie!.expires * 1000 - Date.now()).toBeGreaterThan(390 * DAY);

  const lead = await sendBrief(page);
  expect(lead).toMatchObject({ source: 'instagram', channel: 'organic_social', visitorId: vid, device: 'mobile' });
  const [tp] = await touchpointsOf(vid);
  expect(tp).toMatchObject({ clickIdType: 'fbclid', inApp: 'instagram', leadId: lead.id });
});

test('without any interaction the capture reports the visit once the page has settled (5 s after load)', async ({
  browser,
}) => {
  const page = await visitor(browser);
  const sent = beacon(page);
  const start = Date.now();
  await page.goto('/about?utm_source=linkedin&utm_medium=organic_social');
  expect((await sent).status()).toBe(204);
  expect(Date.now() - start).toBeGreaterThan(4_500);
  const [tp] = await touchpointsOf((await visitorId(page))!);
  expect(tp).toMatchObject({
    source: 'linkedin',
    channel: 'organic_social',
    landingPage: expect.stringMatching(/^\/about\?/),
  });
});

test('a Facebook ad link (utm_medium=paid_social) → Facebook, paid social, its campaign, with the journey', async ({
  browser,
}) => {
  const page = await visitor(browser);
  await land(page, '/properties?utm_source=facebook&utm_medium=paid_social&utm_campaign=diaspora_q4&fbclid=IwAR0e2e');
  await page.waitForFunction(() => {
    const el = document.querySelector('#results .cmpk');
    return !!el && Object.keys(el).some((k) => k.startsWith('__reactProps'));
  });
  // Journey events from the page's own controls (no markup was added for them).
  const card = (id: string) => page.locator('#results article.card').filter({ hasText: id });
  await card('GS-P-0302').locator('.heart').click();
  for (const id of ['GS-P-0701', 'GS-P-0151']) await card(id).locator('.cmpk').click();
  await page.getByRole('region', { name: 'Homes to compare' }).getByRole('button', { name: 'Compare now' }).click();
  await expect(page.getByRole('dialog', { name: 'Compare homes' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Compare homes' })).toHaveCount(0);

  const lead = await sendBrief(page);
  expect(lead).toMatchObject({
    source: 'facebook',
    channel: 'paid_social',
    campaign: 'diaspora_q4',
    latestSource: 'facebook',
    latestChannel: 'paid_social',
    utmFirst: { source: 'facebook', medium: 'paid_social', campaign: 'diaspora_q4' },
    landingPage: expect.stringContaining('utm_campaign=diaspora_q4'),
  });
  expect(lead.journey).toMatchObject({ visits: 1 });
  const what = lead.journey!.events.map((e) => e.what);
  expect(what[0]).toBe('Clicked a Facebook ad · diaspora_q4');
  expect(what).toEqual(
    expect.arrayContaining([
      'Saved GS-P-0302',
      'Added GS-P-0701 to compare',
      'Added GS-P-0151 to compare',
      'Compared 2 homes side by side',
      'Submitted “Tell us your brief”',
    ]),
  );
  const events = await conn.db
    .select({ type: t.visitorEvents.type, leadId: t.visitorEvents.leadId })
    .from(t.visitorEvents)
    .where(eq(t.visitorEvents.visitorId, lead.visitorId!));
  expect(events.map((e) => e.type)).toEqual(
    expect.arrayContaining(['page_view', 'home_saved', 'home_compared', 'compare_opened']),
  );
  expect(events.every((e) => e.leadId === lead.id)).toBe(true);
});

test('a TikTok bio short link → TikTok, its campaign; the link’s click count rises by one', async ({ browser }) => {
  const before = await clicks('tiktok-bio');
  const page = await visitor(browser, { userAgent: IPHONE_SAFARI, viewport: PHONE_VIEWPORT, isMobile: true });
  await land(page, '/go/tiktok-bio');
  const url = new URL(page.url());
  expect(url.pathname).toBe('/projects/sarbet-heights');
  expect(Object.fromEntries(url.searchParams)).toEqual({
    utm_source: 'tiktok',
    utm_medium: 'bio_link',
    utm_campaign: 'sarbet_offplan',
    utm_content: 'tiktok_bio',
  });
  expect(await clicks('tiktok-bio')).toBe(before + 1);
  // The capture took the tracked-link cookie and cleared it.
  expect((await page.context().cookies()).some((c) => c.name === 'gs_go')).toBe(false);

  const lead = await sendBrief(page);
  const [link] = await conn.db.select().from(t.campaignLinks).where(eq(t.campaignLinks.code, 'tiktok-bio'));
  expect(lead).toMatchObject({
    source: 'tiktok',
    channel: 'organic_social',
    campaign: 'sarbet_offplan',
    sourceDetail: 'TikTok bio',
    landingPage: expect.stringMatching(/^\/projects\/sarbet-heights\?utm_source=tiktok/),
  });
  const [tp] = await touchpointsOf(lead.visitorId!);
  expect(tp).toMatchObject({ trackedLinkId: link!.id, leadId: lead.id });
});

test('a billboard QR scan → offline, QR, the billboard placement', async ({ browser }) => {
  const page = await visitor(browser, { userAgent: IPHONE_SAFARI, viewport: PHONE_VIEWPORT, isMobile: true });
  await land(page, '/go/billboard-bole');
  expect(new URL(page.url()).pathname).toBe('/projects/bole-sky-residences');
  const lead = await sendBrief(page);
  expect(lead).toMatchObject({ source: 'print_outdoor', channel: 'offline', sourceDetail: 'Billboard · [location]' });
  const [tp] = await touchpointsOf(lead.visitorId!);
  expect(tp).toMatchObject({ mediumRaw: 'qr', campaign: 'sky_living_q4' });
});

test('a Google visit, then a direct return 3 days later with an enquiry → original Google, latest direct, 2 visits', async ({
  browser,
}) => {
  const page = await visitor(browser);
  // The first visit happens 3 days ago (the page's clock), from a Google search.
  await page.clock.install({ time: new Date(Date.now() - 3 * DAY) });
  await land(page, '/properties', 'https://www.google.com/');
  const vid = (await visitorId(page))!;
  const [first] = await touchpointsOf(vid);
  expect(first).toMatchObject({ source: 'google', channel: 'organic_search', referrerHost: 'google.com' });
  expect(Date.now() - first!.occurredAt.getTime()).toBeGreaterThan(3 * DAY - 3_600_000);

  // Today: typed in directly (no referrer, no tags).
  await page.clock.setSystemTime(new Date());
  await land(page, '/properties');
  const lead = await sendBrief(page);
  const tps = await touchpointsOf(vid);
  expect(tps.map((r) => [r.source, r.channel])).toEqual([
    ['google', 'organic_search'],
    ['website', 'direct'],
  ]);
  expect(lead).toMatchObject({
    source: 'google',
    channel: 'organic_search',
    latestSource: 'website',
    latestChannel: 'direct',
    firstTouchpointId: tps[0]!.id,
    conversionTouchpointId: tps[1]!.id,
    referrer: 'https://www.google.com/',
  });
  expect(lead.journey).toMatchObject({ visits: 2 });
  expect(lead.journey!.events.filter((e) => e.kind === 'in').map((e) => e.what)).toEqual([
    'Found us on Google',
    'Came back directly',
  ]);
});

test('the same phone enquires again from LinkedIn → the original source is unchanged, a LinkedIn touchpoint is added', async ({
  browser,
}) => {
  const phone = freshPhone();
  const first = await visitor(browser);
  await land(first, '/properties?utm_source=google&utm_medium=cpc&utm_campaign=office_kazanchis');
  const a = await sendBrief(first, phone, 'Returning E2E');
  expect(a).toMatchObject({
    source: 'google',
    channel: 'paid_search',
    campaign: 'office_kazanchis',
    duplicateOf: null,
  });

  // Another device, from a LinkedIn post.
  const second = await visitor(browser, { userAgent: IPHONE_SAFARI, viewport: PHONE_VIEWPORT, isMobile: true });
  await land(second, '/properties', 'https://www.linkedin.com/');
  const b = await sendBrief(second, phone, 'Returning E2E');
  expect(b).toMatchObject({
    duplicateOf: a.id,
    source: 'google',
    channel: 'paid_search',
    campaign: 'office_kazanchis',
    latestSource: 'linkedin',
    latestChannel: 'organic_social',
  });
  const [aAfter] = await conn.db.select().from(t.leads).where(eq(t.leads.id, a.id));
  expect(aAfter).toMatchObject({ source: 'google', channel: 'paid_search', latestSource: 'linkedin' });
  const linkedin = await conn.db
    .select()
    .from(t.touchpoints)
    .where(and(eq(t.touchpoints.leadId, b.id), eq(t.touchpoints.source, 'linkedin')));
  expect(linkedin).toHaveLength(1);
});

test('no public page makes a request to another site', async ({ browser, baseURL }) => {
  test.setTimeout(300_000);
  const page = await visitor(browser);
  const foreign: string[] = [];
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (!['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol)) return; // data:, blob:
    if (url.host !== new URL(page.url() === 'about:blank' ? baseURL! : page.url()).host) {
      foreign.push(`${page.url()} → ${r.url()}`);
    }
  });
  for (const path of PUBLIC_PAGES) {
    await land(page, path);
    await page.mouse.wheel(0, 4000);
    await page.waitForLoadState('networkidle');
  }
  expect(foreign).toEqual([]);
});
