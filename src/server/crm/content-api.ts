// Insights & newsroom's API (design/CrmContent.dc.html). Each handler declares its module permission (crmRoute answers
// 401/403 first; Website content & media: Super Admin, Marketing and Content Editor create and edit); the services
// (src/server/content/manage.ts) write in one transaction with the audit events and refresh the website after the
// commit. Listed in CRM_ENDPOINTS for the role × endpoint test. `[id]` is the article's ID (`a01`).
import 'server-only';
import { PHOTO_MAX_BYTES } from '@/lib/crm/listings';
import { crmRoute, type CrmRouteContext } from '@/server/auth/guards';
import type { Permission } from '@/server/auth/permissions';
import { scheduleBrief, type BriefOutcome } from '@/server/content/brief';
import {
  createArticle,
  saveArticle,
  subscribersCsv,
  uploadArticlePhoto,
  type ArticleOutcome,
} from '@/server/content/manage';
import { readBody, TooLarge } from '@/server/leads/http';
import { readForm } from '@/server/media/upload';
import { csvResponse } from '@/server/reports/csv';

/** The article ID in /api/crm/articles/<a01>/…. */
const articleIdOf = (request: Request) =>
  /^\/api\/crm\/articles\/([a-z0-9][a-z0-9-]{0,15})(?:\/|$)/.exec(new URL(request.url).pathname)?.[1] ?? null;

const NOT_FOUND = () => Response.json({ ok: false, error: 'not_found' }, { status: 404 });
const json = (request: Request) => request.json().catch(() => null) as Promise<unknown>;
function answer(r: ArticleOutcome | BriefOutcome): Response {
  if (r.ok) return Response.json({ ...r, status: undefined }, { status: ('status' in r && r.status) || 200 });
  return Response.json(
    { ok: false, error: r.error, message: r.message, ...(r.errors && { errors: r.errors }) },
    { status: r.status },
  );
}

type ArticleAction = (ctx: CrmRouteContext, id: string, request: Request) => Promise<Response>;
const articleRoute = (permission: Permission, run: ArticleAction) =>
  crmRoute(permission, async (request, ctx) => {
    const id = articleIdOf(request);
    if (!id) return NOT_FOUND();
    return run(ctx, id, request);
  });

/** POST /api/crm/articles: "+ New article", a draft (201). */
export const createRoute = crmRoute('content.create', async (_request, { db, user }) =>
  answer(await createArticle(db, user)),
);
/** POST /api/crm/articles/<id> {…changed fields}: "Save draft" / "Save & schedule" / "Publish changes". */
export const saveRoute = articleRoute('content.edit', async ({ db, user }, id, request) =>
  answer(await saveArticle(db, user, id, await json(request))),
);
/** POST …/<id>/photos (multipart: `file`, `alt`): a cover or an image block's photo (201). */
export const photoRoute = articleRoute('content.edit', async ({ db, user }, id, request) => {
  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().startsWith('multipart/form-data')) {
    return Response.json(
      { ok: false, error: 'unsupported_media_type', message: 'Send the file as a form upload.' },
      { status: 415 },
    );
  }
  const limit = PHOTO_MAX_BYTES + 64 * 1024;
  let form: Awaited<ReturnType<typeof readForm>>;
  try {
    form = await readForm(await readBody(request, limit), contentType);
  } catch (e) {
    if (e instanceof TooLarge) {
      return Response.json(
        { ok: false, error: 'too_large', message: 'The photo is too large: 40 MB at most.' },
        { status: 413 },
      );
    }
    return Response.json(
      { ok: false, error: 'invalid', message: 'The upload could not be read: try again.' },
      { status: 400 },
    );
  }
  return answer(await uploadArticlePhoto(db, user, id, form.file, form.fields.alt));
});
/** POST /api/crm/brief: "Schedule the brief" (this month's issue, sent on the 1st of next month at 08:00). */
export const briefRoute = crmRoute('content.edit', async (_request, { db, user }) =>
  answer(await scheduleBrief(db, user)),
);
/** GET /api/crm/subscribers/csv: the monthly brief's subscribers, "Export CSV" (audited). */
export const subscribersCsvRoute = crmRoute('content.edit', async (_request, { db, user }) => {
  const r = await subscribersCsv(db, user);
  if (!r.ok) return answer(r);
  return csvResponse(r.csv, r.filename, { 'X-Row-Count': String(r.count), 'Cache-Control': 'no-store' });
});

export const CONTENT_ENDPOINTS = {
  'POST /api/crm/articles': createRoute,
  'POST /api/crm/articles/[id]': saveRoute,
  'POST /api/crm/articles/[id]/photos': photoRoute,
  'GET /api/crm/subscribers/csv': subscribersCsvRoute,
  'POST /api/crm/brief': briefRoute,
};
