// A project's photos (CrmProjects' "Photos", an addition to the design in the editor's facts block): the cover first,
// then the project page's gallery (`project_images`, in order). The seed has every project's cover as its gallery's
// first photo; the editor keeps it that way: the first photo is the cover (`projects.cover_media_id`: the Projects page
// card, the launch spotlight, the project page's header and brochure), and all of them are the project page's gallery
// tiles. Saved with the editor's "Publish changes" (`saveProject`, src/server/projects/manage.ts), in its transaction,
// audited as `project.photos_changed`; the website is refreshed after it commits.
// Alt text is required for every photo. It is the photo's own (`media.alt`; `project_images` has no caption): a sample
// photo shared with a listing or another project shows the same description there, which stays true of the photo.
import 'server-only';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { LIMITS, type GalleryPhoto } from '@/lib/crm/projects';
import * as t from '@/server/db/schema';
import type { L10n } from '@/server/db/schema/_shared';
import type { DbOrTx, Tx } from '@/server/db/types';
import { invalid, type Refused } from '@/server/leads/manage';

/** The editor's photos: the cover first (also when the gallery doesn't have it yet), then the gallery. */
export async function projectGallery(
  db: DbOrTx,
  projectId: string,
  coverMediaId: string | null,
): Promise<GalleryPhoto[]> {
  const rows = await db
    .select({ id: t.media.id, url: t.media.url, width: t.media.width, height: t.media.height, alt: t.media.alt })
    .from(t.projectImages)
    .innerJoin(t.media, eq(t.media.id, t.projectImages.mediaId))
    .where(eq(t.projectImages.projectId, projectId))
    .orderBy(asc(t.projectImages.sort), asc(t.projectImages.mediaId));
  const photos = rows.map((r) => ({ id: r.id, url: r.url, width: r.width, height: r.height, alt: r.alt?.en ?? '' }));
  if (!coverMediaId) return photos;
  const at = photos.findIndex((p) => p.id === coverMediaId);
  if (at === 0) return photos;
  if (at > 0) return [photos[at]!, ...photos.filter((_, i) => i !== at)];
  const [cover] = await db
    .select({ id: t.media.id, url: t.media.url, width: t.media.width, height: t.media.height, alt: t.media.alt })
    .from(t.media)
    .where(eq(t.media.id, coverMediaId));
  return cover ? [{ ...cover, alt: cover.alt?.en ?? '' }, ...photos] : photos;
}

/** What the gallery's save wrote: the audit event's `after`, and the new cover (null: no photo left). */
export type GallerySaved = { event: Record<string, unknown>; before: string[]; cover: string | null } | null;

/**
 * Writes the photos in the editor's order (the first is the cover), with their alt text, inside `saveProject`'s
 * transaction. Answers a refusal, `null` when nothing changed, or what changed (the caller audits it and sets the cover).
 * A photo may be one the project already shows (its gallery or cover) or an image of the project's own (an upload,
 * `media.project_id`).
 */
export async function writeGallery(
  tx: Tx,
  p: { id: string; coverMediaId: string | null; published: boolean },
  photos: { id: string; alt: string }[],
  now: Date,
): Promise<Refused | GallerySaved> {
  const errors: Record<string, string> = {};
  if (photos.length > LIMITS.gallery) errors.photos = `A project shows ${LIMITS.gallery} photos at most.`;
  if (new Set(photos.map((x) => x.id)).size !== photos.length) errors.photos = 'A photo is listed twice.';
  for (const x of photos) {
    if (!x.alt) errors[`photo:${x.id}`] = 'Describe this photo (alt text).';
    else if (x.alt.length > LIMITS.alt) errors[`photo:${x.id}`] = `Keep it to ${LIMITS.alt} characters.`;
  }
  if (Object.keys(errors).length) {
    return invalid(
      errors.photos ??
        (Object.keys(errors).some((k) => k.startsWith('photo:'))
          ? 'Every photo needs alt text: describe what it shows.'
          : Object.values(errors)[0]!),
      errors,
    );
  }
  if (!photos.length && p.published) {
    return invalid('A project on the website needs a cover photo: keep at least one photo, or unpublish it first.', {
      photos: 'Keep at least one photo.',
    });
  }

  await tx.select({ id: t.projects.id }).from(t.projects).where(eq(t.projects.id, p.id)).for('update');
  const current = await projectGallery(tx, p.id, p.coverMediaId);
  const known = new Map(current.map((x) => [x.id, x]));
  const ids = photos.map((x) => x.id);
  const fresh = ids.filter((m) => !known.has(m));
  const uploads = fresh.length
    ? await tx
        .select({ id: t.media.id })
        .from(t.media)
        .where(and(inArray(t.media.id, fresh), eq(t.media.projectId, p.id), eq(t.media.kind, 'image')))
    : [];
  if (uploads.length !== fresh.length) {
    return invalid('A photo is no longer available: reload the page and try again.', { photos: 'Reload the page.' });
  }
  // The stored alt text (with its Amharic version, kept when the English one changes).
  const storedAlt = new Map<string, L10n | null>(
    ids.length
      ? (await tx.select({ id: t.media.id, alt: t.media.alt }).from(t.media).where(inArray(t.media.id, ids))).map(
          (m) => [m.id, m.alt],
        )
      : [],
  );

  const before = current.map((x) => x.id);
  const reordered = ids.join() !== before.join();
  const altChanged = photos.filter((x) => x.alt !== (storedAlt.get(x.id)?.en ?? ''));
  // The gallery as the website has it (project_images), to know whether it must be rewritten.
  const stored = await tx
    .select({ mediaId: t.projectImages.mediaId })
    .from(t.projectImages)
    .where(eq(t.projectImages.projectId, p.id))
    .orderBy(asc(t.projectImages.sort), asc(t.projectImages.mediaId));
  const galleryChanged = stored.map((r) => r.mediaId).join() !== ids.join();
  const cover = ids[0] ?? null;
  if (!reordered && !altChanged.length && !galleryChanged && cover === p.coverMediaId) return null;

  if (galleryChanged) {
    await tx.delete(t.projectImages).where(eq(t.projectImages.projectId, p.id));
    if (ids.length) {
      await tx.insert(t.projectImages).values(ids.map((mediaId, sort) => ({ projectId: p.id, mediaId, sort })));
    }
  }
  for (const x of altChanged) {
    const old = storedAlt.get(x.id) ?? null;
    await tx
      .update(t.media)
      .set({ alt: { ...(old ?? {}), en: x.alt }, updatedAt: now })
      .where(eq(t.media.id, x.id));
  }
  return {
    before,
    cover,
    event: {
      count: ids.length,
      added: ids.filter((m) => !before.includes(m)).length,
      removed: before.filter((m) => !ids.includes(m)).length,
      cover: cover !== (before[0] ?? null),
      reordered,
      alt: altChanged.length > 0,
      photos: ids,
    },
  };
}
