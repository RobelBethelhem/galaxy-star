// Stores what the browser sent about a visit (POST /api/t, and the `visitor` part of a form): the visitor, one
// classified touchpoint per session start, and the journey events with their daily totals (content_stats_daily).
// Idempotent for touchpoints (a session is stored once), so the beacon and the form may both carry the same one.
// No IP address is stored (docs/lead-attribution.md §8).
import 'server-only';
import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { campaignKey, classify, signalsFromUrl, type TrackedLink } from '@/lib/attribution/classify';
import type { VisitorEventType } from '@/lib/attribution/events';
import { stripLocale } from '@/lib/site/l10n';
import * as t from '@/server/db/schema';
import type { Database, Tx } from '@/server/leads/db';
import { deviceOf } from './device';
import type { Touch, Visit, VisitEvent } from './payload';

type Db = Database | Tx;

export type RecordMeta = {
  userAgent: string | null;
  now: Date;
  /** This site's hosts: a referrer from one of them is not a source. */
  siteHosts?: readonly string[];
};

const DAY = 86_400_000;
/** Times from the browser's clock are kept, but never in the future and never older than the retention period. */
const OLDEST_MS = 400 * DAY;
export const clampTime = (at: number, now: Date): Date =>
  new Date(Math.min(Math.max(at, now.getTime() - OLDEST_MS), now.getTime()));
/** Addis Ababa calendar day (UTC+3 all year). */
export const addisDay = (d: Date) => new Date(d.getTime() + 3 * 3_600_000).toISOString().slice(0, 10);

/** Tracked-link codes: lower case letters, digits, "-" and "_". */
export const LINK_CODE = /^[a-z0-9][a-z0-9_-]{0,47}$/;
export const normalizeLinkCode = (code: string): string | null => {
  const c = code.trim().toLowerCase();
  return LINK_CODE.test(c) ? c : null;
};

export type StoredLink = TrackedLink & { id: number; code: string };

/** Tracked links by code, with their campaign's utm_campaign. */
export async function linksByCode(db: Db, codes: string[]): Promise<Map<string, StoredLink>> {
  const wanted = [...new Set(codes.map(normalizeLinkCode).filter((c): c is string => c !== null))];
  if (!wanted.length) return new Map();
  const rows = await db
    .select({
      id: t.campaignLinks.id,
      code: t.campaignLinks.code,
      source: t.campaignLinks.utmSource,
      medium: t.campaignLinks.utmMedium,
      content: t.campaignLinks.utmContent,
      placement: t.campaignLinks.placement,
      campaign: t.campaigns.utmCampaign,
    })
    .from(t.campaignLinks)
    .leftJoin(t.campaigns, eq(t.campaigns.id, t.campaignLinks.campaignId))
    .where(inArray(t.campaignLinks.code, wanted));
  return new Map(rows.map((r) => [r.code, r]));
}

/** The campaign registry by match key, so "Sky Living Q4" in a hand-typed UTM tag becomes "sky_living_q4". */
async function campaignRegistry(db: Db): Promise<Map<string, string>> {
  const rows = await db.select({ utm: t.campaigns.utmCampaign }).from(t.campaigns);
  return new Map(rows.map((r) => [campaignKey(r.utm), r.utm]));
}

/** Classifies one session start (shared by the beacon and the lead intake). */
export function classifyTouch(
  touch: Pick<Touch, 'lp' | 'ref'>,
  link: TrackedLink | null,
  meta: Pick<RecordMeta, 'userAgent' | 'siteHosts'>,
) {
  return classify({
    ...signalsFromUrl(touch.lp),
    link,
    referrer: touch.ref ?? null,
    userAgent: meta.userAgent,
    siteHosts: meta.siteHosts,
  });
}

export type RecordedVisit = {
  visitorId: string;
  /** Session ID → touchpoint ID, for the touchpoints in the request (new or already stored). */
  touchpoints: Map<string, number>;
};

export async function recordVisit(db: Db, visit: Visit, meta: RecordMeta): Promise<RecordedVisit> {
  const { now } = meta;
  const touches = visit.tp ?? [];
  const events = visit.ev ?? [];
  const times = [...touches.map((x) => x.at), ...events.map((e) => e.at)].map((at) => clampTime(at, now).getTime());
  const firstSeen = new Date(Math.min(now.getTime(), ...times));

  await db
    .insert(t.visitors)
    .values({ id: visit.v, firstSeenAt: firstSeen, lastSeenAt: now })
    .onDuplicateKeyUpdate({
      set: {
        firstSeenAt: sql`least(${t.visitors.firstSeenAt}, ${firstSeen})`,
        lastSeenAt: sql`greatest(${t.visitors.lastSeenAt}, ${now})`,
      },
    });

  const touchpoints = new Map<string, number>();
  if (touches.length) {
    const links = await linksByCode(
      db,
      touches.flatMap((x) => (x.go ? [x.go] : [])),
    );
    const registry = await campaignRegistry(db);
    const device = deviceOf(meta.userAgent);
    const rows = touches.map((x) => {
      const link = x.go ? (links.get(x.go.trim().toLowerCase()) ?? null) : null;
      const c = classifyTouch(x, link, meta);
      const campaign = c.campaign ? (registry.get(campaignKey(c.campaign)) ?? c.campaign) : null;
      return {
        visitorId: visit.v,
        sessionId: x.s,
        occurredAt: clampTime(x.at, now),
        source: c.source,
        channel: c.channel,
        campaign,
        content: c.content,
        term: c.term,
        sourceDetail: c.sourceDetail,
        mediumRaw: c.medium,
        utmRaw: c.utm,
        clickIdType: c.clickIdType,
        clickId: c.clickId,
        referrerHost: c.referrerHost,
        inApp: c.inApp,
        landingPage: x.lp,
        device,
        trackedLinkId: c.trackedLinkId,
        classifierVersion: c.version,
        createdAt: now,
      } satisfies typeof t.touchpoints.$inferInsert;
    });
    // A session is stored once: the first report wins (the beacon usually, else the form).
    await db
      .insert(t.touchpoints)
      .values(rows)
      .onDuplicateKeyUpdate({ set: { sessionId: sql`${t.touchpoints.sessionId}` } });
    const stored = await db
      .select({ id: t.touchpoints.id, sessionId: t.touchpoints.sessionId })
      .from(t.touchpoints)
      .where(
        and(
          eq(t.touchpoints.visitorId, visit.v),
          inArray(
            t.touchpoints.sessionId,
            touches.map((x) => x.s),
          ),
        ),
      );
    for (const r of stored) touchpoints.set(r.sessionId, r.id);
  }

  if (events.length) await recordEvents(db, visit.v, events, now);
  return { visitorId: visit.v, touchpoints };
}

// ── Journey events ──────────────────────────────────────────────────────────────────────────────────────────────
/** The listing, project or article a page is about: /properties/GS-P-0142, /projects/<slug>, /insights/<slug>. */
export function entityOfPath(path: string): { listing?: string; project?: string; article?: string } {
  const p = stripLocale(path.replace(/[?#].*$/, ''));
  const m = /^\/(properties|projects|insights)\/([^/]+)\/?$/.exec(p);
  if (!m) return {};
  const id = decodeURIComponent(m[2]!).slice(0, 160);
  if (m[1] === 'properties') return { listing: id.toUpperCase() };
  if (m[1] === 'projects') return { project: id };
  return { article: id };
}

type StatColumn = 'views' | 'saves' | 'compares' | 'ctaClicks';
/** Which daily total an event adds to (content_stats_daily). */
const STAT_OF: Partial<Record<VisitorEventType, StatColumn>> = {
  page_view: 'views',
  quick_view_opened: 'views',
  home_saved: 'saves',
  project_saved: 'saves',
  home_compared: 'compares',
  project_compared: 'compares',
  brochure_opened: 'ctaClicks',
  calculator_used: 'ctaClicks',
  whatsapp_click: 'ctaClicks',
  phone_click: 'ctaClicks',
};
/** Events about the page they happen on when they don't name an entity (a WhatsApp click on a property page). */
const PAGE_SCOPED = new Set<VisitorEventType>([
  'page_view',
  'brochure_opened',
  'calculator_used',
  'whatsapp_click',
  'phone_click',
]);

async function recordEvents(db: Db, visitorId: string, events: VisitEvent[], now: Date) {
  const wanted = events.map((e) => {
    const fromPath = PAGE_SCOPED.has(e.t) ? entityOfPath(e.p) : {};
    return {
      listing: e.l?.trim().toUpperCase() || fromPath.listing,
      project: e.pr?.trim() || fromPath.project,
      article: fromPath.article,
    };
  });
  const uniq = (xs: (string | undefined)[]) => [...new Set(xs.filter((x): x is string => !!x))];
  const listingIds = uniq(wanted.map((w) => w.listing));
  const projectKeys = uniq(wanted.map((w) => w.project));
  const articleKeys = uniq(wanted.map((w) => w.article));
  const listings = new Map<string, string>();
  if (listingIds.length) {
    for (const r of await db.select({ id: t.listings.id }).from(t.listings).where(inArray(t.listings.id, listingIds))) {
      listings.set(r.id.toUpperCase(), r.id);
    }
  }
  const projects = new Map<string, string>();
  if (projectKeys.length) {
    for (const r of await db
      .select({ id: t.projects.id, slug: t.projects.slug })
      .from(t.projects)
      .where(or(inArray(t.projects.id, projectKeys), inArray(t.projects.slug, projectKeys)))) {
      projects.set(r.id, r.id);
      projects.set(r.slug, r.id);
    }
  }
  const articles = new Map<string, string>();
  if (articleKeys.length) {
    for (const r of await db
      .select({ id: t.articles.id, slug: t.articles.slug })
      .from(t.articles)
      .where(or(inArray(t.articles.slug, articleKeys), inArray(t.articles.id, articleKeys)))) {
      articles.set(r.slug, r.id);
      articles.set(r.id, r.id);
    }
  }

  const rows = events.map((e, i) => {
    const w = wanted[i]!;
    return {
      visitorId,
      occurredAt: clampTime(e.at, now),
      type: e.t,
      path: e.p,
      listingId: (w.listing && listings.get(w.listing)) || null,
      projectId: (w.project && projects.get(w.project)) || null,
      articleId: (w.article && articles.get(w.article)) || null,
      data: e.d && Object.keys(e.d).length ? e.d : null,
    } satisfies typeof t.visitorEvents.$inferInsert;
  });
  await db.insert(t.visitorEvents).values(rows);

  // Daily totals per listing, project and article (kept after the raw events are deleted).
  const totals = new Map<
    string,
    { entityType: 'listing' | 'project' | 'article'; entityId: string; day: string } & Record<StatColumn, number>
  >();
  for (const r of rows) {
    const column = STAT_OF[r.type];
    if (!column) continue;
    const [entityType, entityId] = r.listingId
      ? (['listing', r.listingId] as const)
      : r.projectId
        ? (['project', r.projectId] as const)
        : r.articleId
          ? (['article', r.articleId] as const)
          : [null, null];
    if (!entityType) continue;
    const day = addisDay(r.occurredAt);
    const key = `${entityType}|${entityId}|${day}`;
    const row = totals.get(key) ?? { entityType, entityId, day, views: 0, saves: 0, compares: 0, ctaClicks: 0 };
    row[column] += 1;
    totals.set(key, row);
  }
  for (const row of totals.values()) {
    await db
      .insert(t.contentStatsDaily)
      .values(row)
      .onDuplicateKeyUpdate({
        set: {
          views: sql`${t.contentStatsDaily.views} + ${row.views}`,
          saves: sql`${t.contentStatsDaily.saves} + ${row.saves}`,
          compares: sql`${t.contentStatsDaily.compares} + ${row.compares}`,
          ctaClicks: sql`${t.contentStatsDaily.ctaClicks} + ${row.ctaClicks}`,
        },
      });
  }
}
