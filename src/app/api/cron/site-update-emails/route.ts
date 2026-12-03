import { db } from '@/server/db/client';
import { cronAuthorized } from '@/server/cron/auth';
import { recordRun } from '@/server/cron/runs';
import { sendPendingFollowerEmails } from '@/server/projects/updates';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };

/**
 * The backstop for Projects' site update emails: an update whose followers were to be emailed and never were (the
 * process stopped between posting and sending) is sent now, once (src/server/projects/updates.ts). Called by the cron
 * container every 15 minutes with `Authorization: Bearer $CRON_SECRET`; each run is recorded in `cron_runs`.
 */
export async function POST(request: Request) {
  if (!cronAuthorized(request)) {
    return Response.json({ ok: false, error: 'unauthorized' }, { status: 401, headers: noStore });
  }
  try {
    const sent = await recordRun(db, 'site-update-emails', () => sendPendingFollowerEmails(db));
    return Response.json({ ok: true, ...sent }, { headers: noStore });
  } catch (e) {
    console.error('[cron] site update emails failed', e);
    return Response.json({ ok: false, error: 'server_error' }, { status: 500, headers: noStore });
  }
}
