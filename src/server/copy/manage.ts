// Home & pages' "Page text" (an approved addition to design/CrmWebsite.dc.html): the website's wording, reworded per
// language. The pages keep the design's copy in their markup; a published wording replaces that exact text wherever
// the website shows it (src/lib/copy/runtime.ts), in English, in Amharic, or both (Amharic falls back to the English
// wording, then to the design's text).
// - Stored in site_settings `copy`: per language, the design's text → the wording (src/server/queries/copy.ts).
// - `saveCopy` publishes a batch of changes at once: only what differs is written, audited as `page_text.changed`
//   with each text's old and new wording, then the website's `copy` tag is refreshed, so every page shows it on its
//   next request. An empty wording (or the design's own text) removes it: the website shows the design's text again.
// - Website content & media edit (Super Admin, Marketing, Content Editor); "View as" is read-only.
import 'server-only';
import { eq } from 'drizzle-orm';
import { revalidateTag } from 'next/cache';
import * as z from 'zod';
import { COPY_LIMITS, type CopyChange } from '@/lib/crm/page-text';
import { copyKey, isWording, type CopyLocale, type CopyStore } from '@/lib/copy/text';
import { audit } from '@/server/audit';
import type { CrmUser } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { Database } from '@/server/db/types';
import { FORBIDDEN, invalid } from '@/server/leads/manage';
import { COPY_KEY, COPY_TAG, readCopyStore } from './store';
import type { PublishOutcome } from '@/server/website/publish';

type Revalidator = (tags: readonly string[]) => void;
const nextRevalidator: Revalidator = (tags) => {
  for (const tag of tags) {
    try {
      revalidateTag(tag, { expire: 0 });
    } catch (e) {
      if (!process.env.VITEST)
        console.warn(`[page text] could not refresh "${tag}":`, e instanceof Error ? e.message : e);
    }
  }
};
let revalidator: Revalidator = nextRevalidator;
/** Tests: record the refreshes instead (pass nothing to restore Next.js's). */
export function setCopyRevalidator(fn?: Revalidator): void {
  revalidator = fn ?? nextRevalidator;
}

/** A wording as stored: one line (the website shows it in the design's element), without control characters. */
const tidy = (s: string): string =>
  s
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();

const wording = z
  .string()
  .max(COPY_LIMITS.wording, `A wording can have ${COPY_LIMITS.wording} characters at most.`)
  .nullable()
  .optional();
const copySchema = z
  .object({
    changes: z
      .array(
        z
          .object({
            text: z
              .string()
              .trim()
              .min(1, 'Write the text as the website shows it.')
              .max(COPY_LIMITS.text, `A text can have ${COPY_LIMITS.text} characters at most.`),
            en: wording,
            am: wording,
          })
          .strict(),
      )
      .min(1, 'Nothing to publish.')
      .max(COPY_LIMITS.changes, `Publish ${COPY_LIMITS.changes} texts at most at a time.`),
  })
  .strict();

const LANGUAGE: Record<CopyLocale, string> = { en: 'English', am: 'Amharic' };
type Changed = { text: string; language: string; from: string | null; to: string | null };

/** "Publish": the changed wordings, audited, then the website refreshed. */
export async function saveCopy(db: Database, user: CrmUser, body: unknown, now = new Date()): Promise<PublishOutcome> {
  if (!can(user, 'content.edit')) return FORBIDDEN;
  const parsed = copySchema.safeParse(body ?? {});
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) errors[issue.path.join('.')] ??= issue.message;
    const first = Object.values(errors)[0];
    return invalid(first && !/^Invalid|^Unrecognized/.test(first) ? first : 'These texts could not be read.', errors);
  }
  const changes: CopyChange[] = parsed.data.changes.map((c) => ({ ...c, text: copyKey(c.text) }));
  const noLetters = changes.findIndex((c) => !isWording(c.text));
  if (noLetters >= 0) {
    return invalid('A text needs at least one letter: numbers and symbols alone are not reworded.', {
      [`changes.${noLetters}.text`]: 'A text needs at least one letter.',
    });
  }

  const changed = await db.transaction(async (tx) => {
    // Lock the row (when there is one) so two editors' batches merge instead of one replacing the other.
    await tx
      .select({ key: t.siteSettings.key })
      .from(t.siteSettings)
      .where(eq(t.siteSettings.key, COPY_KEY))
      .for('update');
    const store: CopyStore = await readCopyStore(tx);
    const next: Record<CopyLocale, Record<string, string>> = { en: { ...store.en }, am: { ...store.am } };
    const list: Changed[] = [];
    for (const change of changes) {
      for (const locale of ['en', 'am'] as const) {
        const given = change[locale];
        if (given === undefined) continue;
        const to = tidy(given ?? '');
        // The design's own text in English is no rewording.
        const value = to && !(locale === 'en' && to === change.text) ? to : null;
        const from = next[locale][change.text] ?? null;
        if (from === value) continue;
        if (value === null) delete next[locale][change.text];
        else next[locale][change.text] = value;
        list.push({ text: change.text, language: LANGUAGE[locale], from, to: value });
      }
    }
    if (!list.length) return list;
    const content = { en: next.en, am: next.am };
    await tx
      .insert(t.siteSettings)
      .values({ key: COPY_KEY, content, updatedBy: user.actor.id, createdAt: now, updatedAt: now })
      .onDuplicateKeyUpdate({ set: { content, draft: null, updatedBy: user.actor.id, updatedAt: now } });
    await audit(tx, {
      actorId: user.actor.id,
      action: 'page_text.changed',
      entity: 'site_setting',
      entityId: COPY_KEY,
      before: { texts: list.map((c) => ({ text: c.text, language: c.language, wording: c.from })) },
      after: { count: list.length, texts: list.map((c) => ({ text: c.text, language: c.language, wording: c.to })) },
      ip: user.ip,
      at: now,
    });
    return list;
  });

  if (!changed.length) {
    return { ok: true, unchanged: true, message: 'Nothing to publish: the website already shows these texts.' };
  }
  revalidator([COPY_TAG]);
  const texts = new Set(changed.map((c) => c.text)).size;
  return {
    ok: true,
    message: `Published to the website: ${texts} ${texts === 1 ? 'text' : 'texts'}. Reload the page to see ${texts === 1 ? 'it' : 'them'}.`,
  };
}
