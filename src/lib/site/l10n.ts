// Locale helpers for the public website (server and client). English is unprefixed, Amharic lives under /am
// (src/i18n/routing.ts). Links in the database and in components are stored as English routes ("/properties?…",
// "/#contact") and localised when rendered.
import type { L10n } from '@/server/db/schema/_shared';
import type { Locale } from '@/i18n/routing';

export type { Locale };
export const AM_PREFIX = '/am';

/** `{en, am?}` → the text for `locale`, falling back to English. */
export function pickL10n(value: L10n | null | undefined, locale: Locale): string {
  if (!value) return '';
  return (locale === 'am' && value.am) || value.en;
}

/** True for an internal route ("/x"), not a protocol-relative URL ("//host"). */
const isRoute = (href: string) => href.startsWith('/') && !href.startsWith('//');

/**
 * An English route → the same route in `locale`: `/properties?type=villa` → `/am/properties?type=villa`,
 * `/` → `/am`, `/#contact` → `/am#contact`. Hash-only links, external URLs and `mailto:`/`tel:` are unchanged.
 */
export function localizeHref(href: string, locale: Locale): string {
  if (locale === 'en' || !isRoute(href)) return href;
  if (href === AM_PREFIX || href.startsWith(`${AM_PREFIX}/`) || /^\/am[?#]/.test(href)) return href;
  const rest = href.slice(1);
  if (!rest) return AM_PREFIX;
  return rest.startsWith('?') || rest.startsWith('#') ? `${AM_PREFIX}${rest}` : `${AM_PREFIX}/${rest}`;
}

/** `/am/properties` → `/properties`, `/am` → `/`; English paths are returned as they are. */
export function stripLocale(pathname: string): string {
  if (pathname === AM_PREFIX) return '/';
  if (pathname.startsWith(`${AM_PREFIX}/`)) return pathname.slice(AM_PREFIX.length);
  return pathname || '/';
}

export function localeOfPath(pathname: string): Locale {
  return pathname === AM_PREFIX || pathname.startsWith(`${AM_PREFIX}/`) ? 'am' : 'en';
}

/** The same page in the other language: `/properties?type=villa#x` ↔ `/am/properties?type=villa#x`. */
export function switchLocaleHref(pathname: string, search: string, hash: string, target: Locale): string {
  const base = stripLocale(pathname);
  const path = target === 'am' ? (base === '/' ? AM_PREFIX : `${AM_PREFIX}${base}`) : base;
  return `${path}${search}${hash}`;
}

/**
 * A link as a page renders it: localised, and shortened to `#hash` when it points at a section of the current page
 * (the designs link to their own sections with bare `#hash` hrefs, e.g. Home's "Contact" → `#contact`).
 * `currentPath` is the English route of the page being rendered ("/", "/about"…).
 */
export function hrefFor(href: string, locale: Locale, currentPath?: string): string {
  if (currentPath && isRoute(href)) {
    const hashAt = href.indexOf('#');
    if (hashAt > 0) {
      const path = href.slice(0, hashAt);
      if (path === currentPath) return href.slice(hashAt);
    }
  }
  return localizeHref(href, locale);
}
