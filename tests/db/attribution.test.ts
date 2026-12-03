// Lead source attribution against the test database (docs/lead-attribution.md §3, §4, §8, §11): the visit beacon,
// tracked links, linking a visitor's touchpoints and events to the lead, the returning person, merge-ready history,
// the seeded campaigns and links, and retention. Rebuilds DATABASE_URL_TEST (drop, migrate, seed) before it starts.
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, databaseUrl, dropEverything, runMigrations, type Connection } from '../../scripts/lib/db';
import { CAMPAIGNS, TRACKED_LINKS } from '../../scripts/seed-mappings';
import { seed } from '../../scripts/seed';
import type { EventPayload, TouchPayload, VisitPayload } from '../../src/lib/attribution/events';
import { CLASSIFIER_VERSION } from '../../src/lib/attribution/classify';
import { handleGo } from '../../src/server/attribution/go';
import { handleTrackRequest } from '../../src/server/attribution/http';
import { earliestTouchpoint } from '../../src/server/attribution/lead';
import { runCleanup } from '../../src/server/attribution/retention';
import { cronAuthorized } from '../../src/server/cron/auth';
import * as t from '../../src/server/db/schema';
import { intake } from '../../src/server/leads/intake';

const DAY = 86_400_000;
const CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const INSTAGRAM =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 302.0.0.23.114 (iPhone14,2; iOS 17_0; en_US; en; scale=3.00; 1170x2532; 521470935)';
const LIGHTHOUSE =
  'Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Mobile Safari/537.36 Chrome-Lighthouse';

let conn: Connection;
beforeAll(async () => {
  conn = connect(databaseUrl('test'));
  await dropEverything(conn);
  await runMigrations(conn);
  await seed(conn);
});
afterAll(async () => {
  await conn?.close();
});

const hex = () => randomBytes(16).toString('hex');
let ipCounter = 0;
const freshIp = () => `10.9.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;
let phoneCounter = 0;
/** A fresh Ethiopian mobile number per lead, so the duplicate rule only matches where a test wants it to. */
const freshPhone = () => `0911 ${String(400_000 + ++phoneCounter).padStart(6, '0')}`;

const touch = (lp: string, at: number, extra: Partial<TouchPayload> = {}): TouchPayload => ({
  s: hex(),
  at,
  lp,
  ...extra,
});
const event = (t: EventPayload['t'], p: string, at: number, extra: Partial<EventPayload> = {}): EventPayload => ({
  t,
  at,
  p,
  ...extra,
});

function beacon(body: unknown, headers: Record<string, string> = {}) {
  return handleTrackRequest(
    conn.db,
    new Request('http://localhost:3000/api/t', {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
      headers: {
        origin: 'http://localhost:3000',
        'content-type': 'text/plain;charset=UTF-8',
        'user-agent': CHROME,
        'x-real-ip': freshIp(),
        ...headers,
      },
    }),
  );
}

async function submitLead(form: string, body: Record<string, unknown>, userAgent = CHROME, now = new Date()) {
  const res = await intake(
    conn.db,
    { form, locale: 'en', page: '/', ...body },
    { ip: freshIp(), userAgent, siteHosts: ['localhost:3000'], now },
  );
  expect(res.body, JSON.stringify(res.body)).toMatchObject({ ok: true });
  const id = (res.body as { reference: string }).reference;
  const [lead] = await conn.db.select().from(t.leads).where(eq(t.leads.id, id));
  return lead!;
}

const touchpointsOf = (visitorId: string) =>
  conn.db
    .select()
    .from(t.touchpoints)
    .where(eq(t.touchpoints.visitorId, visitorId))
    .orderBy(asc(t.touchpoints.occurredAt));

describe('POST /api/t (the visit beacon)', () => {
  it('stores the visitor, a classified touchpoint per session and the journey events', async () => {
    const v = hex();
    const now = Date.now();
    const tp = touch('/properties?utm_source=instagram&utm_medium=paid_social&utm_campaign=Sky%20Living%20Q4', now, {
      ref: 'https://l.instagram.com/',
    });
    const res = await beacon({
      v,
      tp: [tp],
      ev: [
        event('page_view', '/properties/GS-P-0142', now + 1000),
        event('filter_applied', '/properties', now + 2000, { d: { q: 'type=villa&area=cmc' } }),
        event('home_saved', '/properties', now + 3000, { l: 'gs-p-0142' }),
        event('quick_view_opened', '/properties', now + 4000, { l: 'GS-P-0142' }),
        event('home_compared', '/properties', now + 5000, { l: 'GS-P-NOPE' }),
        event('page_view', '/am/projects/sarbet-heights', now + 6000),
        event('page_view', '/insights/addis-ababa-homes-market-q3-2026-review', now + 7000),
      ],
    });
    expect(res.status).toBe(204);
    expect(res.headers.get('cache-control')).toBe('no-store');

    const [visitor] = await conn.db.select().from(t.visitors).where(eq(t.visitors.id, v));
    expect(visitor).toMatchObject({ id: v, leadId: null });
    const [row] = await touchpointsOf(v);
    expect(row).toMatchObject({
      sessionId: tp.s,
      source: 'instagram',
      channel: 'paid_social',
      // The campaign registry spells it: "Sky Living Q4" → sky_living_q4 (CrmLeadGen's sample campaign).
      campaign: 'sky_living_q4',
      mediumRaw: 'paid_social',
      utmRaw: { source: 'instagram', medium: 'paid_social', campaign: 'Sky Living Q4' },
      referrerHost: 'l.instagram.com',
      landingPage: tp.lp,
      device: 'desktop',
      leadId: null,
      classifierVersion: CLASSIFIER_VERSION,
    });
    const events = await conn.db
      .select()
      .from(t.visitorEvents)
      .where(eq(t.visitorEvents.visitorId, v))
      .orderBy(asc(t.visitorEvents.occurredAt));
    expect(events.map((e) => [e.type, e.listingId, e.projectId, e.articleId])).toEqual([
      ['page_view', 'GS-P-0142', null, null],
      ['filter_applied', null, null, null],
      ['home_saved', 'GS-P-0142', null, null],
      ['quick_view_opened', 'GS-P-0142', null, null],
      ['home_compared', null, null, null], // an unknown listing is not stored as one
      ['page_view', null, 'sarbet', null],
      ['page_view', null, null, expect.any(String)],
    ]);
    expect(events[1]!.data).toEqual({ q: 'type=villa&area=cmc' });
  });

  it('adds the events to the daily totals per listing, project and article', async () => {
    const day = new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
    const stats = async () =>
      (
        await conn.db
          .select()
          .from(t.contentStatsDaily)
          .where(
            and(
              eq(t.contentStatsDaily.entityType, 'listing'),
              eq(t.contentStatsDaily.entityId, 'GS-P-0151'),
              eq(t.contentStatsDaily.day, day),
            ),
          )
      )[0] ?? { views: 0, saves: 0, compares: 0, ctaClicks: 0 };
    const before = await stats();
    const now = Date.now();
    await beacon({
      v: hex(),
      ev: [
        event('page_view', '/properties/GS-P-0151', now),
        event('home_saved', '/properties', now, { l: 'GS-P-0151' }),
        event('home_compared', '/properties', now, { l: 'GS-P-0151' }),
        event('whatsapp_click', '/properties/GS-P-0151', now),
      ],
    });
    const after = await stats();
    expect(after.views - before.views).toBe(1);
    expect(after.saves - before.saves).toBe(1);
    expect(after.compares - before.compares).toBe(1);
    expect(after.ctaClicks - before.ctaClicks).toBe(1);
  });

  it('stores a session once, whichever request reports it first', async () => {
    const v = hex();
    const tp = touch('/?gclid=abc', Date.now());
    await beacon({ v, tp: [tp] });
    await beacon({ v, tp: [tp] });
    const rows = await touchpointsOf(v);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source: 'google', channel: 'paid_search', clickIdType: 'gclid', clickId: 'abc' });
  });

  it('classifies the in-app browser from the request (Instagram + fbclid, no UTM → organic social)', async () => {
    const v = hex();
    await beacon({ v, tp: [touch('/?fbclid=PAZXh0bgNhZW0', Date.now())] }, { 'user-agent': INSTAGRAM });
    expect((await touchpointsOf(v))[0]).toMatchObject({
      source: 'instagram',
      channel: 'organic_social',
      inApp: 'instagram',
      device: 'mobile',
    });
  });

  it('drops bots, Lighthouse and prefetches, and refuses bad requests', async () => {
    const before = await conn.db.$count(t.visitors);
    const body = { v: hex(), tp: [touch('/', Date.now())] };
    expect((await beacon(body, { 'user-agent': LIGHTHOUSE })).status).toBe(204);
    expect((await beacon(body, { 'user-agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' })).status).toBe(204);
    expect((await beacon(body, { purpose: 'prefetch' })).status).toBe(204);
    expect((await beacon(body, { 'sec-purpose': 'prefetch;prerender' })).status).toBe(204);
    expect((await beacon(body, { 'user-agent': '' })).status).toBe(204);
    expect(await conn.db.$count(t.visitors)).toBe(before);

    expect((await beacon(body, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await beacon('{nope')).status).toBe(400);
    expect((await beacon({ v: 'not-hex', tp: [] })).status).toBe(400);
    expect((await beacon({ v: hex(), ev: [{ t: 'made_up', at: 1, p: '/' }] })).status).toBe(400);
    expect((await beacon({ v: hex(), ev: Array.from({ length: 51 }, () => event('page_view', '/', 1)) })).status).toBe(
      400,
    );
    expect((await beacon('x'.repeat(17 * 1024))).status).toBe(413);
    expect(await conn.db.$count(t.visitors)).toBe(before);
  });

  it('never stores an IP address with visitors, touchpoints or events', async () => {
    const [rows] = (await conn.db.execute(
      sql`select table_name as t, column_name as c from information_schema.columns
          where table_schema = database() and table_name in ('visitors', 'touchpoints', 'visitor_events', 'leads')`,
    )) as unknown as [{ t: string; c: string }[]];
    expect(rows.length).toBeGreaterThan(30);
    expect(rows.filter((r) => /(^|_)ip($|_)|address/i.test(r.c))).toEqual([]);
  });
});

describe('/go/<code> (tracked links)', () => {
  const go = (
    code: string,
    init: RequestInit & { headers?: Record<string, string> } = {},
    locale: 'en' | 'am' = 'en',
  ) =>
    handleGo(
      conn.db,
      new Request(`http://localhost:3000${locale === 'am' ? '/am' : ''}/go/${code}`, {
        ...init,
        headers: { 'user-agent': CHROME, 'x-real-ip': freshIp(), ...init.headers },
      }),
      code,
      locale,
    );
  const clicks = async (code: string) => {
    const [link] = await conn.db.select().from(t.campaignLinks).where(eq(t.campaignLinks.code, code));
    const rows = await conn.db.select().from(t.linkClicksDaily).where(eq(t.linkClicksDaily.linkId, link!.id));
    return rows.reduce((n, r) => n + r.clicks, 0);
  };

  it('redirects to the destination with the UTM tags, sets the tracked-link cookie and counts the click', async () => {
    const before = await clicks('tiktok-bio');
    const res = await go('tiktok-bio');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(
      '/projects/sarbet-heights?utm_source=tiktok&utm_medium=bio_link&utm_campaign=sarbet_offplan&utm_content=tiktok_bio',
    );
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('set-cookie')).toMatch(/^gs_go=tiktok-bio; Path=\/; Max-Age=600; SameSite=Lax$/);
    expect(await clicks('tiktok-bio')).toBe(before + 1);
  });

  it('opens the Amharic page under /am/go/, and accepts the code in any case', async () => {
    const res = await go('BILLBOARD-BOLE', {}, 'am');
    expect(res.headers.get('location')).toMatch(
      /^\/am\/projects\/bole-sky-residences\?utm_source=print_outdoor&utm_medium=qr/,
    );
  });

  it('does not count bots, link previews, prefetches or HEAD requests', async () => {
    const before = await clicks('ig-bio');
    for (const headers of <Record<string, string>[]>[
      { 'user-agent': 'facebookexternalhit/1.1' },
      { 'user-agent': 'WhatsApp/2.23.20.0 A' },
      { 'user-agent': 'TelegramBot (like TwitterBot)' },
      { purpose: 'prefetch' },
    ]) {
      expect((await go('ig-bio', { headers })).status).toBe(302);
    }
    expect((await go('ig-bio', { method: 'HEAD' })).status).toBe(302);
    expect(await clicks('ig-bio')).toBe(before);
  });

  it('sends unknown codes home without attribution; archived links keep working', async () => {
    for (const code of ['no-such-link', '..%2Fadmin', '%E0%A4%A', 'x'.repeat(60)]) {
      const res = await go(code);
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('/');
      expect(res.headers.get('set-cookie')).toBeNull();
    }
    expect((await go('nope', {}, 'am')).headers.get('location')).toBe('/am');
    await conn.db
      .update(t.campaignLinks)
      .set({ archivedAt: new Date() })
      .where(eq(t.campaignLinks.code, 'brochure-sarbet'));
    const archived = await go('brochure-sarbet');
    expect(archived.headers.get('location')).toMatch(/^\/projects\/sarbet-heights\?utm_source=print_outdoor/);
    expect(archived.headers.get('set-cookie')).toMatch(/^gs_go=brochure-sarbet;/);
  });

  it('classifies the session as the tracked link: offline, QR, the placement (billboard)', async () => {
    const v = hex();
    const res = await go('billboard-bole');
    const lp = res.headers.get('location')!;
    await beacon({ v, tp: [touch(lp, Date.now(), { go: 'billboard-bole' })] });
    const [link] = await conn.db.select().from(t.campaignLinks).where(eq(t.campaignLinks.code, 'billboard-bole'));
    expect((await touchpointsOf(v))[0]).toMatchObject({
      source: 'print_outdoor',
      channel: 'offline',
      mediumRaw: 'qr',
      campaign: 'sky_living_q4',
      sourceDetail: 'Billboard · [location]',
      trackedLinkId: link!.id,
    });
  });
});

describe('the lead intake links the visit (§3.4)', () => {
  it('Google, then a direct return 3 days later with an enquiry: original Google, latest direct, 2 visits', async () => {
    const now = Date.now();
    const v = hex();
    const google = touch('/properties', now - 3 * DAY, { ref: 'https://www.google.com/' });
    // The first visit's beacon arrived back then; the second visit's touchpoint travels with the form.
    await beacon({
      v,
      tp: [google],
      ev: [
        event('page_view', '/properties', now - 3 * DAY + 1000),
        event('filter_applied', '/properties', now - 3 * DAY + 2000, { d: { q: 'type=villa' } }),
        event('page_view', '/properties/GS-P-0142', now - 3 * DAY + 3000),
      ],
    });
    const back = touch('/properties/GS-P-0142', now - 60_000);
    const visitor: VisitPayload = {
      v,
      tp: [google, back],
      ev: [
        event('page_view', '/properties/GS-P-0142', now - 60_000),
        event('home_saved', '/properties/GS-P-0142', now - 30_000, { l: 'GS-P-0142' }),
      ],
      cur: back.s,
    };
    const lead = await submitLead('request_info', {
      page: '/properties/GS-P-0142',
      fields: { name: 'Returning visitor', phone: freshPhone() },
      context: { listingId: 'GS-P-0142' },
      visitor,
    });
    const tps = await touchpointsOf(v);
    expect(tps).toHaveLength(2);
    expect(lead).toMatchObject({
      source: 'google',
      channel: 'organic_search',
      latestSource: 'website',
      latestChannel: 'direct',
      visitorId: v,
      firstTouchpointId: tps[0]!.id,
      conversionTouchpointId: tps[1]!.id,
      utmFirst: null,
      landingPage: '/properties',
      referrer: 'https://www.google.com/',
    });
    expect(lead.journey).toMatchObject({ visits: 2, pages: 3 });
    expect(lead.journey!.events.map((e) => [e.kind, e.what])).toEqual([
      ['in', 'Found us on Google'],
      ['f', 'Filtered Properties: type villa'],
      ['f', 'Viewed GS-P-0142'],
      ['in', 'Came back directly'],
      ['f', 'Viewed GS-P-0142'],
      ['s', 'Saved GS-P-0142'],
      ['ok', 'Submitted “Request info”'],
    ]);
    expect(lead.journey!.events.at(-1)!.where).toBe('Property page');
    // Everything before the enquiry now belongs to the lead.
    expect(tps.every((r) => r.leadId === lead.id)).toBe(true);
    const events = await conn.db.select().from(t.visitorEvents).where(eq(t.visitorEvents.visitorId, v));
    expect(events).toHaveLength(5);
    expect(events.every((e) => e.leadId === lead.id)).toBe(true);
    const [visitorRow] = await conn.db.select().from(t.visitors).where(eq(t.visitors.id, v));
    expect(visitorRow!.leadId).toBe(lead.id);
  });

  it('an Instagram in-app visit with fbclid and no UTM → Instagram, organic social', async () => {
    const v = hex();
    const tp = touch('/?fbclid=PAZXh0bgNhZW0', Date.now() - 5_000);
    const lead = await submitLead(
      'brief',
      { fields: { name: 'IG visitor', phone: freshPhone() }, visitor: { v, tp: [tp], cur: tp.s } },
      INSTAGRAM,
    );
    expect(lead).toMatchObject({
      source: 'instagram',
      channel: 'organic_social',
      latestSource: 'instagram',
      device: 'mobile',
    });
  });

  it('a Facebook ad link with utm_medium=paid_social → Facebook, paid social, its campaign', async () => {
    const v = hex();
    const tp = touch(
      '/diaspora?utm_source=facebook&utm_medium=paid_social&utm_campaign=diaspora_q4&fbclid=IwAR0',
      Date.now(),
    );
    const lead = await submitLead('brief', {
      fields: { name: 'FB visitor', phone: freshPhone() },
      visitor: { v, tp: [tp], cur: tp.s },
    });
    expect(lead).toMatchObject({
      source: 'facebook',
      channel: 'paid_social',
      campaign: 'diaspora_q4',
      latestCampaign: 'diaspora_q4',
      utmFirst: { source: 'facebook', medium: 'paid_social', campaign: 'diaspora_q4' },
    });
  });

  it('the same phone again from LinkedIn: the original source stays, a LinkedIn touchpoint is added', async () => {
    const phone = freshPhone();
    const first = touch(
      '/projects/sarbet-heights?utm_source=tiktok&utm_medium=bio_link&utm_campaign=sarbet_offplan',
      Date.now() - 2 * DAY,
    );
    const firstVisitor = hex();
    const a = await submitLead('register_interest', {
      fields: { name: 'Same person', phone },
      context: { projectId: 'sarbet' },
      visitor: { v: firstVisitor, tp: [first], cur: first.s },
    });
    expect(a).toMatchObject({
      source: 'tiktok',
      channel: 'organic_social',
      campaign: 'sarbet_offplan',
      duplicateOf: null,
    });

    // Days later, on another device, from a LinkedIn post.
    const secondVisitor = hex();
    const li = touch('/projects/sarbet-heights', Date.now() - 10_000, { ref: 'https://www.linkedin.com/' });
    const b = await submitLead('site_visit', {
      fields: {
        name: 'Same person',
        phone,
        date: new Date(Date.now() + 3 * DAY + 3 * 3_600_000).toISOString().slice(0, 10),
      },
      context: { projectId: 'sarbet' },
      visitor: { v: secondVisitor, tp: [li], cur: li.s },
    });
    expect(b).toMatchObject({
      duplicateOf: a.id,
      source: 'tiktok',
      channel: 'organic_social',
      campaign: 'sarbet_offplan',
      firstTouchpointId: a.firstTouchpointId,
      latestSource: 'linkedin',
      latestChannel: 'organic_social',
    });
    const [aAfter] = await conn.db.select().from(t.leads).where(eq(t.leads.id, a.id));
    expect(aAfter).toMatchObject({ source: 'tiktok', channel: 'organic_social', latestSource: 'linkedin' });
    const [liRow] = await touchpointsOf(secondVisitor);
    expect(liRow).toMatchObject({ source: 'linkedin', channel: 'organic_social', leadId: b.id });
    // The new device belongs to the person's original lead.
    const [v2] = await conn.db.select().from(t.visitors).where(eq(t.visitors.id, secondVisitor));
    expect(v2!.leadId).toBe(a.id);

    // Merge-ready: the person's touchpoints across both leads, the earliest of which is the original source.
    const all = await conn.db
      .select()
      .from(t.touchpoints)
      .where(inArray(t.touchpoints.leadId, [a.id, b.id]));
    expect(all.map((r) => r.source).sort()).toEqual(['linkedin', 'tiktok']);
    expect(earliestTouchpoint(all)).toMatchObject({ id: a.firstTouchpointId, source: 'tiktok' });
    expect(all.every((r) => r.visitorId && r.classifierVersion === CLASSIFIER_VERSION && r.landingPage)).toBe(true);
  });

  it('a TikTok bio short link through to a lead: TikTok, its campaign, the placement', async () => {
    const res = await handleGo(
      conn.db,
      new Request('http://localhost:3000/go/tiktok-bio', { headers: { 'user-agent': CHROME, 'x-real-ip': freshIp() } }),
      'tiktok-bio',
      'en',
    );
    const v = hex();
    const tp = touch(res.headers.get('location')!, Date.now(), { go: 'tiktok-bio' });
    const lead = await submitLead('brief', {
      fields: { name: 'TikTok visitor', phone: freshPhone() },
      visitor: { v, tp: [tp], cur: tp.s },
    });
    expect(lead).toMatchObject({
      source: 'tiktok',
      channel: 'organic_social',
      campaign: 'sarbet_offplan',
      sourceDetail: 'TikTok bio',
    });
  });

  it('without a visitor (the capture never loaded, an old tab) the form’s own context is classified', async () => {
    const oldTab = await submitLead('brief', {
      page: '/properties?utm_source=ig&utm_medium=paid_social&utm_campaign=bole-sky-oct',
      fields: { name: 'Old tab', phone: freshPhone() },
      attribution: { referrer: 'https://l.instagram.com/' },
    });
    // The page it was sent from carries the ad's tags; the Instagram referrer belongs to the same visit.
    expect(oldTab).toMatchObject({
      visitorId: null,
      firstTouchpointId: null,
      source: 'instagram',
      channel: 'paid_social',
      campaign: 'bole-sky-oct',
      latestSource: 'instagram',
      latestChannel: 'paid_social',
      latestCampaign: 'bole-sky-oct',
      journey: null,
    });
    // The timeline names the page without its tags (the profile's "Source & attribution" shows them); the address is kept.
    const [created] = await conn.db
      .select()
      .from(t.leadActivities)
      .where(and(eq(t.leadActivities.leadId, oldTab.id), eq(t.leadActivities.kind, 'created')));
    expect(created!.body).toBe('Submitted “Tell us your brief” on /properties');
    expect(created!.meta).toMatchObject({
      page: '/properties?utm_source=ig&utm_medium=paid_social&utm_campaign=bole-sky-oct',
    });
    const bare = await submitLead('brief', { fields: { name: 'No JS', phone: freshPhone() } });
    expect(bare).toMatchObject({
      source: 'website',
      channel: 'direct',
      latestSource: 'website',
      latestChannel: 'direct',
    });
  });

  it('an invalid visitor part is dropped, never fatal', async () => {
    const lead = await submitLead('brief', {
      fields: { name: 'Broken capture', phone: freshPhone() },
      visitor: { v: 'nope', tp: 'x' },
    });
    expect(lead).toMatchObject({ visitorId: null, source: 'website' });
  });
});

describe('seeded campaigns and tracked links (CrmLeadGen samples)', () => {
  it('loads the registry and one sample link per placement', async () => {
    const campaigns = await conn.db.select().from(t.campaigns).orderBy(asc(t.campaigns.id));
    expect(campaigns.map((c) => [c.name, c.utmCampaign, c.channelLabel, c.status])).toEqual(
      CAMPAIGNS.map((c) => [c.name, c.utmCampaign, c.channelLabel, c.status]),
    );
    const links = await conn.db.select().from(t.campaignLinks);
    expect(links.map((l) => l.code).sort()).toEqual(TRACKED_LINKS.map((l) => l.code).sort());
    for (const l of links) {
      expect(l.destination).toMatch(/^\/(?!\/)/);
      expect(l.url).toBe(
        `${l.destination}?utm_source=${l.utmSource}&utm_medium=${l.utmMedium}&utm_campaign=${campaigns.find((c) => c.id === l.campaignId)!.utmCampaign}&utm_content=${l.utmContent}`,
      );
    }
  });

  it('backfills the sample leads’ channel, original and latest source through the classifier', async () => {
    const rows = await conn.db
      .select({
        id: t.leads.id,
        source: t.leads.source,
        channel: t.leads.channel,
        campaign: t.leads.campaign,
        latest: t.leads.latestChannel,
        journey: t.leads.journey,
      })
      .from(t.leads)
      .where(inArray(t.leads.id, ['GS-000131', 'GS-000132', 'GS-000126', 'GS-000134', 'GS-000122', 'GS-000101']));
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(byId['GS-000131']).toMatchObject({
      source: 'instagram',
      channel: 'paid_social',
      campaign: 'bole-sky-oct',
      latest: 'paid_social',
    });
    expect(byId['GS-000131']!.journey).toMatchObject({ visits: 3, pages: 14 });
    expect(byId['GS-000131']!.journey!.events[0]).toEqual({
      what: 'Landed from an Instagram ad',
      where: 'Home · 2 days ago',
      kind: 'in',
    });
    expect(byId['GS-000132']).toMatchObject({ source: 'google', channel: 'paid_search', campaign: 'summit-launch' });
    expect(byId['GS-000126']).toMatchObject({ source: 'whatsapp', channel: 'messaging' });
    expect(byId['GS-000134']).toMatchObject({ source: 'website', channel: 'direct', campaign: null });
    expect(byId['GS-000122']).toMatchObject({ source: 'youtube', channel: 'paid_social', campaign: 'diaspora-uk' });
    expect(byId['GS-000101']).toMatchObject({ source: 'other', channel: 'other', latest: null });
  });
});

describe('retention (POST /api/cron/cleanup)', () => {
  it('deletes ended rate-limit windows, old events and old anonymous visits; keeps what belongs to a lead', async () => {
    const now = new Date();
    const old = new Date(now.getTime() - 400 * DAY);
    await conn.db.insert(t.rateLimits).values([
      { key: 'test:ended', count: 1, resetAt: new Date(now.getTime() - 1000) },
      { key: 'test:open', count: 1, resetAt: new Date(now.getTime() + 60_000) },
    ]);
    const anon = hex();
    const known = hex();
    await conn.db.insert(t.visitors).values([
      { id: anon, firstSeenAt: old, lastSeenAt: old },
      { id: known, firstSeenAt: old, lastSeenAt: old },
    ]);
    const [someLead] = await conn.db.select({ id: t.leads.id }).from(t.leads).limit(1);
    await conn.db.update(t.visitors).set({ leadId: someLead!.id }).where(eq(t.visitors.id, known));
    const tpRow = (visitorId: string, leadId: string | null) => ({
      visitorId,
      sessionId: hex(),
      leadId,
      occurredAt: old,
      source: 'google' as const,
      channel: 'organic_search' as const,
      classifierVersion: 1,
    });
    await conn.db.insert(t.touchpoints).values([tpRow(anon, null), tpRow(known, someLead!.id)]);
    await conn.db.insert(t.visitorEvents).values([
      { visitorId: anon, occurredAt: old, type: 'page_view', path: '/' },
      { visitorId: known, occurredAt: new Date(now.getTime() - DAY), type: 'page_view', path: '/' },
    ]);

    const deleted = await runCleanup(conn.db, now);
    expect(deleted).toMatchObject({ events: 1, touchpoints: 1, visitors: 1 });
    expect(deleted.rateLimits).toBeGreaterThanOrEqual(1);
    const keys = (await conn.db.select({ key: t.rateLimits.key }).from(t.rateLimits)).map((r) => r.key);
    expect(keys).toContain('test:open');
    expect(keys).not.toContain('test:ended');
    expect(await conn.db.$count(t.visitors, eq(t.visitors.id, anon))).toBe(0);
    expect(await conn.db.$count(t.touchpoints, eq(t.touchpoints.visitorId, known))).toBe(1);
    expect(await conn.db.$count(t.visitorEvents, eq(t.visitorEvents.visitorId, known))).toBe(1);
  });

  it('only runs with the cron secret', () => {
    const req = (auth?: string) =>
      new Request('http://localhost:3000/api/cron/cleanup', {
        method: 'POST',
        headers: auth ? { authorization: auth } : {},
      });
    const saved = process.env.CRON_SECRET;
    try {
      delete process.env.CRON_SECRET;
      expect(cronAuthorized(req('Bearer anything'))).toBe(false);
      process.env.CRON_SECRET = 'test-secret';
      expect(cronAuthorized(req('Bearer test-secret'))).toBe(true);
      expect(cronAuthorized(req('Bearer wrong'))).toBe(false);
      expect(cronAuthorized(req())).toBe(false);
    } finally {
      if (saved === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = saved;
    }
  });
});
