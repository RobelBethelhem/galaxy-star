// The Insights list logic (src/lib/site/insights-search.ts, insights-query.ts, articles.ts) reproduces
// Insights.dc.html's renderVals() on the design's own 13 published articles (data/articles.json, the records the seed
// stores, with the bylines and the featured flag it adds): the featured report, matching, the tab counts, both orders,
// "Load more", the headings, the press room, the monthly brief's confirmation, and the URL ⇄ state round trip
// (including the menu's and the footer's links).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ARTICLE_AUTHORS, FEATURED_ARTICLES } from '../../scripts/seed-mappings';
import { destinationToHref } from '@/lib/destinations';
import {
  addisDay,
  articleCtaText,
  articleDateParts,
  articleDateText,
  readTimeText,
  type ArticleCategory,
  type ArticleSummary,
} from '@/lib/site/articles';
import {
  DEFAULT_INSIGHTS_FILTERS,
  insightsCategoryHref,
  insightsFiltersQuery,
  parseInsightsFilters,
  type InsightsFilters,
} from '@/lib/site/insights-query';
import {
  briefDoneText,
  featuredArticle,
  INSIGHT_TABS,
  insightsSubSummary,
  insightsSummary,
  pressReleases,
  searchInsights,
  sortArticles,
  tabCount,
} from '@/lib/site/insights-search';

type JArticle = {
  id: string;
  category: ArticleCategory;
  date: string;
  readMinutes: number;
  views: number;
  title: string;
  excerpt: string;
  coverObjectPosition: string;
};
const json = JSON.parse(
  readFileSync(join(process.cwd(), 'docs', 'design-handoff', 'data', 'articles.json'), 'utf8'),
) as { articles: JArticle[] };

/** The design's articles as the server query returns them (scripts/seed.ts: published at 09:00 Addis Ababa time). */
const ARTICLES: ArticleSummary[] = json.articles.map((a) => ({
  id: a.id,
  slug: a.id,
  category: a.category,
  title: a.title,
  excerpt: a.excerpt,
  date: a.date,
  publishedAt: Date.parse(`${a.date}T06:00:00Z`),
  readMinutes: a.readMinutes,
  author: ARTICLE_AUTHORS[a.category],
  views: a.views,
  featured: FEATURED_ARTICLES.includes(a.id),
  image: null,
  objectPosition: a.coverObjectPosition,
}));

const filters = (patch: Partial<InsightsFilters>): InsightsFilters => ({ ...DEFAULT_INSIGHTS_FILTERS, ...patch });
const ids = (patch: Partial<InsightsFilters>) => searchInsights(ARTICLES, filters(patch)).results.map((a) => a.id);
const counts = (q: string) => INSIGHT_TABS.map(([key]) => tabCount(ARTICLES, { q }, key));

describe('Insights list', () => {
  it('features the Q3 market review above the 12 others, newest first', () => {
    const view = searchInsights(ARTICLES, DEFAULT_INSIGHTS_FILTERS);
    expect(view.showFeatured).toBe(true);
    expect(view.featured?.id).toBe('a01');
    expect(view.results.map((a) => a.id)).toEqual([
      'p01',
      'g01',
      'd01',
      'n01',
      'g02',
      'm02',
      'd02',
      'p02',
      'g03',
      'n03',
      'n02',
      'p03',
    ]);
    expect(insightsSummary(DEFAULT_INSIGHTS_FILTERS, true)).toBe('Latest');
    expect(insightsSubSummary(12, 'new')).toBe('12 pieces · newest first');
  });

  it('orders by times read with "Most read" (the featured report stays above)', () => {
    expect(ids({ sort: 'read' })).toEqual([
      'g02',
      'm02',
      'd01',
      'g01',
      'g03',
      'd02',
      'p01',
      'n03',
      'p03',
      'p02',
      'n01',
      'n02',
    ]);
    expect(insightsSubSummary(12, 'read')).toBe('12 pieces · most read first');
    // Ties: newest first.
    const twins = [
      { ...ARTICLES[2]!, views: 100 },
      { ...ARTICLES[0]!, views: 100 },
    ];
    expect(sortArticles(twins, 'read').map((a) => a.id)).toEqual(['a01', 'g01']);
  });

  it('filters by category: no featured report, the tab label as heading', () => {
    expect(ids({ category: 'press' })).toEqual(['p01', 'p02', 'p03']);
    expect(ids({ category: 'market' })).toEqual(['a01', 'm02']);
    expect(ids({ category: 'guides' })).toEqual(['g01', 'g02', 'g03']);
    expect(ids({ category: 'diaspora' })).toEqual(['d01', 'd02']);
    expect(ids({ category: 'news' })).toEqual(['n01', 'n03', 'n02']);
    const press = filters({ category: 'press' });
    expect(searchInsights(ARTICLES, press).showFeatured).toBe(false);
    expect(insightsSummary(press, false)).toBe('Press releases');
    expect(insightsSubSummary(3, 'new')).toBe('3 pieces · newest first');
  });

  it('searches titles, excerpts and category labels; the tabs count the matches', () => {
    expect(counts('')).toEqual([13, 2, 3, 2, 3, 3]);
    const q = filters({ q: '  Diaspora ' });
    expect(ids({ q: '  Diaspora ' })).toEqual(['d01', 'd02']);
    expect(searchInsights(ARTICLES, q).showFeatured).toBe(false);
    expect(insightsSummary(q, false)).toBe('All articles · “Diaspora”');
    expect(counts('diaspora')).toEqual([2, 0, 0, 2, 0, 0]);
    // "Press release" is a category label: every release matches it.
    expect(ids({ q: 'press release' })).toEqual(['p01', 'p02', 'p03']);
    expect(ids({ q: 'payment plan' })).toEqual(['g03']);
    expect(insightsSummary(filters({ category: 'guides', q: 'title' }), false)).toBe('Buyer guides · “title”');
    expect(ids({ q: 'mortgage' })).toEqual([]);
    expect(counts('mortgage')).toEqual([0, 0, 0, 0, 0, 0]);
    expect(insightsSubSummary(1, 'new')).toBe('1 piece · newest first');
  });

  it('features the newest flagged article, else the newest', () => {
    expect(featuredArticle(ARTICLES)?.id).toBe('a01');
    const g02 = ARTICLES.map((a) => ({ ...a, featured: a.id === 'g02' }));
    expect(featuredArticle(g02)?.id).toBe('g02');
    expect(searchInsights(g02, DEFAULT_INSIGHTS_FILTERS).results.map((a) => a.id)).not.toContain('g02');
    expect(featuredArticle(ARTICLES.map((a) => ({ ...a, featured: false })))?.id).toBe('a01');
    expect(featuredArticle([])).toBeNull();
    expect(searchInsights([], DEFAULT_INSIGHTS_FILTERS)).toEqual({ showFeatured: false, featured: null, results: [] });
  });

  it('lists the press releases newest first with the date tile', () => {
    expect(pressReleases(ARTICLES).map((a) => a.id)).toEqual(['p01', 'p02', 'p03']);
    expect(articleDateParts('2025-03-12')).toEqual({ day: 12, month: 'Mar', year: 2025 });
  });

  it('words dates, read times and links as the design', () => {
    expect(articleDateText('2026-09-23')).toBe('23 Sep 2026');
    expect(articleDateText('2026-10-02')).toBe('2 Oct 2026');
    expect(readTimeText(7)).toBe('7 min read');
    expect(readTimeText(null)).toBe('');
    expect(articleCtaText('press')).toBe('Read release');
    expect(articleCtaText('guides')).toBe('Read article');
    // The publication day is Addis Ababa's (UTC+3).
    expect(addisDay(new Date('2026-10-28T06:00:00Z'))).toBe('2026-10-28');
    expect(addisDay(new Date('2026-10-28T21:30:00Z'))).toBe('2026-10-29');
  });

  it('words the monthly brief confirmation (nDoneText)', () => {
    expect(briefDoneText('monthly', ['market', 'guides'])).toBe(
      'Your first monthly brief arrives at the start of next month, covering market reports, buyer guides.',
    );
    expect(briefDoneText('every_article', ['press', 'diaspora', 'market'])).toBe(
      'You will get every new article, covering market reports, diaspora, press releases.',
    );
    expect(briefDoneText('monthly', [])).toBe('Your first monthly brief arrives at the start of next month.');
  });
});

describe('Insights URL', () => {
  it('round-trips every state through the query', () => {
    const states: InsightsFilters[] = [
      DEFAULT_INSIGHTS_FILTERS,
      filters({ category: 'press' }),
      filters({ q: 'title deed' }),
      filters({ sort: 'read' }),
      filters({ shown: 15 }),
      filters({ category: 'guides', q: 'off-plan & “ready”', sort: 'read', shown: 21 }),
    ];
    for (const f of states) expect(parseInsightsFilters(new URLSearchParams(insightsFiltersQuery(f)))).toEqual(f);
    expect(insightsFiltersQuery(DEFAULT_INSIGHTS_FILTERS)).toBe('');
    expect(insightsFiltersQuery(filters({ category: 'guides', q: 'title deed', sort: 'read', shown: 15 }))).toBe(
      'category=guides&q=title+deed&sort=read&shown=15',
    );
  });

  it('reads the menu’s and the footer’s links', () => {
    const lookups = { projectSlug: () => undefined, articleSlug: (id: string) => `article-${id}` };
    const parse = (href: string) => parseInsightsFilters(new URL(href, 'http://x').searchParams);
    for (const category of ['market', 'guides', 'diaspora', 'news', 'press'] as const) {
      const href = destinationToHref(`ins|c-${category}`, lookups);
      expect(href).toBe(insightsCategoryHref(category));
      expect(parse(href)).toEqual(filters({ category }));
    }
    expect(parse('/insights?category=press')).toEqual(filters({ category: 'press' }));
    expect(destinationToHref('ins|press', lookups)).toBe('/insights#press');
    expect(destinationToHref('ins|subscribe', lookups)).toBe('/insights#subscribe');
    expect(destinationToHref('ins|r-g02', lookups)).toBe('/insights/article-g02');
  });

  it('ignores unknown and invalid values', () => {
    expect(parseInsightsFilters(new URLSearchParams('category=guide&sort=views&shown=4'))).toEqual(
      DEFAULT_INSIGHTS_FILTERS,
    );
    expect(parseInsightsFilters(new URLSearchParams('shown=12.5')).shown).toBe(9);
    expect(parseInsightsFilters(new URLSearchParams('shown=100000')).shown).toBe(999);
  });
});
