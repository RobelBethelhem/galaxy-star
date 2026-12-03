// The sales command centre (design/CrmDashboard.dc.html; plan Phase 2 "CrmDashboard", Phase 3's remaining KPIs;
// Req §7, §7.1): everything the page renders, in the user's scope (./kpis.ts: "Own records" = their own; a role
// without access to a module gets "—" or an empty card), for the URL's date range and agent filter.
//
// Figures: Total properties and Inventory status from `units.status` (the website's one status); New and Qualified
// leads, the funnel, the sources and the trend from the period's leads (the board's scope; each lead at the furthest
// stage it reached); site visits, reservations and sales from their tables; pipeline value as the Pipeline sums it
// (`activePipelineValue`); overdue follow-ups from open tasks. Lists: the board's newest leads, follow-ups due (overdue,
// today, the next 7 days, and those ticked off today), the next 7 days' visits, the latest timeline entries of the
// leads in scope, the top properties by enquiries, the latest listings and each sales person's load.
import 'server-only';
import { and, asc, count, desc, eq, gte, inArray, isNull, lt, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/mysql-core';
import { SOURCE_LABELS } from '@/lib/attribution/vocabulary';
import { crmScreen, type CrmSlug } from '@/lib/crm-screens';
import {
  countDelta,
  percentDelta,
  type DashboardData,
  type DashboardQuery,
  type FeedItem,
  type FollowUp,
  type KpiView,
  type LatestProperty,
  type RecentLead,
  type SourceRow,
  type TeamMember,
  type TopProperty,
  type VisitRow,
} from '@/lib/crm/dashboard';
import { endOfAddisDay, longDate, periodOf, trendWeeks, weekStart } from '@/lib/crm/period';
import { PIPELINE_STAGES, etbMillions, pipelineHref, type PipelineCard } from '@/lib/crm/pipeline';
import { scheduleHref } from '@/lib/crm/schedule';
import { addisDay, addisMidnight, agoText, dayMonth, hhmm, weekdayDate } from '@/lib/crm/time';
import type { CrmUser } from '@/server/auth/guards';
import { can, scopeOf, type Role } from '@/server/auth/permissions';
import { canOpenScreen } from '@/server/auth/screens';
import * as t from '@/server/db/schema';
import type { DbOrTx } from '@/server/db/types';
import { activityItem } from '@/server/leads/feed';
import { dueChip } from '@/server/leads/followups';
import { displayName, initialsOf, shortName } from '@/server/leads/inbox';
import { activePipelineValue, newestCards, pipelineAgents } from '@/server/leads/pipeline';
import {
  FUNNEL_STAGES,
  PLANNED_VISITS,
  followUpFigures,
  leadFigures,
  leadsIn,
  liveLead,
  reservationFigures,
  salesFigures,
  sees,
  sourceFigures,
  tasksIn,
  teamFigures,
  topProperties,
  unitFigures,
  visitFigures,
  visitsIn,
  weeklyTrend,
  type Lens,
} from './kpis';

const DAY = 86_400_000;
const RECENT_LEADS = 6;
const FOLLOW_UPS = 6;
const VISITS = 5;
const FEED = 5;
const SOURCES = 8;
const NOT_SHOWN = 'not shown for your role';

/** The design's banners per role ("View as"); Super Admin and Sales Manager have none. */
export const ROLE_BANNERS: Partial<Record<Role, string>> = {
  sales_agent:
    'Sales Agent view — only leads, follow-ups and visits assigned to you are shown. Pipeline value is hidden.',
  content_editor: 'Content Editor view — sales figures are read-only and customer contact details are masked.',
  viewer: 'Read-only management view — no edits, exports are logged in the audit trail.',
  marketing: 'Marketing view — leads, sources and campaigns; reservations are read-only.',
};
/** The design's `roleLimited`: these roles don't see the pipeline value. */
const PIPELINE_VALUE_HIDDEN: Role[] = ['sales_agent', 'content_editor'];
/** The "View as" select's options, in the design's order. */
export const VIEW_AS_ROLES: Role[] = [
  'sales_manager',
  'super_admin',
  'sales_agent',
  'marketing',
  'content_editor',
  'viewer',
];

const UNIT_PILLS: Record<t.UnitStatus, [string, string]> = {
  available: ['Available', 'p p-sold'],
  reserved: ['Reserved', 'p p-res'],
  sold: ['Sold', 'p p-lost'],
};

// ── Lists ───────────────────────────────────────────────────────────────────────────────────────────────────────

function recentRow(c: PipelineCard, now: Date): RecentLead {
  const stage = PIPELINE_STAGES.find((s) => s.key === c.stage)!;
  const closed = c.stage === 'lost' || c.stage === 'sold' || c.due === 'No follow-up';
  const dueColor = closed
    ? 'var(--k-8690B0)'
    : c.dueK === 'over'
      ? 'var(--k-FF9C9C)'
      : c.dueK === 'today'
        ? 'var(--k-F3D48C)'
        : 'var(--k-C9D0E6)';
  return {
    id: c.id,
    name: c.name,
    when: agoText(new Date(c.createdAt), now),
    prop: c.prop,
    src: c.src,
    camp: c.camp,
    agent: c.agentName || 'Unassigned',
    ini: c.agent || '—',
    avCls: c.avCls,
    status: stage.name,
    stCls: stage.pill,
    due: c.due,
    dueColor,
  };
}

const taskOwner = alias(t.users, 'fu_owner');

/** Follow-ups due within a week (overdue first), with those ticked off today shown done, as the design keeps them. */
async function followUpList(db: DbOrTx, lens: Lens, now: Date): Promise<FollowUp[]> {
  const rows = await db
    .select({
      id: t.tasks.id,
      title: t.tasks.title,
      dueAt: t.tasks.dueAt,
      completedAt: t.tasks.completedAt,
      updatedAt: t.tasks.updatedAt,
      leadId: t.leads.id,
      name: t.leads.name,
      email: t.leads.email,
      phone: t.leads.phone,
      phoneE164: t.leads.phoneE164,
      assignedUserId: t.leads.assignedUserId,
      ownerName: taskOwner.name,
    })
    .from(t.tasks)
    .innerJoin(t.leads, and(eq(t.leads.id, t.tasks.leadId), liveLead))
    .leftJoin(taskOwner, eq(taskOwner.id, t.tasks.ownerId))
    .where(
      and(
        tasksIn(lens),
        lt(t.tasks.dueAt, new Date(now.getTime() + 7 * DAY)),
        or(isNull(t.tasks.completedAt), gte(t.tasks.completedAt, addisMidnight(now))),
      ),
    )
    .orderBy(asc(t.tasks.dueAt), asc(t.tasks.id))
    .limit(FOLLOW_UPS);
  return rows.map((r) => {
    // The chip as if open (the island shows "Done" for a done one, and the chip again when it is unticked).
    const chip = dueChip(r.dueAt, now);
    return {
      id: r.id,
      leadId: r.leadId,
      title: r.title,
      who: `${displayName(r, lens.user)} · ${r.leadId}`,
      agent: shortName(r.ownerName) || 'nobody',
      due: chip.due,
      late: chip.late,
      done: !!r.completedAt,
      canEdit: can(lens.user, 'pipeline.edit', { ownerId: r.assignedUserId }),
      version: r.updatedAt.toISOString(),
    };
  });
}

const visitAgent = alias(t.users, 'visit_agent');
const VISIT_TYPE_NOTE: Partial<Record<(typeof t.VISIT_TYPES)[number], string>> = {
  video: ' · video',
  representative: ' · representative',
};

/** The site visits planned in the next 7 days ("Upcoming site visits"). */
async function visitList(db: DbOrTx, lens: Lens, now: Date): Promise<VisitRow[]> {
  const rows = await db
    .select({
      id: t.siteVisits.id,
      at: t.siteVisits.at,
      type: t.siteVisits.type,
      status: t.siteVisits.status,
      name: t.leads.name,
      email: t.leads.email,
      phone: t.leads.phone,
      phoneE164: t.leads.phoneE164,
      agentName: visitAgent.name,
      listingLabel: t.listings.projectLabel,
      listingTitle: t.listings.title,
      projectName: t.projects.name,
    })
    .from(t.siteVisits)
    .innerJoin(t.leads, eq(t.leads.id, t.siteVisits.leadId))
    .leftJoin(visitAgent, eq(visitAgent.id, t.siteVisits.agentId))
    .leftJoin(t.listings, eq(t.listings.id, t.siteVisits.listingId))
    .leftJoin(t.projects, eq(t.projects.id, t.siteVisits.projectId))
    .where(
      and(
        visitsIn(lens),
        inArray(t.siteVisits.status, PLANNED_VISITS),
        gte(t.siteVisits.at, now),
        lt(t.siteVisits.at, new Date(now.getTime() + 7 * DAY)),
      ),
    )
    .orderBy(asc(t.siteVisits.at), asc(t.siteVisits.id))
    .limit(VISITS);
  return rows.map((r) => {
    const [dow, day] = weekdayDate(r.at, now).split(' ') as [string, string];
    const confirmed = r.status === 'confirmed';
    const prop =
      r.listingLabel ??
      (r.listingTitle ? [r.projectName, r.listingTitle.en].filter(Boolean).join(' · ') : (r.projectName ?? '—'));
    return {
      id: r.id,
      dow,
      day,
      time: `${hhmm(r.at)}${VISIT_TYPE_NOTE[r.type] ?? ''}`,
      who: displayName(r, lens.user),
      prop,
      agent: shortName(r.agentName) || 'No agent yet',
      status: confirmed ? 'Confirmed' : 'Scheduled',
      pCls: confirmed ? 'p p-ok' : 'p p-new',
    };
  });
}

const feedBy = alias(t.users, 'feed_by');

/** The latest timeline entries of the leads in scope ("Live activity"). */
async function feedList(db: DbOrTx, lens: Lens, now: Date): Promise<FeedItem[]> {
  const rows = await db
    .select({
      id: t.leadActivities.id,
      kind: t.leadActivities.kind,
      body: t.leadActivities.body,
      meta: t.leadActivities.meta,
      at: t.leadActivities.at,
      byUserId: t.leadActivities.byUserId,
      byName: feedBy.name,
      leadId: t.leads.id,
      name: t.leads.name,
      email: t.leads.email,
      phone: t.leads.phone,
      phoneE164: t.leads.phoneE164,
    })
    .from(t.leadActivities)
    .innerJoin(t.leads, eq(t.leads.id, t.leadActivities.leadId))
    .leftJoin(t.teams, eq(t.teams.id, t.leads.assignedTeamId))
    .leftJoin(feedBy, eq(feedBy.id, t.leadActivities.byUserId))
    .where(leadsIn(lens))
    .orderBy(desc(t.leadActivities.at), desc(t.leadActivities.id))
    .limit(FEED);
  return rows.map((r) => {
    const item = activityItem(r, now);
    const ago = agoText(r.at, now);
    const title = item.title === 'Lead created' ? 'New lead' : item.title;
    return {
      id: item.id,
      t: `${title} · ${displayName(r, lens.user)}`,
      s: [ago[0]!.toLowerCase() + ago.slice(1), item.text, r.byUserId ? `by ${item.by}` : '']
        .filter(Boolean)
        .join(' · '),
    };
  });
}

/** Names and website status of the top properties' listings and projects (CrmReports' Property interest too). */
export async function propertyRows(db: DbOrTx, top: Awaited<ReturnType<typeof topProperties>>): Promise<TopProperty[]> {
  const listingIds = top.filter((p) => p.key.startsWith('l:')).map((p) => p.key.slice(2));
  const projectIds = top.filter((p) => p.key.startsWith('p:')).map((p) => p.key.slice(2));
  const [listings, projects, units] = await Promise.all([
    listingIds.length
      ? db
          .select({
            id: t.listings.id,
            label: t.listings.projectLabel,
            title: t.listings.title,
            status: t.units.status,
            projectName: t.projects.name,
          })
          .from(t.listings)
          .innerJoin(t.units, eq(t.units.id, t.listings.unitId))
          .innerJoin(t.projects, eq(t.projects.id, t.units.projectId))
          .where(inArray(t.listings.id, listingIds))
      : Promise.resolve([]),
    projectIds.length
      ? db
          .select({ id: t.projects.id, name: t.projects.name })
          .from(t.projects)
          .where(inArray(t.projects.id, projectIds))
      : Promise.resolve([]),
    projectIds.length
      ? db
          .select({ projectId: t.units.projectId, status: t.units.status, n: count() })
          .from(t.units)
          .where(inArray(t.units.projectId, projectIds))
          .groupBy(t.units.projectId, t.units.status)
      : Promise.resolve([]),
  ]);
  const listing = new Map(listings.map((l) => [l.id, l]));
  const project = new Map(projects.map((p) => [p.id, p.name]));
  const unitStatus = (projectId: string): t.UnitStatus => {
    const of = (s: t.UnitStatus) => Number(units.find((u) => u.projectId === projectId && u.status === s)?.n ?? 0);
    return of('available') ? 'available' : of('reserved') ? 'reserved' : 'sold';
  };
  return top.map((p) => {
    const id = p.key.slice(2);
    const l = p.key.startsWith('l:') ? listing.get(id) : undefined;
    const name = l ? (l.label ?? `${l.projectName} · ${l.title.en}`) : (project.get(id) ?? id);
    const [status, pCls] = UNIT_PILLS[l ? l.status : unitStatus(id)];
    return { key: p.key, name, status, pCls, e: p.e, v: p.v, r: p.r };
  });
}

/** The three listings added last ("Latest properties"). */
async function latestListings(db: DbOrTx, now: Date): Promise<LatestProperty[]> {
  const rows = await db
    .select({
      id: t.listings.id,
      title: t.listings.title,
      createdAt: t.listings.createdAt,
      code: t.units.code,
      price: t.units.priceEtb,
      status: t.units.status,
      projectName: t.projects.name,
    })
    .from(t.listings)
    .innerJoin(t.units, eq(t.units.id, t.listings.unitId))
    .innerJoin(t.projects, eq(t.projects.id, t.units.projectId))
    .orderBy(desc(t.listings.createdAt), asc(t.listings.sortOrder), asc(t.listings.id))
    .limit(3);
  return rows.map((r) => {
    const days = addisDay(now) - addisDay(r.createdAt);
    const added =
      days <= 0
        ? 'added today'
        : days === 1
          ? 'yesterday'
          : days < 7
            ? `${days} days ago`
            : `added ${dayMonth(r.createdAt, now)}`;
    const [status, pCls] = UNIT_PILLS[r.status];
    return {
      id: r.id,
      name: `${r.projectName} · ${r.code}`,
      sub: [r.title.en, r.price ? etbMillions(r.price) : 'price on request', added].join(' · '),
      status,
      pCls,
    };
  });
}

/** "Who is following up?": the sales people in the lens, with their load. */
async function teamList(
  db: DbOrTx,
  lens: Lens,
  agents: Awaited<ReturnType<typeof pipelineAgents>>,
  now: Date,
): Promise<TeamMember[]> {
  const all = agents.map((a) => a.value.slice(2));
  const scope = scopeOf(lens.user, 'leads');
  const ids =
    scope === 'none'
      ? []
      : scope === 'own'
        ? all.filter((id) => id === lens.user.id)
        : lens.agentId
          ? [lens.agentId]
          : all;
  if (!ids.length) return [];
  const start = weekStart(now);
  const [people, memberships, figures] = await Promise.all([
    db.select({ id: t.users.id, name: t.users.name, role: t.users.role }).from(t.users).where(inArray(t.users.id, ids)),
    db
      .select({ userId: t.teamMembers.userId, name: t.teams.name, kind: t.teams.kind })
      .from(t.teamMembers)
      .innerJoin(t.teams, eq(t.teams.id, t.teamMembers.teamId))
      .where(inArray(t.teamMembers.userId, ids))
      .orderBy(asc(t.teamMembers.sort), asc(t.teams.name)),
    teamFigures(db, lens, ids, now, { start, end: new Date(start.getTime() + 7 * DAY) }),
  ]);
  const byId = new Map(people.map((p) => [p.id, p]));
  return ids.map((id) => {
    const p = byId.get(id)!;
    const avatar = agents.find((a) => a.value === `u:${id}`)!;
    const desk = memberships.find((m) => m.userId === id && m.kind !== 'nurture')?.name;
    const f = figures.get(id)!;
    return {
      id,
      name: p.name,
      ini: initialsOf(p.name),
      avCls: avatar.avCls,
      role: p.role === 'sales_manager' ? 'Sales Manager' : (desk ?? 'Sales Agent'),
      ...f,
    };
  });
}

/** A source as the Dashboard's and the Reports' source lists name it: the design's "Walk-in / Phone" together. */
export const sourceGroupLabel = (source: t.LeadSource) =>
  source === 'walk_in' || source === 'phone' ? 'Walk-in / Phone' : SOURCE_LABELS[source];

/** Leads per original source, the design's "Walk-in / Phone" together, at most 8 rows (the rest as "More sources"). */
function sourceRows(rows: Awaited<ReturnType<typeof sourceFigures>>): SourceRow[] {
  const merged = new Map<string, SourceRow>();
  for (const r of rows) {
    const label = sourceGroupLabel(r.source);
    const row = merged.get(label) ?? { label, v: 0, q: 0 };
    row.v += r.v;
    row.q += r.q;
    merged.set(label, row);
  }
  const list = [...merged.values()].sort((a, b) => b.v - a.v || a.label.localeCompare(b.label));
  if (list.length <= SOURCES) return list;
  const rest = list.slice(SOURCES - 1);
  return [
    ...list.slice(0, SOURCES - 1),
    { label: 'More sources', v: rest.reduce((s, r) => s + r.v, 0), q: rest.reduce((s, r) => s + r.q, 0) },
  ];
}

// ── The page ────────────────────────────────────────────────────────────────────────────────────────────────────

/** Active sales agents, for "View as" a person (Super Admin). */
export async function viewAsPeople(db: DbOrTx): Promise<{ id: string; name: string }[]> {
  return db
    .select({ id: t.users.id, name: t.users.name })
    .from(t.users)
    .where(and(eq(t.users.role, 'sales_agent'), eq(t.users.active, true), eq(t.users.banned, false)))
    .orderBy(asc(t.users.name));
}

export async function loadDashboard(
  db: DbOrTx,
  user: CrmUser,
  q: DashboardQuery,
  now = new Date(),
): Promise<DashboardData> {
  const agents = await pipelineAgents(db);
  const seesAll = scopeOf(user, 'leads') === 'all';
  const agent = seesAll && agents.some((a) => a.value === q.agent) ? q.agent : '';
  const lens: Lens = { user, agentId: agent ? agent.slice(2) : null };
  const query = { ...q, agent };
  const period = periodOf(q.range, now);
  const endOfToday = endOfAddisDay(now);
  const weeks = trendWeeks(now);
  const leadsSeen = sees(lens, 'leads');
  const showPipelineValue = !PIPELINE_VALUE_HIDDEN.includes(user.role);

  const [units, leads, sources, trend, visits, reservations, sales, followUps, pipelineValue] = await Promise.all([
    unitFigures(db),
    leadFigures(db, lens, period),
    sourceFigures(db, lens, period),
    weeklyTrend(db, lens, weeks),
    visitFigures(db, lens, period, endOfToday),
    reservationFigures(db, lens, now),
    salesFigures(db, lens, period),
    followUpFigures(db, lens, now, endOfToday),
    leadsSeen && showPipelineValue
      ? activePipelineValue(db, user, lens.agentId ? eq(t.leads.assignedUserId, lens.agentId) : undefined)
      : Promise.resolve(null),
  ]);
  const [recent, fuList, visitRows, feed, top, latest, team] = await Promise.all([
    newestCards(
      db,
      user,
      lens.agentId ? eq(t.leads.assignedUserId, lens.agentId) : undefined,
      RECENT_LEADS,
      now,
      agents,
    ),
    followUpList(db, lens, now),
    visitList(db, lens, now),
    feedList(db, lens, now),
    topProperties(db, lens, period).then((rows) => propertyRows(db, rows)),
    latestListings(db, now),
    teamList(db, lens, agents, now),
  ]);

  const open = (slug: CrmSlug, href: string = crmScreen(slug).path) => (canOpenScreen(user, slug) ? href : null);
  const owner = agent || undefined;
  const links = {
    pipeline: open('pipeline', pipelineHref({ owner })),
    reports: open('reports'),
    leadGen: open('lead-gen'),
    inventory: open('inventory'),
    schedule: open('schedule'),
    // Follow-ups & visits' task list, overdue first (the Agent filter carried over).
    tasks: open('schedule', scheduleHref({ agent: owner })),
  };

  const [newN, , qualifiedN] = leads.funnel as [number, number, number];
  const seen = (module: Parameters<typeof sees>[1], n: number) => (sees(lens, module) ? n : null);
  const kpis: KpiView[] = [
    {
      key: 'properties',
      label: 'Total properties',
      n: units.total,
      kind: 'int',
      delta: '',
      note: `${units.available} available · ${units.reserved} reserved · ${units.sold} sold`,
      href: links.inventory,
      alert: false,
    },
    {
      key: 'new',
      label: 'New leads',
      n: seen('leads', newN),
      kind: 'int',
      delta: leadsSeen ? percentDelta(newN, leads.prevNew) : '',
      note: leadsSeen ? 'vs previous period' : NOT_SHOWN,
      href: links.pipeline,
      alert: false,
    },
    {
      key: 'qualified',
      label: 'Qualified leads',
      n: seen('leads', qualifiedN),
      kind: 'int',
      delta: leadsSeen ? percentDelta(qualifiedN, leads.prevQualified) : '',
      note: leadsSeen ? `${newN ? Math.round((qualifiedN / newN) * 100) : 0}% of new leads` : NOT_SHOWN,
      href: links.pipeline,
      alert: false,
    },
    {
      key: 'visits',
      label: 'Site visits',
      n: seen('visits', visits.inPeriod),
      kind: 'int',
      delta: '',
      note: sees(lens, 'visits') ? `${visits.upcoming} upcoming this week` : NOT_SHOWN,
      href: links.schedule,
      alert: false,
    },
    {
      key: 'reservations',
      label: 'Reservations',
      n: seen('reservations', reservations.active),
      kind: 'int',
      delta: '',
      note: sees(lens, 'reservations')
        ? `active · ${reservations.expiring} expire in 7 days${reservations.expired ? ` · ${reservations.expired} expired, awaiting decision` : ''}`
        : NOT_SHOWN,
      href: links.inventory,
      alert: false,
    },
    {
      key: 'sales',
      label: 'Sales',
      n: seen('reservations', sales.count),
      kind: 'int',
      delta: sees(lens, 'reservations') ? countDelta(sales.count, sales.prevCount) : '',
      note: sees(lens, 'reservations') ? `${etbMillions(sales.value)} completed` : NOT_SHOWN,
      href: links.reports,
      alert: false,
    },
    ...(showPipelineValue
      ? [
          {
            key: 'pipeline',
            label: 'Pipeline value',
            n: pipelineValue,
            kind: 'etb',
            delta: '',
            note: leadsSeen ? 'active opportunities' : NOT_SHOWN,
            href: links.pipeline,
            alert: false,
          } satisfies KpiView,
        ]
      : []),
    {
      key: 'overdue',
      label: 'Overdue follow-ups',
      n: seen('pipeline', followUps.overdue),
      kind: 'int',
      delta: '',
      note: !sees(lens, 'pipeline') ? NOT_SHOWN : followUps.overdue ? 'need action now →' : 'none overdue',
      href: open('pipeline', pipelineHref({ due: 'over', owner })),
      alert: followUps.overdue > 0,
    },
  ];

  return {
    query,
    generatedAt: now.toISOString(),
    dateText: longDate(now),
    rangeTitle: period.title,
    banner: ROLE_BANNERS[user.role] ?? null,
    kpis,
    trend: weeks.map((w, i) => ({ label: w.label, n: trend[i]!.n, q: trend[i]!.q })),
    funnel: FUNNEL_STAGES.map((s, i) => ({
      label: PIPELINE_STAGES.find((p) => p.key === s)!.name,
      v: leads.funnel[i]!,
    })),
    lost: leads.lost,
    seesLeads: leadsSeen,
    sources: sourceRows(sources),
    recent: recent.map((c) => recentRow(c, now)),
    followUps: { items: fuList, overdue: followUps.overdue, today: followUps.today },
    visits: visitRows,
    feed,
    top,
    inventory: units,
    latest,
    team,
    agents: seesAll ? agents.map((a) => ({ value: a.value, label: a.label })) : [],
    links,
  };
}
