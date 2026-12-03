// The website's pages as lists of parts, for the CRM's page editor (Home & pages: the preview on the left, the page's
// parts on the right) and for the pages themselves (src/components/site/page-parts.tsx renders a page's parts, leaves
// the hidden ones out and puts the added ones in their place). Pure and client-safe.
//
// - A **part** is one top-level block of a page as the design has it: its `selector` finds its element in the page (the
//   design's own ids and classes: nothing is added to the markup). `fixed` parts cannot be hidden (the page needs them,
//   or other parts' buttons lead to them).
// - An **added part** is one the CRM adds after a part of the page: a text block, a photo band or a banner, in the
//   design's own styles (page-parts.tsx), with English and Amharic copy.
// Stored in `page_sections` (the page's key, the part's key, `visible`; an added part's key starts with "x-" and its
// `content` holds an AddedPart). tests/e2e/crm-page-editor.alone.spec.ts checks every selector against the pages.

export const LAYOUT_PAGES = [
  'home',
  'properties',
  'property',
  'projects',
  'project',
  'diaspora',
  'insights',
  'article',
  'about',
] as const;
export type LayoutPage = (typeof LAYOUT_PAGES)[number];
export const isLayoutPage = (v: unknown): v is LayoutPage =>
  typeof v === 'string' && (LAYOUT_PAGES as readonly string[]).includes(v);

export type PagePart = {
  key: string;
  /** The part's name in the editor. */
  label: string;
  /** Finds the part's element in the page (inside the page's root, `.gs`). */
  selector: string;
  /** Always shown: it cannot be hidden. */
  fixed?: true;
};

export type PageDef = {
  label: string;
  /** What the page is, in a few words (under its name in the editor). */
  note: string;
  /** A page of one home, project or article: the editor previews one of them. */
  sample?: 'property' | 'project' | 'article';
  /** Its copy is in the list of texts under this page id (src/lib/copy/catalogue.generated.json). */
  parts: PagePart[];
  /** Parts can be added (the pages built as a column of sections; not the full-screen sheets). */
  canAdd: boolean;
};

const part = (key: string, label: string, selector: string, fixed?: true): PagePart =>
  fixed ? { key, label, selector, fixed } : { key, label, selector };

/** An added part's root never matches a design part's selector: it has an id and the class `xpart`. */
export const PAGES: Record<LayoutPage, PageDef> = {
  home: {
    label: 'Home',
    note: 'The first page visitors see',
    canAdd: true,
    parts: [
      part('hero', 'Hero (top of the page)', 'section.cine-hero', true),
      part('search', 'Property search', 'section.search-wrap', true),
      part('ticker', 'Neighbourhood ticker', 'div.mqwrap'),
      part('statement', 'Our promise', 'section.statement'),
      part('walk', 'Walk-through', '#walk'),
      part('why', 'Why Galaxy Star', '#why'),
      part('properties', 'Available homes', '#properties'),
      part('band', 'Photo band', 'section.pband:not(.xpart)'),
      part('delivered', 'Delivered projects', '#delivered'),
      part('plan', 'Payment plan calculator', '#plan'),
      part('insights', 'Insights', '#insights'),
      part('contact', 'Contact & enquiry form', '#contact', true),
    ],
  },
  properties: {
    label: 'Properties',
    note: 'The list of homes with filters and the map',
    canAdd: true,
    parts: [
      part('hero', 'Hero and search', 'section.srch-hero', true),
      part('filters', 'Filters', 'div.fbar', true),
      part('results', 'Homes (list and map)', '#results', true),
      part('brief', 'Tell us your brief', '#request'),
    ],
  },
  property: {
    label: 'Property page',
    note: 'The page of one home (the same layout for every home)',
    sample: 'property',
    canAdd: true,
    parts: [
      part('head', 'Title and price', 'header.hdr + div.wrap.wide', true),
      part('gallery', 'Photos', 'section.wrap.wide', true),
      part('body', 'Details, plans, payment, location, enquiry', 'section.wrap.wide ~ div.wrap.wide', true),
      part('related', 'Related properties & projects', 'section.sec.alt:not(.xpart)'),
    ],
  },
  projects: {
    label: 'Projects',
    note: 'The list of projects',
    canAdd: true,
    parts: [
      part('hero', 'Hero and search', 'section.srch-hero', true),
      part('featured', 'Featured project', 'section.sec:not([id])'),
      part('filters', 'Filters', 'div.fbar', true),
      part('results', 'Projects (list and map)', '#results', true),
      part('record', 'Delivery record', '#record'),
      part('launch', 'Launch list', '#launch'),
    ],
  },
  project: {
    label: 'Project page',
    note: 'The page of one project (the same layout for every project)',
    sample: 'project',
    canAdd: false,
    parts: [
      part('bar', 'Top bar', '.pv-bar', true),
      part('hero', 'Hero', '.pv-hero', true),
      part('tabs', 'Tabs', '.pv-tabs', true),
      part('body', 'Overview, units, payment, construction, location', '.pv-body', true),
    ],
  },
  diaspora: {
    label: 'Diaspora & Investment',
    note: 'Buying from abroad',
    canAdd: true,
    parts: [
      part('hero', 'Hero', 'section.hero', true),
      part('journey', 'The buying journey', '#journey'),
      part('book', 'Book a consultation', '#book'),
      part('handover', 'Handover photo band', 'section.pband:not(.xpart)'),
      part('paths', 'Investment paths', 'section.sec.alt:not([id])'),
      part('faq', 'Questions', 'section.sec:not(.alt):not([id])'),
      part('banner', 'Diaspora desk banner', 'section:not([class])'),
    ],
  },
  insights: {
    label: 'Insights',
    note: 'Articles, guides and press releases',
    canAdd: true,
    parts: [
      part('hero', 'Hero and search', 'section.srch-hero', true),
      part('featured', 'Featured article', 'section.sec:not([id])'),
      part('results', 'Articles', '#results', true),
      part('press', 'Press releases and media kit', '#press'),
      part('subscribe', 'Monthly brief', '#subscribe'),
    ],
  },
  article: {
    label: 'Article page',
    note: 'The page of one article (the same layout for every article)',
    sample: 'article',
    canAdd: false,
    parts: [
      part('bar', 'Top bar', '.pv-bar', true),
      part('hero', 'Title', '.pv-hero', true),
      part('body', 'The article', '.rd-body', true),
      part('more', 'Keep reading', 'section.wrap.wide'),
    ],
  },
  about: {
    label: 'About us',
    note: 'The company, its people and careers',
    canAdd: true,
    parts: [
      part('hero', 'Hero', 'section.srch-hero', true),
      part('story', 'Our story', '#story'),
      part('values', 'What we stand for', 'section.sec.alt:not([id])'),
      part('team', 'Leadership', '#team'),
      part('process', 'How we work', '#process'),
      part('careers', 'Careers', '#careers'),
      part('visit', 'Visit the sales gallery', '#visit'),
    ],
  },
};

/** The header and the footer, on the pages that have the shared chrome (not the full-screen sheets). */
export const HEADER_PART: PagePart = { key: '@header', label: 'Header & menu', selector: 'header.hdr', fixed: true };
export const FOOTER_PART: PagePart = { key: '@footer', label: 'Footer', selector: 'footer', fixed: true };

/** The keys of a page's parts that can be hidden. */
export const hideableKeys = (page: LayoutPage): string[] => PAGES[page].parts.filter((p) => !p.fixed).map((p) => p.key);

// ── Added parts ───────────────────────────────────────────────────────────────────────────────────────────────────

export const ADDED_TYPES = ['text', 'photo', 'banner'] as const;
export type AddedType = (typeof ADDED_TYPES)[number];
export const ADDED_TYPE_LABELS: Record<AddedType, { name: string; note: string }> = {
  text: { name: 'Text', note: 'A small label, a heading, a paragraph and a button' },
  photo: { name: 'Photo band', note: 'A wide photo with a heading, a paragraph and a button over it' },
  banner: { name: 'Banner', note: 'A highlighted box with a heading, a line of text and a button' },
};

export type AddedCopy = { kicker: string; title: string; text: string; button: string };
export const EMPTY_COPY: AddedCopy = { kicker: '', title: '', text: '', button: '' };
export const COPY_FIELDS = ['kicker', 'title', 'text', 'button'] as const;
export const COPY_FIELD_LABELS: Record<keyof AddedCopy, string> = {
  kicker: 'Small label above the heading',
  title: 'Heading',
  text: 'Paragraph',
  button: 'Button text',
};

/** An added part as stored (page_sections.content) and edited. */
export type AddedPart = {
  /** "x-" and 8 hex characters. */
  key: string;
  type: AddedType;
  /** The key of the part it comes after. */
  after: string;
  copy: { en: AddedCopy; am: AddedCopy };
  /** Where the button leads: a page of the website ("/properties", "#contact") or an https address. */
  href: string;
  /** The photo band's photo (a media id), or null. */
  image: string | null;
  visible: boolean;
};

export const ADDED_LIMITS = { perPage: 12, kicker: 60, title: 140, text: 600, button: 40, href: 300 } as const;
export const ADDED_KEY = /^x-[0-9a-f]{8}$/;

/** A button's address the website may link: a path or anchor of the website, or an https, tel or mailto address. */
export function validHref(href: string): boolean {
  if (href === '') return true;
  if (/[\s<>"'`\\]/.test(href)) return false;
  if (/^\/(?!\/)/.test(href) || /^#[A-Za-z][\w-]*$/.test(href)) return true;
  return /^https:\/\/[^/]+\.[^/]+/.test(href) || /^(tel:\+?[\d ()-]+|mailto:[^@\s]+@[^@\s]+\.[^@\s]+)$/.test(href);
}

/** The copy a language shows: its own, field by field, else the English one. */
export function addedCopyFor(part: Pick<AddedPart, 'copy'>, locale: string): AddedCopy {
  if (locale !== 'am') return part.copy.en;
  const out = { ...part.copy.en };
  for (const f of COPY_FIELDS) if (part.copy.am[f].trim()) out[f] = part.copy.am[f];
  return out;
}

/** A page's layout as the website renders it. */
export type PageLayout = {
  /** The keys of the hidden parts. */
  hidden: string[];
  /** The added parts, in order, each with its photo. */
  added: (AddedPart & { photo: PartPhoto | null })[];
};
export type PartPhoto = { url: string; alt: string; width: number | null; height: number | null };
export const EMPTY_LAYOUT: PageLayout = { hidden: [], added: [] };

/**
 * The order a page's parts render in: each of the page's own parts that is not hidden, then the added parts that
 * come after it (an added part stays in its place when the part before it is hidden).
 */
export function renderOrder(page: LayoutPage, layout: PageLayout): ({ own: string } | { added: string })[] {
  const order: ({ own: string } | { added: string })[] = [];
  const keys = PAGES[page].parts.map((p) => p.key);
  const visible = layout.added.filter((a) => a.visible);
  for (const key of keys) {
    if (!layout.hidden.includes(key)) order.push({ own: key });
    for (const a of visible) if (a.after === key) order.push({ added: a.key });
  }
  // An added part whose anchor no longer exists goes last.
  for (const a of visible) if (!keys.includes(a.after)) order.push({ added: a.key });
  return order;
}
