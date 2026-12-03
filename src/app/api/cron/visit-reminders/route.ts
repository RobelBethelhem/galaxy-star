import { db } from '@/server/db/client';
import { cronAuthorized } from '@/server/cron/auth';
import { recordRun } from '@/server/cron/runs';
import { sendVisitReminders } from '@/server/visits/reminders';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };

/**
 * The agents' visit reminders, 24 h and 2 h before each planned visit, in the CRM and by email (Follow-ups & visits).
 * Called by the cron container every 15 minutes with `Authorization: Bearer $CRON_SECRET`; idempotent (one reminder
 * per visit, window and time), and each run is recorded in `cron_runs`.
 */
export async function POST(request: Request) {
  if (!cronAuthorized(request)) {
    return Response.json({ ok: false, error: 'unauthorized' }, { status: 401, headers: noStore });
  }
  try {
    const sent = await recordRun(db, 'visit-reminders', () => sendVisitReminders(db));
    return Response.json({ ok: true, ...sent }, { headers: noStore });
  } catch (e) {
    console.error('[cron] visit reminders failed', e);
    return Response.json({ ok: false, error: 'server_error' }, { status: 500, headers: noStore });
  }
}
