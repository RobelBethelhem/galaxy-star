// "Lead capture & campaigns" against the test database (plan Phase 3 "CrmLeadGen"; docs/lead-attribution.md §4, §6,
// §11): a capture point's switch closes the website's form; campaigns (registry, fixed UTM name, edits); spend per month
// with the total and an import taking precedence; the campaign table's cost per qualified lead equals the Marketing
// source report's; tracked links (codes, placements, the registry check, no open redirect) through /go/<code> to a lead
// counted on the link; edit and archive (archived links keep redirecting); QR codes; every change audited; roles.
// Rebuilds DATABASE_URL_TEST.
import { randomBytes } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, databaseUrl, dropEverything, runMigrations, type Connection } from '../../scripts/lib/db';
import { seed } from '../../scripts/seed';
import type { TouchPayload } from '../../src/lib/attribution/events';
import { DEFAULT_FORM, parseLeadGenQuery } from '../../src/lib/crm/lead-gen';
import { createAuth } from '../../src/server/auth/auth';
import type { CrmUser, Deps } from '../../src/server/auth/guards';
import type { Role } from '../../src/server/auth/permissions';
import { handleGo } from '../../src/server/attribution/go';
import { CRM_ENDPOINTS } from '../../src/server/crm/api';
import * as t from '../../src/server/db/schema';
import { intake } from '../../src/server/leads/intake';
import {
  createCampaign,
  createLink,
  setCampaignSpend,
  setFormEnabled,
  updateCampaign,
  updateLink,
} from '../../src/server/lead-gen/manage';
import { loadLeadGen, monthOf } from '../../src/server/lead-gen/screen';
import { buildReport, campaignSpendIn } from '../../src/server/reports/reports';
import { reportSpan } from '../../src/lib/crm/period';
import { makeStaff, sessionCookie } from '../support/crm-auth';

const SECRET = randomBytes(32).toString('base64url');
const BASE = 'http://localhost:3000';
const CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
let conn: Connection;
let deps: Deps;

beforeAll(async () => {
  conn = connect(databaseUrl('test'));
  await dropEverything(conn);
  await runMigrations(conn);
  await seed(conn);
  deps = { db: conn.db, auth: createAuth(conn.db, { secret: SECRET, baseURL: BASE, nextCookies: false }) };
});
afterAll(async () => {
  await conn?.close();
});

type Staff = CrmUser & { cookie: string };
async function staffUser(role: Role): Promise<Staff> {
  const u = await makeStaff(conn.db, role, { secret: SECRET });
  const c = await sessionCookie(conn.db, u.id, { secret: SECRET });
  return {
    id: u.id,
    role,
    readOnly: false,
    actor: { id: u.id, name: u.name, email: u.email, role },
    viewAs: null,
    sessionId: 'test',
    twoFactorEnabled: true,
    ip: '127.0.0.1',
    cookie: `${c.name}=${c.value}`,
  } as Staff;
}

let ipCounter = 0;
const freshIp = () => `10.7.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;
let phoneCounter = 0;
const freshPhone = () => `0912 ${String(300_000 + ++phoneCounter).padStart(6, '0')}`;
const hex = () => randomBytes(16).toString('hex');

async function submit(form: string, body: Record<string, unknown>) {
  const res = await intake(
    conn.db,
    { form, locale: 'en', page: '/', ...body },
    { ip: freshIp(), userAgent: CHROME, siteHosts: ['localhost:3000'], now: new Date() },
  );
  return res;
}
async function leadOf(reference: string) {
  const [l] = await conn.db.select().from(t.leads).where(eq(t.leads.id, reference));
  return l!;
}
const auditOf = (action: string, entityId: string) =>
  conn.db
    .select()
    .from(t.auditEvents)
    .where(and(eq(t.auditEvents.action, action), eq(t.auditEvents.entityId, entityId)))
    .orderBy(desc(t.auditEvents.id));

let admin: Staff;
let marketing: Staff;
let manager: Staff;
let viewer: Staff;
beforeAll(async () => {
  admin = await staffUser('super_admin');
  marketing = await staffUser('marketing');
  manager = await staffUser('sales_manager');
  viewer = await staffUser('viewer');
});

describe('the screen', () => {
  it('reads the URL state', () => {
    expect(parseLeadGenQuery({})).toEqual({ form: DEFAULT_FORM, campaign: '', link: '', links: 'active', q: '' });
    expect(parseLeadGenQuery({ form: 'brochure', campaign: 'new', link: '12', links: 'archived', q: ' sky ' })).toEqual(
      { form: 'brochure', campaign: 'new', link: '12', links: 'archived', q: 'sky' },
    );
    expect(parseLeadGenQuery({ form: 'manual', campaign: 'x1', link: 'y' })).toMatchObject({
      form: DEFAULT_FORM,
      campaign: '',
      link: '',
    });
  });

  it('lists the website forms with their switches, the rules, the registry and the seeded links', async () => {
    const data = await loadLeadGen(conn.db, marketing, parseLeadGenQuery({}));
    expect(data.forms[0]).toMatchObject({ key: 'general_enquiry', name: 'General enquiry', on: true });
    expect(data.forms.map((f) => f.key)).not.toContain('manual');
    expect(data.live).toEqual({ on: data.forms.length, all: data.forms.length });
    expect(data.rules.map((r) => r.key)).toEqual(['rule:1', 'rule:2', 'rule:3', 'default', 'sla', 'duplicate']);
    expect(data.rules[0]).toMatchObject({ then: 'Diaspora desk', editable: true });
    expect(data.campaigns.map((c) => c.name)).toEqual([
      'Sky Living',
      'Diaspora Q4',
      'Sarbet off-plan',
      'Office space',
      'Open house · Nov',
      'Referral programme',
    ]);
    expect(data.links.map((l) => l.code)).toContain('tiktok-bio');
    expect(data.links.find((l) => l.code === 'tiktok-bio')).toMatchObject({
      placement: 'TikTok bio',
      campaign: 'Sarbet off-plan',
      short: `${process.env.SITE_URL || 'http://localhost:3000'}/go/tiktok-bio`.replace(/\/+go/, '/go'),
    });
    // Marketing edits; a Sales Manager and a Viewer only look (and only managers switch routing rules).
    expect(data.can).toEqual({ forms: true, routing: false, campaigns: true });
    expect((await loadLeadGen(conn.db, manager, parseLeadGenQuery({}))).can).toEqual({
      forms: false,
      routing: true,
      campaigns: false,
    });
    expect((await loadLeadGen(conn.db, viewer, parseLeadGenQuery({}))).can).toEqual({
      forms: false,
      routing: false,
      campaigns: false,
    });
  });

  it('narrows the lists with the search', async () => {
    const data = await loadLeadGen(conn.db, marketing, parseLeadGenQuery({ q: 'sarbet' }));
    expect(data.campaigns.map((c) => c.name)).toEqual(['Sarbet off-plan']);
    expect(data.links.every((l) => /sarbet/i.test(`${l.campaign} ${l.code} ${l.destination}`))).toBe(true);
    expect(data.filtered).toBe(true);
  });
});

describe('capture points', () => {
  it('a paused form refuses the website’s submissions; switching it is audited and needs Campaigns edit', async () => {
    expect(await setFormEnabled(conn.db, manager, 'brief', { enabled: false })).toMatchObject({
      ok: false,
      status: 403,
    });
    expect(await setFormEnabled(conn.db, marketing, 'nope', { enabled: false })).toMatchObject({ status: 404 });
    expect(await setFormEnabled(conn.db, marketing, 'brief', { enabled: false })).toMatchObject({ ok: true });
    const closed = await submit('brief', { fields: { name: 'Closed form', phone: freshPhone() } });
    expect(closed).toMatchObject({ status: 403, body: { ok: false, error: 'form_disabled' } });
    const data = await loadLeadGen(conn.db, marketing, parseLeadGenQuery({}));
    expect(data.forms.find((f) => f.key === 'brief')?.on).toBe(false);
    expect(data.live.on).toBe(data.live.all - 1);
    const [row] = await auditOf('capture_form.changed', 'brief');
    expect(row).toMatchObject({ userId: marketing.id, before: { enabled: true }, after: { enabled: false } });
    expect(await setFormEnabled(conn.db, marketing, 'brief', { enabled: true })).toMatchObject({ ok: true });
    const open = await submit('brief', { fields: { name: 'Open form', phone: freshPhone() } });
    expect(open.status).toBe(201);
  });
});

describe('campaigns and spend', () => {
  let id = 0;
  it('creates a campaign in the registry with a fixed UTM name, refuses a second one with it', async () => {
    expect(await createCampaign(conn.db, viewer, { name: 'Nope' })).toMatchObject({ status: 403 });
    expect(await createCampaign(conn.db, marketing, { name: '' })).toMatchObject({ status: 400 });
    const r = await createCampaign(conn.db, marketing, {
      name: 'Summit Launch Dec',
      platform: 'tiktok',
      channel: 'paid_social',
      projectId: 'summit',
      budget: '250,000',
    });
    expect(r).toMatchObject({ ok: true, status: 201 });
    id = (r as { id: number }).id;
    const [c] = await conn.db.select().from(t.campaigns).where(eq(t.campaigns.id, id));
    expect(c).toMatchObject({ utmCampaign: 'summit_launch_dec', status: 'live', budgetEtb: 250_000 });
    expect(await createCampaign(conn.db, admin, { name: 'Summit launch dec' })).toMatchObject({
      status: 409,
      error: 'exists',
    });
    const [row] = await auditOf('campaign.created', String(id));
    expect(row).toMatchObject({ userId: marketing.id, after: { utm: 'summit_launch_dec' } });
  });

  it('edits the fields sent, never the UTM name; dates must be in order', async () => {
    expect(
      await updateCampaign(conn.db, marketing, id, { live: false, channelLabel: 'TikTok · video', utm: 'other' }),
    ).toMatchObject({ ok: true });
    const [c] = await conn.db.select().from(t.campaigns).where(eq(t.campaigns.id, id));
    expect(c).toMatchObject({ status: 'paused', channelLabel: 'TikTok · video', utmCampaign: 'summit_launch_dec' });
    expect(
      await updateCampaign(conn.db, marketing, id, { startsOn: '2026-12-10', endsOn: '2026-12-01' }),
    ).toMatchObject({ status: 400, errors: { endsOn: expect.any(String) } });
    expect(await updateCampaign(conn.db, manager, id, { live: true })).toMatchObject({ status: 403 });
    expect(await updateCampaign(conn.db, marketing, 999_999, { live: true })).toMatchObject({ status: 404 });
    const [row] = await auditOf('campaign.updated', String(id));
    expect(row?.after).toMatchObject({ status: 'paused', channelLabel: 'TikTok · video' });
  });

  it('records spend per month (an import of the same month wins), keeps the total, removes an empty month', async () => {
    const month = monthOf(new Date());
    expect(await setCampaignSpend(conn.db, marketing, id, { month, amount: '120000' })).toMatchObject({ ok: true });
    expect(await setCampaignSpend(conn.db, marketing, id, { month: '2026-10', amount: 80_000 })).toMatchObject({
      ok: true,
    });
    expect(await setCampaignSpend(conn.db, marketing, id, { month: '2026-13', amount: 1 })).toMatchObject({
      status: 400,
    });
    expect(await setCampaignSpend(conn.db, viewer, id, { month, amount: 1 })).toMatchObject({ status: 403 });
    let [c] = await conn.db.select().from(t.campaigns).where(eq(t.campaigns.id, id));
    expect(c!.spendEtb).toBe(200_000);
    await conn.db
      .insert(t.campaignSpend)
      .values({ campaignId: id, month: '2026-10-01', amountEtb: 90_000, origin: 'import' });
    expect(await setCampaignSpend(conn.db, marketing, id, { month: '2026-10', amount: 80_001 })).toMatchObject({
      ok: true,
    });
    [c] = await conn.db.select().from(t.campaigns).where(eq(t.campaigns.id, id));
    expect(c!.spendEtb).toBe(210_000);
    const span = reportSpan('custom', new Date(), '2026-10-01', '2026-10-31');
    expect((await campaignSpendIn(conn.db, span)).get('summit_launch_dec')).toBe(90_000);
    expect(await setCampaignSpend(conn.db, marketing, id, { month: '2026-10', amount: '' })).toMatchObject({
      ok: true,
    });
    const rows = await conn.db.select().from(t.campaignSpend).where(eq(t.campaignSpend.campaignId, id));
    expect(rows.map((r) => `${r.month}:${r.origin}`).sort()).toEqual(
      ['2026-10-01:import', `${month}-01:manual`].sort(),
    );
    const [row] = await auditOf('campaign.spend_changed', String(id));
    expect(row).toMatchObject({ before: { amountEtb: 80_001 }, after: { amountEtb: null } });
  });

  it('shows the cost per lead and per qualified lead of the Marketing source report', async () => {
    // Four leads from the campaign's ads this month, two of them qualified.
    const refs: string[] = [];
    for (let i = 0; i < 4; i++) {
      const r = await submit('brief', {
        page: '/projects/summit-park-residences?utm_source=tiktok&utm_medium=paid_social&utm_campaign=summit_launch_dec',
        fields: { name: `Summit ad ${i}`, phone: freshPhone() },
      });
      refs.push((r.body as { reference: string }).reference);
    }
    expect((await leadOf(refs[0]!)).campaign).toBe('summit_launch_dec');
    await conn.db.update(t.leads).set({ stage: 'qualified' }).where(eq(t.leads.id, refs[0]!));
    await conn.db.update(t.leads).set({ stage: 'site_visit' }).where(eq(t.leads.id, refs[1]!));

    const data = await loadLeadGen(conn.db, marketing, parseLeadGenQuery({ campaign: String(id) }));
    const row = data.campaigns.find((c) => c.id === id)!;
    // Spend of the months the last 30 days touch (this month's hand entry, and October's import while October is in
    // the window), as the report counts it.
    const spend = (await campaignSpendIn(conn.db, reportSpan('30d', new Date()))).get('summit_launch_dec')!;
    expect([120_000, 210_000]).toContain(spend);
    const etb = (n: number) => `ETB ${Math.round(n).toLocaleString('en-US')}`;
    expect(row).toMatchObject({ l: 4, q: 2, status: 'Paused', cpq: etb(spend / 2), cpl: etb(spend / 4) });
    expect(row.spend).toBe(etb(spend));
    // The same figures as Reports → Marketing source, by campaign, last 30 days.
    const report = await buildReport(
      conn.db,
      { user: marketing, agentId: null },
      { report: 'source', period: '30d', from: '', to: '', by: 'campaign', touch: 'first' },
    );
    const r = report.rows.find((x) => x.label === 'Summit Launch Dec')!;
    expect(r.v).toBe(row.l);
    // CSV columns after the share: qualified, visits, reservations, sales, value, spend, cpl, cpql, cps.
    expect(r.csv[0]).toBe(row.q);
    expect(r.csv[5]).toBe(spend);
    expect(`ETB ${Number(r.csv[6]).toLocaleString('en-US')}`).toBe(row.cpl);
    expect(`ETB ${Number(r.csv[7]).toLocaleString('en-US')}`).toBe(row.cpq);
    // Every registry campaign with leads agrees with the report.
    for (const c of data.campaigns.filter((x) => x.l)) {
      expect(report.rows.find((x) => x.label === c.name)?.v).toBe(c.l);
    }
    // The editor's months: this month's spend over this month's leads.
    const thisMonth = row.months.find((m) => m.month === monthOf(new Date()))!;
    expect(thisMonth).toMatchObject({ amount: 120_000, leads: 4, q: 2, cpq: 'ETB 60,000' });
    expect(row.months.find((m) => m.month === '2026-10')).toMatchObject({ amount: 90_000, imported: true });
  });
});

describe('tracked links and QR codes', () => {
  const go = (code: string) =>
    handleGo(
      conn.db,
      new Request(`${BASE}/go/${code}`, { headers: { 'user-agent': CHROME, 'x-real-ip': freshIp() } }),
      code,
      'en',
    );
  let linkId = 0;

  it('saves the builder’s link per placement with a free short code, from the registry only', async () => {
    const base = { page: '/projects/sarbet-heights', source: 'tiktok', medium: 'bio_link' };
    expect(await createLink(conn.db, viewer, { ...base, campaign: 'Sarbet off-plan' })).toMatchObject({ status: 403 });
    expect(await createLink(conn.db, marketing, { ...base, campaign: 'Sarbet Nov' })).toMatchObject({
      status: 400,
      errors: { campaign: expect.any(String) },
    });
    for (const page of ['https://evil.example/x', '//evil.example', '/go/tiktok-bio', 'projects']) {
      expect(await createLink(conn.db, marketing, { ...base, page, campaign: '' })).toMatchObject({ status: 400 });
    }
    expect(await createLink(conn.db, marketing, { ...base, source: 'myspace', campaign: '' })).toMatchObject({
      status: 400,
    });
    // "TikTok bio" is taken by the seed's link: the next free code.
    const r = await createLink(conn.db, marketing, {
      ...base,
      campaign: 'Sarbet off-plan',
      content: 'Bio Nov',
      placement: 'TikTok bio',
    });
    expect(r).toMatchObject({ ok: true, status: 201, code: 'tiktok-bio-2' });
    linkId = (r as { id: number }).id;
    const [l] = await conn.db.select().from(t.campaignLinks).where(eq(t.campaignLinks.id, linkId));
    expect(l).toMatchObject({
      placement: 'TikTok bio',
      destination: '/projects/sarbet-heights',
      utmSource: 'tiktok',
      utmMedium: 'bio_link',
      utmContent: 'bio_nov',
      url: '/projects/sarbet-heights?utm_source=tiktok&utm_medium=bio_link&utm_campaign=sarbet_offplan&utm_content=bio_nov',
      createdBy: marketing.id,
    });
    // A chosen code that is taken is refused; an agent's own link needs no campaign.
    expect(
      await createLink(conn.db, marketing, { ...base, campaign: '', placement: 'x', code: 'tiktok-bio' }),
    ).toMatchObject({ status: 409, errors: { code: expect.any(String) } });
    const agent = await createLink(conn.db, admin, {
      page: '/properties',
      source: 'partner',
      medium: 'referral',
      campaign: '',
      placement: 'Agent link · [Full name]',
      code: 'agent-hana',
    });
    expect(agent).toMatchObject({ ok: true, code: 'agent-hana' });
    const [a] = await conn.db.select().from(t.campaignLinks).where(eq(t.campaignLinks.code, 'agent-hana'));
    expect(a).toMatchObject({ campaignId: null, url: '/properties?utm_source=partner&utm_medium=referral' });
    const [row] = await auditOf('tracked_link.created', String(linkId));
    expect(row).toMatchObject({ userId: marketing.id, after: { code: 'tiktok-bio-2', campaign: 'sarbet_offplan' } });
  });

  it('counts the click and the lead that came through it, on the link and in the lead', async () => {
    const res = await go('tiktok-bio-2');
    expect(res.status).toBe(302);
    const location = res.headers.get('location')!;
    expect(location).toBe(
      '/projects/sarbet-heights?utm_source=tiktok&utm_medium=bio_link&utm_campaign=sarbet_offplan&utm_content=bio_nov',
    );
    const tp: TouchPayload = { s: hex(), at: Date.now(), lp: location, go: 'tiktok-bio-2' };
    const r = await submit('register_interest', {
      page: location,
      fields: { name: 'Bio visitor', phone: freshPhone() },
      visitor: { v: hex(), tp: [tp], cur: tp.s },
    });
    const lead = await leadOf((r.body as { reference: string }).reference);
    expect(lead).toMatchObject({ source: 'tiktok', campaign: 'sarbet_offplan', sourceDetail: 'TikTok bio' });
    await conn.db.update(t.leads).set({ stage: 'qualified' }).where(eq(t.leads.id, lead.id));
    const data = await loadLeadGen(conn.db, marketing, parseLeadGenQuery({}));
    expect(data.links.find((l) => l.id === linkId)).toMatchObject({ clicks: 1, leads: 1, qualified: 1 });
  });

  it('edits the destination and placement, archives (still redirecting) and restores', async () => {
    expect(await updateLink(conn.db, viewer, linkId, { placement: 'x' })).toMatchObject({ status: 403 });
    expect(await updateLink(conn.db, marketing, linkId, { destination: 'https://evil.example' })).toMatchObject({
      status: 400,
    });
    expect(
      await updateLink(conn.db, marketing, linkId, { destination: '/projects', placement: 'TikTok bio · Nov' }),
    ).toMatchObject({ ok: true });
    const [l] = await conn.db.select().from(t.campaignLinks).where(eq(t.campaignLinks.id, linkId));
    expect(l).toMatchObject({
      destination: '/projects',
      placement: 'TikTok bio · Nov',
      url: '/projects?utm_source=tiktok&utm_medium=bio_link&utm_campaign=sarbet_offplan&utm_content=bio_nov',
      code: 'tiktok-bio-2',
    });
    expect(await updateLink(conn.db, marketing, linkId, { archived: true })).toMatchObject({ ok: true });
    const archived = await loadLeadGen(conn.db, marketing, parseLeadGenQuery({ links: 'archived' }));
    expect(archived.links.map((x) => x.id)).toEqual([linkId]);
    expect((await loadLeadGen(conn.db, marketing, parseLeadGenQuery({}))).links.map((x) => x.id)).not.toContain(linkId);
    const res = await go('tiktok-bio-2');
    expect(res.headers.get('location')).toMatch(/^\/projects\?utm_source=tiktok/);
    expect(await updateLink(conn.db, marketing, linkId, { archived: false })).toMatchObject({ ok: true });
    expect((await auditOf('tracked_link.updated', String(linkId)))[0]?.after).toMatchObject({
      destination: '/projects',
    });
    expect(await auditOf('tracked_link.archived', String(linkId))).toHaveLength(1);
    expect(await auditOf('tracked_link.restored', String(linkId))).toHaveLength(1);
  });

  it('gives each link its QR code (its short link, SVG) and previews only links to this website', async () => {
    const get = (path: string, cookie: string) =>
      CRM_ENDPOINTS[path.startsWith('/api/crm/qr') ? 'GET /api/crm/qr' : 'GET /api/crm/links/[id]/qr']!(
        new Request(`${BASE}${path}`, { headers: { cookie } }),
        deps,
      );
    const svg = await get(`/api/crm/links/${linkId}/qr`, viewer.cookie);
    expect(svg.status).toBe(200);
    expect(svg.headers.get('content-type')).toMatch(/^image\/svg\+xml/);
    expect(svg.headers.get('content-disposition')).toBe('attachment; filename="qr-tiktok-bio-2.svg"');
    expect(await svg.text()).toMatch(/^<svg[\s\S]*<\/svg>\s*$/);
    const origin = (process.env.SITE_URL || 'http://localhost:3000').replace(/\/+$/, '');
    const preview = await get(`/api/crm/qr?text=${encodeURIComponent(`${origin}/go/tiktok-bio-2`)}`, viewer.cookie);
    const body = (await preview.json()) as { ok: boolean; size: number; cells: string };
    expect(body.ok).toBe(true);
    expect(body.cells).toHaveLength(body.size * body.size);
    expect((await get(`/api/crm/qr?text=${encodeURIComponent('https://evil.example/')}`, viewer.cookie)).status).toBe(
      400,
    );
    const agentCookie = (await staffUser('sales_agent')).cookie;
    expect((await get(`/api/crm/links/${linkId}/qr`, agentCookie)).status).toBe(403);
  });
});
