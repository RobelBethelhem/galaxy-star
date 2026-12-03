// Website listings' API (design/CrmListings.dc.html). Each handler declares its module permission (crmRoute answers
// 401/403 first; Properties & projects: Super Admin, Sales Manager and Content Editor edit and create); the services
// (src/server/listings/*) write in one transaction with the audit events and refresh the website after the commit.
// Listed in CRM_ENDPOINTS for the role × endpoint test. `[id]` is the listing's ID (GS-P-0142).
import 'server-only';
import { crmRoute, type CrmRouteContext } from '@/server/auth/guards';
import { PHOTO_MAX_BYTES, PLAN_MAX_BYTES } from '@/lib/crm/listings';
import { readBody, TooLarge } from '@/server/leads/http';
import {
  addPlan,
  removePlan,
  savePlanRooms,
  setPlanFile,
  type PlanAddOutcome,
  type PlanOutcome,
} from '@/server/listings/floor-plans';
import {
  createListing,
  createStandaloneHome,
  deleteListing,
  saveListing,
  setListingFeatured,
  setListingPublished,
  uploadListingPhoto,
  type ListingOutcome,
} from '@/server/listings/manage';
import { readForm, type UploadedFile } from '@/server/media/upload';

/** The listing ID in /api/crm/listings/<GS-P-0142>/…. */
const listingIdOf = (request: Request) =>
  /^\/api\/crm\/listings\/(GS-P-\d{4,8})(?:\/|$)/i.exec(new URL(request.url).pathname)?.[1]?.toUpperCase() ?? null;

const NOT_FOUND = () => Response.json({ ok: false, error: 'not_found' }, { status: 404 });
const json = (request: Request) => request.json().catch(() => null) as Promise<unknown>;
function answer(r: ListingOutcome | PlanOutcome | PlanAddOutcome): Response {
  if (r.ok) return Response.json({ ...r, status: undefined }, { status: ('status' in r && r.status) || 200 });
  return Response.json(
    { ok: false, error: r.error, message: r.message, ...(r.errors && { errors: r.errors }) },
    { status: r.status },
  );
}

/** A multipart body with one file part (`file`) and text fields, up to `limit` bytes. */
async function multipart(
  request: Request,
  limit: number,
): Promise<{ file: UploadedFile | null; fields: Record<string, string> } | Response> {
  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().startsWith('multipart/form-data')) {
    return Response.json(
      { ok: false, error: 'unsupported_media_type', message: 'Send the file as a form upload.' },
      { status: 415 },
    );
  }
  try {
    return await readForm(await readBody(request, limit), contentType);
  } catch (e) {
    if (e instanceof TooLarge) {
      return Response.json(
        {
          ok: false,
          error: 'too_large',
          message: `The file is too large: ${Math.round(limit / 1024 / 1024)} MB at most.`,
        },
        { status: 413 },
      );
    }
    return Response.json(
      { ok: false, error: 'invalid', message: 'The upload could not be read: try again.' },
      { status: 400 },
    );
  }
}

type ListingAction = (ctx: CrmRouteContext, id: string, request: Request) => Promise<Response>;
const listingRoute = (permission: 'catalogue.edit', run: ListingAction) =>
  crmRoute(permission, async (request, ctx) => {
    const id = listingIdOf(request);
    if (!id) return NOT_FOUND();
    return run(ctx, id, request);
  });

/** POST /api/crm/listings {unit}: "+ New listing", a draft for a unit without one (201). */
export const createRoute = crmRoute('catalogue.create', async (request, { db, user }) =>
  answer(await createListing(db, user, await json(request))),
);
/** POST /api/crm/listings/standalone {name, category, site, …}: "A stand-alone home", with a project of its own (201). */
export const standaloneRoute = crmRoute('catalogue.create', async (request, { db, user }) =>
  answer(await createStandaloneHome(db, user, await json(request))),
);
/** POST /api/crm/listings/<id> {…changed fields}: "Publish changes". */
export const saveRoute = listingRoute('catalogue.edit', async ({ db, user }, id, request) =>
  answer(await saveListing(db, user, id, await json(request))),
);
/** POST …/<id>/publish {published}: the row's switch (Units & reservations' "On website": the same flag). */
export const publishRoute = listingRoute('catalogue.edit', async ({ db, user }, id, request) =>
  answer(await setListingPublished(db, user, id, await json(request))),
);
/** POST …/<id>/feature {featured}: the star ("Featured on Home"). */
export const featureRoute = listingRoute('catalogue.edit', async ({ db, user }, id, request) =>
  answer(await setListingFeatured(db, user, id, await json(request))),
);
/** POST …/<id>/photos (multipart: `file`): a photo for the editor's draft (201). */
export const photoRoute = listingRoute('catalogue.edit', async ({ db, user }, id, request) => {
  const form = await multipart(request, PHOTO_MAX_BYTES + 64 * 1024);
  if (form instanceof Response) return form;
  return answer(await uploadListingPhoto(db, user, id, form.file));
});
/** POST …/<id>/plans {plan, rooms: [{name, areaM2}]}: "Edit room labels". */
export const planRoomsRoute = listingRoute('catalogue.edit', async ({ db, user }, id, request) =>
  answer(await savePlanRooms(db, user, id, await json(request))),
);
/** POST …/<id>/plans/file (multipart: `plan`, `file`) or {plan, remove: true}: "Replace plan (PDF or SVG)". */
export const planFileRoute = listingRoute('catalogue.edit', async ({ db, user }, id, request) => {
  if ((request.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) {
    const body = (await json(request)) as { plan?: unknown; remove?: unknown } | null;
    if (body?.remove !== true)
      return answer({ ok: false, status: 400, error: 'invalid', message: 'Upload the plan’s file.' });
    return answer(await setPlanFile(db, user, id, { plan: body.plan, file: null, remove: true }));
  }
  const form = await multipart(request, PLAN_MAX_BYTES + 64 * 1024);
  if (form instanceof Response) return form;
  return answer(await setPlanFile(db, user, id, { plan: form.fields.plan, file: form.file }));
});
/**
 * POST …/<id>/plans/add {layout}, or multipart with `file` (the home's own drawing): "Add floor plan", the unit
 * type's first plan (201).
 */
export const planAddRoute = listingRoute('catalogue.edit', async ({ db, user }, id, request) => {
  if ((request.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) {
    return answer(await addPlan(db, user, id, await json(request)));
  }
  const form = await multipart(request, PLAN_MAX_BYTES + 64 * 1024);
  if (form instanceof Response) return form;
  if (!form.file) return answer({ ok: false, status: 400, error: 'invalid', message: 'Choose your drawing’s file.' });
  return answer(await addPlan(db, user, id, null, form.file));
});
/** POST …/<id>/plans/remove {plan}: "Remove floor plan", a plan made in the CRM. */
export const planRemoveRoute = listingRoute('catalogue.edit', async ({ db, user }, id, request) =>
  answer(await removePlan(db, user, id, await json(request))),
);
/** POST …/<id>/delete: "Delete listing": a listing nothing has happened in (Super Admin). */
export const deleteRoute = crmRoute('catalogue.manage', async (request, { db, user }) => {
  const id = listingIdOf(request);
  return id ? answer(await deleteListing(db, user, id)) : NOT_FOUND();
});

export const LISTING_ENDPOINTS = {
  'POST /api/crm/listings': createRoute,
  'POST /api/crm/listings/standalone': standaloneRoute,
  'POST /api/crm/listings/[id]': saveRoute,
  'POST /api/crm/listings/[id]/publish': publishRoute,
  'POST /api/crm/listings/[id]/feature': featureRoute,
  'POST /api/crm/listings/[id]/photos': photoRoute,
  'POST /api/crm/listings/[id]/plans': planRoomsRoute,
  'POST /api/crm/listings/[id]/plans/file': planFileRoute,
  'POST /api/crm/listings/[id]/plans/add': planAddRoute,
  'POST /api/crm/listings/[id]/plans/remove': planRemoveRoute,
  'POST /api/crm/listings/[id]/delete': deleteRoute,
};
