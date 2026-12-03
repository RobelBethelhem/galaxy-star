// The site menu (desktop mega menu, Amharic nav, phone drawer) and the settings the chrome shows.
// Cached across requests and builds; the CRM calls revalidateTag('menu') / revalidateTag('settings') on publish.
import 'server-only';
import { asc, eq, inArray } from 'drizzle-orm';
import { unstable_cache } from 'next/cache';
import { db } from '@/server/db/client';
import { socialLinksOf, type SocialLinks } from '@/lib/site/social';
import { media, menuItems, siteSettings, type L10n, type MenuColumn } from '@/server/db/schema';

export const MENU_TAG = 'menu';
export const SETTINGS_TAG = 'settings';

/** A stored image as the website renders it (MediaImage). */
export type MediaRef = { url: string; width: number | null; height: number | null };

export type MenuCard = {
  image: MediaRef | null;
  objectPosition: string | null;
  kicker: string;
  title: string;
  cta: string | null;
  href: string;
};

export type MenuItem = {
  id: number;
  label: L10n;
  /** The phone drawer's label (falls back to `label`). */
  drawerLabel: L10n | null;
  kind: 'dropdown' | 'link';
  /** English route, e.g. "/properties" or "/#contact" (localised when rendered). */
  href: string;
  columns: MenuColumn[];
  card: MenuCard | null;
};

/** Visible menu items in order, with each photo card's image resolved. */
export const getMenu = unstable_cache(
  async (): Promise<MenuItem[]> => {
    const rows = await db
      .select()
      .from(menuItems)
      .where(eq(menuItems.visible, true))
      .orderBy(asc(menuItems.sort), asc(menuItems.id));
    const mediaIds = rows.flatMap((r) => (r.featureCard?.imageMediaId ? [r.featureCard.imageMediaId] : []));
    const images = mediaIds.length
      ? await db
          .select({ id: media.id, url: media.url, width: media.width, height: media.height })
          .from(media)
          .where(inArray(media.id, mediaIds))
      : [];
    const imageById = new Map(images.map(({ id, ...ref }) => [id, ref]));
    return rows.map((r) => {
      const fc = r.featureCard;
      const image = fc?.imageMediaId
        ? (imageById.get(fc.imageMediaId) ?? null)
        : fc?.image
          ? { url: fc.image, width: null, height: null }
          : null;
      return {
        id: r.id,
        label: r.label,
        drawerLabel: r.drawerLabel ?? null,
        kind: r.kind,
        href: r.href ?? '/',
        columns: r.kind === 'dropdown' ? (r.columns ?? []) : [],
        card:
          r.kind === 'dropdown' && fc
            ? {
                image,
                objectPosition: fc.objectPosition ?? null,
                kicker: fc.kicker,
                title: fc.title,
                cta: fc.cta ?? null,
                href: fc.href,
              }
            : null,
      };
    });
  },
  ['site-menu'],
  { tags: [MENU_TAG] },
);

export type QuickLink = { label: string; href: string };
export type ContactSettings = { phone: string; whatsapp: string; address: string; hours: string };
/** `social`: Home's footer icons' accounts (CrmWebsite "Footer & social links"; none until saved). */
export type ChromeSettings = { quickLinks: QuickLink[]; contact: ContactSettings; social: SocialLinks };

const CONTACT_FALLBACK: ContactSettings = {
  phone: '+251 [00 000 0000]',
  whatsapp: '+251 [00 000 0000]',
  address: '[Street address]',
  hours: '[Opening hours]',
};

/** The phone drawer's quick links and the contact details (placeholders until the client supplies them). */
export const getChromeSettings = unstable_cache(
  async (): Promise<ChromeSettings> => {
    const rows = await db
      .select({ key: siteSettings.key, content: siteSettings.content })
      .from(siteSettings)
      .where(inArray(siteSettings.key, ['nav.phone_quick_links', 'contact', 'social']));
    const byKey = new Map(rows.map((r) => [r.key, r.content]));
    const quick = byKey.get('nav.phone_quick_links');
    const contact = byKey.get('contact') as Partial<ContactSettings> | undefined;
    return {
      quickLinks: Array.isArray(quick)
        ? (quick as QuickLink[]).filter((q) => typeof q?.label === 'string' && typeof q?.href === 'string')
        : [],
      contact: { ...CONTACT_FALLBACK, ...contact },
      social: socialLinksOf(byKey.get('social')),
    };
  },
  ['site-chrome-settings'],
  { tags: [SETTINGS_TAG] },
);
