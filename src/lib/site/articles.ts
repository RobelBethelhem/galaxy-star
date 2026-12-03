// Article wording shared by the website (Home's Insights cards, the Insights list, the article reader). Client-safe.
/** Category → the label on cards (data/articles.json `categoryLabel`, from Insights.dc.html). */
export const ARTICLE_CATEGORY_LABEL = {
  market: 'Market report',
  guides: 'Buyer guide',
  diaspora: 'Diaspora',
  news: 'Project news',
  press: 'Press release',
} as const;

export type ArticleCategory = keyof typeof ARTICLE_CATEGORY_LABEL;

export const ARTICLE_CATEGORIES = Object.keys(ARTICLE_CATEGORY_LABEL) as ArticleCategory[];

/** An article's page: `/insights/<slug>` (HANDOFF §6). */
export const articleHref = (slug: string) => `/insights/${slug}`;

/**
 * A published article as lists show it (Insights.dc.html `deco()`): the Insights grid, the featured report, the press
 * room, and the reader's "Keep reading". From src/server/queries/insights.ts.
 */
export type ArticleSummary = {
  id: string;
  slug: string;
  category: ArticleCategory;
  title: string;
  excerpt: string;
  /** The publication day in Addis Ababa, "YYYY-MM-DD". */
  date: string;
  /** Publication time, epoch milliseconds (the order of "Latest first"). */
  publishedAt: number;
  readMinutes: number | null;
  /** The byline ("Galaxy Star Research"); '' when the CRM left it empty. */
  author: string;
  /** Times read: the article's views in content_stats_daily, all days ("Most read"). */
  views: number;
  /** The CRM's "Featured" flag (the report above the Insights grid). */
  featured: boolean;
  /** The cover photo (alt: the title where the design shows it with one, else decorative). */
  image: { url: string; width: number | null; height: number | null } | null;
  /** The cover's object-position ("center 30%"), the design's `a.pos`; null = center. */
  objectPosition: string | null;
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-09-23" → { day: 23, month: 'Sep', year: 2026 } (Insights.dc.html `dParts`: the press room's date tile). */
export function articleDateParts(date: string): { day: number; month: string; year: number } {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
  return { day: d, month: MONTHS[m - 1] ?? '', year: y };
}

/** "2026-09-23" → "23 Sep 2026" (Insights.dc.html `dateTxt`). */
export function articleDateText(date: string): string {
  const p = articleDateParts(date);
  return `${p.day} ${p.month} ${p.year}`;
}

/** A moment → its day in Addis Ababa ("YYYY-MM-DD"; East Africa Time is UTC+3 all year). */
export function addisDay(at: Date): string {
  return new Date(at.getTime() + 3 * 3_600_000).toISOString().slice(0, 10);
}

/** "7 min read" ('' without a read time). */
export const readTimeText = (minutes: number | null): string => (minutes ? `${minutes} min read` : '');

/** The card's link text (Insights.dc.html `deco().cta`). */
export const articleCtaText = (category: ArticleCategory): string =>
  category === 'press' ? 'Read release' : 'Read article';
