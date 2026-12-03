// Sign-in throttling with the app's rate limiter (the `rate_limits` table, src/server/leads/rate-limit.ts):
// - per IP: at most 30 sign-in attempts per 15 minutes, 10 password-reset requests an hour, 30 two-step codes per
//   15 minutes (the two-factor plugin also allows 5 codes per challenge and locks 2FA after 10 wrong codes);
// - per account: 5 wrong passwords within 15 minutes lock the email address for 15 minutes. The lock is kept per
//   email whether or not an account exists, so it reveals nothing about which addresses are staff accounts.
// Every failure and lockout is written to the audit log.
import 'server-only';
import { eq, sql } from 'drizzle-orm';
import { audit } from '@/server/audit';
import * as t from '@/server/db/schema';
import type { Database } from '@/server/db/types';
import { hitRateLimit, type RateLimitResult, type RateWindow } from '@/server/leads/rate-limit';

export const MAX_FAILED_SIGN_INS = 5;
export const LOCKOUT_MINUTES = 15;
const WINDOW_MS = LOCKOUT_MINUTES * 60_000;

export const SIGN_IN_IP_LIMITS = [{ window: '15m', limit: 30, ms: 900_000 }] as const satisfies readonly RateWindow[];
export const RESET_IP_LIMITS = [{ window: 'hour', limit: 10, ms: 3_600_000 }] as const satisfies readonly RateWindow[];
/** Per email: 3 reset emails an hour (further requests answer the same, without sending). */
export const RESET_EMAIL_LIMITS = [
  { window: 'hour', limit: 3, ms: 3_600_000 },
] as const satisfies readonly RateWindow[];
export const TWO_FACTOR_IP_LIMITS = [
  { window: '15m', limit: 30, ms: 900_000 },
] as const satisfies readonly RateWindow[];

export const normalizeEmail = (email: unknown) =>
  typeof email === 'string' ? email.trim().toLowerCase().slice(0, 254) : '';

const failKey = (email: string) => `login-fail:${email}`.slice(0, 191);
const lockKey = (email: string) => `login-lock:${email}`.slice(0, 191);

/** Counts one attempt for an IP (`scope` names the action); limited = refuse it. */
export function hitIpLimit(
  db: Database,
  ip: string,
  scope: 'sign-in' | 'reset' | 'two-factor',
  limits: readonly RateWindow[],
  now = new Date(),
): Promise<RateLimitResult> {
  return hitRateLimit(db, ip, scope, now, limits, 'auth');
}

/** Minutes left on the email's lock, or 0 when it isn't locked. */
export async function lockedMinutes(db: Database, email: string, now = new Date()): Promise<number> {
  const [row] = await db
    .select({ resetAt: t.rateLimits.resetAt })
    .from(t.rateLimits)
    .where(eq(t.rateLimits.key, lockKey(email)));
  if (!row || row.resetAt.getTime() <= now.getTime()) return 0;
  return Math.max(1, Math.ceil((row.resetAt.getTime() - now.getTime()) / 60_000));
}

/**
 * Records a failed sign-in: audits it and, on the 5th failure within 15 minutes, locks the email for 15 minutes
 * (audited as `auth.locked_out`). Returns true when this failure started a lock.
 */
export async function recordSignInFailure(
  db: Database,
  {
    email,
    userId,
    ip,
    reason,
    now = new Date(),
  }: {
    email: string;
    userId: string | null;
    ip: string | null;
    reason: 'password' | 'inactive';
    now?: Date;
  },
): Promise<boolean> {
  const key = failKey(email);
  const resetAt = new Date(now.getTime() + WINDOW_MS);
  await db.execute(sql`
    insert into rate_limits (\`key\`, \`count\`, reset_at) values (${key}, 1, ${resetAt})
    on duplicate key update
      \`count\` = if(reset_at <= ${now}, 1, \`count\` + 1),
      reset_at = if(reset_at <= ${now}, ${resetAt}, reset_at)`);
  const [row] = await db.select({ count: t.rateLimits.count }).from(t.rateLimits).where(eq(t.rateLimits.key, key));
  const failures = row?.count ?? 1;
  await audit(db, {
    actorId: null,
    action: 'auth.sign_in_failed',
    entity: 'user',
    entityId: userId ?? '-',
    after: { email, reason, failures },
    ip,
    at: now,
  });
  if (failures < MAX_FAILED_SIGN_INS) return false;
  await db.execute(sql`
    insert into rate_limits (\`key\`, \`count\`, reset_at) values (${lockKey(email)}, 1, ${resetAt})
    on duplicate key update \`count\` = 1, reset_at = ${resetAt}`);
  // The next lock needs 5 fresh failures.
  await db.delete(t.rateLimits).where(eq(t.rateLimits.key, key));
  await audit(db, {
    actorId: null,
    action: 'auth.locked_out',
    entity: 'user',
    entityId: userId ?? '-',
    after: { email, minutes: LOCKOUT_MINUTES },
    ip,
    at: now,
  });
  return true;
}

/** After a successful sign-in or a password reset: forget the failures and lift the lock. */
export async function clearSignInFailures(db: Database, email: string): Promise<void> {
  await db.execute(sql`delete from rate_limits where \`key\` in (${failKey(email)}, ${lockKey(email)})`);
}
