// Uploads nobody kept (POST /api/cron/cleanup, daily): Website listings uploads a photo as soon as it is chosen, and
// the photo joins the listing only with "Publish changes"; a discarded draft leaves the file behind. After a day, a
// listing upload (folder `listings`) that no listing shows (gallery, cover, link preview photo), and a plan file
// (folder `plans`) that no floor plan uses, and a project upload (folder `projects`: Projects' cover and site update
// photos) that no project shows (cover, gallery, site updates), is deleted with its file. Seeded and other media are
// never touched.
import 'server-only';
import { and, inArray, lt, sql } from 'drizzle-orm';
import * as t from '@/server/db/schema';
import type { Database } from '@/server/db/types';
import { deleteStored } from './upload';

const DAY = 86_400_000;

export async function removeUnusedUploads(db: Database, now = new Date()): Promise<number> {
  const before = new Date(now.getTime() - DAY);
  const unused = await db
    .select({ id: t.media.id, pathname: t.media.pathname })
    .from(t.media)
    .where(
      and(
        inArray(t.media.folder, ['listings', 'plans', 'projects']),
        lt(t.media.createdAt, before),
        sql`not exists (select 1 from listing_images li where li.media_id = ${t.media.id})`,
        sql`not exists (select 1 from listings l where l.cover_media_id = ${t.media.id} or l.og_media_id = ${t.media.id})`,
        sql`not exists (select 1 from floor_plans fp where fp.image_media_id = ${t.media.id})`,
        sql`not exists (select 1 from project_images pi where pi.media_id = ${t.media.id})`,
        sql`not exists (select 1 from projects p where p.cover_media_id = ${t.media.id} or p.brochure_media_id = ${t.media.id})`,
        sql`not exists (select 1 from site_updates su where json_contains(coalesce(su.photo_media_ids, json_array()), json_quote(${t.media.id})))`,
      ),
    )
    .limit(1000);
  if (!unused.length) return 0;
  await db.delete(t.media).where(
    inArray(
      t.media.id,
      unused.map((m) => m.id),
    ),
  );
  for (const m of unused) await deleteStored(m.pathname);
  return unused.length;
}
