// Sites & locations (at the owner's request, 12 Nov 2026): the places the company builds or sells in ("Bole", "Ayat"),
// managed by staff, each with its point on the map (`sites`). A project is linked to its site (Projects › Overview ›
// "Site") and takes the site's name as its area; until it has an exact GPS location of its own, the website's maps
// show it at the site's point (src/lib/site/geo.ts `placeOf`).
// - `loadSites`: the screen: every site with the projects at it.
// - `saveSite`: a new site, or a site's new name or point. A renamed site renames the area of its projects (the
//   website's lists and filters read `projects.area`). Audited as `site.saved`.
// - `removeSite`: a site no project is at. Audited as `site.removed`.
// Each refreshes the website's cached pages. Properties & projects edit; "View as" is read-only.
import 'server-only';
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import * as z from 'zod';
import { GPS_HINT, gpsValue, validGps } from '@/lib/crm/gps';
import { SITE_LIMITS, type SiteOption, type SiteRow, type SitesData } from '@/lib/crm/sites';
import { slugify } from '@/lib/slug';
import { audit } from '@/server/audit';
import type { CrmUser } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { Database, DbOrTx } from '@/server/db/types';
import { refreshWebsite } from '@/server/inventory/website';
import { FORBIDDEN, conflict, invalid, type Refused } from '@/server/leads/manage';

export type SiteOutcome = { ok: true; status?: 200 | 201; message: string; id?: string; unchanged?: true } | Refused;

const SITE_NOT_FOUND: Refused = { ok: false, status: 404, error: 'not_found', message: 'This site no longer exists.' };

/** Every site, in its order then by name (the project editor's and the stand-alone home form's list). */
export async function siteOptions(db: DbOrTx): Promise<SiteOption[]> {
  const rows = await db.select().from(t.sites).orderBy(asc(t.sites.sort), asc(t.sites.name));
  return rows.map((s) => ({ id: s.id, name: s.name, lat: Number(s.lat), lng: Number(s.lng) }));
}

/** The screen. */
export async function loadSites(db: DbOrTx, user: CrmUser): Promise<SitesData> {
  const [sites, projects] = await Promise.all([
    siteOptions(db),
    db
      .select({ siteId: t.projects.siteId, name: t.projects.name })
      .from(t.projects)
      .where(sql`${t.projects.siteId} is not null`)
      .orderBy(asc(t.projects.sortOrder), asc(t.projects.name)),
  ]);
  const rows: SiteRow[] = sites.map((s) => ({
    ...s,
    projects: projects.filter((p) => p.siteId === s.id).map((p) => p.name),
  }));
  return { sites: rows, canEdit: can(user, 'catalogue.edit') };
}

const bodySchema = z
  .object({
    id: z.string().trim().min(1).max(32).optional(),
    name: z.string().trim().max(200).optional(),
    lat: z.number().finite().optional(),
    lng: z.number().finite().optional(),
    remove: z.boolean().optional(),
  })
  .strict();

/** POST /api/crm/sites: adds a site, changes one, or removes one (`remove`). */
export async function saveSite(db: Database, user: CrmUser, body: unknown, now = new Date()): Promise<SiteOutcome> {
  if (!can(user, 'catalogue.edit')) return FORBIDDEN;
  const parsed = bodySchema.safeParse(body ?? {});
  if (!parsed.success) return invalid('This site could not be read: reload the page and try again.');
  const b = parsed.data;
  if (b.remove) return b.id ? removeSite(db, user, b.id, now) : invalid('Choose the site to remove.');

  const errors: Record<string, string> = {};
  const name = (b.name ?? '').replace(/\s+/g, ' ').trim();
  if (!name) errors.name = 'Give the site a name (for example “Ayat”).';
  else if (name.length > SITE_LIMITS.name) errors.name = `Keep the name to ${SITE_LIMITS.name} characters.`;
  if (b.lat === undefined || b.lng === undefined)
    errors.gps = 'Click the map where the site is, or type its GPS location.';
  else if (!validGps({ lat: b.lat, lng: b.lng })) errors.gps = GPS_HINT;
  if (Object.keys(errors).length) return invalid(Object.values(errors)[0]!, errors);
  const lat = gpsValue(b.lat!);
  const lng = gpsValue(b.lng!);

  const done = await db.transaction(async (tx): Promise<SiteOutcome> => {
    const [same] = await tx
      .select({ id: t.sites.id })
      .from(t.sites)
      .where(and(sql`lower(${t.sites.name}) = ${name.toLowerCase()}`, b.id ? ne(t.sites.id, b.id) : undefined));
    if (same) return invalid(`There is already a site called ${name}.`, { name: 'This name is taken.' });

    if (!b.id) {
      const taken = new Set((await tx.select({ id: t.sites.id }).from(t.sites).for('update')).map((s) => s.id));
      const base = slugify(name).slice(0, 28) || 'site';
      let id = base;
      for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
      const [order] = await tx
        .select({ n: sql<number>`coalesce(max(${t.sites.sort}), -1)`.mapWith(Number) })
        .from(t.sites);
      await tx
        .insert(t.sites)
        .values({ id, name, lat, lng, sort: (order?.n ?? -1) + 1, createdAt: now, updatedAt: now });
      await audit(tx, {
        actorId: user.actor.id,
        action: 'site.saved',
        entity: 'site',
        entityId: id,
        after: { name, lat, lng, created: true },
        ip: user.ip,
        at: now,
      });
      return { ok: true, status: 201, id, message: `${name} added: choose it as a project’s site in Projects.` };
    }

    const [s] = await tx.select().from(t.sites).where(eq(t.sites.id, b.id)).for('update');
    if (!s) return SITE_NOT_FOUND;
    const was = { name: s.name, lat: Number(s.lat), lng: Number(s.lng) };
    if (was.name === name && was.lat === lat && was.lng === lng) {
      return { ok: true, unchanged: true, id: s.id, message: 'Nothing to save: the site is as it was.' };
    }
    await tx.update(t.sites).set({ name, lat, lng, updatedAt: now }).where(eq(t.sites.id, s.id));
    // Its projects' area is its name: the website's lists, filters and pages read it there.
    let renamed = 0;
    if (was.name !== name) {
      const linked = await tx.select({ id: t.projects.id }).from(t.projects).where(eq(t.projects.siteId, s.id));
      renamed = linked.length;
      if (renamed) await tx.update(t.projects).set({ area: name, updatedAt: now }).where(eq(t.projects.siteId, s.id));
    }
    await audit(tx, {
      actorId: user.actor.id,
      action: 'site.saved',
      entity: 'site',
      entityId: s.id,
      before: was,
      after: { name, lat, lng, ...(renamed && { projects: renamed }) },
      ip: user.ip,
      at: now,
    });
    const moved = was.lat !== lat || was.lng !== lng;
    return {
      ok: true,
      id: s.id,
      message: `${name} saved${was.name !== name ? ` · renamed from ${was.name}${renamed ? ` on ${renamed} project${renamed === 1 ? '' : 's'}` : ''}` : ''}${moved ? ' · its place on the map moved' : ''}.`,
    };
  });
  if (done.ok && !done.unchanged) refreshWebsite();
  return done;
}

/** Removes a site no project is at. */
export async function removeSite(db: Database, user: CrmUser, id: string, now = new Date()): Promise<SiteOutcome> {
  if (!can(user, 'catalogue.edit')) return FORBIDDEN;
  const done = await db.transaction(async (tx): Promise<SiteOutcome> => {
    const [s] = await tx.select().from(t.sites).where(eq(t.sites.id, id)).for('update');
    if (!s) return SITE_NOT_FOUND;
    const used = await tx.select({ name: t.projects.name }).from(t.projects).where(eq(t.projects.siteId, id));
    if (used.length) {
      return conflict(
        'in_use',
        `${s.name} is the site of ${used.length === 1 ? used[0]!.name : `${used.length} projects`}: give ${used.length === 1 ? 'it' : 'them'} another site first (Projects › Overview).`,
      );
    }
    await tx.delete(t.sites).where(eq(t.sites.id, id));
    await audit(tx, {
      actorId: user.actor.id,
      action: 'site.removed',
      entity: 'site',
      entityId: id,
      before: { name: s.name, lat: Number(s.lat), lng: Number(s.lng) },
      ip: user.ip,
      at: now,
    });
    return { ok: true, id, message: `${s.name} removed.` };
  });
  if (done.ok) refreshWebsite();
  return done;
}
