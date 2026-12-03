// The pages' layouts as stored (`page_sections`: a part's `visible`, and the added parts, whose key starts with "x-"
// and whose `content` is an AddedPart; src/lib/site/page-layout.ts). Read by the website (src/server/queries/layout.ts,
// cached) and by the CRM's page editor (./layout.ts, ./screen.ts).
import 'server-only';
import { asc, eq, inArray } from 'drizzle-orm';
import {
  ADDED_KEY,
  ADDED_TYPES,
  COPY_FIELDS,
  EMPTY_COPY,
  LAYOUT_PAGES,
  PAGES,
  type AddedCopy,
  type AddedPart,
  type AddedType,
  type LayoutPage,
  type PageLayout,
  type PartPhoto,
} from '@/lib/site/page-layout';
import * as t from '@/server/db/schema';
import type { DbOrTx } from '@/server/db/types';

export const LAYOUT_TAG = 'layout';

const copyOf = (value: unknown): AddedCopy => {
  const saved = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const copy = { ...EMPTY_COPY };
  for (const f of COPY_FIELDS) if (typeof saved[f] === 'string') copy[f] = saved[f];
  return copy;
};

/** An added part from its row (null when the content is not one). */
export function addedPartOf(key: string, visible: boolean, content: unknown): AddedPart | null {
  if (!ADDED_KEY.test(key) || !content || typeof content !== 'object') return null;
  const c = content as Record<string, unknown>;
  if (!(ADDED_TYPES as readonly unknown[]).includes(c.type)) return null;
  const copy = (c.copy && typeof c.copy === 'object' ? c.copy : {}) as Record<string, unknown>;
  return {
    key,
    type: c.type as AddedType,
    after: typeof c.after === 'string' ? c.after : '',
    copy: { en: copyOf(copy.en), am: copyOf(copy.am) },
    href: typeof c.href === 'string' ? c.href : '',
    image: typeof c.image === 'string' && c.image ? c.image : null,
    visible,
  };
}

/** The layouts of the given pages (every page by default): hidden parts and added parts with their photos. */
export async function readLayouts(
  conn: DbOrTx,
  pages: readonly LayoutPage[] = LAYOUT_PAGES,
): Promise<Record<LayoutPage, PageLayout>> {
  const rows = await conn
    .select({
      pageKey: t.pageSections.pageKey,
      key: t.pageSections.key,
      visible: t.pageSections.visible,
      content: t.pageSections.content,
    })
    .from(t.pageSections)
    .where(inArray(t.pageSections.pageKey, [...pages]))
    .orderBy(asc(t.pageSections.sort), asc(t.pageSections.id));
  const layouts = Object.fromEntries(
    LAYOUT_PAGES.map((p) => [p, { hidden: [], added: [] } as PageLayout]),
  ) as unknown as Record<LayoutPage, PageLayout>;
  const imageIds = new Set<string>();
  for (const r of rows) {
    const layout = layouts[r.pageKey as LayoutPage];
    if (!layout) continue;
    if (ADDED_KEY.test(r.key)) {
      const part = addedPartOf(r.key, r.visible, r.content);
      if (!part) continue;
      if (part.image) imageIds.add(part.image);
      layout.added.push({ ...part, photo: null });
    } else if (!r.visible) layout.hidden.push(r.key);
  }
  // Hidden parts in the page's own order.
  for (const page of LAYOUT_PAGES) {
    const order = PAGES[page].parts.map((p) => p.key);
    const at = (key: string) => (order.includes(key) ? order.indexOf(key) : order.length);
    layouts[page].hidden.sort((a, b) => at(a) - at(b));
  }
  if (imageIds.size) {
    const media = await conn
      .select({ id: t.media.id, url: t.media.url, alt: t.media.alt, width: t.media.width, height: t.media.height })
      .from(t.media)
      .where(inArray(t.media.id, [...imageIds]));
    const photos = new Map<string, PartPhoto>(
      media.map((m) => [
        m.id,
        { url: m.url, alt: (m.alt as { en?: string } | null)?.en ?? '', width: m.width, height: m.height },
      ]),
    );
    for (const layout of Object.values(layouts)) {
      for (const a of layout.added) a.photo = a.image ? (photos.get(a.image) ?? null) : null;
    }
  }
  return layouts;
}

/** One page's layout. */
export async function readLayout(conn: DbOrTx, page: LayoutPage): Promise<PageLayout> {
  return (await readLayouts(conn, [page]))[page];
}

/** Does the page have its `pages` row (page_sections refers to it)? */
export async function hasPageRow(conn: DbOrTx, page: LayoutPage): Promise<boolean> {
  const [row] = await conn.select({ key: t.pages.key }).from(t.pages).where(eq(t.pages.key, page));
  return !!row;
}
