// The journey summary a lead keeps (leads.journey, CrmLeads "3 visits · 14 pages" and its journey list): visits, page
// views and at most 20 key events, built from the visitor's touchpoints and journey events at submission time.
import 'server-only';
import { and, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import { CHANNEL_LABELS, SOURCE_LABELS } from '@/lib/attribution/vocabulary';
import { stripLocale } from '@/lib/site/l10n';
import * as t from '@/server/db/schema';
import type { Database, Tx } from '@/server/leads/db';

type Db = Database | Tx;
type TouchRow = typeof t.touchpoints.$inferSelect;
type EventRow = typeof t.visitorEvents.$inferSelect;

export const JOURNEY_MAX = 20;
/** Events read for the summary (the most recent ones). */
const EVENTS_READ = 200;

/** The page a path is ("Home", "Properties", "Project page"…), as the CrmLeads journey names places. */
export function pageLabel(path: string | null | undefined): string {
  const p = stripLocale((path ?? '/').replace(/[?#].*$/, '')).replace(/\/$/, '') || '/';
  if (p === '/') return 'Home';
  const [, first, rest] = /^\/([^/]+)(\/.+)?$/.exec(p) ?? [];
  const base: Record<string, [string, string]> = {
    properties: ['Properties', 'Property page'],
    projects: ['Projects', 'Project page'],
    insights: ['Insights', 'Insights'],
    diaspora: ['Diaspora', 'Diaspora'],
    about: ['About', 'About'],
  };
  const hit = first ? base[first] : undefined;
  return hit ? hit[rest ? 1 : 0] : p.slice(0, 60);
}

/** How a session started, in words ("Clicked an Instagram ad", "Scanned a QR code · Billboard"). */
export function arrivalText(
  tp: Pick<TouchRow, 'source' | 'channel' | 'campaign' | 'sourceDetail' | 'term' | 'trackedLinkId'>,
  firstVisit: boolean,
): string {
  const name =
    tp.source === 'other' || tp.source === 'referral'
      ? (tp.sourceDetail ?? SOURCE_LABELS[tp.source])
      : SOURCE_LABELS[tp.source];
  const article = /^[aeiou]/i.test(name) ? 'an' : 'a';
  let text: string;
  switch (tp.channel) {
    case 'direct':
      text = firstVisit ? 'Came to the website directly' : 'Came back directly';
      break;
    case 'paid_social':
      text = `Clicked ${article} ${name} ad`;
      break;
    case 'paid_search':
      text = tp.term
        ? `Searched “${tp.term}” and clicked ${article} ${name} ad`
        : `Clicked ${article} ${name} search ad`;
      break;
    case 'organic_search':
      text = tp.term ? `Searched “${tp.term}” on ${name}` : `Found us on ${name}`;
      break;
    case 'organic_social':
      text = `Opened ${article} ${name} link`;
      break;
    case 'messaging':
      text = `Opened a link shared on ${name}`;
      break;
    case 'email':
      text = 'Opened an email';
      break;
    case 'sms':
      text = 'Opened a text message';
      break;
    case 'offline':
      text = tp.trackedLinkId ? 'Scanned a QR code' : `Came from ${name} (offline)`;
      break;
    case 'ai_referral':
      text = `Followed a link from ${name}`;
      break;
    case 'referral':
      text = `Followed a link on ${name}`;
      break;
    case 'lead_ads':
      text = `Sent ${article} ${name} lead form`;
      break;
    default:
      text = `Arrived from ${name} (${CHANNEL_LABELS[tp.channel]})`;
  }
  const placement = tp.trackedLinkId && tp.sourceDetail ? ` · ${tp.sourceDetail}` : '';
  return `${text}${placement}${tp.campaign ? ` · ${tp.campaign}` : ''}`;
}

/** "type=villa&area=cmc&beds=3" → "type villa · area cmc · beds 3". */
function querySummary(q: string): string {
  return [...new URLSearchParams(q)]
    .filter(([k, v]) => v && k !== 'view' && k !== 'shown')
    .map(([k, v]) => `${k} ${v}`)
    .join(' · ')
    .slice(0, 160);
}

type Names = { projects: Map<string, string>; articles: Map<string, string> };

function eventText(e: EventRow, names: Names): { what: string; kind: string } | null {
  const d = (e.data ?? {}) as Record<string, unknown>;
  const project = e.projectId ? (names.projects.get(e.projectId) ?? e.projectId) : null;
  const subject = e.listingId ?? project;
  switch (e.type) {
    case 'page_view':
      if (e.listingId) return { what: `Viewed ${e.listingId}`, kind: 'f' };
      if (project) return { what: `Opened ${project}`, kind: 'f' };
      if (e.articleId) return { what: `Read “${names.articles.get(e.articleId) ?? e.articleId}”`, kind: 'f' };
      return { what: `Browsed ${pageLabel(e.path)}`, kind: 'f' };
    case 'filter_applied': {
      const summary = typeof d.summary === 'string' && d.summary ? d.summary : querySummary(String(d.q ?? ''));
      return { what: `Filtered ${pageLabel(e.path)}${summary ? `: ${summary}` : ''}`, kind: 'f' };
    }
    case 'home_saved':
      return { what: `Saved ${e.listingId ?? 'a home'}`, kind: 's' };
    case 'project_saved':
      return { what: `Saved ${project ?? 'a project'}`, kind: 's' };
    case 'home_compared':
      return { what: `Added ${e.listingId ?? 'a home'} to compare`, kind: 'c' };
    case 'project_compared':
      return { what: `Added ${project ?? 'a project'} to compare`, kind: 'c' };
    case 'compare_opened': {
      const n = Number(d.count) || 0;
      return {
        what: n
          ? `Compared ${n} ${e.path.includes('projects') ? 'projects' : 'homes'} side by side`
          : 'Opened the comparison',
        kind: 'c',
      };
    }
    case 'quick_view_opened':
      return { what: `Opened ${e.listingId ?? 'a home'} in quick view`, kind: 's' };
    case 'brochure_opened':
      return { what: `Opened the brochure${subject ? ` of ${subject}` : ''}`, kind: 's' };
    case 'calculator_used':
      return { what: `Used the payment-plan calculator${subject ? ` (${subject})` : ''}`, kind: 's' };
    case 'whatsapp_click':
      return { what: 'Clicked WhatsApp', kind: 's' };
    case 'phone_click':
      return { what: 'Clicked to call', kind: 's' };
    default:
      return null;
  }
}

export type JourneyInput = {
  visitorId: string;
  touchpoints: TouchRow[];
  now: Date;
  /** The form just sent: "Request info", on this page. */
  submitted: { label: string; page: string | null };
};

export async function buildJourney(db: Db, input: JourneyInput): Promise<t.LeadJourney> {
  const { visitorId, touchpoints, now } = input;
  const [counted] = await db
    .select({ n: sql<number>`count(*)` })
    .from(t.visitorEvents)
    .where(
      and(
        eq(t.visitorEvents.visitorId, visitorId),
        eq(t.visitorEvents.type, 'page_view'),
        lte(t.visitorEvents.occurredAt, now),
      ),
    );
  const events = (
    await db
      .select()
      .from(t.visitorEvents)
      .where(and(eq(t.visitorEvents.visitorId, visitorId), lte(t.visitorEvents.occurredAt, now)))
      .orderBy(desc(t.visitorEvents.occurredAt), desc(t.visitorEvents.id))
      .limit(EVENTS_READ)
  ).reverse();

  const projectIds = [...new Set(events.map((e) => e.projectId).filter((x): x is string => !!x))];
  const articleIds = [...new Set(events.map((e) => e.articleId).filter((x): x is string => !!x))];
  const names: Names = { projects: new Map(), articles: new Map() };
  if (projectIds.length) {
    for (const p of await db
      .select({ id: t.projects.id, name: t.projects.name })
      .from(t.projects)
      .where(inArray(t.projects.id, projectIds))) {
      names.projects.set(p.id, p.name);
    }
  }
  if (articleIds.length) {
    for (const a of await db
      .select({ id: t.articles.id, title: t.articles.title })
      .from(t.articles)
      .where(inArray(t.articles.id, articleIds))) {
      names.articles.set(a.id, a.title.en);
    }
  }

  // Touchpoints and events in time order; a touchpoint opens a session.
  type Item = { at: Date; tp?: TouchRow; ev?: EventRow };
  const items = [
    ...touchpoints.map((tp): Item => ({ at: tp.occurredAt, tp })),
    ...events.map((ev): Item => ({ at: ev.occurredAt, ev })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime() || (a.tp ? -1 : 0) - (b.tp ? -1 : 0));

  const out: t.JourneyEvent[] = [];
  let landing = '';
  let browsed = new Set<string>();
  let visits = 0;
  for (const item of items) {
    if (item.tp) {
      landing = pageLabel(item.tp.landingPage);
      browsed = new Set([landing]);
      out.push({ what: arrivalText(item.tp, visits === 0), where: landing, kind: 'in', at: item.at.toISOString() });
      visits += 1;
      continue;
    }
    const ev = item.ev!;
    const isPlainView = ev.type === 'page_view' && !ev.listingId && !ev.projectId && !ev.articleId;
    if (isPlainView) {
      // Other pages: the first view of each per visit, not the page the visit landed on (nor before it began).
      const label = pageLabel(ev.path);
      if (!landing || browsed.has(label)) continue;
      browsed.add(label);
    }
    const text = eventText(ev, names);
    if (!text) continue;
    const where = ev.type === 'quick_view_opened' ? 'Quick view' : pageLabel(ev.path);
    const step = { ...text, where, at: item.at.toISOString() };
    const prev = out.at(-1);
    if (prev && prev.what === text.what && prev.where === where) continue;
    // Filters refined within two minutes (typing, one chip after another) are one step: the last one.
    if (
      prev &&
      ev.type === 'filter_applied' &&
      prev.what.startsWith(`Filtered ${where}`) &&
      item.at.getTime() - Date.parse(prev.at!) < 120_000
    ) {
      out[out.length - 1] = step;
      continue;
    }
    out.push(step);
  }
  const done: t.JourneyEvent = {
    what: `Submitted “${input.submitted.label}”`,
    where: pageLabel(input.submitted.page),
    kind: 'ok',
    at: now.toISOString(),
  };
  // At most 20: how it started, the latest steps, and the enquiry.
  const steps = out.length > JOURNEY_MAX - 1 ? [out[0]!, ...out.slice(-(JOURNEY_MAX - 2))] : out;
  return { visits: touchpoints.length, pages: Number(counted?.n ?? 0), events: [...steps, done] };
}
