// Better Auth (CLAUDE.md "Staff sign-in"): email + password, invite-only (no sign-up endpoint), TOTP two-step login
// with backup codes, password reset by email, sessions in MySQL. The CRM's own forms call it through server actions
// (src/server/auth/actions.ts); its HTTP handler is deliberately not mounted, so these server-side calls are the only
// way in, and every one passes the hooks below.
//
// The hooks add what Better Auth leaves to the app:
// - IP rate limits and the per-account lockout (./lockout.ts), with every failure audited;
// - deactivated accounts can't sign in or get a session (same answer as a wrong password);
// - password resets are only sent to active accounts, and lift the lockout.
import 'server-only';
import { randomUUID } from 'node:crypto';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { nextCookies } from 'better-auth/next-js';
import { twoFactor } from 'better-auth/plugins/two-factor';
import { eq } from 'drizzle-orm';
import { audit } from '@/server/audit';
import * as t from '@/server/db/schema';
import type { Database } from '@/server/db/types';
import { sendEmail } from '@/server/email';
import { clientIp } from '@/server/client-ip';
import { hitRateLimit } from '@/server/leads/rate-limit';
import {
  RESET_EMAIL_LIMITS,
  RESET_IP_LIMITS,
  SIGN_IN_IP_LIMITS,
  TWO_FACTOR_IP_LIMITS,
  clearSignInFailures,
  hitIpLimit,
  lockedMinutes,
  normalizeEmail,
  recordSignInFailure,
} from './lockout';
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from './password-policy';

/** Cookie names start with `gs.` (`__Secure-gs.` over HTTPS): gs.session_token, gs.two_factor. */
export const AUTH_COOKIE_PREFIX = 'gs';
/** A session lasts 12 hours from sign-in (no sliding refresh), then the person signs in again. */
export const SESSION_HOURS = 12;
export const RESET_TOKEN_MINUTES = 60;
export const APP_NAME = 'Galaxy Star CRM';

export const siteUrl = () => (process.env.SITE_URL || 'http://localhost:3000').replace(/\/$/, '');

/** Messages shown by the sign-in screens. Deliberately generic: they never say whether an account exists. */
export const AUTH_MESSAGES = {
  invalid: 'Email or password is incorrect.',
  locked: (minutes: number) =>
    `Too many failed attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}, or reset your password.`,
  tooMany: 'Too many attempts from this network. Wait a few minutes and try again.',
} as const;

/**
 * Better Auth's APIError, recognised by its shape rather than with instanceof: a bundler can end up with two copies of
 * the class (seen in a dev server that kept running across a Better Auth upgrade), and instanceof then fails.
 */
export function asApiError(e: unknown): { status: number; code: string; message: string } | null {
  if (!e || typeof e !== 'object') return null;
  const x = e as { statusCode?: unknown; message?: unknown; body?: { code?: unknown } | null };
  if (typeof x.statusCode !== 'number' || !(e instanceof Error)) return null;
  return {
    status: x.statusCode,
    code: typeof x.body?.code === 'string' ? x.body.code : '',
    message: typeof x.message === 'string' ? x.message : '',
  };
}

export type AuthOptions = {
  /** Defaults to BETTER_AUTH_SECRET. */
  secret?: string;
  /** Defaults to SITE_URL. */
  baseURL?: string;
  /** Sets cookies through next/headers in server actions (default). Tests read Set-Cookie headers instead. */
  nextCookies?: boolean;
};

export function createAuth(db: Database, options: AuthOptions = {}) {
  const secret = options.secret ?? process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('BETTER_AUTH_SECRET is missing or shorter than 32 characters. Run `pnpm env:init`.');
  }
  const baseURL = options.baseURL ?? siteUrl();

  return betterAuth({
    appName: APP_NAME,
    secret,
    baseURL,
    database: drizzleAdapter(db, {
      provider: 'mysql',
      schema: {
        user: t.users,
        session: t.sessions,
        account: t.accounts,
        verification: t.verifications,
        twoFactor: t.twoFactors,
      },
    }),
    user: {
      additionalFields: {
        role: { type: 'string', required: false, input: false },
        active: { type: 'boolean', required: false, input: false },
      },
    },
    session: {
      expiresIn: SESSION_HOURS * 3600,
      disableSessionRefresh: true,
      additionalFields: {
        viewAsRole: { type: 'string', required: false, input: false },
        viewAsUserId: { type: 'string', required: false, input: false },
      },
    },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      autoSignIn: false,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: RESET_TOKEN_MINUTES * 60,
      sendResetPassword: async ({ user, token }) => {
        const [row] = await db.select({ active: t.users.active }).from(t.users).where(eq(t.users.id, user.id));
        if (!row?.active) return;
        const link = `${baseURL}/admin/reset?token=${encodeURIComponent(token)}`;
        await sendEmail({
          to: user.email,
          subject: 'Reset your Galaxy Star CRM password',
          text:
            `Hello ${user.name},\n\nSomeone (hopefully you) asked to reset the password of your Galaxy Star CRM ` +
            `account. Choose a new password here within ${RESET_TOKEN_MINUTES} minutes:\n\n${link}\n\n` +
            `If you didn't ask for this, ignore this email: your password stays the same.`,
        });
      },
      onPasswordReset: async ({ user }) => {
        await clearSignInFailures(db, normalizeEmail(user.email));
        await audit(db, { actorId: user.id, action: 'user.password_reset', entity: 'user', entityId: user.id });
      },
    },
    verification: { storeIdentifier: 'hashed' },
    advanced: {
      cookiePrefix: AUTH_COOKIE_PREFIX,
      useSecureCookies: baseURL.startsWith('https://'),
      defaultCookieAttributes: { sameSite: 'lax', httpOnly: true },
      ipAddress: { ipAddressHeaders: ['x-real-ip', 'x-forwarded-for'] },
      database: { generateId: () => randomUUID() },
    },
    // Replaced by the app's own limits in the hooks (stored in MySQL, keyed like the rest of the app).
    rateLimit: { enabled: false },
    telemetry: { enabled: false },
    logger: { level: process.env.NODE_ENV === 'test' ? 'error' : 'warn' },
    databaseHooks: {
      session: {
        create: {
          // Backstop for every path that creates a session (sign-in, two-step verification): never for an inactive user.
          before: async (session) => {
            const [row] = await db
              .select({ active: t.users.active })
              .from(t.users)
              .where(eq(t.users.id, session.userId));
            if (!row?.active) {
              throw new APIError('UNAUTHORIZED', { message: AUTH_MESSAGES.invalid, code: 'INVALID_EMAIL_OR_PASSWORD' });
            }
          },
        },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        const headers = ctx.headers ?? new Headers();
        const ip = clientIp(headers);
        switch (ctx.path) {
          case '/sign-in/email': {
            if ((await hitIpLimit(db, ip, 'sign-in', SIGN_IN_IP_LIMITS)).limited) {
              throw new APIError('TOO_MANY_REQUESTS', { message: AUTH_MESSAGES.tooMany, code: 'RATE_LIMITED' });
            }
            const email = normalizeEmail(ctx.body?.email);
            const minutes = await lockedMinutes(db, email);
            if (minutes) {
              throw new APIError('TOO_MANY_REQUESTS', { message: AUTH_MESSAGES.locked(minutes), code: 'LOCKED_OUT' });
            }
            const [user] = await db
              .select({ id: t.users.id, active: t.users.active })
              .from(t.users)
              .where(eq(t.users.email, email));
            if (user && !user.active) {
              await recordSignInFailure(db, { email, userId: user.id, ip, reason: 'inactive' });
              throw new APIError('UNAUTHORIZED', { message: AUTH_MESSAGES.invalid, code: 'INVALID_EMAIL_OR_PASSWORD' });
            }
            return;
          }
          case '/request-password-reset': {
            if ((await hitIpLimit(db, ip, 'reset', RESET_IP_LIMITS)).limited) {
              throw new APIError('TOO_MANY_REQUESTS', { message: AUTH_MESSAGES.tooMany, code: 'RATE_LIMITED' });
            }
            const email = normalizeEmail(ctx.body?.email);
            if ((await hitRateLimit(db, email, 'email', new Date(), RESET_EMAIL_LIMITS, 'reset')).limited) {
              // Same answer as a sent email, without sending another one.
              return ctx.json({ status: true, message: 'If this email exists in our system, check your email' });
            }
            return;
          }
          case '/reset-password':
            if ((await hitIpLimit(db, ip, 'reset', RESET_IP_LIMITS)).limited) {
              throw new APIError('TOO_MANY_REQUESTS', { message: AUTH_MESSAGES.tooMany, code: 'RATE_LIMITED' });
            }
            return;
          case '/two-factor/verify-totp':
          case '/two-factor/verify-backup-code':
          case '/two-factor/enable':
            if ((await hitIpLimit(db, ip, 'two-factor', TWO_FACTOR_IP_LIMITS)).limited) {
              throw new APIError('TOO_MANY_REQUESTS', { message: AUTH_MESSAGES.tooMany, code: 'RATE_LIMITED' });
            }
            return;
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== '/sign-in/email') return;
        const email = normalizeEmail(ctx.body?.email);
        const returned = asApiError(ctx.context.returned);
        if (returned) {
          // Wrong password or unknown email. (A before hook that throws skips this hook: inactive accounts and
          // locked emails are handled there.)
          if (returned.status === 401) {
            const [user] = await db.select({ id: t.users.id }).from(t.users).where(eq(t.users.email, email));
            const ip = clientIp(ctx.headers ?? new Headers());
            await recordSignInFailure(db, { email, userId: user?.id ?? null, ip, reason: 'password' });
          }
          return;
        }
        // The password was right (a two-step challenge may still follow): start counting failures afresh.
        await clearSignInFailures(db, email);
      }),
    },
    plugins: [
      twoFactor({
        issuer: APP_NAME,
        backupCodeOptions: { amount: 10, length: 10 },
        // Two-step codes during sign-in: 5 tries per challenge; 10 wrong codes in a row lock 2FA for 15 minutes.
        accountLockout: { enabled: true, maxFailedAttempts: 10, durationSeconds: 900 },
      }),
      ...(options.nextCookies === false ? [] : [nextCookies()]),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;

const globalForAuth = globalThis as unknown as { gsAuth?: Auth };

/** The app's instance, on the app's connection pool (created on first use, so builds need no secret). */
export async function getAuth(): Promise<Auth> {
  if (globalForAuth.gsAuth) return globalForAuth.gsAuth;
  const { db } = await import('@/server/db/client');
  const auth = createAuth(db);
  if (process.env.NODE_ENV !== 'production') globalForAuth.gsAuth = auth;
  else globalForAuth.gsAuth ??= auth;
  return auth;
}
