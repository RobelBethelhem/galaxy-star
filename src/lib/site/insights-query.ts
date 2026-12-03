// The Insights page's URL query (HANDOFF §6: the category, the search, the sort and "Load more" live in the URL). The
// menu's links (`ins|c-press` → /insights?category=press; destinations.ts), the footer's "Press releases" and the page
// itself read and write the same keys with parseInsightsFilters() and insightsFiltersQuery(). Client-safe.
//
// Keys (all optional; the defaults are left out of the URL):
//   category   market | guides | diaspora | news | press (the category tabs; default: all)
//   q          the search text (title, excerpt and category label contain it; case-insensitive)
//   sort       "read": most read first (default: latest first)
//   shown      how many results the grid shows: 9 at first, 6 more per "Load more" (Insights.dc.html `shown`);
//              a new category or search starts again at 9
import { ARTICLE_CATEGORIES, type ArticleCategory } from './articles';

export type InsightsSort = 'new' | 'read';

/** Insights.dc.html's list state (`cat`, `q`, `sort`, `shown`), as the URL carries it. */
export type InsightsFilters = {
  category: 'all' | ArticleCategory;
  q: string;
  sort: InsightsSort;
  shown: number;
};

/** The grid's first page and each "Load more" (Insights.dc.html `shown: 9`, `shown + 6`). */
export const FIRST_PAGE = 9;
export const PAGE_STEP = 6;
/** No URL can ask for more cards than this (the grid has far fewer articles). */
const MAX_SHOWN = 999;

export const DEFAULT_INSIGHTS_FILTERS: InsightsFilters = { category: 'all', q: '', sort: 'new', shown: FIRST_PAGE };

type QueryLike = { get(name: string): string | null };

/** The URL query → the page's state. Unknown or invalid values fall back to the defaults. */
export function parseInsightsFilters(query: QueryLike): InsightsFilters {
  const category = query.get('category');
  const shown = Number(query.get('shown') ?? '');
  return {
    category: ARTICLE_CATEGORIES.includes(category as ArticleCategory) ? (category as ArticleCategory) : 'all',
    q: (query.get('q') ?? '').slice(0, 200),
    sort: query.get('sort') === 'read' ? 'read' : 'new',
    shown: Number.isInteger(shown) && shown > FIRST_PAGE ? Math.min(shown, MAX_SHOWN) : FIRST_PAGE,
  };
}

/** The page's state → its URL query, without "?" ('' for the defaults). The keys are always in the same order. */
export function insightsFiltersQuery(f: InsightsFilters): string {
  const params = new URLSearchParams();
  if (f.category !== 'all') params.set('category', f.category);
  if (f.q) params.set('q', f.q);
  if (f.sort !== 'new') params.set('sort', f.sort);
  if (f.shown > FIRST_PAGE) params.set('shown', String(f.shown));
  return params.toString();
}

/** The Insights list filtered to one category (`ins|c-press` → /insights?category=press). */
export const insightsCategoryHref = (category: ArticleCategory): string => `/insights?category=${category}`;
