// The CRM foundation against the test database (plan Phase 2 "Done when"): invitations and their expiry, sign-in
// with the per-account lockout, two-step login required for Super Admin and Sales Manager, password reset,
// deactivation, "View as", the role × endpoint matrix of the CRM API, notifications, audit immutability, create-admin
// and the production safety check. Rebuilds DATABASE_URL_TEST (drop, migrate, seed) before it starts.
//
// Better Auth runs here on the test connection with its own secret (createAuth), called the way the server actions
// call it; users are created by tests/support/crm-auth.ts, never seeded with a password.
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, asc, desc, eq, inArray, like } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAdmin } from '../../scripts/create-admin';
import { databaseProblems, staticProblems } from '../../scripts/check-production-safety';
import { connect, databaseUrl, dropEverything, runMigrations, type Connection } from '../../scripts/lib/db';
import { seed } from '../../scripts/seed';
import { audit } from '../../src/server/audit';
import { createAuth, type Auth } from '../../src/server/auth/auth';
import { sendInvitationEmail } from '../../src/server/auth/emails';
import { resolveCrmUser, type CrmUser, type Deps } from '../../src/server/auth/guards';
import { MAX_FAILED_SIGN_INS } from '../../src/server/auth/lockout';
import { listBody } from '../../src/lib/crm/lists';
import { peopleBody } from '../../src/lib/crm/people';
import { can, type Role } from '../../src/server/auth/permissions';
import { readLists } from '../../src/server/website/lists';
import { readPeople } from '../../src/server/website/people';
import * as staff from '../../src/server/auth/staff';
import { startViewAs, stopViewAs } from '../../src/server/auth/view-as';
import { CRM_ENDPOINTS } from '../../src/server/crm/api';
import { setListLater } from '../../src/server/projects/lists';
import { shortLink } from '../../src/server/lead-gen/screen';
import { intake } from '../../src/server/leads/intake';
import * as t from '../../src/server/db/schema';
import { listNotifications, markRead, notify, notifyRoles, unreadCount } from '../../src/server/notifications';
import {
  base32Decode,
  makeStaff,
  randomPassword,
  sessionCookie,
  testEmail,
  totp,
  type TestUser,
} from '../support/crm-auth';

const SECRET = randomBytes(32).toString('base64url');
const BASE = 'http://localhost:3000';

let conn: Connection;
let auth: Auth;
let deps: Deps;
let outbox: string;
let admin: TestUser;

beforeAll(async () => {
  conn = connect(databaseUrl('test'));
  await dropEverything(conn);
  await runMigrations(conn);
  await seed(conn);
  outbox = mkdtempSync(join(tmpdir(), 'gs-mail-'));
  process.env.MAIL_OUTBOX = outbox;
  delete process.env.RESEND_API_KEY;
  auth = createAuth(conn.db, { secret: SECRET, baseURL: BASE, nextCookies: false });
  deps = { db: conn.db, auth };
  admin = await makeStaff(conn.db, 'super_admin', { secret: SECRET });
});
afterAll(async () => {
  await conn?.close();
  if (outbox) rmSync(outbox, { recursive: true, force: true });
});

let ipCounter = 0;
/** A fresh client IP per request, so the per-IP limits only bite where a test wants them to. */
const freshIp = () => `10.9.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;
const actorOf = (u: TestUser) => ({ id: u.id, role: u.role, ip: '127.0.0.1' });

/** The cookies a response sets, as a Cookie header (the browser's next request). */
const cookiesOf = (res: Response, previous = '') => {
  const jar = new Map(previous ? previous.split('; ').map((c) => [c.split('=')[0]!, c] as const) : []);
  for (const c of res.headers.getSetCookie()) {
    const pair = c.split(';')[0]!;
    const [name, value] = [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)];
    if (value === '' || /max-age=0/i.test(c)) jar.delete(name);
    else jar.set(name, pair);
  }
  return [...jar.values()].join('; ');
};
const headersWith = (cookie = '', ip = freshIp()) => new Headers({ cookie, 'x-real-ip': ip });

/**
 * Sign-in as the server actions call it. Refusals from the app's hooks (lockout, rate limit, deactivated account)
 * are thrown as APIErrors rather than returned; they become responses here, like the HTTP router would make them.
 */
function signIn(email: string, password: string, ip = freshIp()): Promise<Response> {
  return auth.api
    .signInEmail({ body: { email, password }, headers: headersWith('', ip), asResponse: true })
    .catch((e: { statusCode?: number; message?: string; body?: unknown }) => {
      if (!e.statusCode) throw e;
      return Response.json({ ...(e.body as object), message: e.message }, { status: e.statusCode });
    });
}
async function verifyTotp(cookie: string, code: string) {
  return auth.api.verifyTOTP({ body: { code }, headers: headersWith(cookie), asResponse: true });
}
/** Password (and, when enrolled, TOTP) sign-in; returns the Cookie header of the signed-in browser. */
async function signedIn(u: TestUser): Promise<string> {
  const res = await signIn(u.email, u.password);
  expect(res.status).toBe(200);
  let cookie = cookiesOf(res);
  const body = (await res.json()) as { twoFactorRedirect?: boolean };
  if (body.twoFactorRedirect) {
    const res2 = await verifyTotp(cookie, totp(u.totpSecret!));
    expect(res2.status).toBe(200);
    cookie = cookiesOf(res2, cookie);
  }
  return cookie;
}
const resolve = (cookie: string) => resolveCrmUser(headersWith(cookie), deps);
async function userOf(cookie: string): Promise<CrmUser> {
  const r = await resolve(cookie);
  if (r.status !== 'ok') throw new Error(`expected a signed-in user, got ${r.status}`);
  return r.user;
}
const auditRows = (entityId: string, action?: string) =>
  conn.db
    .select()
    .from(t.auditEvents)
    .where(and(eq(t.auditEvents.entityId, entityId), action ? eq(t.auditEvents.action, action) : undefined))
    .orderBy(desc(t.auditEvents.id));

/** The emails written to the outbox for one recipient, newest last. */
function mailsTo(email: string): { subject: string; text: string }[] {
  return readdirSync(outbox)
    .sort()
    .map((f) => JSON.parse(readFileSync(join(outbox, f), 'utf8')) as { to: string; subject: string; text: string })
    .filter((m) => m.to === email);
}

async function mysqlError(query: Promise<unknown>): Promise<string> {
  try {
    await query;
  } catch (e) {
    const err = e as { code?: string; cause?: { code?: string } };
    return err.cause?.code ?? err.code ?? 'UNKNOWN';
  }
  return 'NO_ERROR';
}

describe('invitations', () => {
  it('invites by email, accepts with a password, then signs in', async () => {
    const email = testEmail('invited agent');
    const invite = await staff.inviteUser(conn.db, actorOf(admin), {
      email,
      name: 'Invited Agent',
      role: 'sales_agent',
      teamId: 'bole-sky',
    });
    if (!invite.ok) throw new Error(invite.message);
    expect(invite.resent).toBe(false);
    const [row] = await conn.db.select().from(t.users).where(eq(t.users.id, invite.userId));
    expect(row).toMatchObject({ role: 'sales_agent', active: true, invitedBy: admin.id });
    expect(row!.inviteTokenHash).toBe(staff.hashToken(invite.token)); // only the hash is stored
    expect(await conn.db.select().from(t.teamMembers).where(eq(t.teamMembers.userId, invite.userId))).toHaveLength(1);
    expect(await auditRows(invite.userId, 'user.invited')).toHaveLength(1);

    // The email carries the link with the token.
    await sendInvitationEmail(invite, 'sales_agent', 'Test Admin');
    const [mail] = mailsTo(email);
    expect(mail!.subject).toBe('Your invitation to the Galaxy Star CRM');
    expect(mail!.text).toContain(`/admin/invite/${invite.token}`);

    // Nobody can sign in before accepting: there is no password yet.
    expect((await signIn(email, 'whatever-password-1')).status).toBe(401);

    expect((await staff.findInvitation(conn.db, invite.token)).status).toBe('valid');
    const password = randomPassword();
    const accepted = await staff.acceptInvitation(conn.db, invite.token, { name: 'Invited Agent Two', password });
    expect(accepted.ok).toBe(true);
    expect((await staff.findInvitation(conn.db, invite.token)).status).toBe('invalid'); // used once
    expect((await staff.acceptInvitation(conn.db, invite.token, { name: 'X', password })).ok).toBe(false);
    expect(await auditRows(invite.userId, 'user.invite_accepted')).toHaveLength(1);

    const user = await userOf(await signedIn({ id: invite.userId, email, name: '', password, role: 'sales_agent' }));
    expect(user).toMatchObject({ id: invite.userId, role: 'sales_agent', readOnly: false, viewAs: null });
    expect(user.actor.name).toBe('Invited Agent Two');
  });

  it('expires after 72 hours, and a new invitation replaces the old link', async () => {
    const email = testEmail('late');
    const past = new Date(Date.now() - (staff.INVITE_TTL_HOURS + 1) * 3_600_000);
    const old = await staff.inviteUser(conn.db, actorOf(admin), { email, name: 'Late', role: 'viewer' }, past);
    if (!old.ok) throw new Error(old.message);
    expect((await staff.findInvitation(conn.db, old.token)).status).toBe('expired');
    const late = await staff.acceptInvitation(conn.db, old.token, { name: 'Late', password: randomPassword() });
    expect(late).toMatchObject({ ok: false, error: 'expired' });

    const again = await staff.inviteUser(conn.db, actorOf(admin), { email, name: 'Late', role: 'viewer' });
    if (!again.ok) throw new Error(again.message);
    expect(again.resent).toBe(true);
    expect((await staff.findInvitation(conn.db, old.token)).status).toBe('invalid');
    expect((await staff.findInvitation(conn.db, again.token)).status).toBe('valid');
    expect(await auditRows(again.userId, 'user.invite_resent')).toHaveLength(1);
  });

  it('is for Super Admins only, rejects weak passwords and existing accounts', async () => {
    const manager = await makeStaff(conn.db, 'sales_manager', { secret: SECRET });
    const refused = await staff.inviteUser(conn.db, actorOf(manager), {
      email: testEmail('x'),
      name: 'X',
      role: 'viewer',
    });
    expect(refused).toMatchObject({ ok: false, error: 'forbidden' });
    const viewing = { id: admin.id, role: 'super_admin' as Role, readOnly: true };
    expect(
      await staff.inviteUser(conn.db, viewing, { email: testEmail('y'), name: 'Y', role: 'viewer' }),
    ).toMatchObject({ ok: false, error: 'forbidden' });
    expect(
      await staff.inviteUser(conn.db, actorOf(admin), { email: manager.email, name: 'M', role: 'viewer' }),
    ).toMatchObject({ ok: false, error: 'exists' });

    const invite = await staff.inviteUser(conn.db, actorOf(admin), {
      email: testEmail('weak'),
      name: 'W',
      role: 'viewer',
    });
    if (!invite.ok) throw new Error(invite.message);
    for (const weak of ['short', 'password1234', 'aaaaaaaaaaaaaaaa']) {
      expect(await staff.acceptInvitation(conn.db, invite.token, { name: 'W', password: weak })).toMatchObject({
        ok: false,
        error: 'weak_password',
      });
    }
  });
});

describe('sign-in', () => {
  it('has no sign-up: accounts exist only through invitations or create-admin', async () => {
    const res = await auth.api
      .signUpEmail({
        body: { email: testEmail('self'), password: randomPassword(), name: 'Self' },
        headers: headersWith(),
        asResponse: true,
      })
      .catch((e: { statusCode?: number }) => new Response(null, { status: e.statusCode ?? 500 }));
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it(`locks the email for 15 minutes after ${MAX_FAILED_SIGN_INS} wrong passwords, with every failure audited`, async () => {
    const agent = await makeStaff(conn.db, 'sales_agent', { secret: SECRET });
    for (let i = 0; i < MAX_FAILED_SIGN_INS; i++) {
      const res = await signIn(agent.email, `wrong-password-${i}`);
      expect(res.status).toBe(401);
      expect(((await res.json()) as { message: string }).message).toMatch(/invalid email or password/i);
    }
    const locked = await signIn(agent.email, agent.password);
    expect(locked.status).toBe(429);
    expect(((await locked.json()) as { message: string }).message).toMatch(/Try again in 15 minutes/);
    expect(await auditRows(agent.id, 'auth.sign_in_failed')).toHaveLength(MAX_FAILED_SIGN_INS);
    expect(await auditRows(agent.id, 'auth.locked_out')).toHaveLength(1);

    // When the lock ends, the right password works again (and clears the counter). The app compares with its own
    // clock, so the lock is ended by that clock (Docker's MySQL clock can run seconds apart from the host's).
    await conn.db
      .update(t.rateLimits)
      .set({ resetAt: new Date(Date.now() - 1000) })
      .where(like(t.rateLimits.key, 'login-%'));
    expect((await signIn(agent.email, agent.password)).status).toBe(200);
  });

  it('locks unknown addresses the same way (no account enumeration) and limits attempts per IP', async () => {
    const ghost = testEmail('ghost');
    for (let i = 0; i < MAX_FAILED_SIGN_INS; i++) expect((await signIn(ghost, 'nope-nope-nope')).status).toBe(401);
    expect((await signIn(ghost, 'nope-nope-nope')).status).toBe(429);

    const ip = freshIp();
    let status = 0;
    for (let i = 0; i < 31; i++) status = (await signIn(testEmail(`ip${i}`), 'nope-nope-nope', ip)).status;
    expect(status).toBe(429);
  });
});

describe('two-step login', () => {
  it('sends a Sales Manager without an authenticator to enrolment, then requires a code at every sign-in', async () => {
    const manager = await makeStaff(conn.db, 'sales_manager', { enrol: false, secret: SECRET });
    let cookie = await signedIn(manager);
    const pending = await resolve(cookie);
    expect(pending.status).toBe('needs-2fa');
    const me = await CRM_ENDPOINTS['GET /api/crm/me']!(
      new Request(`${BASE}/api/crm/me`, { headers: { cookie } }),
      deps,
    );
    expect(me.status).toBe(403);
    expect(await me.json()).toMatchObject({ error: 'two_factor_required' });

    // Enrolment: password → secret + backup codes → the first code switches it on.
    const enabled = (await auth.api.enableTwoFactor({
      body: { password: manager.password },
      headers: headersWith(cookie),
    })) as { totpURI: string; backupCodes: string[] };
    expect(enabled.backupCodes).toHaveLength(10);
    const key = base32Decode(new URL(enabled.totpURI).searchParams.get('secret')!);
    expect((await verifyTotp(cookie, '000000')).status).toBe(401);
    const done = await verifyTotp(cookie, totp(key));
    expect(done.status).toBe(200);
    cookie = cookiesOf(done, cookie);
    expect((await userOf(cookie)).twoFactorEnabled).toBe(true);

    // Next sign-in: password, then a code (wrong code refused), or a backup code once.
    const first = await signIn(manager.email, manager.password);
    expect(await first.json()).toMatchObject({ twoFactorRedirect: true });
    const challenge = cookiesOf(first);
    expect(challenge).toMatch(/gs\.two_factor=/);
    expect(challenge).not.toMatch(/gs\.session_token=/);
    expect((await verifyTotp(challenge, totp(key, Date.now(), 5))).status).toBe(401);
    const ok = await verifyTotp(challenge, totp(key));
    expect(ok.status).toBe(200);
    expect((await userOf(cookiesOf(ok, challenge))).role).toBe('sales_manager');

    const second = cookiesOf(await signIn(manager.email, manager.password));
    const backup = await auth.api.verifyBackupCode({
      body: { code: enabled.backupCodes[0]! },
      headers: headersWith(second),
      asResponse: true,
    });
    expect(backup.status).toBe(200);
    const third = cookiesOf(await signIn(manager.email, manager.password));
    const reused = await auth.api.verifyBackupCode({
      body: { code: enabled.backupCodes[0]! },
      headers: headersWith(third),
      asResponse: true,
    });
    expect(reused.status).toBe(401);
  });

  it('lets other roles in without it, and an admin reset sends a Super Admin back to enrolment', async () => {
    const agent = await makeStaff(conn.db, 'sales_agent', { secret: SECRET });
    expect((await resolve(await signedIn(agent))).status).toBe('ok');

    const other = await makeStaff(conn.db, 'super_admin', { secret: SECRET });
    const cookie = await signedIn(other);
    expect((await resolve(cookie)).status).toBe('ok');
    expect(await staff.resetTwoFactor(conn.db, actorOf(admin), other.id)).toEqual({ ok: true });
    expect((await resolve(cookie)).status).toBe('signed-out'); // sessions revoked
    expect(await conn.db.select().from(t.twoFactors).where(eq(t.twoFactors.userId, other.id))).toHaveLength(0);
    expect((await resolve(await signedIn(other))).status).toBe('needs-2fa');
    expect(await auditRows(other.id, 'user.two_factor_reset')).toHaveLength(1);
  });
});

describe('password reset', () => {
  it('emails a one-time link, changes the password and signs out every other session', async () => {
    const agent = await makeStaff(conn.db, 'sales_agent', { secret: SECRET });
    const before = await signedIn(agent);
    const sent = await auth.api.requestPasswordReset({ body: { email: agent.email }, headers: headersWith() });
    expect(sent.status).toBe(true);
    const mail = mailsTo(agent.email).at(-1)!;
    expect(mail.subject).toBe('Reset your Galaxy Star CRM password');
    const token = decodeURIComponent(/\/admin\/reset\?token=([^\s]+)/.exec(mail.text)![1]!);

    const password = randomPassword();
    await auth.api.resetPassword({ body: { newPassword: password, token }, headers: headersWith() });
    expect((await resolve(before)).status).toBe('signed-out');
    expect((await signIn(agent.email, agent.password)).status).toBe(401);
    expect((await signIn(agent.email, password)).status).toBe(200);
    expect(await auditRows(agent.id, 'user.password_reset')).toHaveLength(1);
    await expect(
      auth.api.resetPassword({ body: { newPassword: randomPassword(), token }, headers: headersWith() }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('answers the same for unknown and deactivated accounts, without sending anything', async () => {
    const unknown = testEmail('nobody');
    expect((await auth.api.requestPasswordReset({ body: { email: unknown }, headers: headersWith() })).status).toBe(
      true,
    );
    expect(mailsTo(unknown)).toHaveLength(0);
    const gone = await makeStaff(conn.db, 'viewer', { secret: SECRET });
    await staff.deactivateUser(conn.db, actorOf(admin), gone.id);
    expect((await auth.api.requestPasswordReset({ body: { email: gone.email }, headers: headersWith() })).status).toBe(
      true,
    );
    expect(mailsTo(gone.email)).toHaveLength(0);
  });
});

describe('account changes', () => {
  it('signs a deactivated user out at once and refuses their sign-in with the generic message', async () => {
    const agent = await makeStaff(conn.db, 'sales_agent', { secret: SECRET });
    const cookie = await signedIn(agent);
    expect((await resolve(cookie)).status).toBe('ok');
    expect(await staff.deactivateUser(conn.db, actorOf(admin), agent.id)).toEqual({ ok: true });
    expect((await resolve(cookie)).status).toBe('signed-out');
    const res = await signIn(agent.email, agent.password);
    expect(res.status).toBe(401);
    expect(((await res.json()) as { message: string }).message).toBe('Email or password is incorrect.');
    expect(await auditRows(agent.id, 'user.deactivated')).toHaveLength(1);

    expect(await staff.reactivateUser(conn.db, actorOf(admin), agent.id)).toEqual({ ok: true });
    expect((await signIn(agent.email, agent.password)).status).toBe(200);
  });

  it('audits role changes and keeps at least one active Super Admin', async () => {
    const viewer = await makeStaff(conn.db, 'viewer', { secret: SECRET });
    expect(await staff.changeRole(conn.db, actorOf(admin), viewer.id, 'sales_agent')).toEqual({
      ok: true,
      changed: true,
    });
    const [row] = await auditRows(viewer.id, 'user.role_changed');
    expect(row).toMatchObject({ userId: admin.id, before: { role: 'viewer' }, after: { role: 'sales_agent' } });
    expect(await staff.changeRole(conn.db, actorOf(admin), admin.id, 'viewer')).toMatchObject({ error: 'self' });
    expect(await staff.deactivateUser(conn.db, actorOf(admin), admin.id)).toMatchObject({ error: 'self' });

    // With every other Super Admin inactive, the last one can't be demoted or deactivated.
    const others = await conn.db
      .select({ id: t.users.id })
      .from(t.users)
      .where(and(eq(t.users.role, 'super_admin'), eq(t.users.active, true)));
    const otherIds = others.map((o) => o.id).filter((id) => id !== admin.id);
    const second = await makeStaff(conn.db, 'super_admin', { secret: SECRET });
    if (otherIds.length) await conn.db.update(t.users).set({ active: false }).where(inArray(t.users.id, otherIds));
    try {
      expect(await staff.deactivateUser(conn.db, actorOf(second), admin.id)).toEqual({ ok: true });
      expect(await staff.changeRole(conn.db, actorOf(admin), second.id, 'viewer')).toMatchObject({ ok: false });
      expect(await staff.deactivateUser(conn.db, actorOf(admin), second.id)).toMatchObject({ ok: false });
    } finally {
      await conn.db
        .update(t.users)
        .set({ active: true })
        .where(inArray(t.users.id, [...otherIds, admin.id]));
    }
  });
});

describe('the role × endpoint matrix', () => {
  // Literal expectations: the status each role gets from each CRM endpoint.
  const ALL: Role[] = ['super_admin', 'sales_manager', 'sales_agent', 'marketing', 'content_editor', 'viewer'];
  const statuses = (f: (r: Role) => number) => Object.fromEntries(ALL.map((r) => [r, f(r)])) as Record<Role, number>;
  const ONLY_ADMIN = statuses((r) => (r === 'super_admin' ? 200 : 403));
  const EVERYONE = statuses(() => 200);
  /** Leads & customer profiles (f e f o n v): every role but Content Editor. */
  const LEADS_VIEW = statuses((r) => (r === 'content_editor' ? 403 : 200));
  /** "Full" on leads and the pipeline: Super Admin and Sales Manager (assign, merge, routing). */
  const MANAGERS = statuses((r) => (r === 'super_admin' || r === 'sales_manager' ? 200 : 403));
  /** Reports & exports (f e f o n v). */
  const EXPORT = LEADS_VIEW;
  /** Create & edit or own records on leads: a new lead (201). */
  const CREATE = statuses((r) =>
    ['super_admin', 'sales_manager', 'sales_agent', 'marketing'].includes(r) ? 201 : 403,
  );
  /** Properties & projects "Full" or "Create & edit": Super Admin, Sales Manager, Content Editor. */
  const CATALOGUE_EDIT = statuses((r) => (['super_admin', 'sales_manager', 'content_editor'].includes(r) ? 200 : 403));
  const CATALOGUE_CREATE = statuses((r) =>
    ['super_admin', 'sales_manager', 'content_editor'].includes(r) ? 201 : 403,
  );
  /** Campaigns & sources (f f v n n v). */
  const CAMPAIGNS_EDIT = statuses((r) => (r === 'super_admin' || r === 'marketing' ? 200 : 403));
  const CAMPAIGNS_CREATE = statuses((r) => (r === 'super_admin' || r === 'marketing' ? 201 : 403));
  const CAMPAIGNS_VIEW = statuses((r) => (['sales_agent', 'content_editor'].includes(r) ? 403 : 200));
  /** Website content & media (f e v n e v): Super Admin, Marketing and Content Editor edit. */
  const CONTENT_EDIT = statuses((r) => (['super_admin', 'marketing', 'content_editor'].includes(r) ? 200 : 403));
  const CONTENT_CREATE = statuses((r) => (['super_admin', 'marketing', 'content_editor'].includes(r) ? 201 : 403));
  /** Menu, about & careers: Website content & media create & edit (f e v n e v). */
  const COMPANY_EDIT = statuses((r) => (['super_admin', 'marketing', 'content_editor'].includes(r) ? 200 : 403));
  const COMPANY_CREATE = statuses((r) => (['super_admin', 'marketing', 'content_editor'].includes(r) ? 201 : 403));
  const EXPECTED: Record<string, Record<Role, number>> = {
    'GET /api/crm/me': EVERYONE,
    'GET /api/crm/notifications': EVERYONE,
    'POST /api/crm/notifications/read': EVERYONE,
    'GET /api/crm/users': ONLY_ADMIN,
    'GET /api/crm/audit': ONLY_ADMIN,
    // The Leads inbox. `[id]` is a website lead nobody owns: a Sales Agent ("Own records") is refused by the record
    // check; Marketing views leads but only views the pipeline.
    'GET /api/crm/leads': LEADS_VIEW,
    'POST /api/crm/leads': CREATE,
    'GET /api/crm/leads/export': EXPORT,
    'GET /api/crm/leads/[id]': { ...LEADS_VIEW, sales_agent: 403 },
    'POST /api/crm/leads/[id]/assign': MANAGERS,
    'POST /api/crm/leads/[id]/contact': MANAGERS,
    'POST /api/crm/leads/[id]/qualify': MANAGERS,
    'POST /api/crm/leads/[id]/notes': MANAGERS,
    'POST /api/crm/leads/[id]/merge': MANAGERS,
    'POST /api/crm/routing': MANAGERS,
    // The customer profile: the pipeline's edits (Sales Agent: own leads only, so refused on this one), reopen for
    // Sales Manager and above (an agent is refused even on their own lead).
    'POST /api/crm/leads/[id]/stage': MANAGERS,
    'POST /api/crm/leads/[id]/lost': MANAGERS,
    'POST /api/crm/leads/[id]/reopen': MANAGERS,
    'POST /api/crm/leads/[id]/activities': MANAGERS,
    'POST /api/crm/leads/[id]/tasks': MANAGERS,
    'POST /api/crm/leads/[id]/tasks/[taskId]': MANAGERS,
    'POST /api/crm/leads/[id]/priority': MANAGERS,
    // The Pipeline: moving a card is a pipeline edit (an agent's refusal comes from the record: the lead isn't theirs);
    // bulk assign and advance are Sales Manager and above; "Export selected" is an export (agents get their own rows).
    'POST /api/crm/pipeline/move': MANAGERS,
    'POST /api/crm/pipeline/assign': MANAGERS,
    'POST /api/crm/pipeline/advance': MANAGERS,
    'GET /api/crm/pipeline/export': EXPORT,
    // Reports, roles & audit: a report's CSV is an export (an agent's own records); the audit CSV and the users table
    // are Super Admin only ("Users, roles & settings"; an invitation is 201).
    'GET /api/crm/reports/[report]/csv': EXPORT,
    'GET /api/crm/audit/export': ONLY_ADMIN,
    'POST /api/crm/users': statuses((r) => (r === 'super_admin' ? 201 : 403)),
    'POST /api/crm/users/[id]/invite': ONLY_ADMIN,
    'POST /api/crm/users/[id]/role': ONLY_ADMIN,
    'POST /api/crm/users/[id]/team': ONLY_ADMIN,
    'POST /api/crm/users/[id]/deactivate': ONLY_ADMIN,
    'POST /api/crm/users/[id]/reactivate': ONLY_ADMIN,
    'POST /api/crm/users/[id]/two-factor/reset': ONLY_ADMIN,
    // Follow-ups & visits: Site visits (f v f o n v). A new visit is 201 (a Sales Agent books on their own leads only:
    // the record refuses this lead); the visit is another sales person's, so an agent's refusal is the record's.
    'POST /api/crm/visits': statuses((r) => (r === 'super_admin' || r === 'sales_manager' ? 201 : 403)),
    'POST /api/crm/visits/[id]/status': MANAGERS,
    'POST /api/crm/visits/[id]/reschedule': MANAGERS,
    'POST /api/crm/visits/[id]/reminder': MANAGERS,
    // Units & reservations: a status change is `units.status` (Reservations f v f o n v): a Sales Agent may on their own
    // leads and reservations (refused by the record: these are another sales person's); confirming an expiry and
    // unselling are Sales Manager and above. Content Editors never change a status. The "On website" switch and new
    // units are the catalogue's (Properties & projects f v e v e v): Content Editors may.
    'POST /api/crm/inventory/units': statuses((r) =>
      ['super_admin', 'sales_manager', 'content_editor'].includes(r) ? 201 : 403,
    ),
    'POST /api/crm/inventory/units/preview': statuses((r) =>
      ['super_admin', 'sales_manager', 'content_editor'].includes(r) ? 200 : 403,
    ),
    'POST /api/crm/inventory/units/[unit]/reserve': statuses((r) =>
      r === 'super_admin' || r === 'sales_manager' ? 201 : 403,
    ),
    'POST /api/crm/inventory/units/[unit]/extend': MANAGERS,
    'POST /api/crm/inventory/units/[unit]/release': MANAGERS,
    'POST /api/crm/inventory/units/[unit]/expire': MANAGERS,
    'POST /api/crm/inventory/units/[unit]/sell': MANAGERS,
    'POST /api/crm/inventory/units/[unit]/unsell': MANAGERS,
    'POST /api/crm/inventory/units/[unit]/website': statuses((r) =>
      ['super_admin', 'sales_manager', 'content_editor'].includes(r) ? 200 : 403,
    ),
    // Website listings: Properties & projects (f v e v e v). Super Admin, Sales Manager and Content Editor create (201),
    // edit, publish, feature, upload photos (201) and change floor plans; Marketing, Sales Agents and Viewers view.
    'POST /api/crm/listings': CATALOGUE_CREATE,
    'POST /api/crm/listings/standalone': CATALOGUE_CREATE,
    'POST /api/crm/listings/[id]': CATALOGUE_EDIT,
    'POST /api/crm/listings/[id]/publish': CATALOGUE_EDIT,
    'POST /api/crm/listings/[id]/feature': CATALOGUE_EDIT,
    'POST /api/crm/listings/[id]/photos': CATALOGUE_CREATE,
    'POST /api/crm/listings/[id]/plans': CATALOGUE_EDIT,
    'POST /api/crm/listings/[id]/plans/file': CATALOGUE_EDIT,
    // "Add floor plan" answers 201 (the same roles as the edits).
    'POST /api/crm/listings/[id]/plans/add': CATALOGUE_CREATE,
    // Removing a plan answers 201 like adding one (the same roles as the edits).
    'POST /api/crm/listings/[id]/plans/remove': statuses((r) =>
      ['super_admin', 'sales_manager', 'content_editor'].includes(r) ? 201 : 403,
    ),
    'POST /api/crm/listings/[id]/delete': ONLY_ADMIN,
    // Projects: Properties & projects (f v e v e v) for the project, its photos, unit types and site updates; the
    // launch list's CSV is an export (an agent's own sign-ups; a Content Editor has no lead access); a message to a
    // whole list is Leads create & edit on every lead (an agent's "Own records" refusal comes from the scope).
    'POST /api/crm/projects': CATALOGUE_CREATE,
    'POST /api/crm/projects/[id]': CATALOGUE_EDIT,
    'POST /api/crm/projects/[id]/delete': ONLY_ADMIN,
    'POST /api/crm/projects/[id]/photos': CATALOGUE_CREATE,
    'POST /api/crm/projects/[id]/unit-types': CATALOGUE_CREATE,
    'POST /api/crm/projects/[id]/updates': CATALOGUE_CREATE,
    'GET /api/crm/projects/[id]/list/csv': EXPORT,
    'POST /api/crm/projects/[id]/message': statuses((r) =>
      ['super_admin', 'sales_manager', 'marketing'].includes(r) ? 200 : 403,
    ),
    // Lead capture & campaigns: Campaigns & sources (f f v n n v). Super Admin and Marketing switch forms, create (201)
    // and edit campaigns, spend and tracked links; Sales Manager and Viewer see the QR codes; Sales Agents and Content
    // Editors have no access.
    'POST /api/crm/lead-capture/forms/[key]': CAMPAIGNS_EDIT,
    'POST /api/crm/campaigns': CAMPAIGNS_CREATE,
    'POST /api/crm/campaigns/[id]': CAMPAIGNS_EDIT,
    'POST /api/crm/campaigns/[id]/spend': CAMPAIGNS_EDIT,
    'POST /api/crm/links': CAMPAIGNS_CREATE,
    'POST /api/crm/links/[id]': CAMPAIGNS_EDIT,
    'GET /api/crm/links/[id]/qr': CAMPAIGNS_VIEW,
    'GET /api/crm/qr': CAMPAIGNS_VIEW,
    // Home & pages: Website content & media. An empty publish answers 200 (nothing to publish); a photo upload 201.
    'POST /api/crm/website/home': CONTENT_EDIT,
    'POST /api/crm/website/photos': CONTENT_CREATE,
    'POST /api/crm/website/contact': CONTENT_EDIT,
    'POST /api/crm/website/copy': CONTENT_EDIT,
    'POST /api/crm/website/layout': CONTENT_EDIT,
    'POST /api/crm/website/lists': CONTENT_EDIT,
    'POST /api/crm/website/media': CONTENT_EDIT,
    'POST /api/crm/currencies': CATALOGUE_EDIT,
    'POST /api/crm/sites': CATALOGUE_EDIT,
    'POST /api/crm/website/people': CONTENT_EDIT,
    'POST /api/crm/website/links-check': CONTENT_EDIT,
    'POST /api/crm/website/social': CONTENT_EDIT,
    // Menu, about & careers: "Publish changes" (an empty body publishes nothing) and an application's stage.
    'POST /api/crm/company/publish': COMPANY_EDIT,
    'POST /api/crm/company/applications/[id]/stage': COMPANY_EDIT,
    'POST /api/crm/company/menu/[id]/photo': COMPANY_CREATE,
    // Insights & newsroom: Website content & media (f e v n e v). Super Admin, Marketing and Content Editor create
    // articles (201), save them, upload photos (201) and export the subscribers; the others are refused.
    'POST /api/crm/articles': statuses((r) => (['super_admin', 'marketing', 'content_editor'].includes(r) ? 201 : 403)),
    'POST /api/crm/articles/[id]': COMPANY_EDIT,
    'POST /api/crm/articles/[id]/photos': statuses((r) =>
      ['super_admin', 'marketing', 'content_editor'].includes(r) ? 201 : 403,
    ),
    'GET /api/crm/subscribers/csv': COMPANY_EDIT,
    'POST /api/crm/brief': COMPANY_EDIT,
  };
  /** Endpoints whose Sales Agent refusal comes from the record ("not your lead"), not from the module permission. */
  const RECORD_LEVEL = new Set([
    'GET /api/crm/leads/[id]',
    'POST /api/crm/leads/[id]/contact',
    'POST /api/crm/leads/[id]/qualify',
    'POST /api/crm/leads/[id]/notes',
    'POST /api/crm/leads/[id]/stage',
    'POST /api/crm/leads/[id]/lost',
    'POST /api/crm/leads/[id]/activities',
    'POST /api/crm/leads/[id]/tasks',
    'POST /api/crm/leads/[id]/tasks/[taskId]',
    'POST /api/crm/leads/[id]/priority',
    'POST /api/crm/pipeline/move',
    'POST /api/crm/visits',
    'POST /api/crm/visits/[id]/status',
    'POST /api/crm/visits/[id]/reschedule',
    'POST /api/crm/visits/[id]/reminder',
    'POST /api/crm/inventory/units/[unit]/reserve',
    'POST /api/crm/inventory/units/[unit]/extend',
    'POST /api/crm/inventory/units/[unit]/release',
    'POST /api/crm/inventory/units/[unit]/sell',
    'POST /api/crm/projects/[id]/message',
  ]);
  const cookies = new Map<Role, string>();
  let phoneCounter = 0;
  const phone = () => `0913 ${String(600_000 + ++phoneCounter).padStart(6, '0')}`;
  /** A website enquiry nobody owns (the brief form leaves it unassigned). */
  const websiteLead = async (tel = phone()) => {
    const res = await intake(
      conn.db,
      { form: 'brief', locale: 'en', page: '/properties', fields: { name: 'Matrix Lead', phone: tel } },
      { ip: freshIp(), siteHosts: [] },
    );
    return (res.body as { reference: string }).reference;
  };
  let leadId = '';
  let taskId = 0;
  let visitId = '';
  let visitDay = 20;
  const futureDay = (days: number) =>
    new Date(Date.now() + days * 86_400_000 + 3 * 3_600_000).toISOString().slice(0, 10);
  let salesPersonId = '';
  /** The users table's targets: an active account, and an invitation not yet accepted ("Resend invite"). */
  let staffId = '';
  let pendingId = '';
  let inviteCounter = 0;
  /** Units & reservations: a unit of its own for each request (Bole Sky, 3 bed), in the state the action needs. */
  let unitTypeId = 0;
  let unitCounter = 0;
  /** Website listings: a JPEG for the photo upload, GS-P-0310's first plan and its rooms. */
  let photoBytes = new Uint8Array();
  let planKey = '';
  let planRooms: { name: string; areaM2: number }[] = [];
  let mediaRoot = '';
  const mediaBefore = process.env.MEDIA_ROOT;
  afterAll(() => {
    setListLater();
    if (mediaBefore === undefined) delete process.env.MEDIA_ROOT;
    else process.env.MEDIA_ROOT = mediaBefore;
    if (mediaRoot) rmSync(mediaRoot, { recursive: true, force: true });
  });
  const fixtureUnit = async (state: 'available' | 'reserved' | 'expired' | 'sold') => {
    const id = randomUUID();
    await conn.db.insert(t.units).values({
      id,
      projectId: 'bole',
      unitTypeId,
      code: `MX-${++unitCounter}-${id.slice(0, 4)}`,
      priceEtb: 20_000_000,
      status: state === 'expired' ? 'reserved' : state,
    });
    if (state === 'reserved' || state === 'expired') {
      const past = state === 'expired';
      await conn.db.insert(t.reservations).values({
        id: `RS-M${++unitCounter}`.slice(0, 16),
        unitId: id,
        leadId: await websiteLead(),
        agentId: salesPersonId,
        startsAt: new Date(Date.now() - (past ? 10 : 1) * 86_400_000),
        expiresAt: new Date(Date.now() + (past ? -1 : 6) * 86_400_000),
      });
    }
    return id;
  };
  /** Each endpoint's request, with a valid body, so an allowed role gets its success status. */
  const request = async (endpoint: string, cookie?: string, extra: Record<string, string> = {}) => {
    const [method, path] = endpoint.split(' ') as [string, string];
    let id = leadId;
    let body: unknown = undefined;
    if (endpoint === 'POST /api/crm/notifications/read') body = { all: true };
    if (endpoint === 'POST /api/crm/leads') body = { name: 'Matrix Walk-in', phone: phone(), heard: 'walk_in' };
    // "+ New project" opens an untouched empty draft again (200): the earlier roles' drafts are named, so each role
    // that may create makes its own (201).
    if (endpoint === 'POST /api/crm/projects') {
      await conn.db
        .update(t.projects)
        .set({ name: `Matrix project ${++unitCounter}` })
        .where(like(t.projects.id, 'new-project%'));
    }
    if (endpoint.endsWith('/assign')) body = { owner: '' };
    if (endpoint.endsWith('/notes')) body = { next: 'Call back today 16:00' };
    if (endpoint.endsWith('/merge')) {
      // A fresh pair of duplicates each time (a merge can't be repeated).
      const tel = phone();
      const older = await websiteLead(tel);
      id = await websiteLead(tel);
      body = { with: older };
    }
    if (endpoint === 'POST /api/crm/routing') body = { key: 'ack', enabled: true };
    if (endpoint.endsWith('/stage')) body = { stage: 'contacted' };
    if (endpoint.endsWith('/lost') || endpoint.endsWith('/reopen')) {
      // A fresh lead each time (a lead is lost, or reopened, once).
      id = await websiteLead();
      if (endpoint.endsWith('/lost')) body = { reason: 'other' };
      else await conn.db.update(t.leads).set({ stage: 'lost', lostReason: 'other' }).where(eq(t.leads.id, id));
    }
    if (endpoint.endsWith('/activities')) body = { kind: 'note', text: 'Matrix note' };
    if (endpoint === 'POST /api/crm/leads/[id]/tasks') {
      body = { kind: 'call', date: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10), time: '10:00' };
    }
    if (endpoint.endsWith('/[taskId]')) body = { action: 'done' };
    if (endpoint.endsWith('/priority')) body = { priority: 'high' };
    let query = '';
    if (endpoint === 'POST /api/crm/pipeline/move') body = { id, stage: 'contacted' };
    if (endpoint === 'POST /api/crm/pipeline/assign') body = { ids: [id], owner: `u:${salesPersonId}` };
    // A fresh lead each time (it moves one stage on).
    if (endpoint === 'POST /api/crm/pipeline/advance') body = { ids: [await websiteLead()] };
    if (endpoint === 'GET /api/crm/pipeline/export') query = `?ids=${id}`;
    if (endpoint === 'POST /api/crm/users') {
      body = { email: `matrix.invite.${++inviteCounter}@example.test`, name: 'Matrix Invite', role: 'viewer' };
    }
    if (endpoint.startsWith('POST /api/crm/users/[id]/')) id = endpoint.endsWith('/invite') ? pendingId : staffId;
    if (endpoint.endsWith('/role')) body = { role: 'viewer' };
    if (endpoint === 'GET /api/crm/reports/[report]/csv') query = '?period=ytd';
    if (endpoint === 'POST /api/crm/visits') {
      // Each booking on a day of its own, so they never overlap for the sales person.
      body = {
        lead: id,
        property: 'p:bole',
        type: 'on_site',
        date: futureDay(++visitDay),
        time: '10:00',
        minutes: 60,
        agent: `u:${salesPersonId}`,
      };
    }
    if (endpoint.startsWith('POST /api/crm/visits/[id]/')) id = visitId;
    if (endpoint.endsWith('/status')) body = { status: 'confirmed' };
    if (endpoint.endsWith('/reschedule')) body = { date: futureDay(5), time: '11:00', minutes: 60 };
    let unit = '';
    if (endpoint.startsWith('POST /api/crm/inventory/units/[unit]/')) {
      const action = endpoint.split('/').at(-1)!;
      unit = await fixtureUnit(
        action === 'reserve' || action === 'website'
          ? 'available'
          : action === 'expire'
            ? 'expired'
            : action === 'unsell'
              ? 'sold'
              : 'reserved',
      );
      if (action === 'reserve') {
        body = {
          lead: await websiteLead(),
          startsOn: futureDay(0),
          expiresOn: futureDay(7),
          agent: `u:${salesPersonId}`,
        };
      }
      if (action === 'unsell') body = { reason: 'Matrix correction' };
      if (action === 'website') body = { live: false };
    }
    if (endpoint === 'POST /api/crm/inventory/units' || endpoint === 'POST /api/crm/inventory/units/preview') {
      body = {
        mode: 'csv',
        csv: `project,code,unit_type\nbole,MX-NEW-${++unitCounter}-${randomUUID().slice(0, 4)},3 bed`,
      };
    }
    // Website listings: a draft for a fresh unit; GS-P-0310 (a CMC townhouse: its own floors' plans) for the rest.
    let form: FormData | null = null;
    if (endpoint === 'POST /api/crm/listings') body = { unit: await fixtureUnit('available') };
    // A stand-alone home: each one is a new home with its own project.
    if (endpoint === 'POST /api/crm/listings/standalone') {
      body = {
        name: 'Matrix villa',
        category: 'villa',
        site: 'ayat',
        bedrooms: 4,
        bathrooms: 3,
        m2: 320,
        price: 45,
        ready: true,
      };
    }
    if (endpoint.startsWith('POST /api/crm/listings/[id]')) {
      id = 'GS-P-0310';
      if (endpoint.endsWith('[id]')) body = { desc: `Three-level townhouse with a private garden (${++unitCounter}).` };
      if (endpoint.endsWith('/publish')) body = { published: true };
      if (endpoint.endsWith('/feature')) body = { featured: false };
      if (endpoint.endsWith('/photos')) {
        form = new FormData();
        form.append('file', new Blob([photoBytes], { type: 'image/jpeg' }), 'matrix.jpg');
      }
      if (endpoint.endsWith('/plans')) body = { plan: planKey, rooms: planRooms };
      // A home whose unit type has no floor plan yet: a fresh stand-alone villa each time (a plan is added once).
      if (endpoint.endsWith('/plans/add')) {
        const made = await CRM_ENDPOINTS['POST /api/crm/listings/standalone']!(
          await request('POST /api/crm/listings/standalone', cookies.get('super_admin')),
          deps,
        );
        id = ((await made.json()) as { id: string }).id;
        body = { layout: 'vg' };
      }
      // A plan to remove / a listing to delete: fresh each time (each is done once).
      if (endpoint.endsWith('/plans/remove')) {
        const addReq = await request('POST /api/crm/listings/[id]/plans/add', cookies.get('super_admin'));
        await CRM_ENDPOINTS['POST /api/crm/listings/[id]/plans/add']!(addReq, deps);
        id = /GS-P-\d+/.exec(new URL(addReq.url).pathname)![0];
        const [u] = await conn.db
          .select({ type: t.units.unitTypeId })
          .from(t.listings)
          .innerJoin(t.units, eq(t.units.id, t.listings.unitId))
          .where(eq(t.listings.id, id));
        body = { plan: `${u!.type}:0` };
      }
      if (endpoint.endsWith('/delete')) {
        const made = await CRM_ENDPOINTS['POST /api/crm/listings']!(
          await request('POST /api/crm/listings', cookies.get('super_admin')),
          deps,
        );
        id = ((await made.json()) as { id: string }).id;
      }
      if (endpoint.endsWith('/plans/file')) {
        form = new FormData();
        form.append('plan', planKey);
        form.append('file', new Blob(['%PDF-1.7\n1 0 obj\n'], { type: 'application/pdf' }), 'plan.pdf');
      }
    }
    // Projects: CMC Townhomes for the edits, Summit Park (its launch list) for the CSV and the message.
    if (endpoint.startsWith('POST /api/crm/projects/[id]') || endpoint.startsWith('GET /api/crm/projects/[id]')) {
      id = endpoint.endsWith('/message') || endpoint.endsWith('/csv') ? 'summit' : 'cmctown';
      if (endpoint.endsWith('[id]')) body = { tag: `Three-level townhouses (${++unitCounter})` };
      // A fresh draft each time (a project is deleted once).
      if (endpoint.endsWith('/delete')) {
        id = `matrix-draft-${++unitCounter}`;
        await conn.db.insert(t.projects).values({
          id,
          slug: id,
          name: `Matrix draft ${unitCounter}`,
          area: '',
          type: 'apartments',
          status: 'coming_soon',
          progressPercent: 0,
          floors: 1,
          floorsStructurallyComplete: 0,
          published: false,
          sortOrder: 900 + unitCounter,
        });
      }
      if (endpoint.endsWith('/unit-types'))
        body = { label: `Matrix type ${++unitCounter}`, category: 'townhouse', bedrooms: 3, m2: 200, price: 27 };
      if (endpoint.endsWith('/updates')) body = { text: `Matrix update ${++unitCounter}`, notify: false };
      if (endpoint.endsWith('/message')) body = { subject: `Matrix message ${++unitCounter}`, text: 'Launch news.' };
      if (endpoint.endsWith('/photos')) {
        form = new FormData();
        form.append('file', new Blob([photoBytes], { type: 'image/jpeg' }), 'project.jpg');
      }
    }
    // Lead capture & campaigns: the seed's campaign 1 (Sky Living) and link 1 (tiktok-bio); a form switched on (never
    // off: the other tests submit forms).
    if (endpoint === 'POST /api/crm/lead-capture/forms/[key]') body = { enabled: true };
    if (endpoint === 'POST /api/crm/campaigns') body = { name: `Matrix campaign ${++unitCounter}` };
    if (endpoint.startsWith('POST /api/crm/campaigns/[id]') || endpoint.includes('/api/crm/links/[id]')) id = '1';
    if (endpoint === 'POST /api/crm/campaigns/[id]') body = { channelLabel: `Matrix ${++unitCounter}` };
    if (endpoint === 'POST /api/crm/campaigns/[id]/spend') body = { month: '2026-10', amount: ++unitCounter };
    if (endpoint === 'POST /api/crm/links') {
      body = { page: '/properties', source: 'instagram', medium: 'bio_link', placement: `Matrix ${++unitCounter}` };
    }
    if (endpoint === 'POST /api/crm/links/[id]') body = { placement: 'TikTok bio' };
    if (endpoint === 'GET /api/crm/qr') query = `?text=${encodeURIComponent(shortLink('tiktok-bio'))}`;
    // Home & pages: the contact details (the placeholders), a Home photo with its alt text.
    // (The links check crawls an address that refuses at once, not the dev server on BASE.)
    if (endpoint === 'POST /api/crm/website/links-check') process.env.LINKS_CHECK_ORIGIN = 'http://127.0.0.1:9';
    // "Page text": a wording equal to what is published (nothing: the design's own text) changes nothing.
    if (endpoint === 'POST /api/crm/website/copy') body = { changes: [{ text: 'Matrix text', en: '' }] };
    // The page editor: a part shown that is shown already changes nothing.
    if (endpoint === 'POST /api/crm/website/layout') body = { page: 'diaspora', hidden: { faq: false } };
    // A card group as it is changes nothing.
    if (endpoint === 'POST /api/crm/website/lists') {
      body = listBody('about.process', (await readLists(conn.db))['about.process']);
    }
    // The people of Leadership: the list as it is changes nothing.
    if (endpoint === 'POST /api/crm/website/people') body = peopleBody(await readPeople(conn.db));
    // Currencies & rates: the same rate for today again changes nothing.
    if (endpoint === 'POST /api/crm/currencies') body = { rates: { USD: 164 } };
    // Sites & locations: a site as it is again changes nothing.
    if (endpoint === 'POST /api/crm/sites') body = { id: 'bole', name: 'Bole', lat: 8.98672, lng: 38.79339 };
    // The media library: a photo's own description again changes nothing.
    if (endpoint === 'POST /api/crm/website/media') {
      const [photo] = await conn.db
        .select({ id: t.media.id, alt: t.media.alt })
        .from(t.media)
        .where(and(eq(t.media.kind, 'image'), eq(t.media.private, false)))
        .orderBy(asc(t.media.pathname))
        .limit(1);
      body = { id: photo!.id, alt: photo!.alt?.en || 'Matrix photo' };
    }
    if (endpoint === 'POST /api/crm/website/contact') {
      body = { phone: '+251 [00 000 0000]', whatsapp: '+251 [00 000 0000]', address: 'Matrix', hours: 'Matrix' };
    }
    if (endpoint === 'POST /api/crm/website/photos') {
      form = new FormData();
      form.append('alt', 'Matrix photo');
      form.append('file', new Blob([photoBytes], { type: 'image/jpeg' }), 'home.jpg');
    }
    // Insights & newsroom: a01's monthly-brief switch (on, again), a photo for its draft; the brief scheduled (again).
    if (endpoint === 'POST /api/crm/brief') {
      await conn.db.update(t.articles).set({ includeInBrief: true }).where(eq(t.articles.id, 'a01'));
    }
    if (endpoint.startsWith('POST /api/crm/articles/[id]')) {
      id = 'a01';
      if (endpoint.endsWith('[id]')) body = { brief: true };
      if (endpoint.endsWith('/photos')) {
        form = new FormData();
        form.append('alt', 'Matrix photo');
        form.append('file', new Blob([photoBytes], { type: 'image/jpeg' }), 'article.jpg');
      }
    }
    // Menu, about & careers: the seed's first application, moved to Screening (again).
    if (endpoint === 'POST /api/crm/company/applications/[id]/stage') {
      const [app] = await conn.db
        .select({ id: t.applications.id })
        .from(t.applications)
        .orderBy(asc(t.applications.id))
        .limit(1);
      id = String(app!.id);
      body = { stage: 'screening' };
    }
    // A photo for the first dropdown's photo card (stored in the media library; the card changes on publish only).
    if (endpoint === 'POST /api/crm/company/menu/[id]/photo') {
      const [drop] = await conn.db
        .select({ id: t.menuItems.id })
        .from(t.menuItems)
        .where(eq(t.menuItems.kind, 'dropdown'))
        .orderBy(asc(t.menuItems.sort))
        .limit(1);
      id = String(drop!.id);
      form = new FormData();
      form.append('file', new Blob([photoBytes], { type: 'image/jpeg' }), 'card.jpg');
      form.append('alt', 'Matrix photo card');
    }
    const url = path
      .replace('[key]', 'resale')
      .replace('[id]', id)
      .replace('[taskId]', String(taskId))
      .replace('[report]', 'lost')
      .replace('[unit]', unit);
    if (form) {
      return new Request(`${BASE}${url}${query}`, {
        method,
        headers: { ...(cookie ? { cookie } : {}), ...extra },
        body: form,
      });
    }
    return new Request(`${BASE}${url}${query}`, {
      method,
      headers: { ...(cookie ? { cookie } : {}), 'content-type': 'application/json', ...extra },
      body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
    });
  };

  beforeAll(async () => {
    for (const role of ALL) {
      const u = await makeStaff(conn.db, role, { secret: SECRET });
      const c = await sessionCookie(conn.db, u.id, { secret: SECRET });
      cookies.set(role, `${c.name}=${c.value}`);
    }
    leadId = await websiteLead();
    salesPersonId = (await makeStaff(conn.db, 'sales_agent', { secret: SECRET })).id;
    const [type] = await conn.db
      .select({ id: t.unitTypes.id })
      .from(t.unitTypes)
      .where(and(eq(t.unitTypes.projectId, 'bole'), eq(t.unitTypes.label, '3 bed')));
    unitTypeId = type!.id;
    mediaRoot = mkdtempSync(join(tmpdir(), 'gs-media-matrix-'));
    process.env.MEDIA_ROOT = mediaRoot;
    photoBytes = new Uint8Array(
      await sharp({ create: { width: 1700, height: 1100, channels: 3, background: '#7a6a5a' } })
        .jpeg()
        .toBuffer(),
    );
    const [plan] = await conn.db
      .select({
        unitTypeId: t.unitTypeFloorPlans.unitTypeId,
        sort: t.unitTypeFloorPlans.sort,
        rooms: t.floorPlans.rooms,
      })
      .from(t.listings)
      .innerJoin(t.units, eq(t.units.id, t.listings.unitId))
      .innerJoin(t.unitTypeFloorPlans, eq(t.unitTypeFloorPlans.unitTypeId, t.units.unitTypeId))
      .innerJoin(t.floorPlans, eq(t.floorPlans.id, t.unitTypeFloorPlans.floorPlanId))
      .where(eq(t.listings.id, 'GS-P-0310'))
      .orderBy(asc(t.unitTypeFloorPlans.sort))
      .limit(1);
    planKey = `${plan!.unitTypeId}:${plan!.sort}`;
    planRooms = plan!.rooms.map((r) => ({ name: r.name, areaM2: r.areaM2 }));
    const [task] = await conn.db
      .insert(t.tasks)
      .values({
        leadId,
        ownerId: (await makeStaff(conn.db, 'sales_agent', { secret: SECRET })).id,
        kind: 'call',
        title: 'Matrix task',
        dueAt: new Date(Date.now() + 86_400_000),
      })
      .$returningId();
    taskId = task!.id;
    visitId = 'SV-9001';
    await conn.db.insert(t.siteVisits).values({
      id: visitId,
      leadId,
      projectId: 'bole',
      agentId: salesPersonId,
      at: new Date(`${futureDay(5)}T11:00:00+03:00`),
      type: 'on_site',
      status: 'scheduled',
    });
    staffId = (await makeStaff(conn.db, 'sales_agent', { secret: SECRET })).id;
    const pending = await staff.inviteUser(conn.db, actorOf(admin), {
      email: 'matrix.pending@example.test',
      name: 'Matrix Pending',
      role: 'viewer',
    });
    if (!pending.ok) throw new Error(pending.message);
    pendingId = pending.userId;
    // Projects: the launch list's message reaches somebody; its emails are not sent here.
    setListLater(() => undefined);
    await conn.db.update(t.leads).set({ email: 'matrix.launch@example.test' }).where(eq(t.leads.id, 'GS-000132'));
  });

  it('covers every endpoint', () => {
    expect(Object.keys(EXPECTED).sort()).toEqual(Object.keys(CRM_ENDPOINTS).sort());
  });

  const cases = Object.keys(EXPECTED).flatMap((endpoint) => ALL.map((role) => [endpoint, role] as const));
  it.each(cases)('%s as %s', async (endpoint, role) => {
    const res = await CRM_ENDPOINTS[endpoint]!(await request(endpoint, cookies.get(role)), deps);
    const expected = EXPECTED[endpoint]![role];
    expect(res.status).toBe(expected);
    if (res.headers.get('content-type')?.startsWith('image/svg+xml')) {
      expect(await res.text()).toContain('<svg');
    } else if (res.headers.get('content-type')?.startsWith('text/csv')) {
      const heads: Record<string, string> = {
        'GET /api/crm/reports/[report]/csv': '"Loss reason","Lost leads","Share (%)"',
        'GET /api/crm/audit/export': '"ID","When (UTC)","When (Addis Ababa)"',
        'GET /api/crm/projects/[id]/list/csv': '"List","Lead ID","Name"',
        'GET /api/crm/subscribers/csv': '"Contact","Type","Topics"',
      };
      expect(await res.text()).toContain(heads[endpoint] ?? '"ID","Created (UTC)"');
    } else {
      const body = (await res.json()) as { ok: boolean; error?: string };
      if (res.status === 403) expect(body).toMatchObject({ ok: false, error: 'forbidden' });
      else expect(body.ok).toBe(true);
    }
    // The handler's declared permission agrees with the matrix (record-level refusals come after it).
    const permission = CRM_ENDPOINTS[endpoint]!.permission;
    const recordRefusal = RECORD_LEVEL.has(endpoint) && role === 'sales_agent';
    expect(permission === null || can({ id: 'x', role }, permission)).toBe(expected < 300 || recordRefusal);
  });

  it('lets a Sales Agent work on their own lead', async () => {
    const agent = await makeStaff(conn.db, 'sales_agent', { secret: SECRET });
    const c = await sessionCookie(conn.db, agent.id, { secret: SECRET });
    const own = await websiteLead();
    await conn.db.update(t.leads).set({ assignedUserId: agent.id }).where(eq(t.leads.id, own));
    const cookie = `${c.name}=${c.value}`;
    const call = async (endpoint: string, body?: unknown, query = '') => {
      const [method, path] = endpoint.split(' ') as [string, string];
      return CRM_ENDPOINTS[endpoint]!(
        new Request(`${BASE}${path.replace('[id]', own)}${query}`, {
          method,
          headers: { cookie, 'content-type': 'application/json' },
          body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
        }),
        deps,
      );
    };
    expect((await call('GET /api/crm/leads/[id]')).status).toBe(200);
    expect((await call('POST /api/crm/leads/[id]/contact')).status).toBe(200);
    expect((await call('POST /api/crm/leads/[id]/notes', { next: 'Send payment plan' })).status).toBe(200);
    expect((await call('POST /api/crm/leads/[id]/qualify')).status).toBe(200);
    // The customer profile on their own lead: stages, activities, tasks, priority, lost; reopening is a manager's.
    expect((await call('POST /api/crm/leads/[id]/stage', { stage: 'site_visit' })).status).toBe(200);
    // The Pipeline: their own card moves; bulk actions are a manager's.
    expect((await call('POST /api/crm/pipeline/move', { id: own, stage: 'negotiation' })).status).toBe(200);
    expect((await call('POST /api/crm/pipeline/move', { id: own, stage: 'site_visit' })).status).toBe(200);
    expect((await call('POST /api/crm/pipeline/advance', { ids: [own] })).status).toBe(403);
    expect((await call('POST /api/crm/leads/[id]/activities', { kind: 'call', text: 'Called back' })).status).toBe(200);
    expect((await call('POST /api/crm/leads/[id]/priority', { priority: 'low' })).status).toBe(200);
    const date = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    expect((await call('POST /api/crm/leads/[id]/tasks', { kind: 'call', date, time: '09:30' })).status).toBe(200);
    expect((await call('POST /api/crm/leads/[id]/lost', {})).status).toBe(400);
    expect((await call('POST /api/crm/leads/[id]/lost', { reason: 'financing' })).status).toBe(200);
    expect((await call('POST /api/crm/leads/[id]/reopen')).status).toBe(403);
    const list = (await (await call('GET /api/crm/leads', undefined, '?status=all')).json()) as {
      leads: { id: string }[];
    };
    expect(list.leads.map((l) => l.id)).toEqual([own]);
  });

  it.each(Object.keys(EXPECTED))('%s without a session → 401', async (endpoint) => {
    const res = await CRM_ENDPOINTS[endpoint]!(await request(endpoint), deps);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ ok: false, error: 'unauthorized' });
  });

  it('refuses a forged cookie and a cross-site write', async () => {
    const forged = cookies.get('super_admin')!.replace(/\.[^.]*$/, '.AAAA');
    const users = CRM_ENDPOINTS['GET /api/crm/users']!;
    expect((await users(await request('GET /api/crm/users', forged), deps)).status).toBe(401);
    const cross = await request('POST /api/crm/notifications/read', cookies.get('sales_agent'), {
      origin: 'https://evil.example',
    });
    expect((await CRM_ENDPOINTS['POST /api/crm/notifications/read']!(cross, deps)).status).toBe(403);
    const crossAssign = await request('POST /api/crm/leads/[id]/assign', cookies.get('super_admin'), {
      origin: 'https://evil.example',
    });
    expect((await CRM_ENDPOINTS['POST /api/crm/leads/[id]/assign']!(crossAssign, deps)).status).toBe(403);
  });
});

describe('View as', () => {
  it('lets a Super Admin see the CRM as another role or user, read-only and audited', async () => {
    const agent = await makeStaff(conn.db, 'sales_agent', { secret: SECRET });
    const c = await sessionCookie(conn.db, admin.id, { secret: SECRET });
    const cookie = `${c.name}=${c.value}`;
    const me = await userOf(cookie);
    expect(await startViewAs(conn.db, me, { role: 'sales_agent', userId: agent.id })).toEqual({ ok: true });

    const viewing = await userOf(cookie);
    expect(viewing).toMatchObject({ id: agent.id, role: 'sales_agent', readOnly: true });
    expect(viewing.actor.id).toBe(admin.id);
    expect(viewing.viewAs).toMatchObject({ role: 'sales_agent', userId: agent.id, name: agent.name });
    expect(can(viewing, 'leads.view', { ownerId: agent.id })).toBe(true);
    expect(can(viewing, 'leads.edit', { ownerId: agent.id })).toBe(false);
    const users = CRM_ENDPOINTS['GET /api/crm/users']!;
    expect((await users(new Request(`${BASE}/api/crm/users`, { headers: { cookie } }), deps)).status).toBe(403);
    expect(await auditRows(agent.id, 'view_as.started')).toHaveLength(1);

    expect(await stopViewAs(conn.db, viewing)).toEqual({ ok: true });
    expect(await userOf(cookie)).toMatchObject({ id: admin.id, role: 'super_admin', readOnly: false, viewAs: null });
    expect(await auditRows(agent.id, 'view_as.ended')).toHaveLength(1);

    const ac = await sessionCookie(conn.db, agent.id, { secret: SECRET });
    const agentUser = await userOf(`${ac.name}=${ac.value}`);
    expect(await startViewAs(conn.db, agentUser, { role: 'viewer' })).toEqual({ ok: false, error: 'forbidden' });
    expect(await startViewAs(conn.db, me, { role: 'sales_manager', userId: agent.id })).toEqual({
      ok: false,
      error: 'invalid',
    });
  });
});

describe('notifications', () => {
  it('stores in-app notifications, emails a copy and marks only the owner’s as read', async () => {
    const agent = await makeStaff(conn.db, 'sales_agent', { secret: SECRET });
    const other = await makeStaff(conn.db, 'sales_agent', { secret: SECRET });
    await notify(conn.db, {
      userIds: [agent.id, agent.id, other.id],
      kind: 'lead.escalated',
      title: 'GS-000123 has waited 30 minutes',
      href: '/admin/leads/GS-000123',
      email: true,
    });
    expect(await unreadCount(conn.db, agent.id)).toBe(1);
    const [mail] = mailsTo(agent.email);
    expect(mail).toMatchObject({ subject: 'GS-000123 has waited 30 minutes' });
    expect(mail!.text).toContain('/admin/leads/GS-000123');

    const [mine] = await listNotifications(conn.db, agent.id);
    const [theirs] = await listNotifications(conn.db, other.id);
    expect(await markRead(conn.db, agent.id, [theirs!.id])).toBe(0);
    expect(await markRead(conn.db, agent.id, [mine!.id])).toBe(1);
    expect(await unreadCount(conn.db, agent.id)).toBe(0);
    expect(await unreadCount(conn.db, other.id)).toBe(1);

    const managers = await conn.db
      .select({ id: t.users.id })
      .from(t.users)
      .where(and(eq(t.users.role, 'sales_manager'), eq(t.users.active, true)));
    expect(await notifyRoles(conn.db, ['sales_manager'], { kind: 'test', title: 'For managers' })).toBe(
      managers.length,
    );
  });
});

describe('the audit log', () => {
  it('is append-only: the database rejects UPDATE and DELETE', async () => {
    await audit(conn.db, { actorId: admin.id, action: 'report.exported', entity: 'report', entityId: 'sales' });
    const [row] = await conn.db.select().from(t.auditEvents).orderBy(desc(t.auditEvents.id)).limit(1);
    expect(row).toMatchObject({ action: 'report.exported', userId: admin.id });
    expect(
      await mysqlError(
        conn.db.update(t.auditEvents).set({ action: 'lead.assigned' }).where(eq(t.auditEvents.id, row!.id)),
      ),
    ).toBe('ER_SIGNAL_EXCEPTION');
    expect(await mysqlError(conn.db.delete(t.auditEvents).where(eq(t.auditEvents.id, row!.id)))).toBe(
      'ER_SIGNAL_EXCEPTION',
    );
    await expect(
      audit(conn.db, { actorId: null, action: 'made.up' as never, entity: 'x', entityId: '1' }),
    ).rejects.toThrow(/unknown action/);
  });
});

describe('create-admin and the production safety check', () => {
  it('creates a Super Admin only with a strong password, and only once unless forced', async () => {
    const email = testEmail('first admin');
    await expect(createAdmin(conn.db, { email, name: 'First Admin', password: 'short' })).rejects.toThrow(/Password/);
    // The test runs' Super Admins (@crm-test.invalid) don't count, so the first real one is created…
    const first = `first-admin-${randomBytes(4).toString('hex')}@example.org`;
    await createAdmin(conn.db, { email: first, name: 'First Admin', password: randomPassword() });
    // …and after it, another one only with --force.
    await expect(createAdmin(conn.db, { email, name: 'First Admin', password: randomPassword() })).rejects.toThrow(
      /already sign in/,
    );
    const password = randomPassword();
    const { id } = await createAdmin(conn.db, { email, name: 'First Admin', password, force: true });
    expect((await signIn(email, password)).status).toBe(200);
    expect(await auditRows(id, 'user.created')).toHaveLength(1);
  });

  it('passes the static checks and flags sample staff and default passwords in a database', async () => {
    expect(staticProblems()).toEqual([]);
    const weak = await makeStaff(conn.db, 'viewer', { secret: SECRET });
    await staff.setStaffPassword(conn.db, weak.id, 'changeme1234');
    const problems = await databaseProblems(conn.db, { only: [weak.email, admin.email] });
    expect(problems).toContain('sample staff account from the seed: admin@galaxystar.et');
    expect(problems).toContain(`${weak.email} uses a default password`);
    expect(problems.filter((p) => p.includes('default password'))).toHaveLength(1);
  }, 120_000);
});
