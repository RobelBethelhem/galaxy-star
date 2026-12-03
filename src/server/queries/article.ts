// Everything the article page (Insights.dc.html's article reader, `/insights/[slug]`) shows from the database, in one
// cached read per article and locale:
// - the article as the Insights list shows it (category, title, excerpt, day, read time, byline, cover), from
//   getInsightsPage(): only published articles (status `published`, publish_at reached) have a page;
// - its body (`articles.body`: lead, heading, paragraph, quote, list, key figures, image, in-article CTA; the seed
//   stores the CTAs' destination codes as routes), with each image block's photo;
// - press releases: the boilerplate the design appends ("About Galaxy Star", the media contact), from the press
//   room's section (company description, media contact), the founding year (site_settings `about.figures`) and the
//   Projects list's hero figures (projects delivered, homes handed over, all on time);
// - "Keep reading": three other published articles (src/lib/site/article-page.ts relatedArticles()).
// The CRM revalidates `articles` when it publishes or edits an article, `pages` for the press room's section,
// `projects`/`listings` when a project changes and `settings` for the founding year; scheduled articles reaching
// their time and the times read refresh within the hour (revalidate).
import 'server-only';
import { eq, inArray } from 'drizzle-orm';
import { unstable_cache } from 'next/cache';
import { db } from '@/server/db/client';
import { articles, media, siteSettings } from '@/server/db/schema';
import {
  pressBoilerplate,
  relatedArticles,
  type ArticlePageData,
  type PressFacts,
  type ReaderBlock,
} from '@/lib/site/article-page';
import { pickL10n, type Locale } from '@/lib/site/l10n';
import { getInsightsPage, INSIGHTS_REVALIDATE, INSIGHTS_TAGS, type InsightsData } from './insights';
import { getProjectsPage, PROJECTS_TAGS } from './projects';

export const ARTICLE_TAGS = [...new Set([...INSIGHTS_TAGS, ...PROJECTS_TAGS, 'settings'])];

/** The founding year in the About figures (site_settings `about.figures`: `{ values: { founded: 2017 } }`). */
async function foundedYear(): Promise<number | null> {
  const [row] = await db
    .select({ content: siteSettings.content })
    .from(siteSettings)
    .where(eq(siteSettings.key, 'about.figures'));
  const founded = (row?.content as { values?: { founded?: unknown } } | undefined)?.values?.founded;
  const year = typeof founded === 'string' ? Number(founded) : founded;
  return typeof year === 'number' && Number.isInteger(year) && year > 1900 ? year : null;
}

async function pressFacts(insights: InsightsData): Promise<PressFacts> {
  const [{ figures }, founded] = await Promise.all([getProjectsPage(), foundedYear()]);
  return {
    description: insights.boilerplate,
    founded,
    delivered: figures.delivered,
    homesHandedOver: figures.homesHandedOver,
    allOnTime: figures.allOnTime,
    contact: insights.mediaContact,
  };
}

async function loadArticlePage(slug: string, locale: Locale): Promise<ArticlePageData | null> {
  const insights = await getInsightsPage(locale);
  const summary = insights.articles.find((a) => a.slug === slug);
  if (!summary) return null;

  const [row] = await db
    .select({
      body: articles.body,
      seoTitle: articles.seoTitle,
      seoDescription: articles.seoDescription,
    })
    .from(articles)
    .where(eq(articles.id, summary.id));
  if (!row) return null;

  // The Amharic body once the CRM has one, else the English (as pickL10n does for the title).
  const body = (locale === 'am' && row.body.am?.length ? row.body.am : row.body.en) ?? [];
  const imageIds = [...new Set(body.flatMap((b) => (b.type === 'image' ? [b.mediaId] : [])))];
  const photos = imageIds.length
    ? await db
        .select({ id: media.id, url: media.url, width: media.width, height: media.height })
        .from(media)
        .where(inArray(media.id, imageIds))
    : [];
  const photo = new Map(photos.map(({ id, ...p }) => [id, p]));
  const blocks: ReaderBlock[] = body.map((b) =>
    b.type === 'image' ? { type: 'image', caption: b.caption, image: photo.get(b.mediaId) ?? null } : b,
  );
  if (summary.category === 'press') blocks.push(...pressBoilerplate(await pressFacts(insights)));

  return {
    article: {
      ...summary,
      seoTitle: pickL10n(row.seoTitle, locale),
      seoDescription: pickL10n(row.seoDescription, locale),
      publishedTime: new Date(summary.publishedAt).toISOString(),
    },
    blocks,
    related: relatedArticles(insights.articles, summary),
  };
}

/**
 * One published article's page (`slug` as stored), or null. Cached per article and locale until the CRM revalidates
 * one of ARTICLE_TAGS, and for at most an hour (scheduled articles, times read).
 */
export const getArticlePage = unstable_cache(loadArticlePage, ['site-article'], {
  tags: ARTICLE_TAGS,
  revalidate: INSIGHTS_REVALIDATE,
});

/** The slugs of every published article (the page's static params). */
export async function getPublishedArticleSlugs(): Promise<string[]> {
  return (await getInsightsPage('en')).articles.map((a) => a.slug);
}
