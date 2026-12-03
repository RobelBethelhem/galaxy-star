// Follow-ups & visits (design/CrmSchedule.dc.html), read in the user's scope: the week's site visits as the calendar's
// cards (Monday to Saturday, and Sunday when a visit falls on one), each visit's details, the follow-up tasks by due
// tab, the Agent filter and, for "New site visit", the create form's choices.
// Scope ("Site visits" and "Pipeline, notes & follow-ups" rows of the matrix): an agent sees the visits they lead and
// the tasks they own; managers, Marketing and Viewers see everyone's (Marketing and Viewers read only); Content
// Editors don't open the screen. Phones and emails show only to the sales roles (the reminder link needs one).
import 'server-only';
import { and, asc, desc, eq, gte, inArray, isNull, like, lt, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/mysql-core';
import { inventoryUnitHref } from '@/lib/crm/inventory';
import { OPEN_STAGES } from '@/lib/crm/lead-profile';
import {
  DEFAULT_SCHEDULE_QUERY,
  HOUR_LABELS,
  TASK_TABS,
  TASK_TYPE_LABELS,
  cardBox,
  dowOf,
  lanesOf,
  mondayOf,
  relativeWeek,
  shortProject,
  timeRange,
  typeText,
  visitDate,
  visitorTime,
  weekRange,
  whoText,
  type AgentOption,
  type CreateOptions,
  type DayView,
  type ScheduleData,
  type ScheduleQuery,
  type TaskItem,
  type TaskTab,
  type VisitCard,
  type VisitDetail,
} from '@/lib/crm/schedule';
import { addisDate, addisDay, addisMidnight, addisWeekday, dayMonth, hhmm } from '@/lib/crm/time';
import type { CrmUser } from '@/server/auth/guards';
import { can, contactVisible, scopeOf } from '@/server/auth/permissions';
import { canOpenScreen } from '@/server/auth/screens';
import * as t from '@/server/db/schema';
import type { DbOrTx } from '@/server/db/types';
import { dueChip } from '@/server/leads/followups';
import { canSeeLead, displayName } from '@/server/leads/inbox';
import { pipelineAgents } from '@/server/leads/pipeline';
import { liveLead, tasksIn, visitsIn, type Lens } from '@/server/reports/kpis';
import { placeText, reminderText } from './visits';

export { HOUR_LABELS };

const DAY = 86_400_000;
const MAX_VISITS = 400;
const MAX_TASKS = 60;
const MAX_LEAD_CHOICES = 400;

const visitAgent = alias(t.users, 'visit_agent');
const taskOwner = alias(t.users, 'task_owner');
const taskListing = alias(t.listings, 'task_listing');
const taskUnit = alias(t.units, 'task_unit');
const taskProject = alias(t.projects, 'task_project');

const likeText = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

const visitColumns = {
  id: t.siteVisits.id,
  leadId: t.siteVisits.leadId,
  at: t.siteVisits.at,
  minutes: t.siteVisits.durationMinutes,
  type: t.siteVisits.type,
  channel: t.siteVisits.videoChannel,
  status: t.siteVisits.status,
  outcome: t.siteVisits.outcome,
  notes: t.siteVisits.notes,
  timeZone: t.siteVisits.timeZone,
  agentId: t.siteVisits.agentId,
  updatedAt: t.siteVisits.updatedAt,
  name: t.leads.name,
  email: t.leads.email,
  phone: t.leads.phone,
  phoneE164: t.leads.phoneE164,
  leadOwner: t.leads.assignedUserId,
  leadStage: t.leads.stage,
  agentName: visitAgent.name,
  unitCode: t.units.code,
  unitProject: t.units.projectId,
  unitShared: sql<number>`exists(select 1 from units u2 where u2.code = ${t.units.code} and u2.project_id <> ${t.units.projectId})`,
  listingLabel: t.listings.projectLabel,
  listingTitle: t.listings.title,
  projectName: t.projects.name,
};
type Row = Awaited<ReturnType<typeof visitRows>>[number];

function visitRows(db: DbOrTx, where: SQL | undefined, limit = MAX_VISITS) {
  return db
    .select(visitColumns)
    .from(t.siteVisits)
    .innerJoin(t.leads, and(eq(t.leads.id, t.siteVisits.leadId), liveLead))
    .leftJoin(visitAgent, eq(visitAgent.id, t.siteVisits.agentId))
    .leftJoin(t.units, eq(t.units.id, t.siteVisits.unitId))
    .leftJoin(t.listings, eq(t.listings.id, t.siteVisits.listingId))
    .leftJoin(t.projects, eq(t.projects.id, t.siteVisits.projectId))
    .where(where)
    .orderBy(asc(t.siteVisits.at), asc(t.siteVisits.id))
    .limit(limit);
}

const placeOfRow = (r: Row) =>
  placeText({
    unitCode: r.unitCode,
    listingLabel: r.listingLabel,
    listingTitle: r.listingTitle?.en ?? null,
    projectName: r.projectName,
    type: r.type,
    channel: r.channel,
  });

function detailOf(
  r: Row,
  user: CrmUser,
  agents: Map<string, { ini: string; avCls: string }>,
  reminders: string[],
  now: Date,
): VisitDetail {
  const name = displayName(r, user);
  const local = visitorTime(r.at, r.timeZone);
  const place = placeOfRow(r);
  const canEdit = can(user, 'visits.edit', { ownerId: r.agentId });
  const planned = r.status === 'scheduled' || r.status === 'confirmed';
  const wa = r.phoneE164 && contactVisible(user) && canEdit && planned ? r.phoneE164.replace(/\D/g, '') : null;
  const agent = r.agentId ? agents.get(r.agentId) : undefined;
  return {
    id: r.id,
    status: r.status,
    who: whoText(name, r.type),
    leadId: r.leadId,
    leadHref: canSeeLead(user, { assignedUserId: r.leadOwner }) ? `/admin/leads/${r.leadId}` : null,
    leadName: name,
    leadStage: r.leadStage,
    unit: place,
    unitHref:
      r.unitCode && r.unitProject && canOpenScreen(user, 'inventory')
        ? inventoryUnitHref(r.unitCode, r.unitProject, !!Number(r.unitShared))
        : null,
    date: visitDate(r.at),
    time: `${timeRange(r.at, r.minutes)} Addis time${local ? ` · ${local}` : ''}`,
    kind: typeText(r.type, r.channel),
    type: r.type,
    agentIni: r.agentId ? (agent?.ini ?? initials(r.agentName ?? '')) : '—',
    agentCls: agent?.avCls ?? 'av',
    agentName: r.agentName ?? 'No agent yet',
    agent: r.agentId ? `u:${r.agentId}` : '',
    notes: r.notes ?? '',
    outcome: r.outcome ?? '',
    at: r.at.toISOString(),
    dateValue: addisDate(r.at),
    timeValue: hhmm(r.at),
    minutes: r.minutes,
    timeZone: r.timeZone,
    canEdit,
    canReassign: can(user, 'visits.manage'),
    canEditLead: can(user, 'pipeline.edit', { ownerId: r.leadOwner }),
    waHref: wa
      ? `https://wa.me/${wa}?text=${encodeURIComponent(
          reminderText({ name, at: r.at, minutes: r.minutes, place, timeZone: r.timeZone, now }),
        )}`
      : null,
    reminders,
    version: r.updatedAt.toISOString(),
  };
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '—';

// ── Follow-up tasks ───────────────────────────────────────────────────────────────────────────────────────────

async function taskList(db: DbOrTx, lens: Lens, tab: TaskTab, q: string, now: Date): Promise<ScheduleData['tasks']> {
  const midnight = addisMidnight(now);
  const tonight = new Date(midnight.getTime() + DAY);
  const open = isNull(t.tasks.completedAt);
  const TAB_WHERE: Record<TaskTab, SQL> = {
    over: and(open, lt(t.tasks.dueAt, now))!,
    today: and(open, gte(t.tasks.dueAt, now), lt(t.tasks.dueAt, tonight))!,
    up: and(open, gte(t.tasks.dueAt, tonight))!,
    done: gte(t.tasks.completedAt, midnight),
  };
  const search = q
    ? or(like(t.leads.name, likeText(q)), like(t.leads.id, likeText(q)), like(t.tasks.title, likeText(q)))
    : undefined;
  const base = and(tasksIn(lens), search);
  const [counts, rows] = await Promise.all([
    db
      .select({
        over: sql<number>`cast(sum(${TAB_WHERE.over}) as signed)`,
        today: sql<number>`cast(sum(${TAB_WHERE.today}) as signed)`,
        up: sql<number>`cast(sum(${TAB_WHERE.up}) as signed)`,
        done: sql<number>`cast(sum(${TAB_WHERE.done}) as signed)`,
      })
      .from(t.tasks)
      .innerJoin(t.leads, and(eq(t.leads.id, t.tasks.leadId), liveLead))
      .where(base),
    db
      .select({
        id: t.tasks.id,
        kind: t.tasks.kind,
        title: t.tasks.title,
        dueAt: t.tasks.dueAt,
        completedAt: t.tasks.completedAt,
        updatedAt: t.tasks.updatedAt,
        leadId: t.leads.id,
        name: t.leads.name,
        email: t.leads.email,
        phone: t.leads.phone,
        phoneE164: t.leads.phoneE164,
        leadOwner: t.leads.assignedUserId,
        leadProject: t.projects.name,
        ownerName: taskOwner.name,
        unitCode: taskUnit.code,
        listingProject: taskProject.name,
      })
      .from(t.tasks)
      .innerJoin(t.leads, and(eq(t.leads.id, t.tasks.leadId), liveLead))
      .leftJoin(t.projects, eq(t.projects.id, t.leads.projectId))
      .leftJoin(taskOwner, eq(taskOwner.id, t.tasks.ownerId))
      .leftJoin(taskListing, eq(taskListing.id, sql`coalesce(${t.tasks.listingId}, ${t.leads.listingId})`))
      .leftJoin(taskUnit, eq(taskUnit.id, taskListing.unitId))
      .leftJoin(taskProject, eq(taskProject.id, taskUnit.projectId))
      .where(and(base, TAB_WHERE[tab]))
      .orderBy(tab === 'done' ? desc(t.tasks.completedAt) : asc(t.tasks.dueAt), asc(t.tasks.id))
      .limit(MAX_TASKS),
  ]);
  const c = counts[0];
  const items: TaskItem[] = rows.map((r) => {
    const chip = dueChip(r.dueAt, now);
    const days = addisDay(r.dueAt) - addisDay(now);
    const project = r.listingProject ?? r.leadProject;
    return {
      id: r.id,
      leadId: r.leadId,
      type: TASK_TYPE_LABELS[r.kind] ?? 'Task',
      title: r.title,
      lead: `${displayName(r, lens.user)} · ${r.leadId}`,
      leadHref: canSeeLead(lens.user, { assignedUserId: r.leadOwner }) ? `/admin/leads/${r.leadId}` : null,
      prop: project && r.unitCode ? `${shortProject(project)} ${r.unitCode}` : (r.leadProject ?? '—'),
      agentName: r.ownerName ?? 'Former staff',
      due: chip.due,
      tab: chip.late ? 'over' : days <= 0 ? 'today' : 'up',
      done: !!r.completedAt,
      canEdit: can(lens.user, 'pipeline.edit', { ownerId: r.leadOwner }),
      version: r.updatedAt.toISOString(),
    };
  });
  return {
    tabs: TASK_TABS.map(([key, label]) => ({ key, label, n: Number(c?.[key] ?? 0) })),
    items,
  };
}

// ── The create form ("New site visit") ────────────────────────────────────────────────────────────────────────

async function createOptions(
  db: DbOrTx,
  user: CrmUser,
  agents: AgentOption[],
  forLead: string,
  now: Date,
): Promise<CreateOptions> {
  const own = scopeOf(user, 'leads') === 'own';
  const [leads, listings, projects] = await Promise.all([
    db
      .select({
        id: t.leads.id,
        name: t.leads.name,
        email: t.leads.email,
        phone: t.leads.phone,
        phoneE164: t.leads.phoneE164,
        listingId: t.leads.listingId,
        projectId: t.leads.projectId,
        owner: t.leads.assignedUserId,
      })
      .from(t.leads)
      .where(
        and(
          liveLead,
          or(
            inArray(t.leads.stage, [...OPEN_STAGES, 'reserved']),
            eq(t.leads.id, forLead.startsWith('GS-') ? forLead : ''),
          ),
          own ? eq(t.leads.assignedUserId, user.id) : undefined,
        ),
      )
      .orderBy(asc(t.leads.name), asc(t.leads.id))
      .limit(MAX_LEAD_CHOICES),
    db
      .select({
        id: t.listings.id,
        title: t.listings.title,
        label: t.listings.projectLabel,
        code: t.units.code,
        project: t.projects.name,
        sort: t.projects.sortOrder,
      })
      .from(t.listings)
      .innerJoin(t.units, eq(t.units.id, t.listings.unitId))
      .innerJoin(t.projects, eq(t.projects.id, t.units.projectId))
      .orderBy(asc(t.projects.sortOrder), asc(t.units.code)),
    db.select({ id: t.projects.id, name: t.projects.name }).from(t.projects).orderBy(asc(t.projects.sortOrder)),
  ]);
  const salesIds = new Set(agents.map((a) => a.value));
  const choices = leads.map((l) => ({
    id: l.id,
    label: `${displayName(l, user)} · ${l.id}`,
    property: l.listingId ? `l:${l.listingId}` : l.projectId ? `p:${l.projectId}` : '',
    agent: l.owner && salesIds.has(`u:${l.owner}`) ? `u:${l.owner}` : '',
  }));
  const picked = choices.find((c) => c.id === forLead);
  const self = salesIds.has(`u:${user.id}`) ? `u:${user.id}` : '';
  const tomorrow = new Date(now.getTime() + DAY);
  return {
    leads: choices,
    properties: [
      ...listings.map((l) => ({
        value: `l:${l.id}`,
        label: `${shortProject(l.project)} · ${l.code} · ${l.label ?? l.title.en ?? l.id}`,
      })),
      ...projects.map((p) => ({ value: `p:${p.id}`, label: `${p.name} (no unit)` })),
    ],
    agents: own ? agents.filter((a) => a.value === self) : agents,
    agentFixed: own,
    defaults: {
      lead: picked?.id ?? '',
      property: picked?.property ?? '',
      agent: own ? self : (picked?.agent ?? self),
      // Tomorrow 10:00 (Monday when tomorrow is a Sunday).
      date: addisDate(addisWeekday(tomorrow) === 0 ? new Date(tomorrow.getTime() + DAY) : tomorrow),
      time: '10:00',
    },
  };
}

// ── The screen ────────────────────────────────────────────────────────────────────────────────────────────────

export async function loadSchedule(
  db: DbOrTx,
  user: CrmUser,
  query: ScheduleQuery = DEFAULT_SCHEDULE_QUERY,
  now = new Date(),
): Promise<ScheduleData> {
  const everyone = scopeOf(user, 'visits') === 'all';
  const agentRows = await pipelineAgents(db);
  const agents: AgentOption[] = agentRows.map((a) => ({ value: a.value, label: a.label }));
  const agentFilter = everyone && agents.some((a) => a.value === query.agent) ? query.agent : '';
  const lens: Lens = { user, agentId: agentFilter ? agentFilter.slice(2) : null };
  const q = { ...query, agent: agentFilter };

  const thisMonday = mondayOf(now);
  const monday = q.week ? new Date(`${q.week}T00:00:00.000+03:00`) : thisMonday;
  const end = new Date(monday.getTime() + 7 * DAY);
  const search = q.q
    ? or(
        like(t.leads.name, likeText(q.q)),
        like(t.leads.id, likeText(q.q)),
        like(t.siteVisits.id, likeText(q.q)),
        like(t.units.code, likeText(q.q)),
        like(t.projects.name, likeText(q.q)),
      )
    : undefined;
  const canCreate = can(user, 'visits.create') && !user.readOnly;

  const [rows, selectedRow, tasks, create] = await Promise.all([
    visitRows(db, and(visitsIn(lens), gte(t.siteVisits.at, monday), lt(t.siteVisits.at, end), search)),
    q.visit
      ? visitRows(db, and(visitsIn({ user, agentId: null }), eq(t.siteVisits.id, q.visit)), 1)
      : Promise.resolve([]),
    taskList(db, lens, q.tasks, q.q, now),
    canCreate && q.create ? createOptions(db, user, agents, q.create, now) : Promise.resolve(null),
  ]);

  // ── Days and cards ──
  const sunday = rows.some((r) => addisWeekday(r.at) === 0);
  const today = addisDay(now);
  const days: DayView[] = Array.from({ length: sunday ? 7 : 6 }, (_, i) => {
    const d = new Date(monday.getTime() + i * DAY);
    const n = new Date(d.getTime() + 3 * 3_600_000).getUTCDate();
    return { dow: dowOf(d), n, today: addisDay(d) === today, date: addisDate(d), evs: [] };
  });
  rows.forEach((r) => {
    const di = (addisWeekday(r.at) + 6) % 7;
    const day = days[di];
    if (!day) return;
    const { top, h } = cardBox(r.at, r.minutes);
    const label = {
      scheduled: 'Scheduled',
      confirmed: 'Confirmed',
      completed: 'Completed',
      cancelled: 'Cancelled',
      no_show: 'No-show',
    }[r.status];
    const who = whoText(displayName(r, user), r.type);
    const card: VisitCard = {
      id: r.id,
      status: r.status,
      who,
      time: timeRange(r.at, r.minutes),
      unit: placeOfRow(r),
      top,
      h,
      lane: [0, 1],
      d: (di * 0.06 + day.evs.length * 0.04).toFixed(2),
      aria: `${who}, ${day.dow} ${day.n}, ${hhmm(r.at)}, ${label}`,
      version: r.updatedAt.toISOString(),
    };
    day.evs.push(card);
  });
  for (const day of days) {
    const lanes = lanesOf(day.evs.map((e) => ({ start: e.top, end: e.top + e.h })));
    day.evs.forEach((e, i) => (e.lane = lanes[i]!));
  }

  // ── Details: every visit of the week (a click shows it at once), and the selected one ──
  const avatars = new Map(agentRows.map((a) => [a.value.slice(2), { ini: a.ini, avCls: a.avCls }]));
  const pick = selectedRow[0] ?? rows.find((r) => r.id === q.visit) ?? rows[0] ?? null;
  const shown = [...rows, ...(pick && !rows.some((r) => r.id === pick.id) ? [pick] : [])];
  const reminderRows = shown.length
    ? await db
        .select({
          visitId: t.visitReminders.visitId,
          kind: t.visitReminders.kind,
          visitAt: t.visitReminders.visitAt,
          sentAt: t.visitReminders.sentAt,
        })
        .from(t.visitReminders)
        .where(
          inArray(
            t.visitReminders.visitId,
            shown.map((r) => r.id),
          ),
        )
    : [];
  const remindersOf = (r: Row) =>
    reminderRows
      .filter((x) => x.visitId === r.id && x.visitAt.getTime() === r.at.getTime())
      .sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime())
      .map((x) => `Agent reminded ${x.kind} before · ${dayMonth(x.sentAt, now)}, ${hhmm(x.sentAt)}`);
  const details = Object.fromEntries(shown.map((r) => [r.id, detailOf(r, user, avatars, remindersOf(r), now)]));

  // ── The week segment: the shown week between its neighbours (the design's "Last week" / "This week") ──
  const key = addisDate(monday);
  const shift = (n: number) => new Date(monday.getTime() + n * 7 * DAY);
  const name = (d: Date) => {
    const rel = relativeWeek(d, now);
    return rel ? `${rel} · ${weekRange(d)}` : weekRange(d);
  };
  const isThis = key === addisDate(thisMonday);
  const isLast = key === addisDate(new Date(thisMonday.getTime() - 7 * DAY));
  const weeks = [
    { label: name(shift(-1)), week: addisDate(shift(-1)), on: false, extra: isLast },
    { label: name(monday), week: key, on: true, extra: false },
    { label: name(shift(1)), week: addisDate(shift(1)), on: false, extra: !isLast },
    ...(isThis || isLast || key === addisDate(new Date(thisMonday.getTime() + 7 * DAY))
      ? []
      : [{ label: `This week · ${weekRange(thisMonday)}`, week: addisDate(thisMonday), on: false, extra: true }]),
  ];
  const rel = relativeWeek(monday, now);

  return {
    query: q,
    week: {
      key,
      label: name(monday),
      phrase: rel ? rel.toLowerCase() : `in the week of ${weekRange(monday)}`,
      prev: addisDate(shift(-1)),
      next: addisDate(shift(1)),
      thisWeek: addisDate(thisMonday),
    },
    weeks,
    days,
    visitCount: rows.length,
    agents,
    agentLocked: !everyone,
    selected: pick ? details[pick.id]! : null,
    details,
    tasks,
    canCreate,
    create,
    today: addisDate(now),
    generatedAt: now.toISOString(),
  };
}
