// The article reader's logic (src/lib/site/article-page.ts) reproduces Insights.dc.html's renderVals() on the design's
// own 13 published articles (data/articles.json, the records the seed stores): "Keep reading" for every article, the
// aside's second link, the bar's line, the share links, and the press releases' boilerplate (its figures sentence
// from the delivery figures, the media contact's placeholders).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ARTICLE_AUTHORS, FEATURED_ARTICLES } from '../../scripts/seed-mappings';
import {
  absoluteUrl,
  articleBarLine,
  articleSideLink,
  countPhrase,
  deliverySentence,
  pressBoilerplate,
  relatedArticles,
  shareLinks,
  type PressFacts,
} from '@/lib/site/article-page';
import type { ArticleCategory, ArticleSummary } from '@/lib/site/articles';

type JArticle = {
  id: string;
  category: ArticleCategory;
  date: string;
  readMinutes: number;
  views: number;
  title: string;
  excerpt: string;
};
const json = JSON.parse(
  readFileSync(join(process.cwd(), 'docs', 'design-handoff', 'data', 'articles.json'), 'utf8'),
) as { articles: JArticle[] };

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
  objectPosition: null,
}));
const byId = (id: string) => ARTICLES.find((a) => a.id === id)!;

/** Insights.dc.html `rd.related`, verbatim: same category first, then by date, newest first; three. */
const designRelated = (id: string) => {
  const r0 = json.articles.find((a) => a.id === id)!;
  return json.articles
    .filter((x) => x.id !== r0.id)
    .sort(
      (a, b) =>
        (a.category === r0.category ? 0 : 1) - (b.category === r0.category ? 0 : 1) || (a.date < b.date ? 1 : -1),
    )
    .slice(0, 3)
    .map((a) => a.id);
};

const FACTS: PressFacts = {
  description: 'Galaxy Star Real Estate develops residential and commercial projects across Addis Ababa.',
  founded: 2017,
  delivered: 8,
  homesHandedOver: 532,
  allOnTime: true,
  contact: { name: '[Name]', role: 'Communications', email: '[press@email-address]', phone: '+251 [00 000 0000]' },
};

describe('article reader', () => {
  it('"Keep reading" is the design’s three for every article', () => {
    expect(relatedArticles(ARTICLES, byId('a01')).map((a) => a.id)).toEqual(['m02', 'p01', 'g01']);
    for (const a of ARTICLES) {
      expect(
        relatedArticles(ARTICLES, a).map((x) => x.id),
        a.id,
      ).toEqual(designRelated(a.id));
    }
  });

  it('the aside links by category, as the design', () => {
    expect(articleSideLink('diaspora')).toEqual({ href: '/diaspora', label: 'Diaspora & Investment' });
    expect(articleSideLink('press')).toEqual({ href: '/projects', label: 'See all projects' });
    expect(articleSideLink('news')).toEqual({ href: '/projects', label: 'See all projects' });
    expect(articleSideLink('market')).toEqual({ href: '/properties', label: 'Browse properties' });
    expect(articleSideLink('guides')).toEqual({ href: '/properties', label: 'Browse properties' });
  });

  it('the bar reads "Insights / category · read time"', () => {
    expect(articleBarLine('market', 7)).toBe('Insights / Market report · 7 min read');
    expect(articleBarLine('press', null)).toBe('Insights / Press release');
  });

  it('shares the canonical absolute URL', () => {
    const url = absoluteUrl('https://galaxystar.et/', '/am/insights/x');
    expect(url).toBe('https://galaxystar.et/am/insights/x');
    expect(shareLinks('Title: a & b', url)).toEqual({
      whatsapp:
        'https://wa.me/?text=Title%3A%20a%20%26%20b%20%E2%80%94%20https%3A%2F%2Fgalaxystar.et%2Fam%2Finsights%2Fx',
      linkedin: 'https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgalaxystar.et%2Fam%2Finsights%2Fx',
    });
  });

  it('a press release ends with the design’s boilerplate, its figures from the delivery record', () => {
    expect(pressBoilerplate(FACTS)).toEqual([
      { type: 'heading', text: 'About Galaxy Star' },
      {
        type: 'paragraph',
        text:
          'Galaxy Star Real Estate develops residential and commercial projects across Addis Ababa. Since 2017 it has ' +
          'delivered eight projects and handed over 532 homes, every one on or before the contract date.',
      },
      { type: 'paragraph', text: 'Media contact: [Name], Communications · [press@email-address] · +251 [00 000 0000]' },
    ]);
  });

  it('the figures sentence says only what the figures support', () => {
    expect(deliverySentence({ ...FACTS, allOnTime: false })).toBe(
      'Since 2017 it has delivered eight projects and handed over 532 homes.',
    );
    expect(deliverySentence({ ...FACTS, founded: null, delivered: 1, homesHandedOver: 1 })).toBe(
      'It has delivered one project and handed over one home, every one on or before the contract date.',
    );
    expect(deliverySentence({ ...FACTS, delivered: 12, homesHandedOver: 1250 })).toContain(
      'delivered 12 projects and handed over 1,250 homes',
    );
    expect(deliverySentence({ ...FACTS, delivered: 0 })).toBe('');
    // Nothing delivered, no description: the heading and the media contact only.
    expect(pressBoilerplate({ ...FACTS, description: '', delivered: 0 }).map((b) => b.type)).toEqual([
      'heading',
      'paragraph',
    ]);
    expect(countPhrase(0, 'home')).toBe('no homes');
  });
});
