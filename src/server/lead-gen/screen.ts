// Lead capture & campaigns (design/CrmLeadGen.dc.html): everything the screen shows, on MySQL, in the user's lead
// scope, for the design's "last 30 days":
// - the KPIs (website leads and their change, visitor → lead rate from first-party sessions, median first response,
//   the share attributed to a known source, duplicates);
// - the capture points: each website form's leads and qualified share, its routing (the first enabled routing rule
//   that names it, else its default), its on/off switch (`form_settings`);
// - the routing rules (`routing_rules`, then the first-response target and the duplicate rule);
// - the campaigns from the registry, counted with the Marketing source report's own query (`sourceGroups` with
//   `by: 'campaign'`, first touch) and spend (`campaignSpendIn`), so the cost per qualified lead is the report's;
// - the tracked links (`/go/<code>`) with their clicks (`link_clicks_daily`) and the leads that came through them
//   (touchpoints with the link);
// - the lead magnets (brochures, payment plans, alerts, waitlist) from the same form counts.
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
  lte,
  ne,
  or,
  sql,
  sum,
  type SQL,
} from 'drizzle-orm';
import { CHANNEL_LABELS, SOURCE_LABELS } from '@/lib/attribution/vocabulary';
import { CAPTURE_FORMS, type CaptureFormKey } from '@/lib/capture-forms';
import { MEETING_TOPICS } from '@/lib/capture-options';
import {
  FORM_INVENTORY,
  INVENTORY_FORMS,
  costPer,
  etbText,
  monthLabel,
  type CampaignRow,
  type FormRow,
  type LeadGenData,
  type LeadGenKpis,
  type LeadGenQuery,
  type LinkRow,
  type Option,
  type RuleRow,
  type SpendMonth,
} from '@/lib/crm/lead-gen';
import { reportSpan, type Span } from '@/lib/crm/period';
import { addisDate, dayMonth } from '@/lib/crm/time';
import type { CrmUser } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { DbOrTx } from '@/server/db/types';
import { ID_FORMATS } from '@/server/leads/db';
import { shortName } from '@/server/leads/inbox';
import { slaSettings, type SlaSettings } from '@/server/leads/sla';
import { QUALIFIED_RANK, countIf, leadsIn, reached, type Lens } from '@/server/reports/kpis';
import { campaignSpendIn, sourceGroups } from '@/server/reports/reports';

const DAY = 86_400_000;

/** The site's public origin (SITE_URL), for the short links and the builder's preview. */
export const siteOrigin = () => (process.env.SITE_URL || 'http://localhost:3000').replace(/\/+$/, '');
export const shortLink = (code: string) => `${siteOrigin()}/go/${code}`;

const inSpan = (span: Pick<Span, 'start' | 'end'>) =>
  and(gte(t.leads.createdAt, span.start), lte(t.leads.createdAt, span.end))!;
const website = ne(t.leads.captureForm, 'manual');
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

// ── Routing words ───────────────────────────────────────────────────────────────────────────────────────────────

const formName = (key: string) => (key in CAPTURE_FORMS ? CAPTURE_FORMS[key as CaptureFormKey].label : key);
const STATUS_WORDS: Record<string, string> = {
  under_construction: 'Under construction',
  ready_to_move: 'Ready to move',
  coming_soon: 'Coming soon',
  sold_out: 'Sold out',
};
const list = (xs: string[], word = 'or') =>
  xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} ${word} ${xs.at(-1)}`;

/** A routing condition as the design's "If …" line: "form is Book a consultation, or page is /diaspora". */
export function conditionText(c: t.RoutingCondition, projects: Map<string, string>): string {
  const parts: string[] = [];
  if (c.forms?.length) parts.push(`form is ${list(c.forms.map(formName))}`);
  if (c.page) parts.push(`page is ${c.page}`);
  if (c.phoneOutside) parts.push(`phone country code is not ${c.phoneOutside}`);
  if (c.projectId) parts.push(`project is ${projects.get(c.projectId) ?? c.projectId}`);
  if (c.projectStatuses?.length) parts.push(`project is ${list(c.projectStatuses.map((s) => STATUS_WORDS[s] ?? s))}`);
  if (c.topics?.length)
    parts.push(`meeting topic is ${list(c.topics.map((k) => MEETING_TOPICS[k as keyof typeof MEETING_TOPICS] ?? k))}`);
  const text = parts.length ? parts.join(c.match === 'any' ? ', or ' : ', and ') : 'any website lead';
  return c.exceptForms?.length ? `${text} (not ${list(c.exceptForms.map(formName))})` : text;
}

type Team = { id: string; name: string; members: string[] };
/** A routing action as the design's "Then" token: "Diaspora desk · Yonas K.", "Round-robin · Selam T., Dawit M.". */
export function actionText(a: t.RoutingAction, teams: Map<string, Team>, people: Map<string, string>): string {
  const team = a.teamId ? teams.get(a.teamId) : undefined;
  if (a.mode === 'round_robin') {
    if (a.teamFromProject) return 'Project team · round-robin';
    return team ? `Round-robin · ${team.members.join(', ') || team.name}` : 'Round-robin';
  }
  if (a.mode === 'nurture') return team ? team.name : 'Marketing nurture list';
  const who = a.userId ? people.get(a.userId) : undefined;
  return [team?.name ?? 'Team', who].filter(Boolean).join(' · ');
}

/** A form's default routing (src/lib/capture-forms.ts) as the inventory's "Routes to". */
const DEFAULT_ROUTE: Record<string, string> = {
  project_team: 'Project agent (round-robin)',
  sales: 'Sales manager assigns',
  nurture: 'Marketing nurture list',
  diaspora: 'Diaspora desk',
  communications: 'Communications',
  hr: 'HR',
  none: '—',
};

// ── KPIs ────────────────────────────────────────────────────────────────────────────────────────────────────────

async function kpis(db: DbOrTx, lens: Lens, span: Span, sla: SlaSettings): Promise<LeadGenKpis> {
  const scope = leadsIn(lens);
  const leadCount = async (where: SQL | undefined) => {
    const [r] = await db
      .select({ n: count() })
      .from(t.leads)
      .leftJoin(t.teams, eq(t.teams.id, t.leads.assignedTeamId))
      .where(and(scope, where));
    return Number(r?.n ?? 0);
  };
  const [now, before, sessions, withVisitor, responses, known, duplicates] = await Promise.all([
    leadCount(and(website, inSpan(span))),
    leadCount(and(website, inSpan({ start: span.prevStart, end: span.prevEnd }))),
    db
      .select({ n: count() })
      .from(t.touchpoints)
      .where(and(gte(t.touchpoints.occurredAt, span.start), lte(t.touchpoints.occurredAt, span.end))),
    leadCount(and(website, inSpan(span), isNotNull(t.leads.visitorId))),
    db
      .select({ created: t.leads.createdAt, responded: t.leads.firstResponseAt })
      .from(t.leads)
      .leftJoin(t.teams, eq(t.teams.id, t.leads.assignedTeamId))
      .where(and(scope, inSpan(span), isNotNull(t.leads.firstResponseAt)))
      .limit(5000),
    leadCount(
      and(
        website,
        inSpan(span),
        isNotNull(t.leads.channel),
        sql`${t.leads.channel} not in ('direct', 'other')`,
        ne(t.leads.source, 'other'),
      ),
    ),
    db
      .select({ n: count() })
      .from(t.leads)
      .where(
        and(isNull(t.leads.deletedAt), inSpan(span), or(isNotNull(t.leads.duplicateOf), isNotNull(t.leads.mergedInto))),
      ),
  ]);
  const minutes = responses
    .map((r) => Math.max(0, Math.round((r.responded!.getTime() - r.created.getTime()) / 60_000)))
    .sort((a, b) => a - b);
  const median = minutes.length
    ? minutes.length % 2
      ? minutes[(minutes.length - 1) / 2]!
      : Math.round((minutes[minutes.length / 2 - 1]! + minutes[minutes.length / 2]!) / 2)
    : null;
  const s = Number(sessions[0]?.n ?? 0);
  const change = before ? Math.round(((now - before) / before) * 100) : null;
  const attributed = pct(known, now);
  return {
    leads: String(now),
    delta: change === null ? (now ? 'new' : '—') : `${change >= 0 ? '+' : ''}${change}%`,
    up: change === null ? now > 0 : change >= 0,
    rate: s ? `${((withVisitor / s) * 100).toFixed(1)}%` : '—',
    sessions: `${s.toLocaleString('en-US')} sessions`,
    median: median === null ? '—' : `${median} min`,
    sla: sla.enabled ? `SLA ${sla.firstResponseMin} min` : 'SLA off',
    attributed: now ? `${attributed}%` : '—',
    direct: now ? `${100 - attributed}% direct / unknown` : 'no website leads yet',
    duplicates: String(Number(duplicates[0]?.n ?? 0)),
  };
}

// ── Campaigns ───────────────────────────────────────────────────────────────────────────────────────────────────

const monthSpan = (month: string): Span => {
  const start = new Date(`${month}-01T00:00:00+03:00`);
  const [y, m] = month.split('-').map(Number) as [number, number];
  const next = new Date(`${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-01T00:00:00+03:00`);
  const end = new Date(next.getTime() - 1);
  return { start, end, prevStart: start, prevEnd: start, title: monthLabel(month) };
};
export const monthOf = (d: Date) => addisDate(d).slice(0, 7);
const previousMonth = (month: string) => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
};

/** The selected campaign's months: those with spend, plus this month and the last; each with its leads and costs. */
async function spendMonths(db: DbOrTx, lens: Lens, campaignId: number, utm: string, now: Date): Promise<SpendMonth[]> {
  const rows = await db
    .select({ month: t.campaignSpend.month, origin: t.campaignSpend.origin, amount: t.campaignSpend.amountEtb })
    .from(t.campaignSpend)
    .where(eq(t.campaignSpend.campaignId, campaignId));
  const by = new Map<string, { manual?: number; import?: number }>();
  for (const r of rows) {
    const m = r.month.slice(0, 7);
    by.set(m, { ...by.get(m), [r.origin]: Number(r.amount) });
  }
  const current = monthOf(now);
  const months = [...new Set([current, previousMonth(current), ...by.keys()])].sort().reverse().slice(0, 12);
  return Promise.all(
    months.map(async (month) => {
      const v = by.get(month);
      const amount = v ? (v.import ?? v.manual ?? null) : null;
      const groups = await sourceGroups(db, lens, monthSpan(month), 'campaign', 'first');
      const g = groups.find((x) => x.key === utm);
      const leads = g?.leads ?? 0;
      const q = g?.q ?? 0;
      return {
        month,
        label: monthLabel(month),
        amount,
        imported: v?.import !== undefined,
        leads,
        q,
        cpl: etbText(costPer(amount, leads)),
        cpq: etbText(costPer(amount, q)),
      };
    }),
  );
}

export const channelLabelOf = (c: {
  channelLabel: string | null;
  platform: t.LeadSource | null;
  channel: t.LeadChannel | null;
}) =>
  c.channelLabel ||
  [c.platform && SOURCE_LABELS[c.platform], c.channel && CHANNEL_LABELS[c.channel]].filter(Boolean).join(' · ') ||
  '—';

// ── The screen ──────────────────────────────────────────────────────────────────────────────────────────────────

const matches = (q: string, ...texts: (string | null | undefined)[]) => {
  if (!q) return true;
  const needle = q.toLowerCase();
  return texts.some((x) => x?.toLowerCase().includes(needle));
};

export async function loadLeadGen(
  db: DbOrTx,
  user: CrmUser,
  query: LeadGenQuery,
  now = new Date(),
): Promise<LeadGenData> {
  const span = reportSpan('30d', now);
  const lens: Lens = { user, agentId: null };
  const scope = leadsIn(lens);
  const sla = await slaSettings(db);

  const [
    figures,
    formCounts,
    settings,
    rules,
    teams,
    members,
    projects,
    registry,
    groups,
    spend,
    links,
    clicks,
    linkLeads,
    counter,
  ] = await Promise.all([
    kpis(db, lens, span, sla),
    db
      .select({ form: t.leads.captureForm, n: count(), q: countIf(reached(QUALIFIED_RANK)) })
      .from(t.leads)
      .leftJoin(t.teams, eq(t.teams.id, t.leads.assignedTeamId))
      .where(and(scope, inSpan(span), inArray(t.leads.captureForm, INVENTORY_FORMS)))
      .groupBy(t.leads.captureForm),
    db.select({ key: t.formSettings.formKey, enabled: t.formSettings.enabled }).from(t.formSettings),
    db
      .select({
        id: t.routingRules.id,
        enabled: t.routingRules.enabled,
        condition: t.routingRules.condition,
        action: t.routingRules.action,
      })
      .from(t.routingRules)
      .orderBy(asc(t.routingRules.sort), asc(t.routingRules.id)),
    db.select({ id: t.teams.id, name: t.teams.name }).from(t.teams),
    db
      .select({ team: t.teamMembers.teamId, id: t.users.id, name: t.users.name })
      .from(t.teamMembers)
      .innerJoin(t.users, eq(t.users.id, t.teamMembers.userId))
      .where(eq(t.users.active, true))
      .orderBy(asc(t.teamMembers.sort), asc(t.teamMembers.userId)),
    db
      .select({ id: t.projects.id, slug: t.projects.slug, name: t.projects.name, published: t.projects.published })
      .from(t.projects)
      .orderBy(asc(t.projects.sortOrder), asc(t.projects.name)),
    db.select().from(t.campaigns).orderBy(asc(t.campaigns.id)),
    sourceGroups(db, lens, span, 'campaign', 'first'),
    campaignSpendIn(db, span),
    db
      .select({
        id: t.campaignLinks.id,
        code: t.campaignLinks.code,
        placement: t.campaignLinks.placement,
        destination: t.campaignLinks.destination,
        url: t.campaignLinks.url,
        source: t.campaignLinks.utmSource,
        medium: t.campaignLinks.utmMedium,
        content: t.campaignLinks.utmContent,
        campaignId: t.campaignLinks.campaignId,
        archivedAt: t.campaignLinks.archivedAt,
        createdAt: t.campaignLinks.createdAt,
      })
      .from(t.campaignLinks)
      .orderBy(desc(t.campaignLinks.createdAt), desc(t.campaignLinks.id)),
    db
      .select({ link: t.linkClicksDaily.linkId, n: sum(t.linkClicksDaily.clicks).mapWith(Number) })
      .from(t.linkClicksDaily)
      .groupBy(t.linkClicksDaily.linkId),
    db
      .select({
        link: t.touchpoints.trackedLinkId,
        leads: sql<number>`count(distinct ${t.leads.id})`.mapWith(Number),
        q: sql<number>`count(distinct case when ${reached(QUALIFIED_RANK)} then ${t.leads.id} end)`.mapWith(Number),
      })
      .from(t.touchpoints)
      .innerJoin(t.leads, eq(t.leads.id, t.touchpoints.leadId))
      .leftJoin(t.teams, eq(t.teams.id, t.leads.assignedTeamId))
      .where(and(isNotNull(t.touchpoints.trackedLinkId), scope))
      .groupBy(t.touchpoints.trackedLinkId),
    db.select({ v: t.idCounters.value }).from(t.idCounters).where(eq(t.idCounters.name, 'lead')),
  ]);

  // Routing words.
  const projectNames = new Map(projects.map((p) => [p.id, p.name]));
  const people = new Map(members.map((m) => [m.id, shortName(m.name)]));
  const teamMap = new Map<string, Team>(
    teams.map((tm) => [
      tm.id,
      { ...tm, members: members.filter((m) => m.team === tm.id).map((m) => shortName(m.name)) },
    ]),
  );

  // Capture points.
  const enabled = new Map(settings.map((s) => [s.key, s.enabled]));
  const counts = new Map(formCounts.map((r) => [r.form, { n: Number(r.n), q: Number(r.q) }]));
  const routeOf = (form: string) => {
    const rule = rules.find((r) => r.enabled && r.condition.forms?.includes(form));
    return rule
      ? actionText(rule.action, teamMap, people)
      : DEFAULT_ROUTE[CAPTURE_FORMS[form as CaptureFormKey].routing]!;
  };
  const allForms: FormRow[] = INVENTORY_FORMS.map((key) => {
    const facts = FORM_INVENTORY[key];
    const c = counts.get(key) ?? { n: 0, q: 0 };
    return {
      key,
      name: CAPTURE_FORMS[key].label,
      where: facts.where,
      route: routeOf(key),
      leads: c.n,
      qual: pct(c.q, c.n),
      on: enabled.get(key) !== false,
      fields: facts.fields.map(([n, r], i) => ({ n, r, d: (i * 0.04).toFixed(2) })),
      task: facts.task,
    };
  });
  const q = query.q;
  const forms = allForms.filter((f) => matches(q, f.name, f.where, f.route));

  // Rules: the routing rules, then the first-response target and the duplicate rule (always on).
  const ruleRows: RuleRow[] = [
    ...rules.map((r) => ({
      key: `rule:${r.id}`,
      ifText: conditionText(r.condition, projectNames),
      then: actionText(r.action, teamMap, people),
      on: r.enabled,
      editable: true,
    })),
    {
      key: 'default',
      ifText: 'any other website lead',
      then: 'The form’s own routing · project team, sales manager or desk',
      on: true,
      editable: false,
    },
    {
      key: 'sla',
      ifText: `no first contact within ${sla.firstResponseMin} min`,
      then: `Escalate to Sales Manager after ${sla.escalateMin} min`,
      on: sla.enabled,
      editable: true,
    },
    {
      key: 'duplicate',
      ifText: 'same phone number or email seen in the last 30 days',
      then: 'Link to the existing lead · keep both sources',
      on: true,
      editable: false,
    },
  ];

  // Campaigns.
  const byUtm = new Map(groups.map((g) => [g.key, g]));
  const linkCount = new Map<number, number>();
  for (const l of links)
    if (l.campaignId && !l.archivedAt) linkCount.set(l.campaignId, (linkCount.get(l.campaignId) ?? 0) + 1);
  const selected = /^\d+$/.test(query.campaign) ? Number(query.campaign) : null;
  const allCampaigns = await Promise.all(
    registry.map(async (c): Promise<Omit<CampaignRow, 'w'> & { qn: number }> => {
      const g = byUtm.get(c.utmCampaign);
      const sp = spend.has(c.utmCampaign) ? spend.get(c.utmCampaign)! : null;
      const l = g?.leads ?? 0;
      const qn = g?.q ?? 0;
      return {
        id: c.id,
        name: c.name,
        utm: c.utmCampaign,
        ch: channelLabelOf(c),
        status: c.status === 'live' ? 'Live' : 'Paused',
        pCls: c.status === 'live' ? 'p p-ok' : 'p p-paused',
        l,
        q: qn,
        qn,
        v: g?.visits ?? 0,
        r: g?.res ?? 0,
        s: g?.sales ?? 0,
        cpq: etbText(costPer(sp, qn)),
        cpl: etbText(costPer(sp, l)),
        spend: sp === null ? '—' : etbText(sp),
        edit: {
          name: c.name,
          utm: c.utmCampaign,
          platform: c.platform ?? '',
          channel: c.channel ?? '',
          channelLabel: c.channelLabel ?? '',
          projectId: c.projectId ?? '',
          objective: c.objective ?? '',
          live: c.status === 'live',
          budget: c.budgetEtb === null ? '' : String(c.budgetEtb),
          startsOn: c.startsOn ?? '',
          endsOn: c.endsOn ?? '',
        },
        months: c.id === selected ? await spendMonths(db, lens, c.id, c.utmCampaign, now) : [],
        links: linkCount.get(c.id) ?? 0,
      };
    }),
  );
  const maxQ = Math.max(0, ...allCampaigns.map((c) => c.qn));
  const campaigns: CampaignRow[] = allCampaigns
    .filter((c) => c.id === selected || matches(q, c.name, c.utm, c.ch))
    .map(({ qn, ...c }) => ({ ...c, w: maxQ ? ((qn / maxQ) * 100).toFixed(1) : '0.0' }));

  // Pages the builder links to: the published projects first (the design's first option is a project), then the rest.
  const pages: Option[] = [
    ...projects.filter((p) => p.published).map((p) => ({ value: `/projects/${p.slug}`, label: p.name })),
    { value: '/diaspora', label: 'Diaspora & Investment' },
    { value: '/', label: 'Home' },
    { value: '/properties', label: 'Properties' },
    { value: '/projects', label: 'Projects' },
    { value: '/insights', label: 'Insights' },
    { value: '/about', label: 'About' },
  ];
  const pageLabel = new Map(pages.map((p) => [p.value, p.label]));

  // Tracked links.
  const clickMap = new Map(clicks.map((c) => [c.link, c.n]));
  const leadMap = new Map(linkLeads.map((r) => [r.link, r]));
  const campaignOf = new Map(registry.map((c) => [c.id, c]));
  const origin = siteOrigin();
  const allLinks: LinkRow[] = links.map((l) => {
    const c = l.campaignId ? campaignOf.get(l.campaignId) : undefined;
    const counted = leadMap.get(l.id);
    return {
      id: l.id,
      code: l.code,
      short: `${origin}/go/${l.code}`,
      placement: l.placement ?? '',
      destination: l.destination,
      destinationLabel: pageLabel.get(l.destination.split(/[?#]/)[0]!) ?? l.destination,
      campaignId: l.campaignId,
      campaign: c?.name ?? 'No campaign',
      utmCampaign: c?.utmCampaign ?? null,
      source: l.source,
      medium: l.medium,
      content: l.content ?? '',
      url: `${origin}${l.url}`,
      clicks: clickMap.get(l.id) ?? 0,
      leads: counted?.leads ?? 0,
      qualified: counted?.q ?? 0,
      archived: l.archivedAt !== null,
      createdText: dayMonth(l.createdAt, now),
    };
  });
  const selectedLink = /^\d+$/.test(query.link) ? Number(query.link) : null;
  const shownLinks = allLinks.filter(
    (l) =>
      l.id === selectedLink ||
      (l.archived === (query.links === 'archived') &&
        matches(q, l.code, l.placement, l.campaign, l.source, l.medium, l.destination, l.content)),
  );

  const n = (key: string) => counts.get(key) ?? { n: 0, q: 0 };
  const plans = { n: n('payment_plan').n + n('plan_to_whatsapp').n, q: n('payment_plan').q + n('plan_to_whatsapp').q };

  return {
    query,
    can: {
      forms: can(user, 'campaigns.edit'),
      routing: can(user, 'routing.manage'),
      campaigns: can(user, 'campaigns.edit'),
    },
    live: { on: allForms.filter((f) => f.on).length, all: allForms.length },
    kpis: figures,
    forms,
    next: ID_FORMATS.lead(Number(counter[0]?.v ?? 0) + 1),
    rules: ruleRows,
    campaigns,
    links: shownLinks,
    activeCount: allLinks.filter((l) => !l.archived).length,
    archivedCount: allLinks.filter((l) => l.archived).length,
    magnets: {
      brochure: { n: n('brochure').n, qual: pct(n('brochure').q, n('brochure').n) },
      plans: { n: plans.n, qual: pct(plans.q, plans.n) },
      alerts: n('price_alert').n + n('save_search').n,
      waitlist: n('waitlist').n,
    },
    pages,
    projects: projects.map((p) => ({ value: p.id, label: p.name })),
    campaignOptions: registry.map((c) => ({ id: c.id, utm: c.utmCampaign, name: c.name })),
    site: origin,
    filtered: Boolean(q),
  };
}

/** Days → ms, for callers that count windows. */
export const days = (n: number) => n * DAY;
