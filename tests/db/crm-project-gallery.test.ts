// Projects' photos against the test database (CrmProjects' "Photos", an addition in the editor's facts block): the
// editor's list (the cover first, then the gallery), "Publish changes" with the photos in order: uploads attached with
// their alt text (required), removed, reordered, a new cover (`projects.cover_media_id` = the first photo), audited as
// `project.photos_changed` and worded in the audit log, the website refreshed; refusals (alt text, another project's
// photo, an empty gallery on a published project, roles that only view); the cleanup keeps gallery photos and removes
// uploads nobody kept. Rebuilds DATABASE_URL_TEST before it starts.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, asc, desc, eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { connect, databaseUrl, dropEverything, runMigrations, type Connection } from '../../scripts/lib/db';
import { seed } from '../../scripts/seed';
import { DEFAULT_PROJECTS_QUERY } from '../../src/lib/crm/projects';
import { DEFAULT_REPORTS_QUERY } from '../../src/lib/crm/reports';
import type { CrmUser } from '../../src/server/auth/guards';
import type { Role } from '../../src/server/auth/permissions';
import * as t from '../../src/server/db/schema';
import { setWebsiteRevalidator } from '../../src/server/inventory/website';
import { removeUnusedUploads } from '../../src/server/media/cleanup';
import type { UploadedFile } from '../../src/server/media/upload';
import { saveProject, uploadProjectPhoto, type ProjectOutcome } from '../../src/server/projects/manage';
import { loadProjects } from '../../src/server/projects/screen';
import { auditPage } from '../../src/server/reports/audit-log';
import { makeStaff } from '../support/crm-auth';

const NOW = new Date();
const DAY = 86_400_000;
let conn: Connection;
let mediaRoot: string;
const refreshed: string[][] = [];
const env = { media: process.env.MEDIA_ROOT };

beforeAll(async () => {
  mediaRoot = mkdtempSync(join(tmpdir(), 'gs-media-gallery-'));
  process.env.MEDIA_ROOT = mediaRoot;
  setWebsiteRevalidator((tags) => refreshed.push([...tags]));
  conn = connect(databaseUrl('test'));
  await dropEverything(conn);
  await runMigrations(conn);
  await seed(conn);
});
afterAll(async () => {
  setWebsiteRevalidator();
  if (env.media === undefined) delete process.env.MEDIA_ROOT;
  else process.env.MEDIA_ROOT = env.media;
  await conn?.close();
  rmSync(mediaRoot, { recursive: true, force: true });
});
afterEach(() => {
  refreshed.length = 0;
});

const asUser = (u: { id: string; name: string; email: string; role: Role }, readOnly = false): CrmUser => ({
  id: u.id,
  role: u.role,
  readOnly,
  actor: { id: u.id, name: u.name, email: u.email, role: u.role },
  viewAs: null,
  sessionId: 'test',
  twoFactorEnabled: true,
  ip: '127.0.0.1',
});
async function crmUser(role: Role): Promise<CrmUser> {
  const u = await makeStaff(conn.db, role, { enrol: false });
  return asUser({ id: u.id, name: u.name, email: u.email, role });
}
const ok = <T extends { ok: boolean }>(r: T) => {
  expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
  return r as Extract<T, { ok: true }>;
};
const refused = (r: { ok: boolean }, status: number, error?: string) => {
  expect(r, JSON.stringify(r)).toMatchObject({ ok: false, status, ...(error && { error }) });
  return r as Extract<ProjectOutcome, { ok: false }>;
};
const project = async (id: string) => (await conn.db.select().from(t.projects).where(eq(t.projects.id, id)))[0]!;
/** The project page's gallery as stored: media IDs in order. */
const gallery = async (id: string) =>
  (
    await conn.db
      .select({ id: t.projectImages.mediaId })
      .from(t.projectImages)
      .where(eq(t.projectImages.projectId, id))
      .orderBy(asc(t.projectImages.sort))
  ).map((r) => r.id);
const editorPhotos = async (user: CrmUser, slug: string) =>
  (await loadProjects(conn.db, user, { ...DEFAULT_PROJECTS_QUERY, project: slug }, NOW)).selected!.gallery;
const auditOf = (entityId: string, action: string) =>
  conn.db
    .select()
    .from(t.auditEvents)
    .where(
      and(eq(t.auditEvents.entity, 'project'), eq(t.auditEvents.entityId, entityId), eq(t.auditEvents.action, action)),
    )
    .orderBy(desc(t.auditEvents.id));
async function jpeg(r = 90): Promise<UploadedFile> {
  const bytes = await sharp({ create: { width: 1800, height: 1200, channels: 3, background: { r, g: 110, b: 140 } } })
    .jpeg({ quality: 80 })
    .toBuffer();
  return { name: 'tower.jpg', type: 'image/jpeg', bytes: new Uint8Array(bytes) };
}

let editor: CrmUser;
let manager: CrmUser;
let marketing: CrmUser;
let viewer: CrmUser;
beforeAll(async () => {
  [editor, manager, marketing, viewer] = await Promise.all([
    crmUser('content_editor'),
    crmUser('sales_manager'),
    crmUser('marketing'),
    crmUser('viewer'),
  ]);
});

describe('the editor’s photos', () => {
  it('lists the cover first, then the gallery, with their alt text', async () => {
    const p = await project('sarbet');
    const photos = await editorPhotos(viewer, 'sarbet-heights');
    expect(photos.map((x) => x.id)).toEqual(await gallery('sarbet'));
    expect(photos[0]!.id).toBe(p.coverMediaId);
    expect(photos[0]).toMatchObject({
      alt: 'Contemporary apartment building façade',
      url: '/media/sample/gs-facade.jpg',
    });
    expect(photos.every((x) => x.alt && x.width)).toBe(true);
  });

  it('uploads photos, then publishes them with alt text, in order, the first as the cover', async () => {
    const before = await gallery('sarbet');
    const a = ok(await uploadProjectPhoto(conn.db, editor, 'sarbet', await jpeg(60))).photo!;
    const b = ok(await uploadProjectPhoto(conn.db, editor, 'sarbet', await jpeg(120))).photo!;
    // Nothing on the website until "Publish changes".
    expect(await gallery('sarbet')).toEqual(before);
    const alts = new Map((await editorPhotos(editor, 'sarbet-heights')).map((x) => [x.id, x.alt]));

    // Alt text is required for every photo.
    const noAlt = refused(
      await saveProject(conn.db, editor, 'sarbet', {
        gallery: [{ id: b.id, alt: '' }, ...before.map((id) => ({ id, alt: alts.get(id)! }))],
      }),
      400,
    );
    expect(noAlt.message).toBe('Every photo needs alt text: describe what it shows.');
    expect(noAlt.errors).toEqual({ [`photo:${b.id}`]: 'Describe this photo (alt text).' });

    // b first (the new cover), the old photos, a last; the second old photo removed.
    const next = [b.id, before[0]!, ...before.slice(2), a.id];
    const r = ok(
      await saveProject(conn.db, editor, 'sarbet', {
        gallery: next.map((id) => ({
          id,
          alt:
            id === b.id
              ? 'Tower at dusk from the park'
              : id === a.id
                ? 'Lobby with a double-height ceiling'
                : alts.get(id)!,
        })),
      }),
    );
    expect(r.message).toBe('Sarbet Heights published · Projects page updated');
    expect(await gallery('sarbet')).toEqual(next);
    expect((await project('sarbet')).coverMediaId).toBe(b.id);
    expect(refreshed).toContainEqual(['listings', 'projects']);
    const [m] = await conn.db.select({ alt: t.media.alt }).from(t.media).where(eq(t.media.id, b.id));
    expect(m!.alt).toEqual({ en: 'Tower at dusk from the park' });

    const [event] = await auditOf('sarbet', 'project.photos_changed');
    expect(event!.userId).toBe(editor.actor.id);
    expect(event!.before).toEqual({ photos: before });
    expect(event!.after).toMatchObject({
      count: next.length,
      added: 2,
      removed: 1,
      cover: true,
      reordered: true,
      alt: true,
      photos: next,
      name: 'Sarbet Heights',
    });
    const page = await auditPage(conn.db, { ...DEFAULT_REPORTS_QUERY, au: 'res', q: 'Sarbet' }, NOW);
    expect(page.rows.map((x) => `${x.act} · ${x.rec} · ${x.det}`)).toContain(
      'Photos · Sarbet Heights · 2 photos added · 1 removed · new cover · alt text',
    );

    // The editor shows them as saved; the same list again changes nothing.
    const now = await editorPhotos(editor, 'sarbet-heights');
    expect(now.map((x) => x.id)).toEqual(next);
    expect(now[0]!.alt).toBe('Tower at dusk from the park');
    const again = ok(
      await saveProject(conn.db, editor, 'sarbet', { gallery: now.map(({ id, alt }) => ({ id, alt })) }),
    );
    expect(again).toMatchObject({ message: 'Nothing to publish', unchanged: true });

    // "Make cover": an old photo back in front, the alt text of another changed (the Amharic text kept).
    await conn.db
      .update(t.media)
      .set({ alt: { en: 'Lobby with a double-height ceiling', am: 'ሎቢ' } })
      .where(eq(t.media.id, a.id));
    const back = [before[0]!, ...next.filter((id) => id !== before[0])];
    ok(
      await saveProject(conn.db, manager, 'sarbet', {
        gallery: back.map((id) => ({
          id,
          alt: id === a.id ? 'Lobby with a reception desk' : now.find((x) => x.id === id)!.alt,
        })),
      }),
    );
    expect((await project('sarbet')).coverMediaId).toBe(before[0]);
    expect(await gallery('sarbet')).toEqual(back);
    const [lobby] = await conn.db.select({ alt: t.media.alt }).from(t.media).where(eq(t.media.id, a.id));
    expect(lobby!.alt).toEqual({ en: 'Lobby with a reception desk', am: 'ሎቢ' });
    expect((await auditOf('sarbet', 'project.photos_changed'))[0]!.after).toMatchObject({
      added: 0,
      removed: 0,
      cover: true,
      alt: true,
    });

    // The cleanup keeps the photos the gallery shows, a day later too.
    expect(await removeUnusedUploads(conn.db, new Date(Date.now() + 2 * DAY))).toBe(0);
    expect(await gallery('sarbet')).toEqual(back);
  });

  it('refuses another project’s photo, an empty gallery while published, the cover and the photos together', async () => {
    const other = ok(await uploadProjectPhoto(conn.db, editor, 'lebu', await jpeg(30))).photo!;
    const current = await editorPhotos(editor, 'sarbet-heights');
    const list = current.map(({ id, alt }) => ({ id, alt }));
    refused(await saveProject(conn.db, editor, 'sarbet', { gallery: [...list, { id: other.id, alt: 'x' }] }), 400);
    const empty = refused(await saveProject(conn.db, editor, 'sarbet', { gallery: [] }), 400);
    expect(empty.errors).toEqual({ photos: 'Keep at least one photo.' });
    refused(await saveProject(conn.db, editor, 'sarbet', { gallery: [list[0]!, list[0]!] }), 400);
    refused(await saveProject(conn.db, editor, 'sarbet', { cover: list[1]!.id, gallery: list }), 400);
    // An unpublished project may have none (it needs a cover to be published again).
    ok(await saveProject(conn.db, editor, 'lebu', { published: false, gallery: [] }));
    expect(await gallery('lebu')).toEqual([]);
    expect((await project('lebu')).coverMediaId).toBeNull();
    refused(await saveProject(conn.db, editor, 'lebu', { published: true }), 409, 'not_ready');
    ok(
      await saveProject(conn.db, editor, 'lebu', {
        published: true,
        gallery: [{ id: other.id, alt: 'Lebu villas from the street' }],
      }),
    );
    expect(await project('lebu')).toMatchObject({ published: true, coverMediaId: other.id });
    expect(await gallery('lebu')).toEqual([other.id]);
    // Nothing of Sarbet's changed.
    expect((await editorPhotos(editor, 'sarbet-heights')).map((x) => x.id)).toEqual(list.map((x) => x.id));
  });

  it('is for the roles that edit projects', async () => {
    const list = (await editorPhotos(viewer, 'sarbet-heights')).map(({ id, alt }) => ({ id, alt }));
    const reversed = [...list].reverse();
    refused(await saveProject(conn.db, viewer, 'sarbet', { gallery: reversed }), 403);
    refused(await saveProject(conn.db, marketing, 'sarbet', { gallery: reversed }), 403);
    refused(await saveProject(conn.db, asUser({ ...editor.actor }, true), 'sarbet', { gallery: reversed }), 403);
    refused(await uploadProjectPhoto(conn.db, viewer, 'sarbet', await jpeg()), 403);
    expect(await gallery('sarbet')).toEqual(list.map((x) => x.id));
  });

  it('removes uploads no gallery kept after a day', async () => {
    const lost = ok(await uploadProjectPhoto(conn.db, editor, 'gerji', await jpeg(200))).photo!;
    expect(await removeUnusedUploads(conn.db, new Date(Date.now() + 2 * DAY))).toBeGreaterThanOrEqual(1);
    expect(await conn.db.select().from(t.media).where(eq(t.media.id, lost.id))).toEqual([]);
  });
});
