// A unit's record as Units & reservations reads and locks it, and the ONE function that writes `units.status`
// (Req §6, acceptance criterion 9: the single source of truth). Nothing outside src/server/inventory/* changes a
// unit's status (tests/unit/inventory-sot.test.ts checks the code for it): the website, the Dashboard, the reports and
// every other screen read it.
import 'server-only';
import { and, eq, isNull } from 'drizzle-orm';
import * as t from '@/server/db/schema';
import type { DbOrTx, Tx } from '@/server/db/types';

export type UnitRecord = {
  id: string;
  projectId: string;
  projectName: string;
  projectSlug: string;
  unitTypeId: number;
  typeLabel: string;
  code: string;
  building: string | null;
  floor: number | null;
  sizeM2: number | null;
  priceEtb: number | null;
  status: t.UnitStatus;
  onWebsite: boolean;
  updatedAt: Date;
  listingId: string | null;
  listingPublished: boolean | null;
};

const unitFields = {
  id: t.units.id,
  projectId: t.units.projectId,
  projectName: t.projects.name,
  projectSlug: t.projects.slug,
  unitTypeId: t.units.unitTypeId,
  typeLabel: t.unitTypes.label,
  code: t.units.code,
  building: t.units.building,
  floor: t.units.floor,
  sizeM2: t.units.sizeM2,
  priceEtb: t.units.priceEtb,
  status: t.units.status,
  onWebsite: t.units.onWebsite,
  updatedAt: t.units.updatedAt,
  listingId: t.listings.id,
  listingPublished: t.listings.published,
};

export async function unitRecord(db: DbOrTx, id: string): Promise<UnitRecord | null> {
  const [u] = await db
    .select(unitFields)
    .from(t.units)
    .innerJoin(t.projects, eq(t.projects.id, t.units.projectId))
    .innerJoin(t.unitTypes, eq(t.unitTypes.id, t.units.unitTypeId))
    .leftJoin(t.listings, eq(t.listings.unitId, t.units.id))
    .where(eq(t.units.id, id));
  return u ? { ...u, sizeM2: u.sizeM2 === null ? null : Number(u.sizeM2) } : null;
}

/** Locks the unit's row for the transaction (two changes to one unit run one after the other), then reads it. */
export async function lockUnit(tx: Tx, id: string): Promise<UnitRecord | null> {
  const [locked] = await tx.select({ id: t.units.id }).from(t.units).where(eq(t.units.id, id)).for('update');
  return locked ? unitRecord(tx, id) : null;
}

/** On the website: the listing is published (a unit with a listing), else the unit itself is shown. */
export const isLive = (u: Pick<UnitRecord, 'listingId' | 'listingPublished' | 'onWebsite'>) =>
  u.listingId ? !!u.listingPublished : u.onWebsite;

type ReservationRow = typeof t.reservations.$inferSelect;

/** The unit's active reservation, locked. */
export async function lockActiveReservation(tx: Tx, unitId: string): Promise<ReservationRow | null> {
  const [r] = await tx
    .select()
    .from(t.reservations)
    .where(and(eq(t.reservations.unitId, unitId), eq(t.reservations.status, 'active')))
    .for('update');
  return r ?? null;
}

type SaleRow = typeof t.sales.$inferSelect;

/** The unit's live (not voided) sale, locked; null for a unit sold before the CRM (no sale row). */
export async function lockLiveSale(tx: Tx, unitId: string): Promise<SaleRow | null> {
  const [s] = await tx
    .select()
    .from(t.sales)
    .where(and(eq(t.sales.unitId, unitId), isNull(t.sales.voidedAt)))
    .for('update');
  return s ?? null;
}

/**
 * Sets the unit's status: the only write of `units.status` in the codebase. Call it inside the transaction that also
 * writes the reservation or sale, the lead's stage and the audit event; refresh the website after the commit
 * (./website.ts).
 */
export async function setUnitStatus(tx: Tx, unitId: string, to: t.UnitStatus, now: Date): Promise<void> {
  await tx.update(t.units).set({ status: to, statusChangedAt: now, updatedAt: now }).where(eq(t.units.id, unitId));
}

/** Moves the unit's version on (a change that is not its status: a reservation extended, its visibility). */
export async function touchUnit(tx: Tx, unitId: string, now: Date): Promise<void> {
  await tx.update(t.units).set({ updatedAt: now }).where(eq(t.units.id, unitId));
}

/**
 * A stand-alone home's own unit (Website listings' "A stand-alone home", src/server/listings/manage.ts): one unit of
 * its own project, Available and on the website like every new unit. Inside the caller's transaction.
 */
export async function createHomeUnit(
  tx: Tx,
  u: {
    id: string;
    projectId: string;
    unitTypeId: number;
    code: string;
    sizeM2: number | null;
    priceEtb: number | null;
  },
  now: Date,
): Promise<void> {
  await tx.insert(t.units).values({ ...u, status: 'available', onWebsite: true, createdAt: now, updatedAt: now });
}
