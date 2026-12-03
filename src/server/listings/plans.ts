// The floor plans Website listings shows for a listing (design/CrmListings.dc.html, Floor plans: "Plans shown on the
// website for <project>. Buyers can switch between them in the quick view."): exactly the tabs the website's quick view
// and property page show (src/server/queries/properties.ts): a villa's or townhouse's own floors, else one plan per unit
// type of the listing's project in the same use (homes or commercial). Each tab is a unit type's link to a plan
// (`unit_type_floor_plans`, key `<unit type id>:<sort>`), with its rooms on the design's 6 × 4 grid and its plan file.
import 'server-only';
import { asc, eq, inArray, notLike } from 'drizzle-orm';
import { OWN_PLAN_PREFIX, type PlanFile, type PlanGroup, type PlanLayout, type PlanTab } from '@/lib/crm/listings';
import { isCommercial, type UnitCategory } from '@/lib/site/listing-text';
import * as t from '@/server/db/schema';
import type { DbOrTx } from '@/server/db/types';

export type PlanLink = {
  unitTypeId: number;
  sort: number;
  label: string;
  typeLabel: string;
  category: UnitCategory;
  projectId: string;
  planId: string;
  rooms: t.FloorPlanRoom[];
  file: PlanFile | null;
};

export const planKey = (unitTypeId: number, sort: number) => `${unitTypeId}:${sort}`;
export function parsePlanKey(key: unknown): { unitTypeId: number; sort: number } | null {
  const m = typeof key === 'string' ? /^(\d{1,9}):(\d{1,4})$/.exec(key) : null;
  return m ? { unitTypeId: Number(m[1]), sort: Number(m[2]) } : null;
}

const fileOf = (
  mime: string | null,
  url: string | null,
  bytes: number | null,
  width: number | null,
  height: number | null,
): PlanFile | null =>
  url && mime
    ? {
        url,
        kind: mime === 'application/pdf' ? 'pdf' : mime === 'image/svg+xml' ? 'svg' : 'image',
        bytes: bytes ?? 0,
        width,
        height,
      }
    : null;

/** Every unit type's plans in these projects, in the website's order. */
export async function planLinks(db: DbOrTx, projectIds: string[]): Promise<PlanLink[]> {
  if (!projectIds.length) return [];
  const rows = await db
    .select({
      unitTypeId: t.unitTypes.id,
      sort: t.unitTypeFloorPlans.sort,
      label: t.unitTypeFloorPlans.label,
      typeLabel: t.unitTypes.label,
      category: t.unitTypes.category,
      projectId: t.unitTypes.projectId,
      planId: t.floorPlans.id,
      rooms: t.floorPlans.rooms,
      mime: t.media.mime,
      url: t.media.url,
      bytes: t.media.bytes,
      width: t.media.width,
      height: t.media.height,
    })
    .from(t.unitTypes)
    .innerJoin(t.unitTypeFloorPlans, eq(t.unitTypeFloorPlans.unitTypeId, t.unitTypes.id))
    .innerJoin(t.floorPlans, eq(t.floorPlans.id, t.unitTypeFloorPlans.floorPlanId))
    .leftJoin(t.media, eq(t.media.id, t.floorPlans.imageMediaId))
    .where(inArray(t.unitTypes.projectId, projectIds))
    .orderBy(asc(t.unitTypes.projectId), asc(t.unitTypes.sort), asc(t.unitTypes.id), asc(t.unitTypeFloorPlans.sort));
  return rows.map((r) => ({
    unitTypeId: r.unitTypeId,
    sort: r.sort,
    label: r.label,
    typeLabel: r.typeLabel,
    category: r.category as UnitCategory,
    projectId: r.projectId,
    planId: r.planId,
    rooms: r.rooms,
    file: fileOf(r.mime, r.url, r.bytes, r.width, r.height),
  }));
}

export { OWN_PLAN_PREFIX };

/** The layouts "Add floor plan" offers: the indicative plans ("2 bed", "Studio", "Villa · ground floor"…), by name. */
export async function planLayouts(db: DbOrTx): Promise<PlanLayout[]> {
  const rows = await db
    .select({ id: t.floorPlans.id, name: t.floorPlans.name, rooms: t.floorPlans.rooms })
    .from(t.floorPlans)
    .where(notLike(t.floorPlans.id, `${OWN_PLAN_PREFIX}%`))
    .orderBy(asc(t.floorPlans.name), asc(t.floorPlans.id));
  return rows.map((r) => ({ id: r.id, name: r.name, rooms: r.rooms.length }));
}

const tabOf = (l: PlanLink, label: string): PlanTab => ({
  key: planKey(l.unitTypeId, l.sort),
  label,
  planId: l.planId,
  rooms: l.rooms,
  file: l.file,
});

/** The group of tabs a listing of this unit type shows, and the group's key (shared by the project's listings). */
export function planGroupOf(
  links: PlanLink[],
  listing: { unitTypeId: number; category: UnitCategory; projectId: string; projectName: string },
): { key: string; group: PlanGroup } {
  const own = links.filter((l) => l.unitTypeId === listing.unitTypeId);
  if (own.length > 1) {
    return {
      key: `type-${listing.unitTypeId}`,
      group: { name: listing.projectName, tabs: own.map((l) => tabOf(l, l.label)) },
    };
  }
  const commercial = isCommercial(listing.category);
  const firsts = new Map<number, PlanLink>();
  for (const l of links) {
    if (l.projectId !== listing.projectId || isCommercial(l.category) !== commercial) continue;
    if (!firsts.has(l.unitTypeId)) firsts.set(l.unitTypeId, l);
  }
  return {
    key: `project-${listing.projectId}-${commercial ? 'commercial' : 'homes'}`,
    group: { name: listing.projectName, tabs: [...firsts.values()].map((l) => tabOf(l, l.typeLabel)) },
  };
}
