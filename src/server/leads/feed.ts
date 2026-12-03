// A lead's activity feed (design/CrmLead.dc.html "Activity timeline"): its CRM activities (notes, calls, WhatsApp,
// email, stage changes, assignments, tasks, visits…) and the person's website journey (docs/lead-attribution.md §3.3):
// the key events of every visit (homes saved and compared, quick views, brochures, the calculator, WhatsApp and phone
// clicks, filters) as "Website" entries, as the design shows "Used the payment plan calculator · Website". Visits
// themselves (source, landing page, pages viewed) feed the "Source & attribution" card.
//
// The website side reads the lead's touchpoints and events and those of its visitors (visitors.lead_id), so visits
// after the enquiry count too. Used by the customer profile; the Dashboard's activity feed can reuse `activityItem`.
import 'server-only';
import { desc, eq, inArray, or } from 'drizzle-orm';
import type { AnyMySqlColumn } from 'drizzle-orm/mysql-core';
import { SOURCE_LABELS } from '@/lib/attribution/vocabulary';
import type { TimelineItem } from '@/lib/crm/lead-profile';
import { dayMonth, hhmm } from '@/lib/crm/time';
import { arrivalText, pageLabel } from '@/server/attribution/journey';
import * as t from '@/server/db/schema';
import type { DbOrTx } from '@/server/db/types';
import { shortName } from './inbox';

/** Website items read at most (newest first); older visits stay in the attribution card's counts. */
const WEB_EVENTS_READ = 400;
const ACTIVITIES_READ = 300;

// ── Words ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** How a touch is named on the profile: "Facebook Lead Ad", "Instagram ad", "Instagram bio", "Google search", "Website". */
export function touchName(source: t.LeadSource, channel: t.LeadChannel, detail?: string | null): string {
  const p = source === 'other' || source === 'referral' ? (detail ?? SOURCE_LABELS[source]) : SOURCE_LABELS[source];
  switch (channel) {
    case 'lead_ads':
      return `${p} Lead Ad`;
    case 'paid_social':
      return `${p} ad`;
    case 'paid_search':
      return `${p} search ad`;
    case 'organic_social':
      // A tracked link's placement ("Instagram bio", "Facebook post"), else a post.
      return detail ?? `${p} post`;
    case 'organic_search':
      return `${p} search`;
    case 'messaging':
      return `${p} message`;
    case 'email':
      return 'Email';
    case 'sms':
      return 'Text message';
    case 'direct':
      return 'Website';
    default:
      return p;
  }
}

/** The timeline's time: "just now", else "1 Nov, 09:12" (Addis Ababa). */
export function stampText(d: Date, now = new Date()): string {
  if (now.getTime() - d.getTime() < 60_000) return 'just now';
  return `${dayMonth(d, now)}, ${hhmm(d)}`;
}

// ── CRM activities ────────────────────────────────────────────────────────────────────────────────────────────

const KIND_TITLES: Record<string, string> = {
  created: 'Lead created',
  assignment: 'Lead reassigned',
  stage_change: 'Stage changed',
  lost: 'Marked lost',
  reopened: 'Lead reopened',
  note: 'Note added',
  call: 'Call log added',
  whatsapp: 'WhatsApp added',
  email: 'Email added',
  task: 'Task created',
  visit: 'Site visit',
  reservation: 'Reservation',
  website: 'Website',
  system: 'Record updated',
};
const KIND_TONES: Record<string, TimelineItem['tone']> = {
  created: 'g',
  assignment: 'g',
  stage_change: 'g',
  lost: 'r',
  reopened: 'g',
  task: 'g',
  visit: 'gr',
  reservation: 'g',
  website: 'g',
};
const TONES = ['', 'g', 'r', 'gr'] as const;

export type ActivityRow = {
  id: number;
  kind: string;
  body: string | null;
  meta: unknown;
  at: Date;
  byName: string | null;
  byUserId: string | null;
};

/** One `lead_activities` row as a timeline entry. `origin` names who created a lead with no person behind it. */
export function activityItem(a: ActivityRow, now: Date, origin = 'Website'): TimelineItem {
  const meta = (a.meta && typeof a.meta === 'object' ? a.meta : {}) as Record<string, unknown>;
  const title =
    typeof meta.title === 'string' && meta.title
      ? meta.title
      : a.kind === 'system' && meta.merged
        ? 'Records merged'
        : (KIND_TITLES[a.kind] ?? 'Update');
  const tone = TONES.includes(meta.tone as (typeof TONES)[number])
    ? (meta.tone as TimelineItem['tone'])
    : (KIND_TONES[a.kind] ?? '');
  const by = a.byUserId
    ? shortName(a.byName) || 'Former staff'
    : a.kind === 'created'
      ? origin
      : a.kind === 'website'
        ? 'Website'
        : 'System';
  return {
    id: `a:${a.id}`,
    title,
    when: stampText(a.at, now),
    by,
    text: a.body ?? '',
    tone,
    web: a.kind === 'website',
    at: a.at.toISOString(),
  };
}

export async function activityRows(db: DbOrTx, leadId: string, limit = ACTIVITIES_READ): Promise<ActivityRow[]> {
  return db
    .select({
      id: t.leadActivities.id,
      kind: t.leadActivities.kind,
      body: t.leadActivities.body,
      meta: t.leadActivities.meta,
      at: t.leadActivities.at,
      byUserId: t.leadActivities.byUserId,
      byName: t.users.name,
    })
    .from(t.leadActivities)
    .leftJoin(t.users, eq(t.users.id, t.leadActivities.byUserId))
    .where(eq(t.leadActivities.leadId, leadId))
    .orderBy(desc(t.leadActivities.at), desc(t.leadActivities.id))
    .limit(limit);
}

/** One activity by ID, as the timeline shows it (an action's answer). */
export async function activityById(db: DbOrTx, id: number, now: Date, origin?: string): Promise<TimelineItem | null> {
  const [row] = await db
    .select({
      id: t.leadActivities.id,
      kind: t.leadActivities.kind,
      body: t.leadActivities.body,
      meta: t.leadActivities.meta,
      at: t.leadActivities.at,
      byUserId: t.leadActivities.byUserId,
      byName: t.users.name,
    })
    .from(t.leadActivities)
    .leftJoin(t.users, eq(t.users.id, t.leadActivities.byUserId))
    .where(eq(t.leadActivities.id, id));
  return row ? activityItem(row, now, origin) : null;
}

/** Inserts an activity and returns it as the timeline shows it. */
export async function logActivityRow(
  db: DbOrTx,
  row: typeof t.leadActivities.$inferInsert & { at: Date },
  now: Date,
): Promise<TimelineItem> {
  const [res] = await db.insert(t.leadActivities).values(row).$returningId();
  return (await activityById(db, res!.id, now))!;
}

// ── The website journey ───────────────────────────────────────────────────────────────────────────────────────

type TouchRow = Pick<
  typeof t.touchpoints.$inferSelect,
  | 'id'
  | 'visitorId'
  | 'occurredAt'
  | 'source'
  | 'channel'
  | 'campaign'
  | 'sourceDetail'
  | 'term'
  | 'trackedLinkId'
  | 'landingPage'
  | 'device'
>;
type EventRow = typeof t.visitorEvents.$inferSelect;

/** One visit: when, how it started, where it landed and what was viewed. */
export type Session = {
  touch: TouchRow;
  /** Page views in this visit (listings, projects, articles and pages, in order, first view of each). */
  pages: string[];
  pageViews: number;
  /** The visit's last key event, in two words ("payment plan", "brochure"), for "Last touch". */
  lastKey: string | null;
};

export type WebJourney = {
  sessions: Session[];
  pageViews: number;
  /** Key events as timeline entries, newest first. */
  items: TimelineItem[];
};

/** What a key event is called in "Last touch" ("Website · payment plan · 31 Oct"). */
const KEY_SHORT: Record<string, string> = {
  calculator_used: 'payment plan',
  brochure_opened: 'brochure',
  quick_view_opened: 'quick view',
  home_saved: 'saved a home',
  project_saved: 'saved a project',
  home_compared: 'compare',
  project_compared: 'compare',
  compare_opened: 'compare',
  whatsapp_click: 'WhatsApp',
  phone_click: 'call',
  filter_applied: 'search',
};

type Names = { listings: Map<string, string>; projects: Map<string, string>; articles: Map<string, string> };

function subjectOf(e: EventRow, names: Names): string | null {
  if (e.listingId) {
    const n = names.listings.get(e.listingId);
    return n ? `${n} (${e.listingId})` : e.listingId;
  }
  if (e.projectId) return names.projects.get(e.projectId) ?? e.projectId;
  if (e.articleId) return names.articles.get(e.articleId) ?? e.articleId;
  return null;
}

function querySummary(q: string): string {
  return [...new URLSearchParams(q)]
    .filter(([k, v]) => v && k !== 'view' && k !== 'shown')
    .map(([k, v]) => `${k} ${v}`)
    .join(' · ')
    .slice(0, 160);
}

/** A key event's title and text ("Used the payment plan calculator" · "Bole Sky Penthouse (GS-P-0151) · Property page"). */
function keyEvent(e: EventRow, names: Names): { title: string; text: string } | null {
  const d = (e.data ?? {}) as Record<string, unknown>;
  const subject = subjectOf(e, names);
  const where = e.type === 'quick_view_opened' ? 'Quick view' : pageLabel(e.path);
  const parts = (...xs: (string | null | undefined | false)[]) => xs.filter(Boolean).join(' · ');
  switch (e.type) {
    case 'filter_applied': {
      const summary = typeof d.summary === 'string' && d.summary ? d.summary : querySummary(String(d.q ?? ''));
      return { title: `Filtered ${pageLabel(e.path)}`, text: summary || 'Filters changed' };
    }
    case 'home_saved':
      return { title: 'Saved a home', text: parts(subject, where) };
    case 'project_saved':
      return { title: 'Saved a project', text: parts(subject, where) };
    case 'home_compared':
      return { title: 'Added a home to compare', text: parts(subject, where) };
    case 'project_compared':
      return { title: 'Added a project to compare', text: parts(subject, where) };
    case 'compare_opened': {
      const n = Number(d.count) || 0;
      const what = e.path.includes('projects') ? 'projects' : 'homes';
      return {
        title: n ? `Compared ${n} ${what} side by side` : 'Opened the comparison',
        text: parts(typeof d.ids === 'string' ? d.ids.split(',').join(', ') : null, where),
      };
    }
    case 'quick_view_opened':
      return { title: 'Opened a quick view', text: parts(subject, where) };
    case 'brochure_opened':
      return { title: 'Opened the brochure', text: parts(subject, where) };
    case 'calculator_used':
      return {
        title: 'Used the payment plan calculator',
        text: parts(
          subject,
          typeof d.down === 'number' && `${d.down}% down`,
          typeof d.months === 'number' && `${d.months} months`,
          typeof d.currency === 'string' && `in ${d.currency}`,
          where,
        ),
      };
    case 'whatsapp_click':
      return { title: 'Tapped WhatsApp', text: parts(subject, where) };
    case 'phone_click':
      return { title: 'Tapped to call', text: parts(subject, where) };
    default:
      return null;
  }
}

/** The visitors behind a lead: its own, and every visitor whose person this lead is. */
async function visitorIdsOf(db: DbOrTx, leadId: string, visitorId: string | null): Promise<string[]> {
  const rows = await db.select({ id: t.visitors.id }).from(t.visitors).where(eq(t.visitors.leadId, leadId));
  return [...new Set([visitorId, ...rows.map((r) => r.id)].filter((v): v is string => !!v))];
}

export async function webJourney(
  db: DbOrTx,
  lead: { id: string; visitorId: string | null },
  now = new Date(),
): Promise<WebJourney> {
  const visitorIds = await visitorIdsOf(db, lead.id, lead.visitorId);
  const mine = (col: AnyMySqlColumn, vcol: AnyMySqlColumn) =>
    visitorIds.length ? or(eq(col, lead.id), inArray(vcol, visitorIds)) : eq(col, lead.id);
  const [touches, events] = await Promise.all([
    db
      .select({
        id: t.touchpoints.id,
        visitorId: t.touchpoints.visitorId,
        occurredAt: t.touchpoints.occurredAt,
        source: t.touchpoints.source,
        channel: t.touchpoints.channel,
        campaign: t.touchpoints.campaign,
        sourceDetail: t.touchpoints.sourceDetail,
        term: t.touchpoints.term,
        trackedLinkId: t.touchpoints.trackedLinkId,
        landingPage: t.touchpoints.landingPage,
        device: t.touchpoints.device,
      })
      .from(t.touchpoints)
      .where(mine(t.touchpoints.leadId, t.touchpoints.visitorId))
      .orderBy(t.touchpoints.occurredAt, t.touchpoints.id),
    db
      .select()
      .from(t.visitorEvents)
      .where(mine(t.visitorEvents.leadId, t.visitorEvents.visitorId))
      .orderBy(desc(t.visitorEvents.occurredAt), desc(t.visitorEvents.id))
      .limit(WEB_EVENTS_READ),
  ]);
  events.reverse();

  const names: Names = { listings: new Map(), projects: new Map(), articles: new Map() };
  const listingIds = [...new Set(events.map((e) => e.listingId).filter((x): x is string => !!x))];
  const projectIds = [...new Set(events.map((e) => e.projectId).filter((x): x is string => !!x))];
  const articleIds = [...new Set(events.map((e) => e.articleId).filter((x): x is string => !!x))];
  await Promise.all([
    listingIds.length &&
      db
        .select({
          id: t.listings.id,
          title: t.listings.title,
          label: t.listings.projectLabel,
          project: t.projects.name,
        })
        .from(t.listings)
        .innerJoin(t.units, eq(t.units.id, t.listings.unitId))
        .innerJoin(t.projects, eq(t.projects.id, t.units.projectId))
        .where(inArray(t.listings.id, listingIds))
        .then((rows) => rows.forEach((r) => names.listings.set(r.id, r.label ?? `${r.title.en} · ${r.project}`))),
    projectIds.length &&
      db
        .select({ id: t.projects.id, name: t.projects.name })
        .from(t.projects)
        .where(or(inArray(t.projects.id, projectIds), inArray(t.projects.slug, projectIds)))
        .then((rows) => rows.forEach((r) => names.projects.set(r.id, r.name))),
    articleIds.length &&
      db
        .select({ id: t.articles.id, title: t.articles.title })
        .from(t.articles)
        .where(inArray(t.articles.id, articleIds))
        .then((rows) => rows.forEach((r) => names.articles.set(r.id, r.title.en))),
  ]);

  // Each event belongs to the latest visit of its visitor that started at or before it.
  const sessions: Session[] = touches.map((touch) => ({ touch, pages: [], pageViews: 0, lastKey: null }));
  const sessionOf = (e: EventRow) => {
    let found: Session | null = null;
    for (const s of sessions) {
      if (s.touch.visitorId === e.visitorId && s.touch.occurredAt <= e.occurredAt) found = s;
    }
    return found;
  };
  const items: TimelineItem[] = [];
  let pageViews = 0;
  let prev: { key: string; at: number } | null = null;
  for (const e of events) {
    const s = sessionOf(e);
    if (e.type === 'page_view') {
      pageViews += 1;
      if (s) {
        s.pageViews += 1;
        const label = subjectOf(e, names) ?? pageLabel(e.path);
        if (!s.pages.includes(label)) s.pages.push(label);
      }
      continue;
    }
    const k = keyEvent(e, names);
    if (!k) continue;
    if (s && KEY_SHORT[e.type]) s.lastKey = KEY_SHORT[e.type]!;
    // The same step again within two minutes (a filter refined chip by chip, a quick view reopened) is one entry.
    const key = `${e.type}|${k.title}|${k.text}`;
    const at = e.occurredAt.getTime();
    if (
      prev &&
      (prev.key === key || (e.type === 'filter_applied' && prev.key.startsWith('filter_applied|'))) &&
      at - prev.at < 120_000
    ) {
      items.pop();
    }
    prev = { key, at };
    items.push({
      id: `w:${e.id}`,
      title: k.title,
      when: stampText(e.occurredAt, now),
      by: 'Website',
      text: k.text,
      tone: 'g',
      web: true,
      at: e.occurredAt.toISOString(),
    });
  }
  return { sessions, pageViews, items: items.reverse() };
}

/** "29 Oct, 18:52 · Clicked a Facebook ad · diaspora_q4 → Property page · 3 pages: …, … · mobile" */
export function sessionText(s: Session, first: boolean, now = new Date()): string {
  const tp = s.touch;
  const shown = s.pages.slice(0, 5);
  const more = s.pages.length - shown.length;
  const pages = s.pageViews
    ? `${s.pageViews} page${s.pageViews === 1 ? '' : 's'}: ${shown.join(', ')}${more > 0 ? ` +${more} more` : ''}`
    : null;
  return [
    `${dayMonth(tp.occurredAt, now)}, ${hhmm(tp.occurredAt)}`,
    `${arrivalText(tp, first)} → ${pageLabel(tp.landingPage)}`,
    pages,
    tp.device,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** The stored journey of a lead without visitor rows (seeded samples, enquiries sent before the capture loaded). */
export function storedJourneyItem(
  lead: { id: string; createdAt: Date; journey: t.LeadJourney | null },
  now: Date,
): TimelineItem | null {
  const steps = (lead.journey?.events ?? []).filter((e) => e.kind !== 'ok');
  if (!steps.length) return null;
  const at = new Date(lead.createdAt.getTime() - 1);
  return {
    id: `j:${lead.id}`,
    title: 'Website journey before the enquiry',
    when: stampText(at, now),
    by: 'Website',
    text: steps.map((e) => `${e.what} (${e.where})`).join(' → '),
    tone: '',
    web: true,
    at: at.toISOString(),
  };
}
