// site_settings `copy` as stored: the website's published wordings, per language (the design's text → the wording
// shown instead). Read by the website (src/server/queries/copy.ts, cached) and the CRM's "Page text" (./manage.ts).
import 'server-only';
import { eq } from 'drizzle-orm';
import type { CopyStore } from '@/lib/copy/text';
import { siteSettings } from '@/server/db/schema';
import type { DbOrTx } from '@/server/db/types';

export const COPY_TAG = 'copy';
export const COPY_KEY = 'copy';

/** Only strings, per language; an empty store before anything is published. */
export async function readCopyStore(conn: DbOrTx): Promise<CopyStore> {
  const [row] = await conn
    .select({ content: siteSettings.content })
    .from(siteSettings)
    .where(eq(siteSettings.key, COPY_KEY));
  const content = (row?.content ?? {}) as Record<string, unknown>;
  const store: CopyStore = {};
  for (const locale of ['en', 'am'] as const) {
    const saved = content[locale];
    if (!saved || typeof saved !== 'object') continue;
    const words: Record<string, string> = {};
    for (const [k, v] of Object.entries(saved as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) words[k] = v;
    }
    store[locale] = words;
  }
  return store;
}
