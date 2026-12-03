// The article reader's logic (Insights.dc.html renderVals(): `rd`, `boiler`, `related`, `sideHref`/`sideTxt`, `wa`,
// `li`), pure and client-safe: the page (/insights/[slug]), its islands and the unit tests
// (tests/unit/article-page.test.ts) share it. The page's data is read by src/server/queries/article.ts.
import type { ArticleBlock } from '@/server/db/schema';
import { ARTICLE_CATEGORY_LABEL, readTimeText, type ArticleCategory, type ArticleSummary } from './articles';
import { sortArticles } from './insights-search';

/** A body block as the reader renders it: an image block carries its photo (null when the media row is gone). */
export type ReaderBlock =
  | Exclude<ArticleBlock, { type: 'image' }>
  | { type: 'image'; caption: string; image: { url: string; width: number | null; height: number | null } | null };

/** Everything the article page shows (src/server/queries/article.ts). */
export type ArticlePageData = {
  article: ArticleSummary & {
    /** SEO title and description, '' when the CRM left them empty (the page then uses the title and excerpt). */
    seoTitle: string;
    seoDescription: string;
    /** The publication time, ISO (Open Graph `article:published_time`). */
    publishedTime: string;
  };
  /** The body, then (press releases) the boilerplate the design appends. */
  blocks: ReaderBlock[];
  /** "Keep reading": three other published articles (relatedArticles()). */
  related: ArticleSummary[];
};

/**
 * "Keep reading" (Insights.dc.html `rd.related`): the other articles, those of the same category first, then the
 * newest; three of them.
 */
export function relatedArticles(articles: readonly ArticleSummary[], current: ArticleSummary, n = 3): ArticleSummary[] {
  const sameFirst = (a: ArticleSummary) => (a.category === current.category ? 0 : 1);
  // sortArticles() orders by date; Array.prototype.sort is stable, so the date order holds within each group.
  return sortArticles(
    articles.filter((a) => a.id !== current.id),
    'new',
  )
    .sort((a, b) => sameFirst(a) - sameFirst(b))
    .slice(0, n);
}

/** The aside's second link (Insights.dc.html `sideHref`/`sideTxt`), as an English route. */
export function articleSideLink(category: ArticleCategory): { href: string; label: string } {
  if (category === 'diaspora') return { href: '/diaspora', label: 'Diaspora & Investment' };
  if (category === 'press' || category === 'news') return { href: '/projects', label: 'See all projects' };
  return { href: '/properties', label: 'Browse properties' };
}

/** The bar's line: "Insights / Market report · 7 min read" (without a read time: "Insights / Market report"). */
export function articleBarLine(category: ArticleCategory, readMinutes: number | null): string {
  const read = readTimeText(readMinutes);
  return `Insights / ${ARTICLE_CATEGORY_LABEL[category]}${read ? ` · ${read}` : ''}`;
}

/** Share links for the page's canonical absolute URL (Insights.dc.html `rd.wa`, `rd.li`). */
export function shareLinks(title: string, url: string): { whatsapp: string; linkedin: string } {
  return {
    whatsapp: `https://wa.me/?text=${encodeURIComponent(`${title} — ${url}`)}`,
    linkedin: `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}`,
  };
}

/** `SITE_URL` + a route: the page's canonical absolute URL. */
export function absoluteUrl(siteUrl: string, path: string): string {
  return `${siteUrl.replace(/\/+$/, '')}${path}`;
}

const SMALL = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];

/** "eight projects", "one project", "12 projects" (the design's style: numbers below ten in words). */
export function countPhrase(n: number, noun: string): string {
  const count = n < SMALL.length ? SMALL[n]! : n.toLocaleString('en-US');
  return `${count} ${noun}${n === 1 ? '' : 's'}`;
}

/** What a press release's "About Galaxy Star" says, from the database (src/server/queries/article.ts). */
export type PressFacts = {
  /** The company description (page_sections insights/press `boilerplate`), '' when the CRM left it empty. */
  description: string;
  /** The founding year (site_settings `about.figures`), null when unknown. */
  founded: number | null;
  /** As the Projects list's hero: delivered projects, homes handed over, all of them on or before the contract date. */
  delivered: number;
  homesHandedOver: number;
  allOnTime: boolean;
  /** The media contact (page_sections insights/press `mediaContact`, placeholders until the client's). */
  contact: { name: string; role: string; email: string; phone: string };
};

/**
 * The paragraph's figures sentence (Insights.dc.html `boiler`: "Since 2017 it has delivered eight projects and handed
 * over 532 homes, every one on or before the contract date."), '' without a delivered project. The on-time clause is
 * only written when every delivered project was handed over on or before its contract date.
 */
export function deliverySentence(f: Pick<PressFacts, 'founded' | 'delivered' | 'homesHandedOver' | 'allOnTime'>) {
  if (f.delivered < 1) return '';
  const lead = f.founded ? `Since ${f.founded} it has` : 'It has';
  const homes = f.homesHandedOver > 0 ? ` and handed over ${countPhrase(f.homesHandedOver, 'home')}` : '';
  const onTime = f.allOnTime ? ', every one on or before the contract date' : '';
  return `${lead} delivered ${countPhrase(f.delivered, 'project')}${homes}${onTime}.`;
}

/**
 * The blocks a press release ends with (Insights.dc.html `boiler`): "About Galaxy Star", the company paragraph and
 * the media contact.
 */
export function pressBoilerplate(f: PressFacts): ReaderBlock[] {
  const about = [f.description, deliverySentence(f)].filter(Boolean).join(' ');
  const c = f.contact;
  return [
    { type: 'heading', text: 'About Galaxy Star' },
    ...(about ? [{ type: 'paragraph' as const, text: about }] : []),
    { type: 'paragraph', text: `Media contact: ${c.name}, ${c.role} · ${c.email} · ${c.phone}` },
  ];
}
