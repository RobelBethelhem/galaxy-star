// Insights & newsroom (design/CrmContent.dc.html): the view types src/server/content/screen.ts loads, the wording the
// island (src/components/crm/content/content-view.tsx) uses, and the body blocks' editing format, which the island and
// the article service (src/server/content/manage.ts) share. Browser-safe.
import type { ArticleBlock } from '@/server/db/schema/cms';

export type ContentCat = 'market' | 'guides' | 'diaspora' | 'news' | 'press';
/** The design's article states (`ST` keys). */
export type ContentSt = 'pub' | 'sched' | 'review' | 'draft';

/** The design's `CATS`: a category's label in the CRM (the article reader's labels). */
export const CONTENT_CATS: Record<ContentCat, string> = {
  market: 'Market report',
  guides: 'Buyer guide',
  diaspora: 'Diaspora',
  news: 'Project news',
  press: 'Press release',
};
/** The category filter's options (the design's select: plural labels). */
export const CATEGORY_FILTERS: [ContentCat, string][] = [
  ['market', 'Market reports'],
  ['guides', 'Buyer guides'],
  ['diaspora', 'Diaspora'],
  ['news', 'Project news'],
  ['press', 'Press releases'],
];
/** The design's `ST`: label and pill class. */
export const CONTENT_ST: Record<ContentSt, [string, string]> = {
  pub: ['Published', 'cp ok'],
  sched: ['Scheduled', 'cp bl'],
  review: ['In review', 'cp am'],
  draft: ['Draft', 'cp'],
};
/** `articles.status` → the design's state. */
export const ST_OF_STATUS = { published: 'pub', scheduled: 'sched', in_review: 'review', draft: 'draft' } as const;
/** The status filter (the design's `stOpts`). */
export const STATUS_FILTERS: ['all' | ContentSt, string][] = [
  ['all', 'All'],
  ['pub', 'Published'],
  ['sched', 'Scheduled'],
  ['review', 'In review'],
  ['draft', 'Drafts'],
];
/** The workflow buttons (the design's `flow`). */
export const WORKFLOW: [ContentSt, string][] = [
  ['draft', 'Draft'],
  ['review', 'In review'],
  ['sched', 'Scheduled'],
  ['pub', 'Published'],
];
/** The design's author options. */
export const AUTHORS = ['Galaxy Star Research', 'Galaxy Star Projects team', 'Galaxy Star Communications'];
/** A body block's kind (`ArticleBlock['type']`). */
export type BlockKind = ArticleBlock['type'];
/** The design's block labels ("Lead", "Key figures", "CTA"…). */
export const BLOCK_LABELS: Record<BlockKind, string> = {
  lead: 'Lead',
  paragraph: 'Paragraph',
  heading: 'Heading',
  quote: 'Quote',
  list: 'List',
  key_figures: 'Key figures',
  image: 'Image',
  cta: 'CTA',
};
/** "Add:" (the design's `addBlocks`). */
export const ADD_BLOCKS: [string, BlockKind][] = [
  ['Paragraph', 'paragraph'],
  ['Heading', 'heading'],
  ['Quote', 'quote'],
  ['List', 'list'],
  ['Key figures', 'key_figures'],
  ['Image', 'image'],
  ['CTA', 'cta'],
];
/** The suffix the website's title template adds to every page title (src/app/(site)/[locale]/layout.tsx). */
export const TITLE_SUFFIX = ' · Galaxy Star Real Estate';

/** "Links to" (the design's options, as the website's routes; an article's own destination is added when missing). */
export const CTA_DESTINATIONS: [string, string][] = [
  ['/projects?status=under-construction', 'Projects · Under construction'],
  ['/projects?status=coming-soon', 'Projects · Coming soon'],
  ['/projects/summit-park-residences', 'Project · Summit Park'],
  ['/projects/sarbet-heights', 'Project · Sarbet Heights'],
  ['/properties', 'Properties · all'],
  ['/properties?type=villa', 'Properties · Villas'],
  ['/properties?type=apartment', 'Properties · Apartments'],
  ['/properties?area=bole', 'Properties · Bole'],
  ['/diaspora', 'Diaspora & Investment'],
];

export type ContentPhoto = { id: string; url: string; width: number | null; height: number | null };
/**
 * A body block as the editor holds it: its kind and its text as typed (`src`): a list one item a line, key figures one
 * "value | label" a line, an image its caption, a call to action the sentence before its button. An image keeps its
 * photo (`mediaId`), a call to action its own button and link.
 */
export type ContentBlock = { kind: BlockKind; src: string; mediaId?: string; button?: string; href?: string };

export type ContentArticle = {
  id: string;
  slug: string;
  /** The address is fixed: the article has been published (a published article's address keeps working). */
  slugFixed: boolean;
  /** `updated_at` (ISO): a save is refused when someone else saved the article since. */
  version: string;
  cat: ContentCat;
  st: ContentSt;
  /** Publication day and time in Addis Ababa ("2026-10-28", "09:00"); '' when not set. */
  date: string;
  time: string;
  img: ContentPhoto | null;
  title: string;
  excerpt: string;
  author: string;
  blocks: ContentBlock[];
  /** The stored read time, when set. */
  readMinutes: number | null;
  ctaBtn: string;
  ctaTo: string;
  feat: boolean;
  /** The Amharic version is ready (`am_status`). */
  am: boolean;
  brief: boolean;
  seoTitle: string;
  seoDescription: string;
  /** All time (content_stats_daily) and this month. */
  views: number;
  ctaClicks: number;
  ctaClicksMonth: number;
  /** Leads sent from the article (the user's lead scope); null for a role without lead access. */
  leads: number | null;
  leadsMonth: number | null;
};

export type ContentSubscriber = { c: string; t: string; f: string; p: string; d: string };
export type ContentMediaRequest = { id: number; n: string; e: string; pub: string; d: string; sent: boolean };

export type ContentData = {
  /** What the user may do (Website content & media): create articles, edit and upload. */
  perms: { create: boolean; edit: boolean };
  articles: ContentArticle[];
  /** The default selection: the featured article, else the newest. */
  selected: string | null;
  /** The cover choices: the articles' cover photos, newest first. */
  covers: ContentPhoto[];
  ctaOptions: [string, string][];
  subs: {
    total: number;
    topics: { label: string; n: number }[];
    recent: ContentSubscriber[];
    growth: { h: number; label: string }[];
    growthFrom: string;
    growthTo: string;
  };
  brief: { month: string; scheduled: boolean; included: number; when: string };
  media: ContentMediaRequest[];
  mediaContact: string;
};

/** Field limits (the editor's and the article service's). */
export const ARTICLE_LIMITS = {
  title: 200,
  excerpt: 500,
  block: 10_000,
  blocks: 60,
  seoTitle: 70,
  seoDescription: 160,
};

/** The design's page address from a title ("Addis Ababa homes: Q3" → "addis-ababa-homes-q3"), at most 60 characters. */
export function slugOf(title: string): string {
  const s = title
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return s || 'untitled-article';
}

const lines = (s: string) =>
  s
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
/** "48% | Overall progress" → { value: '48%', label: 'Overall progress' } (no bar: the whole line is the value). */
function figureOf(line: string): { value: string; label: string } {
  const at = line.indexOf('|');
  return at < 0 ? { value: line, label: '' } : { value: line.slice(0, at).trim(), label: line.slice(at + 1).trim() };
}

const NL = '\n';
/** A stored block as the editor holds it. */
export function editBlockOf(b: ArticleBlock): ContentBlock {
  switch (b.type) {
    case 'list':
      return { kind: 'list', src: b.items.join(NL) };
    case 'key_figures':
      return { kind: 'key_figures', src: b.items.map((i) => `${i.value} | ${i.label}`).join(NL) };
    case 'image':
      return { kind: 'image', src: b.caption, mediaId: b.mediaId };
    case 'cta':
      return { kind: 'cta', src: b.text, button: b.button, href: b.href };
    default:
      return { kind: b.type, src: b.text };
  }
}

/** The block's text as the editor's list shows it ("Demand stayed strong…", "48% Overall progress · …"). */
export function blockText(b: ContentBlock): string {
  switch (b.kind) {
    case 'list':
      return lines(b.src).join(' · ');
    case 'key_figures':
      return lines(b.src)
        .map(figureOf)
        .map((f) => `${f.value} ${f.label}`.trim())
        .join(' · ');
    case 'image':
      return b.src || 'Image';
    case 'cta':
      return b.src ? `${b.src} → ${b.button ?? ''}` : (b.button ?? '');
    default:
      return b.src;
  }
}

/** A new block from "Add:" (the design's placeholder text; a call to action takes the article's button and link). */
export function newBlock(kind: BlockKind, cta: { button: string; href: string }): ContentBlock {
  if (kind === 'cta') return { kind, src: '', button: cta.button, href: cta.href };
  return { kind, src: `New ${BLOCK_LABELS[kind].toLowerCase()} — click to edit` };
}

/**
 * The block as stored, or what is wrong with it. An empty block is refused (an image needs its photo, a call to action
 * its button and link); key figures need a value on each line.
 */
export function articleBlockOf(b: ContentBlock): ArticleBlock | { error: string } {
  const label = BLOCK_LABELS[b.kind];
  if (!label) return { error: 'Unknown block.' };
  const src = b.src.trim();
  if (src.length > ARTICLE_LIMITS.block) return { error: `This ${label.toLowerCase()} block is too long.` };
  // "+ Paragraph" adds "New paragraph — click to edit": never publish the placeholder.
  if (src.endsWith('— click to edit')) {
    return { error: `write the ${label.toLowerCase()}’s text (it still says “click to edit”).` };
  }
  switch (b.kind) {
    case 'list': {
      const items = lines(src);
      return items.length ? { type: 'list', items } : { error: 'A list needs at least one item (one a line).' };
    }
    case 'key_figures': {
      const items = lines(src).map(figureOf);
      if (!items.length || items.some((i) => !i.value)) {
        return { error: 'Key figures need one "value | label" a line.' };
      }
      return { type: 'key_figures', items };
    }
    case 'image':
      return b.mediaId
        ? { type: 'image', mediaId: b.mediaId, caption: src }
        : { error: 'Upload a photo for the image block.' };
    case 'cta': {
      const button = (b.button ?? '').trim();
      const href = (b.href ?? '').trim();
      if (!button || !href) return { error: 'A call to action needs its button text and where it links to.' };
      return { type: 'cta', text: src, button, href };
    }
    default:
      return src ? { type: b.kind, text: src } : { error: `The ${label.toLowerCase()} block is empty.` };
  }
}

/** Words in a text. */
export const wordCount = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);

/** The design's block preview: the text's start, cut at a word ("Demand for ready-to-move homes stayed strong…"). */
export function blockPreview(text: string, max = 80): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > 40 ? cut.slice(0, space) : cut).replace(/[\s,;:.—-]+$/, '')}…`;
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** The design's `dt()`: "2026-10-28" → "28 Oct 2026" ('' for no date). */
export function dateText(d: string): string {
  const p = d.split('-').map(Number);
  if (p.length !== 3 || !p[0] || !p[1] || !p[2]) return '';
  return `${p[2]} ${MON[p[1] - 1]} ${p[0]}`;
}

/** The read time the card shows: the stored one, else the words at 220 a minute (at least 2, as the design). */
export const readMinutesOf = (stored: number | null, words: number) => stored ?? Math.max(2, Math.round(words / 220));
