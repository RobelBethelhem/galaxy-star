// Data retention (docs/lead-attribution.md §8), run by POST /api/cron/cleanup:
// - rate-limit windows that have ended (their keys contain IP addresses);
// - journey events older than 13 months (their daily totals stay in content_stats_daily);
// - touchpoints older than 13 months that never led to a lead, and visitors not seen for 13 months that never became
//   one (with what is left of theirs). A lead's own touchpoints stay with the lead.
import 'server-only';
import { and, isNull, lt, sql } from 'drizzle-orm';
import * as t from '@/server/db/schema';
import type { Database } from '@/server/leads/db';

const BATCH = 5000;

/** Now minus 13 calendar months. */
export function retentionCutoff(now: Date): Date {
  const d = new Date(now);
  d.setUTCMonth(d.getUTCMonth() - 13);
  return d;
}

async function deleteInBatches(run: () => Promise<number>): Promise<number> {
  let total = 0;
  for (;;) {
    const n = await run();
    total += n;
    if (n < BATCH) return total;
  }
}

const affected = (r: unknown) => Number((r as [{ affectedRows?: number }])[0]?.affectedRows ?? 0);

export async function runCleanup(db: Database, now = new Date()) {
  const cutoff = retentionCutoff(now);
  const rateLimits = await deleteInBatches(async () =>
    affected(await db.delete(t.rateLimits).where(lt(t.rateLimits.resetAt, now)).limit(BATCH)),
  );
  const events = await deleteInBatches(async () =>
    affected(await db.delete(t.visitorEvents).where(lt(t.visitorEvents.occurredAt, cutoff)).limit(BATCH)),
  );
  const touchpoints = await deleteInBatches(async () =>
    affected(
      await db
        .delete(t.touchpoints)
        .where(and(isNull(t.touchpoints.leadId), lt(t.touchpoints.occurredAt, cutoff)))
        .limit(BATCH),
    ),
  );
  // A visitor goes with its last touchpoint: none left that belongs to a lead, and not seen since the cutoff.
  const visitors = await deleteInBatches(async () =>
    affected(
      await db
        .delete(t.visitors)
        .where(
          and(
            isNull(t.visitors.leadId),
            lt(t.visitors.lastSeenAt, cutoff),
            sql`not exists (select 1 from touchpoints tp where tp.visitor_id = visitors.id)`,
          ),
        )
        .limit(BATCH),
    ),
  );
  return { rateLimits, events, touchpoints, visitors, cutoff: cutoff.toISOString() };
}
