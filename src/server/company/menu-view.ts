// The top menu as CrmCompany's editor shows it (src/server/company/screen.ts), apart from the screen's loader so the
// database tests can build the same view without the website's cached queries.
import 'server-only';
import { OPENS_OPTIONS, type MenuItemView } from '@/lib/crm/company';
import { destinationToHref } from '@/lib/destinations';
import type * as t from '@/server/db/schema';

const en = (v: unknown): string =>
  typeof v === 'string'
    ? v
    : v && typeof v === 'object' && typeof (v as { en?: unknown }).en === 'string'
      ? (v as { en: string }).en
      : '';

/**
 * The top menu as the editor shows it (every row, in order): each link's "Opens" option found from its route, its
 * stored route and icon kept for "Publish changes" (src/server/company/manage.ts).
 */
export function menuViews(
  rows: (typeof t.menuItems.$inferSelect)[],
  slugs: ReadonlyMap<string, string>,
  imageUrl: ReadonlyMap<string, string>,
): MenuItemView[] {
  const codeOf = new Map<string, string>();
  for (const [code] of OPENS_OPTIONS) {
    try {
      const href = destinationToHref(code, { projectSlug: (id) => slugs.get(id), articleSlug: () => undefined });
      if (!codeOf.has(href)) codeOf.set(href, code);
    } catch {
      // A project the database no longer has: its option opens nothing yet.
    }
  }
  return rows.map((r) => {
    const fc = r.kind === 'dropdown' ? r.featureCard : null;
    return {
      id: r.id,
      label: en(r.label),
      kind: r.kind === 'dropdown' ? ('drop' as const) : ('link' as const),
      vis: r.visible,
      img: fc ? ((fc.imageMediaId ? imageUrl.get(fc.imageMediaId) : fc.image) ?? null) : null,
      imageId: fc?.imageMediaId ?? null,
      fk: fc?.kicker ?? '',
      ft: fc?.title ?? '',
      cols:
        r.kind === 'dropdown'
          ? (r.columns ?? []).map((c) => ({
              title: c.title,
              links: c.links.map((l) => ({
                label: l.label,
                sub: l.sub ?? '',
                to: codeOf.get(l.href) ?? '',
                href: l.href,
                ...(l.icon && { icon: l.icon }),
              })),
            }))
          : [],
    };
  });
}
