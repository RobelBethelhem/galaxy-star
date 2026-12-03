// Menu, about & careers' API (design/CrmCompany.dc.html). Each handler declares its permission (crmRoute answers
// 401/403 first; "Website content & media" create & edit: Super Admin, Marketing, Content Editor); the services
// (src/server/company/manage.ts) write in one transaction with the audit events and refresh the website after the
// commit. Listed in CRM_ENDPOINTS for the role × endpoint test.
import 'server-only';
import { PHOTO_MAX_BYTES } from '@/lib/crm/listings';
import { crmRoute } from '@/server/auth/guards';
import { moveApplication, publishCompany, type CompanyOutcome } from '@/server/company/manage';
import { uploadMenuPhoto, type MenuPhotoOutcome } from '@/server/company/photos';
import { readBody, TooLarge } from '@/server/leads/http';
import { readForm } from '@/server/media/upload';

const json = (request: Request) => request.json().catch(() => null) as Promise<unknown>;
function answer(r: CompanyOutcome | MenuPhotoOutcome): Response {
  if (r.ok) return Response.json(r, { status: 'status' in r ? r.status : 200 });
  return Response.json(
    { ok: false, error: r.error, message: r.message, ...(r.errors && { errors: r.errors }) },
    { status: r.status },
  );
}

/** POST /api/crm/company/publish: "Publish changes" with the page's drafts (CompanyPublish, src/lib/crm/company.ts). */
export const publishRoute = crmRoute('content.edit', async (request, { db, user }) =>
  answer(await publishCompany(db, user, await json(request))),
);

/** POST /api/crm/company/applications/<id>/stage {stage}: "Move to …". */
export const applicationStageRoute = crmRoute('content.edit', async (request, { db, user }) => {
  const id = Number(/^\/api\/crm\/company\/applications\/(\d{1,15})\/stage$/.exec(new URL(request.url).pathname)?.[1]);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return Response.json(
      { ok: false, error: 'not_found', message: 'This application no longer exists.' },
      { status: 404 },
    );
  }
  return answer(await moveApplication(db, user, id, await json(request)));
});

/** POST /api/crm/company/menu/<id>/photo (multipart: `file`, `alt`): a photo for a dropdown's photo card (201). */
export const menuPhotoRoute = crmRoute('content.edit', async (request, { db, user }) => {
  const id = Number(/^\/api\/crm\/company\/menu\/(\d{1,9})\/photo$/.exec(new URL(request.url).pathname)?.[1]);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return Response.json(
      { ok: false, error: 'not_found', message: 'This dropdown no longer exists.' },
      { status: 404 },
    );
  }
  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().startsWith('multipart/form-data')) {
    return Response.json(
      { ok: false, error: 'unsupported_media_type', message: 'Send the photo as a form upload.' },
      { status: 415 },
    );
  }
  let form: Awaited<ReturnType<typeof readForm>>;
  try {
    form = await readForm(await readBody(request, PHOTO_MAX_BYTES + 64 * 1024), contentType);
  } catch (e) {
    const tooLarge = e instanceof TooLarge;
    return Response.json(
      {
        ok: false,
        error: tooLarge ? 'too_large' : 'invalid',
        message: tooLarge ? 'The photo is too large: 40 MB at most.' : 'The upload could not be read: try again.',
      },
      { status: tooLarge ? 413 : 400 },
    );
  }
  return answer(await uploadMenuPhoto(db, user, id, form.file, form.fields.alt));
});

export const COMPANY_ENDPOINTS = {
  'POST /api/crm/company/publish': publishRoute,
  'POST /api/crm/company/applications/[id]/stage': applicationStageRoute,
  'POST /api/crm/company/menu/[id]/photo': menuPhotoRoute,
};
