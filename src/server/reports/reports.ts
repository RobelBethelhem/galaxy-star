// The seven reports of "Reports, roles & audit" (design/CrmReports.dc.html; plan Phase 3 "CrmReports"; Req §7, §11),
// on the CRM's own tables, in the user's scope (./kpis.ts lenses: "Own records" = their own; the Agent and Project
// filters narrow them), for the URL's period. Each report gives the design's rows (label, value, the fourth column)
// and its CSV; the CSV is built from the same rows, so its total is the total on screen.
//
//   Lead report         the period's leads by their stage now, with the agent who holds most of each
//   Property interest   the period's enquiries per listing (else project), with their site visits in the period
//   Site visit report   visits from the period's start (held or not; planned ones ahead included) by outcome
//   Reservation report  reservations made in the period by their state now, with their value
//   Sales report        sales completed in the period (voided ones excluded) per agent, with their value
//   Marketing source    the period's leads per source, channel or campaign (first or last touch), on to their
//                       visits, reservations and sales, with spend and costs per campaign (docs/lead-attribution.md §6)
//   Lost lead report    the period's leads that are lost now, by reason, with the stage most were lost from
import 'server-only';
import { and, asc, count, eq, gte, inArray, isNull, lt, lte, or, sql, type SQL } from 'drizzle-orm';
import { CHANNEL_LABELS } from '@/lib/attribution/vocabulary';
import { LOST_REASONS, lostReasonLabel } from '@/lib/crm/lead-profile';
import { REPORT_PERIODS, reportSpan, type Span } from '@/lib/crm/period';
import { PIPELINE_STAGES, stageName } from '@/lib/crm/pipeline';
import {
  REPORTS,
  SOURCE_GROUPINGS,
  barRows,
  reportDef,
  type FunnelRow,
  type MatrixView,
  type ReportKey,
  type ReportView,
  type ReportsData,
  type ReportsQuery,
  type UserRow,
} from '@/lib/crm/reports';
import { addisDate, agoText, dayMonth } from '@/lib/crm/time';
import { avatarColor, initials } from '@/components/crm/shell/nav';
import { audit } from '@/server/audit';
import type { CrmUser } from '@/server/auth/guards';
import { LEVELS, MATRIX_ROLES, MODULES, ROLE_LABELS, can, scopeOf, type Role } from '@/server/auth/permissions';
import { listStaff } from '@/server/auth/staff';
import * as t from '@/server/db/schema';
import type { DbOrTx } from '@/server/db/types';
import { shortName } from '@/server/leads/inbox';
import { pipelineAgents } from '@/server/leads/pipeline';
import { auditPage } from './audit-log';
import { csvCell, csvText } from './csv';
import { propertyRows, sourceGroupLabel } from './dashboard';
import {
  HELD_VISITS,
  PLANNED_VISITS,
  QUALIFIED_RANK,
  countIf,
  leadsIn,
  lostFrom,
  reached,
  reservationsIn,
  salesIn,
  topProperties,
  visitsIn,
  type Lens,
} from './kpis';

/** A report lists at most this many rows; the rest are summed in one "Other …" row (the CSV has the same rows). */
const MAX_ROWS = 8;
type ReservationStatus = (typeof t.RESERVATION_STATUSES)[number];

/** "ETB 486M", "ETB 214.6M" (the design's values). */
export const etbM = (etb: number) => `ETB ${Number((etb / 1_000_000).toFixed(1))}M`;

/** One row of a report: the design's label, value and fourth column, and the CSV's columns after the share. */
type Row = { label: string; v: number; extra: string; csv: unknown[] };
type Built = {
  rows: Row[];
  /** The CSV's columns after "Share (%)". */
  csvHead: string[];
  empty: string | null;
  funnel?: ReportView['funnel'];
  dim?: string;
};

const leadsInSpan = (span: Span) => and(gte(t.leads.createdAt, span.start), lte(t.leads.createdAt, span.end))!;

async function userNames(db: DbOrTx, ids: (string | null)[]): Promise<Map<string, string>> {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  if (!list.length) return new Map();
  const rows = await db.select({ id: t.users.id, name: t.users.name }).from(t.users).where(inArray(t.users.id, list));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** The person with the most of a group's records (ties: by name), as [name, count]. */
function topPerson(counts: Map<string, number>, names: Map<string, string>): [string, number] | null {
  let best: [string, number] | null = null;
  for (const [id, n] of counts) {
    const name = names.get(id);
    if (!name) continue;
    if (!best || n > best[1] || (n === best[1] && name.localeCompare(best[0]) < 0)) best = [name, n];
  }
  return best;
}

/** Keeps the first `max - 1` rows and sums the rest into one (`other`), when there are more than `max`. */
function fold<T extends { v: number }>(rows: T[], max: number, other: (rest: T[]) => T): T[] {
  return rows.length <= max ? rows : [...rows.slice(0, max - 1), other(rows.slice(max - 1))];
}

// ── The seven reports ───────────────────────────────────────────────────────────────────────────────────────────

/** Lead report: the period's leads by their stage now (the eight stages), with the agent who holds most of each. */
async function leadReport(db: DbOrTx, lens: Lens, span: Span): Promise<Built> {
  const rows = await db
    .select({ stage: t.leads.stage, agent: t.leads.assignedUserId, n: count() })
    .from(t.leads)
    .leftJoin(t.teams, eq(t.teams.id, t.leads.assignedTeamId))
    .where(and(leadsIn(lens), leadsInSpan(span)))
    .groupBy(t.leads.stage, t.leads.assignedUserId);
  const names = await userNames(
    db,
    rows.map((r) => r.agent),
  );
  return {
    csvHead: ['Agent with most', 'Their leads'],
    empty: null,
    rows: PIPELINE_STAGES.map((s) => {
      const mine = rows.filter((r) => r.stage === s.key);
      const counts = new Map<string, number>();
      for (const r of mine) if (r.agent) counts.set(r.agent, Number(r.n));
      const top = topPerson(counts, names);
      return {
        label: s.name,
        v: mine.reduce((a, r) => a + Number(r.n), 0),
        extra: top ? shortName(top[0]) : '—',
        csv: [top?.[0] ?? '', top?.[1] ?? ''],
      };
    }),
  };
}

/** Property interest: the period's enquiries per listing, else project, with their site visits in the period. */
async function propertyReport(db: DbOrTx, lens: Lens, span: Span): Promise<Built> {
  const named = await propertyRows(db, await topProperties(db, lens, span, 1000));
  const rows = fold(named, MAX_ROWS, (rest) => ({
    key: 'other',
    name: 'Other properties',
    status: '',
    pCls: '',
    e: rest.reduce((a, r) => a + r.e, 0),
    v: rest.reduce((a, r) => a + r.v, 0),
    r: rest.reduce((a, r) => a + r.r, 0),
  }));
  return {
    csvHead: ['Site visits', 'New reservations', 'Website status'],
    empty: rows.length ? null : 'No enquiries about a property in this period.',
    rows: rows.map((p) => ({
      label: p.name,
      v: p.e,
      extra: `${p.v} visit${p.v === 1 ? '' : 's'}${p.status === 'Sold' ? ' · sold out' : ''}`,
      csv: [p.v, p.r, p.status],
    })),
  };
}

const VISIT_OUTCOMES: { label: string; statuses: (typeof t.VISIT_STATUSES)[number][] }[] = [
  { label: 'Completed', statuses: ['completed'] },
  { label: 'Scheduled / confirmed', statuses: ['scheduled', 'confirmed'] },
  { label: 'Cancelled', statuses: ['cancelled'] },
  { label: 'No-show', statuses: ['no_show'] },
];

/**
 * Site visit report: the visits dated in the period (completed, cancelled, no-show, or still planned), and the planned
 * ones after it too (what is on the calendar from the period's start), by outcome, with the agent who has most.
 */
async function visitReport(db: DbOrTx, lens: Lens, span: Span): Promise<Built> {
  const rows = await db
    .select({ status: t.siteVisits.status, agent: t.siteVisits.agentId, n: count() })
    .from(t.siteVisits)
    .where(
      and(
        visitsIn(lens),
        gte(t.siteVisits.at, span.start),
        or(lte(t.siteVisits.at, span.end), inArray(t.siteVisits.status, PLANNED_VISITS)),
      ),
    )
    .groupBy(t.siteVisits.status, t.siteVisits.agentId);
  const names = await userNames(
    db,
    rows.map((r) => r.agent),
  );
  return {
    csvHead: ['Top agent', 'Their visits'],
    empty: null,
    rows: VISIT_OUTCOMES.map((o) => {
      const mine = rows.filter((r) => o.statuses.includes(r.status));
      const counts = new Map<string, number>();
      for (const r of mine) if (r.agent) counts.set(r.agent, (counts.get(r.agent) ?? 0) + Number(r.n));
      const top = topPerson(counts, names);
      return {
        label: o.label,
        v: mine.reduce((a, r) => a + Number(r.n), 0),
        extra: top ? `${shortName(top[0])} · ${top[1]}` : '—',
        csv: [top?.[0] ?? '', top?.[1] ?? ''],
      };
    }),
  };
}

/**
 * Reservation report: the reservations made in the period, by their state now. Active: the units' prices (and how
 * many are past their expiry, awaiting a decision); converted: the sales' prices; expired and released: the unit went
 * back to Available (released: the most common reason given).
 */
async function reservationReport(db: DbOrTx, lens: Lens, span: Span, now: Date): Promise<Built> {
  const made = and(
    reservationsIn(lens),
    gte(t.reservations.startsAt, span.start),
    lte(t.reservations.startsAt, span.end),
  );
  const [rows, sold, reasons] = await Promise.all([
    db
      .select({
        status: t.reservations.status,
        n: count(),
        value: sql<number>`coalesce(sum(${t.units.priceEtb}), 0)`.mapWith(Number),
        pastExpiry: countIf(and(eq(t.reservations.status, 'active'), lt(t.reservations.expiresAt, now))),
      })
      .from(t.reservations)
      .innerJoin(t.units, eq(t.units.id, t.reservations.unitId))
      .where(made)
      .groupBy(t.reservations.status),
    db
      .select({ value: sql<number>`coalesce(sum(${t.sales.priceEtb}), 0)`.mapWith(Number) })
      .from(t.sales)
      .innerJoin(t.reservations, eq(t.reservations.id, t.sales.reservationId))
      .where(and(made, eq(t.reservations.status, 'completed'), isNull(t.sales.voidedAt))),
    db
      .select({ reason: t.reservations.closeReason, n: count() })
      .from(t.reservations)
      .where(and(made, eq(t.reservations.status, 'released'), sql`${t.reservations.closeReason} is not null`))
      .groupBy(t.reservations.closeReason)
      .orderBy(sql`count(*) desc`, asc(t.reservations.closeReason))
      .limit(1),
  ]);
  const of = (s: ReservationStatus) => rows.find((r) => r.status === s);
  const active = of('active');
  const converted = of('completed');
  const saleValue = sold[0]?.value ?? 0;
  const n = (s: ReservationStatus) => Number(of(s)?.n ?? 0);
  return {
    csvHead: ['Value (ETB)', 'Note'],
    empty: null,
    rows: [
      {
        label: 'Active',
        v: n('active'),
        extra: n('active')
          ? `${etbM(active!.value)}${active!.pastExpiry ? ` · ${active!.pastExpiry} past expiry` : ''}`
          : '—',
        csv: [active?.value ?? 0, active?.pastExpiry ? `${active.pastExpiry} past expiry, awaiting a decision` : ''],
      },
      {
        label: 'Converted to sale',
        v: n('completed'),
        extra: converted ? etbM(saleValue) : '—',
        csv: [saleValue, ''],
      },
      { label: 'Expired', v: n('expired'), extra: n('expired') ? 'returned to Available' : '—', csv: ['', ''] },
      {
        label: 'Released early',
        v: n('released'),
        extra: n('released') ? (reasons[0]?.reason ?? 'returned to Available') : '—',
        csv: ['', reasons[0]?.reason ?? ''],
      },
    ],
  };
}

/** Sales report: the sales completed in the period (voided ones excluded) per agent, with their value. */
async function salesReport(db: DbOrTx, lens: Lens, span: Span): Promise<Built> {
  const rows = await db
    .select({
      agent: t.sales.agentId,
      n: count(),
      value: sql<number>`coalesce(sum(${t.sales.priceEtb}), 0)`.mapWith(Number),
    })
    .from(t.sales)
    .where(and(salesIn(lens), isNull(t.sales.voidedAt), gte(t.sales.soldAt, span.start), lte(t.sales.soldAt, span.end)))
    .groupBy(t.sales.agentId);
  const names = await userNames(
    db,
    rows.map((r) => r.agent),
  );
  const list = rows
    .map((r) => ({ label: (r.agent && names.get(r.agent)) || 'No agent', v: Number(r.n), value: r.value }))
    .sort((a, b) => b.v - a.v || b.value - a.value || a.label.localeCompare(b.label));
  const shown = fold(list, MAX_ROWS, (rest) => ({
    label: 'Other agents',
    v: rest.reduce((a, r) => a + r.v, 0),
    value: rest.reduce((a, r) => a + r.value, 0),
  }));
  return {
    csvHead: ['Value (ETB)'],
    empty: shown.length ? null : 'No sales in this period.',
    rows: shown.map((r) => ({ label: r.label, v: r.v, extra: etbM(r.value), csv: [r.value] })),
  };
}

/** The grouping column of the source report: first touch (the lead's original) or last touch (its latest). */
function groupColumn(by: ReportsQuery['by'], touch: ReportsQuery['touch']): SQL<string | null> {
  const [first, last] =
    by === 'source'
      ? [t.leads.source, t.leads.latestSource]
      : by === 'channel'
        ? [t.leads.channel, t.leads.latestChannel]
        : [t.leads.campaign, t.leads.latestCampaign];
  return touch === 'last' ? sql<string | null>`coalesce(${last}, ${first})` : sql<string | null>`${first}`;
}

const DIV = (a: number, b: number) => (b ? etbM(a / b) : '—');

/** One group of the source report before labels: its key (the source, channel or `utm_campaign`) and its figures. */
export type SourceGroup = {
  key: string | null;
  leads: number;
  q: number;
  visits: number;
  res: number;
  sales: number;
  value: number;
};

/**
 * The source report's figures per key (first or last touch): the period's leads, how many reached Qualified, and their
 * site visits, reservations (not released) and sales (not voided) at any time since, with their value. CrmLeadGen's
 * campaign table counts with this same query (`by: 'campaign'`).
 */
export async function sourceGroups(
  db: DbOrTx,
  lens: Lens,
  span: Span,
  by: ReportsQuery['by'],
  touch: ReportsQuery['touch'],
): Promise<SourceGroup[]> {
  const key = groupColumn(by, touch);
  const held = sql.raw(HELD_VISITS.map((s) => `'${s}'`).join(', '));
  const rows = await db
    .select({
      key,
      leads: count(),
      q: countIf(reached(QUALIFIED_RANK)),
      visits:
        sql<number>`coalesce(sum((select count(*) from site_visits sv where sv.lead_id = ${t.leads.id} and sv.status in (${held}))), 0)`.mapWith(
          Number,
        ),
      res: sql<number>`coalesce(sum((select count(*) from reservations rs where rs.lead_id = ${t.leads.id} and rs.status <> 'released')), 0)`.mapWith(
        Number,
      ),
      sales:
        sql<number>`coalesce(sum((select count(*) from sales sa where sa.lead_id = ${t.leads.id} and sa.voided_at is null)), 0)`.mapWith(
          Number,
        ),
      value:
        sql<number>`coalesce(sum((select coalesce(sum(sa.price_etb), 0) from sales sa where sa.lead_id = ${t.leads.id} and sa.voided_at is null)), 0)`.mapWith(
          Number,
        ),
    })
    .from(t.leads)
    .leftJoin(t.teams, eq(t.teams.id, t.leads.assignedTeamId))
    .where(and(leadsIn(lens), leadsInSpan(span)))
    .groupBy(key);
  return rows.map((r) => ({ ...r, leads: Number(r.leads), q: Number(r.q) }));
}

/**
 * Spend per `utm_campaign` for the months a period touches (`campaign_spend`; an import replaces a hand entry of the
 * same month). The source report's costs and CrmLeadGen's cost per qualified lead both use it.
 */
export async function campaignSpendIn(db: DbOrTx, span: Span): Promise<Map<string, number>> {
  const months = await db
    .select({
      utm: t.campaigns.utmCampaign,
      month: t.campaignSpend.month,
      origin: t.campaignSpend.origin,
      amount: t.campaignSpend.amountEtb,
    })
    .from(t.campaignSpend)
    .innerJoin(t.campaigns, eq(t.campaigns.id, t.campaignSpend.campaignId))
    .where(
      and(
        gte(t.campaignSpend.month, `${addisDate(span.start).slice(0, 7)}-01`),
        lte(t.campaignSpend.month, addisDate(span.end)),
      ),
    );
  const perMonth = new Map<string, { manual?: number; import?: number }>();
  for (const m of months) {
    const k = `${m.utm}|${m.month}`;
    perMonth.set(k, { ...perMonth.get(k), [m.origin]: Number(m.amount) });
  }
  const spend = new Map<string, number>();
  for (const [k, v] of perMonth) {
    const utm = k.slice(0, k.lastIndexOf('|'));
    spend.set(utm, (spend.get(utm) ?? 0) + (v.import ?? v.manual ?? 0));
  }
  return spend;
}

/**
 * Marketing source: the period's leads per source, channel or campaign (first or last touch), with how many reached
 * Qualified, and on to their site visits, reservations (not released) and sales (not voided), at any time since.
 * Spend comes from `campaign_spend` (an import replaces a hand entry of the same month), for the months the period
 * touches, so costs show only per campaign.
 */
async function sourceReport(
  db: DbOrTx,
  lens: Lens,
  span: Span,
  by: ReportsQuery['by'],
  touch: ReportsQuery['touch'],
): Promise<Built> {
  const rows = await sourceGroups(db, lens, span, by, touch);

  // Labels, and spend per campaign.
  let campaigns = new Map<string, string>();
  let spend = new Map<string, number>();
  if (by === 'campaign') {
    const [list, perCampaign] = await Promise.all([
      db.select({ utm: t.campaigns.utmCampaign, name: t.campaigns.name }).from(t.campaigns),
      campaignSpendIn(db, span),
    ]);
    campaigns = new Map(list.map((c) => [c.utm, c.name]));
    spend = perCampaign;
  }
  const labelOf = (k: string | null): string => {
    if (by === 'source') return k ? sourceGroupLabel(k as t.LeadSource) : 'Unknown';
    if (by === 'channel') return k ? (CHANNEL_LABELS[k as t.LeadChannel] ?? k) : 'Unknown';
    return k ? (campaigns.get(k) ?? k) : 'No campaign';
  };

  type G = { label: string; leads: number; q: number; visits: number; res: number; sales: number; value: number };
  const groups = new Map<string, G & { spend: number | null }>();
  for (const r of rows) {
    const label = labelOf(r.key);
    const g = groups.get(label) ?? { label, leads: 0, q: 0, visits: 0, res: 0, sales: 0, value: 0, spend: null };
    g.leads += Number(r.leads);
    g.q += r.q;
    g.visits += r.visits;
    g.res += r.res;
    g.sales += r.sales;
    g.value += r.value;
    if (by === 'campaign' && r.key && spend.has(r.key)) g.spend = (g.spend ?? 0) + spend.get(r.key)!;
    groups.set(label, g);
  }
  const sorted = [...groups.values()].sort((a, b) => b.leads - a.leads || a.label.localeCompare(b.label));
  const more = { source: 'More sources', channel: 'More channels', campaign: 'More campaigns' }[by];
  const sum = (list: typeof sorted, label: string) => {
    const spends = list.map((g) => g.spend).filter((s): s is number => s !== null);
    return {
      label,
      leads: list.reduce((a, g) => a + g.leads, 0),
      q: list.reduce((a, g) => a + g.q, 0),
      visits: list.reduce((a, g) => a + g.visits, 0),
      res: list.reduce((a, g) => a + g.res, 0),
      sales: list.reduce((a, g) => a + g.sales, 0),
      value: list.reduce((a, g) => a + g.value, 0),
      spend: spends.length ? spends.reduce((a, s) => a + s, 0) : null,
    };
  };
  const shown =
    sorted.length <= MAX_ROWS ? sorted : [...sorted.slice(0, MAX_ROWS - 1), sum(sorted.slice(MAX_ROWS - 1), more)];
  const funnelRow = (g: (typeof shown)[number]): FunnelRow => ({
    label: g.label,
    leads: g.leads,
    qualified: g.q,
    visits: g.visits,
    reservations: g.res,
    sales: g.sales,
    value: etbM(g.value),
    spend: g.spend === null ? '—' : etbM(g.spend),
    cpl: g.spend === null ? '—' : DIV(g.spend, g.leads),
    cpql: g.spend === null ? '—' : DIV(g.spend, g.q),
    cps: g.spend === null ? '—' : DIV(g.spend, g.sales),
  });
  const total = sum(shown, 'Total');
  const anySpend = shown.some((g) => g.spend !== null);
  const note =
    by !== 'campaign'
      ? 'Spend is entered per campaign: group by campaign to see spend and costs.'
      : anySpend
        ? null
        : 'No spend entered for these months yet: enter it per campaign in Lead capture & campaigns.';
  return {
    dim: SOURCE_GROUPINGS.find((g) => g.key === by)!.dim,
    csvHead: [
      'Qualified',
      'Site visits',
      'Reservations',
      'Sales',
      'Sales value (ETB)',
      'Spend (ETB)',
      'Cost per lead (ETB)',
      'Cost per qualified lead (ETB)',
      'Cost per sale (ETB)',
    ],
    empty: shown.length ? null : 'No leads in this period.',
    rows: shown.map((g) => ({
      label: g.label,
      v: g.leads,
      extra: `${g.q} qualified`,
      csv: [
        g.q,
        g.visits,
        g.res,
        g.sales,
        g.value,
        g.spend ?? '',
        g.spend !== null && g.leads ? Math.round(g.spend / g.leads) : '',
        g.spend !== null && g.q ? Math.round(g.spend / g.q) : '',
        g.spend !== null && g.sales ? Math.round(g.spend / g.sales) : '',
      ],
    })),
    funnel: shown.length ? { rows: shown.map(funnelRow), total: funnelRow(total), note } : null,
  };
}

/** "after Qualified", "in Negotiation": the stage a lost lead was lost from, as the design words it. */
function lostStageText(stage: string | null): string {
  if (!stage) return '—';
  if (stage === 'negotiation') return 'in Negotiation';
  if (stage === 'new') return 'while New';
  try {
    return `after ${stageName(stage as t.LeadStage)}`;
  } catch {
    return stage;
  }
}

/** Lost lead report: the period's leads that are lost now, by reason, with the stage most of them were lost from. */
async function lostReport(db: DbOrTx, lens: Lens, span: Span): Promise<Built> {
  const leads = await db
    .select({ reason: t.leads.lostReason, from: lostFrom })
    .from(t.leads)
    .leftJoin(t.teams, eq(t.teams.id, t.leads.assignedTeamId))
    .where(and(leadsIn(lens), leadsInSpan(span), eq(t.leads.stage, 'lost')));
  const by = new Map<string, { n: number; from: Map<string, number> }>();
  for (const l of leads) {
    const key = l.reason ?? 'other';
    const g = by.get(key) ?? { n: 0, from: new Map() };
    g.n += 1;
    if (l.from) g.from.set(l.from, (g.from.get(l.from) ?? 0) + 1);
    by.set(key, g);
  }
  const order = Object.keys(LOST_REASONS);
  const list = [...by.entries()]
    .map(([reason, g]) => {
      // The most common stage (ties: the earlier one in the funnel).
      const from = [...g.from.entries()].sort(
        (a, b) =>
          b[1] - a[1] ||
          PIPELINE_STAGES.findIndex((s) => s.key === a[0]) - PIPELINE_STAGES.findIndex((s) => s.key === b[0]),
      )[0]?.[0];
      return { reason, v: g.n, from: from ?? null };
    })
    .sort((a, b) => b.v - a.v || order.indexOf(a.reason) - order.indexOf(b.reason));
  return {
    csvHead: ['Most common stage'],
    empty: list.length ? null : 'No lost leads in this period.',
    rows: list.map((r) => ({
      label: lostReasonLabel(r.reason),
      v: r.v,
      extra: lostStageText(r.from),
      csv: [lostStageText(r.from)],
    })),
  };
}

// ── One report, the page, the CSV ───────────────────────────────────────────────────────────────────────────────

type Built7 = { view: ReportView; csvHead: string[]; rows: Row[] };

/** The lens of the page's filters: an agent only for roles that see every lead, a project that exists. */
async function lensOf(db: DbOrTx, user: CrmUser, q: ReportsQuery) {
  const [agents, projects] = await Promise.all([
    pipelineAgents(db),
    db
      .select({ id: t.projects.id, name: t.projects.name })
      .from(t.projects)
      .orderBy(asc(t.projects.sortOrder), asc(t.projects.name)),
  ]);
  const seesAll = scopeOf(user, 'leads') === 'all';
  const agent = seesAll && agents.some((a) => a.value === q.agent) ? q.agent : '';
  const project = projects.some((p) => p.id === q.project) ? q.project : '';
  const lens: Lens = { user, agentId: agent ? agent.slice(2) : null, projectId: project || null };
  return { lens, agents, projects, seesAll, query: { ...q, agent, project } };
}

/** The report the query asks for, in the lens, as the page shows it and with its CSV columns. */
export async function buildReport(
  db: DbOrTx,
  lens: Lens,
  q: Pick<ReportsQuery, 'report' | 'period' | 'from' | 'to' | 'by' | 'touch'>,
  now = new Date(),
): Promise<Built7> {
  const span = reportSpan(q.period, now, q.from, q.to);
  const built: Built =
    q.report === 'leads'
      ? await leadReport(db, lens, span)
      : q.report === 'property'
        ? await propertyReport(db, lens, span)
        : q.report === 'visits'
          ? await visitReport(db, lens, span)
          : q.report === 'reservations'
            ? await reservationReport(db, lens, span, now)
            : q.report === 'sales'
              ? await salesReport(db, lens, span)
              : q.report === 'source'
                ? await sourceReport(db, lens, span, q.by, q.touch)
                : await lostReport(db, lens, span);
  const def = reportDef(q.report);
  const bars = barRows(built.rows.map(({ label, v, extra }) => ({ label, v, extra })));
  return {
    view: {
      key: def.key,
      title: def.title,
      dim: built.dim ?? def.dim,
      measure: def.measure,
      extraHead: def.extraHead,
      total: bars.total,
      rows: bars.rows,
      empty: built.empty,
      funnel: built.funnel ?? null,
      periodTitle: span.title,
    },
    csvHead: built.csvHead,
    rows: built.rows,
  };
}

/** The matrix header as the design writes it (`roleNames`: "Viewer", not "Viewer / Management"). */
const MATRIX_HEAD: Record<Role, string> = { ...ROLE_LABELS, viewer: 'Viewer' };
/** The design's `L`: each level's class and word. */
const CELLS = {
  full: { cls: 'acc full', label: 'Full' },
  edit: { cls: 'acc edit', label: 'Edit' },
  own: { cls: 'acc own', label: 'Own' },
  view: { cls: 'acc view', label: 'View' },
  none: { cls: 'acc none', label: '—' },
} as const;

/** The permission matrix as `permissions.ts` has it (the code that every guard checks), in the design's layout. */
export const matrixView = (): MatrixView => ({
  roles: MATRIX_ROLES.map((r) => MATRIX_HEAD[r]),
  rows: MODULES.map((m) => ({ name: m.label, cells: MATRIX_ROLES.map((r) => CELLS[LEVELS[m.key][r]]) })),
});

/** The users select's roles, in the design's order. */
const ROLE_OPTIONS: Role[] = ['super_admin', 'marketing', 'sales_manager', 'sales_agent', 'content_editor', 'viewer'];
const ROLE_SORT: Role[] = ['super_admin', 'sales_manager', 'sales_agent', 'marketing', 'content_editor', 'viewer'];

/** "now", "4 min ago", "1 h ago", "yesterday", "3 days ago", "12 Oct" (the design's "Last active"). */
function lastActive(u: Awaited<ReturnType<typeof listStaff>>[number], now: Date): string {
  if (!u.active) return 'deactivated';
  if (!u.hasPassword) {
    return u.inviteExpiresAt && u.inviteExpiresAt > now
      ? `invited · link valid until ${dayMonth(u.inviteExpiresAt, now)}`
      : u.inviteExpiresAt
        ? 'invitation expired'
        : 'not invited yet';
  }
  if (!u.lastActiveAt) return 'never';
  const ago = agoText(u.lastActiveAt, now);
  return ago === 'Just now' ? 'now' : ago === 'Yesterday' ? 'yesterday' : ago;
}

/** The users table: every account (active first, by role as the design lists them), narrowed by the search. */
async function userRows(db: DbOrTx, user: CrmUser, search: string, now: Date) {
  const staff = await listStaff(db);
  const admins = staff.filter((u) => u.active && u.role === 'super_admin');
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const rows: UserRow[] = staff
    .filter((u) => words.every((w) => `${u.name} ${u.email} ${ROLE_LABELS[u.role]}`.toLowerCase().includes(w)))
    .sort(
      (a, b) =>
        Number(b.active) - Number(a.active) ||
        ROLE_SORT.indexOf(a.role) - ROLE_SORT.indexOf(b.role) ||
        a.name.localeCompare(b.name),
    )
    .map((u) => {
      const state: UserRow['state'] = !u.active
        ? 'inactive'
        : u.hasPassword
          ? 'active'
          : !u.inviteExpiresAt
            ? 'uninvited'
            : u.inviteExpiresAt > now
              ? 'invited'
              : 'expired';
      return {
        id: u.id,
        name: u.name,
        ini: initials(u.name),
        color: avatarColor(u.id),
        email: u.email,
        role: u.role,
        twoStep: u.twoFactorEnabled ? 'On' : 'Off',
        twoStepCls: u.twoFactorEnabled ? 'p p-ok' : 'p p-warn',
        last: lastActive(u, now),
        state,
        self: u.id === user.actor.id,
        lastAdmin: u.active && u.role === 'super_admin' && admins.length === 1,
        twoFactorEnabled: u.twoFactorEnabled,
        teams: u.teams.map((x) => x.name).join(', '),
        teamIds: u.teams.map((x) => x.id),
      };
    });
  return { rows, activeCount: staff.filter((u) => u.active).length };
}

/** Everything the page renders, in the user's scope. */
export async function loadReports(db: DbOrTx, user: CrmUser, q: ReportsQuery, now = new Date()): Promise<ReportsData> {
  const { lens, agents, projects, seesAll, query } = await lensOf(db, user, q);
  const admin = can(user, 'audit.view');
  const [report, users, auditLog, teams] = await Promise.all([
    buildReport(db, lens, query, now),
    admin ? userRows(db, user, query.q, now) : Promise.resolve(null),
    admin ? auditPage(db, query, now) : Promise.resolve(null),
    admin
      ? db.select({ id: t.teams.id, name: t.teams.name }).from(t.teams).orderBy(asc(t.teams.name))
      : Promise.resolve([]),
  ]);
  const ownName = shortName(user.viewAs?.name ?? user.actor.name);
  return {
    query: { ...query, aup: auditLog?.page ?? 1 },
    report: report.view,
    reports: REPORTS.map((r) => ({ key: r.key, title: r.title, desc: r.desc })),
    agents: seesAll ? agents.map((a) => ({ value: a.value, label: a.label })) : [{ value: '', label: ownName }],
    agentFixed: !seesAll,
    projects: projects.map((p) => ({ value: p.id, label: p.name })),
    canExport: can(user, 'reports.export'),
    admin:
      admin && users && auditLog
        ? {
            matrix: matrixView(),
            users: users.rows,
            activeCount: users.activeCount,
            roles: ROLE_OPTIONS.map((r) => ({ value: r, label: ROLE_LABELS[r] })),
            teams: teams.map((x) => ({ value: x.id, label: x.name })),
            audit: auditLog,
            canManage: can(user, 'users.manage'),
          }
        : null,
  };
}

/** "galaxy-star-lost-2026-10-06-to-2026-11-05.csv" */
const fileName = (key: ReportKey, start: Date, end: Date) =>
  `galaxy-star-${key}-${addisDate(start)}-to-${addisDate(end)}.csv`;

/**
 * The report as CSV: the rows on screen (dimension, measure, share, the fourth column's figures), then their total;
 * audited as `report.exported` with the filters, the row count and the total.
 */
export async function reportCsv(
  db: DbOrTx,
  user: CrmUser,
  q: ReportsQuery,
  now = new Date(),
): Promise<{ csv: string; filename: string; count: number; total: number }> {
  const { lens, query } = await lensOf(db, user, q);
  const built = await buildReport(db, lens, query, now);
  const { view } = built;
  const span = reportSpan(query.period, now, query.from, query.to);
  const header = [view.dim, view.measure, 'Share (%)', ...built.csvHead];
  const lines = built.rows.map((r, i) => [r.label, r.v, view.rows[i]!.share, ...r.csv].map(csvCell).join(','));
  lines.push([`Total`, view.total, view.total ? 100 : 0].map(csvCell).join(','));
  const period = REPORT_PERIODS.find((p) => p.key === query.period)!.label;
  await audit(db, {
    actorId: user.actor.id,
    action: 'report.exported',
    entity: 'report',
    entityId: `report:${view.key}`,
    after: {
      count: built.rows.length,
      total: view.total,
      filters: {
        period: query.period === 'custom' ? `${query.from} – ${query.to}` : period,
        agent: lens.agentId,
        project: lens.projectId,
        ...(view.key === 'source' && { by: query.by, touch: query.touch }),
      },
    },
    ip: user.ip,
    at: now,
  });
  return {
    csv: csvText(header, lines),
    filename: fileName(view.key, span.start, span.end),
    count: built.rows.length,
    total: view.total,
  };
}
