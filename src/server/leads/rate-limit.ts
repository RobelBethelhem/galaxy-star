// App-level rate limiting for the public endpoints (CLAUDE.md: no Vercel features; rate limiting lives in the app):
// the lead intake, the visit beacon (POST /api/t) and tracked-link clicks. Fixed windows per IP + key in the
// `rate_limits` table, so it holds across app restarts and replicas. Expired windows are deleted by the cleanup job
// (POST /api/cron/cleanup), so no IP is kept longer than its window (docs/lead-attribution.md §8).
import 'server-only';
import { sql } from 'drizzle-orm';
import type { Database } from './db';

export type RateWindow = { window: string; limit: number; ms: number };

/** Per IP and form: 5 submissions a minute and 30 an hour. */
export const RATE_LIMITS = [
  { window: 'minute', limit: 5, ms: 60_000 },
  { window: 'hour', limit: 30, ms: 3_600_000 },
] as const satisfies readonly RateWindow[];

export type RateLimitResult = { limited: false } | { limited: true; retryAfterSeconds: number };

/**
 * Counts one request in every window; limited when any window is over its limit. `scope` + `name` make the key
 * (`lead` + the form by default).
 */
export async function hitRateLimit(
  db: Database,
  ip: string,
  name: string,
  now = new Date(),
  limits: readonly RateWindow[] = RATE_LIMITS,
  scope = 'lead',
): Promise<RateLimitResult> {
  let retryAfterSeconds = 0;
  for (const { window, limit, ms } of limits) {
    const key = `${scope}:${window}:${name}:${ip}`.slice(0, 191);
    const resetAt = new Date(now.getTime() + ms);
    // MySQL applies the assignments left to right: `count` is computed from the old `reset_at`, then `reset_at` moves.
    await db.execute(sql`
      insert into rate_limits (\`key\`, \`count\`, reset_at) values (${key}, 1, ${resetAt})
      on duplicate key update
        \`count\` = if(reset_at <= ${now}, 1, \`count\` + 1),
        reset_at = if(reset_at <= ${now}, ${resetAt}, reset_at)`);
    // Seconds until the window resets, computed by MySQL (raw queries return DATETIME as text).
    const [rows] = (await db.execute(
      sql`select \`count\` as c, ceil(timestampdiff(microsecond, ${now}, reset_at) / 1000000) as s
          from rate_limits where \`key\` = ${key}`,
    )) as unknown as [{ c: number | string; s: number | string }[]];
    const row = rows[0];
    if (row && Number(row.c) > limit) retryAfterSeconds = Math.max(retryAfterSeconds, Number(row.s), 1);
  }
  // Expired windows are also cleaned up now and then here, between two runs of the cleanup job.
  if (Math.random() < 0.01) {
    await db.execute(sql`delete from rate_limits where reset_at < ${new Date(now.getTime() - 86_400_000)} limit 1000`);
  }
  return retryAfterSeconds > 0 ? { limited: true, retryAfterSeconds } : { limited: false };
}
