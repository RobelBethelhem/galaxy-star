// Website listings' Floor plans tab (design/CrmListings.dc.html): "Edit room labels" (the rooms' names and areas on the
// design's 6 × 4 grid: what the website's quick view and property page draw) and "Replace plan (PDF or SVG)" (the
// approved plan's file: attached, replaced or removed; staff share it during verification, as the property page says).
//
// A plan (`floor_plans`) can be shared: the seed's indicative plans serve several projects (`b2` is a 2 bed in Bole Sky,
// Sarbet Heights, Ayat and Old Airport). A change made from one listing is for its project's unit type only, so a plan
// another unit type also uses is copied first ("copy on write"): the unit type's link then points at its own copy.
// Each change is one transaction, audited as `floor_plan.changed`, then the website's cached pages are refreshed.
//
// "Add floor plan" (an addition, 17 Nov 2026, found by the owner's own test): a unit type made in the CRM has no plan,
// and the tab's two actions need one. Its first plan starts as a copy of a layout's rooms (one of the indicative
// plans), the unit type's own from the start; staff then set its room labels and attach the approved plan.
//
// A plan's own drawing (18 Nov 2026, the owner's choice; an owner-approved deviation from the designs' room diagram):
// the plan's file may be a picture (JPG, PNG or WebP) or an SVG, and the website then shows it in place of the room
// diagram; a PDF stays a file for staff. "Add floor plan" also takes the drawing alone (a plan without rooms).
import 'server-only';
import { randomBytes } from 'node:crypto';
import { and, count, eq } from 'drizzle-orm';
import * as z from 'zod';
import { LIMITS, type PlanTab } from '@/lib/crm/listings';
import type { UnitCategory } from '@/lib/site/listing-text';
import { audit } from '@/server/audit';
import type { CrmUser } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { Database, Tx } from '@/server/db/types';
import { refreshWebsite } from '@/server/inventory/website';
import { FORBIDDEN, conflict, invalid, type Refused } from '@/server/leads/manage';
import { deleteStored, preparePlanFile, storeFile, type PlanUpload, type UploadedFile } from '@/server/media/upload';
import { LISTING_NOT_FOUND } from './manage';
import { OWN_PLAN_PREFIX, parsePlanKey, planGroupOf, planKey, planLinks } from './plans';

export type PlanOutcome = { ok: true; message: string; plan: PlanTab } | Refused;
export type PlanAddOutcome = { ok: true; status: 201; message: string } | Refused;

const PLAN_NOT_SHOWN: Refused = {
  ok: false,
  status: 404,
  error: 'not_found',
  message: 'This floor plan is no longer shown for the listing: reload the page.',
};

/** The plan tab `key` of the listing (one its website pages show), with the listing's project and unit type. */
async function planOfListing(db: Database | Tx, listingId: string, key: unknown) {
  const at = parsePlanKey(key);
  const [l] = await db
    .select({
      unitTypeId: t.units.unitTypeId,
      category: t.unitTypes.category,
      projectId: t.units.projectId,
      projectName: t.projects.name,
      projectLabel: t.listings.projectLabel,
    })
    .from(t.listings)
    .innerJoin(t.units, eq(t.units.id, t.listings.unitId))
    .innerJoin(t.unitTypes, eq(t.unitTypes.id, t.units.unitTypeId))
    .innerJoin(t.projects, eq(t.projects.id, t.units.projectId))
    .where(eq(t.listings.id, listingId));
  if (!l) return { listing: null, link: null };
  if (!at) return { listing: l, link: null };
  const links = await planLinks(db, [l.projectId]);
  const { group } = planGroupOf(links, {
    unitTypeId: l.unitTypeId,
    category: l.category as UnitCategory,
    projectId: l.projectId,
    projectName: l.projectLabel ?? l.projectName,
  });
  const k = planKey(at.unitTypeId, at.sort);
  const tab = group.tabs.find((x) => x.key === k);
  const link = tab ? links.find((x) => planKey(x.unitTypeId, x.sort) === k)! : null;
  return { listing: l, link, tab };
}

const ownPlanId = () => `${OWN_PLAN_PREFIX}${randomBytes(5).toString('hex')}`;

/**
 * The unit type's own plan: the linked one if nobody else uses it, else a copy (rooms and file) that the link then
 * points at. Answers the plan's ID and whether it was copied.
 */
async function ownPlan(
  tx: Tx,
  unitTypeId: number,
  sort: number,
  name: string,
): Promise<{ id: string; copied: boolean; imageMediaId: string | null }> {
  const [link] = await tx
    .select({ planId: t.unitTypeFloorPlans.floorPlanId })
    .from(t.unitTypeFloorPlans)
    .where(and(eq(t.unitTypeFloorPlans.unitTypeId, unitTypeId), eq(t.unitTypeFloorPlans.sort, sort)))
    .for('update');
  const [plan] = await tx.select().from(t.floorPlans).where(eq(t.floorPlans.id, link!.planId)).for('update');
  const [users] = await tx
    .select({ n: count() })
    .from(t.unitTypeFloorPlans)
    .where(eq(t.unitTypeFloorPlans.floorPlanId, plan!.id));
  if (Number(users?.n ?? 0) <= 1) return { id: plan!.id, copied: false, imageMediaId: plan!.imageMediaId };
  const id = ownPlanId();
  await tx.insert(t.floorPlans).values({
    id,
    name: name.slice(0, 80),
    rooms: plan!.rooms,
    imageMediaId: plan!.imageMediaId,
  });
  await tx
    .update(t.unitTypeFloorPlans)
    .set({ floorPlanId: id })
    .where(and(eq(t.unitTypeFloorPlans.unitTypeId, unitTypeId), eq(t.unitTypeFloorPlans.sort, sort)));
  return { id, copied: true, imageMediaId: plan!.imageMediaId };
}

/** The tab as it is now (after the transaction). */
async function tabNow(db: Database, listingId: string, key: string): Promise<PlanTab | null> {
  const { tab } = await planOfListing(db, listingId, key);
  return tab ?? null;
}

const roomsSchema = z.object({
  plan: z.string().max(20),
  rooms: z
    .array(z.object({ name: z.string().trim().max(200), areaM2: z.number().finite() }))
    .min(1)
    .max(20),
});

/** "Edit room labels": each room's name and area (the grid positions stay). */
export async function savePlanRooms(
  db: Database,
  user: CrmUser,
  listingId: string,
  input: unknown,
  now = new Date(),
): Promise<PlanOutcome> {
  if (!can(user, 'catalogue.edit')) return FORBIDDEN;
  const parsed = roomsSchema.safeParse(input ?? {});
  if (!parsed.success) return invalid('Give every room a name and an area.');
  const { plan: key, rooms } = parsed.data;
  const errors: Record<string, string> = {};
  rooms.forEach((r, i) => {
    if (!r.name) errors[`room:${i}`] = 'Give the room a name.';
    else if (r.name.length > LIMITS.roomName) errors[`room:${i}`] = `Keep it to ${LIMITS.roomName} characters.`;
    else if (!(r.areaM2 > 0 && r.areaM2 <= 10_000)) errors[`room:${i}`] = 'Enter its area in m².';
  });
  if (Object.keys(errors).length) return invalid(Object.values(errors)[0]!, errors);

  const { listing, link, tab } = await planOfListing(db, listingId, key);
  if (!listing) return LISTING_NOT_FOUND;
  if (!link || !tab) return PLAN_NOT_SHOWN;
  if (rooms.length !== link.rooms.length) {
    return invalid('The plan changed meanwhile: reload the page and try again.');
  }
  const unitType = `${listing.projectName} ${link.typeLabel}${link.label !== link.typeLabel ? ` · ${link.label}` : ''}`;
  await db.transaction(async (tx) => {
    const own = await ownPlan(tx, link.unitTypeId, link.sort, unitType);
    const [current] = await tx
      .select({ rooms: t.floorPlans.rooms })
      .from(t.floorPlans)
      .where(eq(t.floorPlans.id, own.id));
    const next = current!.rooms.map((r, i) => ({
      ...r,
      name: rooms[i]!.name,
      areaM2: Math.round(rooms[i]!.areaM2 * 10) / 10,
    }));
    await tx.update(t.floorPlans).set({ rooms: next, updatedAt: now }).where(eq(t.floorPlans.id, own.id));
    await audit(tx, {
      actorId: user.actor.id,
      action: 'floor_plan.changed',
      entity: 'floor_plan',
      entityId: own.id,
      before: { rooms: current!.rooms.map((r) => [r.name, r.areaM2]), planId: link.planId },
      after: {
        change: 'rooms',
        name: unitType,
        unitType,
        listingId,
        copied: own.copied,
        rooms: next.map((r) => [r.name, r.areaM2]),
      },
      ip: user.ip,
      at: now,
    });
  });
  refreshWebsite();
  return {
    ok: true,
    message: 'Room labels saved · the website’s floor plans updated · logged in audit trail',
    plan: (await tabNow(db, listingId, key))!,
  };
}

/**
 * "Replace plan (PDF or SVG)": attaches the plan's file, or replaces it; `remove` takes it off. A file no plan uses any
 * more is deleted from the media volume after the change commits.
 */
export async function setPlanFile(
  db: Database,
  user: CrmUser,
  listingId: string,
  input: { plan: unknown; file: UploadedFile | null; remove?: boolean },
  now = new Date(),
): Promise<PlanOutcome> {
  if (!can(user, 'catalogue.edit')) return FORBIDDEN;
  const { listing, link, tab } = await planOfListing(db, listingId, input.plan);
  if (!listing) return LISTING_NOT_FOUND;
  if (!link || !tab) return PLAN_NOT_SHOWN;
  const remove = !!input.remove;
  if (!remove && !input.file) return invalid('Choose the plan’s file (PDF or SVG).', { file: 'Choose a file.' });
  if (remove && !link.file) return invalid('This plan has no file to remove.');
  if (remove && !link.rooms.length) {
    return invalid('This plan is its drawing alone: upload another drawing to replace it.');
  }
  let upload: PlanUpload | null = null;
  if (!remove) {
    const prepared = await preparePlanFile(input.file!);
    if (!prepared.ok) return { ok: false, status: 400, error: prepared.error, message: prepared.message };
    upload = prepared;
  }
  const kind = upload?.kind ?? null;
  const stored = upload ? await storeFile('plans', upload.ext, upload.data) : null;
  const unitType = `${listing.projectName} ${link.typeLabel}${link.label !== link.typeLabel ? ` · ${link.label}` : ''}`;
  let orphan: { id: string; pathname: string } | null = null;
  try {
    await db.transaction(async (tx) => {
      const own = await ownPlan(tx, link.unitTypeId, link.sort, unitType);
      if (stored) {
        await tx.insert(t.media).values({
          id: stored.id,
          url: stored.url,
          pathname: stored.pathname,
          kind: kind === 'pdf' ? 'pdf' : 'image',
          mime: upload!.mime,
          bytes: stored.bytes,
          width: upload!.width,
          height: upload!.height,
          folder: 'plans',
          approvedForWeb: true,
          uploadedBy: user.actor.id,
          createdAt: now,
          updatedAt: now,
        });
      }
      await tx
        .update(t.floorPlans)
        .set({ imageMediaId: stored?.id ?? null, updatedAt: now })
        .where(eq(t.floorPlans.id, own.id));
      if (own.imageMediaId) {
        const [still] = await tx
          .select({ n: count() })
          .from(t.floorPlans)
          .where(eq(t.floorPlans.imageMediaId, own.imageMediaId));
        if (!Number(still?.n ?? 0)) {
          const [m] = await tx
            .select({ id: t.media.id, pathname: t.media.pathname, folder: t.media.folder })
            .from(t.media)
            .where(eq(t.media.id, own.imageMediaId));
          if (m?.folder === 'plans') {
            await tx.delete(t.media).where(eq(t.media.id, m.id));
            orphan = m;
          }
        }
      }
      await audit(tx, {
        actorId: user.actor.id,
        action: 'floor_plan.changed',
        entity: 'floor_plan',
        entityId: own.id,
        before: { file: own.imageMediaId, planId: link.planId },
        after: {
          change: remove ? 'file_removed' : own.imageMediaId ? 'file_replaced' : 'file_attached',
          format: kind ?? '',
          file: stored?.id ?? null,
          name: unitType,
          unitType,
          listingId,
          copied: own.copied,
        },
        ip: user.ip,
        at: now,
      });
    });
  } catch (e) {
    await stored?.discard();
    throw e;
  }
  if (orphan) await deleteStored((orphan as { pathname: string }).pathname);
  refreshWebsite();
  return {
    ok: true,
    message: remove
      ? 'Plan file removed · logged in audit trail'
      : kind === 'image'
        ? `Drawing ${link.file ? 'replaced' : 'added'} · the home’s page shows it now · logged in audit trail`
        : `Plan ${link.file ? 'replaced' : 'attached'} (${kind!.toUpperCase()}) · logged in audit trail`,
    plan: (await tabNow(db, listingId, planKey(link.unitTypeId, link.sort)))!,
  };
}

const addSchema = z.object({ layout: z.string().trim().min(1).max(16) });
const PDF_ALONE =
  'A PDF can’t be shown on the page: upload the drawing as a picture (JPG, PNG or WebP) or an SVG. A PDF can be attached to the plan afterwards.';

/**
 * "Add floor plan": the first plan of the listing's unit type, when it has none (a unit type made in the CRM). It is a
 * copy of the layout's rooms under the unit type's name, without a file: the website shows it at once, so the message
 * asks for the room labels to be checked. One plan per unit type from here (a villa's second floor is not offered yet).
 * With `file` instead of a layout, the plan is the home's own drawing and has no rooms: the website shows the drawing.
 */
export async function addPlan(
  db: Database,
  user: CrmUser,
  listingId: string,
  input: unknown,
  file: UploadedFile | null = null,
  now = new Date(),
): Promise<PlanAddOutcome> {
  if (!can(user, 'catalogue.edit')) return FORBIDDEN;
  const parsed = file ? null : addSchema.safeParse(input ?? {});
  if (parsed && !parsed.success) {
    return invalid('Choose the layout the plan starts from, or upload your drawing.', { layout: 'Choose a layout.' });
  }
  let upload: PlanUpload | null = null;
  if (file) {
    const prepared = await preparePlanFile(file);
    if (!prepared.ok) return { ok: false, status: 400, error: prepared.error, message: prepared.message };
    if (prepared.kind === 'pdf') return invalid(PDF_ALONE, { file: 'Upload a picture or an SVG.' });
    upload = prepared;
  }
  const stored = upload ? await storeFile('plans', upload.ext, upload.data) : null;
  const outcome = await db
    .transaction(async (tx): Promise<PlanAddOutcome> => {
      const [l] = await tx
        .select({
          unitTypeId: t.units.unitTypeId,
          typeLabel: t.unitTypes.label,
          projectName: t.projects.name,
          projectLabel: t.listings.projectLabel,
        })
        .from(t.listings)
        .innerJoin(t.units, eq(t.units.id, t.listings.unitId))
        .innerJoin(t.unitTypes, eq(t.unitTypes.id, t.units.unitTypeId))
        .innerJoin(t.projects, eq(t.projects.id, t.units.projectId))
        .where(eq(t.listings.id, listingId));
      if (!l) return LISTING_NOT_FOUND;
      // The unit type's row is the lock: two people adding at once make one plan.
      await tx.select({ id: t.unitTypes.id }).from(t.unitTypes).where(eq(t.unitTypes.id, l.unitTypeId)).for('update');
      const [has] = await tx
        .select({ n: count() })
        .from(t.unitTypeFloorPlans)
        .where(eq(t.unitTypeFloorPlans.unitTypeId, l.unitTypeId));
      if (Number(has?.n ?? 0)) {
        return conflict(
          'has_plan',
          `${l.typeLabel} already has a floor plan: change its room labels or its file instead.`,
        );
      }
      const [layout] = parsed
        ? await tx.select().from(t.floorPlans).where(eq(t.floorPlans.id, parsed.data.layout))
        : [undefined];
      if (parsed && (!layout || layout.id.startsWith(OWN_PLAN_PREFIX))) {
        return invalid('This layout is no longer offered: choose another.', { layout: 'Choose a layout.' });
      }
      const id = ownPlanId();
      const name = `${l.projectLabel ?? l.projectName} ${l.typeLabel}`.slice(0, 80);
      if (stored && upload) {
        await tx.insert(t.media).values({
          id: stored.id,
          url: stored.url,
          pathname: stored.pathname,
          kind: 'image',
          mime: upload.mime,
          bytes: stored.bytes,
          width: upload.width,
          height: upload.height,
          folder: 'plans',
          approvedForWeb: true,
          uploadedBy: user.actor.id,
          createdAt: now,
          updatedAt: now,
        });
      }
      await tx.insert(t.floorPlans).values({ id, name, rooms: layout?.rooms ?? [], imageMediaId: stored?.id ?? null });
      await tx
        .insert(t.unitTypeFloorPlans)
        .values({ unitTypeId: l.unitTypeId, floorPlanId: id, label: l.typeLabel, sort: 0 });
      await audit(tx, {
        actorId: user.actor.id,
        action: 'floor_plan.changed',
        entity: 'floor_plan',
        entityId: id,
        after: {
          change: 'added',
          ...(layout
            ? { layout: layout.id, layoutName: layout.name, rooms: layout.rooms.map((r) => [r.name, r.areaM2]) }
            : { drawing: true, format: upload!.ext, file: stored!.id }),
          name,
          unitType: name,
          listingId,
        },
        ip: user.ip,
        at: now,
      });
      return {
        ok: true,
        status: 201,
        message: layout
          ? `Floor plan added from the “${layout.name}” layout · now check its room labels · logged in audit trail`
          : 'Floor plan added with your drawing · the home’s page shows it now · logged in audit trail',
      };
    })
    .catch(async (e: unknown) => {
      await stored?.discard();
      throw e;
    });
  // A refusal wrote nothing (the transaction is rolled back): the file goes too.
  if (!outcome.ok) await stored?.discard();
  if (outcome.ok) refreshWebsite();
  return outcome;
}

const removeSchema = z.object({ plan: z.string().max(20) });

/**
 * "Remove floor plan": a plan made in the CRM (a unit type's own: "Add floor plan", or its copy of a layout) goes, with
 * its file, and the unit type has none again, so a new one can be added. A sample layout (one the designs' data came
 * with) is refused: other homes use it. Audited as `floor_plan.changed` (`change: 'removed'`).
 */
export async function removePlan(
  db: Database,
  user: CrmUser,
  listingId: string,
  input: unknown,
  now = new Date(),
): Promise<PlanAddOutcome> {
  if (!can(user, 'catalogue.edit')) return FORBIDDEN;
  const parsed = removeSchema.safeParse(input ?? {});
  if (!parsed.success) return invalid('Choose the plan to remove.');
  const { listing, link, tab } = await planOfListing(db, listingId, parsed.data.plan);
  if (!listing) return LISTING_NOT_FOUND;
  if (!link || !tab) return PLAN_NOT_SHOWN;
  if (!link.planId.startsWith(OWN_PLAN_PREFIX)) {
    return conflict(
      'sample_plan',
      'This is one of the sample layouts other homes use, so it can’t be removed. Edit its room labels or add a drawing: a copy is made for this home.',
    );
  }
  const unitType = `${listing.projectLabel ?? listing.projectName} ${link.typeLabel}`;
  let orphan: { pathname: string } | null = null;
  const outcome = await db.transaction(async (tx): Promise<PlanAddOutcome> => {
    const [row] = await tx
      .select({ planId: t.unitTypeFloorPlans.floorPlanId })
      .from(t.unitTypeFloorPlans)
      .where(and(eq(t.unitTypeFloorPlans.unitTypeId, link.unitTypeId), eq(t.unitTypeFloorPlans.sort, link.sort)))
      .for('update');
    if (!row || row.planId !== link.planId) return PLAN_NOT_SHOWN;
    const [plan] = await tx.select().from(t.floorPlans).where(eq(t.floorPlans.id, link.planId)).for('update');
    await tx
      .delete(t.unitTypeFloorPlans)
      .where(and(eq(t.unitTypeFloorPlans.unitTypeId, link.unitTypeId), eq(t.unitTypeFloorPlans.sort, link.sort)));
    const [others] = await tx
      .select({ n: count() })
      .from(t.unitTypeFloorPlans)
      .where(eq(t.unitTypeFloorPlans.floorPlanId, link.planId));
    if (!Number(others?.n ?? 0) && plan) {
      await tx.delete(t.floorPlans).where(eq(t.floorPlans.id, plan.id));
      if (plan.imageMediaId) {
        const [still] = await tx
          .select({ n: count() })
          .from(t.floorPlans)
          .where(eq(t.floorPlans.imageMediaId, plan.imageMediaId));
        const [m] = await tx
          .select({ id: t.media.id, pathname: t.media.pathname, folder: t.media.folder })
          .from(t.media)
          .where(eq(t.media.id, plan.imageMediaId));
        if (!Number(still?.n ?? 0) && m?.folder === 'plans') {
          await tx.delete(t.media).where(eq(t.media.id, m.id));
          orphan = m;
        }
      }
    }
    await audit(tx, {
      actorId: user.actor.id,
      action: 'floor_plan.changed',
      entity: 'floor_plan',
      entityId: link.planId,
      before: { rooms: link.rooms.map((r) => [r.name, r.areaM2]), file: plan?.imageMediaId ?? null },
      after: { change: 'removed', name: unitType, unitType, listingId },
      ip: user.ip,
      at: now,
    });
    return {
      ok: true,
      status: 201,
      message: `Floor plan removed from ${link.typeLabel} · add another when you are ready · logged in audit trail`,
    };
  });
  if (outcome.ok) {
    if (orphan) await deleteStored((orphan as { pathname: string }).pathname);
    refreshWebsite();
  }
  return outcome;
}
