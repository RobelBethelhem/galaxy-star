// A unit's catalogue facts: its price and its size (Website listings' "Price (ETB millions)" and "Size (m²)"; next,
// CrmProjects' unit prices). They live on the unit, so they are written here, in src/server/inventory/ with every other
// write of the `units` table (tests/unit/inventory-sot.test.ts). Not a status change: `units.status` stays
// `setUnitStatus`'s alone. Each change is audited on the unit (`unit.price_changed`, `unit.size_changed`), so Units &
// reservations' trail and CrmReports' log show it; the caller refreshes the website after its transaction commits.
import 'server-only';
import { and, eq } from 'drizzle-orm';
import { audit } from '@/server/audit';
import type { CrmUser } from '@/server/auth/guards';
import * as t from '@/server/db/schema';
import type { Tx } from '@/server/db/types';

/** The highest price a unit may have (ETB 100 billion) and the largest size (99,999.9 m²: DECIMAL(7,1)). */
export const MAX_PRICE_ETB = 100_000_000_000;
export const MAX_SIZE_M2 = 99_999.9;

export type UnitFacts = { id: string; code: string; priceEtb: number | null; sizeM2: number | null };

/**
 * Sets the unit's price and/or size inside the caller's transaction (the unit's row should be locked: `lockUnit`).
 * Unchanged values are skipped. Answers the new audit events' IDs.
 */
export async function setUnitFacts(
  tx: Tx,
  user: CrmUser,
  unit: UnitFacts,
  next: { priceEtb?: number; sizeM2?: number },
  context: { listingId?: string | null; now: Date },
): Promise<number[]> {
  const { now } = context;
  const price = next.priceEtb !== undefined && next.priceEtb !== unit.priceEtb ? next.priceEtb : undefined;
  const size =
    next.sizeM2 !== undefined && Number(next.sizeM2) !== (unit.sizeM2 === null ? null : Number(unit.sizeM2))
      ? next.sizeM2
      : undefined;
  if (price === undefined && size === undefined) return [];
  await tx
    .update(t.units)
    .set({
      ...(price !== undefined && { priceEtb: price }),
      ...(size !== undefined && { sizeM2: size }),
      updatedAt: now,
    })
    .where(eq(t.units.id, unit.id));
  const ids: number[] = [];
  const about = { code: unit.code, ...(context.listingId && { listingId: context.listingId }) };
  if (price !== undefined) {
    ids.push(
      await audit(tx, {
        actorId: user.actor.id,
        action: 'unit.price_changed',
        entity: 'unit',
        entityId: unit.id,
        before: { priceEtb: unit.priceEtb },
        after: { priceEtb: price, ...about },
        ip: user.ip,
        at: now,
      }),
    );
  }
  if (size !== undefined) {
    ids.push(
      await audit(tx, {
        actorId: user.actor.id,
        action: 'unit.size_changed',
        entity: 'unit',
        entityId: unit.id,
        before: { sizeM2: unit.sizeM2 === null ? null : Number(unit.sizeM2) },
        after: { sizeM2: size, ...about },
        ip: user.ip,
        at: now,
      }),
    );
  }
  return ids;
}

/**
 * A unit type's list price (CrmProjects' "From (ETB M)"): the unit type's base price, and the price of each of its
 * available units that was at the old list price (units priced on their own in Website listings, and reserved or sold
 * units, keep theirs). Each unit's change is `setUnitFacts`'s (audited on the unit); the unit type's own is audited as
 * `unit_type.price_changed`. Inside the caller's transaction; the caller refreshes the website after the commit.
 */
export async function setUnitTypePrice(
  tx: Tx,
  user: CrmUser,
  unitType: { id: number; label: string; projectId: string; projectName?: string; basePriceEtb: number | null },
  priceEtb: number,
  now: Date,
): Promise<{ changed: boolean; units: number; kept: number }> {
  const units = await tx
    .select({ id: t.units.id, code: t.units.code, priceEtb: t.units.priceEtb, sizeM2: t.units.sizeM2 })
    .from(t.units)
    .where(and(eq(t.units.unitTypeId, unitType.id), eq(t.units.status, 'available')))
    .orderBy(t.units.code)
    .for('update');
  const old = unitType.basePriceEtb;
  const follow = units.filter((u) => u.priceEtb === null || old === null || u.priceEtb === old);
  const moving = follow.filter((u) => u.priceEtb !== priceEtb);
  if (old === priceEtb && !moving.length) return { changed: false, units: 0, kept: units.length - follow.length };
  if (old !== priceEtb) {
    await tx.update(t.unitTypes).set({ basePriceEtb: priceEtb, updatedAt: now }).where(eq(t.unitTypes.id, unitType.id));
  }
  for (const u of moving) {
    await setUnitFacts(tx, user, u, { priceEtb }, { now });
  }
  await audit(tx, {
    actorId: user.actor.id,
    action: 'unit_type.price_changed',
    entity: 'unit_type',
    entityId: String(unitType.id),
    before: { priceEtb: old },
    after: {
      priceEtb,
      label: unitType.label,
      projectId: unitType.projectId,
      ...(unitType.projectName && { projectName: unitType.projectName }),
      units: moving.length,
      kept: units.length - follow.length,
    },
    ip: user.ip,
    at: now,
  });
  return { changed: true, units: moving.length, kept: units.length - follow.length };
}
