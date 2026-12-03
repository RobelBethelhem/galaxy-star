// The Leads inbox's data (design/CrmLeads.dc.html; plan Phase 2): the list with its source tabs, search and filters
// (URL state, src/lib/crm/leads-query.ts), the KPI row, the selected lead's panel (contact, owner and suggestion,
// duplicate, what was captured, where they came from, the journey, notes and next steps) and the routing switches.
// Everything is scoped to the user: "Own records" (a Sales Agent) sees only the leads assigned to them; phone numbers
// and emails are masked for the roles that may not see them (contactVisible).
import 'server-only';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  like,
  lte,
  ne,
  notInArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { CHANNEL_LABELS, SOURCE_LABELS } from '@/lib/attribution/vocabulary';
import { CAPTURE_FORMS, INBOX_GROUPS, type CaptureFormKey, type InboxGroup } from '@/lib/capture-forms';
import { ETB_BUDGETS, MEETING_MODES, MEETING_TOPICS, USD_BUDGETS } from '@/lib/capture-options';
import type { InboxQuery } from '@/lib/crm/leads-query';
import type {
  Fact,
  InboxData,
  InboxKpis,
  JourneyKind,
  LeadDetail,
  LeadRow,
  OptionGroup,
  OwnerOption,
  RuleSwitch,
  TabView,
} from '@/lib/crm/leads-view';
import { HEARD_OPTIONS } from '@/lib/crm/leads-view';
import { addisMidnight, agoText, dayMonth, dueText, whenText } from '@/lib/crm/time';
import { pageLabel } from '@/server/attribution/journey';
import type { CrmUser } from '@/server/auth/guards';
import { can, contactVisible, maskEmail, maskPhone, scopeOf } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { DbOrTx } from '@/server/db/types';
import { routeCandidates, type LeadFacts, type Rule } from './routing';
import { slaSettings, slaView, type SlaSettings } from './sla';

const DAY = 86_400_000;
/** Rows the list shows at once (the design has no paging; the filters and search narrow it). */
export const LIST_LIMIT = 200;
const OPEN_STAGES: t.LeadStage[] = ['new', 'contacted'];
const CLOSED_STAGES: t.LeadStage[] = ['lost', 'sold'];

// ── Small formatting helpers ──────────────────────────────────────────────────────────────────────────────────

/** "Hana Girma" → "Hana G." (the designs' short names). */
export function shortName(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '';
  return parts.length === 1 ? parts[0]! : `${parts[0]} ${parts[parts.length - 1]![0]}.`;
}
/** The design's `ini()`: the first letters of the first two words. */
export const initialsOf = (name: string) =>
  name
    .split(' ')
    .filter(Boolean)
    .map((x) => x[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
/** The design's avatar colours (`avc()`), stable per lead. */
export const avatarClass = (id: string) => {
  const i = Number(/(\d+)$/.exec(id)?.[1] ?? 0) % 5;
  return 'av' + (i ? ` a${i + 1}` : '');
};

/** The design's status pills; "Nurture" is the nurture desk, not a stage (plan §4 deviation 3). */
const STAGE_PILLS: Record<t.LeadStage, [string, string]> = {
  new: ['New', 'p p-new'],
  contacted: ['Contacted', 'p p-con'],
  qualified: ['Qualified', 'p p-qual'],
  site_visit: ['Site visit', 'p p-visit'],
  negotiation: ['Negotiation', 'p p-neg'],
  reserved: ['Reserved', 'p p-res'],
  sold: ['Sold', 'p p-sold'],
  lost: ['Lost', 'p p-lost'],
};
export const statusPill = (stage: t.LeadStage, nurture: boolean): [string, string] =>
  nurture && OPEN_STAGES.includes(stage) ? ['Nurture', 'p p-lost'] : STAGE_PILLS[stage];

/** The source tabs' chips (the design's SRC). */
const GROUP_CLS: Record<InboxGroup, string> = {
  prop: 'cp g',
  proj: 'cp bl',
  visit: 'cp ok',
  bro: 'cp',
  launch: 'cp am',
  search: 'cp',
  news: 'cp',
  meet: 'cp bl',
  dia: 'cp g',
};
const FORMS_OF_GROUP = Object.fromEntries(
  (Object.keys(INBOX_GROUPS) as InboxGroup[]).map((g) => [
    g,
    (Object.keys(CAPTURE_FORMS) as CaptureFormKey[]).filter((f) => CAPTURE_FORMS[f].group === g),
  ]),
) as Record<InboxGroup, CaptureFormKey[]>;
const formOf = (key: string): CaptureFormKey | null => (key in CAPTURE_FORMS ? (key as CaptureFormKey) : null);
const groupOf = (key: string): InboxGroup | null => formOf(key) && CAPTURE_FORMS[formOf(key)!].group;

const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
const etb = (n: number) => `ETB ${(n / 1_000_000).toFixed(1)}M`;
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** "Instagram · paid social · bole-sky-oct" */
export function originText(l: {
  source: t.LeadSource;
  channel: t.LeadChannel;
  campaign: string | null;
  sourceDetail?: string | null;
}): string {
  const name = l.source === 'other' && l.sourceDetail ? l.sourceDetail : SOURCE_LABELS[l.source];
  return [name, CHANNEL_LABELS[l.channel], l.campaign].filter(Boolean).join(' · ');
}

/** "Tue 3 Nov" from an Addis Ababa YYYY-MM-DD. */
function dateLabel(v: unknown): string | null {
  const s = str(v);
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T09:00:00.000Z`);
  return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()]} ${dayMonth(d)}`;
}

/** "type villa · area cmc · beds 3", or the seed's `{summary}`. */
function filtersText(f: Record<string, unknown> | null | undefined): string | null {
  if (!f) return null;
  if (typeof f.summary === 'string') return f.summary;
  const parts = Object.entries(f)
    .filter(([k, v]) => v !== '' && v !== null && v !== undefined && k !== 'view' && k !== 'shown')
    .map(([k, v]) => `${k} ${Array.isArray(v) ? v.join(', ') : String(v)}`);
  return parts.length ? parts.join(' · ').slice(0, 200) : null;
}

// ── The lead query ────────────────────────────────────────────────────────────────────────────────────────────

const owner = t.users;
const leadColumns = {
  id: t.leads.id,
  name: t.leads.name,
  phone: t.leads.phone,
  phoneE164: t.leads.phoneE164,
  email: t.leads.email,
  captureForm: t.leads.captureForm,
  page: t.leads.page,
  formData: t.leads.formData,
  listingId: t.leads.listingId,
  projectId: t.leads.projectId,
  stage: t.leads.stage,
  assignedUserId: t.leads.assignedUserId,
  assignedTeamId: t.leads.assignedTeamId,
  createdAt: t.leads.createdAt,
  updatedAt: t.leads.updatedAt,
  firstResponseAt: t.leads.firstResponseAt,
  source: t.leads.source,
  channel: t.leads.channel,
  campaign: t.leads.campaign,
  sourceDetail: t.leads.sourceDetail,
  userName: owner.name,
  teamName: t.teams.name,
  teamKind: t.teams.kind,
  projectName: t.projects.name,
  projectStatus: t.projects.status,
  projectTeamId: t.projects.salesTeamId,
  unitLabel: t.unitTypes.label,
  unitCategory: t.unitTypes.category,
};
const fromLeads = (db: DbOrTx) =>
  db
    .select(leadColumns)
    .from(t.leads)
    .leftJoin(owner, eq(owner.id, t.leads.assignedUserId))
    .leftJoin(t.teams, eq(t.teams.id, t.leads.assignedTeamId))
    .leftJoin(t.projects, eq(t.projects.id, t.leads.projectId))
    .leftJoin(t.unitTypes, eq(t.unitTypes.id, t.leads.unitTypeId));

/** One lead as the inbox reads it (with its owner, team, project and unit type). */
export type LeadRecord = Awaited<ReturnType<typeof fromLeads>>[number];

const isNurture = eq(t.teams.kind, 'nurture');
const notNurture = or(isNull(t.teams.kind), ne(t.teams.kind, 'nurture'))!;
const live = and(isNull(t.leads.deletedAt), isNull(t.leads.mergedInto))!;

/** The leads the user may see at all ("Own records": assigned to them). */
export function scopeWhere(user: CrmUser): SQL | undefined {
  const scope = scopeOf(user, 'leads');
  if (scope === 'none') return sql`false`;
  return scope === 'own' ? and(live, eq(t.leads.assignedUserId, user.id)) : live;
}

/** May the user see this lead? */
export const canSeeLead = (user: CrmUser, lead: { assignedUserId: string | null }) =>
  can(user, 'leads.view', { ownerId: lead.assignedUserId });

function filterWhere(user: CrmUser, q: InboxQuery, withTab: boolean): SQL | undefined {
  const parts: (SQL | undefined)[] = [scopeWhere(user)];
  if (q.status === 'open') parts.push(inArray(t.leads.stage, OPEN_STAGES), notNurture);
  if (q.status === 'nurture') parts.push(inArray(t.leads.stage, OPEN_STAGES), isNurture);
  if (q.owner === 'none') parts.push(isNull(t.leads.assignedUserId), isNull(t.leads.assignedTeamId));
  else if (q.owner.startsWith('u:')) parts.push(eq(t.leads.assignedUserId, q.owner.slice(2)));
  else if (q.owner.startsWith('t:')) parts.push(eq(t.leads.assignedTeamId, q.owner.slice(2)));
  if (q.source) parts.push(eq(t.leads.source, q.source));
  if (q.channel) parts.push(eq(t.leads.channel, q.channel));
  if (q.campaign) parts.push(eq(t.leads.campaign, q.campaign));
  if (withTab && q.tab !== 'all') parts.push(inArray(t.leads.captureForm, FORMS_OF_GROUP[q.tab]));
  if (q.q) parts.push(searchWhere(user, q.q));
  return and(...parts);
}

/**
 * The search box: name, ID, listing, project, campaign, placement, what they asked about; phone and email only for the
 * roles that see them. Needs `projects` joined on `leads.project_id` (the inbox and the Pipeline join it).
 */
export function searchWhere(user: CrmUser, text: string): SQL | undefined {
  const pat = `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const visible = contactVisible(user);
  return or(
    like(t.leads.name, pat),
    like(t.leads.id, pat),
    like(t.leads.listingId, pat),
    like(t.projects.name, pat),
    like(t.leads.campaign, pat),
    like(t.leads.sourceDetail, pat),
    sql`json_unquote(json_extract(${t.leads.formData}, '$.interest')) like ${pat}`,
    sql`json_unquote(json_extract(${t.leads.formData}, '$.reference')) like ${pat}`,
    visible ? like(t.leads.phone, pat) : undefined,
    visible ? like(t.leads.email, pat) : undefined,
  );
}

const waiting = sql`(${t.leads.stage} = 'new' and ${t.leads.firstResponseAt} is null and (${t.teams.kind} is null or ${t.teams.kind} <> 'nurture'))`;
const ORDER = {
  // The design's order: newest first (leads of the same minute in ID order).
  newest: [desc(t.leads.createdAt), asc(t.leads.id)],
  oldest: [asc(t.leads.createdAt), asc(t.leads.id)],
  // Waiting for a first response first, the longest-waiting at the top.
  sla: [desc(waiting), asc(t.leads.createdAt), asc(t.leads.id)],
} as const;

export async function listLeads(
  db: DbOrTx,
  user: CrmUser,
  q: InboxQuery,
  limit = LIST_LIMIT,
): Promise<{ rows: LeadRecord[]; total: number }> {
  const where = filterWhere(user, q, true);
  const rows = await fromLeads(db)
    .where(where)
    .orderBy(...ORDER[q.sort])
    .limit(limit);
  let total = rows.length;
  if (rows.length === limit) {
    const [c] = await db
      .select({ n: count() })
      .from(t.leads)
      .leftJoin(t.teams, eq(t.teams.id, t.leads.assignedTeamId))
      .leftJoin(t.projects, eq(t.projects.id, t.leads.projectId))
      .where(where);
    total = Number(c?.n ?? rows.length);
  }
  return { rows, total };
}

/** The leads with these IDs that the user may see (the Pipeline's selection), newest first. */
export async function listLeadsByIds(db: DbOrTx, user: CrmUser, ids: string[]): Promise<LeadRecord[]> {
  if (!ids.length) return [];
  return fromLeads(db)
    .where(and(scopeWhere(user), inArray(t.leads.id, ids)))
    .orderBy(...ORDER.newest);
}

/** One lead with its joins (no scope check: callers check `canSeeLead`). Merged and deleted leads are not found. */
export async function findLead(db: DbOrTx, id: string): Promise<LeadRecord | null> {
  const [row] = await fromLeads(db)
    .where(and(eq(t.leads.id, id), live))
    .limit(1);
  return row ?? null;
}

// ── Rows ──────────────────────────────────────────────────────────────────────────────────────────────────────

const nurtureOf = (l: Pick<LeadRecord, 'teamKind'>) => l.teamKind === 'nurture';

/** What they enquired about, in the design's words ("3 bed apartment · Bole Sky Residences"). */
export function interestOf(l: LeadRecord): string {
  const fd = (l.formData ?? {}) as Record<string, unknown>;
  const given = str(fd.interest);
  if (given) return given;
  const unit = l.unitLabel
    ? `${l.unitLabel}${l.unitCategory && !l.unitLabel.toLowerCase().includes(l.unitCategory) ? ` ${l.unitCategory}` : ''}`
    : null;
  const form = formOf(l.captureForm);
  const join = (...xs: (string | null | undefined)[]) => xs.filter(Boolean).join(' · ');
  switch (form) {
    case 'meeting':
      return join(
        MEETING_TOPICS[fd.topic as keyof typeof MEETING_TOPICS],
        MEETING_MODES[fd.mode as keyof typeof MEETING_MODES],
        dateLabel(fd.date),
      );
    case 'diaspora_consultation':
      return join(
        'Video consultation',
        str(fd.city),
        USD_BUDGETS[fd.budget as keyof typeof USD_BUDGETS],
        dateLabel(fd.date),
      );
    case 'brief':
      return str(fd.message)?.slice(0, 140) ?? 'Personal search brief';
    case 'save_search':
    case 'price_alert':
      return join('Alert', str(fd.frequency) && cap(String(fd.frequency)));
    case 'monthly_brief':
      return join('Newsletter', Array.isArray(fd.topics) ? fd.topics.join(', ') : null);
    case 'launch_list':
      return join(l.projectName ?? 'Launch list', unit, 'launch list');
    case 'waitlist':
      return join('Waitlist', unit, l.projectName);
    case 'general_enquiry':
      return join(
        str(fd.intent) && cap(String(fd.intent).replace(/_/g, ' ')),
        ETB_BUDGETS[fd.budget as keyof typeof ETB_BUDGETS]?.label,
        l.projectName,
      );
    case 'site_visit':
    case 'book_viewing':
      return join(l.projectName, unit, dateLabel(fd.date));
    default:
      return join(unit, l.projectName) || l.listingId || '—';
  }
}

export function rowView(l: LeadRecord, sla: SlaSettings, now: Date, user: CrmUser): LeadRow {
  const nurture = nurtureOf(l);
  const [statusTxt, pCls] = statusPill(l.stage, nurture);
  const group = groupOf(l.captureForm);
  const name = displayName(l, user);
  return {
    id: l.id,
    name,
    ini: initialsOf(name),
    avCls: avatarClass(l.id),
    sub: `${l.id} · ${agoText(l.createdAt, now)}`,
    srcLabel: group ? INBOX_GROUPS[group] : 'Added in the CRM',
    srcCls: group ? GROUP_CLS[group] : 'cp',
    origin: originText(l),
    interest: interestOf(l),
    sla: slaView({ ...l, nurture }, sla, now),
    statusTxt,
    pCls,
    owner: ownerLabel(l),
    version: l.updatedAt.toISOString(),
  };
}

/** The lead's name, else how to reach them (forms without a name field), masked where the role needs it. */
export function displayName(l: Pick<LeadRecord, 'name' | 'email' | 'phone' | 'phoneE164'>, user: CrmUser): string {
  if (l.name) return l.name;
  const visible = contactVisible(user);
  if (l.email) return visible ? l.email : maskEmail(l.email);
  if (l.phone) return visible ? l.phone : maskPhone(l.phoneE164 ?? l.phone);
  return 'No name';
}

export const ownerLabel = (l: Pick<LeadRecord, 'userName' | 'teamName'>) =>
  l.userName ? shortName(l.userName) : (l.teamName ?? 'Unassigned');
export const ownerValue = (l: Pick<LeadRecord, 'assignedUserId' | 'assignedTeamId'>) =>
  l.assignedUserId ? `u:${l.assignedUserId}` : l.assignedTeamId ? `t:${l.assignedTeamId}` : '';

// ── Tabs and KPIs ─────────────────────────────────────────────────────────────────────────────────────────────

async function tabCounts(db: DbOrTx, user: CrmUser, q: InboxQuery): Promise<TabView[]> {
  const rows = await db
    .select({ form: t.leads.captureForm, n: count() })
    .from(t.leads)
    .leftJoin(t.teams, eq(t.teams.id, t.leads.assignedTeamId))
    .leftJoin(t.projects, eq(t.projects.id, t.leads.projectId))
    .where(filterWhere(user, q, false))
    .groupBy(t.leads.captureForm);
  const byGroup = new Map<string, number>();
  let all = 0;
  for (const r of rows) {
    const n = Number(r.n);
    all += n;
    const g = groupOf(r.form);
    if (g) byGroup.set(g, (byGroup.get(g) ?? 0) + n);
  }
  return [
    { key: 'all', label: 'All', n: all },
    ...(Object.keys(INBOX_GROUPS) as InboxGroup[]).map((g) => ({
      key: g,
      label: INBOX_GROUPS[g],
      n: byGroup.get(g) ?? 0,
    })),
  ];
}

async function kpis(db: DbOrTx, user: CrmUser, sla: SlaSettings, now: Date): Promise<InboxKpis> {
  const scope = scopeWhere(user);
  const n = async (where: SQL | undefined) => {
    const [r] = await db
      .select({ n: count() })
      .from(t.leads)
      .leftJoin(t.teams, eq(t.teams.id, t.leads.assignedTeamId))
      .where(and(scope, where));
    return Number(r?.n ?? 0);
  };
  const since = new Date(now.getTime() - 30 * DAY);
  const [newToday, unassigned, risk, responses, conv] = await Promise.all([
    n(and(gte(t.leads.createdAt, addisMidnight(now)), ne(t.leads.captureForm, 'manual'))),
    n(and(isNull(t.leads.assignedUserId), isNull(t.leads.assignedTeamId), notInArray(t.leads.stage, CLOSED_STAGES))),
    sla.enabled
      ? n(
          and(
            eq(t.leads.stage, 'new'),
            isNull(t.leads.firstResponseAt),
            notNurture,
            lte(t.leads.createdAt, new Date(now.getTime() - (sla.firstResponseMin - 3) * 60_000)),
          ),
        )
      : Promise.resolve(0),
    db
      .select({ created: t.leads.createdAt, responded: t.leads.firstResponseAt })
      .from(t.leads)
      .where(and(scope, gte(t.leads.createdAt, since), isNotNull(t.leads.firstResponseAt)))
      .orderBy(desc(t.leads.createdAt))
      .limit(2000),
    Promise.all([
      db.select({ n: count() }).from(t.visitors).where(gte(t.visitors.lastSeenAt, since)),
      db
        .select({ n: count() })
        .from(t.leads)
        .where(and(live, gte(t.leads.createdAt, since), isNotNull(t.leads.visitorId))),
    ]),
  ]);
  const minutes = responses
    .map((r) => Math.max(0, Math.round((r.responded!.getTime() - r.created.getTime()) / 60_000)))
    .sort((a, b) => a - b);
  const median = minutes.length
    ? minutes.length % 2
      ? minutes[(minutes.length - 1) / 2]!
      : Math.round((minutes[minutes.length / 2 - 1]! + minutes[minutes.length / 2]!) / 2)
    : null;
  const visitors = Number(conv[0][0]?.n ?? 0);
  const converted = Number(conv[1][0]?.n ?? 0);
  return {
    newToday: String(newToday),
    unassigned: String(unassigned),
    median: median === null ? '—' : `${median} min`,
    risk: String(risk),
    conversion: visitors ? `${((converted / visitors) * 100).toFixed(1)}%` : '—',
  };
}

// ── The panel ─────────────────────────────────────────────────────────────────────────────────────────────────

/** The enabled routing rules, in order (as the intake applies them). */
export async function enabledRules(db: DbOrTx): Promise<Rule[]> {
  return db
    .select({
      id: t.routingRules.id,
      name: t.routingRules.name,
      condition: t.routingRules.condition,
      action: t.routingRules.action,
    })
    .from(t.routingRules)
    .where(eq(t.routingRules.enabled, true))
    .orderBy(asc(t.routingRules.sort), asc(t.routingRules.id));
}

/** Active people who can own leads (the owner select), with their open leads. */
async function salesPeople(db: DbOrTx) {
  return db
    .select({
      id: t.users.id,
      name: t.users.name,
      role: t.users.role,
      open: sql<number>`(select count(*) from ${t.leads} where ${t.leads.assignedUserId} = ${t.users.id} and ${t.leads.stage} not in ('lost', 'sold') and ${t.leads.deletedAt} is null and ${t.leads.mergedInto} is null)`,
    })
    .from(t.users)
    .where(
      and(eq(t.users.active, true), eq(t.users.banned, false), inArray(t.users.role, ['sales_manager', 'sales_agent'])),
    )
    .orderBy(desc(sql`${t.users.role} = 'sales_manager'`), asc(t.users.name));
}

/** The owner select's options: people, then desks and teams. */
export async function ownerOptions(db: DbOrTx): Promise<OwnerOption[]> {
  const [people, teams] = await Promise.all([
    salesPeople(db),
    db
      .select({ id: t.teams.id, name: t.teams.name })
      .from(t.teams)
      .where(inArray(t.teams.kind, ['diaspora', 'nurture', 'project_sales']))
      .orderBy(desc(sql`${t.teams.kind} in ('diaspora', 'nurture')`), asc(t.teams.name)),
  ]);
  return [
    ...people.map((p) => ({ value: `u:${p.id}`, label: shortName(p.name) })),
    ...teams.map((tm) => ({ value: `t:${tm.id}`, label: tm.name })),
  ];
}

export type Suggestion = { label: string; userId: string | null; teamId: string | null };

/**
 * Who should own the lead (the panel's "Suggested: Hana G. · Bole Sky team"): what the routing rules would pick now,
 * without moving the round-robin (the lead's own person when they are in the team picked); for leads no rule routes,
 * their current owner, else the sales person with the fewest open leads.
 */
export async function suggestOwner(db: DbOrTx, l: LeadRecord, rules?: Rule[]): Promise<Suggestion | null> {
  const fd = (l.formData ?? {}) as Record<string, unknown>;
  const facts: LeadFacts = {
    form: formOf(l.captureForm) ?? 'manual',
    page: l.page && l.page.startsWith('/') ? l.page : null,
    phoneE164: l.phoneE164,
    projectId: l.projectId,
    projectStatus: l.projectStatus,
    projectTeamId: l.projectTeamId,
    topic: str(fd.topic),
  };
  for (const { target } of routeCandidates(rules ?? (await enabledRules(db)), facts)) {
    if (target.kind === 'unassigned') {
      if (l.assignedUserId && l.userName) {
        return {
          label: `${shortName(l.userName)} · current owner`,
          userId: l.assignedUserId,
          teamId: l.assignedTeamId,
        };
      }
      const people = await salesPeople(db);
      const least = [...people].sort((a, b) => Number(a.open) - Number(b.open))[0];
      return least ? { label: shortName(least.name), userId: least.id, teamId: null } : null;
    }
    const [team] = await db
      .select({ id: t.teams.id, name: t.teams.name, cursor: t.teams.rrCursor })
      .from(t.teams)
      .where(target.kind === 'team_kind' ? eq(t.teams.kind, target.teamKind) : eq(t.teams.id, target.teamId))
      .orderBy(asc(t.teams.id))
      .limit(1);
    if (!team) continue;
    if (target.kind === 'round_robin') {
      const members = await db
        .select({ id: t.users.id, name: t.users.name })
        .from(t.teamMembers)
        .innerJoin(t.users, eq(t.users.id, t.teamMembers.userId))
        .where(and(eq(t.teamMembers.teamId, team.id), eq(t.users.active, true), eq(t.users.banned, false)))
        .orderBy(asc(t.teamMembers.sort), asc(t.teamMembers.userId));
      if (!members.length) continue;
      const next =
        members.find((m) => m.id === l.assignedUserId) ?? members[Number(team.cursor ?? 0) % members.length]!;
      return { label: `${shortName(next.name)} · ${team.name}`, userId: next.id, teamId: team.id };
    }
    if (target.kind === 'team' && target.userId) {
      const [u] = await db.select({ name: t.users.name }).from(t.users).where(eq(t.users.id, target.userId));
      if (u) return { label: `${shortName(u.name)} · ${team.name}`, userId: target.userId, teamId: team.id };
    }
    return { label: team.name, userId: null, teamId: team.id };
  }
  return null;
}

/** The design's "Campaign" line: "instagram / paid_social / bole-sky-oct", "google / organic", "direct / none". */
function campaignLine(l: {
  utmFirst: t.Utm | null;
  source: t.LeadSource;
  channel: t.LeadChannel;
  campaign: string | null;
}): string {
  const u = l.utmFirst;
  if (u?.source) return [u.source, u.medium, u.campaign].filter(Boolean).join(' / ');
  if (l.channel === 'direct') return 'direct / none';
  return [l.source, l.channel, l.campaign].filter(Boolean).join(' / ');
}

function consentLine(l: { consentWhatsapp: boolean; consentPhone: boolean; consentEmail: boolean }, manual: boolean) {
  const ways = [l.consentWhatsapp && 'WhatsApp', l.consentPhone && 'phone', l.consentEmail && 'email'].filter(
    (x): x is string => !!x,
  );
  if (!ways.length) return manual ? 'Not recorded' : 'Not given on the form';
  const list = ways.length === 1 ? ways[0]! : `${ways.slice(0, -1).join(', ')} and ${ways.at(-1)}`;
  return `${list} · ${manual ? 'recorded in the CRM' : 'given on the form'}`;
}

/** The touch fields originRows() reads (leads + leadDetail's extra columns). */
export type OriginInput = Pick<LeadRecord, 'source' | 'channel' | 'campaign' | 'sourceDetail' | 'captureForm'> & {
  utmFirst: t.Utm | null;
  landingPage: string | null;
  referrer: string | null;
  device: string | null;
  latestSource: t.LeadSource | null;
  latestChannel: t.LeadChannel | null;
  latestCampaign: string | null;
  firstTouchpointId: number | null;
  conversionTouchpointId: number | null;
};

/**
 * Where the lead came from, in detail (the owner's request; docs/lead-attribution.md §1): original source, ad or post,
 * tracked link or placement, latest source, landing page, referrer, device (each only when known). CrmLeads shows them
 * under "Captured on the website"; the customer profile under "Source & attribution".
 */
export async function originRows(db: DbOrTx, x: OriginInput, now = new Date()): Promise<Fact[]> {
  const l = x;
  const manual = x.captureForm === 'manual';
  // Touchpoints behind the original and the latest source (the ad, post or placement; the tracked link).
  const tpIds = [x.firstTouchpointId, x.conversionTouchpointId].filter((v): v is number => !!v);
  const tps = tpIds.length
    ? await db
        .select({
          id: t.touchpoints.id,
          occurredAt: t.touchpoints.occurredAt,
          content: t.touchpoints.content,
          term: t.touchpoints.term,
          clickIdType: t.touchpoints.clickIdType,
          inApp: t.touchpoints.inApp,
          code: t.campaignLinks.code,
          placement: t.campaignLinks.placement,
        })
        .from(t.touchpoints)
        .leftJoin(t.campaignLinks, eq(t.campaignLinks.id, t.touchpoints.trackedLinkId))
        .where(inArray(t.touchpoints.id, tpIds))
    : [];
  const first = tps.find((r) => r.id === x.firstTouchpointId);
  const conversion = tps.find((r) => r.id === x.conversionTouchpointId);

  // Where they came from, in detail (the owner's request; docs/lead-attribution.md §1).
  const origin: Fact[] = [{ k: 'Original source', v: originText(l) }];
  const ad = [
    x.utmFirst?.content && `Ad or post “${x.utmFirst.content}”`,
    first?.term && `search “${first.term}”`,
    first?.clickIdType && `${first.clickIdType} click`,
    first?.inApp && `${SOURCE_LABELS[first.inApp as t.LeadSource] ?? first.inApp} app`,
  ].filter(Boolean);
  if (ad.length) origin.push({ k: 'Ad or post', v: ad.join(' · ') });
  if (first?.code)
    origin.push({ k: 'Tracked link', v: `/go/${first.code}${first.placement ? ` · ${first.placement}` : ''}` });
  else if (l.sourceDetail && !manual) origin.push({ k: 'Placement', v: l.sourceDetail });
  if (x.latestSource) {
    const same =
      x.latestSource === l.source &&
      x.latestChannel === l.channel &&
      (x.latestCampaign ?? null) === (l.campaign ?? null);
    const latest = originText({
      source: x.latestSource,
      channel: x.latestChannel ?? 'direct',
      campaign: x.latestCampaign,
    });
    const when = conversion && first && conversion.id !== first.id ? ` · ${dayMonth(conversion.occurredAt, now)}` : '';
    origin.push({ k: 'Latest source', v: same && !when ? 'Same as the original source' : `${latest}${when}` });
  }
  if (x.landingPage) origin.push({ k: 'Landing page', v: x.landingPage });
  if (x.referrer) origin.push({ k: 'Referrer', v: x.referrer });
  if (x.device) origin.push({ k: 'Device', v: cap(x.device) });
  return origin;
}

const JOURNEY_KINDS: JourneyKind[] = ['in', 'f', 'c', 's', 'ok'];

/** The panel for one lead, or null when the user may not see it. */
export async function leadDetail(
  db: DbOrTx,
  user: CrmUser,
  id: string,
  now = new Date(),
  ctx?: { sla?: SlaSettings; rules?: Rule[] },
): Promise<LeadDetail | null> {
  const l = await findLead(db, id);
  if (!l || !canSeeLead(user, l)) return null;
  const sla = ctx?.sla ?? (await slaSettings(db));
  const [extra] = await db
    .select({
      utmFirst: t.leads.utmFirst,
      landingPage: t.leads.landingPage,
      referrer: t.leads.referrer,
      device: t.leads.device,
      latestSource: t.leads.latestSource,
      latestChannel: t.leads.latestChannel,
      latestCampaign: t.leads.latestCampaign,
      firstTouchpointId: t.leads.firstTouchpointId,
      conversionTouchpointId: t.leads.conversionTouchpointId,
      filters: t.leads.filtersAtSubmit,
      compared: t.leads.comparedListingIds,
      journey: t.leads.journey,
      location: t.leads.location,
      country: t.leads.country,
      language: t.leads.language,
      consentWhatsapp: t.leads.consentWhatsapp,
      consentPhone: t.leads.consentPhone,
      consentEmail: t.leads.consentEmail,
      duplicateOf: t.leads.duplicateOf,
      price: t.units.priceEtb,
    })
    .from(t.leads)
    .leftJoin(t.listings, eq(t.listings.id, t.leads.listingId))
    .leftJoin(t.units, eq(t.units.id, t.listings.unitId))
    .where(eq(t.leads.id, id));
  const x = extra!;
  const nurture = nurtureOf(l);
  const [statusTxt, pCls] = statusPill(l.stage, nurture);
  const manual = l.captureForm === 'manual';
  const form = formOf(l.captureForm);
  const group = groupOf(l.captureForm);
  const visible = contactVisible(user);
  const name = displayName(l, user);
  const fd = (l.formData ?? {}) as Record<string, unknown>;

  const unit = l.unitLabel ? `plan ${l.unitLabel}` : null;
  const reference =
    str(fd.reference) ??
    (l.listingId
      ? [l.listingId, unit, x.price ? etb(x.price) : null].filter(Boolean).join(' · ')
      : l.projectId
        ? [`Project ${l.projectId}`, l.unitLabel ? `unit ${l.unitLabel}` : null].filter(Boolean).join(' · ')
        : '—');
  const heard = manual ? (Object.values(HEARD_OPTIONS).find((h) => h.source === l.source)?.label ?? null) : null;
  const facts: Fact[] = [
    {
      k: 'Source',
      v: group ? INBOX_GROUPS[group] : [heard ?? SOURCE_LABELS[l.source], l.sourceDetail].filter(Boolean).join(' · '),
    },
    { k: 'Form', v: form ? CAPTURE_FORMS[form].label : l.captureForm },
    { k: 'Page', v: l.page ? (l.page.startsWith('/') ? `${pageLabel(l.page)} · ${l.page}` : l.page) : '—' },
    { k: 'Interested in', v: interestOf(l) },
    { k: 'Reference', v: reference },
    { k: 'Filters used', v: filtersText(x.filters) ?? '—' },
    { k: 'Compared', v: x.compared?.length ? x.compared.join(', ') : '—' },
    { k: 'Campaign', v: campaignLine({ ...l, utmFirst: x.utmFirst }) },
    { k: 'Consent', v: consentLine(x, manual) },
  ];

  const origin = await originRows(db, { ...l, ...x }, now);

  // The journey (CrmLeads "3 visits · 14 pages" and its steps).
  const j = x.journey;
  let prev: Date | null = null;
  const journey = (j?.events ?? []).map((e) => {
    const at = e.at ? new Date(e.at) : null;
    const w = at ? `${e.where} · ${whenText(at, now, prev)}` : e.where;
    prev = at ?? prev;
    return { t: e.what, w, kind: (JOURNEY_KINDS.includes(e.kind as JourneyKind) ? e.kind : 'f') as JourneyKind };
  });
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const visits = j
    ? `${plural(j.visits, 'visit')} · ${plural(j.pages, 'page')}`
    : manual
      ? 'Not from the website'
      : '—';

  // Notes and next steps (activities 'note', and the follow-up tasks).
  const [notes, steps] = await Promise.all([
    db
      .select({ at: t.leadActivities.at, body: t.leadActivities.body, who: t.users.name })
      .from(t.leadActivities)
      .leftJoin(t.users, eq(t.users.id, t.leadActivities.byUserId))
      .where(and(eq(t.leadActivities.leadId, id), eq(t.leadActivities.kind, 'note')))
      .orderBy(asc(t.leadActivities.at), asc(t.leadActivities.id))
      .limit(50),
    db
      .select({ at: t.tasks.createdAt, title: t.tasks.title, due: t.tasks.dueAt, done: t.tasks.completedAt })
      .from(t.tasks)
      .where(eq(t.tasks.leadId, id))
      .orderBy(asc(t.tasks.createdAt), asc(t.tasks.id))
      .limit(50),
  ]);
  const noteItems = [
    ...notes.map((n) => ({ at: n.at, who: shortName(n.who) || 'System', t: n.body ?? '' })),
    ...steps.map((s) => ({
      at: s.at,
      who: 'Next step',
      t: `${s.title} ${dueText(s.due, now)}${s.done ? ' · done' : ''}`,
    })),
  ]
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .map(({ who, t: text }) => ({ who, t: text }));

  // A possible duplicate: the earlier record this one points at (the intake's 30-day rule, or the seed's sample).
  let dup: LeadDetail['dup'] = null;
  if (x.duplicateOf) {
    const other = await findLead(db, x.duplicateOf);
    if (other) {
      const samePhone = (l.phoneE164 && l.phoneE164 === other.phoneE164) || (l.phone && l.phone === other.phone);
      const sameEmail = l.email && l.email === other.email;
      const what = samePhone ? 'phone' : sameEmail ? 'email' : 'contact';
      const year = new Date(other.createdAt.getTime() + 3 * 3_600_000).getUTCFullYear();
      const earlier = other.createdAt < l.createdAt;
      dup = {
        text: `Possible duplicate: Same ${what} as ${other.id} ${shortName(other.name) || 'an earlier enquiry'} (${year} enquiry${other.projectName ? `, ${other.projectName}` : ''}).`,
        withId: other.id,
        withName: shortName(other.name),
        earlier,
      };
    }
  }

  const suggestion = await suggestOwner(db, l, ctx?.rules);
  const e164 = l.phoneE164;
  return {
    id: l.id,
    name,
    ini: initialsOf(name),
    avCls: avatarClass(l.id),
    where: x.location ?? x.country ?? '—',
    lang: x.language === 'am' ? 'Amharic' : x.language === 'en' ? 'English' : '—',
    statusTxt,
    pCls,
    sla: slaView({ ...l, nurture }, sla, now),
    phone: l.phone ? (visible ? l.phone : maskPhone(l.phoneE164 ?? l.phone)) : '—',
    telHref: visible && e164 ? `tel:${e164}` : null,
    waHref: visible && e164 ? `https://wa.me/${e164.replace(/\D/g, '')}` : null,
    ownerVal: ownerValue(l),
    suggest: suggestion?.label ?? '—',
    dup,
    heading: manual ? 'Added in the CRM' : 'Captured on the website',
    form: form ? CAPTURE_FORMS[form].label : l.captureForm,
    facts,
    origin,
    visits,
    journey,
    notes: noteItems,
    stage: l.stage,
    canEdit: can(user, 'pipeline.edit', { ownerId: l.assignedUserId }),
    version: l.updatedAt.toISOString(),
  };
}

// ── Routing switches and filter options ───────────────────────────────────────────────────────────────────────

export async function ackEnabled(db: DbOrTx): Promise<boolean> {
  const [row] = await db
    .select({ content: t.siteSettings.content })
    .from(t.siteSettings)
    .where(eq(t.siteSettings.key, 'leads.ack'))
    .limit(1);
  return (row?.content as { enabled?: boolean } | undefined)?.enabled !== false;
}

/** The design's five switches: the routing rules in order, then the first-response target and the acknowledgement. */
export async function routingSwitches(db: DbOrTx, sla?: SlaSettings): Promise<RuleSwitch[]> {
  const [rules, s, ack] = await Promise.all([
    db
      .select({
        id: t.routingRules.id,
        name: t.routingRules.name,
        description: t.routingRules.description,
        enabled: t.routingRules.enabled,
      })
      .from(t.routingRules)
      .orderBy(asc(t.routingRules.sort), asc(t.routingRules.id)),
    sla ? Promise.resolve(sla) : slaSettings(db),
    ackEnabled(db),
  ]);
  return [
    ...rules.map((r) => ({ key: `rule:${r.id}`, t: r.name, d: r.description ?? '', on: r.enabled })),
    {
      key: 'sla',
      t: `First response within ${s.firstResponseMin} minutes`,
      d: `Escalates to the sales manager after ${s.escalateMin} minutes`,
      on: s.enabled,
    },
    {
      key: 'ack',
      t: 'Instant WhatsApp acknowledgement',
      d: 'Sends the reference number and the advisor’s name',
      on: ack,
    },
  ];
}

/** The "Came from" filter: the platforms, channels and campaigns the user's leads have. */
export async function cameFromOptions(db: DbOrTx, user: CrmUser): Promise<OptionGroup[]> {
  const scope = scopeWhere(user);
  const [sources, channels, campaigns, registry] = await Promise.all([
    db.selectDistinct({ v: t.leads.source }).from(t.leads).where(scope),
    db.selectDistinct({ v: t.leads.channel }).from(t.leads).where(scope),
    db
      .selectDistinct({ v: t.leads.campaign })
      .from(t.leads)
      .where(and(scope, isNotNull(t.leads.campaign))),
    db.select({ utm: t.campaigns.utmCampaign, name: t.campaigns.name }).from(t.campaigns),
  ]);
  const names = new Map(registry.map((c) => [c.utm, c.name]));
  const sorted = <T extends { label: string }>(xs: T[]) => xs.sort((a, b) => a.label.localeCompare(b.label));
  return [
    {
      label: 'Platform',
      options: sorted(sources.map((s) => ({ value: `source:${s.v}`, label: SOURCE_LABELS[s.v] }))),
    },
    {
      label: 'Channel',
      options: sorted(channels.map((c) => ({ value: `channel:${c.v}`, label: cap(CHANNEL_LABELS[c.v]) }))),
    },
    {
      label: 'Campaign',
      options: sorted(
        campaigns
          .filter((c): c is { v: string } => !!c.v)
          .map((c) => ({ value: `campaign:${c.v}`, label: names.get(c.v) ? `${names.get(c.v)} (${c.v})` : c.v })),
      ),
    },
  ].filter((g) => g.options.length);
}

// ── Everything the page renders ───────────────────────────────────────────────────────────────────────────────

export async function loadInbox(db: DbOrTx, user: CrmUser, q: InboxQuery, now = new Date()): Promise<InboxData> {
  const [sla, rules] = await Promise.all([slaSettings(db), enabledRules(db)]);
  const [list, tabs, k, switches, owners, cameFrom, projects] = await Promise.all([
    listLeads(db, user, q),
    tabCounts(db, user, q),
    kpis(db, user, sla, now),
    routingSwitches(db, sla),
    ownerOptions(db),
    cameFromOptions(db, user),
    db.select({ value: t.projects.id, label: t.projects.name }).from(t.projects).orderBy(asc(t.projects.name)),
  ]);
  const rows = list.rows.map((l) => rowView(l, sla, now, user));
  // The panel: the lead in the URL when the user may see it, else the first row (the design selects its first lead).
  let detail = q.lead ? await leadDetail(db, user, q.lead, now, { sla, rules }) : null;
  if (!detail && rows[0]) detail = await leadDetail(db, user, rows[0].id, now, { sla, rules });
  return {
    rows,
    total: list.total,
    tabs,
    kpis: k,
    detail,
    rules: switches,
    owners,
    cameFrom,
    projects,
    perms: {
      assign: can(user, 'leads.assign'),
      merge: can(user, 'leads.merge'),
      routing: can(user, 'routing.manage'),
      create: can(user, 'leads.create'),
      export: can(user, 'reports.export'),
      contactVisible: contactVisible(user),
    },
  };
}
