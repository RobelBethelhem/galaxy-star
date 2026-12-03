// A listing's search-engine and link-preview words, shared by the property page's metadata
// (src/app/(site)/[locale]/properties/[id]/page.tsx) and Website listings' Visibility & SEO tab (its search result
// preview, design/CrmListings.dc.html `.serp2`), so the CRM previews exactly what the page says. Pure, client-safe.
import { slugify } from '@/lib/slug';

/** Search engines show about 60 characters of a title and 160 of a description: longer ones are refused. */
export const SEO_TITLE_MAX = 70;
export const SEO_DESCRIPTION_MAX = 160;
/** The site's name, after every page title (the site layout's title template, messages `Metadata.siteName`). */
export const SITE_NAME = 'Galaxy Star Real Estate';

/** The price as the cards write it: "21.4M", or "Price on request" when the listing hides its price. */
export const listingPriceText = (priceEtb: number | null, showPrice: boolean) =>
  showPrice ? `${((priceEtb ?? 0) / 1_000_000).toFixed(1)}M` : 'Price on request';

/**
 * The page title: the listing's own SEO title, else the design's ("3 bed apartment in Bole · ETB 21.4M"; "… · Price on
 * request" when the price is hidden). The site layout adds " · Galaxy Star Real Estate".
 */
export function listingSeoTitle(l: {
  seoTitle?: string | null;
  unit: string;
  area: string;
  priceText: string;
}): string {
  const own = l.seoTitle?.trim();
  if (own) return own;
  const price = l.priceText === 'Price on request' ? l.priceText : `ETB ${l.priceText}`;
  return `${l.unit} in ${l.area} · ${price}`;
}

/** Up to `max` characters, cut at a word with "…". */
export function clipText(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:–—-]+$/, '')}…`;
}

/** The meta description: the listing's own, else its description (160 characters at most). */
export function listingSeoDescription(l: { seoDescription?: string | null; description: string }): string {
  return l.seoDescription?.trim() || clipText(l.description, SEO_DESCRIPTION_MAX);
}

/** "0142" of GS-P-0142. */
const digitsOf = (id: string) => /(\d+)$/.exec(id)?.[1] ?? '';

/** The readable address's slug: "3-bed-apartment-bole-sky-residences-0142" (title, project, the ID's digits). */
export function listingSlug(title: string, project: string, id: string): string {
  const digits = digitsOf(id);
  const words = slugify(`${title} ${project}`)
    .slice(0, 150 - digits.length)
    .replace(/-+$/, '');
  return `${words || 'listing'}-${digits}`;
}

/**
 * The listing a readable address names, by the digits at its end (`…-0142` → GS-P-0142), or null. Every slug a
 * listing has had keeps working: only the digits count.
 */
export function listingIdFromSlug(slug: string): string | null {
  const m = /^[a-z0-9-]*-(\d{4,8})$/i.exec(slug);
  return m ? `GS-P-${m[1]}` : null;
}
