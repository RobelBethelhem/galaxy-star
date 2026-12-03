// The server-side guards every CRM page, server action and route handler goes through. `proxy.ts` only redirects
// requests without a session cookie to the sign-in page; these check the session itself, the account (active, role,
// two-step login) and the permission, on every request.
//
//   Server component:  const user = await requireScreen('leads');          // or requirePermission('leads.view')
//   Server action:     const auth = await authorize('leads.assign', { ownerId: lead.assignedUserId });
//                      if (!auth.ok) return { ok: false, error: auth.error };
//   Route handler:     const listUsers = crmRoute('users.manage', async (request, { user, db }) => Response.json(…));
//                      export async function GET(request: Request) { return listUsers(request); }
import 'server-only';
import { and, eq, isNull, lt, or } from 'drizzle-orm';
import { headers as nextHeaders } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import type { CrmSlug } from '@/lib/crm-screens';
import { clientIp } from '@/server/client-ip';
import * as t from '@/server/db/schema';
import type { Database } from '@/server/db/types';
import { getAuth, type Auth } from './auth';
import { can, isRole, requiresTwoFactor, type Owned, type Permission, type Role, type Subject } from './permissions';
import { canOpenScreen } from './screens';

/**
 * The signed-in user as every check sees them. `id`/`role` are the subject permissions are evaluated for: the user
 * themself, or while a Super Admin uses "View as", the role (and user) viewed, with `readOnly` set. `actor` is always
 * the real person: use `actor.id` as the audit log's actor.
 */
export type CrmUser = Subject & {
  readOnly: boolean;
  actor: { id: string; name: string; email: string; role: Role };
  viewAs: { role: Role; userId: string | null; name: string | null } | null;
  sessionId: string;
  twoFactorEnabled: boolean;
  ip: string;
};

export type Deps = { db: Database; auth: Auth };

export async function appDeps(): Promise<Deps> {
  const { db } = await import('@/server/db/client');
  return { db, auth: await getAuth() };
}

export type Resolution =
  | { status: 'signed-out' }
  /** Signed in, but the role requires two-step login and none is enrolled yet: only enrolment is allowed. */
  | { status: 'needs-2fa'; user: CrmUser }
  | { status: 'ok'; user: CrmUser };

/** Last-active time is written at most every 5 minutes per user. */
const ACTIVE_EVERY_MS = 5 * 60_000;

/** Reads the session cookie from the request and checks the session and the account. */
export async function resolveCrmUser(requestHeaders: Headers, deps?: Deps): Promise<Resolution> {
  const { db, auth } = deps ?? (await appDeps());
  const found = await auth.api.getSession({ headers: requestHeaders, query: { disableCookieCache: true } });
  if (!found) return { status: 'signed-out' };
  const { session, user } = found as typeof found & {
    user: { role?: unknown; active?: unknown; twoFactorEnabled?: unknown };
    session: { viewAsRole?: unknown; viewAsUserId?: unknown };
  };
  // A deactivated account loses its sessions (deactivateUser deletes them too; this covers any left over).
  if (!user.active || !isRole(user.role)) {
    await db.delete(t.sessions).where(eq(t.sessions.userId, user.id));
    return { status: 'signed-out' };
  }
  const role = user.role;
  const actor = { id: user.id, name: user.name, email: user.email, role };

  let viewAs: CrmUser['viewAs'] = null;
  if (role === 'super_admin' && isRole(session.viewAsRole)) {
    const viewedId = typeof session.viewAsUserId === 'string' ? session.viewAsUserId : null;
    let name: string | null = null;
    if (viewedId) {
      const [viewed] = await db.select({ name: t.users.name }).from(t.users).where(eq(t.users.id, viewedId));
      name = viewed?.name ?? null;
    }
    viewAs = { role: session.viewAsRole, userId: viewedId, name };
  }

  const crmUser: CrmUser = {
    id: viewAs?.userId ?? actor.id,
    role: viewAs?.role ?? role,
    readOnly: !!viewAs,
    actor,
    viewAs,
    sessionId: session.id,
    twoFactorEnabled: !!user.twoFactorEnabled,
    ip: clientIp(requestHeaders),
  };
  if (requiresTwoFactor(role) && !user.twoFactorEnabled) return { status: 'needs-2fa', user: crmUser };

  const now = new Date();
  await db
    .update(t.users)
    .set({ lastActiveAt: now })
    .where(
      and(
        eq(t.users.id, user.id),
        or(isNull(t.users.lastActiveAt), lt(t.users.lastActiveAt, new Date(now.getTime() - ACTIVE_EVERY_MS))),
      ),
    );
  return { status: 'ok', user: crmUser };
}

// ── Pages and server actions (request headers from next/headers) ──────────────────

/** Once per request: every guard and the shell share one session lookup. */
export const getCrmUser = cache(async (): Promise<Resolution> => resolveCrmUser(await nextHeaders()));

/** The page being requested, set by proxy.ts, so the sign-in page can come back to it. */
async function currentPath(): Promise<string> {
  const path = (await nextHeaders()).get('x-crm-path');
  return path && path.startsWith('/admin/') ? path : '/admin/dashboard';
}

export const loginUrl = (next?: string) =>
  next && next !== '/admin/dashboard' ? `/admin/login?next=${encodeURIComponent(next)}` : '/admin/login';

/** Signed in and allowed into the CRM; otherwise redirects to sign-in, or to two-step enrolment. */
export async function requireUser(): Promise<CrmUser> {
  const r = await getCrmUser();
  if (r.status === 'signed-out') redirect(loginUrl(await currentPath()));
  if (r.status === 'needs-2fa') redirect('/admin/two-factor/setup');
  return r.user;
}

/** As requireUser, and the permission (on `resource`, for "Own records"); otherwise the "no access" page. */
export async function requirePermission(permission: Permission, resource?: Owned): Promise<CrmUser> {
  const user = await requireUser();
  if (!can(user, permission, resource)) redirect('/admin/forbidden');
  return user;
}

/** As requireUser, and the role may open this screen (src/server/auth/screens.ts). */
export async function requireScreen(slug: CrmSlug): Promise<CrmUser> {
  const user = await requireUser();
  if (!canOpenScreen(user, slug)) redirect('/admin/forbidden');
  return user;
}

export type Authorized =
  | { ok: true; user: CrmUser }
  | { ok: false; status: 401 | 403; error: 'unauthorized' | 'two_factor_required' | 'forbidden' };

/** For server actions (and handlers that need custom checks): never redirects, returns why it refused. */
export async function authorize(permission?: Permission | null, resource?: Owned, deps?: Deps): Promise<Authorized> {
  const r = deps ? await resolveCrmUser(await nextHeaders(), deps) : await getCrmUser();
  return decide(r, permission, resource);
}

function decide(r: Resolution, permission?: Permission | null, resource?: Owned): Authorized {
  if (r.status === 'signed-out') return { ok: false, status: 401, error: 'unauthorized' };
  if (r.status === 'needs-2fa') return { ok: false, status: 403, error: 'two_factor_required' };
  if (permission && !can(r.user, permission, resource)) return { ok: false, status: 403, error: 'forbidden' };
  return { ok: true, user: r.user };
}

// ── Route handlers ───────────────────────────────────────────────────────────────

export type CrmRouteContext = { user: CrmUser; db: Database };
export type CrmRoute = ((request: Request, deps?: Deps) => Promise<Response>) & { permission: Permission | null };

const noStore = { 'Cache-Control': 'no-store' };

/** Writes must come from the CRM's own pages: a browser's Origin header, when sent, names this host or SITE_URL. */
function sameOrigin(request: Request): boolean {
  if (request.method === 'GET' || request.method === 'HEAD') return true;
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try {
    const host = new URL(origin).host;
    return host === request.headers.get('host') || host === new URL(process.env.SITE_URL || 'http://localhost').host;
  } catch {
    return false;
  }
}

/**
 * A CRM API handler: 401 JSON without a valid session, 403 JSON without the permission (or before two-step
 * enrolment), otherwise the handler. `permission: null` = any signed-in user. Pass `deps` only in tests.
 */
export function crmRoute(
  permission: Permission | null,
  handler: (request: Request, ctx: CrmRouteContext) => Promise<Response>,
): CrmRoute {
  const route = async (request: Request, deps?: Deps) => {
    if (!sameOrigin(request)) {
      return Response.json({ ok: false, error: 'forbidden' }, { status: 403, headers: noStore });
    }
    const d = deps ?? (await appDeps());
    const result = decide(await resolveCrmUser(request.headers, d), permission);
    if (!result.ok)
      return Response.json({ ok: false, error: result.error }, { status: result.status, headers: noStore });
    const response = await handler(request, { user: result.user, db: d.db });
    if (!response.headers.has('Cache-Control')) response.headers.set('Cache-Control', 'no-store');
    return response;
  };
  return Object.assign(route, { permission });
}
