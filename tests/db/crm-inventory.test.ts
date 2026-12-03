// Units & reservations against the test database (plan Phase 3 "CrmInventory"; Req §6, §6.1; criterion 8): the seeded
// reservations; every transition (reserve, extend, release, confirm an expiry, mark sold from a reservation or
// directly, unsell with a reason) with its refusals per role and record; one active reservation per unit, even when two
// reserves race; the expiry job (flagged and told once, the unit kept Reserved until a manager decides); the "On
// website" switch; bulk creation (checked row by row, all or nothing, audited); the audit wording in the unit's trail
// and in CrmReports' log; the screen's data per role; and the Dashboard's and Reports' figures agreeing with the
// changes. Rebuilds DATABASE_URL_TEST before it starts.
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { connect, databaseUrl, dropEverything, runMigrations, type Connection } from '../../scripts/lib/db';
import { seed } from '../../scripts/seed';
import { DEFAULT_INVENTORY_QUERY, generateUnits, type InventoryQuery } from '../../src/lib/crm/inventory';
import { periodOf } from '../../src/lib/crm/period';
import { addisDate } from '../../src/lib/crm/time';
import type { CrmUser } from '../../src/server/auth/guards';
import type { Role } from '../../src/server/auth/permissions';
import * as t from '../../src/server/db/schema';
import { createUnits, previewUnits } from '../../src/server/inventory/bulk';
import { flagExpiredReservations } from '../../src/server/inventory/expiry';
import { loadInventory } from '../../src/server/inventory/screen';
import {
  confirmExpiry,
  extendReservation,
  markSold,
  releaseReservation,
  reserveUnit,
  setOnWebsite,
  unsellUnit,
  type InventoryOutcome,
} from '../../src/server/inventory/transitions';
import { setWebsiteRevalidator } from '../../src/server/inventory/website';
import { intake } from '../../src/server/leads/intake';
import { auditPage } from '../../src/server/reports/audit-log';
import { reservationFigures, salesFigures, unitFigures } from '../../src/server/reports/kpis';
import { buildReport } from '../../src/server/reports/reports';
import { makeStaff } from '../support/crm-auth';

const DAY = 86_400_000;
const NOW = new Date();
let conn: Connection;
let outbox: string;
/** The website refreshes each change asked for (tags), in order. */
const refreshed: string[][] = [];

beforeAll(async () => {
  outbox = mkdtempSync(join(tmpdir(), 'gs-mail-inventory-'));
  process.env.MAIL_OUTBOX = outbox;
  setWebsiteRevalidator((tags) => refreshed.push([...tags]));
  conn = connect(databaseUrl('test'));
  await dropEverything(conn);
  await runMigrations(conn);
  await seed(conn);
});
afterAll(async () => {
  setWebsiteRevalidator();
  await conn?.close();
  rmSync(outbox, { recursive: true, force: true });
});
afterEach(() => {
  refreshed.length = 0;
});

const asUser = (u: { id: string; name: string; email: string; role: Role }, readOnly = false): CrmUser => ({
  id: u.id,
  role: u.role,
  readOnly,
  actor: { id: u.id, name: u.name, email: u.email, role: u.role },
  viewAs: null,
  sessionId: 'test',
  twoFactorEnabled: true,
  ip: '127.0.0.1',
});
async function crmUser(role: Role, name?: string): Promise<CrmUser> {
  const u = await makeStaff(conn.db, role, { enrol: false, ...(name && { name }) });
  return asUser({ id: u.id, name: u.name, email: u.email, role });
}
const ok = (r: InventoryOutcome) => {
  expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
  return r as Extract<InventoryOutcome, { ok: true }>;
};
const refused = (r: InventoryOutcome | { ok: boolean }, status: number, error?: string) => {
  expect(r, JSON.stringify(r)).toMatchObject({ ok: false, status, ...(error && { error }) });
  return r as Extract<InventoryOutcome, { ok: false }>;
};

let counter = 0;
const freshPhone = () => `0917 ${String(300_000 + ++counter).padStart(6, '0')}`;
/** A website lead owned by `owner`, at `stage`. */
async function lead(owner: CrmUser | null, stage: t.LeadStage = 'negotiation'): Promise<string> {
  const res = await intake(
    conn.db,
    { form: 'brief', locale: 'en', page: '/properties', fields: { name: 'Unit Buyer', phone: freshPhone() } },
    { ip: `10.60.${Math.floor(++counter / 250)}.${counter % 250}`, userAgent: 'Mozilla/5.0 Chrome/141', siteHosts: [] },
  );
  const id = (res.body as { reference: string }).reference;
  await conn.db
    .update(t.leads)
    .set({ assignedUserId: owner?.id ?? null, stage, ...(stage === 'lost' && { lostReason: 'other' }) })
    .where(eq(t.leads.id, id));
  return id;
}
/** A unit of its own for one test (Bole Sky, 3 bed), Available. */
async function freshUnit(price = 21_400_000): Promise<{ id: string; code: string }> {
  const [type] = await conn.db
    .select({ id: t.unitTypes.id })
    .from(t.unitTypes)
    .where(and(eq(t.unitTypes.projectId, 'bole'), eq(t.unitTypes.label, '3 bed')));
  const id = randomUUID();
  const code = `QT-${++counter}-${randomUUID().slice(0, 4)}`;
  await conn.db
    .insert(t.units)
    .values({ id, projectId: 'bole', unitTypeId: type!.id, code, sizeM2: 168, priceEtb: price, status: 'available' });
  return { id, code };
}
const unit = async (id: string) => (await conn.db.select().from(t.units).where(eq(t.units.id, id)))[0]!;
const unitByCode = async (code: string) => (await conn.db.select().from(t.units).where(eq(t.units.code, code)))[0]!;
const leadRow = async (id: string) => (await conn.db.select().from(t.leads).where(eq(t.leads.id, id)))[0]!;
const reservationsOf = (unitId: string) =>
  conn.db
    .select()
    .from(t.reservations)
    .where(eq(t.reservations.unitId, unitId))
    .orderBy(desc(t.reservations.createdAt));
const auditOf = (unitId: string, action?: string) =>
  conn.db
    .select()
    .from(t.auditEvents)
    .where(
      and(
        eq(t.auditEvents.entity, 'unit'),
        eq(t.auditEvents.entityId, unitId),
        action ? eq(t.auditEvents.action, action) : undefined,
      ),
    )
    .orderBy(desc(t.auditEvents.id));
const notificationsOf = (userId: string, kind?: string) =>
  conn.db
    .select()
    .from(t.notifications)
    .where(and(eq(t.notifications.userId, userId), kind ? eq(t.notifications.kind, kind) : undefined));
const days = (n: number, from = NOW) => addisDate(new Date(from.getTime() + n * DAY));
const reserveBody = (leadId: string, agent: CrmUser, over: Record<string, unknown> = {}) => ({
  lead: leadId,
  startsOn: days(0),
  expiresOn: days(7),
  agent: `u:${agent.id}`,
  notes: 'Deposit TT-2041',
  ...over,
});
const screen = (user: CrmUser, q: Partial<InventoryQuery> = {}, now = NOW) =>
  loadInventory(conn.db, user, { ...DEFAULT_INVENTORY_QUERY, ...q }, now);

let admin: CrmUser;
let manager: CrmUser;
let agent: CrmUser;
let other: CrmUser;
let marketing: CrmUser;
let viewer: CrmUser;
let editor: CrmUser;
beforeAll(async () => {
  admin = await crmUser('super_admin');
  manager = await crmUser('sales_manager', 'Unit Manager');
  agent = await crmUser('sales_agent', 'Unit Agent');
  other = await crmUser('sales_agent', 'Other Agent');
  marketing = await crmUser('marketing');
  viewer = await crmUser('viewer');
  editor = await crmUser('content_editor');
});

describe('the seeded inventory', () => {
  it('has the design’s three reservations, each with its audit record on the unit', async () => {
    const active = await conn.db
      .select({ code: t.units.code, status: t.units.status, lead: t.reservations.leadId })
      .from(t.reservations)
      .innerJoin(t.units, eq(t.units.id, t.reservations.unitId))
      .where(eq(t.reservations.status, 'active'));
    expect(active.map((r) => [r.code, r.status, r.lead]).sort()).toEqual([
      ['B-0805', 'reserved', 'GS-000112'],
      ['D-1516', 'reserved', 'GS-000117'],
      ['V-07', 'reserved', 'GS-000101'],
    ]);
    const d1516 = await unitByCode('D-1516');
    const [created] = await auditOf(d1516.id, 'reservation.created');
    expect(created).toMatchObject({ after: { leadId: 'GS-000117', code: 'D-1516', status: 'reserved' } });
  });

  it('shows the page: tiles per project, chips, 50 units a page, the selected unit and its details', async () => {
    const d = await screen(manager, { unit: 'D-1516' });
    expect(d.projects).toHaveLength(13);
    const bole = d.projects.find((p) => p.id === 'bole')!;
    expect(bole).toMatchObject({ name: 'Bole Sky Residences', area: 'Bole' });
    expect(bole.av + bole.rs + bole.sd).toBe(144);
    expect(d.filters.map((f) => f.label)).toEqual(['All', 'Available', 'Reserved', 'Sold']);
    expect(d.filters[0]!.n).toBeGreaterThanOrEqual(1096);
    expect(d.filters[2]!.n).toBe(3);
    expect(d.rows).toHaveLength(50);
    expect(d.pages).toBeGreaterThan(20);
    const sel = d.details[d.selected!]!;
    expect(sel).toMatchObject({ code: 'D-1516', status: 'reserved', type: '4 bed duplex', m2: '236', price: '31.8' });
    expect(sel.reservation).toMatchObject({
      lead: 'Bethlehem Assefa · GS-000117',
      leadHref: '/admin/leads/GS-000117',
      agent: 'Hana G.',
      left: 'Expires in 3 days',
      expired: false,
    });
    expect(sel.audit.map((a) => a.t)).toEqual(['Available → Reserved', 'Unit created']);
    expect(sel.audit[0]!.s).toMatch(/· Hana G\. · for GS-000117$/);
    expect(sel.publicHref).toBe('/properties/GS-P-0150');
    expect(sel.can).toMatchObject({ reserve: false, release: true, extend: true, expire: false, sell: true });
    expect(d.expiring).toBe(2);
    expect(d.pastExpiry).toBe(0);
  });

  it('filters by project, status and search, and resolves a code two projects share', async () => {
    const reserved = await screen(manager, { status: 'reserved' });
    expect(reserved.rows.map((r) => r.code).sort()).toEqual(['B-0805', 'D-1516', 'V-07']);
    const bole = await screen(manager, { project: 'bole', status: 'reserved' });
    expect(bole.rows.map((r) => r.code)).toEqual(['D-1516']);
    expect(bole.projName).toBe('Bole Sky Residences');
    const search = await screen(manager, { q: 'PH-18' });
    expect(search.rows.map((r) => r.code)).toEqual(['PH-1801']);
    // "2B-001" is a code of several projects: the bare code picks the first in project order, `<project>:<code>` one.
    const bare = await screen(manager, { unit: '2B-001' });
    const exact = await screen(manager, { unit: 'bole:2B-001' });
    expect(exact.details[exact.selected!]).toMatchObject({ projectId: 'bole', key: 'bole:2B-001' });
    expect(bare.details[bare.selected!]!.code).toBe('2B-001');
  });
});

describe('reserve', () => {
  it('reserves an available unit for a lead: reservation, status, audit, lead stage, timeline, notifications, website', async () => {
    const u = await freshUnit();
    const leadId = await lead(agent);
    const r = ok(await reserveUnit(conn.db, manager, u.id, reserveBody(leadId, agent)));
    expect(r.status).toBe(201);
    expect(r.message).toMatch(
      new RegExp(`^${u.code} reserved for ${leadId} until .+ · the website now shows Reserved$`),
    );
    expect(r.unit).toMatchObject({
      status: 'reserved',
      reservation: { leadId, agent: 'Unit A.', left: expect.any(String) },
    });
    expect(r.audit[0]).toMatchObject({ t: 'Available → Reserved', s: `just now · Unit M. · for ${leadId}` });
    expect(r.patch).toEqual({ stage: 'reserved' });

    expect(await unit(u.id)).toMatchObject({ status: 'reserved' });
    const [res] = await reservationsOf(u.id);
    expect(res).toMatchObject({ leadId, agentId: agent.id, status: 'active', notes: 'Deposit TT-2041' });
    expect(res!.id).toMatch(/^RS-\d{4}$/);
    expect(res!.expiresAt.getTime()).toBeGreaterThan(NOW.getTime() + 7 * DAY - 86_400_000);
    const [row] = await auditOf(u.id, 'reservation.created');
    expect(row).toMatchObject({
      userId: manager.actor.id,
      before: { status: 'available' },
      after: { status: 'reserved', leadId, agentId: agent.id, reservationId: res!.id },
    });
    expect(await leadRow(leadId)).toMatchObject({ stage: 'reserved' });
    const stageAudit = await conn.db
      .select()
      .from(t.auditEvents)
      .where(and(eq(t.auditEvents.entityId, leadId), eq(t.auditEvents.action, 'lead.stage_changed')));
    expect(stageAudit.at(-1)).toMatchObject({ before: { stage: 'negotiation' }, after: { stage: 'reserved' } });
    const acts = await conn.db.select().from(t.leadActivities).where(eq(t.leadActivities.leadId, leadId));
    expect(acts.map((a) => a.kind)).toEqual(expect.arrayContaining(['reservation', 'stage_change']));
    expect(await notificationsOf(agent.id, 'reservation')).toHaveLength(1);
    expect(refreshed).toEqual([['listings', 'projects']]);
  });

  it('refuses a unit that isn’t available, a lost lead, bad dates and the roles that can’t change a status', async () => {
    const u = await freshUnit();
    const l1 = await lead(agent);
    ok(await reserveUnit(conn.db, manager, u.id, reserveBody(l1, agent)));
    refused(await reserveUnit(conn.db, manager, u.id, reserveBody(await lead(agent), agent)), 409, 'not_available');

    const u2 = await freshUnit();
    refused(
      await reserveUnit(conn.db, manager, u2.id, reserveBody(await lead(agent, 'lost'), agent)),
      409,
      'lead_lost',
    );
    const bad = refused(
      await reserveUnit(conn.db, manager, u2.id, reserveBody(await lead(agent), agent, { expiresOn: days(-1) })),
      400,
    );
    expect(bad.errors).toMatchObject({ expiresOn: 'Choose an expiry date from today on.' });
    refused(
      await reserveUnit(conn.db, manager, u2.id, reserveBody(await lead(agent), agent, { startsOn: days(2) })),
      400,
    );
    refused(
      await reserveUnit(conn.db, manager, u2.id, reserveBody(await lead(agent), agent, { expiresOn: days(400) })),
      400,
    );
    // Not a sales person as the agent.
    refused(await reserveUnit(conn.db, manager, u2.id, reserveBody(await lead(agent), marketing)), 400);
    for (const who of [marketing, viewer, editor, asUser({ ...admin.actor }, true)]) {
      refused(await reserveUnit(conn.db, who, u2.id, reserveBody(await lead(agent), agent)), 403, 'forbidden');
    }
    expect(await unit(u2.id)).toMatchObject({ status: 'available' });
    expect(refreshed).toHaveLength(1);
  });

  it('lets a Sales Agent reserve for their own leads only, as the responsible agent', async () => {
    const u = await freshUnit();
    refused(await reserveUnit(conn.db, agent, u.id, reserveBody(await lead(other), other)), 403);
    const own = await lead(agent);
    // The agent field is theirs whatever is sent.
    ok(await reserveUnit(conn.db, agent, u.id, reserveBody(own, other)));
    expect((await reservationsOf(u.id))[0]).toMatchObject({ agentId: agent.id, leadId: own });
  });

  it('allows one active reservation per unit, even when two reserves race', async () => {
    const u = await freshUnit();
    const [l1, l2] = [await lead(agent), await lead(other)];
    const [a, b] = await Promise.all([
      reserveUnit(conn.db, manager, u.id, reserveBody(l1, agent)),
      reserveUnit(conn.db, admin, u.id, reserveBody(l2, other)),
    ]);
    const results = [a, b].map((r) => (r.ok ? 201 : r.status)).sort();
    expect(results).toEqual([201, 409]);
    const active = (await reservationsOf(u.id)).filter((r) => r.status === 'active');
    expect(active).toHaveLength(1);
  });
});

describe('extend, release and expiry', () => {
  it('extends by 7 days and tells the expiry job to tell again', async () => {
    const u = await freshUnit();
    const leadId = await lead(agent);
    ok(await reserveUnit(conn.db, manager, u.id, reserveBody(leadId, agent)));
    const [before] = await reservationsOf(u.id);
    await conn.db.update(t.reservations).set({ expiryNotifiedAt: NOW }).where(eq(t.reservations.id, before!.id));
    const r = ok(await extendReservation(conn.db, agent, u.id, {}));
    expect(r.audit[0]!.t).toBe('Reservation extended by 7 days');
    const [after] = await reservationsOf(u.id);
    expect(after!.expiresAt.getTime() - before!.expiresAt.getTime()).toBe(7 * DAY);
    expect(after!.expiryNotifiedAt).toBeNull();
    expect(await auditOf(u.id, 'reservation.extended')).toHaveLength(1);
    // Another agent's reservation isn't theirs to extend; nothing to extend on an available unit.
    refused(await extendReservation(conn.db, other, u.id, {}), 403);
    refused(await extendReservation(conn.db, manager, (await freshUnit()).id, {}), 409, 'no_reservation');
    expect(refreshed).toHaveLength(1); // the reservation only: an extension changes no status
  });

  it('releases behind the dialog: Available again, the lead back to Negotiation, the reason kept', async () => {
    const u = await freshUnit();
    const leadId = await lead(agent, 'qualified');
    ok(await reserveUnit(conn.db, agent, u.id, reserveBody(leadId, agent)));
    refused(await releaseReservation(conn.db, other, u.id, {}), 403);
    refused(await releaseReservation(conn.db, viewer, u.id, {}), 403);
    const r = ok(await releaseReservation(conn.db, agent, u.id, { reason: 'Customer withdrew' }));
    expect(r.message).toBe(`${u.code} released · the website now shows Available`);
    expect(r.audit[0]).toMatchObject({ t: 'Reserved → Available' });
    expect(r.audit[0]!.s).toMatch(/released · Customer withdrew$/);
    expect(await unit(u.id)).toMatchObject({ status: 'available' });
    expect((await reservationsOf(u.id))[0]).toMatchObject({
      status: 'released',
      closedBy: agent.actor.id,
      closeReason: 'Customer withdrew',
    });
    expect(await leadRow(leadId)).toMatchObject({ stage: 'negotiation' });
    expect(refreshed).toHaveLength(2);
  });

  it('keeps an expired reservation Reserved, tells the agent and the managers once, and a manager confirms it', async () => {
    const u = await freshUnit();
    const leadId = await lead(agent);
    ok(await reserveUnit(conn.db, manager, u.id, reserveBody(leadId, agent)));
    const [res] = await reservationsOf(u.id);
    await conn.db
      .update(t.reservations)
      .set({ startsAt: new Date(NOW.getTime() - 10 * DAY), expiresAt: new Date(NOW.getTime() - 3_600_000) })
      .where(eq(t.reservations.id, res!.id));

    const managers = await conn.db
      .select({ id: t.users.id })
      .from(t.users)
      .where(and(eq(t.users.role, 'sales_manager'), eq(t.users.active, true)));
    const mailsBefore = readdirSync(outbox).length;
    const first = await flagExpiredReservations(conn.db, NOW);
    expect(first.reservations).toContain(res!.id);
    const again = await flagExpiredReservations(conn.db, NOW);
    expect(again.reservations).not.toContain(res!.id);
    expect(await notificationsOf(agent.id, 'reservation.expired')).toHaveLength(1);
    expect(await notificationsOf(manager.id, 'reservation.expired')).toHaveLength(1);
    expect(
      await conn.db
        .select()
        .from(t.notifications)
        .where(
          and(
            eq(t.notifications.kind, 'reservation.expired'),
            inArray(
              t.notifications.userId,
              managers.map((m) => m.id),
            ),
          ),
        ),
    ).toHaveLength(managers.length * first.flagged);
    const mails = readdirSync(outbox)
      .slice(mailsBefore)
      .map((f) => JSON.parse(readFileSync(join(outbox, f), 'utf8')) as { to: string; subject: string; text: string });
    const mine = mails.filter((m) => m.subject.includes(u.code));
    expect(mine.map((m) => m.to).sort()).toEqual(expect.arrayContaining([agent.actor.email, manager.actor.email]));
    expect(mine[0]!.text).toMatch(/still shows Reserved on the website/);

    // Still Reserved, flagged on the screen.
    expect(await unit(u.id)).toMatchObject({ status: 'reserved' });
    expect((await reservationsOf(u.id))[0]).toMatchObject({ status: 'active' });
    const d = await screen(manager, { unit: `bole:${u.code}` });
    expect(d.details[u.id]!.reservation).toMatchObject({ expired: true, left: 'Expired: awaiting decision' });
    expect(d.details[u.id]!.can).toMatchObject({ expire: true, extend: true });
    expect(d.pastExpiry).toBeGreaterThanOrEqual(1);
    const agentView = await screen(agent, { unit: `bole:${u.code}` });
    expect(agentView.details[u.id]!.can).toMatchObject({ expire: false, extend: false, release: true });

    // An agent can't decide; a manager confirms: the unit is Available everywhere.
    refused(await confirmExpiry(conn.db, agent, u.id), 403);
    refused(await extendReservation(conn.db, agent, u.id, {}), 403);
    const r = ok(await confirmExpiry(conn.db, manager, u.id));
    expect(r.message).toBe(`${u.code}’s reservation expired · the website now shows Available`);
    expect(await unit(u.id)).toMatchObject({ status: 'available' });
    expect((await reservationsOf(u.id))[0]).toMatchObject({ status: 'expired', closedBy: manager.actor.id });
    expect(await auditOf(u.id, 'reservation.expired')).toHaveLength(1);
    expect(await leadRow(leadId)).toMatchObject({ stage: 'negotiation' });
  });

  it('refuses to confirm an expiry that hasn’t come, and lets a manager extend an expired one from today', async () => {
    const u = await freshUnit();
    ok(await reserveUnit(conn.db, manager, u.id, reserveBody(await lead(agent), agent)));
    refused(await confirmExpiry(conn.db, manager, u.id), 409, 'not_expired');
    const [res] = await reservationsOf(u.id);
    await conn.db
      .update(t.reservations)
      .set({ startsAt: new Date(NOW.getTime() - 9 * DAY), expiresAt: new Date(NOW.getTime() - 2 * DAY) })
      .where(eq(t.reservations.id, res!.id));
    ok(await extendReservation(conn.db, manager, u.id, { days: 7 }));
    const [after] = await reservationsOf(u.id);
    expect(addisDate(after!.expiresAt)).toBe(days(7));
  });
});

describe('sold and unsold', () => {
  it('sells a reserved unit to its reservation’s lead: the sale, the reservation completed, the lead Sold', async () => {
    const u = await freshUnit(30_000_000);
    const leadId = await lead(agent);
    ok(await reserveUnit(conn.db, manager, u.id, reserveBody(leadId, agent)));
    refused(await markSold(conn.db, other, u.id, {}), 403);
    const r = ok(await markSold(conn.db, agent, u.id, { lead: 'GS-999999' }));
    expect(r.unit).toMatchObject({ status: 'sold', reservation: null });
    expect(r.audit[0]).toMatchObject({ t: 'Reserved → Sold' });
    const [sale] = await conn.db.select().from(t.sales).where(eq(t.sales.unitId, u.id));
    const [res] = await reservationsOf(u.id);
    expect(sale).toMatchObject({ leadId, agentId: agent.id, reservationId: res!.id, priceEtb: 30_000_000 });
    expect(res).toMatchObject({ status: 'completed' });
    expect(await unit(u.id)).toMatchObject({ status: 'sold' });
    expect(await leadRow(leadId)).toMatchObject({ stage: 'sold' });
    refused(await markSold(conn.db, manager, u.id, {}), 409, 'already_sold');
    refused(await reserveUnit(conn.db, manager, u.id, reserveBody(await lead(agent), agent)), 409, 'not_available');
  });

  it('sells an available unit directly: a manager with or without a lead, an agent only to their own lead', async () => {
    const u = await freshUnit();
    ok(await markSold(conn.db, manager, u.id, {}));
    expect((await conn.db.select().from(t.sales).where(eq(t.sales.unitId, u.id)))[0]).toMatchObject({
      leadId: null,
      agentId: manager.actor.id,
    });
    const u2 = await freshUnit();
    refused(await markSold(conn.db, agent, u2.id, {}), 400);
    refused(await markSold(conn.db, agent, u2.id, { lead: await lead(other) }), 403);
    const own = await lead(agent, 'contacted');
    ok(await markSold(conn.db, agent, u2.id, { lead: own }));
    expect(await leadRow(own)).toMatchObject({ stage: 'sold' });
    for (const who of [marketing, viewer, editor]) refused(await markSold(conn.db, who, u2.id, {}), 403);
  });

  it('unsells with a reason, for Sales Manager and above: the sale voided, the unit Available, the lead back', async () => {
    const u = await freshUnit();
    const leadId = await lead(agent);
    ok(await reserveUnit(conn.db, manager, u.id, reserveBody(leadId, agent)));
    ok(await markSold(conn.db, manager, u.id, {}));
    refused(await unsellUnit(conn.db, agent, u.id, { reason: 'Mistake' }), 403);
    refused(await unsellUnit(conn.db, manager, u.id, {}), 400, 'reason_required');
    refused(await unsellUnit(conn.db, manager, u.id, { reason: '   ' }), 400, 'reason_required');
    const r = ok(await unsellUnit(conn.db, manager, u.id, { reason: 'Recorded on the wrong unit' }));
    expect(r.audit[0]).toMatchObject({ t: 'Sold → Available' });
    expect(r.audit[0]!.s).toMatch(/Recorded on the wrong unit$/);
    const [sale] = await conn.db.select().from(t.sales).where(eq(t.sales.unitId, u.id));
    expect(sale).toMatchObject({ voidReason: 'Recorded on the wrong unit' });
    expect(sale!.voidedAt).not.toBeNull();
    expect(await unit(u.id)).toMatchObject({ status: 'available' });
    expect(await leadRow(leadId)).toMatchObject({ stage: 'negotiation' });
    expect((await auditOf(u.id, 'unit.unsold'))[0]).toMatchObject({ after: { reason: 'Recorded on the wrong unit' } });
    refused(await unsellUnit(conn.db, manager, u.id, { reason: 'Again' }), 409, 'not_sold');
    // A unit sold before the CRM (no sale row) goes back too.
    const b1203 = await unitByCode('B-1203');
    ok(await unsellUnit(conn.db, admin, b1203.id, { reason: 'Sample correction' }));
    expect(await unit(b1203.id)).toMatchObject({ status: 'available' });
  });
});

describe('the "On website" switch', () => {
  it('publishes or hides a listed unit’s listing, or the unit itself; Content Editors may, agents may not', async () => {
    const pk = await unitByCode('PH-1801');
    refused(await setOnWebsite(conn.db, agent, pk.id, { live: false }), 403);
    refused(await setOnWebsite(conn.db, marketing, pk.id, { live: false }), 403);
    const r = ok(await setOnWebsite(conn.db, editor, pk.id, { live: false }));
    expect(r.audit[0]).toMatchObject({ t: 'Hidden from website' });
    expect((await conn.db.select().from(t.listings).where(eq(t.listings.unitId, pk.id)))[0]).toMatchObject({
      published: false,
    });
    ok(await setOnWebsite(conn.db, manager, pk.id, { live: true }));
    expect((await conn.db.select().from(t.listings).where(eq(t.listings.unitId, pk.id)))[0]).toMatchObject({
      published: true,
    });
    const plain = await freshUnit();
    ok(await setOnWebsite(conn.db, admin, plain.id, { live: false }));
    expect(await unit(plain.id)).toMatchObject({ onWebsite: false, status: 'available' });
    expect((await auditOf(plain.id, 'unit.visibility_changed'))[0]).toMatchObject({ after: { live: false } });
    expect(refreshed).toHaveLength(3);
  });
});

describe('bulk creation', () => {
  const csv = (rows: string[]) => ['project,code,unit_type,building,floor,size_m2,price_etb', ...rows].join('\r\n');

  it('checks every row and writes nothing', async () => {
    const before = await conn.db.$count(t.units);
    const r = await previewUnits(conn.db, manager, {
      mode: 'csv',
      csv: csv([
        'sarbet,Z-0101,2 bed,Tower Z,1,112,12.9M',
        'Sarbet Heights,Z-0102,2 bed,,1,,',
        'sarbet,B-0804,2 bed,,8,,',
        'nowhere,Z-0103,2 bed,,1,,',
        'sarbet,Z-0104,9 bed,,1,,',
        'sarbet,Z-0101,2 bed,,1,,',
        'sarbet,bad code!,2 bed,,1,,',
        'sarbet,Z-0105,2 bed,,300,,',
        'sarbet,Z-0106,2 bed,,1,-4,',
        'sarbet,Z-0107,2 bed,,1,,twelve',
      ]),
    });
    expect(r).toMatchObject({ ok: true, valid: 2, invalid: 8 });
    const errors = (r as { lines: { line: number; error: string | null }[] }).lines.map((l) => l.error);
    expect(errors).toEqual([
      null,
      null,
      'Sarbet Heights already has a unit B-0804.',
      'No project “nowhere”.',
      expect.stringMatching(/^Sarbet Heights has no unit type “9 bed” \(.*2 bed.*\)\.$/),
      'Z-0101 is also on line 2.',
      'Use letters, digits and - . _ / in the code (32 at most).',
      'Choose a floor from −5 to 200.',
      'The size is in m², e.g. 112 or 112.5.',
      'The price is in birr, e.g. 12900000 or 12.9M.',
    ]);
    expect(await conn.db.$count(t.units)).toBe(before);
  });

  it('adds every row or none, all Available, each audited; refuses the roles without catalogue access', async () => {
    const before = await conn.db.$count(t.units);
    const bad = await createUnits(conn.db, manager, {
      mode: 'csv',
      csv: csv(['sarbet,Y-0101,2 bed,,1,,', 'sarbet,Y-0102,9 bed,,1,,']),
    });
    expect(bad).toMatchObject({ ok: false, status: 400, error: 'invalid_rows' });
    expect(await conn.db.$count(t.units)).toBe(before);

    const good = await createUnits(conn.db, editor, {
      mode: 'generator',
      project: 'sarbet',
      type: '2 bed',
      building: 'Tower Y',
      floorFrom: 1,
      floorTo: 3,
      perFloor: 4,
      pattern: 'Y-{floor}{n}',
      size: '',
      price: '13.2M',
    });
    expect(good).toMatchObject({ ok: true, status: 201, created: 12 });
    const made = await conn.db
      .select()
      .from(t.units)
      .where(and(eq(t.units.projectId, 'sarbet'), eq(t.units.building, 'Tower Y')));
    expect(made.map((m) => m.code).sort()).toEqual([
      'Y-0101',
      'Y-0102',
      'Y-0103',
      'Y-0104',
      'Y-0201',
      'Y-0202',
      'Y-0203',
      'Y-0204',
      'Y-0301',
      'Y-0302',
      'Y-0303',
      'Y-0304',
    ]);
    expect(made.every((m) => m.status === 'available' && m.priceEtb === 13_200_000 && m.floor !== null)).toBe(true);
    expect(Number(made[0]!.sizeM2)).toBeGreaterThan(0); // the unit type's size
    const audits = await conn.db
      .select()
      .from(t.auditEvents)
      .where(
        and(
          eq(t.auditEvents.action, 'unit.created'),
          inArray(
            t.auditEvents.entityId,
            made.map((m) => m.id),
          ),
        ),
      );
    expect(audits).toHaveLength(12);
    expect(audits[0]).toMatchObject({ userId: editor.actor.id, after: { source: 'generator' } });
    expect(refreshed).toHaveLength(1);
    // The same codes again: every row refused.
    const again = await previewUnits(conn.db, manager, {
      mode: 'generator',
      project: 'sarbet',
      type: '2 bed',
      floorFrom: 1,
      floorTo: 1,
      perFloor: 2,
      pattern: 'Y-{floor}{n}',
    });
    expect(again).toMatchObject({ ok: true, valid: 0, invalid: 2 });

    for (const who of [agent, marketing, viewer]) {
      expect(await createUnits(conn.db, who, { mode: 'csv', csv: csv(['sarbet,X-1,2 bed,,,,']) })).toMatchObject({
        status: 403,
      });
    }
  });

  it('generates codes from the pattern and refuses impossible ranges', () => {
    const rows = generateUnits({
      project: 'p',
      type: 't',
      building: 'B',
      floorFrom: -1,
      floorTo: 1,
      perFloor: 2,
      pattern: '{building}-{floor}{n}',
      size: '',
      price: '',
    });
    expect(Array.isArray(rows) && rows.map((r) => r.code)).toEqual([
      'B-B101',
      'B-B102',
      'B-0001',
      'B-0002',
      'B-0101',
      'B-0102',
    ]);
    expect(
      generateUnits({
        project: 'p',
        type: 't',
        building: '',
        floorFrom: 1,
        floorTo: 300,
        perFloor: 1,
        pattern: 'A{floor}',
        size: '',
        price: '',
      }),
    ).toMatchObject({ error: expect.stringMatching(/floors from/) });
    expect(
      generateUnits({
        project: 'p',
        type: 't',
        building: '',
        floorFrom: 1,
        floorTo: 40,
        perFloor: 60,
        pattern: 'A{floor}{n}',
        size: '',
        price: '',
      }),
    ).toMatchObject({ error: expect.stringMatching(/at most 2000/) });
  });
});

describe('the audit trail and the log', () => {
  it('words every change on the unit, and CrmReports’ log names the unit by its code', async () => {
    const u = await freshUnit();
    const leadId = await lead(agent);
    ok(await reserveUnit(conn.db, manager, u.id, reserveBody(leadId, agent)));
    ok(await extendReservation(conn.db, manager, u.id, {}));
    ok(await releaseReservation(conn.db, manager, u.id, {}));
    ok(await markSold(conn.db, manager, u.id, {}));
    ok(await unsellUnit(conn.db, manager, u.id, { reason: 'Typo' }));
    ok(await setOnWebsite(conn.db, manager, u.id, { live: false }));
    const d = await screen(manager, { unit: `bole:${u.code}` });
    expect(d.details[u.id]!.audit.map((a) => a.t)).toEqual([
      'Hidden from website',
      'Sold → Available',
      'Available → Sold',
      'Reserved → Available',
      'Reservation extended by 7 days',
      'Available → Reserved',
      'Unit created',
    ]);
    const log = await auditPage(conn.db, { au: 'res', q: u.code, auFrom: '', auTo: '', aup: 1 }, NOW);
    expect(log.rows.map((r) => [r.act, r.rec])).toEqual([
      ['Website', u.code],
      ['Unit status', u.code],
      ['Unit status', u.code],
      ['Reservation', u.code],
      ['Reservation', u.code],
      ['Reservation', u.code],
    ]);
    expect(log.rows.map((r) => r.det)).toEqual([
      'Hidden from the website',
      'Sale voided · returned to Available · Typo',
      'Available → Sold · ETB 21.4M',
      'Released · returned to Available',
      expect.stringMatching(/^Extended by 7 days · until \d+ \w{3}$/),
      expect.stringMatching(new RegExp(`^Reserved for ${leadId} until \\d+ \\w{3}$`)),
    ]);
  });
});

describe('scope per role', () => {
  it('names another agent’s lead by its ID only, narrows the tiles and the expiry alert to the agent’s own', async () => {
    const u = await freshUnit();
    const theirs = await lead(other);
    ok(await reserveUnit(conn.db, manager, u.id, reserveBody(theirs, other)));
    const mine = await screen(agent, { unit: `bole:${u.code}` });
    expect(mine.details[u.id]!.reservation).toMatchObject({ lead: theirs, leadHref: null });
    expect(mine.details[u.id]!.can).toMatchObject({ release: false, extend: false, sell: false, website: false });
    expect(mine.perms).toMatchObject({ status: true, decide: false, unsell: false, website: false, create: false });
    expect(mine.agents).toEqual([{ value: `u:${agent.id}`, label: 'Unit Agent' }]);
    expect(mine.leads.every((l) => l.ownerId === agent.id)).toBe(true);
    const theirsView = await screen(other, { unit: `bole:${u.code}` });
    expect(theirsView.details[u.id]!.reservation).toMatchObject({ lead: `Unit Buyer · ${theirs}` });
    expect(theirsView.details[u.id]!.can).toMatchObject({ release: true, extend: true, sell: true });

    for (const who of [marketing, viewer]) {
      const d = await screen(who, { unit: `bole:${u.code}` });
      expect(d.perms).toMatchObject({ status: false, decide: false, unsell: false });
      expect(d.leads).toEqual([]);
      expect(Object.values(d.details[u.id]!.can).filter(Boolean)).toEqual([]);
    }
    const edit = await screen(editor, { unit: `bole:${u.code}` });
    expect(edit.perms).toMatchObject({ status: false, website: true, create: true });
  });
});

describe('the Dashboard and Reports agree', () => {
  it('counts reservations, sales and unit statuses from the same records', async () => {
    const lens = { user: manager, agentId: null };
    const period = periodOf('30d', new Date());
    const [resBefore, salesBefore, unitsBefore] = await Promise.all([
      reservationFigures(conn.db, lens, new Date()),
      salesFigures(conn.db, lens, period),
      unitFigures(conn.db),
    ]);
    const u = await freshUnit(25_000_000);
    const leadId = await lead(agent);
    ok(await reserveUnit(conn.db, manager, u.id, reserveBody(leadId, agent, { expiresOn: days(3) })));
    const resAfter = await reservationFigures(conn.db, lens, new Date());
    expect(resAfter.active).toBe(resBefore.active + 1);
    expect(resAfter.expiring).toBe(resBefore.expiring + 1);
    const inv = await screen(manager);
    expect(inv.expiring).toBe(resAfter.expiring);
    expect(inv.pastExpiry).toBe(resAfter.expired);

    ok(await markSold(conn.db, manager, u.id, {}));
    const now = new Date();
    const [salesAfter, unitsAfter, report, salesReport] = await Promise.all([
      salesFigures(conn.db, lens, periodOf('30d', now)),
      unitFigures(conn.db),
      buildReport(
        conn.db,
        lens,
        { report: 'reservations', period: '30d', from: '', to: '', by: 'source', touch: 'first' },
        now,
      ),
      buildReport(
        conn.db,
        lens,
        { report: 'sales', period: '30d', from: '', to: '', by: 'source', touch: 'first' },
        now,
      ),
    ]);
    expect(salesAfter.count).toBe(salesBefore.count + 1);
    expect(salesAfter.value).toBe(salesBefore.value + 25_000_000);
    expect(unitsAfter.total).toBe(unitsBefore.total + 1);
    expect(unitsAfter.sold).toBe(unitsBefore.sold + 1);
    const converted = report.rows.find((r) => r.label === 'Converted to sale')!;
    expect(converted.v).toBeGreaterThanOrEqual(1);
    const total = salesReport.rows.reduce((n, r) => n + r.v, 0);
    expect(total).toBe(salesAfter.count);
  });
});
