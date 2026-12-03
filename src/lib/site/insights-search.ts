// The Insights list's logic (Insights.dc.html renderVals(): `match`, `sorted`, `featA`, `showFeat`, `res`, `cats`,
// `summary`, `subSummary`, `press`, `nDoneText`), pure and client-safe: the server render, the islands and the unit
// tests (tests/unit/insights-search.test.ts) share it.
import { BRIEF_FREQUENCIES, BRIEF_TOPICS } from '@/lib/capture-options';
import { ARTICLE_CATEGORY_LABEL, type ArticleSummary } from './articles';
import type { InsightsFilters, InsightsSort } from './insights-query';

/** The category tabs (Insights.dc.html `CT`): URL value, label, icon path. */
export const INSIGHT_TABS: readonly (readonly [InsightsFilters['category'], string, string])[] = [
  ['all', 'All', 'M3 3h8v8H3zM13 3h8v8h-8zM3 13h8v8H3zM13 13h8v8h-8z'],
  ['market', 'Market reports', 'M4 20V10M10 20V4M16 20v-7M22 20H2'],
  ['guides', 'Buyer guides', 'M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 21a2 2 0 0 1 2-2h13'],
  [
    'diaspora',
    'Diaspora',
    'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z',
  ],
  ['news', 'Project news', 'M4 5h13v14a2 2 0 0 0 2 2H6a2 2 0 0 1-2-2zM17 9h3v10a2 2 0 0 1-2 2M8 9h5M8 13h5M8 17h3'],
  ['press', 'Press releases', 'M3 11v2a1 1 0 0 0 1 1h3l6 4V6L7 10H4a1 1 0 0 0-1 1zM17 8a5 5 0 0 1 0 8'],
];

/** The trimmed, lower-case search text. */
const needle = (f: Pick<InsightsFilters, 'q'>) => f.q.trim().toLowerCase();

/**
 * Insights.dc.html `match`: the category (unless `ignoreCategory`, for the tab counts) and the search text, found in
 * the title, the excerpt or the category label.
 */
export function matchesArticle(
  a: ArticleSummary,
  f: Pick<InsightsFilters, 'category' | 'q'>,
  ignoreCategory = false,
): boolean {
  const q = needle(f);
  return (
    (ignoreCategory || f.category === 'all' || a.category === f.category) &&
    (!q || `${a.title} ${a.excerpt} ${ARTICLE_CATEGORY_LABEL[a.category]}`.toLowerCase().includes(q))
  );
}

const newestFirst = (a: ArticleSummary, b: ArticleSummary) =>
  b.publishedAt - a.publishedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** "Latest first" (publication time) or "Most read" (views; ties: newest first). Returns a new array. */
export function sortArticles(articles: readonly ArticleSummary[], sort: InsightsSort): ArticleSummary[] {
  return articles.slice().sort(sort === 'read' ? (a, b) => b.views - a.views || newestFirst(a, b) : newestFirst);
}

/** The report above the grid: the newest article the CRM flags as featured, else the newest article. */
export function featuredArticle(articles: readonly ArticleSummary[]): ArticleSummary | null {
  const byDate = sortArticles(articles, 'new');
  return byDate.find((a) => a.featured) ?? byDate[0] ?? null;
}

export type InsightsResults = {
  /** The featured report shows (Insights.dc.html `showFeat`: all categories, no search) … */
  showFeatured: boolean;
  featured: ArticleSummary | null;
  /** … and is then left out of the grid (`res`), in the chosen order. */
  results: ArticleSummary[];
};

export function searchInsights(articles: readonly ArticleSummary[], f: InsightsFilters): InsightsResults {
  const featured = featuredArticle(articles);
  const hidden = f.category === 'all' && !needle(f) && featured ? featured.id : null;
  const results = sortArticles(articles, f.sort).filter((a) => matchesArticle(a, f) && a.id !== hidden);
  return { showFeatured: hidden !== null, featured, results };
}

/** A tab's count: the articles of that category matching the search (Insights.dc.html `cats[].n`). */
export function tabCount(
  articles: readonly ArticleSummary[],
  f: Pick<InsightsFilters, 'q'>,
  tab: InsightsFilters['category'],
): number {
  return articles.filter((a) => (tab === 'all' || a.category === tab) && matchesArticle(a, { ...f, category: 'all' }))
    .length;
}

/** The results heading: "Latest", "All articles", "Market reports", with ` · “query”` (Insights.dc.html `summary`). */
export function insightsSummary(f: InsightsFilters, showFeatured: boolean): string {
  const tab = INSIGHT_TABS.find(([key]) => key === f.category) ?? INSIGHT_TABS[0]!;
  const head = f.category === 'all' ? (showFeatured ? 'Latest' : 'All articles') : tab[1];
  const q = f.q.trim();
  return q ? `${head} · “${q}”` : head;
}

/** "12 pieces · newest first", "1 piece · most read first" (Insights.dc.html `subSummary`). */
export function insightsSubSummary(n: number, sort: InsightsSort): string {
  return `${n}${n === 1 ? ' piece' : ' pieces'}${sort === 'read' ? ' · most read first' : ' · newest first'}`;
}

/** The press room's releases, newest first (Insights.dc.html `press`). */
export function pressReleases(articles: readonly ArticleSummary[]): ArticleSummary[] {
  return sortArticles(
    articles.filter((a) => a.category === 'press'),
    'new',
  );
}

export type BriefTopic = keyof typeof BRIEF_TOPICS;
export type BriefFrequency = keyof typeof BRIEF_FREQUENCIES;

/** The topics ticked at first (Insights.dc.html `nTop: { market: true, guides: true }`). */
export const DEFAULT_BRIEF_TOPICS: BriefTopic[] = ['market', 'guides'];

/**
 * The monthly brief's confirmation (Insights.dc.html `nDoneText`): "Your first monthly brief arrives at the start of
 * next month, covering market reports, buyer guides." / "You will get every new article."
 */
export function briefDoneText(frequency: BriefFrequency, topics: readonly BriefTopic[]): string {
  const head =
    frequency === 'every_article'
      ? 'You will get every new article'
      : 'Your first monthly brief arrives at the start of next month';
  const labels = (Object.keys(BRIEF_TOPICS) as BriefTopic[])
    .filter((k) => topics.includes(k))
    .map((k) => BRIEF_TOPICS[k].toLowerCase());
  return `${head}${labels.length ? `, covering ${labels.join(', ')}` : ''}.`;
}
