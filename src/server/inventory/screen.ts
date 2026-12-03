// Units & reservations (design/CrmInventory.dc.html): everything the screen shows, from MySQL, in the user's scope.
// - the project tiles: each project's units by status (units.status: the single source of truth) and its leads and
//   site visits of the last 30 days (the user's own for "Own records");
// - the table: the units of the chosen project, status and search, 50 a page, with their listing's views, the
//   enquiries (leads about the listing) and site visits, and whether they are on the website;
// - the selected unit (`?unit=`), and the details of every unit on the page (a click shows one at once): its
//   reservation, its audit trail, the website preview, what the user may do;
// - the reserve dialog's leads and agents, the expiry alert, the sync line, the "Add unit" projects.
import 'server-only';
import { and, asc, count, desc, eq, gte, inArray, like, lte, max, notInArray, or, sql, type SQL } from 'drizzle-orm';
import {
  PAGE_SIZE,
  STATUS_FILTERS,
  inventoryHref,
  m2Text,
  parseUnitKey,
  priceM,
  unitKey,
  type InventoryData,
  type InventoryQuery,
  type LeadOption,
  type ProjectTile,
  type UnitDetail,
  type UnitRow,
} from '@/lib/crm/inventory';
import { addisAt, addisDate, agoText } from '@/lib/crm/time';
import type { CrmUser } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { DbOrTx } from '@/server/db/types';
import { scopeWhere } from '@/server/leads/inbox';
import { leadsIn, reservationsIn, visitsIn, type Lens } from '@/server/reports/kpis';
import { bulkProjects } from './bulk';
import { activeReservations, reservationInfo, unitPerms, unitTrails } from './views';

const DAY = 86_400_000;
const likeText = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const pct = (n: number, total: number) => (total ? ((n / total) * 100).toFixed(1) : '0.0');

/** Another project has a unit with this code (the URL then names the project: `bole:2B-001`). */
const sharedCode = sql<number>`exists(select 1 from units u2 where u2.code = ${t.units.code} and u2.project_id <> ${t.units.projectId})`;

/** The top bar's search: the unit's code, building, floor ("12", "floor 12"), type, or its project's name or area. */
function searchWhere(q: string): SQL | undefined {
  const text = q.trim();
  if (!text) return undefined;
  const floor = /^(?:floor\s*)?(-?\d{1,3})$/i.exec(text)?.[1];
  const w = likeText(text);
  return or(
    like(t.units.code, w),
    like(t.units.building, w),
    like(t.unitTypes.label, w),
    like(t.projects.name, w),
    like(t.projects.area, w),
    floor !== undefined ? eq(t.units.floor, Number(floor)) : undefined,
  );
}

async function projectTiles(db: DbOrTx, lens: Lens, now: Date): Promise<ProjectTile[]> {
  const since = new Date(now.getTime() - 30 * DAY);
  const [units, leads, visits] = await Promise.all([
    db
      .select({
        id: t.projects.id,
        name: t.projects.name,
        area: t.projects.area,
        av: sql<number>`sum(${t.units.status} = 'available')`.mapWith(Number),
        rs: sql<number>`sum(${t.units.status} = 'reserved')`.mapWith(Number),
        sd: sql<number>`sum(${t.units.status} = 'sold')`.mapWith(Number),
      })
      .from(t.projects)
      .innerJoin(t.units, eq(t.units.projectId, t.projects.id))
      .groupBy(t.projects.id, t.projects.name, t.projects.area, t.projects.sortOrder)
      .orderBy(asc(t.projects.sortOrder), asc(t.projects.name)),
    db
      .select({ id: t.leads.projectId, n: count() })
      .from(t.leads)
      .leftJoin(t.teams, eq(t.teams.id, t.leads.assignedTeamId))
      .where(and(leadsIn(lens), gte(t.leads.createdAt, since), lte(t.leads.createdAt, now)))
      .groupBy(t.leads.projectId),
    db
      .select({ id: t.siteVisits.projectId, n: count() })
      .from(t.siteVisits)
      .where(and(visitsIn(lens), gte(t.siteVisits.at, since), lte(t.siteVisits.at, now)))
      .groupBy(t.siteVisits.projectId),
  ]);
  const leadsOf = new Map(leads.map((r) => [r.id, Number(r.n)]));
  const visitsOf = new Map(visits.map((r) => [r.id, Number(r.n)]));
  return units.map((p) => {
    const total = p.av + p.rs + p.sd;
    return {
      id: p.id,
      name: p.name,
      area: p.area,
      av: p.av,
      rs: p.rs,
      sd: p.sd,
      a: pct(p.av, total),
      r: pct(p.rs, total),
      s: pct(p.sd, total),
      leads: leadsOf.get(p.id) ?? 0,
      visits: visitsOf.get(p.id) ?? 0,
    };
  });
}

const rowFields = {
  id: t.units.id,
  code: t.units.code,
  projectId: t.units.projectId,
  projectName: t.projects.name,
  projectSlug: t.projects.slug,
  type: t.unitTypes.label,
  sizeM2: t.units.sizeM2,
  priceEtb: t.units.priceEtb,
  status: t.units.status,
  onWebsite: t.units.onWebsite,
  createdAt: t.units.createdAt,
  updatedAt: t.units.updatedAt,
  listingId: t.listings.id,
  published: t.listings.published,
  shared: sharedCode,
};
type Raw = {
  id: string;
  code: string;
  projectId: string;
  projectName: string;
  projectSlug: string;
  type: string;
  sizeM2: number | null;
  priceEtb: number | null;
  status: t.UnitStatus;
  onWebsite: boolean;
  createdAt: Date;
  updatedAt: Date;
  listingId: string | null;
  published: boolean | null;
  shared: number;
};

const unitsFrom = (db: DbOrTx) =>
  db
    .select(rowFields)
    .from(t.units)
    .innerJoin(t.projects, eq(t.projects.id, t.units.projectId))
    .innerJoin(t.unitTypes, eq(t.unitTypes.id, t.units.unitTypeId))
    .leftJoin(t.listings, eq(t.listings.unitId, t.units.id));

/** The unit `?unit=` names: `<project>:<code>`, else the code in the chosen project, else the first in project order. */
async function findSelected(db: DbOrTx, q: InventoryQuery): Promise<Raw | null> {
  const key = parseUnitKey(q.unit);
  if (!key) return null;
  const project = key.projectId ?? null;
  const rows = (await unitsFrom(db)
    .where(and(eq(t.units.code, key.code), project ? eq(t.units.projectId, project) : undefined))
    .orderBy(
      // The chosen project's unit first, then project order.
      sql`${t.units.projectId} = ${q.project || ''} desc`,
      asc(t.projects.sortOrder),
    )
    .limit(1)) as Raw[];
  return rows[0] ?? null;
}

/** Views (the listing's, all days), enquiries (leads about the listing) and site visits (of the unit or its listing). */
async function rowStats(db: DbOrTx, lens: Lens, rows: Raw[]) {
  // No units listed (an empty search, or no inventory yet): nothing to count.
  if (!rows.length) return () => ({ views: 0, enq: 0, vis: 0 });
  const listingIds = rows.map((r) => r.listingId).filter((id): id is string => !!id);
  const unitIds = rows.map((r) => r.id);
  const [views, leads, visits] = await Promise.all([
    listingIds.length
      ? db
          .select({
            id: t.contentStatsDaily.entityId,
            n: sql<number>`sum(${t.contentStatsDaily.views})`.mapWith(Number),
          })
          .from(t.contentStatsDaily)
          .where(and(eq(t.contentStatsDaily.entityType, 'listing'), inArray(t.contentStatsDaily.entityId, listingIds)))
          .groupBy(t.contentStatsDaily.entityId)
      : Promise.resolve([]),
    listingIds.length
      ? db
          .select({ id: t.leads.listingId, n: count() })
          .from(t.leads)
          .leftJoin(t.teams, eq(t.teams.id, t.leads.assignedTeamId))
          .where(and(leadsIn(lens), inArray(t.leads.listingId, listingIds)))
          .groupBy(t.leads.listingId)
      : Promise.resolve([]),
    db
      .select({ unitId: t.siteVisits.unitId, listingId: t.siteVisits.listingId, n: count() })
      .from(t.siteVisits)
      .where(
        and(
          visitsIn(lens),
          or(
            inArray(t.siteVisits.unitId, unitIds),
            listingIds.length ? inArray(t.siteVisits.listingId, listingIds) : undefined,
          ),
        ),
      )
      .groupBy(t.siteVisits.unitId, t.siteVisits.listingId),
  ]);
  const viewsOf = new Map(views.map((v) => [v.id, v.n]));
  const leadsOf = new Map(leads.map((v) => [v.id, Number(v.n)]));
  return (r: Raw) => ({
    views: r.listingId ? (viewsOf.get(r.listingId) ?? 0) : 0,
    enq: r.listingId ? (leadsOf.get(r.listingId) ?? 0) : 0,
    vis: visits
      .filter((v) => v.unitId === r.id || (!!r.listingId && v.listingId === r.listingId))
      .reduce((n, v) => n + Number(v.n), 0),
  });
}

const liveOf = (r: Pick<Raw, 'listingId' | 'published' | 'onWebsite'>) => (r.listingId ? !!r.published : r.onWebsite);

function rowView(r: Raw, stats: { views: number; enq: number; vis: number }): UnitRow {
  return {
    id: r.id,
    key: unitKey(r.code, r.projectId, !!Number(r.shared)),
    code: r.code,
    projectId: r.projectId,
    proj: r.projectName,
    type: r.type,
    m2: m2Text(r.sizeM2),
    price: priceM(r.priceEtb),
    status: r.status,
    ...stats,
    live: liveOf(r),
    version: r.updatedAt.toISOString(),
  };
}

/** The reserve dialog's leads: the open ones (and those already holding a unit) in the user's scope, newest first. */
async function leadOptions(db: DbOrTx, user: CrmUser): Promise<LeadOption[]> {
  const rows = await db
    .select({
      id: t.leads.id,
      name: t.leads.name,
      listingId: t.leads.listingId,
      projectId: t.leads.projectId,
      ownerId: t.leads.assignedUserId,
    })
    .from(t.leads)
    .where(and(scopeWhere(user), notInArray(t.leads.stage, ['lost'])))
    .orderBy(desc(t.leads.updatedAt), desc(t.leads.id))
    .limit(300);
  return rows.map((l) => ({
    value: l.id,
    label: `${l.name || 'No name'} · ${l.id}`,
    listingId: l.listingId,
    projectId: l.projectId,
    ownerId: l.ownerId,
  }));
}

async function agentOptions(db: DbOrTx, user: CrmUser) {
  const own = !can(user, 'reservations.manage');
  const rows = await db
    .select({ id: t.users.id, name: t.users.name })
    .from(t.users)
    .where(
      and(
        eq(t.users.active, true),
        eq(t.users.banned, false),
        inArray(t.users.role, ['sales_manager', 'sales_agent']),
        own ? eq(t.users.id, user.id) : undefined,
      ),
    )
    .orderBy(asc(t.users.name));
  return rows.map((u) => ({ value: `u:${u.id}`, label: u.name }));
}

export async function loadInventory(
  db: DbOrTx,
  user: CrmUser,
  q: InventoryQuery,
  now = new Date(),
): Promise<InventoryData> {
  const lens: Lens = { user, agentId: null };
  const inProject = q.project ? eq(t.units.projectId, q.project) : undefined;
  const search = searchWhere(q.q);
  const statusWhere = q.status === 'all' ? undefined : eq(t.units.status, q.status);
  const listWhere = and(inProject, search, statusWhere);
  const perms = {
    status: can(user, 'units.status'),
    decide: can(user, 'reservations.decide'),
    unsell: can(user, 'reservations.unsell'),
    website: can(user, 'catalogue.edit'),
    create: can(user, 'catalogue.create'),
  };

  const [projects, byStatus, [{ n: total } = { n: 0 }], selectedRaw, alerts, [last], leads, agents, bulk] =
    await Promise.all([
      projectTiles(db, lens, now),
      db
        .select({ status: t.units.status, n: count() })
        .from(t.units)
        .innerJoin(t.projects, eq(t.projects.id, t.units.projectId))
        .innerJoin(t.unitTypes, eq(t.unitTypes.id, t.units.unitTypeId))
        .where(and(inProject, search))
        .groupBy(t.units.status),
      db
        .select({ n: count() })
        .from(t.units)
        .innerJoin(t.projects, eq(t.projects.id, t.units.projectId))
        .innerJoin(t.unitTypes, eq(t.unitTypes.id, t.units.unitTypeId))
        .where(listWhere),
      findSelected(db, q),
      db
        .select({
          expiring:
            sql<number>`coalesce(sum(${t.reservations.expiresAt} >= ${now} and ${t.reservations.expiresAt} < ${new Date(now.getTime() + 7 * DAY)}), 0)`.mapWith(
              Number,
            ),
          past: sql<number>`coalesce(sum(${t.reservations.expiresAt} < ${now}), 0)`.mapWith(Number),
        })
        .from(t.reservations)
        .where(and(reservationsIn(lens), eq(t.reservations.status, 'active'))),
      db.select({ at: max(t.units.updatedAt) }).from(t.units),
      perms.status ? leadOptions(db, user) : Promise.resolve([]),
      perms.status ? agentOptions(db, user) : Promise.resolve([]),
      perms.create ? bulkProjects(db) : Promise.resolve([]),
    ]);
  const pages = Math.max(1, Math.ceil(Number(total) / PAGE_SIZE));
  const page = Math.min(q.page, pages);
  const raws = (await unitsFrom(db)
    .where(listWhere)
    .orderBy(asc(t.projects.sortOrder), asc(t.units.code), asc(t.units.id))
    .limit(PAGE_SIZE)
    .offset((page - 1) * PAGE_SIZE)) as Raw[];

  // The selection: the unit the URL names, else the first one listed.
  const selected = selectedRaw ?? raws[0] ?? null;
  const detailRaws = selected && !raws.some((r) => r.id === selected.id) ? [...raws, selected] : raws;
  const [stats, reservations, trails] = await Promise.all([
    rowStats(db, lens, detailRaws),
    activeReservations(
      db,
      detailRaws.filter((r) => r.status === 'reserved').map((r) => r.id),
    ),
    unitTrails(db, detailRaws, now),
  ]);

  const details: Record<string, UnitDetail> = {};
  for (const r of detailRaws) {
    const res = reservations.get(r.id) ?? null;
    details[r.id] = {
      id: r.id,
      key: unitKey(r.code, r.projectId, !!Number(r.shared)),
      code: r.code,
      projectId: r.projectId,
      proj: r.projectName,
      type: r.type,
      m2: m2Text(r.sizeM2),
      price: priceM(r.priceEtb),
      status: r.status,
      live: liveOf(r),
      listingId: r.listingId,
      publicHref: r.listingId ? `/properties/${r.listingId}` : `/projects/${r.projectSlug}`,
      reservation: res ? reservationInfo(user, res, now) : null,
      audit: trails.get(r.id) ?? [],
      can: unitPerms(user, r.status, res, now),
      version: r.updatedAt.toISOString(),
    };
  }
  const counts = new Map(byStatus.map((s) => [s.status, Number(s.n)]));
  const all = [...counts.values()].reduce((a, b) => a + b, 0);
  const projectName = q.project ? projects.find((p) => p.id === q.project)?.name : null;
  const canAudit = can(user, 'audit.view');
  return {
    query: { ...q, page },
    generatedAt: now.toISOString(),
    projects,
    filters: STATUS_FILTERS.map(([key, label]) => ({ key, label, n: key === 'all' ? all : (counts.get(key) ?? 0) })),
    projName: projectName ?? 'all projects',
    rows: raws.map((r) => rowView(r, stats(r))),
    total: Number(total),
    page,
    pages,
    selected: selected?.id ?? null,
    details,
    expiring: alerts[0]?.expiring ?? 0,
    pastExpiry: alerts[0]?.past ?? 0,
    syncText: last?.at ? `last change ${agoLower(last.at, now)}` : 'no changes yet',
    leads,
    agents,
    dates: {
      today: addisDate(now),
      inAWeek: addisDate(addisAt(now, 7, '12:00')),
      minStart: addisDate(addisAt(now, -30, '12:00')),
    },
    perms,
    bulkProjects: bulk,
    links: {
      listings: selected?.listingId
        ? `/admin/listings?listing=${encodeURIComponent(selected.listingId)}`
        : '/admin/listings',
      fullLog: canAudit
        ? `/admin/reports?au=res${selected ? `&q=${encodeURIComponent(selected.code)}` : ''}#au-h`
        : '/admin/reports?report=reservations',
    },
  };
}

/** "1 min ago", "just now", "yesterday", "12 Oct" (the sync line's words). */
function agoLower(at: Date, now: Date): string {
  const text = agoText(at, now);
  return text === 'Just now' ? 'just now' : text === 'Yesterday' ? 'yesterday' : text;
}

/** For other screens' links: the `unit` key of a unit (its code, or `<project>:<code>` when the code is shared). */
export async function unitHrefOf(db: DbOrTx, unitId: string): Promise<string | null> {
  const [u] = await db
    .select({ code: t.units.code, projectId: t.units.projectId, shared: sharedCode })
    .from(t.units)
    .where(eq(t.units.id, unitId));
  return u ? inventoryHref({ unit: unitKey(u.code, u.projectId, !!Number(u.shared)) }) : null;
}
