// The designs link with destination codes `pageKey|hash` (menu links, article CTAs, quick links).
// Production uses real routes (HANDOFF §6). This is the single translation table.
import { slugify } from './slug';

export type DestinationLookups = {
  /** Project id ('sarbet') → slug ('sarbet-heights'). */
  projectSlug: (id: string) => string | undefined;
  /** Article id ('g02') → slug. */
  articleSlug: (id: string) => string | undefined;
};

const PROJECT_STATUS: Record<string, string> = {
  uc: 'under-construction',
  rd: 'ready-to-move',
  cs: 'coming-soon',
  so: 'sold-out',
};

const ANCHOR_PAGES = new Set(['main', 'about', 'dia']);
const NAMED_ANCHORS: Record<string, string[]> = { projs: ['record'], ins: ['press', 'subscribe'] };

const PAGE_PATH: Record<string, string> = {
  main: '/',
  props: '/properties',
  projs: '/projects',
  dia: '/diaspora',
  ins: '/insights',
  about: '/about',
};

/**
 * `props|t-villa` → `/properties?type=villa`, `projs|p-sarbet` → `/projects/sarbet-heights`, `about|story` →
 * `/about#story`, … Throws on a code it does not know, so new design links can't silently break.
 */
export function destinationToHref(code: string, lookups: DestinationLookups): string {
  const [page = '', rawHash = ''] = code.split('|');
  const hash = rawHash.replace(/^#/, '');
  const base = PAGE_PATH[page];
  if (base === undefined) throw new Error(`Unknown destination page in "${code}"`);
  if (!hash || hash === 'all' || hash === 'top') return base;

  const [prefix, ...rest] = hash.split('-');
  const value = rest.join('-');
  if (page === 'props') {
    if (prefix === 't' && value) return `${base}?type=${encodeURIComponent(value)}`;
    if (prefix === 'a' && value) return `${base}?area=${slugify(value)}`;
  }
  if (page === 'projs') {
    if (prefix === 's' && PROJECT_STATUS[value]) return `${base}?status=${PROJECT_STATUS[value]}`;
    if (prefix === 't' && value) return `${base}?type=${encodeURIComponent(value)}`;
    if (prefix === 'a' && value) return `${base}?area=${slugify(value)}`;
    if (prefix === 'p' && value) {
      const slug = lookups.projectSlug(value);
      if (!slug) throw new Error(`Unknown project "${value}" in "${code}"`);
      return `${base}/${slug}`;
    }
  }
  if (page === 'ins') {
    if (prefix === 'c' && value) return `${base}?category=${encodeURIComponent(value)}`;
    if (prefix === 'r' && value) {
      const slug = lookups.articleSlug(value);
      if (!slug) throw new Error(`Unknown article "${value}" in "${code}"`);
      return `${base}/${slug}`;
    }
  }
  // Section anchors: any section of Home, About and Diaspora; named sections elsewhere.
  const anchorOk = ANCHOR_PAGES.has(page) || NAMED_ANCHORS[page]?.includes(hash);
  if (anchorOk && /^[a-z][a-z0-9-]*$/.test(hash)) return `${base}#${hash}`;
  throw new Error(`Unknown destination "${code}"`);
}
