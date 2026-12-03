// Everything the Insights list (Insights.dc.html) shows from the database, in one cached read per locale:
// - the published articles (status `published` and publish_at reached), as ArticleSummary: category, title, excerpt,
//   publication day (Addis Ababa), read time, byline, cover photo and its position, the CRM's "Featured" flag, and the
//   times read (views in content_stats_daily, all days: "Most read"). The page derives the featured report, the grid,
//   the tab counts and the press room from them (src/lib/site/insights-search.ts).
// - its page sections (page_sections, page `insights`): the hero photo and the press room's media contact
//   (scripts/seed-mappings.ts INSIGHTS_SECTIONS), and the press releases' company description (`boilerplate`).
// The article reader (/insights/[slug], src/server/queries/article.ts) reuses these articles for its "Keep reading",
// and the media contact and company description for press releases' boilerplate. The CRM revalidates `articles` when
// it publishes, unpublishes or edits an article, and `pages` for the sections; views and scheduled articles reaching
// their time refresh within the hour (revalidate).
import 'server-only';
import { and, asc, desc, eq, isNotNull, lte, sql } from 'drizzle-orm';
import { unstable_cache } from 'next/cache';
import { db } from '@/server/db/client';
import { articles, contentStatsDaily, media, pageSections, type L10n } from '@/server/db/schema';
import { addisDay, type ArticleSummary } from '@/lib/site/articles';
import { pickL10n, type Locale } from '@/lib/site/l10n';
import type { MediaRef } from './menu';

export const ARTICLES_TAG = 'articles';
export const INSIGHTS_TAGS = [ARTICLES_TAG, 'pages'];
/** Seconds: views and scheduled publication times change without a CRM publish. */
export const INSIGHTS_REVALIDATE = 3600;

/** The press room's "Media contact" (placeholders until the client supplies them). */
export type MediaContact = { name: string; role: string; email: string; phone: string };

export type InsightsData = {
  /** The search hero's photo (decorative: alt ""). */
  hero: MediaRef | null;
  /** Every published article, newest first. */
  articles: ArticleSummary[];
  mediaContact: MediaContact;
  /** The first sentence of press releases' "About Galaxy Star" (the article reader), '' when the CRM left it empty. */
  boilerplate: string;
};

type Content = Record<string, unknown>;
const isObject = (v: unknown): v is Content => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const l10n = (v: unknown): L10n | null => (isObject(v) && typeof v.en === 'string' ? (v as L10n) : null);

/** The design's media contact, as placeholders (Insights.dc.html `#press`), for fields the CRM left empty. */
const MEDIA_CONTACT_FALLBACK: MediaContact = {
  name: '[Name]',
  role: 'Communications',
  email: '[press@email-address]',
  phone: '+251 [00 000 0000]',
};

/** Published articles as lists show them, newest first (uncached: wrap it, or call it inside a cached loader). */
export async function loadArticleSummaries(locale: Locale): Promise<ArticleSummary[]> {
  const now = new Date();
  const [rows, viewRows] = await Promise.all([
    db
      .select({
        id: articles.id,
        slug: articles.slug,
        category: articles.category,
        title: articles.title,
        excerpt: articles.excerpt,
        publishAt: articles.publishAt,
        readMinutes: articles.readMinutes,
        author: articles.author,
        featured: articles.featured,
        coverObjectPosition: articles.coverObjectPosition,
        cover: { url: media.url, width: media.width, height: media.height },
      })
      .from(articles)
      .leftJoin(media, eq(media.id, articles.coverMediaId))
      .where(and(eq(articles.status, 'published'), isNotNull(articles.publishAt), lte(articles.publishAt, now)))
      .orderBy(desc(articles.publishAt), asc(articles.id)),
    db
      .select({ id: contentStatsDaily.entityId, views: sql<string>`sum(${contentStatsDaily.views})` })
      .from(contentStatsDaily)
      .where(eq(contentStatsDaily.entityType, 'article'))
      .groupBy(contentStatsDaily.entityId),
  ]);
  const views = new Map(viewRows.map((v) => [v.id, Number(v.views) || 0]));
  return rows.map((a) => ({
    id: a.id,
    slug: a.slug,
    category: a.category,
    title: pickL10n(a.title, locale),
    excerpt: pickL10n(a.excerpt, locale),
    date: addisDay(a.publishAt!),
    publishedAt: a.publishAt!.getTime(),
    readMinutes: a.readMinutes,
    author: a.author ?? '',
    views: views.get(a.id) ?? 0,
    featured: a.featured,
    image: a.cover?.url ? a.cover : null,
    objectPosition: a.coverObjectPosition,
  }));
}

/** The `insights` page sections: the hero photo, the media contact and the press boilerplate. */
async function loadInsightsSections(
  locale: Locale,
): Promise<Pick<InsightsData, 'hero' | 'mediaContact' | 'boilerplate'>> {
  const rows = await db
    .select({ key: pageSections.key, content: pageSections.content })
    .from(pageSections)
    .where(and(eq(pageSections.pageKey, 'insights'), eq(pageSections.visible, true)));
  const section = new Map(rows.map((s) => [s.key, isObject(s.content) ? s.content : {}]));
  const s = (key: string): Content => section.get(key) ?? {};

  const heroId = str(s('hero').image);
  const [hero] = heroId
    ? await db
        .select({ url: media.url, width: media.width, height: media.height })
        .from(media)
        .where(eq(media.id, heroId))
    : [];
  const contact = isObject(s('press').mediaContact) ? (s('press').mediaContact as Content) : {};
  return {
    hero: hero ?? null,
    mediaContact: {
      name: str(contact.name) ?? MEDIA_CONTACT_FALLBACK.name,
      role: pickL10n(l10n(contact.role), locale) || MEDIA_CONTACT_FALLBACK.role,
      email: str(contact.email) ?? MEDIA_CONTACT_FALLBACK.email,
      phone: str(contact.phone) ?? MEDIA_CONTACT_FALLBACK.phone,
    },
    boilerplate: pickL10n(l10n(s('press').boilerplate), locale),
  };
}

async function loadInsights(locale: Locale): Promise<InsightsData> {
  const [list, sections] = await Promise.all([loadArticleSummaries(locale), loadInsightsSections(locale)]);
  return { ...sections, articles: list };
}

/** The Insights list's data in `locale`, cached across requests until the CRM revalidates `articles` or `pages`. */
export const getInsightsPage = unstable_cache(loadInsights, ['site-insights'], {
  tags: INSIGHTS_TAGS,
  revalidate: INSIGHTS_REVALIDATE,
});
