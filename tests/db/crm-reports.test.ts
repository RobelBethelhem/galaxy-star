// "Reports, roles & audit" against the test database (plan Phase 2 "CrmReports: users and roles + the audit log
// viewer", Phase 3 "the 7 reports with filters and CSV export"): every report's figures against SQL fixtures in each
// role's scope (an agent sees only their own; a manager's agent filter gives the same figures; Marketing and Viewer
// see everyone's), the project filter, first and last touch, spend and cost per qualified lead; each CSV's total
// equals the screen's, and every export is audited; the users table (invite → email → accept, role change,
// deactivate → signed out, reactivate, 2-step reset, resend: Super Admin only, audited, never one's own account);
// and the audit log viewer's groups, search, date range, pages, rows as the design words them, and its CSV.
// Rebuilds DATABASE_URL_TEST.
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, asc, desc, eq, inArray, isNotNull, ne, notInArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, databaseUrl, dropEverything, runMigrations, type Connection } from '../../scripts/lib/db';
import { seed } from '../../scripts/seed';
import { periodOf, reportSpan } from '../../src/lib/crm/period';
import {
  AUDIT_PAGE_SIZE,
  DEFAULT_REPORTS_QUERY,
  REPORT_KEYS,
  type ReportKey,
  type ReportsQuery,
} from '../../src/lib/crm/reports';
import { addisDate, addisMidnight } from '../../src/lib/crm/time';
import { audit } from '../../src/server/audit';
import { createAuth } from '../../src/server/auth/auth';
import { resolveCrmUser, type CrmUser, type Deps } from '../../src/server/auth/guards';
import { LEVELS, MATRIX_ROLES, MODULES, type Role } from '../../src/server/auth/permissions';
import * as staff from '../../src/server/auth/staff';
import { startViewAs } from '../../src/server/auth/view-as';
import { CRM_ENDPOINTS } from '../../src/server/crm/api';
import * as t from '../../src/server/db/schema';
import { intake } from '../../src/server/leads/intake';
import { markLost } from '../../src/server/leads/stage';
import { auditCsv, auditPage } from '../../src/server/reports/audit-log';
import { leadFigures, salesFigures } from '../../src/server/reports/kpis';
import { buildReport, loadReports, reportCsv } from '../../src/server/reports/reports';
import { makeStaff, randomPassword, sessionCookie } from '../support/crm-auth';

const SECRET = randomBytes(32).toString('base64url');
const BASE = 'http://localhost:3000';
const DAY = 86_400_000;
const HOUR = 3_600_000;
const NOW = new Date();
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const ahead = (ms: number) => new Date(NOW.getTime() + ms);
let conn: Connection;
let deps: Deps;
let outbox: string;

beforeAll(async () => {
  conn = connect(databaseUrl('test'));
  await dropEverything(conn);
  await runMigrations(conn);
  await seed(conn);
  outbox = mkdtempSync(join(tmpdir(), 'gs-mail-reports-'));
  process.env.MAIL_OUTBOX = outbox;
  delete process.env.RESEND_API_KEY;
  deps = { db: conn.db, auth: createAuth(conn.db, { secret: SECRET, baseURL: BASE, nextCookies: false }) };
});
afterAll(async () => {
  await conn?.close();
  if (outbox) rmSync(outbox, { recursive: true, force: true });
});

type Staff = CrmUser & { cookie: string; email: string; password: string };
async function staffUser(role: Role, name?: string): Promise<Staff> {
  const u = await makeStaff(conn.db, role, { secret: SECRET, ...(name && { name }) });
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
    email: u.email,
    password: u.password,
  };
}
const query = (q: Partial<ReportsQuery> = {}): ReportsQuery => ({ ...DEFAULT_REPORTS_QUERY, ...q });
const report = async (user: CrmUser, key: ReportKey, q: Partial<ReportsQuery> = {}) =>
  (await loadReports(conn.db, user, query({ ...q, report: key }), NOW)).report;
const rowsOf = (r: { rows: { label: string; v: number; extra: string }[] }) =>
  r.rows.map((b) => [b.label, b.v, b.extra]);

/** A CRM endpoint called as the browser would, signed in with `cookie`. */
function call(
  endpoint: string,
  cookie: string,
  { body, path, query: qs = '' }: { body?: unknown; path?: string; query?: string } = {},
) {
  const [method, route] = endpoint.split(' ') as [string, string];
  return CRM_ENDPOINTS[endpoint]!(
    new Request(`${BASE}${path ?? route}${qs}`, {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
    }),
    deps,
  );
}

/** A CSV as rows of cells (the files are quoted, BOM-prefixed, CRLF). */
function parseCsv(text: string): string[][] {
  return text
    .replace(/^﻿/, '')
    .trimEnd()
    .split('\r\n')
    .map((line) => [...line.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1]!.replace(/""/g, '"')));
}

async function sqlRows<T>(q: ReturnType<typeof sql>): Promise<T[]> {
  const [rows] = (await conn.db.execute(q)) as unknown as [T[]];
  return rows;
}

let counter = 0;
const freshPhone = () => `0917 ${String(400_000 + ++counter).padStart(6, '0')}`;
/** A website lead through the real intake, then placed as the fixture needs it (attribution set by hand). */
async function lead(set: Partial<typeof t.leads.$inferInsert>): Promise<string> {
  const res = await intake(
    conn.db,
    { form: 'brief', locale: 'en', page: '/properties', fields: { name: `Rep Lead ${counter}`, phone: freshPhone() } },
    { ip: `10.60.${Math.floor(++counter / 250)}.${counter % 250}`, siteHosts: [] },
  );
  const id = (res.body as { reference: string }).reference;
  await conn.db
    .update(t.leads)
    .set({
      assignedUserId: null,
      assignedTeamId: null,
      source: 'website',
      channel: 'direct',
      campaign: null,
      latestSource: null,
      latestChannel: null,
      latestCampaign: null,
      listingId: null,
      projectId: null,
      ...set,
    })
    .where(eq(t.leads.id, id));
  return id;
}
/** Marks a lead lost from `from` (the profile's dialog writes the "Marked lost" entry the reports read). */
async function lost(id: string, from: t.LeadStage, reason: string, by: CrmUser, createdAt: Date) {
  await conn.db.update(t.leads).set({ stage: from }).where(eq(t.leads.id, id));
  expect((await markLost(conn.db, by, id, { reason }, NOW)).ok).toBe(true);
  await conn.db.update(t.leads).set({ createdAt }).where(eq(t.leads.id, id));
}
let visitN = 0;
const visit = (
  leadId: string,
  agentId: string,
  at: Date,
  status: (typeof t.VISIT_STATUSES)[number],
  listingId?: string,
) =>
  conn.db.insert(t.siteVisits).values({
    id: `SV-R${String(++visitN).padStart(3, '0')}`,
    leadId,
    agentId,
    at,
    type: 'on_site',
    status,
    ...(listingId ? { listingId } : { projectId: 'sarbet' }),
  });

// ── The fixture ─────────────────────────────────────────────────────────────────────────────────────────────────
let admin: Staff;
let manager: Staff;
let agent: Staff;
let other: Staff;
let marketing: Staff;
let viewer: Staff;
let L: Record<'a1' | 'a2' | 'a3' | 'a4' | 'a5' | 'a6' | 'a7' | 'a8' | 'a9' | 'o1' | 'o2', string>;
const LISTING = 'GS-P-0142'; // project "bole"
let units: { id: string; price: number }[];
const SPEND = { now: 3_000_000, startManual: 1_000_000, startImport: 1_200_000, old: 9_999_999 };
let expectedSpend = 0;

beforeAll(async () => {
  admin = await staffUser('super_admin', 'Rep Admin');
  manager = await staffUser('sales_manager', 'Rep Manager');
  agent = await staffUser('sales_agent', 'Rep Agent');
  other = await staffUser('sales_agent', 'Other Agent');
  marketing = await staffUser('marketing', 'Rep Marketing');
  viewer = await staffUser('viewer', 'Rep Viewer');
  const mine = { assignedUserId: agent.id };
  L = {
    a1: await lead({ ...mine, createdAt: ago(DAY) }),
    a2: await lead({
      ...mine,
      stage: 'contacted',
      source: 'instagram',
      channel: 'paid_social',
      campaign: 'sky_living_q4',
      latestSource: 'facebook',
      latestChannel: 'paid_social',
      latestCampaign: 'diaspora_q4',
      listingId: LISTING,
      createdAt: ago(2 * DAY),
    }),
    a3: await lead({
      ...mine,
      stage: 'qualified',
      source: 'instagram',
      channel: 'paid_social',
      campaign: 'sky_living_q4',
      createdAt: ago(3 * DAY),
    }),
    a4: await lead({
      ...mine,
      stage: 'negotiation',
      source: 'walk_in',
      channel: 'offline',
      projectId: 'sarbet',
      createdAt: ago(4 * DAY),
    }),
    a5: await lead({ ...mine, createdAt: ago(5 * DAY) }),
    a6: await lead({ ...mine, createdAt: ago(6 * DAY) }),
    a7: await lead({ ...mine, stage: 'reserved', source: 'google', channel: 'paid_search', createdAt: ago(10 * DAY) }),
    a8: await lead({ ...mine, stage: 'sold', source: 'google', channel: 'paid_search', createdAt: ago(12 * DAY) }),
    // Outside the last 30 days (inside the year).
    a9: await lead({ ...mine, stage: 'qualified', createdAt: ago(40 * DAY) }),
    // Another agent's: never in the agent's figures.
    o1: await lead({ assignedUserId: other.id, stage: 'qualified', source: 'facebook', createdAt: ago(DAY) }),
    o2: await lead({ assignedUserId: other.id, createdAt: ago(2 * DAY) }),
  };
  await lost(L.a5, 'site_visit', 'budget', manager, ago(5 * DAY));
  await lost(L.a6, 'contacted', 'no_response', manager, ago(6 * DAY));
  await lost(L.o2, 'contacted', 'budget', manager, ago(2 * DAY));
  // Never counted: the nurture desk's open subscriber (not on the board) and a merged record.
  await lead({ ...mine, assignedTeamId: 'marketing-nurture', createdAt: ago(HOUR) });
  await lead({ ...mine, mergedInto: L.a1, createdAt: ago(HOUR) });

  // Visits: the agent's on A3 (one 40 days ago), and one of the other agent's.
  await visit(L.a3, agent.id, ago(3 * DAY), 'completed', LISTING);
  await visit(L.a3, agent.id, ahead(2 * DAY), 'confirmed');
  await visit(L.a3, agent.id, ago(DAY), 'cancelled');
  await visit(L.a3, agent.id, ago(2 * DAY), 'no_show');
  await visit(L.a3, agent.id, ahead(9 * DAY), 'scheduled');
  await visit(L.a3, agent.id, ago(40 * DAY), 'completed');
  await visit(L.o1, other.id, ago(DAY), 'completed');

  // Free units with a price for the reservations and sales.
  const held = await conn.db
    .select({ unitId: t.reservations.unitId })
    .from(t.reservations)
    .where(eq(t.reservations.status, 'active'));
  const [listingUnit] = await conn.db
    .select({ unitId: t.listings.unitId })
    .from(t.listings)
    .where(eq(t.listings.id, LISTING));
  units = (
    await conn.db
      .select({ id: t.units.id, price: t.units.priceEtb })
      .from(t.units)
      .where(
        and(
          eq(t.units.status, 'available'),
          isNotNull(t.units.priceEtb),
          notInArray(t.units.id, [listingUnit!.unitId, ...held.map((h) => h.unitId)]),
        ),
      )
      .orderBy(asc(t.units.id))
      .limit(12)
  ).map((u) => ({ id: u.id, price: Number(u.price) }));
  const res = (
    id: string,
    unit: number,
    leadId: string,
    agentId: string,
    startsAt: Date,
    expiresAt: Date,
    status: (typeof t.RESERVATION_STATUSES)[number] = 'active',
    closeReason: string | null = null,
  ) => ({ id, unitId: units[unit]!.id, leadId, agentId, startsAt, expiresAt, status, closeReason });
  await conn.db.insert(t.reservations).values([
    res('RS-R001', 0, L.a7, agent.id, ago(5 * DAY), ahead(3 * DAY)),
    res('RS-R002', 1, L.a4, agent.id, ago(20 * DAY), ago(DAY)), // past expiry: awaiting a decision
    res('RS-R003', 2, L.a8, agent.id, ago(15 * DAY), ago(10 * DAY), 'completed'),
    res('RS-R004', 3, L.a2, agent.id, ago(25 * DAY), ago(18 * DAY), 'expired'),
    res('RS-R005', 4, L.a3, agent.id, ago(8 * DAY), ahead(5 * DAY), 'released', 'customer withdrew'),
    res('RS-R006', 5, L.a9, agent.id, ago(45 * DAY), ahead(5 * DAY)), // made before the period
    res('RS-R007', 6, L.o1, other.id, ago(2 * DAY), ahead(5 * DAY)),
  ]);
  await conn.db.insert(t.sales).values([
    {
      unitId: units[2]!.id,
      leadId: L.a8,
      agentId: agent.id,
      reservationId: 'RS-R003',
      soldAt: ago(12 * DAY),
      priceEtb: 10_000_000,
    },
    // Voided, and before the period: not counted.
    {
      unitId: units[7]!.id,
      leadId: L.a7,
      agentId: agent.id,
      soldAt: ago(4 * DAY),
      priceEtb: 7_000_000,
      voidedAt: ago(3 * DAY),
      voidReason: 'test',
    },
    { unitId: units[8]!.id, leadId: L.a9, agentId: agent.id, soldAt: ago(40 * DAY), priceEtb: 8_000_000 },
    { unitId: units[9]!.id, leadId: L.o1, agentId: other.id, soldAt: ago(3 * DAY), priceEtb: 5_000_000 },
  ]);

  // Spend for "Sky Living": this month by hand; the month the 30 days start in, by hand and imported (the import
  // wins); one long before the period.
  const [sky] = await conn.db
    .select({ id: t.campaigns.id })
    .from(t.campaigns)
    .where(eq(t.campaigns.utmCampaign, 'sky_living_q4'));
  const month = (d: Date) => `${addisDate(d).slice(0, 7)}-01`;
  const span = periodOf('30d', NOW);
  const old = new Date(Date.UTC(span.start.getUTCFullYear(), span.start.getUTCMonth() - 3, 15));
  const rows: (typeof t.campaignSpend.$inferInsert)[] = [
    { campaignId: sky!.id, month: month(NOW), amountEtb: SPEND.now },
    { campaignId: sky!.id, month: month(old), amountEtb: SPEND.old },
  ];
  if (month(span.start) !== month(NOW)) {
    rows.push(
      { campaignId: sky!.id, month: month(span.start), amountEtb: SPEND.startManual },
      { campaignId: sky!.id, month: month(span.start), amountEtb: SPEND.startImport, origin: 'import' },
    );
    expectedSpend = SPEND.now + SPEND.startImport;
  } else expectedSpend = SPEND.now;
  await conn.db.insert(t.campaignSpend).values(rows);
});

// ── The reports ─────────────────────────────────────────────────────────────────────────────────────────────────

describe('an agent’s reports: their own records only', () => {
  it('Lead report: the period’s leads by their stage now, with the agent who holds most', async () => {
    const r = await report(agent, 'leads');
    expect(rowsOf(r)).toEqual([
      ['New', 1, 'Rep A.'],
      ['Contacted', 1, 'Rep A.'],
      ['Qualified', 1, 'Rep A.'],
      ['Site visit', 0, '—'],
      ['Negotiation', 1, 'Rep A.'],
      ['Reserved', 1, 'Rep A.'],
      ['Sold', 1, 'Rep A.'],
      ['Lost', 2, 'Rep A.'],
    ]);
    expect(r.total).toBe(8);
    // The same cohort as the Dashboard's New leads.
    const f = await leadFigures(conn.db, { user: agent, agentId: null }, periodOf('30d', NOW));
    expect(r.total).toBe(f.funnel[0]);
    expect(r.rows.map((b) => b.share)).toEqual([13, 13, 13, 0, 13, 13, 13, 25]);
  });

  it('Property interest: enquiries per listing, else project, with their visits in the period', async () => {
    const r = await report(agent, 'property');
    expect(r.rows.map((b) => [b.v, b.extra])).toEqual([
      [1, '1 visit'],
      [1, '0 visits'],
    ]);
    expect(r.rows[1]!.label).toBe('Sarbet Heights');
    expect(r.total).toBe(2);
  });

  it('Site visit report: by outcome, planned visits ahead included, with the top agent', async () => {
    const r = await report(agent, 'visits');
    expect(rowsOf(r)).toEqual([
      ['Completed', 1, 'Rep A. · 1'],
      ['Scheduled / confirmed', 2, 'Rep A. · 2'],
      ['Cancelled', 1, 'Rep A. · 1'],
      ['No-show', 1, 'Rep A. · 1'],
    ]);
  });

  it('Reservation report: those made in the period by their state now, with their value', async () => {
    const r = await report(agent, 'reservations');
    const active = units[0]!.price + units[1]!.price;
    expect(rowsOf(r)).toEqual([
      ['Active', 2, `ETB ${Number((active / 1e6).toFixed(1))}M · 1 past expiry`],
      ['Converted to sale', 1, 'ETB 10M'],
      ['Expired', 1, 'returned to Available'],
      ['Released early', 1, 'customer withdrew'],
    ]);
    expect(r.total).toBe(5);
  });

  it('Sales report: completed sales in the period (not voided), per agent', async () => {
    const r = await report(agent, 'sales');
    expect(rowsOf(r)).toEqual([['Rep Agent', 1, 'ETB 10M']]);
    const f = await salesFigures(conn.db, { user: agent, agentId: null }, periodOf('30d', NOW));
    expect(r.total).toBe(f.count);
  });

  it('Marketing source: per original source, Walk-in and Phone together, on to visits, reservations and sales', async () => {
    const r = await report(agent, 'source');
    expect(r.dim).toBe('Source');
    expect(rowsOf(r)).toEqual([
      ['Website', 3, '1 qualified'],
      ['Google', 2, '2 qualified'],
      ['Instagram', 2, '1 qualified'],
      ['Walk-in / Phone', 1, '1 qualified'],
    ]);
    expect(
      r.funnel!.rows.map((f) => [f.label, f.leads, f.qualified, f.visits, f.reservations, f.sales, f.value, f.spend]),
    ).toEqual([
      ['Website', 3, 1, 0, 0, 0, 'ETB 0M', '—'],
      ['Google', 2, 2, 0, 2, 1, 'ETB 10M', '—'],
      ['Instagram', 2, 1, 4, 1, 0, 'ETB 0M', '—'],
      ['Walk-in / Phone', 1, 1, 0, 1, 0, 'ETB 0M', '—'],
    ]);
    expect(r.funnel!.total).toMatchObject({
      label: 'Total',
      leads: 8,
      qualified: 5,
      visits: 4,
      reservations: 4,
      sales: 1,
    });
    expect(r.funnel!.note).toBe('Spend is entered per campaign: group by campaign to see spend and costs.');
  });

  it('Marketing source by last touch: the latest source where there is one', async () => {
    const r = await report(agent, 'source', { touch: 'last' });
    expect(rowsOf(r)).toEqual([
      ['Website', 3, '1 qualified'],
      ['Google', 2, '2 qualified'],
      ['Facebook', 1, '0 qualified'],
      ['Instagram', 1, '1 qualified'],
      ['Walk-in / Phone', 1, '1 qualified'],
    ]);
  });

  it('Marketing source by campaign: the campaign’s name, its spend for the months touched, cost per qualified lead', async () => {
    const r = await report(agent, 'source', { by: 'campaign' });
    expect(r.dim).toBe('Campaign');
    expect(rowsOf(r)).toEqual([
      ['No campaign', 6, '4 qualified'],
      ['Sky Living', 2, '1 qualified'],
    ]);
    const etb = (n: number) => `ETB ${Number((n / 1e6).toFixed(1))}M`;
    expect(r.funnel!.rows[1]).toEqual({
      label: 'Sky Living',
      leads: 2,
      qualified: 1,
      visits: 4,
      reservations: 1,
      sales: 0,
      value: 'ETB 0M',
      spend: etb(expectedSpend),
      cpl: etb(expectedSpend / 2),
      cpql: etb(expectedSpend),
      cps: '—',
    });
    expect(r.funnel!.rows[0]!.spend).toBe('—');
    expect(r.funnel!.note).toBeNull();
    // Last touch: A2's latest campaign.
    const last = await report(agent, 'source', { by: 'campaign', touch: 'last' });
    expect(rowsOf(last).map((x) => x.slice(0, 2))).toEqual([
      ['No campaign', 6],
      ['Diaspora Q4', 1],
      ['Sky Living', 1],
    ]);
    // By channel.
    const ch = await report(agent, 'source', { by: 'channel' });
    expect(rowsOf(ch).map((x) => x.slice(0, 2))).toEqual([
      ['direct', 3],
      ['paid search', 2],
      ['paid social', 2],
      ['offline', 1],
    ]);
  });

  it('Lost lead report: by reason, with the stage most were lost from', async () => {
    const r = await report(agent, 'lost');
    expect(rowsOf(r)).toEqual([
      ['Budget too low', 1, 'after Site visit'],
      ['No response after 5 attempts', 1, 'after Contacted'],
    ]);
    const f = await leadFigures(conn.db, { user: agent, agentId: null }, periodOf('30d', NOW));
    expect(r.total).toBe(f.lost);
  });

  it('ignores an agent filter from an agent, and shows them only their own name', async () => {
    const d = await loadReports(conn.db, agent, query({ report: 'leads', agent: `u:${other.id}` }), NOW);
    expect(d.query.agent).toBe('');
    expect(d.report.total).toBe(8);
    expect(d.agentFixed).toBe(true);
    expect(d.agents).toEqual([{ value: '', label: 'Rep A.' }]);
    expect(d.admin).toBeNull();
    expect(d.canExport).toBe(true);
  });
});

describe('everyone’s reports, against SQL', () => {
  const span = () => periodOf('30d', NOW);
  /** The board's scope: live leads, not the nurture desk's open subscribers. */
  const BOARD = sql`l.deleted_at is null and l.merged_into is null
    and (coalesce(tm.kind, '') <> 'nurture' or l.stage not in ('new', 'contacted'))`;

  it('counts every lead of the period by stage for a manager', async () => {
    const s = span();
    const expected = await sqlRows<{ stage: string; n: number }>(
      sql`select l.stage, count(*) as n from leads l left join teams tm on tm.id = l.assigned_team_id
          where ${BOARD} and l.created_at >= ${s.start} and l.created_at <= ${s.end} group by l.stage`,
    );
    const r = await report(manager, 'leads');
    const byStage = Object.fromEntries(expected.map((e) => [e.stage, Number(e.n)]));
    const keys = ['new', 'contacted', 'qualified', 'site_visit', 'negotiation', 'reserved', 'sold', 'lost'];
    expect(r.rows.map((b) => b.v)).toEqual(keys.map((k) => byStage[k] ?? 0));
    expect(r.total).toBe(expected.reduce((a, e) => a + Number(e.n), 0));
  });

  it('sums every sale and reservation of the period for a manager', async () => {
    const s = span();
    const [sales] = await sqlRows<{ n: number; v: number }>(
      sql`select count(*) as n, coalesce(sum(price_etb), 0) as v from sales
          where voided_at is null and sold_at >= ${s.start} and sold_at <= ${s.end}`,
    );
    const r = await report(manager, 'sales');
    expect(r.total).toBe(Number(sales!.n));
    expect(r.rows.map((b) => b.label)).toEqual(expect.arrayContaining(['Rep Agent', 'Other Agent']));
    const res = await sqlRows<{ status: string; n: number }>(
      sql`select status, count(*) as n from reservations where starts_at >= ${s.start} and starts_at <= ${s.end}
          group by status`,
    );
    const rr = await report(manager, 'reservations');
    const n = (st: string) => Number(res.find((x) => x.status === st)?.n ?? 0);
    expect(rr.rows.map((b) => b.v)).toEqual([n('active'), n('completed'), n('expired'), n('released')]);
  });

  it('counts every lost lead by reason for a manager', async () => {
    const s = span();
    const expected = await sqlRows<{ reason: string; n: number }>(
      sql`select l.lost_reason as reason, count(*) as n from leads l left join teams tm on tm.id = l.assigned_team_id
          where ${BOARD} and l.stage = 'lost' and l.created_at >= ${s.start} and l.created_at <= ${s.end}
          group by l.lost_reason`,
    );
    const r = await report(manager, 'lost');
    expect(r.total).toBe(expected.reduce((a, e) => a + Number(e.n), 0));
    expect(r.rows.find((b) => b.label === 'Budget too low')?.v).toBe(
      Number(expected.find((e) => e.reason === 'budget')?.n ?? 0),
    );
  });

  it('gives a manager’s agent filter exactly the agent’s own figures, in every report', async () => {
    for (const key of REPORT_KEYS) {
      const own = await report(agent, key);
      const filtered = await report(manager, key, { agent: `u:${agent.id}` });
      expect([key, filtered.rows, filtered.total]).toEqual([key, own.rows, own.total]);
    }
  });

  it('gives Marketing and Viewer everyone’s figures, as a manager sees them', async () => {
    for (const key of ['leads', 'source', 'sales', 'reservations'] as const) {
      const m = await report(manager, key);
      expect((await report(marketing, key)).rows).toEqual(m.rows);
      expect((await report(viewer, key)).rows).toEqual(m.rows);
    }
  });

  it('narrows every report to a project', async () => {
    expect(rowsOf(await report(agent, 'leads', { project: 'sarbet' })).filter((x) => x[1])).toEqual([
      ['Negotiation', 1, 'Rep A.'],
    ]);
    expect((await report(agent, 'leads', { project: 'bole' })).total).toBe(1); // A2, through its listing
    // Visits at Sarbet (the confirmed, cancelled, no-show and scheduled ones), not GS-P-0142's.
    expect((await report(agent, 'visits', { project: 'sarbet' })).rows.map((b) => b.v)).toEqual([0, 2, 1, 1]);
    // A project that doesn't exist is ignored.
    const d = await loadReports(conn.db, agent, query({ report: 'leads', project: 'nowhere' }), NOW);
    expect([d.query.project, d.report.total]).toEqual(['', 8]);
  });

  it('follows the period: the year to date, and a custom range', async () => {
    // + A9, 40 days ago, unless that was last year.
    const a9InYear = ago(40 * DAY) >= reportSpan('ytd', NOW).start;
    expect((await report(agent, 'leads', { period: 'ytd' })).total).toBe(a9InYear ? 9 : 8);
    const day = addisDate(ago(40 * DAY));
    const one = await report(agent, 'leads', { period: 'custom', from: day, to: day });
    expect([one.total, one.periodTitle]).toEqual([1, reportSpan('custom', NOW, day, day).title]);
    expect((await report(agent, 'sales', { period: 'custom', from: day, to: day })).rows).toEqual([
      expect.objectContaining({ label: 'Rep Agent', v: 1, extra: 'ETB 8M' }),
    ]);
  });
});

describe('CSV exports', () => {
  it('writes each report as its rows and their total, equal to the screen, and audits it', async () => {
    for (const user of [agent, manager]) {
      for (const key of REPORT_KEYS) {
        const q = query({ report: key });
        const shown = await buildReport(conn.db, { user, agentId: null }, q, NOW);
        const before = await conn.db.$count(t.auditEvents, eq(t.auditEvents.entityId, `report:${key}`));
        const res = await reportCsv(conn.db, user, q, NOW);
        const [head, ...lines] = parseCsv(res.csv);
        const totalLine = lines.pop()!;
        expect(head!.slice(0, 3)).toEqual([shown.view.dim, shown.view.measure, 'Share (%)']);
        expect(lines.map((l) => [l[0], Number(l[1])])).toEqual(shown.view.rows.map((b) => [b.label, b.v]));
        expect(totalLine.slice(0, 2)).toEqual(['Total', String(shown.view.total)]);
        expect(lines.reduce((a, l) => a + Number(l[1]), 0)).toBe(shown.view.total);
        expect([res.count, res.total]).toEqual([shown.view.rows.length, shown.view.total]);
        expect(res.filename).toMatch(
          new RegExp(`^galaxy-star-${key}-\\d{4}-\\d{2}-\\d{2}-to-\\d{4}-\\d{2}-\\d{2}\\.csv$`),
        );
        const [row] = await conn.db
          .select()
          .from(t.auditEvents)
          .where(eq(t.auditEvents.entityId, `report:${key}`))
          .orderBy(desc(t.auditEvents.id))
          .limit(1);
        expect(await conn.db.$count(t.auditEvents, eq(t.auditEvents.entityId, `report:${key}`))).toBe(before + 1);
        expect(row).toMatchObject({
          userId: user.id,
          action: 'report.exported',
          entity: 'report',
          after: { count: res.count, total: res.total },
        });
      }
    }
  });

  it('serves the CSV in the user’s scope: an agent’s file has their own sales only', async () => {
    const res = await call('GET /api/crm/reports/[report]/csv', agent.cookie, {
      path: '/api/crm/reports/sales/csv',
      query: `?agent=u:${other.id}`,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="galaxy-star-sales-/);
    expect([res.headers.get('x-row-count'), res.headers.get('x-report-total')]).toEqual(['1', '1']);
    const rows = parseCsv(await res.text());
    expect(rows).toEqual([
      ['Agent', 'Sales', 'Share (%)', 'Value (ETB)'],
      ['Rep Agent', '1', '100', '10000000'],
      ['Total', '1', '100'],
    ]);
    // The source report by campaign, with spend and costs as numbers.
    const src = parseCsv(
      await (
        await call('GET /api/crm/reports/[report]/csv', agent.cookie, {
          path: '/api/crm/reports/source/csv',
          query: '?by=campaign',
        })
      ).text(),
    );
    expect(src[0]).toEqual([
      'Campaign',
      'Leads',
      'Share (%)',
      'Qualified',
      'Site visits',
      'Reservations',
      'Sales',
      'Sales value (ETB)',
      'Spend (ETB)',
      'Cost per lead (ETB)',
      'Cost per qualified lead (ETB)',
      'Cost per sale (ETB)',
    ]);
    expect(src[2]).toEqual([
      'Sky Living',
      '2',
      '25',
      '1',
      '4',
      '1',
      '0',
      '0',
      String(expectedSpend),
      String(Math.round(expectedSpend / 2)),
      String(expectedSpend),
      '',
    ]);
    // An unknown report.
    expect(
      (await call('GET /api/crm/reports/[report]/csv', agent.cookie, { path: '/api/crm/reports/pdf/csv' })).status,
    ).toBe(404);
  });
});

// ── Users, roles & audit ────────────────────────────────────────────────────────────────────────────────────────

/** The emails written to the outbox for one recipient, newest last. */
function mailsTo(email: string): { subject: string; text: string }[] {
  return readdirSync(outbox)
    .sort()
    .map((f) => JSON.parse(readFileSync(join(outbox, f), 'utf8')) as { to: string; subject: string; text: string })
    .filter((m) => m.to === email);
}
const tokenIn = (text: string) => /\/admin\/invite\/([\w-]+)/.exec(text)![1]!;
const audits = (entityId: string, action: string) =>
  conn.db
    .select()
    .from(t.auditEvents)
    .where(and(eq(t.auditEvents.entityId, entityId), eq(t.auditEvents.action, action)))
    .orderBy(desc(t.auditEvents.id));

describe('the users table', () => {
  it('invites someone by email (validated), and they appear active once they accept', async () => {
    const bad = await call('POST /api/crm/users', admin.cookie, { body: { email: 'nope', name: ' ', role: 'owner' } });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({
      ok: false,
      error: 'invalid',
      errors: { email: 'Enter a valid email address.', name: 'Enter the person’s full name.', role: 'Choose a role.' },
    });
    const email = `invited.${randomBytes(4).toString('hex')}@example.test`;
    const res = await call('POST /api/crm/users', admin.cookie, {
      body: { email: email.toUpperCase(), name: 'Invited Person', role: 'sales_agent', teamId: 'sarbet' },
    });
    expect(res.status).toBe(201);
    expect(((await res.json()) as { message: string }).message).toMatch(
      /^Invitation sent to invited\..*@example\.test/,
    );
    const [mail] = mailsTo(email);
    expect(mail!.subject).toBe('Your invitation to the Galaxy Star CRM');
    expect(mail!.text).toContain('Rep Admin invited you to the Galaxy Star CRM as Sales Agent.');
    const [created] = await conn.db.select().from(t.users).where(eq(t.users.email, email));
    expect(await audits(created!.id, 'user.invited')).toHaveLength(1);

    let d = await loadReports(conn.db, admin, query({ q: 'Invited Person' }), NOW);
    expect(d.admin!.users.map((u) => [u.name, u.state, u.twoStep, u.role])).toEqual([
      ['Invited Person', 'invited', 'Off', 'sales_agent'],
    ]);
    expect(d.admin!.users[0]!.last).toMatch(/^invited · link valid until \d+ \w{3}/);
    // The same address again: it exists already (no second account), with a field error.
    const again = await call('POST /api/crm/users', admin.cookie, {
      body: { email, name: 'Invited Person', role: 'sales_agent' },
    });
    expect(again.status).toBe(200); // a pending invitation is sent again
    const accepted = await staff.acceptInvitation(conn.db, tokenIn(mailsTo(email).at(-1)!.text), {
      name: 'Invited Person',
      password: randomPassword(),
    });
    expect(accepted.ok).toBe(true);
    d = await loadReports(conn.db, admin, query({ q: email }), NOW);
    expect(d.admin!.users.map((u) => [u.state, u.last])).toEqual([['active', 'never']]);
    const exists = await call('POST /api/crm/users', admin.cookie, {
      body: { email, name: 'Invited Person', role: 'viewer' },
    });
    expect(exists.status).toBe(409);
    expect(await exists.json()).toMatchObject({
      error: 'exists',
      errors: { email: 'This person already has an account.' },
    });
  });

  it('resends an invitation with a new link (the old one stops working), audited', async () => {
    const invite = await staff.inviteUser(
      conn.db,
      { id: admin.id, role: 'super_admin' },
      {
        email: `resend.${randomBytes(4).toString('hex')}@example.test`,
        name: 'Resend Person',
        role: 'viewer',
      },
    );
    if (!invite.ok) throw new Error(invite.message);
    const res = await call('POST /api/crm/users/[id]/invite', admin.cookie, {
      path: `/api/crm/users/${invite.userId}/invite`,
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { message: string }).message).toMatch(/^A new invitation was sent to resend\./);
    expect((await staff.findInvitation(conn.db, invite.token)).status).toBe('invalid');
    expect((await staff.findInvitation(conn.db, tokenIn(mailsTo(invite.email).at(-1)!.text))).status).toBe('valid');
    expect(await audits(invite.userId, 'user.invite_resent')).toHaveLength(1);
  });

  it('changes a role (audited, shown in the audit log), never one’s own', async () => {
    const person = await staffUser('viewer', 'Liya Rolechange');
    const res = await call('POST /api/crm/users/[id]/role', admin.cookie, {
      path: `/api/crm/users/${person.id}/role`,
      body: { role: 'sales_agent' },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, message: 'Liya Rolechange is now Sales Agent' });
    expect((await audits(person.id, 'user.role_changed'))[0]).toMatchObject({
      userId: admin.id,
      before: { role: 'viewer' },
      after: { role: 'sales_agent' },
    });
    const log = await auditPage(conn.db, { au: 'user', q: 'Rolechange', auFrom: '', auTo: '', aup: 1 }, NOW);
    expect(log.rows[0]).toMatchObject({
      who: 'Rep A.',
      act: 'User change',
      pCls: 'p p-ok',
      rec: 'Liya Rolechange',
      det: 'Role Viewer / Management → Sales Agent',
    });
    const self = await call('POST /api/crm/users/[id]/role', admin.cookie, {
      path: `/api/crm/users/${admin.id}/role`,
      body: { role: 'viewer' },
    });
    expect(self.status).toBe(409);
    expect(await self.json()).toMatchObject({ error: 'self', message: 'You cannot change your own role.' });
    expect(
      (
        await call('POST /api/crm/users/[id]/role', admin.cookie, {
          path: `/api/crm/users/${person.id}/role`,
          body: { role: 'owner' },
        })
      ).status,
    ).toBe(400);
  });

  it('deactivates (signed out at once) and reactivates, never one’s own account; audited', async () => {
    const person = await staffUser('sales_agent', 'Deactivated Person');
    expect((await resolveCrmUser(new Headers({ cookie: person.cookie }), deps)).status).toBe('ok');
    const res = await call('POST /api/crm/users/[id]/deactivate', admin.cookie, {
      path: `/api/crm/users/${person.id}/deactivate`,
    });
    expect(await res.json()).toEqual({ ok: true, message: 'Deactivated Person is deactivated and signed out' });
    expect((await resolveCrmUser(new Headers({ cookie: person.cookie }), deps)).status).toBe('signed-out');
    const d = await loadReports(conn.db, admin, query({ q: 'Deactivated Person' }), NOW);
    expect(d.admin!.users.map((u) => [u.state, u.last])).toEqual([['inactive', 'deactivated']]);
    expect(await audits(person.id, 'user.deactivated')).toHaveLength(1);
    const back = await call('POST /api/crm/users/[id]/reactivate', admin.cookie, {
      path: `/api/crm/users/${person.id}/reactivate`,
    });
    expect(await back.json()).toEqual({ ok: true, message: 'Deactivated Person can sign in again' });
    expect(await audits(person.id, 'user.reactivated')).toHaveLength(1);
    const self = await call('POST /api/crm/users/[id]/deactivate', admin.cookie, {
      path: `/api/crm/users/${admin.id}/deactivate`,
    });
    expect([self.status, ((await self.json()) as { error: string }).error]).toEqual([409, 'self']);
  });

  it('resets 2-step login (signed out, enrolment again), audited', async () => {
    const person = await staffUser('sales_manager', 'Lost Phone');
    expect(await conn.db.$count(t.twoFactors, eq(t.twoFactors.userId, person.id))).toBe(1);
    const res = await call('POST /api/crm/users/[id]/two-factor/reset', admin.cookie, {
      path: `/api/crm/users/${person.id}/two-factor/reset`,
    });
    expect(res.status).toBe(200);
    expect(await conn.db.$count(t.twoFactors, eq(t.twoFactors.userId, person.id))).toBe(0);
    expect((await resolveCrmUser(new Headers({ cookie: person.cookie }), deps)).status).toBe('signed-out');
    expect(await audits(person.id, 'user.two_factor_reset')).toHaveLength(1);
  });

  it('marks the signed-in person and the last active Super Admin, whose role and account are locked', async () => {
    const others = await conn.db
      .select({ id: t.users.id })
      .from(t.users)
      .where(and(eq(t.users.role, 'super_admin'), eq(t.users.active, true), ne(t.users.id, admin.id)));
    await conn.db
      .update(t.users)
      .set({ active: false })
      .where(
        inArray(
          t.users.id,
          others.map((o) => o.id),
        ),
      );
    try {
      const d = await loadReports(conn.db, admin, query({ q: 'Rep Admin' }), NOW);
      expect(d.admin!.users.map((u) => [u.name, u.self, u.lastAdmin])).toEqual([['Rep Admin', true, true]]);
    } finally {
      await conn.db
        .update(t.users)
        .set({ active: true })
        .where(
          inArray(
            t.users.id,
            others.map((o) => o.id),
          ),
        );
    }
    const d = await loadReports(conn.db, admin, query({ q: 'Rep Admin' }), NOW);
    expect(d.admin!.users[0]).toMatchObject({ self: true, lastAdmin: false });
  });

  it('shows the users, matrix and audit log to a Super Admin only (not while viewing as another role)', async () => {
    const d = await loadReports(conn.db, admin, query(), NOW);
    expect(d.admin!.canManage).toBe(true);
    expect(d.admin!.matrix.roles).toEqual([
      'Super Admin',
      'Marketing',
      'Sales Manager',
      'Sales Agent',
      'Content Editor',
      'Viewer',
    ]);
    // The matrix is permissions.ts, cell for cell.
    const word = { full: 'Full', edit: 'Edit', own: 'Own', view: 'View', none: '—' } as const;
    expect(d.admin!.matrix.rows).toEqual(
      MODULES.map((m) => ({
        name: m.label,
        cells: MATRIX_ROLES.map((r) => ({ cls: `acc ${LEVELS[m.key][r]}`, label: word[LEVELS[m.key][r]] })),
      })),
    );
    expect(d.admin!.activeCount).toBe(await conn.db.$count(t.users, eq(t.users.active, true)));
    for (const user of [manager, agent, marketing, viewer]) {
      expect((await loadReports(conn.db, user, query(), NOW)).admin).toBeNull();
    }
    // A Super Admin viewing as an agent sees the agent's reports and no admin sections.
    const c = await sessionCookie(conn.db, admin.id, { secret: SECRET });
    const cookie = `${c.name}=${c.value}`;
    const me = await resolveCrmUser(new Headers({ cookie }), deps);
    if (me.status !== 'ok') throw new Error(me.status);
    expect((await startViewAs(conn.db, me.user, { role: 'sales_agent', userId: agent.id })).ok).toBe(true);
    const viewing = await resolveCrmUser(new Headers({ cookie }), deps);
    if (viewing.status !== 'ok') throw new Error(viewing.status);
    const v = await loadReports(conn.db, viewing.user, query({ report: 'leads' }), NOW);
    expect([v.admin, v.report.total, v.agents]).toEqual([null, 8, [{ value: '', label: 'Rep A.' }]]);
    // Read-only: a user change is refused while viewing as.
    expect(
      (await call('POST /api/crm/users', cookie, { body: { email: 'x@example.test', name: 'X', role: 'viewer' } }))
        .status,
    ).toBe(403);
  });
});

describe('the audit log viewer', () => {
  const page = (q: Partial<{ au: ReportsQuery['au']; q: string; auFrom: string; auTo: string; aup: number }>) =>
    auditPage(conn.db, { au: 'all', q: '', auFrom: '', auTo: '', aup: 1, ...q }, NOW);

  it('filters by the design’s groups', async () => {
    // An assignment in the inbox (a lead from before every period, so no report changes).
    const fresh = await lead({ createdAt: ago(400 * DAY) });
    const assigned = await call('POST /api/crm/leads/[id]/assign', manager.cookie, {
      path: `/api/crm/leads/${fresh}/assign`,
      body: { owner: `u:${other.id}` },
    });
    expect(assigned.status).toBe(200);
    const assign = await page({ au: 'assign' });
    expect(assign.rows[0]).toMatchObject({
      who: 'Rep M.',
      act: 'Assignment',
      rec: fresh,
      det: 'Unassigned → Other A.',
    });
    expect(
      assign.rows.every((r) => ['Assignment', 'Escalation', 'Lead created', 'Merge', 'Routing rule'].includes(r.act)),
    ).toBe(true);
    expect(assign.rows.every((r) => r.pCls === 'p p-warn')).toBe(true);
    const status = await page({ au: 'status', q: L.a5 });
    expect(status.rows.map((r) => [r.act, r.rec, r.det])).toEqual([
      ['Status change', L.a5, 'Site visit → Lost · Budget too low'],
    ]);
    const users = await page({ au: 'user' });
    expect(users.rows.every((r) => r.pCls === 'p p-ok')).toBe(true);
    const all = await page({});
    expect(all.total).toBeGreaterThanOrEqual(assign.total + status.total + users.total);
  });

  it('pages 25 at a time, newest first, and narrows to a date range', async () => {
    // Noon (Addis), ten days ago: the 30 events stay on one day.
    const noon = addisMidnight(ago(10 * DAY)).getTime() + 12 * HOUR;
    for (let i = 0; i < 30; i += 1) {
      await audit(conn.db, {
        actorId: admin.id,
        action: 'report.exported',
        entity: 'report',
        entityId: `PAGE-TEST-${String(i).padStart(2, '0')}`,
        after: { count: i },
        at: new Date(noon + i * 1000),
      });
    }
    const p1 = await page({ q: 'PAGE-TEST' });
    expect([p1.total, p1.pages, p1.page, p1.rows.length]).toEqual([30, 2, 1, AUDIT_PAGE_SIZE]);
    expect(p1.rows[0]).toMatchObject({ rec: 'PAGE-TEST-29', act: 'Export', det: 'CSV · 29 rows', who: 'Rep A.' });
    const p2 = await page({ q: 'PAGE-TEST', aup: 2 });
    expect(p2.rows.map((r) => r.rec)).toEqual([
      'PAGE-TEST-04',
      'PAGE-TEST-03',
      'PAGE-TEST-02',
      'PAGE-TEST-01',
      'PAGE-TEST-00',
    ]);
    // Past the last page: the last page.
    expect((await page({ q: 'PAGE-TEST', aup: 9 })).page).toBe(2);
    const day = addisDate(ago(10 * DAY));
    const inRange = await page({ q: 'PAGE-TEST', auFrom: day, auTo: day });
    expect(inRange.total).toBe(30);
    const before = addisDate(ago(11 * DAY));
    expect((await page({ q: 'PAGE-TEST', auFrom: before, auTo: before })).total).toBe(0);
    expect((await page({ q: 'PAGE-TEST nothing-matches' })).total).toBe(0);
  });

  it('exports what the filters show as CSV (all pages), audited', async () => {
    const res = await call('GET /api/crm/audit/export', admin.cookie, { query: '?q=PAGE-TEST' });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-row-count')).toBe('30');
    const [head, ...lines] = parseCsv(await res.text());
    expect(head).toEqual([
      'ID',
      'When (UTC)',
      'When (Addis Ababa)',
      'User',
      'Action',
      'Group',
      'Code',
      'Record',
      'Detail',
      'IP',
    ]);
    expect(lines).toHaveLength(30);
    expect(lines[0]!.slice(3, 9)).toEqual([
      'Rep Admin',
      'Export',
      'user',
      'report.exported',
      'PAGE-TEST-29',
      'CSV · 29 rows',
    ]);
    const [row] = await audits('audit_log', 'report.exported');
    expect(row).toMatchObject({ userId: admin.id, after: { count: 30, filters: { search: 'PAGE-TEST' } } });
    const direct = await auditCsv(conn.db, admin, { au: 'res', q: 'PAGE-TEST', auFrom: '', auTo: '' }, NOW);
    expect(direct.count).toBe(0);
    expect((await call('GET /api/crm/audit/export', manager.cookie)).status).toBe(403);
  });
});
