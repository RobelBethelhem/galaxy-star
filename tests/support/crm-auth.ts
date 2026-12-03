// Signed-in CRM users for tests (Vitest and Playwright). Nothing is ever seeded with a password: each test creates its
// own staff users with random passwords, in the database it runs against, through the same code the app uses
// (src/server/auth/staff.ts), and signs them in either through the real sign-in screens or with a session cookie.
//
//   const u = await makeStaff(db, 'sales_agent');                   // password set, ready to sign in
//   const m = await makeStaff(db, 'sales_manager');                 // + an enrolled authenticator (2FA roles)
//   totp(m.totpSecret!)                                             // the code its app would show now
//   const c = await sessionCookie(db, u.id);                        // skip the sign-in screens
//   await context.addCookies([{ ...c, url: baseURL }]);             // Playwright
//   new Request(url, { headers: { cookie: `${c.name}=${c.value}` } })  // route handlers in Vitest
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { makeSignature, symmetricEncrypt } from 'better-auth/crypto';
import { eq } from 'drizzle-orm';
import { loadEnv } from '../../scripts/lib/env';
import { requiresTwoFactor, type Role } from '../../src/server/auth/permissions';
import { createStaffUser } from '../../src/server/auth/staff';
import * as t from '../../src/server/db/schema';
import type { Database } from '../../src/server/db/types';

/** The secret the server signs cookies and encrypts 2FA secrets with (BETTER_AUTH_SECRET from .env by default). */
export function authSecret(): string {
  loadEnv();
  const s = process.env.BETTER_AUTH_SECRET;
  if (!s) throw new Error('BETTER_AUTH_SECRET is not set: run `pnpm env:init`.');
  return s;
}

/** A random password that passes the policy; different for every user. */
export const randomPassword = () => `Pw-${randomBytes(12).toString('base64url')}`;

/** Unique, never-deliverable test addresses (".invalid" is reserved, RFC 2606). */
export const testEmail = (label: string) =>
  `${label.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${randomBytes(4).toString('hex')}@crm-test.invalid`;

export type TestUser = {
  id: string;
  email: string;
  name: string;
  password: string;
  role: Role;
  /** The authenticator secret (raw), when enrolled. */
  totpSecret?: string;
  backupCodes?: string[];
};

const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const randomAlnum = (n: number) => Array.from(randomBytes(n), (b) => ALNUM[b % ALNUM.length]).join('');

/**
 * Creates an active staff user with a password. Super Admins and Sales Managers get an enrolled authenticator unless
 * `enrol: false` (to test forced enrolment).
 */
export async function makeStaff(
  db: Database,
  role: Role,
  opts: { enrol?: boolean; name?: string; email?: string; password?: string; teamIds?: string[]; secret?: string } = {},
): Promise<TestUser> {
  const email = opts.email ?? testEmail(role);
  const name = opts.name ?? `Test ${role.replace('_', ' ')}`;
  const password = opts.password ?? randomPassword();
  const id = await createStaffUser(db, { email, name, role, password, teamIds: opts.teamIds });
  const user: TestUser = { id, email, name, password, role };
  if (opts.enrol ?? requiresTwoFactor(role)) Object.assign(user, await enrolTotp(db, id, opts.secret));
  return user;
}

/**
 * One long-lived staff user per email (e.g. `pnpm qa`'s Super Admin in the dev database): created on first use with a
 * random password nobody knows (and an authenticator for the two-step roles), reactivated if needed, never seeded.
 * Sign in with `sessionCookie()`.
 */
export async function ensureStaff(
  db: Database,
  { email, name, role, secret }: { email: string; name: string; role: Role; secret?: string },
): Promise<{ id: string; name: string; role: Role }> {
  const [found] = await db
    .select({ id: t.users.id, role: t.users.role, twoFactor: t.users.twoFactorEnabled })
    .from(t.users)
    .where(eq(t.users.email, email));
  if (!found) {
    const u = await makeStaff(db, role, { email, name, secret });
    return { id: u.id, name, role };
  }
  await db.update(t.users).set({ active: true, banned: false, role, name }).where(eq(t.users.id, found.id));
  if (requiresTwoFactor(role) && !found.twoFactor) await enrolTotp(db, found.id, secret);
  return { id: found.id, name, role };
}

/** Enrols an authenticator the way Better Auth stores it (encrypted secret and backup codes). */
export async function enrolTotp(db: Database, userId: string, secret = authSecret()) {
  const totpSecret = randomAlnum(32);
  const backupCodes = Array.from({ length: 4 }, () => {
    const c = randomAlnum(10);
    return `${c.slice(0, 5)}-${c.slice(5)}`;
  });
  await db.insert(t.twoFactors).values({
    id: randomUUID(),
    userId,
    secret: await symmetricEncrypt({ key: secret, data: totpSecret }),
    backupCodes: await symmetricEncrypt({ key: secret, data: JSON.stringify(backupCodes) }),
    verified: true,
  });
  await db.update(t.users).set({ twoFactorEnabled: true }).where(eq(t.users.id, userId));
  return { totpSecret, backupCodes };
}

/** RFC 6238 TOTP (SHA-1, 6 digits, 30 s), as authenticator apps compute it. `key`: raw secret or bytes. */
export function totp(key: string | Buffer, at = Date.now(), offsetSteps = 0): string {
  const counter = Math.floor(at / 30_000) + offsetSteps;
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac('sha1', typeof key === 'string' ? Buffer.from(key, 'utf8') : key)
    .update(msg)
    .digest();
  const o = mac[mac.length - 1]! & 0xf;
  const n = (mac.readUInt32BE(o) & 0x7fffffff) % 1_000_000;
  return String(n).padStart(6, '0');
}

/** Decodes the base32 `secret=` of an otpauth:// URI (what the enrolment screen shows for manual entry). */
export function base32Decode(input: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = input.toUpperCase().replace(/[\s=]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch);
    if (idx < 0) throw new Error(`not base32: ${ch}`);
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/**
 * A signed-in session without going through the sign-in screens: inserts a session row and returns the signed
 * cookie the server accepts (name `gs.session_token`; over HTTPS the browser would need `__Secure-gs.session_token`).
 */
export async function sessionCookie(
  db: Database,
  userId: string,
  { secret = authSecret(), hours = 12 }: { secret?: string; hours?: number } = {},
): Promise<{ name: string; value: string; token: string }> {
  const token = randomBytes(24).toString('base64url');
  const now = new Date();
  await db.insert(t.sessions).values({
    id: randomUUID(),
    token,
    userId,
    expiresAt: new Date(now.getTime() + hours * 3_600_000),
    ipAddress: '127.0.0.1',
    userAgent: 'test',
    createdAt: now,
    updatedAt: now,
  });
  const value = encodeURIComponent(`${token}.${await makeSignature(token, secret)}`);
  return { name: 'gs.session_token', value, token };
}
