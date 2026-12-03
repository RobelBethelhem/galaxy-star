// A dropdown's photo card photo (Menu, about & careers; not in the design: an approved addition, docs/qa/crm-company/
// README.md). The upload goes through the media pipeline (src/server/media/upload.ts: the type read from the content,
// re-encoded to WebP without metadata, at most 2560 px) into the media library, with its alt text (required) and an
// audit event; the menu shows it once "Publish changes" writes it into the item's photo card (manage.ts).
import 'server-only';
import { eq } from 'drizzle-orm';
import * as z from 'zod';
import { audit } from '@/server/audit';
import type { CrmUser } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { Database } from '@/server/db/types';
import { FORBIDDEN, invalid, type Refused } from '@/server/leads/manage';
import { preparePhoto, storeFile, type UploadedFile } from '@/server/media/upload';

export type MenuPhotoOutcome =
  | { ok: true; status: 201; message: string; photo: { id: string; url: string; width: number; height: number } }
  | Refused;

const altText = z
  .string({ error: 'Describe the photo for people who can’t see it (alt text).' })
  .trim()
  .min(3, 'Describe the photo for people who can’t see it (alt text).')
  .max(160, 'Alt text is 160 characters at most.');

/** Stores a photo for menu item `itemId`'s photo card; answers the media to put in the draft. */
export async function uploadMenuPhoto(
  db: Database,
  user: CrmUser,
  itemId: number,
  file: UploadedFile | null,
  alt: unknown,
  now = new Date(),
): Promise<MenuPhotoOutcome> {
  if (!can(user, 'content.edit')) return FORBIDDEN;
  const altParsed = altText.safeParse(alt);
  if (!altParsed.success)
    return invalid(altParsed.error.issues[0]!.message, { alt: altParsed.error.issues[0]!.message });
  if (!file) return invalid('Choose a photo to upload.', { file: 'Choose a photo.' });
  const [item] = await db
    .select({ id: t.menuItems.id, label: t.menuItems.label, kind: t.menuItems.kind })
    .from(t.menuItems)
    .where(eq(t.menuItems.id, itemId));
  if (!item || item.kind !== 'dropdown') {
    return { ok: false, status: 404, error: 'not_found', message: 'This dropdown no longer exists.' };
  }
  const photo = await preparePhoto(file);
  if (!photo.ok) return { ok: false, status: 400, error: photo.error, message: photo.message };
  const stored = await storeFile('menu', 'webp', photo.data);
  try {
    await db.transaction(async (tx) => {
      await tx.insert(t.media).values({
        id: stored.id,
        url: stored.url,
        pathname: stored.pathname,
        kind: 'image',
        mime: 'image/webp',
        width: photo.width,
        height: photo.height,
        bytes: stored.bytes,
        alt: { en: altParsed.data },
        folder: 'menu',
        approvedForWeb: true,
        uploadedBy: user.actor.id,
        createdAt: now,
        updatedAt: now,
      });
      await audit(tx, {
        actorId: user.actor.id,
        action: 'media.uploaded',
        entity: 'media',
        entityId: stored.id,
        after: {
          kind: 'photo',
          menuItem: item.label.en,
          name: file.name.slice(0, 120),
          bytes: stored.bytes,
          width: photo.width,
          height: photo.height,
        },
        ip: user.ip,
        at: now,
      });
    });
  } catch (e) {
    await stored.discard();
    throw e;
  }
  return {
    ok: true,
    status: 201,
    message: 'Photo uploaded · publish to show it in the menu',
    photo: { id: stored.id, url: stored.url, width: photo.width, height: photo.height },
  };
}
