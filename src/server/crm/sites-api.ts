// Sites & locations' CRM API (src/server/sites/sites.ts). The route file in src/app/api/crm/sites only forwards the
// request; `crmRoute` checks the session, the permission and the same-origin rule, and answers 401/403 as JSON.
import 'server-only';
import { crmRoute } from '@/server/auth/guards';
import { saveSite, type SiteOutcome } from '@/server/sites/sites';

function answer(r: SiteOutcome): Response {
  if (r.ok) return Response.json({ ...r, status: undefined }, { status: r.status ?? 200 });
  return Response.json(
    { ok: false, error: r.error, message: r.message, ...(r.errors && { errors: r.errors }) },
    { status: r.status },
  );
}

/** POST /api/crm/sites {id?, name, lat, lng} | {id, remove: true}: a site added, changed or removed. */
export const siteRoute = crmRoute('catalogue.edit', async (request, { db, user }) =>
  answer(await saveSite(db, user, await request.json().catch(() => null))),
);

export const SITE_ENDPOINTS = {
  'POST /api/crm/sites': siteRoute,
};
