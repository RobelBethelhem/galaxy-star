// Units & reservations' API (design/CrmInventory.dc.html). Each handler declares its module permission (crmRoute
// answers 401/403 first); the services make the record-level check ("Own records": the reservation's agent, the
// lead's owner), write in one transaction with the audit event and refresh the website after the commit
// (src/server/inventory/*). Listed in CRM_ENDPOINTS for the role × endpoint test. `[unit]` is the unit's ID (a UUID).
import 'server-only';
import { crmRoute, type CrmRouteContext } from '@/server/auth/guards';
import type { Permission } from '@/server/auth/permissions';
import { createUnits, previewUnits, type BulkOutcome } from '@/server/inventory/bulk';
import {
  confirmExpiry,
  extendReservation,
  markSold,
  releaseReservation,
  reserveUnit,
  setOnWebsite,
  unsellUnit,
  type InventoryOutcome,
} from '@/server/inventory/transitions';

/** The unit ID in /api/crm/inventory/units/<uuid>/…. */
const unitIdOf = (request: Request) =>
  /^\/api\/crm\/inventory\/units\/([0-9a-f-]{36})\//i.exec(new URL(request.url).pathname)?.[1]?.toLowerCase() ?? null;

const body = (request: Request) => request.json().catch(() => null) as Promise<unknown>;
function answer(r: InventoryOutcome | BulkOutcome): Response {
  if (r.ok) return Response.json({ ...r, status: undefined }, { status: r.status ?? 200 });
  const lines = 'lines' in r ? r.lines : undefined;
  return Response.json(
    { ok: false, error: r.error, message: r.message, ...(r.errors && { errors: r.errors }), ...(lines && { lines }) },
    { status: r.status },
  );
}

type UnitAction = (ctx: CrmRouteContext, unitId: string, input: unknown) => Promise<InventoryOutcome>;
const unitRoute = (permission: Permission, run: UnitAction) =>
  crmRoute(permission, async (request, ctx) => {
    const id = unitIdOf(request);
    if (!id) return Response.json({ ok: false, error: 'not_found' }, { status: 404 });
    return answer(await run(ctx, id, await body(request)));
  });

/** POST …/units/<id>/reserve {lead, startsOn, expiresOn, agent: u:<id>, notes}: "Confirm reservation" (201). */
export const reserveRoute = unitRoute('units.status', ({ db, user }, id, input) => reserveUnit(db, user, id, input));
/** POST …/units/<id>/extend {days?: 7}: "Extend 7 days" (past its expiry: Sales Manager and above). */
export const extendRoute = unitRoute('units.status', ({ db, user }, id, input) =>
  extendReservation(db, user, id, input),
);
/** POST …/units/<id>/release {reason?}: "Release reservation" (after the confirmation dialog). */
export const releaseRoute = unitRoute('units.status', ({ db, user }, id, input) =>
  releaseReservation(db, user, id, input),
);
/** POST …/units/<id>/expire: a manager confirms an expired reservation; the unit is Available again. */
export const expireRoute = unitRoute('reservations.decide', ({ db, user }, id) => confirmExpiry(db, user, id));
/** POST …/units/<id>/sell {lead?}: "Mark as sold" (writes the sale). */
export const sellRoute = unitRoute('units.status', ({ db, user }, id, input) => markSold(db, user, id, input));
/** POST …/units/<id>/unsell {reason}: "Return to Available" (voids the sale; Sales Manager and above). */
export const unsellRoute = unitRoute('reservations.unsell', ({ db, user }, id, input) =>
  unsellUnit(db, user, id, input),
);
/** POST …/units/<id>/website {live}: the "On website" switch (the listing's, else the unit's visibility). */
export const websiteRoute = unitRoute('catalogue.edit', ({ db, user }, id, input) => setOnWebsite(db, user, id, input));

/** POST /api/crm/inventory/units/preview {mode: 'csv', csv} | {mode: 'generator', …}: each row checked, nothing written. */
export const unitsPreviewRoute = crmRoute('catalogue.create', async (request, { db, user }) =>
  answer(await previewUnits(db, user, await body(request))),
);
/** POST /api/crm/inventory/units (the same body): every row added, or none (201). */
export const unitsCreateRoute = crmRoute('catalogue.create', async (request, { db, user }) =>
  answer(await createUnits(db, user, await body(request))),
);

export const INVENTORY_ENDPOINTS = {
  'POST /api/crm/inventory/units': unitsCreateRoute,
  'POST /api/crm/inventory/units/preview': unitsPreviewRoute,
  'POST /api/crm/inventory/units/[unit]/reserve': reserveRoute,
  'POST /api/crm/inventory/units/[unit]/extend': extendRoute,
  'POST /api/crm/inventory/units/[unit]/release': releaseRoute,
  'POST /api/crm/inventory/units/[unit]/expire': expireRoute,
  'POST /api/crm/inventory/units/[unit]/sell': sellRoute,
  'POST /api/crm/inventory/units/[unit]/unsell': unsellRoute,
  'POST /api/crm/inventory/units/[unit]/website': websiteRoute,
};
