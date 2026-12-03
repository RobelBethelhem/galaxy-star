// Projects' API (design/CrmProjects.dc.html). Each handler declares its module permission (crmRoute answers 401/403
// first; Properties & projects: Super Admin, Sales Manager and Content Editor edit and create); the services
// (src/server/projects/*) write in one transaction with the audit events and refresh the website after the commit.
// Listed in CRM_ENDPOINTS for the role × endpoint test. `[id]` is the project's ID (`sarbet`).
import 'server-only';
import { PHOTO_MAX_BYTES } from '@/lib/crm/projects';
import { crmRoute, type CrmRouteContext } from '@/server/auth/guards';
import type { Permission } from '@/server/auth/permissions';
import { readBody, TooLarge } from '@/server/leads/http';
import type { Refused } from '@/server/leads/manage';
import { readForm, type UploadedFile } from '@/server/media/upload';
import { listCsv, messageList } from '@/server/projects/lists';
import {
  addUnitType,
  createProject,
  deleteProject,
  saveProject,
  uploadProjectPhoto,
  type ProjectOutcome,
} from '@/server/projects/manage';
import { postSiteUpdate, type UpdateOutcome } from '@/server/projects/updates';
import { csvResponse } from '@/server/reports/csv';

/** The project ID in /api/crm/projects/<sarbet>/…. */
const projectIdOf = (request: Request) =>
  /^\/api\/crm\/projects\/([a-z0-9][a-z0-9-]{0,31})(?:\/|$)/.exec(new URL(request.url).pathname)?.[1] ?? null;

const NOT_FOUND = () => Response.json({ ok: false, error: 'not_found' }, { status: 404 });
const json = (request: Request) => request.json().catch(() => null) as Promise<unknown>;
type Answer = ProjectOutcome | UpdateOutcome | Refused | { ok: true; message: string; [k: string]: unknown };
function answer(r: Answer): Response {
  if (r.ok) {
    const status = 'status' in r && typeof r.status === 'number' ? r.status : 200;
    return Response.json({ ...r, status: undefined }, { status });
  }
  return Response.json(
    { ok: false, error: r.error, message: r.message, ...(r.errors && { errors: r.errors }) },
    { status: r.status },
  );
}

/** A multipart body with one file part (`file`), up to `limit` bytes. */
async function upload(request: Request, limit: number): Promise<UploadedFile | null | Response> {
  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().startsWith('multipart/form-data')) {
    return Response.json(
      { ok: false, error: 'unsupported_media_type', message: 'Send the file as a form upload.' },
      { status: 415 },
    );
  }
  try {
    return (await readForm(await readBody(request, limit), contentType)).file;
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

type ProjectAction = (ctx: CrmRouteContext, id: string, request: Request) => Promise<Response>;
const projectRoute = (permission: Permission, run: ProjectAction) =>
  crmRoute(permission, async (request, ctx) => {
    const id = projectIdOf(request);
    if (!id) return NOT_FOUND();
    return run(ctx, id, request);
  });

/** POST /api/crm/projects: "+ New project", a draft hidden until published (201). */
export const createRoute = crmRoute('catalogue.create', async (_request, { db, user }) =>
  answer(await createProject(db, user)),
);
/** POST /api/crm/projects/<id> {…changed fields}: "Publish changes". */
export const saveRoute = projectRoute('catalogue.edit', async ({ db, user }, id, request) =>
  answer(await saveProject(db, user, id, await json(request))),
);
/** POST …/<id>/delete: "Delete project": a project nothing has happened in (Super Admin). */
export const deleteRoute = projectRoute('catalogue.manage', async ({ db, user }, id) =>
  answer(await deleteProject(db, user, id)),
);
/** POST …/<id>/photos (multipart: `file`): the cover or a site update's photo (201). */
export const photoRoute = projectRoute('catalogue.edit', async ({ db, user }, id, request) => {
  const file = await upload(request, PHOTO_MAX_BYTES + 64 * 1024);
  if (file instanceof Response) return file;
  return answer(await uploadProjectPhoto(db, user, id, file));
});
/** POST …/<id>/unit-types {label, category, bedrooms, m2, price}: "+ Add unit type" (201). */
export const unitTypeRoute = projectRoute('catalogue.create', async ({ db, user }, id, request) =>
  answer(await addUnitType(db, user, id, await json(request))),
);
/** POST …/<id>/updates {text, photos, notify}: "Post update" (201). */
export const updateRoute = projectRoute('catalogue.edit', async ({ db, user }, id, request) =>
  answer(await postSiteUpdate(db, user, id, await json(request))),
);
/** GET …/<id>/list/csv?lq=: the launch list's or waitlist's "Export CSV" (audited). */
export const listCsvRoute = projectRoute('reports.export', async ({ db, user }, id, request) => {
  const r = await listCsv(db, user, id, new URL(request.url).searchParams.get('lq') ?? '');
  if (!r.ok) return answer(r);
  return csvResponse(r.csv, r.filename, { 'X-Row-Count': String(r.count), 'Cache-Control': 'no-store' });
});
/** POST …/<id>/message {subject, text}: "Send launch invitation" / "Message waitlist". */
export const messageRoute = projectRoute('leads.edit', async ({ db, user }, id, request) =>
  answer(await messageList(db, user, id, await json(request))),
);

export const PROJECT_ENDPOINTS = {
  'POST /api/crm/projects': createRoute,
  'POST /api/crm/projects/[id]': saveRoute,
  'POST /api/crm/projects/[id]/delete': deleteRoute,
  'POST /api/crm/projects/[id]/photos': photoRoute,
  'POST /api/crm/projects/[id]/unit-types': unitTypeRoute,
  'POST /api/crm/projects/[id]/updates': updateRoute,
  'GET /api/crm/projects/[id]/list/csv': listCsvRoute,
  'POST /api/crm/projects/[id]/message': messageRoute,
};
