// The sales figures of the command centre (design/CrmDashboard.dc.html, Req §7) and, next, CrmReports: aggregate SQL
// over a lens (who is looking, and optionally one sales person), each figure one indexed query that counts in MySQL.
//
// Scope, per module of the permission matrix (`scopeOf`): "Own records" narrows a figure to the user's own records
// (leads assigned to them, their follow-ups, visits, reservations and sales); "No access" makes it empty. Leads are
// counted within the Pipeline's board scope (`boardScope`), so the Dashboard, the funnel and the board count the same
// leads.
//
// Leads of a period are a cohort: the leads that came in during it, each counted at the furthest stage it has reached
// (its current stage, or for a lost lead the stage it was lost from). The funnel, "Qualified leads", the sources'
// qualified rate and the trend chart all use that rule.
//
//   const lens = { user, agentId: null };
//   const period = periodOf('30d', now);
//   const leads = await leadFigures(db, lens, period);       // { funnel: [new … sold], lost, prevNew, prevQualified }
import 'server-only';
import { and, asc, count, eq, gte, inArray, isNull, lt, lte, ne, or, sql, type Column, type SQL } from 'drizzle-orm';
import type { Span, Week } from '@/lib/crm/period';
import type { CrmUser } from '@/server/auth/guards';
import { scopeOf, type Module } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { DbOrTx } from '@/server/db/types';
import { boardScope } from '@/server/leads/pipeline';

const DAY = 86_400_000;
type VisitStatus = (typeof t.VISIT_STATUSES)[number];

/**
 * Who the figures are for: the signed-in user (their scope) and, for roles that see every lead, one sales person;
 * optionally one project (CrmReports' Project filter: a lead's or visit's project or listing, a unit's project).
 */
export type Lens = { user: CrmUser; agentId: string | null; projectId?: string | null };

const NONE = sql`false`;
/** Merged and deleted leads are in no figure. */
export const liveLead = and(isNull(t.leads.deletedAt), isNull(t.leads.mergedInto))!;

/** A listing column whose listing's unit is in the project. */
const listingInProject = (listingId: Column, projectId: string) =>
  sql`${listingId} in (select ${t.listings.id} from ${t.listings} inner join ${t.units} on ${t.units.id} = ${t.listings.unitId} where ${t.units.projectId} = ${projectId})`;
/** A unit column whose unit is in the project. */
const unitInProject = (unitId: Column, projectId: string) =>
  sql`${unitId} in (select ${t.units.id} from ${t.units} where ${t.units.projectId} = ${projectId})`;

/** The leads a lens counts: the board's scope, narrowed to the agent and project filters. Needs `teams` joined. */
export function leadsIn(lens: Lens): SQL | undefined {
  const narrow = lens.agentId && scopeOf(lens.user, 'leads') === 'all';
  const p = lens.projectId;
  return and(
    boardScope(lens.user),
    narrow ? eq(t.leads.assignedUserId, lens.agentId!) : undefined,
    p ? or(eq(t.leads.projectId, p), listingInProject(t.leads.listingId, p)) : undefined,
  );
}

/** A module's records by their person column: the user's own ("Own records"), the agent filter's, or all. */
function personIn(lens: Lens, module: Module, column: Column): SQL | undefined {
  const scope = scopeOf(lens.user, module);
  if (scope === 'none') return NONE;
  if (scope === 'own') return eq(column, lens.user.id);
  return lens.agentId ? eq(column, lens.agentId) : undefined;
}
/** Follow-ups (the Pipeline module: "Pipeline, notes & follow-ups"), by their owner. */
export const tasksIn = (lens: Lens) => personIn(lens, 'pipeline', t.tasks.ownerId);
export const visitsIn = (lens: Lens) =>
  and(
    personIn(lens, 'visits', t.siteVisits.agentId),
    lens.projectId
      ? or(eq(t.siteVisits.projectId, lens.projectId), listingInProject(t.siteVisits.listingId, lens.projectId))
      : undefined,
  );
export const reservationsIn = (lens: Lens) =>
  and(
    personIn(lens, 'reservations', t.reservations.agentId),
    lens.projectId ? unitInProject(t.reservations.unitId, lens.projectId) : undefined,
  );
/** Sales are read with reservations (the matrix has no row of their own). */
export const salesIn = (lens: Lens) =>
  and(
    personIn(lens, 'reservations', t.sales.agentId),
    lens.projectId ? unitInProject(t.sales.unitId, lens.projectId) : undefined,
  );

/** Does the lens see this module at all? (A figure it can't see is shown as "—", not 0.) */
export const sees = (lens: Lens, module: Module) => scopeOf(lens.user, module) !== 'none';

// ── How far a lead got ──────────────────────────────────────────────────────────────────────────────────────────

/** The funnel's stages, in order (Lost is not one: it is counted at the stage the lead was lost from). */
export const FUNNEL_STAGES = [
  'new',
  'contacted',
  'qualified',
  'site_visit',
  'negotiation',
  'reserved',
  'sold',
] as const;
export const QUALIFIED_RANK = FUNNEL_STAGES.indexOf('qualified');

const rankOf = (stage: SQL) =>
  sql`case ${stage} ${sql.join(
    FUNNEL_STAGES.map((s, i) => sql.raw(`when '${s}' then ${i}`)),
    sql` `,
  )} end`;
/** The stage a lost lead was lost from (its latest "Marked lost" entry), as `lostFromOf` reads it. */
export const lostFrom = sql<
  string | null
>`(select json_unquote(json_extract(la.meta, '$.from')) from lead_activities la where la.lead_id = ${t.leads.id} and la.kind = 'lost' order by la.at desc, la.id desc limit 1)`;
/**
 * The furthest stage a lead has reached, as an index into FUNNEL_STAGES: its stage, or for a lost lead the stage it
 * was lost from (else Contacted once answered, New before).
 */
export const reachedRank = sql<number>`(case when ${t.leads.stage} = 'lost' then coalesce(${rankOf(lostFrom)}, if(${t.leads.firstResponseAt} is null, 0, 1)) else ${rankOf(sql`${t.leads.stage}`)} end)`;

/** How many rows of the group match `cond`. */
export const countIf = (cond: SQL | undefined) =>
  sql<number>`coalesce(sum(case when ${cond ?? sql`true`} then 1 else 0 end), 0)`.mapWith(Number);
/** The lead reached this funnel stage or further. */
export const reached = (rank: number) => sql`${reachedRank} >= ${sql.raw(String(rank))}`;

export type LeadFigures = {
  /** The period's leads that reached each funnel stage (New = all of them). */
  funnel: number[];
  /** Of the period's leads, how many are lost now ("Lost this period"). */
  lost: number;
  /** The previous period's leads, and how many of them reached Qualified (the KPIs' comparison). */
  prevNew: number;
  prevQualified: number;
};

export async function leadFigures(db: DbOrTx, lens: Lens, period: Span): Promise<LeadFigures> {
  const cur = and(gte(t.leads.createdAt, period.start), lte(t.leads.createdAt, period.end))!;
  const prev = and(gte(t.leads.createdAt, period.prevStart), lt(t.leads.createdAt, period.prevEnd))!;
  const fields = Object.fromEntries(FUNNEL_STAGES.map((s, i) => [s, countIf(and(cur, reached(i)))])) as Record<
    (typeof FUNNEL_STAGES)[number],
    SQL<number>
  >;
  const [row] = await db
    .select({
      ...fields,
      lost: countIf(and(cur, eq(t.leads.stage, 'lost'))),
      prevNew: countIf(prev),
      prevQualified: countIf(and(prev, reached(QUALIFIED_RANK))),
    })
    .from(t.leads)
    .leftJoin(t.teams, eq(t.teams.id, t.leads.assignedTeamId))
    .where(and(leadsIn(lens), or(cur, prev)));
  return {
    funnel: FUNNEL_STAGES.map((s) => row?.[s] ?? 0),
    lost: row?.lost ?? 0,
    prevNew: row?.prevNew ?? 0,
    prevQualified: row?.prevQualified ?? 0,
  };
}

/** The period's leads per original source (`leads.source`, first touch), with how many reached Qualified. */
export async function sourceFigures(
  db: DbOrTx,
  lens: Lens,
  period: Span,
): Promise<{ source: t.LeadSource; v: number; q: number }[]> {
  const rows = await db
    .select({ source: t.leads.source, v: count(), q: countIf(reached(QUALIFIED_RANK)) })
    .from(t.leads)
    .leftJoin(t.teams, eq(t.teams.id, t.leads.assignedTeamId))
    .where(and(leadsIn(lens), gte(t.leads.createdAt, period.start), lte(t.leads.createdAt, period.end)))
    .groupBy(t.leads.source)
    .orderBy(sql`count(*) desc`, asc(t.leads.source));
  return rows.map((r) => ({ source: r.source, v: Number(r.v), q: r.q }));
}

/** A Date as a MySQL DATETIME(3) literal (UTC). Only for dates the server made, never for input. */
const literal = (d: Date) => sql.raw(`'${d.toISOString().slice(0, 23).replace('T', ' ')}'`);

/** Leads per week (the trend chart): how many came in, and how many of those reached Qualified. */
export async function weeklyTrend(db: DbOrTx, lens: Lens, weeks: Week[]): Promise<{ n: number; q: number }[]> {
  if (!weeks.length) return [];
  const first = weeks[0]!.start;
  const week = sql<number>`floor(timestampdiff(second, ${literal(first)}, ${t.leads.createdAt}) / 604800)`;
  const rows = await db
    .select({ week: week.mapWith(Number), n: count(), q: countIf(reached(QUALIFIED_RANK)) })
    .from(t.leads)
    .leftJoin(t.teams, eq(t.teams.id, t.leads.assignedTeamId))
    .where(and(leadsIn(lens), gte(t.leads.createdAt, first), lt(t.leads.createdAt, weeks.at(-1)!.end)))
    .groupBy(week);
  const byWeek = new Map(rows.map((r) => [r.week, r]));
  return weeks.map((_, i) => ({ n: Number(byWeek.get(i)?.n ?? 0), q: byWeek.get(i)?.q ?? 0 }));
}

// ── Follow-ups, visits, reservations, sales, units ──────────────────────────────────────────────────────────────

/** Open follow-ups on live leads: overdue now, and due later today (Addis). */
export async function followUpFigures(
  db: DbOrTx,
  lens: Lens,
  now: Date,
  endOfToday: Date,
): Promise<{ overdue: number; today: number }> {
  const [row] = await db
    .select({ overdue: countIf(lt(t.tasks.dueAt, now)), today: countIf(gte(t.tasks.dueAt, now)) })
    .from(t.tasks)
    .innerJoin(t.leads, and(eq(t.leads.id, t.tasks.leadId), liveLead))
    .where(and(tasksIn(lens), isNull(t.tasks.completedAt), lt(t.tasks.dueAt, endOfToday)));
  return { overdue: row?.overdue ?? 0, today: row?.today ?? 0 };
}

/** Statuses of a visit that happens (or happened): not cancelled, not a no-show. */
export const HELD_VISITS: VisitStatus[] = ['scheduled', 'confirmed', 'completed'];
export const PLANNED_VISITS: VisitStatus[] = ['scheduled', 'confirmed'];

/**
 * Site visits on the calendar from the period's start to the end of today (scheduled, confirmed or completed), and
 * those planned in the next 7 days.
 */
export async function visitFigures(
  db: DbOrTx,
  lens: Lens,
  period: Span,
  endOfToday: Date,
): Promise<{ inPeriod: number; upcoming: number }> {
  const now = period.end;
  const week = new Date(now.getTime() + 7 * DAY);
  const [row] = await db
    .select({
      inPeriod: countIf(lt(t.siteVisits.at, endOfToday)),
      upcoming: countIf(and(gte(t.siteVisits.at, now), inArray(t.siteVisits.status, PLANNED_VISITS))),
    })
    .from(t.siteVisits)
    .where(
      and(
        visitsIn(lens),
        inArray(t.siteVisits.status, HELD_VISITS),
        gte(t.siteVisits.at, period.start),
        lt(t.siteVisits.at, week > endOfToday ? week : endOfToday),
      ),
    );
  return { inPeriod: row?.inPeriod ?? 0, upcoming: row?.upcoming ?? 0 };
}

/** Active reservations (a unit held for a lead): all, those ending within 7 days, and those past their expiry. */
export async function reservationFigures(
  db: DbOrTx,
  lens: Lens,
  now: Date,
): Promise<{ active: number; expiring: number; expired: number }> {
  const [row] = await db
    .select({
      active: count(),
      expiring: countIf(
        and(gte(t.reservations.expiresAt, now), lt(t.reservations.expiresAt, new Date(now.getTime() + 7 * DAY))),
      ),
      expired: countIf(lt(t.reservations.expiresAt, now)),
    })
    .from(t.reservations)
    .where(and(reservationsIn(lens), eq(t.reservations.status, 'active')));
  return { active: Number(row?.active ?? 0), expiring: row?.expiring ?? 0, expired: row?.expired ?? 0 };
}

/** Sales completed (not voided) in the period, their value, and the previous period's count. */
export async function salesFigures(
  db: DbOrTx,
  lens: Lens,
  period: Span,
): Promise<{ count: number; value: number; prevCount: number }> {
  const cur = and(gte(t.sales.soldAt, period.start), lte(t.sales.soldAt, period.end))!;
  const prev = and(gte(t.sales.soldAt, period.prevStart), lt(t.sales.soldAt, period.prevEnd))!;
  const [row] = await db
    .select({
      count: countIf(cur),
      value: sql<number>`coalesce(sum(case when ${cur} then ${t.sales.priceEtb} else 0 end), 0)`.mapWith(Number),
      prevCount: countIf(prev),
    })
    .from(t.sales)
    .where(and(salesIn(lens), isNull(t.sales.voidedAt), or(cur, prev)));
  return { count: row?.count ?? 0, value: row?.value ?? 0, prevCount: row?.prevCount ?? 0 };
}

/** Every unit by its status (the one status the website shows, Req §6): Total properties and Inventory status. */
export async function unitFigures(
  db: DbOrTx,
): Promise<{ total: number; available: number; reserved: number; sold: number }> {
  const rows = await db.select({ status: t.units.status, n: count() }).from(t.units).groupBy(t.units.status);
  const by = Object.fromEntries(rows.map((r) => [r.status, Number(r.n)])) as Partial<Record<t.UnitStatus, number>>;
  const available = by.available ?? 0;
  const reserved = by.reserved ?? 0;
  const sold = by.sold ?? 0;
  return { total: available + reserved + sold, available, reserved, sold };
}

// ── Per property and per sales person ───────────────────────────────────────────────────────────────────────────

/** A lead's, visit's or reservation's property: its listing, else its project ("l:GS-P-0142", "p:bole"). */
const propertyKey = (listingId: Column, projectId: Column) =>
  sql<string | null>`coalesce(concat('l:', ${listingId}), concat('p:', ${projectId}))`;

export type PropertyFigures = { key: string; e: number; v: number; r: number };

/**
 * The properties with the most enquiries in the period (a listing, else the project the lead asked about), with their
 * site visits and new reservations in the period.
 */
export async function topProperties(db: DbOrTx, lens: Lens, period: Span, limit = 5): Promise<PropertyFigures[]> {
  const leadKey = propertyKey(t.leads.listingId, t.leads.projectId);
  const top = await db
    .select({ key: leadKey, e: count() })
    .from(t.leads)
    .leftJoin(t.teams, eq(t.teams.id, t.leads.assignedTeamId))
    .where(
      and(
        leadsIn(lens),
        gte(t.leads.createdAt, period.start),
        lte(t.leads.createdAt, period.end),
        sql`${leadKey} is not null`,
      ),
    )
    .groupBy(leadKey)
    .orderBy(sql`count(*) desc`, leadKey)
    .limit(limit);
  const keys = top.map((r) => r.key!).filter(Boolean);
  if (!keys.length) return [];
  const visitKey = propertyKey(t.siteVisits.listingId, t.siteVisits.projectId);
  const resKey = propertyKey(t.listings.id, t.units.projectId);
  const [visits, reserved] = await Promise.all([
    db
      .select({ key: visitKey, n: count() })
      .from(t.siteVisits)
      .where(
        and(
          visitsIn(lens),
          inArray(t.siteVisits.status, HELD_VISITS),
          gte(t.siteVisits.at, period.start),
          lte(t.siteVisits.at, period.end),
          inArray(visitKey, keys),
        ),
      )
      .groupBy(visitKey),
    db
      .select({ key: resKey, n: count() })
      .from(t.reservations)
      .innerJoin(t.units, eq(t.units.id, t.reservations.unitId))
      .leftJoin(t.listings, eq(t.listings.unitId, t.units.id))
      .where(
        and(
          reservationsIn(lens),
          ne(t.reservations.status, 'released'),
          gte(t.reservations.startsAt, period.start),
          lte(t.reservations.startsAt, period.end),
          inArray(resKey, keys),
        ),
      )
      .groupBy(resKey),
  ]);
  const v = new Map(visits.map((r) => [r.key, Number(r.n)]));
  const r = new Map(reserved.map((x) => [x.key, Number(x.n)]));
  return top.map((x) => ({ key: x.key!, e: Number(x.e), v: v.get(x.key) ?? 0, r: r.get(x.key) ?? 0 }));
}

const ACTIVE_STAGES: t.LeadStage[] = ['new', 'contacted', 'qualified', 'site_visit', 'negotiation', 'reserved'];

/**
 * Per sales person (`ids`): active leads (New … Reserved) assigned to them, their overdue follow-ups, and their site
 * visits in [weekStart, weekEnd).
 */
export async function teamFigures(
  db: DbOrTx,
  lens: Lens,
  ids: string[],
  now: Date,
  week: { start: Date; end: Date },
): Promise<Map<string, { leads: number; od: number; vis: number }>> {
  const out = new Map(ids.map((id) => [id, { leads: 0, od: 0, vis: 0 }]));
  if (!ids.length) return out;
  const [leads, overdue, visits] = await Promise.all([
    db
      .select({ id: t.leads.assignedUserId, n: count() })
      .from(t.leads)
      .leftJoin(t.teams, eq(t.teams.id, t.leads.assignedTeamId))
      .where(and(leadsIn(lens), inArray(t.leads.stage, ACTIVE_STAGES), inArray(t.leads.assignedUserId, ids)))
      .groupBy(t.leads.assignedUserId),
    db
      .select({ id: t.tasks.ownerId, n: count() })
      .from(t.tasks)
      .innerJoin(t.leads, and(eq(t.leads.id, t.tasks.leadId), liveLead))
      .where(and(tasksIn(lens), isNull(t.tasks.completedAt), lt(t.tasks.dueAt, now), inArray(t.tasks.ownerId, ids)))
      .groupBy(t.tasks.ownerId),
    db
      .select({ id: t.siteVisits.agentId, n: count() })
      .from(t.siteVisits)
      .where(
        and(
          visitsIn(lens),
          inArray(t.siteVisits.status, HELD_VISITS),
          gte(t.siteVisits.at, week.start),
          lt(t.siteVisits.at, week.end),
          inArray(t.siteVisits.agentId, ids),
        ),
      )
      .groupBy(t.siteVisits.agentId),
  ]);
  for (const r of leads) if (r.id) out.get(r.id)!.leads = Number(r.n);
  for (const r of overdue) out.get(r.id)!.od = Number(r.n);
  for (const r of visits) if (r.id) out.get(r.id)!.vis = Number(r.n);
  return out;
}
