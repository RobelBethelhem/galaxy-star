// Staff accounts: invitations, roles, deactivation and two-step-login resets (Req §10, CrmReports "Users").
// Every change checks `users.manage` (Super Admin only, per the matrix) for the acting user and is audited.
// Sign-up does not exist: accounts come from `inviteUser` (then `acceptInvitation`) or `pnpm create-admin`.
//
// No `server-only`: the create-admin script and the test helpers use these functions with their own connection.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { and, asc, count, eq, inArray, max, ne } from 'drizzle-orm';
import { hashPassword } from 'better-auth/crypto';
import * as z from 'zod';
import { audit } from '../audit';
import * as t from '../db/schema';
import type { Database, DbOrTx } from '../db/types';
import { can, isRole, type Role, type Subject } from './permissions';
import { passwordProblem } from './password-policy';

/** Invitation links stay valid for 3 days. */
export const INVITE_TTL_HOURS = 72;

/** The acting user (the real person, never a "View as" subject) and their IP for the audit log. */
export type Actor = Subject & { ip?: string | null };

export type StaffError =
  'forbidden' | 'invalid' | 'not_found' | 'exists' | 'inactive' | 'self' | 'last_admin' | 'expired' | 'weak_password';
export type Failure = { ok: false; error: StaffError; message: string };
const fail = (error: StaffError, message: string): Failure => ({ ok: false, error, message });
const FORBIDDEN = fail('forbidden', 'You do not have permission to manage users.');

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');

const emailSchema = z.email().max(254);
const nameSchema = z.string().trim().min(1).max(160);

/** The credential account Better Auth signs in with (`providerId: 'credential'`, `accountId` = the user id). */
export async function setStaffPassword(db: DbOrTx, userId: string, password: string) {
  const hash = await hashPassword(password);
  const [existing] = await db
    .select({ id: t.accounts.id })
    .from(t.accounts)
    .where(and(eq(t.accounts.userId, userId), eq(t.accounts.providerId, 'credential')));
  if (existing) {
    await db.update(t.accounts).set({ password: hash }).where(eq(t.accounts.id, existing.id));
  } else {
    await db
      .insert(t.accounts)
      .values({ id: randomUUID(), userId, accountId: userId, providerId: 'credential', password: hash });
  }
}

export async function revokeSessions(db: DbOrTx, userId: string): Promise<void> {
  await db.delete(t.sessions).where(eq(t.sessions.userId, userId));
}

async function addToTeam(db: DbOrTx, userId: string, teamId: string) {
  const [row] = await db
    .select({ sort: max(t.teamMembers.sort) })
    .from(t.teamMembers)
    .where(eq(t.teamMembers.teamId, teamId));
  await db
    .insert(t.teamMembers)
    .values({ teamId, userId, sort: (row?.sort ?? -1) + 1 })
    .onDuplicateKeyUpdate({ set: { teamId } });
}

/**
 * Creates an active account directly, with a password when given (`pnpm create-admin`, test helpers). Users created
 * without a password cannot sign in until they reset it.
 */
export async function createStaffUser(
  db: Database,
  input: { email: string; name: string; role: Role; password?: string; teamIds?: string[]; id?: string },
): Promise<string> {
  const email = emailSchema.parse(input.email.trim().toLowerCase());
  const name = nameSchema.parse(input.name);
  if (!isRole(input.role)) throw new Error(`Unknown role "${String(input.role)}"`);
  const id = input.id ?? randomUUID();
  await db.transaction(async (tx) => {
    await tx.insert(t.users).values({ id, email, name, role: input.role, emailVerified: !!input.password });
    if (input.password) await setStaffPassword(tx, id, input.password);
    for (const teamId of input.teamIds ?? []) await addToTeam(tx, id, teamId);
  });
  return id;
}

// ── Invitations ──────────────────────────────────────────────────────────────────

export const inviteSchema = z.object({
  email: emailSchema,
  name: nameSchema,
  role: z.enum(['super_admin', 'sales_manager', 'sales_agent', 'marketing', 'content_editor', 'viewer']),
  teamId: z.string().trim().max(32).optional().nullable(),
});
export type InviteInput = z.input<typeof inviteSchema>;

export type Invitation = {
  ok: true;
  userId: string;
  email: string;
  name: string;
  token: string;
  expiresAt: Date;
  resent: boolean;
};

/**
 * Invites someone (a new account without a password), or sends a fresh link to a pending invitation. The token is
 * returned once, for the email; only its SHA-256 is stored.
 */
export async function inviteUser(
  db: Database,
  actor: Actor,
  input: InviteInput,
  now = new Date(),
): Promise<Invitation | Failure> {
  if (!can(actor, 'users.manage')) return FORBIDDEN;
  const parsed = inviteSchema.safeParse({
    ...input,
    email: String(input.email ?? '')
      .trim()
      .toLowerCase(),
  });
  if (!parsed.success) return fail('invalid', 'Enter a name, a valid email address and a role.');
  const { email, name, role, teamId } = parsed.data;
  if (teamId) {
    const [team] = await db.select({ id: t.teams.id }).from(t.teams).where(eq(t.teams.id, teamId));
    if (!team) return fail('invalid', 'That team does not exist.');
  }
  const token = newToken();
  const expiresAt = new Date(now.getTime() + INVITE_TTL_HOURS * 3_600_000);

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: t.users.id, active: t.users.active, role: t.users.role })
      .from(t.users)
      .where(eq(t.users.email, email));
    let userId: string;
    let resent = false;
    if (existing) {
      const [account] = await tx
        .select({ id: t.accounts.id })
        .from(t.accounts)
        .where(and(eq(t.accounts.userId, existing.id), eq(t.accounts.providerId, 'credential')));
      if (account) return fail('exists', 'This person already has an account.');
      if (!existing.active) return fail('inactive', 'This account is deactivated. Reactivate it first.');
      userId = existing.id;
      resent = true;
      await tx
        .update(t.users)
        .set({ name, role, inviteTokenHash: hashToken(token), inviteExpiresAt: expiresAt, invitedBy: actor.id })
        .where(eq(t.users.id, userId));
    } else {
      userId = randomUUID();
      await tx.insert(t.users).values({
        id: userId,
        email,
        name,
        role,
        emailVerified: false,
        inviteTokenHash: hashToken(token),
        inviteExpiresAt: expiresAt,
        invitedBy: actor.id,
      });
    }
    if (teamId) await addToTeam(tx, userId, teamId);
    await audit(tx, {
      actorId: actor.id,
      action: resent ? 'user.invite_resent' : 'user.invited',
      entity: 'user',
      entityId: userId,
      after: { email, name, role, teamId: teamId ?? null, expiresAt: expiresAt.toISOString() },
      ip: actor.ip,
      at: now,
    });
    return { ok: true as const, userId, email, name, token, expiresAt, resent };
  });
}

export type InvitationStatus =
  | { status: 'valid'; user: { id: string; email: string; name: string; role: Role } }
  | { status: 'expired' }
  | { status: 'invalid' };

/** What an invitation link points at. Accepted, revoked or unknown tokens are all "invalid". */
export async function findInvitation(db: DbOrTx, token: string, now = new Date()): Promise<InvitationStatus> {
  if (!token || token.length > 128) return { status: 'invalid' };
  const [user] = await db
    .select({
      id: t.users.id,
      email: t.users.email,
      name: t.users.name,
      role: t.users.role,
      active: t.users.active,
      expiresAt: t.users.inviteExpiresAt,
    })
    .from(t.users)
    .where(eq(t.users.inviteTokenHash, hashToken(token)));
  if (!user || !user.active) return { status: 'invalid' };
  if (!user.expiresAt || user.expiresAt.getTime() <= now.getTime()) return { status: 'expired' };
  return { status: 'valid', user: { id: user.id, email: user.email, name: user.name, role: user.role } };
}

/** Sets the invited person's name and password; the link stops working. They sign in next. */
export async function acceptInvitation(
  db: Database,
  token: string,
  input: { name: string; password: string },
  { now = new Date(), ip = null }: { now?: Date; ip?: string | null } = {},
): Promise<{ ok: true; user: { id: string; email: string; role: Role } } | Failure> {
  const invitation = await findInvitation(db, token, now);
  if (invitation.status === 'expired') {
    return fail('expired', 'This invitation has expired. Ask an administrator to send a new one.');
  }
  if (invitation.status !== 'valid') return fail('invalid', 'This invitation link is not valid.');
  const name = nameSchema.safeParse(input.name);
  if (!name.success) return fail('invalid', 'Enter your full name.');
  const problem = passwordProblem(input.password, { email: invitation.user.email });
  if (problem) return fail('weak_password', problem);
  const { user } = invitation;
  await db.transaction(async (tx) => {
    await setStaffPassword(tx, user.id, input.password);
    await tx
      .update(t.users)
      .set({ name: name.data, emailVerified: true, inviteTokenHash: null, inviteExpiresAt: null })
      .where(eq(t.users.id, user.id));
    await audit(tx, {
      actorId: user.id,
      action: 'user.invite_accepted',
      entity: 'user',
      entityId: user.id,
      after: { email: user.email, role: user.role },
      ip,
      at: now,
    });
  });
  return { ok: true, user: { id: user.id, email: user.email, role: user.role } };
}

// ── Changes to an account ────────────────────────────────────────────────────────

type Target = { id: string; email: string; role: Role; active: boolean };

async function target(db: DbOrTx, userId: string): Promise<Target | undefined> {
  const [row] = await db
    .select({ id: t.users.id, email: t.users.email, role: t.users.role, active: t.users.active })
    .from(t.users)
    .where(eq(t.users.id, userId));
  return row;
}

/** True when `userId` is the only active Super Admin (who must not be demoted or deactivated). */
async function isLastSuperAdmin(db: DbOrTx, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ n: count() })
    .from(t.users)
    .where(and(eq(t.users.role, 'super_admin'), eq(t.users.active, true), ne(t.users.id, userId)));
  return Number(row?.n ?? 0) === 0;
}

export async function changeRole(
  db: Database,
  actor: Actor,
  userId: string,
  role: Role,
): Promise<{ ok: true; changed: boolean } | Failure> {
  if (!can(actor, 'users.manage')) return FORBIDDEN;
  if (!isRole(role)) return fail('invalid', 'Unknown role.');
  return db.transaction(async (tx) => {
    const user = await target(tx, userId);
    if (!user) return fail('not_found', 'No such user.');
    if (user.role === role) return { ok: true as const, changed: false };
    if (user.id === actor.id) return fail('self', 'You cannot change your own role.');
    if (user.role === 'super_admin' && user.active && (await isLastSuperAdmin(tx, user.id))) {
      return fail('last_admin', 'Keep at least one active Super Admin.');
    }
    await tx.update(t.users).set({ role }).where(eq(t.users.id, userId));
    await audit(tx, {
      actorId: actor.id,
      action: 'user.role_changed',
      entity: 'user',
      entityId: userId,
      before: { role: user.role },
      after: { role },
      ip: actor.ip,
    });
    return { ok: true as const, changed: true };
  });
}

/**
 * The users table's team select: the person belongs to this team only (null = no team). A project sales team's people
 * take its projects' new leads in turn (src/server/leads/routing.ts).
 */
export async function changeTeam(
  db: Database,
  actor: Actor,
  userId: string,
  teamId: string | null,
): Promise<{ ok: true; changed: boolean; team: string | null } | Failure> {
  if (!can(actor, 'users.manage')) return FORBIDDEN;
  return db.transaction(async (tx) => {
    const user = await target(tx, userId);
    if (!user) return fail('not_found', 'No such user.');
    let name: string | null = null;
    if (teamId) {
      const [team] = await tx.select({ name: t.teams.name }).from(t.teams).where(eq(t.teams.id, teamId));
      if (!team) return fail('invalid', 'That team does not exist.');
      name = team.name;
    }
    const current = await tx
      .select({ teamId: t.teamMembers.teamId })
      .from(t.teamMembers)
      .where(eq(t.teamMembers.userId, userId))
      .for('update');
    const before = current.map((c) => c.teamId).sort();
    const after = teamId ? [teamId] : [];
    if (before.join('|') === after.join('|')) return { ok: true as const, changed: false, team: name };
    await tx
      .delete(t.teamMembers)
      .where(and(eq(t.teamMembers.userId, userId), teamId ? ne(t.teamMembers.teamId, teamId) : undefined));
    if (teamId && !before.includes(teamId)) await addToTeam(tx, userId, teamId);
    await audit(tx, {
      actorId: actor.id,
      action: 'user.teams_changed',
      entity: 'user',
      entityId: userId,
      before: { teams: before },
      after: { teams: after },
      ip: actor.ip,
    });
    return { ok: true as const, changed: true, team: name };
  });
}

/** Blocks sign-in and ends every session at once (the next request is signed out). */
export async function deactivateUser(db: Database, actor: Actor, userId: string): Promise<{ ok: true } | Failure> {
  if (!can(actor, 'users.manage')) return FORBIDDEN;
  if (userId === actor.id) return fail('self', 'You cannot deactivate your own account.');
  return db.transaction(async (tx) => {
    const user = await target(tx, userId);
    if (!user) return fail('not_found', 'No such user.');
    if (!user.active) return { ok: true as const };
    if (user.role === 'super_admin' && (await isLastSuperAdmin(tx, user.id))) {
      return fail('last_admin', 'Keep at least one active Super Admin.');
    }
    await tx
      .update(t.users)
      .set({ active: false, inviteTokenHash: null, inviteExpiresAt: null })
      .where(eq(t.users.id, userId));
    await revokeSessions(tx, userId);
    await audit(tx, {
      actorId: actor.id,
      action: 'user.deactivated',
      entity: 'user',
      entityId: userId,
      before: { active: true },
      after: { active: false },
      ip: actor.ip,
    });
    return { ok: true as const };
  });
}

export async function reactivateUser(db: Database, actor: Actor, userId: string): Promise<{ ok: true } | Failure> {
  if (!can(actor, 'users.manage')) return FORBIDDEN;
  return db.transaction(async (tx) => {
    const user = await target(tx, userId);
    if (!user) return fail('not_found', 'No such user.');
    if (user.active) return { ok: true as const };
    await tx.update(t.users).set({ active: true }).where(eq(t.users.id, userId));
    await audit(tx, {
      actorId: actor.id,
      action: 'user.reactivated',
      entity: 'user',
      entityId: userId,
      before: { active: false },
      after: { active: true },
      ip: actor.ip,
    });
    return { ok: true as const };
  });
}

/**
 * Removes the user's authenticator and backup codes (lost phone) and signs them out. Their next sign-in needs only
 * the password; Super Admins and Sales Managers are then sent straight to enrolment again.
 */
export async function resetTwoFactor(db: Database, actor: Actor, userId: string): Promise<{ ok: true } | Failure> {
  if (!can(actor, 'users.manage')) return FORBIDDEN;
  return db.transaction(async (tx) => {
    const user = await target(tx, userId);
    if (!user) return fail('not_found', 'No such user.');
    await tx.delete(t.twoFactors).where(eq(t.twoFactors.userId, userId));
    await tx.update(t.users).set({ twoFactorEnabled: false }).where(eq(t.users.id, userId));
    await revokeSessions(tx, userId);
    await audit(tx, {
      actorId: actor.id,
      action: 'user.two_factor_reset',
      entity: 'user',
      entityId: userId,
      ip: actor.ip,
    });
    return { ok: true as const };
  });
}

/** The users table of CrmReports: every account with its state. */
export async function listStaff(db: DbOrTx) {
  const users = await db
    .select({
      id: t.users.id,
      name: t.users.name,
      email: t.users.email,
      role: t.users.role,
      active: t.users.active,
      twoFactorEnabled: t.users.twoFactorEnabled,
      lastActiveAt: t.users.lastActiveAt,
      invitePending: t.users.inviteTokenHash,
      inviteExpiresAt: t.users.inviteExpiresAt,
      createdAt: t.users.createdAt,
    })
    .from(t.users)
    .orderBy(asc(t.users.name));
  const ids = users.map((u) => u.id);
  const [accounts, members] = ids.length
    ? await Promise.all([
        db
          .select({ userId: t.accounts.userId })
          .from(t.accounts)
          .where(and(inArray(t.accounts.userId, ids), eq(t.accounts.providerId, 'credential'))),
        db
          .select({ userId: t.teamMembers.userId, teamId: t.teamMembers.teamId, name: t.teams.name })
          .from(t.teamMembers)
          .innerJoin(t.teams, eq(t.teams.id, t.teamMembers.teamId))
          .where(inArray(t.teamMembers.userId, ids)),
      ])
    : [[], []];
  const withPassword = new Set(accounts.map((a) => a.userId));
  return users.map(({ invitePending, ...u }) => ({
    ...u,
    hasPassword: withPassword.has(u.id),
    invitePending: !!invitePending,
    teams: members.filter((m) => m.userId === u.id).map((m) => ({ id: m.teamId, name: m.name })),
  }));
}
