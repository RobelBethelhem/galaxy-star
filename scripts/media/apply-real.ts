// Puts the owner's real media (docs/real-media.md) into an existing database without a reset, as the seed does on a
// fresh one: copies data/media/real into MEDIA_ROOT/real, adds or refreshes their media rows (by pathname, so the ids
// stay), and applies the placement: Home's slots (seed-mappings HOME_SECTIONS' `real/<file>` values, the other slots
// untouched), and each REAL_PROJECT_MEDIA project's cover, gallery and media library. Running it again changes nothing.
//   pnpm media:real:apply           (the dev database; `--test` for the test database)
// The website caches its reads: the running dev server shows the change after the next CRM publish of Home or the
// project, or after a restart (see docs/real-media.md).
import { and, eq, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { isAbsolute, resolve } from 'node:path';
import * as t from '../../src/server/db/schema/index.ts';
import { connect, databaseUrl } from '../lib/db.ts';
import { ROOT, refuseInProduction } from '../lib/env.ts';
import { PAGE_SECTIONS } from '../seed-mappings.ts';
import {
  REAL_FOLDER,
  REAL_PROJECT_MEDIA,
  copyRealFile,
  readRealManifest,
  realMediaRow,
  realPathname,
  realSectionRefs,
} from './real-media.ts';

refuseInProduction('apply the real media');
const target = process.argv.includes('--test') ? 'test' : 'dev';
const manifest = readRealManifest();
if (!manifest.length) throw new Error('No data/media/real/manifest.json: run `pnpm media:real` first.');

const mediaRootEnv = process.env.MEDIA_ROOT ?? './storage/media';
const mediaRoot = isAbsolute(mediaRootEnv) ? mediaRootEnv : resolve(ROOT, mediaRootEnv);

const conn = connect(databaseUrl(target));
try {
  for (const r of manifest) copyRealFile(r, mediaRoot);
  const summary = await conn.db.transaction(async (tx) => {
    // ── Media rows ──
    const existing = new Map(
      (
        await tx
          .select({ id: t.media.id, pathname: t.media.pathname })
          .from(t.media)
          .where(eq(t.media.folder, REAL_FOLDER))
      ).map((m) => [m.pathname, m.id]),
    );
    const idOf = new Map<string, string>();
    let added = 0;
    for (const r of manifest) {
      const known = existing.get(realPathname(r.file));
      const id = known ?? randomUUID();
      idOf.set(r.file, id);
      const row = realMediaRow(r, id);
      if (known) await tx.update(t.media).set(row).where(eq(t.media.id, id));
      else {
        await tx.insert(t.media).values(row);
        added++;
      }
    }
    const ref = (file: string) => {
      const id = idOf.get(file);
      if (!id) throw new Error(`Not in data/media/real/manifest.json: ${file}`);
      return id;
    };

    // ── Projects: cover, gallery, media library ──
    const projects: string[] = [];
    for (const [projectId, m] of Object.entries(REAL_PROJECT_MEDIA)) {
      const [p] = await tx
        .select({ id: t.projects.id, launch: t.projects.launch })
        .from(t.projects)
        .where(eq(t.projects.id, projectId));
      if (!p) {
        console.warn(`No project ${projectId}: skipped.`);
        continue;
      }
      await tx
        .update(t.media)
        .set({ projectId })
        .where(inArray(t.media.id, m.library.map(ref)));
      // The cover is described by its own alt text: the sample's spotlight alt ("… pool club") goes.
      const { imageAlt: _sampleAlt, ...launch } = p.launch ?? {};
      await tx
        .update(t.projects)
        .set({ coverMediaId: ref(m.cover), ...(p.launch && { launch }) })
        .where(eq(t.projects.id, projectId));
      await tx.delete(t.projectImages).where(eq(t.projectImages.projectId, projectId));
      await tx
        .insert(t.projectImages)
        .values([...new Set(m.gallery)].map((file, sort) => ({ projectId, mediaId: ref(file), sort })));
      projects.push(`${projectId} (cover + ${m.gallery.length} gallery photos)`);
    }

    // ── Page sections: only the slots that name a real file ──
    const slots: string[] = [];
    for (const [pageKey, sections] of Object.entries(PAGE_SECTIONS)) {
      for (const section of sections) {
        const refs = realSectionRefs(section.content);
        if (!refs.length) continue;
        const [row] = await tx
          .select({ id: t.pageSections.id, content: t.pageSections.content })
          .from(t.pageSections)
          .where(and(eq(t.pageSections.pageKey, pageKey), eq(t.pageSections.key, section.key)));
        if (!row) {
          console.warn(`No page section ${pageKey}/${section.key}: skipped.`);
          continue;
        }
        const content = structuredClone((row.content ?? {}) as Record<string, unknown>);
        for (const { path, file } of refs) {
          setAt(content, path, ref(file));
          slots.push(`${pageKey}/${section.key}.${path.join('.')}`);
        }
        await tx.update(t.pageSections).set({ content }).where(eq(t.pageSections.id, row.id));
      }
    }
    return { added, refreshed: manifest.length - added, projects, slots };
  });

  console.log(`Media: ${summary.added} added, ${summary.refreshed} refreshed (MEDIA_ROOT/${REAL_FOLDER}).`);
  console.log(`Projects: ${summary.projects.join(', ') || 'none'}.`);
  console.log(`Page slots: ${summary.slots.join(', ') || 'none'}.`);
} finally {
  await conn.close();
}

/** Sets `value` at `path` (object keys and array indexes) inside `root`, creating nothing that is missing. */
function setAt(root: Record<string, unknown>, path: (string | number)[], value: string): void {
  let node: unknown = root;
  for (const key of path.slice(0, -1)) {
    node = (node as Record<string | number, unknown> | undefined)?.[key];
    if (!node || typeof node !== 'object') throw new Error(`Page section path not found: ${path.join('.')}`);
  }
  (node as Record<string | number, unknown>)[path.at(-1)!] = value;
}
