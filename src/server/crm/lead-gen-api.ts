// Lead capture & campaigns' API (design/CrmLeadGen.dc.html). Each handler declares its permission ("Campaigns &
// sources": Super Admin and Marketing full, Sales Manager and Viewer view only); crmRoute answers 401/403 first. The
// services (src/server/lead-gen/manage.ts) write in one transaction with the audit events. Listed in CRM_ENDPOINTS
// for the role × endpoint test.
import 'server-only';
import { eq } from 'drizzle-orm';
import { crmRoute, type CrmRouteContext } from '@/server/auth/guards';
import type { Permission } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import {
  createCampaign,
  createLink,
  setCampaignSpend,
  setFormEnabled,
  updateCampaign,
  updateLink,
  type LeadGenOutcome,
} from '@/server/lead-gen/manage';
import { QR_MAX, qrFilename, qrModules, qrSvg } from '@/server/lead-gen/qr';
import { shortLink } from '@/server/lead-gen/screen';

const json = (request: Request) => request.json().catch(() => null) as Promise<unknown>;
const NOT_FOUND = () => Response.json({ ok: false, error: 'not_found' }, { status: 404 });

function answer(r: LeadGenOutcome): Response {
  if (r.ok) {
    const { status = 200, ...body } = r;
    return Response.json(body, { status });
  }
  return Response.json(
    { ok: false, error: r.error, message: r.message, ...(r.errors && { errors: r.errors }) },
    { status: r.status },
  );
}

/** The `[id]` or `[key]` segment after `/api/crm/<collection>/`. */
const segmentOf = (request: Request, collection: string) => {
  const parts = new URL(request.url).pathname.split('/');
  const at = parts.indexOf(collection);
  return at >= 0 ? decodeURIComponent(parts[at + 1] ?? '') : '';
};
const numericId = (s: string) => (/^\d{1,9}$/.test(s) ? Number(s) : null);

type IdAction = (ctx: CrmRouteContext, id: number, request: Request) => Promise<Response>;
const idRoute = (permission: Permission, collection: string, run: IdAction) =>
  crmRoute(permission, async (request, ctx) => {
    const id = numericId(segmentOf(request, collection));
    if (id === null) return NOT_FOUND();
    return run(ctx, id, request);
  });

/** POST /api/crm/lead-capture/forms/<form key> {enabled}: a capture point's switch. */
export const formSwitchRoute = crmRoute('campaigns.edit', async (request, { db, user }) =>
  answer(await setFormEnabled(db, user, segmentOf(request, 'forms'), await json(request))),
);
/** POST /api/crm/campaigns {name, utm?, platform, channel, channelLabel, projectId, objective, live, budget, …} (201). */
export const createCampaignRoute = crmRoute('campaigns.create', async (request, { db, user }) =>
  answer(await createCampaign(db, user, await json(request))),
);
/** POST /api/crm/campaigns/<id> {…changed fields}: the campaign editor's "Save". */
export const updateCampaignRoute = idRoute('campaigns.edit', 'campaigns', async ({ db, user }, id, request) =>
  answer(await updateCampaign(db, user, id, await json(request))),
);
/** POST /api/crm/campaigns/<id>/spend {month: 'YYYY-MM', amount}: one month's spend (empty removes it). */
export const spendRoute = idRoute('campaigns.edit', 'campaigns', async ({ db, user }, id, request) =>
  answer(await setCampaignSpend(db, user, id, await json(request))),
);
/** POST /api/crm/links {page, source, medium, campaign, content, placement, code?}: "Save to campaign" (201). */
export const createLinkRoute = crmRoute('campaigns.create', async (request, { db, user }) =>
  answer(await createLink(db, user, await json(request))),
);
/** POST /api/crm/links/<id> {destination?, placement?, archived?}: edit, archive or restore a tracked link. */
export const updateLinkRoute = idRoute('campaigns.edit', 'links', async ({ db, user }, id, request) =>
  answer(await updateLink(db, user, id, await json(request))),
);

const svgResponse = (svg: string, filename: string) =>
  new Response(svg, {
    headers: {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });

/** GET /api/crm/links/<id>/qr: the tracked link's QR code (its short link), as an SVG download. */
export const linkQrRoute = idRoute('campaigns.view', 'links', async ({ db }, id) => {
  const [l] = await db
    .select({ code: t.campaignLinks.code })
    .from(t.campaignLinks)
    .where(eq(t.campaignLinks.id, id))
    .limit(1);
  if (!l) return NOT_FOUND();
  return svgResponse(await qrSvg(shortLink(l.code)), qrFilename(l.code));
});

/**
 * GET /api/crm/qr?text=<a link on this site>[&format=svg]: the builder's QR preview (its modules, JSON) or its
 * "Download QR" (an SVG). Only links to this website are encoded.
 */
export const builderQrRoute = crmRoute('campaigns.view', async (request) => {
  const url = new URL(request.url);
  const text = url.searchParams.get('text') ?? '';
  const origin = shortLink('').replace(/\/go\/$/, '');
  if (!text || text.length > QR_MAX || !(text === origin || text.startsWith(`${origin}/`))) {
    return Response.json({ ok: false, error: 'invalid', message: 'Only links to this website.' }, { status: 400 });
  }
  if (url.searchParams.get('format') === 'svg') {
    const name = url.searchParams.get('name') ?? 'link';
    return svgResponse(await qrSvg(text), qrFilename(name.toLowerCase()));
  }
  return Response.json({ ok: true, ...qrModules(text) }, { headers: { 'Cache-Control': 'no-store' } });
});

export const LEAD_GEN_ENDPOINTS = {
  'POST /api/crm/lead-capture/forms/[key]': formSwitchRoute,
  'POST /api/crm/campaigns': createCampaignRoute,
  'POST /api/crm/campaigns/[id]': updateCampaignRoute,
  'POST /api/crm/campaigns/[id]/spend': spendRoute,
  'POST /api/crm/links': createLinkRoute,
  'POST /api/crm/links/[id]': updateLinkRoute,
  'GET /api/crm/links/[id]/qr': linkQrRoute,
  'GET /api/crm/qr': builderQrRoute,
};
