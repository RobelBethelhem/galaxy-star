// The users table of "Reports, roles & audit" (design/CrmReports.dc.html "Users"; Req §9, §10): invite, change role,
// deactivate and reactivate, reset two-step login, resend an invitation. Super Admin only (`users.manage`, the
// matrix's "Users, roles & settings"); each change is audited by the service it calls (src/server/auth/staff.ts),
// which also keeps the last active Super Admin and refuses changes to one's own role or account. Listed in
// CRM_ENDPOINTS for the role × endpoint test.
import 'server-only';
import { eq } from 'drizzle-orm';
import * as z from 'zod';
import type { UserActionResult } from '@/lib/crm/reports';
import { sendInvitationEmail } from '@/server/auth/emails';
import { crmRoute, type CrmUser } from '@/server/auth/guards';
import { ROLE_LABELS, isRole, type Role } from '@/server/auth/permissions';
import * as staff from '@/server/auth/staff';
import * as t from '@/server/db/schema';
import type { Database } from '@/server/db/types';

/** The user ID in /api/crm/users/<uuid>/… */
const userIdOf = (request: Request) =>
  /^\/api\/crm\/users\/([0-9a-f-]{36})\//i.exec(new URL(request.url).pathname)?.[1]?.toLowerCase() ?? null;

const body = (request: Request) => request.json().catch(() => null) as Promise<Record<string, unknown> | null>;
const actorOf = (user: CrmUser): staff.Actor => ({
  id: user.actor.id,
  role: user.role,
  readOnly: user.readOnly,
  ip: user.ip,
});

const STATUS: Record<string, number> = {
  forbidden: 403,
  not_found: 404,
  invalid: 400,
  exists: 409,
  inactive: 409,
  self: 409,
  last_admin: 409,
  email_failed: 502,
};
function answer(r: UserActionResult, created = false): Response {
  if (r.ok) return Response.json(r, { status: created ? 201 : 200 });
  return Response.json(r, { status: STATUS[r.error] ?? 400 });
}
const failure = (f: staff.Failure): UserActionResult => ({ ok: false, error: f.error, message: f.message });

async function nameOf(db: Database, id: string) {
  const [u] = await db
    .select({
      name: t.users.name,
      email: t.users.email,
      role: t.users.role,
      active: t.users.active,
      invited: t.users.inviteExpiresAt,
    })
    .from(t.users)
    .where(eq(t.users.id, id));
  return u ?? null;
}

const inviteBody = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.').max(254)),
  name: z.string().trim().min(1, 'Enter the person’s full name.').max(160),
  role: z.string().refine(isRole, 'Choose a role.'),
  teamId: z.string().trim().max(32).optional().nullable(),
});

/** Sends the invitation email; the account exists either way (a new invitation to the same address resends it). */
async function emailInvite(
  invite: staff.Invitation,
  role: Role,
  by: string,
  again = invite.resent,
): Promise<UserActionResult> {
  try {
    await sendInvitationEmail(invite, role, by);
  } catch (e) {
    console.error('[users] invitation email failed:', e instanceof Error ? e.message : e);
    return {
      ok: false,
      error: 'email_failed',
      message: `${invite.name} was added, but the invitation email could not be sent. Try “Resend invite”.`,
    };
  }
  const until = invite.expiresAt.toISOString().slice(0, 10);
  return {
    ok: true,
    message: `${again ? 'A new invitation was sent' : 'Invitation sent'} to ${invite.email} · the link works until ${until}`,
  };
}

/** POST /api/crm/users {email, name, role, teamId?}: "Invite user" (201; 200 when it resends a pending invitation). */
export const inviteRoute = crmRoute('users.manage', async (request, { user, db }) => {
  const parsed = inviteBody.safeParse(await body(request));
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) errors[String(issue.path[0])] ??= issue.message;
    return answer({ ok: false, error: 'invalid', message: 'Check the highlighted fields.', errors });
  }
  const { email, name, role, teamId } = parsed.data;
  const invite = await staff.inviteUser(db, actorOf(user), { email, name, role: role as Role, teamId: teamId || null });
  if (!invite.ok) {
    const errors = invite.error === 'exists' || invite.error === 'inactive' ? { email: invite.message } : undefined;
    return answer({ ...failure(invite), ...(errors && { errors }) });
  }
  return answer(await emailInvite(invite, role as Role, user.actor.name), !invite.resent);
});

/** POST /api/crm/users/<id>/invite: "Resend invite" (a fresh link for an account that hasn't been set up yet). */
export const resendInviteRoute = crmRoute('users.manage', async (request, { user, db }) => {
  const id = userIdOf(request);
  const target = id ? await nameOf(db, id) : null;
  if (!id || !target) return answer({ ok: false, error: 'not_found', message: 'No such user.' });
  const invite = await staff.inviteUser(db, actorOf(user), {
    email: target.email,
    name: target.name,
    role: target.role,
  });
  if (!invite.ok) return answer(failure(invite));
  // An account never invited before (a sample staff member) gets its first invitation.
  return answer(await emailInvite(invite, target.role, user.actor.name, !!target.invited));
});

/** POST /api/crm/users/<id>/role {role}: the users table's role select. */
export const roleRoute = crmRoute('users.manage', async (request, { user, db }) => {
  const id = userIdOf(request);
  const role = (await body(request))?.role;
  if (!id) return answer({ ok: false, error: 'not_found', message: 'No such user.' });
  if (!isRole(role)) return answer({ ok: false, error: 'invalid', message: 'Choose a role.' });
  const r = await staff.changeRole(db, actorOf(user), id, role);
  if (!r.ok) return answer(failure(r));
  const target = await nameOf(db, id);
  return answer({
    ok: true,
    message: r.changed
      ? `${target?.name} is now ${ROLE_LABELS[role]}`
      : `${target?.name} is already ${ROLE_LABELS[role]}`,
  });
});

/** POST /api/crm/users/<id>/team {teamId | null}: the users table's team select (the person's one team, or none). */
export const teamRoute = crmRoute('users.manage', async (request, { user, db }) => {
  const id = userIdOf(request);
  const teamId = (await body(request))?.teamId ?? null;
  if (!id) return answer({ ok: false, error: 'not_found', message: 'No such user.' });
  if (teamId !== null && (typeof teamId !== 'string' || !teamId || teamId.length > 32))
    return answer({ ok: false, error: 'invalid', message: 'Choose a team.' });
  const r = await staff.changeTeam(db, actorOf(user), id, teamId);
  if (!r.ok) return answer(failure(r));
  const name = (await nameOf(db, id))?.name;
  return answer({
    ok: true,
    message: r.team
      ? r.changed
        ? `${name} is now in ${r.team}: its new leads reach them in turn`
        : `${name} is already in ${r.team}`
      : r.changed
        ? `${name} is in no team now`
        : `${name} is in no team`,
  });
});

/** POST /api/crm/users/<id>/deactivate: blocks sign-in and ends every session at once. */
export const deactivateRoute = crmRoute('users.manage', async (request, { user, db }) => {
  const id = userIdOf(request);
  if (!id) return answer({ ok: false, error: 'not_found', message: 'No such user.' });
  const r = await staff.deactivateUser(db, actorOf(user), id);
  if (!r.ok) return answer(failure(r));
  return answer({ ok: true, message: `${(await nameOf(db, id))?.name} is deactivated and signed out` });
});

/** POST /api/crm/users/<id>/reactivate */
export const reactivateRoute = crmRoute('users.manage', async (request, { user, db }) => {
  const id = userIdOf(request);
  if (!id) return answer({ ok: false, error: 'not_found', message: 'No such user.' });
  const r = await staff.reactivateUser(db, actorOf(user), id);
  if (!r.ok) return answer(failure(r));
  return answer({ ok: true, message: `${(await nameOf(db, id))?.name} can sign in again` });
});

/** POST /api/crm/users/<id>/two-factor/reset: removes the authenticator (lost phone) and signs them out. */
export const resetTwoFactorRoute = crmRoute('users.manage', async (request, { user, db }) => {
  const id = userIdOf(request);
  if (!id) return answer({ ok: false, error: 'not_found', message: 'No such user.' });
  const r = await staff.resetTwoFactor(db, actorOf(user), id);
  if (!r.ok) return answer(failure(r));
  return answer({
    ok: true,
    message: `2-step login reset for ${(await nameOf(db, id))?.name}: they set it up again at their next sign-in`,
  });
});

export const USER_ENDPOINTS = {
  'POST /api/crm/users': inviteRoute,
  'POST /api/crm/users/[id]/invite': resendInviteRoute,
  'POST /api/crm/users/[id]/role': roleRoute,
  'POST /api/crm/users/[id]/team': teamRoute,
  'POST /api/crm/users/[id]/deactivate': deactivateRoute,
  'POST /api/crm/users/[id]/reactivate': reactivateRoute,
  'POST /api/crm/users/[id]/two-factor/reset': resetTwoFactorRoute,
};
