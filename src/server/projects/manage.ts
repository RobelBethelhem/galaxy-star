// Projects' changes (design/CrmProjects.dc.html), each one transaction with its audit events, after which the website's
// cached pages are refreshed (src/server/inventory/website.ts: the Projects list and the project pages, the listings
// that show the project's status, handover and payment plan; the menu when its "Featured" column changes):
// - `saveProject` ("Publish changes"): the fields the editor changed: the overview (name, status, handover, tagline,
//   description, area, type, floors, launch date, cover photo, the three switches, the GPS location (its place on the
//   website's street map, and its homes') and the pin's name), the photos (src/server/projects/
//   gallery.ts: the first is the cover, all of them the project page's gallery), the unit types' list prices (the
//   units' prices through src/server/inventory/catalogue.ts, audited on each unit), the payment plan (it must total
//   100%: checked here and by the database), the construction progress and floors built, the milestones. Never a
//   unit's status: that is Units & reservations' (Req §6), and availability is always computed from units;
// - `createProject` ("+ New project"): a draft, hidden until it is published;
// - `addUnitType` ("+ Add unit type"): a unit type for the project (its units are added in Units & reservations);
// - `uploadProjectPhoto`: a photo written to the media volume (the cover, a site update's photos).
// Permissions: Properties & projects (catalogue: f v e v e v): Super Admin, Sales Manager and Content Editor edit and
// create; everyone else views. "View as" is read-only.
import 'server-only';
import { and, asc, eq, inArray, max, ne, notInArray, sql } from 'drizzle-orm';
import * as z from 'zod';
import { GPS_HINT, gpsValue, validGps, type Gps } from '@/lib/crm/gps';
import {
  LIMITS,
  NEW_TEAM,
  PROJECT_STATUS_KEYS,
  PROJECT_TYPE_KEYS,
  handoverSortOf,
  slugOf,
  type MediaPhoto,
} from '@/lib/crm/projects';
import { etbShort } from '@/lib/site/property-search';
import { monthYear } from '@/lib/site/project-search';
import { audit } from '@/server/audit';
import type { CrmUser } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import { UNIT_CATEGORIES, type L10n } from '@/server/db/schema/_shared';
import type { Database, Tx } from '@/server/db/types';
import { MAX_PRICE_ETB, MAX_SIZE_M2, setUnitTypePrice } from '@/server/inventory/catalogue';
import { unitsNotSold } from '@/server/inventory/sold-out';
import { refreshWebsite } from '@/server/inventory/website';
import { FORBIDDEN, conflict, invalid, type Refused } from '@/server/leads/manage';
import { preparePhoto, storeFile, type UploadedFile } from '@/server/media/upload';
import { writeGallery } from './gallery';
import { revalidateTag } from 'next/cache';

export type ProjectDone = {
  ok: true;
  status?: 200 | 201;
  message: string;
  slug?: string;
  photo?: MediaPhoto;
  /** Nothing was written (the website needs no refresh). */
  unchanged?: true;
  /** The site menu's "Featured" column changed. */
  menu?: true;
};
export type ProjectOutcome = ProjectDone | Refused;

export const PROJECT_NOT_FOUND: Refused = {
  ok: false,
  status: 404,
  error: 'not_found',
  message: 'This project no longer exists.',
};

/** MySQL's ER_CHECK_CONSTRAINT_VIOLATED: the database's own last line (the payment plan's 100%, floors built). */
const CHECK_VIOLATED = 3819;
const checkViolation = (e: unknown): string | null => {
  const err = e as { errno?: number; cause?: { errno?: number; sqlMessage?: string }; sqlMessage?: string };
  const errno = err?.errno ?? err?.cause?.errno;
  return errno === CHECK_VIOLATED ? (err.sqlMessage ?? err.cause?.sqlMessage ?? 'check') : null;
};

/** Keeps the other language when the English text changes; '' with no other language = NULL. */
const withEn = (old: L10n | null, en: string): L10n | null => (en || old?.am ? { ...(old ?? {}), en } : null);
const uuid = z.string().regex(/^[0-9a-f-]{36}$/i);
const pct = z.number().int().min(0).max(100);

const changesSchema = z
  .object({
    name: z.string().trim().max(LIMITS.name),
    status: z.enum(PROJECT_STATUS_KEYS),
    hand: z.string().trim().max(LIMITS.handover),
    tag: z.string().trim().max(LIMITS.tagline),
    desc: z.string().max(LIMITS.description),
    area: z.string().trim().max(LIMITS.area),
    type: z.enum(PROJECT_TYPE_KEYS),
    floors: z.number().int().min(1).max(200),
    launchDate: z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]),
    cover: uuid,
    gallery: z.array(z.object({ id: uuid, alt: z.string().trim().max(400) })).max(200),
    published: z.boolean(),
    spotlight: z.boolean(),
    menu: z.boolean(),
    prices: z.array(z.object({ id: z.number().int().positive(), price: z.number().finite() })).max(50),
    plan: z.object({ p0: pct, p1: pct, p2: pct, n: z.number().int().min(1).max(48) }),
    prog: pct,
    built: z.number().int().min(0).max(200),
    milestones: z
      .array(
        z.object({
          id: z.number().int().positive().nullable(),
          label: z.string().trim().max(200),
          status: z.enum(['done', 'in_progress', 'planned']),
          date: z.string().trim().max(200),
        }),
      )
      .max(50),
    pinLabel: z.string().trim().max(LIMITS.pinLabel),
    gps: z.object({ lat: z.number().finite(), lng: z.number().finite() }).nullable(),
    team: z.string().trim().max(32),
    site: z.string().trim().max(32),
  })
  .partial()
  .strict();

/** The editor's words for each field (the audit log's "Changed tagline, description and cover photo"). */
const FIELD_NAMES: Record<string, string> = {
  name: 'name',
  hand: 'handover',
  tag: 'tagline',
  desc: 'description',
  area: 'area',
  type: 'type',
  floors: 'floors',
  launchDate: 'launch date',
  cover: 'cover photo',
  spotlight: 'launch spotlight',
  menu: 'Projects menu',
  pinLabel: 'name on the map',
  gps: 'GPS location',
  team: 'sales team',
  site: 'site',
  slug: 'page address',
};

/**
 * "A new team for this project": a project sales team named after it ("Ayat Gardens team"), for Leads' routing to give
 * the project's enquiries to. Its people are chosen in Users, roles & audit.
 */
async function createProjectTeam(tx: Tx, projectId: string, name: string, now: Date): Promise<string> {
  const taken = new Set((await tx.select({ id: t.teams.id }).from(t.teams).for('update')).map((x) => x.id));
  let teamId = projectId.slice(0, 32);
  for (let n = 2; taken.has(teamId); n++) teamId = `${projectId.slice(0, 28)}-${n}`;
  await tx.insert(t.teams).values({
    id: teamId,
    name: `${name} team`.slice(0, 80),
    kind: 'project_sales',
    createdAt: now,
    updatedAt: now,
  });
  return teamId;
}

/**
 * The page address a project takes when it first goes on the website: its name ("ayat-gardens"), with a number when
 * another project has it. '' when the name has no Latin letters or digits (the address stays as it is).
 */
async function slugFor(tx: Tx, id: string, name: string): Promise<string> {
  const wanted = slugOf(name).slice(0, 120);
  if (!wanted) return '';
  const others = await tx.select({ slug: t.projects.slug }).from(t.projects).where(ne(t.projects.id, id));
  const used = new Set(others.map((o) => o.slug));
  let slug = wanted;
  for (let n = 2; used.has(slug); n++) slug = `${wanted}-${n}`;
  return slug;
}
/** A draft's address until it is first published (`createProject`). */
const DRAFT_SLUG = /^new-project(-\d+)?$/;

/** Runs the transaction; a committed change refreshes the website's cached pages (and the menu when it changed). */
async function run(db: Database, work: (tx: Tx) => Promise<ProjectOutcome>): Promise<ProjectOutcome> {
  let result: ProjectOutcome;
  try {
    result = await db.transaction(work);
  } catch (e) {
    const check = checkViolation(e);
    if (!check) throw e;
    return check.includes('payment_plans')
      ? invalid('The payment plan must total 100% before publishing.', { plan: 'The three parts must total 100%.' })
      : invalid('Some values are out of range: reload the page and try again.');
  }
  if (result.ok && !result.unchanged) {
    refreshWebsite();
    if (result.menu) revalidateMenu();
  }
  return result;
}

function revalidateMenu() {
  try {
    revalidateTag('menu', { expire: 0 });
  } catch {
    // No request store (tests, scripts): nothing is cached there.
  }
}

/** The menu's "Featured" link for a project: its name and a line the menu's own links use. */
function featuredLink(p: {
  slug: string;
  name: string;
  type: string;
  status: string;
  handover: string | null;
  launchAt: Date | null;
  fromEtb: number | null;
}): t.MenuLink {
  const icon =
    p.type === 'villas' || p.type === 'townhouses' ? 'house' : p.type === 'apartments' ? 'building' : 'office';
  const when =
    p.status === 'coming_soon'
      ? p.launchAt
        ? `launch ${monthYear(p.launchAt.toISOString())}`
        : 'coming soon'
      : p.status === 'under_construction'
        ? `handover ${p.handover ?? ''}`.trim()
        : 'ready to move';
  const sub = p.fromEtb ? `From ETB ${etbShort(p.fromEtb)} · ${when}` : when[0]!.toUpperCase() + when.slice(1);
  return { label: p.name, sub, href: `/projects/${p.slug}`, icon };
}

/**
 * The site menu's Projects dropdown, "Featured" column: adds the project's link (before the column's other links, such
 * as "Delivery record"), renames it, or removes it. Answers whether the menu changed.
 */
async function syncMenuFeatured(
  tx: Tx,
  p: Parameters<typeof featuredLink>[0],
  on: boolean,
  renamed: boolean,
): Promise<boolean> {
  const items = await tx
    .select({ id: t.menuItems.id, columns: t.menuItems.columns, draft: t.menuItems.draft })
    .from(t.menuItems)
    .where(and(eq(t.menuItems.kind, 'dropdown'), eq(t.menuItems.href, '/projects')))
    .for('update');
  const href = `/projects/${p.slug}`;
  let changed = false;
  const edit = (columns: t.MenuColumn[] | null): t.MenuColumn[] | null => {
    if (!columns) return columns;
    return columns.map((c) => {
      if (c.title !== 'Featured') return c;
      const has = c.links.findIndex((l) => l.href === href);
      if (on && has < 0) {
        const at = c.links.findIndex((l) => !/^\/projects\/[a-z0-9-]+$/.test(l.href));
        const links = c.links.slice();
        links.splice(at < 0 ? links.length : at, 0, featuredLink(p));
        changed = true;
        return { ...c, links };
      }
      if (!on && has >= 0) {
        changed = true;
        return { ...c, links: c.links.filter((l) => l.href !== href) };
      }
      if (on && renamed && has >= 0 && c.links[has]!.label !== p.name) {
        changed = true;
        return { ...c, links: c.links.map((l, i) => (i === has ? { ...l, label: p.name } : l)) };
      }
      return c;
    });
  };
  for (const item of items) {
    const columns = edit(item.columns);
    const draft = item.draft && typeof item.draft === 'object' && 'columns' in item.draft ? item.draft : null;
    const draftColumns = draft ? edit((draft as { columns: t.MenuColumn[] }).columns) : null;
    if (changed) {
      await tx
        .update(t.menuItems)
        .set({ columns, ...(draft && { draft: { ...draft, columns: draftColumns } }) })
        .where(eq(t.menuItems.id, item.id));
    }
  }
  return changed;
}

/** A project's lowest available unit price (the menu line's "From"). */
async function fromPriceOf(tx: Tx, projectId: string): Promise<number | null> {
  const [r] = await tx
    .select({ v: sql<number | null>`min(${t.unitTypeAvailability.fromPriceEtb})` })
    .from(t.unitTypeAvailability)
    .where(eq(t.unitTypeAvailability.projectId, projectId));
  return r?.v === null || r?.v === undefined ? null : Number(r.v);
}

/**
 * What a project needs before it goes on the Projects page. A refusal saves nothing of the change (the editor keeps
 * what was typed), so each says what to do next.
 */
async function notReady(
  tx: Tx,
  p: { id: string; name: string; area: string; coverMediaId: string | null },
): Promise<Refused | null> {
  if (!p.name.trim())
    return invalid('Give the project a name before it goes on the website.', { name: 'Give it a name.' });
  if (!p.area.trim())
    return invalid('Choose the project’s site (or type its area) before it goes on the website.', {
      area: 'Choose its site.',
    });
  if (!p.coverMediaId) {
    return conflict(
      'not_ready',
      `${p.name} needs a cover photo before it can go on the website: add one under Photos, or switch “Published on the Projects page” off to save the rest first.`,
    );
  }
  const [types] = await tx
    .select({ n: sql<number>`count(*)`.mapWith(Number) })
    .from(t.unitTypes)
    .where(eq(t.unitTypes.projectId, p.id));
  if (!types?.n)
    return conflict(
      'not_ready',
      `${p.name} needs at least one unit type before it can go on the website: add one in Units & pricing (“+ Add unit type”), or switch “Published on the Projects page” off to save the rest first.`,
    );
  return null;
}

/**
 * "Publish changes": the editor's changed fields, in one transaction. Answers the design's toast ("Sarbet Heights
 * published · Projects page updated").
 */
export async function saveProject(
  db: Database,
  user: CrmUser,
  id: string,
  input: unknown,
  now = new Date(),
): Promise<ProjectOutcome> {
  if (!can(user, 'catalogue.edit')) return FORBIDDEN;
  const parsed = changesSchema.safeParse(input ?? {});
  if (!parsed.success) return invalid('Some of the changes could not be read: reload the page and try again.');
  const c = parsed.data;
  // The photos decide the cover (their first): one or the other.
  if (c.cover !== undefined && c.gallery) return invalid('Send the cover as the first of the photos.');

  // Field rules the editor shows next to its fields.
  const errors: Record<string, string> = {};
  if (c.name !== undefined && !c.name) errors.name = 'Give the project a name.';
  if (c.hand !== undefined && !c.hand) errors.hand = 'Enter the handover (e.g. Q3 2027).';
  if (c.plan && c.plan.p0 + c.plan.p1 + c.plan.p2 !== 100) {
    errors.plan = `The three parts add up to ${c.plan.p0 + c.plan.p1 + c.plan.p2}% — they must total 100% before publishing.`;
  }
  for (const p of c.prices ?? []) {
    if (!(p.price > 0) || p.price * 1_000_000 > MAX_PRICE_ETB)
      errors[`price:${p.id}`] = 'Enter the price in millions of birr (e.g. 12.9).';
  }
  (c.milestones ?? []).forEach((m, i) => {
    if (!m.label) errors[`milestone:${i}`] = 'Give the milestone a name.';
    else if (m.label.length > LIMITS.milestoneLabel)
      errors[`milestone:${i}`] = `Keep it to ${LIMITS.milestoneLabel} characters.`;
    else if (m.date.length > LIMITS.milestoneDate)
      errors[`milestone:${i}`] = `Keep the date to ${LIMITS.milestoneDate} characters.`;
  });
  if (c.milestones && c.milestones.length > LIMITS.milestones)
    errors.milestones = `A project shows ${LIMITS.milestones} milestones at most.`;
  if (c.gps && !validGps(c.gps)) errors.gps = GPS_HINT;
  if (Object.keys(errors).length) {
    const first = errors.plan ?? Object.values(errors)[0]!;
    return invalid(errors.plan ? 'Fix the payment plan: it must total 100%' : first, errors);
  }

  return run(db, async (tx) => {
    const [p] = await tx.select().from(t.projects).where(eq(t.projects.id, id)).for('update');
    if (!p) return PROJECT_NOT_FOUND;
    const set: Partial<typeof t.projects.$inferInsert> = {};
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    const fields: string[] = [];
    const changed = (key: string, from: unknown, to: unknown) => {
      before[key] = from;
      after[key] = to;
      if (FIELD_NAMES[key]) fields.push(FIELD_NAMES[key]!);
    };
    const base = { actorId: user.actor.id, ip: user.ip, at: now };
    let events = 0;
    let menu = false;

    const name = c.name ?? p.name;
    if (c.name !== undefined && c.name !== p.name) {
      set.name = c.name;
      changed('name', p.name, c.name);
    }
    if (c.hand !== undefined && c.hand !== (p.handoverLabel ?? '')) {
      set.handoverLabel = c.hand;
      set.handoverSort = handoverSortOf(c.hand) ?? p.handoverSort;
      changed('hand', p.handoverLabel ?? '', c.hand);
    }
    if (c.tag !== undefined && c.tag !== (p.tagline?.en ?? '')) {
      set.tagline = withEn(p.tagline, c.tag);
      changed('tag', p.tagline?.en ?? '', c.tag);
    }
    if (c.desc !== undefined && c.desc.trim() !== (p.description?.en ?? '')) {
      set.description = withEn(p.description, c.desc.trim());
      changed('desc', p.description?.en ?? '', c.desc.trim());
    }
    if (c.area !== undefined && c.area !== p.area) {
      set.area = c.area;
      changed('area', p.area, c.area);
    }
    if (c.type !== undefined && c.type !== p.type) {
      set.type = c.type;
      changed('type', p.type, c.type);
    }

    // ── Its site (Sites & locations): the project takes the site's name as its area, and is shown at the site's
    //    point on the website's maps until it has a GPS location of its own ──
    if (c.site !== undefined && (c.site || null) !== p.siteId) {
      if (c.site) {
        const [site] = await tx.select({ name: t.sites.name }).from(t.sites).where(eq(t.sites.id, c.site));
        if (!site) return invalid('This site no longer exists: choose another.', { site: 'Choose a site.' });
        set.siteId = c.site;
        const from = set.area ?? p.area;
        if (site.name !== from) {
          set.area = site.name;
          if (site.name !== p.area) changed('area', p.area, site.name);
        }
      } else set.siteId = null;
      changed('site', p.siteId, c.site || null);
    }

    // ── The sales team: Leads' routing gives the project's enquiries to its people in turn ──
    if (c.team !== undefined) {
      let teamId: string | null = c.team || null;
      if (c.team === NEW_TEAM) {
        teamId = await createProjectTeam(tx, id, name, now);
      } else if (teamId) {
        const [team] = await tx
          .select({ id: t.teams.id })
          .from(t.teams)
          .where(and(eq(t.teams.id, teamId), eq(t.teams.kind, 'project_sales')));
        if (!team) return invalid('This sales team no longer exists: choose another.', { team: 'Choose a team.' });
      }
      if (teamId !== p.salesTeamId) {
        set.salesTeamId = teamId;
        changed('team', p.salesTeamId, teamId);
      }
    }

    // ── The map: its place on the website's street map (its GPS location; its homes are there too) and its pin's name ──
    const oldLabel = p.mapPosition?.pinLabel ?? '';
    if (c.pinLabel !== undefined && c.pinLabel !== oldLabel) {
      // The name lives with the illustrative map's position the seed gave (no longer drawn: kept, not used).
      const { pinLabel: _old, ...rest } = p.mapPosition ?? { xPercent: 50, yPercent: 50 };
      set.mapPosition = { ...rest, ...(c.pinLabel ? { pinLabel: c.pinLabel } : {}) };
      changed('pinLabel', oldLabel, c.pinLabel);
    }
    if (c.gps !== undefined) {
      const old: Gps | null = p.lat !== null && p.lng !== null ? { lat: Number(p.lat), lng: Number(p.lng) } : null;
      const next: Gps | null = c.gps && { lat: gpsValue(c.gps.lat), lng: gpsValue(c.gps.lng) };
      if (old?.lat !== next?.lat || old?.lng !== next?.lng) {
        set.lat = next?.lat ?? null;
        set.lng = next?.lng ?? null;
        changed('gps', old, next);
      }
    }
    if (c.launchDate !== undefined) {
      const at = c.launchDate ? new Date(`${c.launchDate}T00:00:00.000Z`) : null;
      if (at && Number.isNaN(at.getTime())) return invalid('Enter the launch date.', { launchDate: 'Pick a day.' });
      if ((at?.getTime() ?? null) !== (p.launchAt?.getTime() ?? null)) {
        set.launchAt = at;
        changed('launchDate', p.launchAt?.toISOString().slice(0, 10) ?? '', c.launchDate);
      }
    }
    if (c.cover !== undefined && c.cover !== p.coverMediaId) {
      const [m] = await tx
        .select({ id: t.media.id })
        .from(t.media)
        .where(and(eq(t.media.id, c.cover), eq(t.media.projectId, id), eq(t.media.kind, 'image')));
      if (!m) return invalid('This photo is no longer available: upload it again.', { cover: 'Upload it again.' });
      set.coverMediaId = c.cover;
      changed('cover', p.coverMediaId, c.cover);
    }

    // ── Photos: the gallery in order, the first is the cover, with their alt text ──
    if (c.gallery) {
      const published = c.published ?? p.published;
      const saved = await writeGallery(
        tx,
        { id, coverMediaId: set.coverMediaId ?? p.coverMediaId, published },
        c.gallery,
        now,
      );
      if (saved && 'ok' in saved) return saved;
      if (saved) {
        if (saved.cover !== p.coverMediaId) set.coverMediaId = saved.cover;
        else delete set.coverMediaId;
        await audit(tx, {
          ...base,
          action: 'project.photos_changed',
          entity: 'project',
          entityId: id,
          before: { photos: saved.before },
          after: { ...saved.event, name },
        });
        events++;
      }
    }
    if (c.spotlight !== undefined && c.spotlight !== p.spotlight) {
      // Whose banner it is on the website is settled below, once it is known whether the project is published.
      set.spotlight = c.spotlight;
      changed('spotlight', p.spotlight, c.spotlight);
    }

    // ── Status (the website's tabs, badges and forms follow it) ──
    const status = c.status ?? p.status;
    if (c.status !== undefined && c.status !== p.status) {
      if (c.status === 'sold_out') {
        // Sold out is every unit sold (reserved is not sold): the system sets it when the last one is
        // (src/server/inventory/sold-out.ts). By hand only for a project with no unit left to sell.
        const { open } = await unitsNotSold(tx, id);
        if (open) {
          return conflict(
            'units_not_sold',
            `${name} still has ${open} unit${open === 1 ? '' : 's'} that ${open === 1 ? 'is' : 'are'} not sold: it becomes Sold out by itself when the last one is sold (Units & reservations).`,
          );
        }
      }
      set.status = c.status;
      // What it goes back to when a sale is undone; none once it is no longer sold out.
      set.soldOutFrom = c.status === 'sold_out' ? p.status : null;
      await audit(tx, {
        ...base,
        action: 'project.status_changed',
        entity: 'project',
        entityId: id,
        before: { status: p.status },
        after: { status: c.status, name },
      });
      events++;
    }

    // ── Floors and construction progress ──
    const floors = c.floors ?? p.floors ?? 0;
    if (c.floors !== undefined && c.floors !== p.floors) {
      set.floors = c.floors;
      changed('floors', p.floors, c.floors);
    }
    const prog = c.prog ?? p.progressPercent;
    let built = c.built ?? p.floorsStructurallyComplete;
    if (prog >= 100) built = floors;
    if (built > floors) built = floors;
    if (prog !== p.progressPercent || built !== p.floorsStructurallyComplete) {
      set.progressPercent = prog;
      set.floorsStructurallyComplete = built;
      await audit(tx, {
        ...base,
        action: 'project.progress_changed',
        entity: 'project',
        entityId: id,
        before: { prog: p.progressPercent, built: p.floorsStructurallyComplete, floors: p.floors },
        after: { prog, built, floors, name },
      });
      events++;
    }

    // ── The payment plan (must total 100%: the database checks it too) ──
    if (c.plan) {
      const [plan] = await tx.select().from(t.paymentPlans).where(eq(t.paymentPlans.projectId, id)).for('update');
      const was = plan
        ? {
            p0: plan.downPaymentPercent,
            p1: plan.duringConstructionPercent,
            p2: plan.onHandoverPercent,
            n: plan.installments,
          }
        : null;
      const next = c.plan;
      if (!was || was.p0 !== next.p0 || was.p1 !== next.p1 || was.p2 !== next.p2 || was.n !== next.n) {
        const values = {
          downPaymentPercent: next.p0,
          duringConstructionPercent: next.p1,
          onHandoverPercent: next.p2,
          installments: next.n,
        };
        if (plan) {
          await tx
            .update(t.paymentPlans)
            .set({ ...values, updatedAt: now })
            .where(eq(t.paymentPlans.projectId, id));
        } else {
          await tx.insert(t.paymentPlans).values({
            projectId: id,
            ...values,
            frequency: status === 'ready_to_move' ? 'monthly' : 'quarterly',
            createdAt: now,
            updatedAt: now,
          });
        }
        await audit(tx, {
          ...base,
          action: 'project.plan_changed',
          entity: 'project',
          entityId: id,
          before: was,
          after: { ...next, name },
        });
        events++;
      }
    }

    // ── Unit types' list prices (the units' prices, audited on each unit; never their status) ──
    let priced = 0;
    let kept = 0;
    if (c.prices?.length) {
      const types = await tx
        .select({
          id: t.unitTypes.id,
          label: t.unitTypes.label,
          projectId: t.unitTypes.projectId,
          basePriceEtb: t.unitTypes.basePriceEtb,
        })
        .from(t.unitTypes)
        .where(
          and(
            eq(t.unitTypes.projectId, id),
            inArray(
              t.unitTypes.id,
              c.prices.map((x) => x.id),
            ),
          ),
        )
        .for('update');
      if (types.length !== new Set(c.prices.map((x) => x.id)).size) {
        return invalid('A unit type is no longer part of this project: reload the page.');
      }
      for (const x of c.prices) {
        const type = types.find((u) => u.id === x.id)!;
        const r = await setUnitTypePrice(
          tx,
          user,
          { ...type, projectName: name },
          Math.round(x.price * 1_000_000),
          now,
        );
        if (r.changed) {
          priced++;
          kept += r.kept;
          events++;
        }
      }
    }

    // ── Milestones: added, changed, reordered, completed or removed ──
    if (c.milestones) {
      const current = await tx
        .select()
        .from(t.projectMilestones)
        .where(eq(t.projectMilestones.projectId, id))
        .orderBy(asc(t.projectMilestones.sort), asc(t.projectMilestones.id))
        .for('update');
      const byId = new Map(current.map((m) => [m.id, m]));
      if (c.milestones.some((m) => m.id !== null && !byId.has(m.id))) {
        return invalid('A milestone was removed meanwhile: reload the page and try again.');
      }
      const changes: string[] = [];
      const keep = c.milestones.filter((m) => m.id !== null).map((m) => m.id!);
      const removed = current.filter((m) => !keep.includes(m.id));
      if (removed.length) {
        await tx
          .delete(t.projectMilestones)
          .where(
            and(
              eq(t.projectMilestones.projectId, id),
              removed.length === current.length
                ? undefined
                : notInArray(t.projectMilestones.id, keep.length ? keep : [0]),
            ),
          );
        changes.push(`${removed.length} removed`);
      }
      let added = 0;
      let edited = 0;
      let reordered = false;
      for (const [sort, m] of c.milestones.entries()) {
        if (m.id === null) {
          await tx.insert(t.projectMilestones).values({
            projectId: id,
            sort,
            label: { en: m.label },
            status: m.status,
            dateLabel: m.date || null,
            createdAt: now,
            updatedAt: now,
          });
          added++;
          continue;
        }
        const old = byId.get(m.id)!;
        const patch: Partial<typeof t.projectMilestones.$inferInsert> = {};
        if (old.sort !== sort) {
          patch.sort = sort;
          reordered = true;
        }
        if (old.label.en !== m.label) patch.label = withEn(old.label, m.label) ?? { en: m.label };
        if (old.status !== m.status) {
          patch.status = m.status;
          changes.push(
            `${m.label} ${m.status === 'done' ? 'done' : m.status === 'in_progress' ? 'in progress' : 'planned'}`,
          );
        }
        if ((old.dateLabel ?? '') !== m.date) patch.dateLabel = m.date || null;
        if (Object.keys(patch).length) {
          if (patch.label || patch.dateLabel !== undefined) edited++;
          await tx
            .update(t.projectMilestones)
            .set({ ...patch, updatedAt: now })
            .where(eq(t.projectMilestones.id, m.id));
        }
      }
      if (added) changes.push(`${added} added`);
      if (edited) changes.push(`${edited} edited`);
      if (reordered) changes.push('reordered');
      if (changes.length) {
        await audit(tx, {
          ...base,
          action: 'project.milestones_changed',
          entity: 'project',
          entityId: id,
          before: { milestones: current.map((m) => [m.label.en, m.status, m.dateLabel]) },
          after: {
            name,
            changes,
            milestones: c.milestones.map((m) => [m.label, m.status, m.date]),
          },
        });
        events++;
      }
    }

    // ── Publishing (a readiness check first) ──
    const publish = c.published !== undefined && c.published !== p.published ? c.published : undefined;
    if (publish && p.standalone) {
      return conflict(
        'standalone',
        `${name} is a stand-alone home: it has no project page. It is on the Properties page once its listing is published (Website listings).`,
      );
    }
    if (publish) {
      const refusal = await notReady(tx, {
        id,
        name,
        area: set.area ?? p.area,
        coverMediaId: set.coverMediaId ?? p.coverMediaId,
      });
      if (refusal) return refusal;
    }
    if (publish !== undefined) {
      set.published = publish;
      await audit(tx, {
        ...base,
        action: 'project.visibility_changed',
        entity: 'project',
        entityId: id,
        before: { published: !publish },
        after: { published: publish, name },
      });
      events++;
    }
    /** On the website once this is saved. */
    const live = set.published ?? p.published;

    // ── One launch spotlight: the Projects page shows a single banner, a published project's. A hidden project
    //    keeps its switch and takes the banner when it goes on the website: until then the banner stays where it
    //    is (a draft switched on would otherwise leave the website without one). ──
    const spotOn = set.spotlight ?? p.spotlight;
    if (spotOn && live && (set.spotlight !== undefined || publish !== undefined)) {
      const others = await tx
        .select({ id: t.projects.id, name: t.projects.name })
        .from(t.projects)
        .where(and(eq(t.projects.spotlight, true), ne(t.projects.id, id)))
        .for('update');
      for (const o of others) {
        await tx.update(t.projects).set({ spotlight: false, updatedAt: now }).where(eq(t.projects.id, o.id));
        await audit(tx, {
          ...base,
          action: 'project.updated',
          entity: 'project',
          entityId: o.id,
          before: { spotlight: true },
          after: { spotlight: false, fields: ['launch spotlight'], name: o.name, movedTo: id },
        });
      }
    }

    // ── Its page address: a draft made by "+ New project" is /projects/new-project until it first goes on the
    //    website, when it takes its name (/projects/ayat-gardens). From then on it stays, so links keep working. ──
    let slug = p.slug;
    if (publish && DRAFT_SLUG.test(p.slug)) {
      const named = await slugFor(tx, id, name);
      if (named && named !== p.slug) {
        slug = named;
        set.slug = named;
        changed('slug', p.slug, named);
      }
    }

    // ── The site menu's "Featured" column: the project's link is there while it is on the website (a link to a
    //    hidden project's page would be a dead one). The switch is kept, so the link is back when it is published. ──
    const menuOn = c.menu ?? p.featuredInMenu;
    if (c.menu !== undefined && c.menu !== p.featuredInMenu) set.featuredInMenu = c.menu;
    const moved = slug !== p.slug && p.featuredInMenu;
    if (
      (c.menu !== undefined && c.menu !== p.featuredInMenu) ||
      (set.name && p.featuredInMenu) ||
      moved ||
      (publish !== undefined && menuOn)
    ) {
      const link = {
        slug,
        name,
        type: set.type ?? p.type,
        status,
        handover: set.handoverLabel ?? p.handoverLabel,
        launchAt: set.launchAt !== undefined ? set.launchAt : p.launchAt,
        fromEtb: await fromPriceOf(tx, id),
      };
      // The link under its old address goes first.
      if (moved) menu = await syncMenuFeatured(tx, { ...link, slug: p.slug }, false, false);
      menu = (await syncMenuFeatured(tx, link, menuOn && live, !!set.name)) || menu;
    }
    if (c.menu !== undefined && c.menu !== p.featuredInMenu) changed('menu', p.featuredInMenu, c.menu);

    if (fields.length) {
      await audit(tx, {
        ...base,
        action: 'project.updated',
        entity: 'project',
        entityId: id,
        before,
        after: { ...after, fields, name },
      });
      events++;
    }
    if (!Object.keys(set).length && !events) return { ok: true, message: 'Nothing to publish', unchanged: true };
    await tx
      .update(t.projects)
      .set({ ...set, updatedAt: now })
      .where(eq(t.projects.id, id));
    // What a hidden project's switches wait with: said, so nobody looks for the banner or the menu link.
    const waiting = live ? [] : [...(spotOn ? ['launch spotlight'] : []), ...(menuOn ? ['menu link'] : [])];
    const hidden = waiting.length ? `, and so ${waiting.length > 1 ? 'are' : 'is'} its ${waiting.join(' and ')}` : '';
    const prices = priced
      ? ` · ${priced} price${priced === 1 ? '' : 's'} updated${kept ? ` (${kept} unit${kept === 1 ? '' : 's'} priced on their own kept theirs)` : ''}`
      : '';
    return {
      ok: true,
      message: live
        ? `${name} published · Projects page updated${prices}`
        : `${name} saved · hidden until you publish it${hidden}${prices}`,
      slug,
      ...(menu && { menu: true as const }),
    };
  });
}

/** "+ New project": a draft (not published) project, opened on its Overview (201). */
export async function createProject(db: Database, user: CrmUser, now = new Date()): Promise<ProjectOutcome> {
  if (!can(user, 'catalogue.create')) return FORBIDDEN;
  return run(db, async (tx) => {
    const taken = await tx
      .select({ id: t.projects.id, slug: t.projects.slug })
      .from(t.projects)
      .where(sql`${t.projects.slug} like 'new-project%' or ${t.projects.id} like 'new-project%'`)
      .for('update');
    // A draft nobody has touched is opened again: a second click on "+ New project" makes no second empty draft.
    const [empty] = await tx
      .select({ slug: t.projects.slug, name: t.projects.name })
      .from(t.projects)
      .where(
        and(
          sql`${t.projects.id} like 'new-project%'`,
          eq(t.projects.published, false),
          eq(t.projects.standalone, false),
          sql`${t.projects.updatedAt} = ${t.projects.createdAt}`,
          sql`${t.projects.name} regexp '^New project( [0-9]+)?$'`,
          sql`not exists (select 1 from unit_types ut where ut.project_id = ${t.projects.id})`,
          sql`not exists (select 1 from media m where m.project_id = ${t.projects.id})`,
        ),
      )
      .orderBy(asc(t.projects.createdAt), asc(t.projects.id))
      .limit(1);
    if (empty) {
      return {
        ok: true,
        status: 200,
        message: `${empty.name} is still empty: it is open · no second draft was made`,
        slug: empty.slug,
        unchanged: true,
      };
    }
    let n = 1;
    const used = new Set(taken.flatMap((x) => [x.slug, x.id]));
    while (used.has(n === 1 ? 'new-project' : `new-project-${n}`)) n++;
    const slug = n === 1 ? 'new-project' : `new-project-${n}`;
    const [order] = await tx.select({ n: max(t.projects.sortOrder) }).from(t.projects);
    const name = n === 1 ? 'New project' : `New project ${n}`;
    await tx.insert(t.projects).values({
      id: slug.slice(0, 32),
      slug,
      name,
      area: '',
      type: 'apartments',
      status: 'coming_soon',
      progressPercent: 0,
      floors: 1,
      floorsStructurallyComplete: 0,
      published: false,
      sortOrder: Number(order?.n ?? 0) + 1,
      createdAt: now,
      updatedAt: now,
    });
    await audit(tx, {
      actorId: user.actor.id,
      action: 'project.created',
      entity: 'project',
      entityId: slug.slice(0, 32),
      after: { name, slug, status: 'coming_soon' },
      ip: user.ip,
      at: now,
    });
    return { ok: true, status: 201, message: 'Draft project created · hidden until you publish', slug };
  });
}

/**
 * "Delete project" (the matrix's Full column: Super Admin): a project nothing has happened in is removed for good, such
 * as a draft made by mistake. Refused while it is on the website, while it has units (a stand-alone home's project has
 * its home), and when people enquired about it, booked a visit to it or follow it: such a project is kept, and taken
 * off the website with its switch instead.
 * Its unit types, payment plan, milestones, site updates and gallery go with it. Its photos stay in the media library
 * (an upload nothing shows is removed by the daily cleanup, src/server/media/cleanup.ts). The sales team made for it
 * goes too when nobody is in it and nothing else uses it. Audited as `project.deleted`.
 */
export async function deleteProject(
  db: Database,
  user: CrmUser,
  id: string,
  now = new Date(),
): Promise<ProjectOutcome> {
  if (!can(user, 'catalogue.manage')) return FORBIDDEN;
  return run(db, async (tx) => {
    const [p] = await tx.select().from(t.projects).where(eq(t.projects.id, id)).for('update');
    if (!p) return PROJECT_NOT_FOUND;
    if (p.published) {
      return conflict(
        'published',
        `${p.name} is on the website: switch off “Published on the Projects page”, publish the change, then delete it.`,
      );
    }
    const units = await tx.$count(t.units, eq(t.units.projectId, id));
    if (units) {
      return conflict(
        'has_units',
        p.standalone
          ? `${p.name} is a stand-alone home: its project is kept with the home.`
          : `${p.name} has ${units} unit${units === 1 ? '' : 's'}: a project with units can’t be deleted. It stays hidden while it is not published.`,
      );
    }
    const leads = await tx.$count(t.leads, eq(t.leads.projectId, id));
    const visits = await tx.$count(t.siteVisits, eq(t.siteVisits.projectId, id));
    const followers = await tx.$count(t.projectFollowers, eq(t.projectFollowers.projectId, id));
    const kept = [
      leads && `${leads} enquir${leads === 1 ? 'y' : 'ies'}`,
      visits && `${visits} visit${visits === 1 ? '' : 's'}`,
      followers && `${followers} follower${followers === 1 ? '' : 's'}`,
    ].filter(Boolean);
    if (kept.length) {
      return conflict(
        'in_use',
        `${p.name} has ${kept.join(', ')}: it can’t be deleted, so their history is kept. It stays hidden while it is not published.`,
      );
    }
    const unitTypes = await tx.$count(t.unitTypes, eq(t.unitTypes.projectId, id));
    const photos = await tx.$count(t.projectImages, eq(t.projectImages.projectId, id));
    // Its link in the site menu's "Featured" column, if it has one.
    const menu = p.featuredInMenu
      ? await syncMenuFeatured(
          tx,
          {
            slug: p.slug,
            name: p.name,
            type: p.type,
            status: p.status,
            handover: p.handoverLabel,
            launchAt: p.launchAt,
            fromEtb: null,
          },
          false,
          false,
        )
      : false;
    await tx.delete(t.projects).where(eq(t.projects.id, id));
    // The team made for it ("A new team for this project"), when nothing else uses it.
    let team: string | null = null;
    if (p.salesTeamId) {
      const [own] = await tx
        .select({ id: t.teams.id, name: t.teams.name })
        .from(t.teams)
        .where(and(eq(t.teams.id, p.salesTeamId), eq(t.teams.kind, 'project_sales')))
        .for('update');
      if (own) {
        const used =
          (await tx.$count(t.teamMembers, eq(t.teamMembers.teamId, own.id))) +
          (await tx.$count(t.projects, eq(t.projects.salesTeamId, own.id))) +
          (await tx.$count(t.leads, eq(t.leads.assignedTeamId, own.id)));
        if (!used) {
          await tx.delete(t.teams).where(eq(t.teams.id, own.id));
          team = own.name;
        }
      }
    }
    await audit(tx, {
      actorId: user.actor.id,
      action: 'project.deleted',
      entity: 'project',
      entityId: id,
      before: {
        name: p.name,
        slug: p.slug,
        status: p.status,
        area: p.area,
        standalone: p.standalone,
        unitTypes,
        photos,
        team: p.salesTeamId,
      },
      after: { name: p.name, ...(team && { teamRemoved: team }) },
      ip: user.ip,
      at: now,
    });
    return {
      ok: true,
      message: `${p.name} deleted${team ? ` · its empty team (${team}) too` : ''}`,
      ...(menu && { menu: true as const }),
    };
  });
}

const unitTypeSchema = z.object({
  label: z.string().trim().min(1).max(LIMITS.unitTypeLabel),
  category: z.enum(UNIT_CATEGORIES),
  bedrooms: z.number().int().min(0).max(20).nullable(),
  bathrooms: z.number().int().min(0).max(20).nullable().optional(),
  m2: z.number().finite().nullable(),
  price: z.number().finite().nullable(),
});

/** "+ Add unit type" (201): its units are then added in Units & reservations (the generator or a CSV). */
export async function addUnitType(
  db: Database,
  user: CrmUser,
  id: string,
  input: unknown,
  now = new Date(),
): Promise<ProjectOutcome> {
  if (!can(user, 'catalogue.create')) return FORBIDDEN;
  const parsed = unitTypeSchema.safeParse(input ?? {});
  if (!parsed.success) return invalid('Give the unit type a name and a category.', { label: 'Name it (e.g. 2 bed).' });
  const u = parsed.data;
  if (u.m2 !== null && !(u.m2 > 0 && u.m2 <= MAX_SIZE_M2))
    return invalid('Enter the size in m².', { m2: 'Size in m².' });
  if (u.price !== null && !(u.price > 0 && u.price * 1_000_000 <= MAX_PRICE_ETB))
    return invalid('Enter the price in millions of birr (e.g. 12.9).', { price: 'Millions of birr.' });
  return run(db, async (tx) => {
    const [p] = await tx
      .select({ id: t.projects.id, name: t.projects.name })
      .from(t.projects)
      .where(eq(t.projects.id, id))
      .for('update');
    if (!p) return PROJECT_NOT_FOUND;
    const [dup] = await tx
      .select({ id: t.unitTypes.id })
      .from(t.unitTypes)
      .where(and(eq(t.unitTypes.projectId, id), sql`lower(${t.unitTypes.label}) = ${u.label.toLowerCase()}`));
    if (dup) return conflict('exists', `${p.name} already has a unit type called ${u.label}.`);
    const [order] = await tx
      .select({ n: max(t.unitTypes.sort) })
      .from(t.unitTypes)
      .where(eq(t.unitTypes.projectId, id));
    const [row] = await tx
      .insert(t.unitTypes)
      .values({
        projectId: id,
        label: u.label,
        category: u.category,
        bedrooms: u.bedrooms,
        bathrooms: u.bathrooms ?? null,
        sizeM2: u.m2 === null ? null : Math.round(u.m2 * 10) / 10,
        basePriceEtb: u.price === null ? null : Math.round(u.price * 1_000_000),
        sort: Number(order?.n ?? -1) + 1,
        createdAt: now,
        updatedAt: now,
      })
      .$returningId();
    await tx.update(t.projects).set({ updatedAt: now }).where(eq(t.projects.id, id));
    await audit(tx, {
      actorId: user.actor.id,
      action: 'unit_type.created',
      entity: 'unit_type',
      entityId: String(row!.id),
      after: { label: u.label, category: u.category, projectId: id, projectName: p.name },
      ip: user.ip,
      at: now,
    });
    return {
      ok: true,
      status: 201,
      message: `${u.label} added to ${p.name} · add its units in Units & reservations`,
    };
  });
}

/**
 * A photo for the project (its cover, or a site update's): checked and re-encoded (src/server/media/upload.ts),
 * written to the media volume (`projects/<id>/`) and recorded as a `media` row of the project, audited as
 * `media.uploaded` (201). It is used by "Publish changes" (the cover) or "Post update"; an upload never used is removed
 * by the daily cleanup after a day (src/server/media/cleanup.ts).
 */
export async function uploadProjectPhoto(
  db: Database,
  user: CrmUser,
  id: string,
  file: UploadedFile | null,
  now = new Date(),
): Promise<ProjectOutcome> {
  if (!can(user, 'catalogue.edit')) return FORBIDDEN;
  if (!file) return invalid('Choose a photo to upload.', { file: 'Choose a photo.' });
  const [p] = await db
    .select({ id: t.projects.id, name: t.projects.name })
    .from(t.projects)
    .where(eq(t.projects.id, id));
  if (!p) return PROJECT_NOT_FOUND;
  const photo = await preparePhoto(file);
  if (!photo.ok) return { ok: false, status: 400, error: photo.error, message: photo.message };
  const stored = await storeFile(`projects/${id}`, 'webp', photo.data);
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
        folder: 'projects',
        projectId: id,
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
          projectId: id,
          projectName: p.name,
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
    message: 'Photo uploaded',
    photo: { id: stored.id, url: stored.url, width: photo.width, height: photo.height },
  };
}
