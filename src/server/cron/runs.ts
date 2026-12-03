// A record of each scheduled job's run (`cron_runs`): started, finished, ok, and what it did. A job that stopped
// running (or keeps failing) shows in the table: `select * from cron_runs where job = 'visit-reminders' order by id desc`.
import 'server-only';
import { eq } from 'drizzle-orm';
import * as t from '@/server/db/schema';
import type { DbOrTx } from '@/server/db/types';

export async function recordRun<T>(db: DbOrTx, job: string, run: () => Promise<T>): Promise<T> {
  const [row] = await db.insert(t.cronRuns).values({ job, startedAt: new Date(), ok: false }).$returningId();
  const id = row!.id;
  try {
    const result = await run();
    await db.update(t.cronRuns).set({ finishedAt: new Date(), ok: true, result }).where(eq(t.cronRuns.id, id));
    return result;
  } catch (e) {
    const error = (e instanceof Error ? e.message : String(e)).slice(0, 500);
    await db
      .update(t.cronRuns)
      .set({ finishedAt: new Date(), ok: false, result: { error } })
      .where(eq(t.cronRuns.id, id))
      .catch(() => undefined);
    throw e;
  }
}
