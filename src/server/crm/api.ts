// The CRM's foundation API (Phase 2). Each handler declares its permission; `crmRoute` answers 401/403 JSON before
// the handler runs. The route files in src/app/api/crm/* only forward the request. CRM_ENDPOINTS lists them all for
// the role × endpoint test (tests/db/auth.test.ts); add new endpoints to it.
import 'server-only';
import * as z from 'zod';
import { AUDIT_KINDS, listAuditEvents, type AuditKind } from '@/server/audit';
import { crmRoute, type CrmRoute } from '@/server/auth/guards';
import { ROLE_LABELS, contactVisible, permissionsOf } from '@/server/auth/permissions';
import { listStaff } from '@/server/auth/staff';
import { listNotifications, markRead, unreadCount } from '@/server/notifications';
import { auditFilterOf } from '@/server/reports/audit-log';
import { COMPANY_ENDPOINTS } from './company-api';
import { RATES_ENDPOINTS } from './rates-api';
import { SITE_ENDPOINTS } from './sites-api';
import { CONTENT_ENDPOINTS } from './content-api';
import { INVENTORY_ENDPOINTS } from './inventory-api';
import { PROFILE_ENDPOINTS } from './lead-api';
import { LISTING_ENDPOINTS } from './listings-api';
import { PROJECT_ENDPOINTS } from './projects-api';
import { LEAD_GEN_ENDPOINTS } from './lead-gen-api';
import { LEAD_ENDPOINTS } from './leads-api';
import { PIPELINE_ENDPOINTS } from './pipeline-api';
import { REPORT_ENDPOINTS } from './reports-api';
import { SCHEDULE_ENDPOINTS } from './schedule-api';
import { USER_ENDPOINTS } from './users-api';
import { WEBSITE_ENDPOINTS } from './website-api';

/** GET /api/crm/me: the signed-in user, the role in effect and its permissions (for client islands). */
export const meRoute = crmRoute(null, async (_request, { user }) =>
  Response.json({
    ok: true,
    user: {
      id: user.actor.id,
      name: user.actor.name,
      email: user.actor.email,
      role: user.actor.role,
      twoFactorEnabled: user.twoFactorEnabled,
    },
    effective: { id: user.id, role: user.role, roleLabel: ROLE_LABELS[user.role], readOnly: user.readOnly },
    viewAs: user.viewAs,
    contactVisible: contactVisible(user),
    permissions: permissionsOf(user),
  }),
);

/** GET /api/crm/notifications?unread=1: the bell's list and unread count (always the real user's own). */
export const notificationsRoute = crmRoute(null, async (request, { user, db }) => {
  const url = new URL(request.url);
  const unreadOnly = url.searchParams.get('unread') === '1';
  const [items, unread] = await Promise.all([
    listNotifications(db, user.actor.id, { unreadOnly }),
    unreadCount(db, user.actor.id),
  ]);
  return Response.json({ ok: true, unread, items });
});

const markReadBody = z.union([
  z.object({ all: z.literal(true) }),
  z.object({ ids: z.array(z.number().int().positive()).min(1).max(200) }),
]);

/** POST /api/crm/notifications/read {ids:[…]} or {all:true}. Reading isn't an edit: allowed during "View as". */
export const markReadRoute = crmRoute(null, async (request, { user, db }) => {
  const parsed = markReadBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ ok: false, error: 'invalid' }, { status: 400 });
  const changed = await markRead(db, user.actor.id, 'all' in parsed.data ? 'all' : parsed.data.ids);
  return Response.json({ ok: true, changed, unread: await unreadCount(db, user.actor.id) });
});

/** GET /api/crm/users: the CrmReports users table (Super Admin). */
export const usersRoute = crmRoute('users.manage', async (_request, { db }) =>
  Response.json({ ok: true, users: await listStaff(db) }),
);

/**
 * GET /api/crm/audit?kind=assign|status|res|user&q=&from=2026-10-01&to=2026-10-31&before=<id>: the audit log (Super
 * Admin), newest first, 50 at a time; the CrmReports viewer's filters (search, Addis days inclusive).
 */
export const auditRoute = crmRoute('audit.view', async (request, { db }) => {
  const url = new URL(request.url);
  const kind = url.searchParams.get('kind');
  const before = Number(url.searchParams.get('before'));
  const range = auditFilterOf({
    au: 'all',
    q: (url.searchParams.get('q') ?? '').slice(0, 100),
    auFrom: url.searchParams.get('from') ?? '',
    auTo: url.searchParams.get('to') ?? '',
  });
  const events = await listAuditEvents(db, {
    ...range,
    kind: AUDIT_KINDS.includes(kind as AuditKind) ? (kind as AuditKind) : undefined,
    beforeId: Number.isInteger(before) && before > 0 ? before : undefined,
    limit: 50,
  });
  return Response.json({ ok: true, events });
});

export const CRM_ENDPOINTS: Record<string, CrmRoute> = {
  'GET /api/crm/me': meRoute,
  'GET /api/crm/notifications': notificationsRoute,
  'POST /api/crm/notifications/read': markReadRoute,
  'GET /api/crm/users': usersRoute,
  'GET /api/crm/audit': auditRoute,
  // The Leads inbox (src/server/crm/leads-api.ts); `[id]` is a lead ID.
  ...LEAD_ENDPOINTS,
  // The customer profile (src/server/crm/lead-api.ts).
  ...PROFILE_ENDPOINTS,
  // The Pipeline (src/server/crm/pipeline-api.ts).
  ...PIPELINE_ENDPOINTS,
  // Reports, roles & audit: the users table (src/server/crm/users-api.ts) and the exports (./reports-api.ts).
  ...USER_ENDPOINTS,
  ...REPORT_ENDPOINTS,
  // Follow-ups & visits (src/server/crm/schedule-api.ts); `[id]` is a visit ID.
  ...SCHEDULE_ENDPOINTS,
  // Units & reservations (src/server/crm/inventory-api.ts); `[unit]` is a unit's ID.
  ...INVENTORY_ENDPOINTS,
  // Website listings (src/server/crm/listings-api.ts); `[id]` is a listing's ID.
  ...LISTING_ENDPOINTS,
  ...PROJECT_ENDPOINTS,
  // Lead capture & campaigns (src/server/crm/lead-gen-api.ts): forms, campaigns, spend, tracked links, QR codes.
  ...LEAD_GEN_ENDPOINTS,
  // Insights & newsroom (src/server/crm/content-api.ts): articles, their photos, the subscribers' CSV.
  ...CONTENT_ENDPOINTS,
  // Home & pages (src/server/crm/website-api.ts): publishing Home, Home's photo uploads.
  ...WEBSITE_ENDPOINTS,
  // Menu, about & careers (src/server/crm/company-api.ts): "Publish changes", an application's stage.
  ...COMPANY_ENDPOINTS,
  // Currencies & rates (src/server/crm/rates-api.ts): today's exchange rates and the website's currency list.
  ...RATES_ENDPOINTS,
  // Sites & locations (src/server/crm/sites-api.ts): a site added, renamed, moved on the map or removed.
  ...SITE_ENDPOINTS,
};
