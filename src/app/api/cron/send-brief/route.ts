import { sendDueBriefs } from '@/server/content/brief';
import { db } from '@/server/db/client';
import { cronAuthorized } from '@/server/cron/auth';
import { recordRun } from '@/server/cron/runs';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };

/**
 * The monthly brief (Insights & newsroom's "Schedule the brief"): an issue whose time has come is claimed, then emailed
 * once to the active email subscribers with a signed unsubscribe link (src/server/content/brief.ts). Called by the cron
 * container every 15 minutes with `Authorization: Bearer $CRON_SECRET`; each run is recorded in `cron_runs`.
 */
export async function POST(request: Request) {
  if (!cronAuthorized(request)) {
    return Response.json({ ok: false, error: 'unauthorized' }, { status: 401, headers: noStore });
  }
  try {
    const done = await recordRun(db, 'send-brief', () => sendDueBriefs(db));
    return Response.json({ ok: true, ...done }, { headers: noStore });
  } catch (e) {
    console.error('[cron] sending the monthly brief failed', e);
    return Response.json({ ok: false, error: 'server_error' }, { status: 500, headers: noStore });
  }
}
