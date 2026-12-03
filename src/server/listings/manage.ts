// Website listings' changes (design/CrmListings.dc.html), each one transaction with its audit events, after which the
// website's cached pages are refreshed (src/server/inventory/website.ts: the Properties grid, quick view and compare,
// the property page, Home's carousel, the projects' pages):
// - `saveListing` ("Publish changes"): the fields the editor changed: the listing's own (title, type, completion,
//   description, amenities, the visibility switches, SEO title and description, link preview photo, the photos in
//   order with their alt text) and its unit's price and size (src/server/inventory/catalogue.ts). Never the status:
//   that is Units & reservations' (plan §4 deviation 8; Req §6);
// - `setListingPublished` (the row's switch; the editor's "Published on the website"): the same `listings.published`
//   flag as Units & reservations' "On website", through its transition (audited on the unit);
// - `setListingFeatured` (the star: "Featured on Home");
// - `createListing` ("+ New listing"): a draft listing for a unit that has none (a listing is 1:1 with its unit);
// - `uploadListingPhoto`: a photo written to the media volume, for the editor's draft (attached by "Publish changes").
// Permissions: Properties & projects (catalogue: f v e v e v): Super Admin, Sales Manager and Content Editor edit and
// create; everyone else views. "View as" is read-only.
import 'server-only';
import { randomUUID } from 'node:crypto';
import { and, eq, inArray, max } from 'drizzle-orm';
import * as z from 'zod';
import { AMENITIES, LIMITS, READY, type EditorPhoto, type ListingChanges, type ListingPatch } from '@/lib/crm/listings';
import { slugOf } from '@/lib/crm/projects';
import { LOAN_LIMITS } from '@/lib/loan';
import { CATEGORY_LABEL, completionOf, type UnitCategory } from '@/lib/site/listing-text';
import { SEO_DESCRIPTION_MAX, SEO_TITLE_MAX, listingSlug } from '@/lib/site/listing-seo';
import { audit } from '@/server/audit';
import type { CrmUser } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import { UNIT_CATEGORIES, type L10n } from '@/server/db/schema/_shared';
import type { Database, Tx } from '@/server/db/types';
import { MAX_PRICE_ETB, MAX_SIZE_M2, setUnitFacts } from '@/server/inventory/catalogue';
import { setOnWebsite } from '@/server/inventory/transitions';
import { createHomeUnit, lockUnit, touchUnit } from '@/server/inventory/units';
import { refreshWebsite } from '@/server/inventory/website';
import { nextId } from '@/server/leads/db';
import { FORBIDDEN, conflict, invalid, type Refused } from '@/server/leads/manage';
import { preparePhoto, storeFile, type UploadedFile } from '@/server/media/upload';

export type ListingDone = {
  ok: true;
  status?: 200 | 201;
  message: string;
  patch?: ListingPatch;
  id?: string;
  photo?: EditorPhoto;
  /** Nothing was written (the website needs no refresh). */
  unchanged?: true;
};
export type ListingOutcome = ListingDone | Refused;

export const LISTING_NOT_FOUND: Refused = {
  ok: false,
  status: 404,
  error: 'not_found',
  message: 'This listing no longer exists.',
};

/** Keeps the other language when the English text changes; '' with no other language = NULL. */
const withEn = (old: L10n | null, en: string): L10n | null => (en || old?.am ? { ...(old ?? {}), en } : null);

const uuid = z.string().regex(/^[0-9a-f-]{36}$/i);
const changesSchema = z
  .object({
    title: z.string().trim().max(LIMITS.title),
    type: z.string().trim().min(1).max(40),
    price: z.number().finite(),
    m2: z.number().finite(),
    compl: z.string().trim().min(1).max(60),
    desc: z.string().max(LIMITS.description),
    amen: z.array(z.string().trim().min(1).max(40)).max(30),
    published: z.boolean(),
    featured: z.boolean(),
    showOnMap: z.boolean(),
    showPrice: z.boolean(),
    allowCompare: z.boolean(),
    loan: z
      .object({
        on: z.boolean(),
        down: z.number().finite().nullable(),
        years: z.number().finite().nullable(),
        rate: z.number().finite().nullable(),
      })
      .strict(),
    seoTitle: z.string().trim().max(400),
    seoDescription: z.string().trim().max(1000),
    og: z.union([z.literal(''), uuid]),
    photos: z.array(z.object({ id: uuid, alt: z.string().trim().max(400) })).max(200),
  })
  .partial()
  .strict();

/** The editor's words for each field (the audit log's "Changed title, description and SEO title"). */
const FIELD_NAMES: Record<string, string> = {
  title: 'title',
  type: 'type',
  compl: 'completion',
  desc: 'description',
  amen: 'amenities',
  showOnMap: 'shown on the map',
  showPrice: 'price shown',
  allowCompare: 'compare',
  loan: 'loan terms',
  seoTitle: 'SEO title',
  seoDescription: 'SEO description',
  og: 'link preview photo',
};

/** The listing row, locked, with what its changes need from its unit, unit type and project. */
async function lockListing(tx: Tx, id: string) {
  const [l] = await tx.select().from(t.listings).where(eq(t.listings.id, id)).for('update');
  if (!l) return null;
  const [ctx] = await tx
    .select({
      category: t.unitTypes.category,
      projectName: t.projects.name,
      projectStatus: t.projects.status,
      projectHandover: t.projects.handoverLabel,
    })
    .from(t.units)
    .innerJoin(t.unitTypes, eq(t.unitTypes.id, t.units.unitTypeId))
    .innerJoin(t.projects, eq(t.projects.id, t.units.projectId))
    .where(eq(t.units.id, l.unitId));
  return { ...l, ...ctx! };
}

/** The listing's unit's ID (to lock the unit first, as every inventory change does). */
async function unitOf(db: Database | Tx, id: string): Promise<string | null> {
  const [l] = await db.select({ unitId: t.listings.unitId }).from(t.listings).where(eq(t.listings.id, id));
  return l?.unitId ?? null;
}

/** Runs the transaction; a committed change refreshes the website's cached pages. */
async function run(db: Database, work: (tx: Tx) => Promise<ListingOutcome>): Promise<ListingOutcome> {
  const result = await db.transaction(work);
  if (result.ok && !result.unchanged) refreshWebsite();
  return result;
}

/**
 * "Publish changes": the editor's changed fields. Answers the message the design's toast shows, and the listing's new
 * values (`patch`) for the screen until it has the server's copy.
 */
export async function saveListing(
  db: Database,
  user: CrmUser,
  id: string,
  input: unknown,
  now = new Date(),
): Promise<ListingOutcome> {
  if (!can(user, 'catalogue.edit')) return FORBIDDEN;
  const parsed = changesSchema.safeParse(input ?? {});
  if (!parsed.success) return invalid('Some of the changes could not be read: reload the page and try again.');
  const c: ListingChanges = parsed.data;

  // Field rules the editor shows next to its fields.
  const errors: Record<string, string> = {};
  if (c.title !== undefined && !c.title) errors.title = 'Give the listing a title.';
  if (c.price !== undefined && (c.price <= 0 || c.price * 1_000_000 > MAX_PRICE_ETB))
    errors.price = 'Enter the price in millions of birr (e.g. 21.4).';
  if (c.m2 !== undefined && (c.m2 <= 0 || c.m2 > MAX_SIZE_M2)) errors.m2 = 'Enter the size in m².';
  if (c.seoTitle !== undefined && c.seoTitle.length > SEO_TITLE_MAX)
    errors.seoTitle = `Keep the SEO title to ${SEO_TITLE_MAX} characters (now ${c.seoTitle.length}).`;
  if (c.seoDescription !== undefined && c.seoDescription.length > SEO_DESCRIPTION_MAX)
    errors.seoDescription = `Keep the SEO description to ${SEO_DESCRIPTION_MAX} characters (now ${c.seoDescription.length}).`;
  if (c.loan) {
    // Switched on, the three terms are needed; switched off, they may wait (kept for when it is switched on).
    const { on, down, years, rate } = c.loan;
    const whole = (v: number | null, [min, max]: readonly [number, number]) =>
      v !== null && Number.isInteger(v) && v >= min && v <= max;
    if ((on || down !== null) && !whole(down, LOAN_LIMITS.minDown))
      errors.loanDown = `Enter the lowest down payment in percent (${LOAN_LIMITS.minDown[0]} to ${LOAN_LIMITS.minDown[1]}).`;
    if ((on || years !== null) && !whole(years, LOAN_LIMITS.years))
      errors.loanYears = `Enter the longest term in years (${LOAN_LIMITS.years[0]} to ${LOAN_LIMITS.years[1]}).`;
    if ((on || rate !== null) && !(rate !== null && rate >= LOAN_LIMITS.rate[0] && rate <= LOAN_LIMITS.rate[1]))
      errors.loanRate = `Enter the interest a year in percent (0 for none, ${LOAN_LIMITS.rate[1]} at most).`;
  }
  if (c.photos && c.photos.length > LIMITS.photos) errors.photos = `A listing shows ${LIMITS.photos} photos at most.`;
  if (c.photos && new Set(c.photos.map((p) => p.id)).size !== c.photos.length)
    errors.photos = 'A photo is listed twice.';
  for (const p of c.photos ?? []) {
    if (p.alt.length > LIMITS.alt) errors[`photo:${p.id}`] = `Keep it to ${LIMITS.alt} characters.`;
  }
  if (Object.keys(errors).length) return invalid(Object.values(errors)[0]!, errors);

  const unitId = await unitOf(db, id);
  if (!unitId) return LISTING_NOT_FOUND;

  return run(db, async (tx) => {
    const unit = await lockUnit(tx, unitId);
    const l = await lockListing(tx, id);
    if (!unit || !l || l.unitId !== unitId) return LISTING_NOT_FOUND;
    const set: Partial<typeof t.listings.$inferInsert> = {};
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    const fields: string[] = [];
    const patch: ListingPatch = {};
    const changed = (key: string, from: unknown, to: unknown) => {
      before[key] = from;
      after[key] = to;
      if (FIELD_NAMES[key]) fields.push(FIELD_NAMES[key]!);
    };

    if (c.title !== undefined && c.title !== l.title.en) {
      set.title = { ...l.title, en: c.title };
      set.seoSlug = listingSlug(c.title, l.projectName, l.id);
      changed('title', l.title.en, c.title);
      patch.title = c.title;
      patch.slug = set.seoSlug;
    }
    const category = l.category as UnitCategory;
    if (c.type !== undefined) {
      const typeLabel = c.type === CATEGORY_LABEL[category] ? null : c.type;
      if (typeLabel !== l.typeLabel) {
        set.typeLabel = typeLabel;
        changed('type', l.typeLabel ?? CATEGORY_LABEL[category], c.type);
        patch.type = c.type;
      }
    }
    if (c.compl !== undefined) {
      const own = completionOf(l.projectStatus, l.projectHandover, null);
      const now0 = completionOf(l.projectStatus, l.projectHandover, l.handoverLabel).label;
      if (c.compl !== now0) {
        let handover: string | null;
        if (c.compl === own.label) handover = null;
        else if (c.compl === READY) {
          return invalid('This unit’s project is off-plan: it is ready to move when its project is (Projects).', {
            compl: 'Ready to move follows the project’s status.',
          });
        } else {
          const m = /^Off-plan · (.{1,40})$/.exec(c.compl);
          if (!m) return invalid('Choose the completion from the list.', { compl: 'Choose from the list.' });
          handover = m[1]!;
        }
        set.handoverLabel = handover;
        changed('compl', now0, c.compl);
        patch.compl = c.compl;
      }
    }
    if (c.desc !== undefined && c.desc.trim() !== (l.description?.en ?? '')) {
      set.description = withEn(l.description, c.desc.trim());
      changed('desc', l.description?.en ?? '', c.desc.trim());
      patch.desc = c.desc.trim();
    }
    if (c.amen !== undefined) {
      const amen = [...new Set(c.amen)];
      const old = l.amenities ?? [];
      if (amen.length !== old.length || amen.some((a, i) => a !== old[i])) {
        // The design's order first, then any others.
        const ordered = [...AMENITIES.filter((a) => amen.includes(a)), ...amen.filter((a) => !AMENITIES.includes(a))];
        set.amenities = ordered;
        changed('amen', old, ordered);
        patch.amen = ordered;
      }
    }
    for (const key of ['showOnMap', 'showPrice', 'allowCompare'] as const) {
      if (c[key] !== undefined && c[key] !== l[key]) {
        set[key] = c[key];
        changed(key, l[key], c[key]);
        patch[key] = c[key];
      }
    }
    if (c.loan) {
      const old = {
        on: l.loanAvailable,
        down: l.loanMinDownPercent,
        years: l.loanMaxYears,
        rate: l.loanRatePercent === null ? null : Number(l.loanRatePercent),
      };
      const next = { ...c.loan, rate: c.loan.rate === null ? null : Math.round(c.loan.rate * 100) / 100 };
      if (old.on !== next.on || old.down !== next.down || old.years !== next.years || old.rate !== next.rate) {
        set.loanAvailable = next.on;
        set.loanMinDownPercent = next.down;
        set.loanMaxYears = next.years;
        set.loanRatePercent = next.rate;
        changed('loan', old, next);
        patch.loan = next;
      }
    }
    if (c.seoTitle !== undefined && c.seoTitle !== (l.seoTitle?.en ?? '')) {
      set.seoTitle = withEn(l.seoTitle, c.seoTitle);
      changed('seoTitle', l.seoTitle?.en ?? '', c.seoTitle);
      patch.seoTitle = c.seoTitle;
    }
    if (c.seoDescription !== undefined && c.seoDescription !== (l.seoDescription?.en ?? '')) {
      set.seoDescription = withEn(l.seoDescription, c.seoDescription);
      changed('seoDescription', l.seoDescription?.en ?? '', c.seoDescription);
      patch.seoDescription = c.seoDescription;
    }

    // ── Photos: the gallery in order (the first is the cover), with their alt text ──
    const current = await tx
      .select({
        mediaId: t.listingImages.mediaId,
        caption: t.listingImages.caption,
        objectPosition: t.listingImages.objectPosition,
        alt: t.media.alt,
      })
      .from(t.listingImages)
      .innerJoin(t.media, eq(t.media.id, t.listingImages.mediaId))
      .where(eq(t.listingImages.listingId, id))
      .orderBy(t.listingImages.sort);
    let gallery = current.map((p) => p.mediaId);
    if (!gallery.length && l.coverMediaId) gallery = [l.coverMediaId];
    let photoEvent: Record<string, unknown> | null = null;
    if (c.photos) {
      const ids = c.photos.map((p) => p.id);
      const known = new Map(current.map((p) => [p.mediaId, p]));
      const fresh = ids.filter((m) => !known.has(m) && m !== l.coverMediaId);
      const uploads = fresh.length
        ? await tx
            .select({ id: t.media.id, alt: t.media.alt })
            .from(t.media)
            .where(and(inArray(t.media.id, fresh), eq(t.media.listingId, id), eq(t.media.folder, 'listings')))
        : [];
      if (uploads.length !== fresh.length) {
        return invalid('A photo is no longer available: reload the page and try again.', {
          photos: 'Reload the page.',
        });
      }
      const coverOnly =
        l.coverMediaId && !known.has(l.coverMediaId)
          ? (
              await tx.select({ id: t.media.id, alt: t.media.alt }).from(t.media).where(eq(t.media.id, l.coverMediaId))
            )[0]
          : undefined;
      const mediaAlt = (m: string) =>
        known.get(m)?.alt?.en ?? uploads.find((u) => u.id === m)?.alt?.en ?? coverOnly?.alt?.en ?? '';
      const altNow = (m: string) => known.get(m)?.caption?.en || mediaAlt(m);
      const altErrors: Record<string, string> = {};
      for (const p of c.photos) if (!p.alt) altErrors[`photo:${p.id}`] = 'Describe this photo (alt text).';
      if (Object.keys(altErrors).length) {
        return invalid('Every photo needs alt text: describe what it shows.', altErrors);
      }
      const reordered = ids.join() !== gallery.join();
      const altChanged = c.photos.some((p) => p.alt !== altNow(p.id));
      if (reordered || altChanged) {
        const removed = gallery.filter((m) => !ids.includes(m));
        const added = ids.filter((m) => !gallery.includes(m));
        await tx.delete(t.listingImages).where(eq(t.listingImages.listingId, id));
        if (ids.length) {
          await tx.insert(t.listingImages).values(
            c.photos.map((p, sort) => {
              const k = known.get(p.id);
              // An attached photo keeps the listing's own label unless its alt text changed; a new upload's text is
              // its media's alt (no visible caption).
              const caption = k
                ? p.alt === altNow(p.id)
                  ? k.caption
                  : withEn(k.caption, p.alt)
                : fresh.includes(p.id) || p.alt === mediaAlt(p.id)
                  ? null
                  : { en: p.alt };
              return { listingId: id, mediaId: p.id, sort, caption, objectPosition: k?.objectPosition ?? null };
            }),
          );
        }
        for (const p of c.photos) {
          if (fresh.includes(p.id) && p.alt !== mediaAlt(p.id)) {
            await tx
              .update(t.media)
              .set({ alt: { en: p.alt }, updatedAt: now })
              .where(eq(t.media.id, p.id));
          }
        }
        const cover = ids[0] ?? null;
        if (cover !== l.coverMediaId) {
          set.coverMediaId = cover;
          set.coverObjectPosition = (cover && known.get(cover)?.objectPosition) || null;
        }
        photoEvent = {
          count: ids.length,
          added: added.length,
          removed: removed.length,
          cover: cover !== (gallery[0] ?? null),
          reordered,
          alt: altChanged,
          photos: ids,
        };
        gallery = ids;
        patch.photos = c.photos.map((p) => ({ id: p.id, alt: p.alt, url: '', width: null, height: null }));
      }
    }

    // ── The link preview photo: one of the photos ('' = the cover) ──
    let og = c.og !== undefined ? c.og || null : l.ogMediaId;
    if (og && !gallery.includes(og)) {
      if (c.og) return invalid('Choose the link preview photo from the listing’s photos.', { og: 'Choose a photo.' });
      og = null;
    }
    if (og !== l.ogMediaId) {
      set.ogMediaId = og;
      if (c.og !== undefined) changed('og', l.ogMediaId ?? '', og ?? '');
      patch.og = og ?? '';
    }

    // ── Publishing and Home ──
    const publish = c.published !== undefined && c.published !== l.published ? c.published : undefined;
    if (publish !== undefined) {
      if (publish && !(set.title ?? l.title).en.trim()) {
        return invalid('Give the listing a title before it goes on the website.', { title: 'Give it a title.' });
      }
      if (publish && !gallery.length) {
        return conflict('not_ready', `${id} needs at least one photo before it can go on the website.`);
      }
      set.published = publish;
      patch.published = publish;
    } else if (l.published && !gallery.length) {
      return invalid('A listing on the website needs at least one photo: unpublish it first.', {
        photos: 'Keep at least one photo.',
      });
    }
    const feature = c.featured !== undefined && c.featured !== l.featuredOnHome ? c.featured : undefined;
    if (feature !== undefined) {
      set.featuredOnHome = feature;
      if (feature) set.homeSort = await nextHomeSort(tx);
      patch.featured = feature;
    }

    // ── The unit's price and size (catalogue facts on the unit; never its status) ──
    const factIds = await setUnitFacts(
      tx,
      user,
      { id: unit.id, code: unit.code, priceEtb: unit.priceEtb, sizeM2: unit.sizeM2 },
      {
        ...(c.price !== undefined && { priceEtb: Math.round(c.price * 1_000_000) }),
        ...(c.m2 !== undefined && { sizeM2: Math.round(c.m2 * 10) / 10 }),
      },
      { listingId: id, now },
    );
    if (c.price !== undefined) patch.price = Math.round(c.price * 10) / 10;
    if (c.m2 !== undefined) patch.m2 = Math.round(c.m2 * 10) / 10;

    const nothing = !Object.keys(set).length && !factIds.length && !photoEvent;
    if (nothing) return { ok: true, message: 'Nothing to publish', unchanged: true };

    await tx
      .update(t.listings)
      .set({ ...set, lastEditedBy: user.actor.id, updatedAt: now })
      .where(eq(t.listings.id, id));
    const base = { actorId: user.actor.id, ip: user.ip, at: now };
    if (fields.length) {
      await audit(tx, {
        ...base,
        action: 'listing.updated',
        entity: 'listing',
        entityId: id,
        before,
        after: { ...after, fields },
      });
    }
    if (photoEvent) {
      await audit(tx, {
        ...base,
        action: 'listing.photos_changed',
        entity: 'listing',
        entityId: id,
        before: { photos: current.map((p) => p.mediaId) },
        after: photoEvent,
      });
    }
    if (feature !== undefined) {
      await audit(tx, {
        ...base,
        action: 'listing.featured_changed',
        entity: 'listing',
        entityId: id,
        before: { featured: !feature },
        after: { featured: feature },
      });
    }
    if (publish !== undefined) {
      // The same flag and audit event as Units & reservations' "On website" switch (on the unit).
      await audit(tx, {
        ...base,
        action: 'unit.visibility_changed',
        entity: 'unit',
        entityId: unit.id,
        before: { live: !publish },
        after: { live: publish, code: unit.code, listingId: id },
      });
    }
    // The unit's version moves on (Units & reservations shows the listing's state and its trail).
    if (publish !== undefined || factIds.length) await touchUnit(tx, unit.id, now);
    const live = set.published ?? l.published;
    return {
      ok: true,
      message: live
        ? `${id} published · Properties page updated · logged in audit trail`
        : `${id} saved · not on the website until it is published · logged in audit trail`,
      patch,
    };
  });
}

async function nextHomeSort(tx: Tx): Promise<number> {
  const [m] = await tx
    .select({ n: max(t.listings.homeSort) })
    .from(t.listings)
    .where(eq(t.listings.featuredOnHome, true));
  return Math.min(Number(m?.n ?? -1) + 1, 32_000);
}

const publishSchema = z.object({ published: z.boolean() });

/**
 * The row's publish switch: the listing's `published` flag, through Units & reservations' "On website" transition
 * (one flag, audited on the unit as `unit.visibility_changed`; a listing without a title or photo is refused).
 */
export async function setListingPublished(
  db: Database,
  user: CrmUser,
  id: string,
  input: unknown,
  now = new Date(),
): Promise<ListingOutcome> {
  if (!can(user, 'catalogue.edit')) return FORBIDDEN;
  const parsed = publishSchema.safeParse(input ?? {});
  if (!parsed.success) return invalid('Choose whether the listing is on the website.');
  const unitId = await unitOf(db, id);
  if (!unitId) return LISTING_NOT_FOUND;
  const { published } = parsed.data;
  const r = await setOnWebsite(db, user, unitId, { live: published }, now);
  if (!r.ok) return r;
  return {
    ok: true,
    message: published ? `${id} published to the website` : `${id} hidden from the website`,
    patch: { published },
  };
}

const featureSchema = z.object({ featured: z.boolean() });

/** The star: "Featured on Home" (Home's "Available now" gallery shows the published featured listings, newest last). */
export async function setListingFeatured(
  db: Database,
  user: CrmUser,
  id: string,
  input: unknown,
  now = new Date(),
): Promise<ListingOutcome> {
  if (!can(user, 'catalogue.edit')) return FORBIDDEN;
  const parsed = featureSchema.safeParse(input ?? {});
  if (!parsed.success) return invalid('Choose whether the listing is featured on Home.');
  const { featured } = parsed.data;
  return run(db, async (tx) => {
    const [l] = await tx
      .select({ featured: t.listings.featuredOnHome })
      .from(t.listings)
      .where(eq(t.listings.id, id))
      .for('update');
    if (!l) return LISTING_NOT_FOUND;
    if (l.featured === featured) {
      return {
        ok: true,
        message: featured ? `${id} is already featured on Home` : `${id} is not featured on Home`,
        patch: { featured },
        unchanged: true,
      };
    }
    await tx
      .update(t.listings)
      .set({
        featuredOnHome: featured,
        ...(featured && { homeSort: await nextHomeSort(tx) }),
        lastEditedBy: user.actor.id,
        updatedAt: now,
      })
      .where(eq(t.listings.id, id));
    await audit(tx, {
      actorId: user.actor.id,
      action: 'listing.featured_changed',
      entity: 'listing',
      entityId: id,
      before: { featured: l.featured },
      after: { featured },
      ip: user.ip,
      at: now,
    });
    return {
      ok: true,
      message: featured ? `${id} featured on Home` : `${id} removed from Home`,
      patch: { featured },
    };
  });
}

const createSchema = z.object({ unit: uuid });

/** A new listing's title from its unit type: "3 bed apartment", "Penthouse", "Office floor". */
export function draftTitle(typeLabel: string, category: UnitCategory): string {
  const word = CATEGORY_LABEL[category].toLowerCase();
  const label = typeLabel.trim();
  return label.toLowerCase().includes(word) || category === 'office' || category === 'retail'
    ? label
    : `${label} ${word}`;
}

/** "+ New listing": a draft (not published) listing for a unit without one, with the next GS-P ID (201). */
export async function createListing(
  db: Database,
  user: CrmUser,
  input: unknown,
  now = new Date(),
): Promise<ListingOutcome> {
  if (!can(user, 'catalogue.create')) return FORBIDDEN;
  const parsed = createSchema.safeParse(input ?? {});
  if (!parsed.success) return invalid('Choose the unit the listing is for.', { unit: 'Choose a unit.' });
  return run(db, async (tx) => {
    const unit = await lockUnit(tx, parsed.data.unit);
    if (!unit) return invalid('This unit no longer exists.', { unit: 'Choose another unit.' });
    if (unit.listingId) return conflict('listed', `${unit.code} already has a listing: ${unit.listingId}.`);
    if (unit.status === 'sold') return conflict('sold', `${unit.code} is sold: it can’t be listed for sale.`);
    const [type] = await tx
      .select({
        label: t.unitTypes.label,
        category: t.unitTypes.category,
        amenities: t.projects.amenities,
      })
      .from(t.unitTypes)
      .innerJoin(t.projects, eq(t.projects.id, t.unitTypes.projectId))
      .where(eq(t.unitTypes.id, unit.unitTypeId));
    const [order] = await tx.select({ n: max(t.listings.sortOrder) }).from(t.listings);
    const id = await nextId(tx, 'listing');
    const title = draftTitle(type!.label, type!.category as UnitCategory);
    await tx.insert(t.listings).values({
      id,
      unitId: unit.id,
      title: { en: title },
      // The project's amenities the design's list knows (they become website filters).
      amenities: AMENITIES.filter((a) => (type!.amenities ?? []).some((x) => x.toLowerCase() === a.toLowerCase())),
      published: false,
      seoSlug: listingSlug(title, unit.projectName, id),
      sortOrder: Number(order?.n ?? 0) + 1,
      lastEditedBy: user.actor.id,
      createdAt: now,
      updatedAt: now,
    });
    await touchUnit(tx, unit.id, now);
    await audit(tx, {
      actorId: user.actor.id,
      action: 'listing.created',
      entity: 'listing',
      entityId: id,
      after: { code: unit.code, unitId: unit.id, title },
      ip: user.ip,
      at: now,
    });
    return { ok: true, status: 201, message: `Draft listing ${id} created · not yet published`, id };
  });
}

const standaloneSchema = z
  .object({
    name: z.string().trim().max(400),
    category: z.enum(UNIT_CATEGORIES),
    site: z.string().trim().max(32),
    bedrooms: z.number().int().min(0).max(20).nullable(),
    bathrooms: z.number().int().min(0).max(20).nullable(),
    m2: z.number().finite().nullable(),
    price: z.number().finite().nullable(),
    ready: z.boolean(),
  })
  .strict();

/** The project type a stand-alone home's own project gets. */
const STANDALONE_TYPE: Record<UnitCategory, t.ProjectType> = {
  apartment: 'apartments',
  studio: 'apartments',
  penthouse: 'apartments',
  villa: 'villas',
  townhouse: 'townhouses',
  office: 'commercial',
  retail: 'commercial',
};

/** A stand-alone home's unit type: "5 bed villa", "3 bed", "Studio", "Office". */
function standaloneLabel(category: UnitCategory, bedrooms: number | null): string {
  const word = CATEGORY_LABEL[category];
  if (!bedrooms || category === 'studio' || category === 'office' || category === 'retail') return word;
  return category === 'apartment' ? `${bedrooms} bed` : `${bedrooms} bed ${word.toLowerCase()}`;
}

/**
 * "A stand-alone home" (Website listings' "+ New listing"; at the owner's request, 12 Nov 2026): a home that is part of
 * no compound or building, such as a single villa. Every home belongs to a project (its site, completion, payment plan
 * and sales team come from it), so this makes one for it in the same step: a project marked `standalone` that holds
 * the one home, has no page of its own and is never on the Projects page; then its unit type, its unit (Available)
 * and its draft listing, each audited. The home is published like any listing; its project is edited in Projects.
 */
export async function createStandaloneHome(
  db: Database,
  user: CrmUser,
  input: unknown,
  now = new Date(),
): Promise<ListingOutcome> {
  if (!can(user, 'catalogue.create')) return FORBIDDEN;
  const parsed = standaloneSchema.safeParse(input ?? {});
  if (!parsed.success) return invalid('This home could not be read: reload the page and try again.');
  const h = parsed.data;
  const errors: Record<string, string> = {};
  const name = h.name.replace(/\s+/g, ' ').trim();
  if (!name) errors.name = 'Give the home a name (for example “Garden villa in Ayat”).';
  else if (name.length > 160) errors.name = 'Keep the name to 160 characters.';
  if (!h.site) errors.site = 'Choose the site the home is at.';
  if (h.m2 !== null && !(h.m2 > 0 && h.m2 <= MAX_SIZE_M2)) errors.m2 = 'Enter the size in m².';
  if (h.price !== null && !(h.price > 0 && h.price * 1_000_000 <= MAX_PRICE_ETB))
    errors.price = 'Enter the price in millions of birr (e.g. 21.4).';
  if (Object.keys(errors).length) return invalid(Object.values(errors)[0]!, errors);

  return run(db, async (tx) => {
    const [site] = await tx.select({ id: t.sites.id, name: t.sites.name }).from(t.sites).where(eq(t.sites.id, h.site));
    if (!site) return invalid('This site no longer exists: choose another.', { site: 'Choose a site.' });

    // Its project: one ID and page address from its name, free among the projects.
    const taken = await tx.select({ id: t.projects.id, slug: t.projects.slug }).from(t.projects).for('update');
    const used = new Set(taken.flatMap((p) => [p.id, p.slug]));
    const base = slugOf(name).slice(0, 28) || 'home';
    let projectId = base;
    for (let n = 2; used.has(projectId); n++) projectId = `${base}-${n}`;
    const [order] = await tx.select({ n: max(t.projects.sortOrder) }).from(t.projects);
    await tx.insert(t.projects).values({
      id: projectId,
      slug: projectId,
      name,
      siteId: site.id,
      area: site.name,
      type: STANDALONE_TYPE[h.category],
      status: h.ready ? 'ready_to_move' : 'under_construction',
      progressPercent: h.ready ? 100 : 0,
      standalone: true,
      published: false,
      sortOrder: Number(order?.n ?? 0) + 1,
      createdAt: now,
      updatedAt: now,
    });
    const base0 = { actorId: user.actor.id, ip: user.ip, at: now };
    await audit(tx, {
      ...base0,
      action: 'project.created',
      entity: 'project',
      entityId: projectId,
      after: { name, slug: projectId, status: h.ready ? 'ready_to_move' : 'under_construction', standalone: true },
    });

    const label = standaloneLabel(h.category, h.bedrooms);
    const sizeM2 = h.m2 === null ? null : Math.round(h.m2 * 10) / 10;
    const priceEtb = h.price === null ? null : Math.round(h.price * 1_000_000);
    const [type] = await tx
      .insert(t.unitTypes)
      .values({
        projectId,
        label,
        category: h.category,
        bedrooms: h.bedrooms,
        bathrooms: h.bathrooms,
        sizeM2,
        basePriceEtb: priceEtb,
        sort: 0,
        createdAt: now,
        updatedAt: now,
      })
      .$returningId();
    await audit(tx, {
      ...base0,
      action: 'unit_type.created',
      entity: 'unit_type',
      entityId: String(type!.id),
      after: { label, category: h.category, projectId, projectName: name },
    });

    const unitId = randomUUID();
    const code = 'HOME-1';
    await createHomeUnit(tx, { id: unitId, projectId, unitTypeId: type!.id, code, sizeM2, priceEtb }, now);
    await audit(tx, {
      ...base0,
      action: 'unit.created',
      entity: 'unit',
      entityId: unitId,
      after: { code, projectId, unitTypeId: type!.id, sizeM2, priceEtb, source: 'standalone' },
    });

    const [last] = await tx.select({ n: max(t.listings.sortOrder) }).from(t.listings);
    const id = await nextId(tx, 'listing');
    const title = draftTitle(label, h.category);
    await tx.insert(t.listings).values({
      id,
      unitId,
      title: { en: title },
      amenities: [],
      published: false,
      seoSlug: listingSlug(title, name, id),
      sortOrder: Number(last?.n ?? 0) + 1,
      lastEditedBy: user.actor.id,
      createdAt: now,
      updatedAt: now,
    });
    await audit(tx, {
      ...base0,
      action: 'listing.created',
      entity: 'listing',
      entityId: id,
      after: { code, unitId, title, standalone: name },
    });
    return {
      ok: true,
      status: 201,
      message: `${name} created as draft listing ${id} · add its photos, then publish it`,
      id,
    };
  });
}

/**
 * A photo for the listing's editor: checked and re-encoded (src/server/media/upload.ts), written to the media volume
 * and recorded as a `media` row of the listing (folder `listings`), audited as `media.uploaded` (201). It joins the
 * listing's photos with "Publish changes"; an upload never attached is removed by the daily cleanup after a day.
 */
export async function uploadListingPhoto(
  db: Database,
  user: CrmUser,
  id: string,
  file: UploadedFile | null,
  now = new Date(),
): Promise<ListingOutcome> {
  if (!can(user, 'catalogue.edit')) return FORBIDDEN;
  if (!file) return invalid('Choose a photo to upload.', { file: 'Choose a photo.' });
  const [l] = await db.select({ id: t.listings.id }).from(t.listings).where(eq(t.listings.id, id));
  if (!l) return LISTING_NOT_FOUND;
  const photo = await preparePhoto(file);
  if (!photo.ok) {
    return { ok: false, status: 400, error: photo.error, message: photo.message };
  }
  const stored = await storeFile(`listings/${id.toLowerCase()}`, 'webp', photo.data);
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
        folder: 'listings',
        listingId: id,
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
          listingId: id,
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
    message: 'Photo uploaded · add its alt text, then publish the changes',
    photo: { id: stored.id, url: stored.url, width: photo.width, height: photo.height, alt: '', fresh: true },
  };
}

/**
 * "Delete listing" (the matrix's Full column: Super Admin): a listing nothing has happened in is removed for good, such
 * as a draft made by mistake. Refused while it is on the website and when people enquired about it or booked a visit to
 * it: such a listing is kept, and taken off the website with its switch instead. Its photos stay in the media library
 * (an upload nothing shows is removed by the daily cleanup) and its unit stays, Available, ready for another listing.
 * Audited as `listing.deleted`.
 */
export async function deleteListing(
  db: Database,
  user: CrmUser,
  id: string,
  now = new Date(),
): Promise<ListingOutcome> {
  if (!can(user, 'catalogue.manage')) return FORBIDDEN;
  return run(db, async (tx) => {
    const [l] = await tx
      .select({
        id: t.listings.id,
        published: t.listings.published,
        title: t.listings.title,
        unitId: t.listings.unitId,
        code: t.units.code,
      })
      .from(t.listings)
      .innerJoin(t.units, eq(t.units.id, t.listings.unitId))
      .where(eq(t.listings.id, id))
      .for('update');
    if (!l) return LISTING_NOT_FOUND;
    if (l.published) {
      return conflict(
        'published',
        `${id} is on the website: switch “Published on the website” off and publish the change first.`,
      );
    }
    const [enquiries, visits] = await Promise.all([
      tx.$count(t.leads, eq(t.leads.listingId, id)),
      tx.$count(t.siteVisits, eq(t.siteVisits.listingId, id)),
    ]);
    const kept = [
      enquiries ? `${enquiries} enquir${enquiries === 1 ? 'y' : 'ies'}` : '',
      visits ? `${visits} visit${visits === 1 ? '' : 's'}` : '',
    ].filter(Boolean);
    if (kept.length) {
      return conflict(
        'in_use',
        `${id} has ${kept.join(' and ')}: it can’t be deleted, so their history is kept. It stays hidden while it is not published.`,
      );
    }
    const photos = await tx.$count(t.listingImages, eq(t.listingImages.listingId, id));
    await tx.delete(t.listings).where(eq(t.listings.id, id));
    await touchUnit(tx, l.unitId, now);
    await audit(tx, {
      actorId: user.actor.id,
      action: 'listing.deleted',
      entity: 'listing',
      entityId: id,
      before: { code: l.code, unitId: l.unitId, title: l.title.en, photos },
      after: { code: l.code },
      ip: user.ip,
      at: now,
    });
    return { ok: true, message: `${id} deleted · ${l.code} is Available again for a new listing` };
  });
}
