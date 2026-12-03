// Everything the Diaspora page (Diaspora.dc.html) shows from the database, in one cached read:
// - its page sections (page_sections, page `diaspora`): the hero, handover and booker photos, the six journey steps,
//   the booker's cities, call slots and call days, the three investment paths, and where the FAQ's checklist link
//   leads (scripts/seed-mappings.ts DIASPORA_SECTIONS)
// - its FAQ (`faqs`, page `diaspora`), in order
// The desk's WhatsApp number is the chrome's contact setting (getChromeSettings(), tag `settings`). The CRM revalidates
// `pages` when it publishes the page's sections, its FAQ or their photos.
import 'server-only';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { unstable_cache } from 'next/cache';
import { db } from '@/server/db/client';
import { faqs, media, pageSections, type L10n } from '@/server/db/schema';
import type { BookingRules, BookingZone, Weekday } from '@/lib/site/diaspora-booking';
import { LISTS, listItems } from '@/lib/site/content-lists';
import { pickL10n, type Locale } from '@/lib/site/l10n';
import type { JourneyStep } from '@/components/site/diaspora/journey';
import type { MediaRef } from './menu';

export const DIASPORA_TAGS = ['pages'];

/** A photo with the alt text the page gives it (the section's own, else media.alt). */
export type DiasporaImage = MediaRef & { alt: string };

export type InvestmentPath = {
  image: DiasporaImage | null;
  objectPosition: string | null;
  title: string;
  text: string;
  cta: string;
  /** English route, e.g. "/properties?completion=ready". */
  href: string;
};

export type DiasporaData = {
  hero: DiasporaImage | null;
  /** The hero's promises and "Documents you may need": card groups the CRM manages (src/lib/site/content-lists.ts). */
  features: { icon: string; title: string; text: string }[];
  documents: string[];
  steps: JourneyStep[];
  book: BookingRules & { image: DiasporaImage | null; zones: BookingZone[] };
  handover: DiasporaImage | null;
  paths: InvestmentPath[];
  faqs: { question: string; answer: string }[];
  /** "Read the full diaspora checklist →" (English route). */
  checklistHref: string;
};

type Content = Record<string, unknown>;
const WEEKDAYS: readonly Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const isObject = (v: unknown): v is Content => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const l10n = (v: unknown): L10n | null => (isObject(v) && typeof v.en === 'string' ? (v as L10n) : null);

async function loadDiaspora(locale: Locale): Promise<DiasporaData> {
  const [sectionRows, faqRows] = await Promise.all([
    db
      .select({ key: pageSections.key, content: pageSections.content })
      .from(pageSections)
      .where(and(eq(pageSections.pageKey, 'diaspora'), eq(pageSections.visible, true))),
    db
      .select({ question: faqs.question, answer: faqs.answer })
      .from(faqs)
      .where(and(eq(faqs.pageKey, 'diaspora'), eq(faqs.visible, true)))
      .orderBy(asc(faqs.sort), asc(faqs.id)),
  ]);
  const section = new Map(sectionRows.map((s) => [s.key, isObject(s.content) ? s.content : {}]));
  const s = (key: string): Content => section.get(key) ?? {};
  const text = (v: unknown) => pickL10n(l10n(v), locale);

  const pathItems = list(s('paths').items).filter(isObject);
  const mediaIds = [
    str(s('hero').image),
    str(s('book').image),
    str(s('handover').image),
    ...pathItems.map((p) => str(p.image)),
  ].filter((id): id is string => !!id);
  const mediaRows = mediaIds.length
    ? await db
        .select({ id: media.id, url: media.url, width: media.width, height: media.height, alt: media.alt })
        .from(media)
        .where(inArray(media.id, [...new Set(mediaIds)]))
    : [];
  const byId = new Map(mediaRows.map((m) => [m.id, m]));
  /** The photo of `content.image`, with `content.imageAlt` or the photo's own alt. */
  const image = (content: Content): DiasporaImage | null => {
    const m = byId.get(str(content.image) ?? '');
    if (!m) return null;
    const alt = l10n(content.imageAlt) ?? m.alt;
    return { url: m.url, width: m.width, height: m.height, alt: pickL10n(alt, locale) };
  };

  const book = s('book');
  const zones = list(book.zones).flatMap((z): BookingZone[] =>
    isObject(z) && str(z.city) && str(z.timeZone)
      ? [{ city: str(z.city)!, label: str(z.label) ?? '', timeZone: str(z.timeZone)!, country: str(z.country) ?? '' }]
      : [],
  );
  const slots = list(book.slots)
    .filter((t): t is string => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t))
    .sort();
  const callDays = list(book.callDays).filter((d): d is Weekday => WEEKDAYS.includes(d as Weekday));

  return {
    hero: image(s('hero')),
    features: listItems(LISTS['diaspora.features'], s('hero').features, locale).map((f) => ({
      icon: f.icon!,
      title: f.title!,
      text: f.text!,
    })),
    documents: listItems(LISTS['diaspora.documents'], s('journey').documents, locale).map((d) => d.text!),
    steps: list(s('journey').steps)
      .filter(isObject)
      .map((step) => ({
        title: text(step.title),
        text: text(step.text),
        receive: list(step.receive).map(text).filter(Boolean),
      })),
    book: {
      image: image(book),
      zones,
      slots,
      callDays,
      daysShown: typeof book.daysShown === 'number' && book.daysShown > 0 ? Math.min(book.daysShown, 14) : 5,
    },
    handover: image(s('handover')),
    paths: pathItems.map((p) => ({
      image: image(p),
      objectPosition: str(p.objectPosition),
      title: text(p.title),
      text: text(p.text),
      cta: text(p.cta),
      href: str(p.href) ?? '/properties',
    })),
    faqs: faqRows.map((f) => ({ question: pickL10n(f.question, locale), answer: pickL10n(f.answer, locale) })),
    checklistHref: str(s('faq').checklistHref) ?? '/#insights',
  };
}

/** The Diaspora page's data in `locale`, cached across requests and builds until the CRM revalidates `pages`. */
export const getDiasporaPage = unstable_cache(loadDiaspora, ['site-diaspora'], { tags: DIASPORA_TAGS });
