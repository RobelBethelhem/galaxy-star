// The Pipeline (design/CrmPipeline.dc.html; plan Phase 2 "CrmPipeline": the board with drag and a keyboard move, the
// list view, bulk select and assign; Req §5.2). Its data: every lead in the user's scope (`scopeWhere`: an agent sees
// only their own) as a card per stage, filtered by the URL (src/lib/crm/pipeline.ts), contacts masked per role. Its
// actions reuse the stage service (./stage.ts: the allowed moves; Reserved and Sold follow the unit; Lost needs a
// reason) and the inbox's assignment (./manage.ts), each lead in its own transaction with its audit event.
//
// Like the inbox's "Open" list, the board leaves out the nurture desk's leads while they are New or Contacted
// (newsletter, saved-search and launch-list subscribers: plan §4 deviation 3); the Leads inbox's Nurture tab has them.
import 'server-only';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
  notInArray,
  notLike,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/mysql-core';
import * as z from 'zod';
import { CHANNEL_LABELS, SOURCE_LABELS } from '@/lib/attribution/vocabulary';
import { CAPTURE_FORMS, type CaptureFormKey } from '@/lib/capture-forms';
import { LOST_REASONS, type LostReason } from '@/lib/crm/lead-profile';
import { LEAD_ID } from '@/lib/crm/leads-query';
import {
  etbMillions,
  lostDue,
  nextStage,
  stageIndex,
  stageName,
  type CardPatch,
  type DueKind,
  type PipelineCard,
  type PipelineData,
  type PipelineQuery,
} from '@/lib/crm/pipeline';
import { addisDay, dayMonth } from '@/lib/crm/time';
import type { CrmUser } from '@/server/auth/guards';
import { can, contactVisible, maskPhone } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { Database, DbOrTx } from '@/server/db/types';
import { dueChip } from './followups';
import {
  cameFromOptions,
  displayName,
  findLead,
  initialsOf,
  listLeadsByIds,
  scopeWhere,
  searchWhere,
  shortName,
} from './inbox';
import { FORBIDDEN, assignLead, invalid, leadsCsv, type Refused } from './manage';
import { changeStage, markLost } from './stage';

/** Cards the board and the list show at once (the design has no paging; the filters narrow it). */
export const CARD_LIMIT = 500;
/** Rows read before the due filter (which needs each lead's follow-up) and the cut. */
const READ_LIMIT = 2000;
const ACTIVE_STAGES: t.LeadStage[] = ['new', 'contacted', 'qualified', 'site_visit', 'negotiation', 'reserved'];
/** The avatar colours the design gives its five sales people (`av`, `av a2` … `av a5`), by their place in the list. */
const AVATARS = ['av', 'av a2', 'av a3', 'av a4', 'av a5'];
const PURPOSES: Record<(typeof t.PURPOSES)[number], string> = {
  residence: 'Residence',
  investment: 'Investment',
  commercial: 'Commercial',
  other: 'Other',
};
const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

// ── The deal and its dates, per lead (correlated subqueries on `leads`) ─────────────────────────────────────────

const listingUnit = alias(t.units, 'listing_unit');
const salePrice = sql`(select s.price_etb from sales s where s.lead_id = ${t.leads.id} and s.voided_at is null order by s.sold_at desc limit 1)`;
const reservedPrice = sql`(select ru.price_etb from reservations r join units ru on ru.id = r.unit_id where r.lead_id = ${t.leads.id} and r.status = 'active' order by r.starts_at desc limit 1)`;
/**
 * A deal's value in ETB (the design's `budget`, summed per column and for the "active pipeline"): the sale price, else
 * the reserved unit's price, the interested listing's unit price, the unit type's base price, else the top of the
 * lead's budget. Null when none is known (not counted).
 */
export const dealValue = sql<
  number | null
>`coalesce(${salePrice}, ${reservedPrice}, ${listingUnit.priceEtb}, ${t.unitTypes.basePriceEtb}, ${t.leads.budgetMaxEtb})`;
const nextTaskAt = sql<Date | null>`(select min(k.due_at) from tasks k where k.lead_id = ${t.leads.id} and k.completed_at is null)`;
const reservationEnds = sql<Date | null>`(select r.expires_at from reservations r where r.lead_id = ${t.leads.id} and r.status = 'active' order by r.starts_at desc limit 1)`;
const soldAt = sql<Date | null>`(select s.sold_at from sales s where s.lead_id = ${t.leads.id} and s.voided_at is null order by s.sold_at desc limit 1)`;

const cardColumns = {
  id: t.leads.id,
  name: t.leads.name,
  phone: t.leads.phone,
  phoneE164: t.leads.phoneE164,
  email: t.leads.email,
  company: t.leads.company,
  location: t.leads.location,
  country: t.leads.country,
  captureForm: t.leads.captureForm,
  formData: t.leads.formData,
  stage: t.leads.stage,
  priority: t.leads.priority,
  purpose: t.leads.purpose,
  lostReason: t.leads.lostReason,
  assignedUserId: t.leads.assignedUserId,
  createdAt: t.leads.createdAt,
  updatedAt: t.leads.updatedAt,
  source: t.leads.source,
  channel: t.leads.channel,
  campaign: t.leads.campaign,
  sourceDetail: t.leads.sourceDetail,
  userName: t.users.name,
  projectName: t.projects.name,
  unitLabel: t.unitTypes.label,
  listingTitle: t.listings.title,
  listingLabel: t.listings.projectLabel,
  value: dealValue.mapWith(Number),
  nextTaskAt: nextTaskAt.mapWith(t.tasks.dueAt),
  reservationEnds: reservationEnds.mapWith(t.reservations.expiresAt),
  soldAt: soldAt.mapWith(t.sales.soldAt),
};

/** The leads as the board reads them, with their owner, team, project, unit type, listing and its unit. */
const cardsFrom = (db: DbOrTx) =>
  db
    .select(cardColumns)
    .from(t.leads)
    .leftJoin(t.users, eq(t.users.id, t.leads.assignedUserId))
    .leftJoin(t.teams, eq(t.teams.id, t.leads.assignedTeamId))
    .leftJoin(t.projects, eq(t.projects.id, t.leads.projectId))
    .leftJoin(t.unitTypes, eq(t.unitTypes.id, t.leads.unitTypeId))
    .leftJoin(t.listings, eq(t.listings.id, t.leads.listingId))
    .leftJoin(listingUnit, eq(listingUnit.id, t.listings.unitId));

type CardRow = Awaited<ReturnType<typeof cardsFrom>>[number];

/** Not the nurture desk's subscribers while they are New or Contacted (the inbox's Nurture tab has them). */
const notNurtureOpen = or(
  isNull(t.teams.kind),
  ne(t.teams.kind, 'nurture'),
  notInArray(t.leads.stage, ['new', 'contacted']),
)!;

/**
 * The leads the board shows, whatever the filters: the user's scope (`scopeWhere`) minus the nurture desk's open
 * subscribers. The Dashboard's figures count the same leads. Needs `teams` joined on `leads.assigned_team_id`.
 */
export const boardScope = (user: CrmUser): SQL | undefined => and(scopeWhere(user), notNurtureOpen);

/** The design's "Diaspora" view: the diaspora desk, a diaspora consultation, a phone or a country outside Ethiopia. */
const diasporaWhere = or(
  eq(t.teams.kind, 'diaspora'),
  eq(t.leads.captureForm, 'diaspora_consultation'),
  and(isNotNull(t.leads.phoneE164), notLike(t.leads.phoneE164, '+251%')),
  and(isNotNull(t.leads.country), ne(t.leads.country, 'Ethiopia')),
)!;

function boardWhere(user: CrmUser, q: PipelineQuery): SQL | undefined {
  const parts: (SQL | undefined)[] = [boardScope(user)];
  if (q.owner === 'none') parts.push(isNull(t.leads.assignedUserId));
  else if (q.owner.startsWith('u:')) parts.push(eq(t.leads.assignedUserId, q.owner.slice(2)));
  if (q.source) parts.push(eq(t.leads.source, q.source));
  if (q.channel) parts.push(eq(t.leads.channel, q.channel));
  if (q.campaign) parts.push(eq(t.leads.campaign, q.campaign));
  if (q.priority) parts.push(eq(t.leads.priority, q.priority));
  if (q.saved === 'mine') parts.push(eq(t.leads.assignedUserId, user.id));
  if (q.saved === 'hot') parts.push(eq(t.leads.priority, 'high'), notInArray(t.leads.stage, ['sold', 'lost']));
  if (q.saved === 'diaspora') parts.push(diasporaWhere);
  if (q.saved === 'web') parts.push(ne(t.leads.captureForm, 'manual'));
  if (q.q) parts.push(searchWhere(user, q.q));
  return and(...parts);
}

// ── Cards ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** The sales people (manager first, then by name) with their initials and the design's avatar colour. */
export async function pipelineAgents(db: DbOrTx): Promise<PipelineData['agents']> {
  const people = await db
    .select({ id: t.users.id, name: t.users.name })
    .from(t.users)
    .where(
      and(eq(t.users.active, true), eq(t.users.banned, false), inArray(t.users.role, ['sales_manager', 'sales_agent'])),
    )
    .orderBy(desc(sql`${t.users.role} = 'sales_manager'`), asc(t.users.name));
  return people.map((p, i) => ({
    value: `u:${p.id}`,
    label: shortName(p.name),
    ini: initialsOf(p.name),
    avCls: AVATARS[i % AVATARS.length]!,
  }));
}

/** Days ahead → the design's due kinds: today, this week, later. */
function aheadKind(d: Date, now: Date): DueKind {
  const days = addisDay(d) - addisDay(now);
  return days <= 0 ? 'today' : days < 7 ? 'week' : 'later';
}

/** The card's footer: the next follow-up, a reservation's expiry, the sale, the loss reason. */
function dueOf(r: CardRow, now: Date): Pick<PipelineCard, 'due' | 'dueK' | 'dueAt'> {
  if (r.stage === 'lost') return { due: lostDue(r.lostReason), dueK: 'later', dueAt: null };
  if (r.stage === 'sold') {
    return { due: r.soldAt ? `Sold ${dayMonth(r.soldAt, now)}` : 'Sold', dueK: 'later', dueAt: null };
  }
  const task = r.nextTaskAt;
  if (task && task < now) return { due: dueChip(task, now).due, dueK: 'over', dueAt: task.toISOString() };
  if (r.stage === 'reserved' && r.reservationEnds) {
    const ends = r.reservationEnds;
    return ends < now
      ? { due: 'Expired · awaiting decision', dueK: 'over', dueAt: ends.toISOString() }
      : { due: `Expires ${dayMonth(ends, now)}`, dueK: aheadKind(ends, now), dueAt: ends.toISOString() };
  }
  if (task) return { due: dueChip(task, now).due, dueK: aheadKind(task, now), dueAt: task.toISOString() };
  return { due: 'No follow-up', dueK: 'later', dueAt: null };
}

/** "Bole Sky Penthouse" (the listing's label), "Bole Sky Residences · 4 bed duplex", "Sarbet Heights · 2 bed". */
function propOf(r: CardRow): string {
  if (r.listingLabel) return r.listingLabel;
  if (r.listingTitle) return [r.projectName, r.listingTitle.en].filter(Boolean).join(' · ');
  if (r.projectName && r.unitLabel) return `${r.projectName} · ${r.unitLabel}`;
  const fd = (r.formData ?? {}) as Record<string, unknown>;
  if (typeof fd.interest === 'string' && fd.interest.trim()) return fd.interest.trim();
  return r.projectName ?? '—';
}

type Campaigns = Map<string, { name: string; label: string | null }>;

/** How they came, as the design's second source line: the campaign, else the website form, else the placement. */
function campOf(r: CardRow, campaigns: Campaigns): string {
  if (r.campaign) {
    const c = campaigns.get(r.campaign);
    if (!c) return r.campaign;
    const kind = (c.label ?? '').split(' · ').slice(1).join(' · ') || cap(CHANNEL_LABELS[r.channel]);
    return `${c.name} · ${kind}`;
  }
  if (r.captureForm !== 'manual' && r.captureForm in CAPTURE_FORMS) {
    return CAPTURE_FORMS[r.captureForm as CaptureFormKey].label;
  }
  return r.sourceDetail ?? (r.captureForm === 'manual' ? 'Added in the CRM' : cap(CHANNEL_LABELS[r.channel]));
}

function cardOf(
  r: CardRow,
  ctx: { user: CrmUser; now: Date; agents: Map<string, { ini: string; avCls: string }>; campaigns: Campaigns },
): PipelineCard {
  const visible = contactVisible(ctx.user);
  const agent = r.assignedUserId ? ctx.agents.get(r.assignedUserId) : undefined;
  const abroad = !!r.country && r.country !== 'Ethiopia';
  const platform = r.source === 'other' && r.sourceDetail ? r.sourceDetail : SOURCE_LABELS[r.source];
  return {
    id: r.id,
    name: displayName(r, ctx.user),
    company: r.company ?? (abroad && r.location ? r.location.replace(/\s*\((?:GMT|UTC)[^)]*\)$/, '') : ''),
    phone: r.phone ? (visible ? r.phone : maskPhone(r.phoneE164 ?? r.phone)) : '—',
    prop: propOf(r),
    src: platform,
    camp: campOf(r, ctx.campaigns),
    origin: [platform, CHANNEL_LABELS[r.channel], r.campaign].filter(Boolean).join(' · '),
    value: r.value,
    purpose: r.purpose ? PURPOSES[r.purpose] : '—',
    agent: r.assignedUserId ? (agent?.ini ?? initialsOf(r.userName ?? '?')) : '',
    agentName: r.assignedUserId ? shortName(r.userName) || 'Former staff' : '',
    avCls: agent?.avCls ?? 'av',
    stage: r.stage,
    priority: r.priority,
    ...dueOf(r, ctx.now),
    createdAt: r.createdAt.toISOString(),
    canEdit: can(ctx.user, 'pipeline.edit', { ownerId: r.assignedUserId }),
    version: r.updatedAt.toISOString(),
  };
}

const byText = (a: string, b: string) => a.localeCompare(b, 'en', { sensitivity: 'base' });
const newestFirst = (a: PipelineCard, b: PipelineCard) => b.createdAt.localeCompare(a.createdAt) || byText(a.id, b.id);
const nullsLast = <T>(a: T | null, b: T | null, cmp: (x: T, y: T) => number) =>
  a === null ? (b === null ? 0 : 1) : b === null ? -1 : cmp(a, b);

/** The list's order (the board orders each column newest first). */
export function sortCards(cards: PipelineCard[], sort: PipelineQuery['sort']): PipelineCard[] {
  const out = [...cards];
  switch (sort) {
    case 'stage':
      return out.sort((a, b) => stageIndex(a.stage) - stageIndex(b.stage) || newestFirst(a, b));
    case 'newest':
      return out.sort(newestFirst);
    case 'oldest':
      return out.sort((a, b) => -newestFirst(a, b));
    case 'due':
      return out.sort((a, b) => nullsLast(a.dueAt, b.dueAt, byText) || newestFirst(a, b));
    case 'value':
      return out.sort((a, b) => nullsLast(a.value, b.value, (x, y) => y - x) || newestFirst(a, b));
    case 'name':
      return out.sort((a, b) => byText(a.name, b.name) || newestFirst(a, b));
  }
}

const matchesDue = (c: PipelineCard, due: PipelineQuery['due']) =>
  due === 'all' || c.dueK === due || (due === 'week' && c.dueK === 'today');

/** The leads matching `where`, newest first, as cards (with the sales people's avatars and the campaign names). */
async function readCards(
  db: DbOrTx,
  user: CrmUser,
  where: SQL | undefined,
  limit: number,
  now: Date,
  agents?: PipelineData['agents'],
): Promise<PipelineCard[]> {
  const [rows, people, registry] = await Promise.all([
    cardsFrom(db).where(where).orderBy(desc(t.leads.createdAt), asc(t.leads.id)).limit(limit),
    agents ? Promise.resolve(agents) : pipelineAgents(db),
    db
      .select({ utm: t.campaigns.utmCampaign, name: t.campaigns.name, label: t.campaigns.channelLabel })
      .from(t.campaigns),
  ]);
  const ctx = {
    user,
    now,
    agents: new Map(people.map((p) => [p.value.slice(2), p])),
    campaigns: new Map(registry.map((c) => [c.utm, { name: c.name, label: c.label }])) as Campaigns,
  };
  return rows.map((r) => cardOf(r, ctx));
}

/** The cards for a query, in the list's order: { cards, total } (total = matching leads when cut at CARD_LIMIT). */
export async function pipelineCards(
  db: DbOrTx,
  user: CrmUser,
  q: PipelineQuery,
  now = new Date(),
  agents?: PipelineData['agents'],
): Promise<{ cards: PipelineCard[]; total: number }> {
  const cards = await readCards(db, user, boardWhere(user, q), READ_LIMIT, now, agents);
  const matching = cards.filter((c) => matchesDue(c, q.due));
  return { cards: sortCards(matching, q.sort).slice(0, CARD_LIMIT), total: matching.length };
}

/**
 * The board's newest leads (within `boardScope`, narrowed by `where`) as cards: the Dashboard's "Recent leads", with
 * the same property, source line, agent and next follow-up as the board.
 */
export async function newestCards(
  db: DbOrTx,
  user: CrmUser,
  where: SQL | undefined,
  limit: number,
  now = new Date(),
  agents?: PipelineData['agents'],
): Promise<PipelineCard[]> {
  return readCards(db, user, and(boardScope(user), where), limit, now, agents);
}

/**
 * The open and reserved deals in the user's scope ("ETB 120.4M active pipeline"), whatever the filters; `where`
 * narrows it further (the Dashboard's agent filter).
 */
export async function activePipelineValue(db: DbOrTx, user: CrmUser, where?: SQL): Promise<number> {
  const [row] = await db
    .select({ v: sql<number>`coalesce(sum(${dealValue}), 0)`.mapWith(Number) })
    .from(t.leads)
    .leftJoin(t.teams, eq(t.teams.id, t.leads.assignedTeamId))
    .leftJoin(t.unitTypes, eq(t.unitTypes.id, t.leads.unitTypeId))
    .leftJoin(t.listings, eq(t.listings.id, t.leads.listingId))
    .leftJoin(listingUnit, eq(listingUnit.id, t.listings.unitId))
    .where(and(boardScope(user), inArray(t.leads.stage, ACTIVE_STAGES), where));
  return row?.v ?? 0;
}

/** Everything the Pipeline page renders. */
export async function loadPipeline(
  db: DbOrTx,
  user: CrmUser,
  q: PipelineQuery,
  now = new Date(),
): Promise<PipelineData> {
  const agents = await pipelineAgents(db);
  const [list, active, cameFrom] = await Promise.all([
    pipelineCards(db, user, q, now, agents),
    activePipelineValue(db, user),
    cameFromOptions(db, user),
  ]);
  return {
    cards: list.cards,
    total: list.total,
    activeValue: etbMillions(active),
    agents,
    cameFrom,
    perms: {
      edit: can(user, 'pipeline.edit'),
      assign: can(user, 'leads.assign'),
      bulk: can(user, 'pipeline.bulk') && can(user, 'leads.assign'),
      export: can(user, 'reports.export'),
      create: can(user, 'leads.create'),
    },
  };
}

// ── Actions ───────────────────────────────────────────────────────────────────────────────────────────────────

export type PipelineDone = { ok: true; message: string; patch?: Record<string, CardPatch>; done?: string[] };
export type PipelineOutcome = PipelineDone | Refused;

const leadId = z
  .string()
  .trim()
  .transform((s) => s.toUpperCase())
  .pipe(z.string().regex(LEAD_ID));
const moveSchema = z.object({
  id: leadId,
  stage: z.enum(t.LEAD_STAGES),
  reason: z.string().optional(),
  detail: z.string().optional(),
});

/**
 * A card dropped on a column (or moved with the keyboard or its → button): the stage service decides. Lost needs a
 * reason (400 `reason_required` without one); Reserved and Sold are refused (409 `inventory`: they follow the unit).
 */
export async function moveCard(
  db: Database,
  user: CrmUser,
  input: unknown,
  now = new Date(),
): Promise<PipelineOutcome> {
  if (!can(user, 'pipeline.edit')) return FORBIDDEN;
  const parsed = moveSchema.safeParse(input);
  if (!parsed.success) return invalid('Choose a lead and a stage.');
  const { id, stage, reason, detail } = parsed.data;
  if (stage === 'lost') {
    const res = await markLost(db, user, id, { reason, detail }, now);
    if (!res.ok) return res;
    const key = reason as LostReason;
    return {
      ok: true,
      message: `${id} marked lost · ${LOST_REASONS[key]} · logged in audit trail`,
      patch: { [id]: { stage: 'lost', due: lostDue(key), dueK: 'later' } },
    };
  }
  const res = await changeStage(db, user, id, { stage }, now);
  if (!res.ok) return res;
  return {
    ok: true,
    message: res.message.includes('already')
      ? res.message
      : `${id} moved to ${stageName(stage)} · logged in audit trail`,
    patch: { [id]: { stage } },
  };
}

const idsSchema = z.array(leadId).min(1, 'Select at least one lead.').max(200, 'Select 200 leads or fewer.');
const assignSchema = z.object({ ids: idsSchema, owner: z.string().regex(/^u:[0-9a-f-]{36}$/) });

const plural = (n: number) => `${n} lead${n === 1 ? '' : 's'}`;
const unique = (ids: string[]) => [...new Set(ids)];

/** "Assign to…" in the bulk bar: each selected lead through the inbox's assignment (audited, owner notified). */
export async function bulkAssign(
  db: Database,
  user: CrmUser,
  input: unknown,
  now = new Date(),
): Promise<PipelineOutcome> {
  if (!can(user, 'pipeline.bulk') || !can(user, 'leads.assign')) return FORBIDDEN;
  const parsed = assignSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return invalid(issue?.path[0] === 'ids' ? issue.message : 'Choose someone in sales.');
  }
  const done: string[] = [];
  const refused: Refused[] = [];
  let label = '';
  for (const id of unique(parsed.data.ids)) {
    const res = await assignLead(db, user, id, parsed.data.owner, now);
    if (res.ok) {
      done.push(id);
      label ||= res.patch?.row?.owner ?? '';
    } else refused.push(res);
  }
  if (!done.length) return refused[0] ?? invalid('Nothing to assign.');
  const left = refused.length ? ` · ${plural(refused.length)} not changed: ${refused[0]!.message}` : '';
  return { ok: true, message: `${plural(done.length)} assigned to ${label}${left}`, done };
}

const advanceSchema = z.object({ ids: idsSchema });

/** "Move to next stage" in the bulk bar: each selected lead one stage on, through the stage service. */
export async function bulkAdvance(
  db: Database,
  user: CrmUser,
  input: unknown,
  now = new Date(),
): Promise<PipelineOutcome> {
  if (!can(user, 'pipeline.bulk')) return FORBIDDEN;
  const parsed = advanceSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? 'Select at least one lead.');
  const done: string[] = [];
  const refused: Refused[] = [];
  const patch: Record<string, CardPatch> = {};
  for (const id of unique(parsed.data.ids)) {
    const lead = await findLead(db, id);
    const to = lead ? nextStage(lead.stage) : null;
    if (!lead || !to || to === 'lost') {
      refused.push(
        lead
          ? { ok: false, status: 409, error: 'last_stage', message: `${id} has no next stage.` }
          : { ok: false, status: 404, error: 'not_found', message: `${id} no longer exists.` },
      );
      continue;
    }
    const res = await changeStage(db, user, id, { stage: to }, now);
    if (res.ok) {
      done.push(id);
      patch[id] = { stage: to };
    } else refused.push(res);
  }
  if (!done.length) {
    const first = refused[0]!;
    return { ...first, message: `Nothing moved: ${first.message}` };
  }
  const left = refused.length ? ` · ${plural(refused.length)} not moved: ${refused[0]!.message}` : '';
  return { ok: true, message: `${plural(done.length)} moved forward · logged${left}`, patch, done };
}

/** "Export selected": the selected leads the user may see, as the inbox's CSV (audited as report.exported). */
export async function exportSelected(
  db: Database,
  user: CrmUser,
  ids: string[],
  now = new Date(),
): Promise<{ ok: true; csv: string; count: number } | Refused> {
  if (!can(user, 'reports.export')) return FORBIDDEN;
  const parsed = idsSchema.safeParse(ids);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? 'Select at least one lead.');
  const rows = await listLeadsByIds(db, user, unique(parsed.data));
  return leadsCsv(db, user, rows, { entityId: 'pipeline', ids: rows.map((r) => r.id) }, now);
}
