import { db } from '@/server/db/client';
import { cronAuthorized } from '@/server/cron/auth';
import { escalateOverdue } from '@/server/leads/sla';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };

/**
 * The first-response escalation (the Leads inbox's "Escalates to the sales manager after 30 minutes"): new leads
 * still unanswered are flagged once and the sales managers and owner notified. Called by the cron container (every
 * 5 minutes) with `Authorization: Bearer $CRON_SECRET`.
 */
export async function POST(request: Request) {
  if (!cronAuthorized(request)) {
    return Response.json({ ok: false, error: 'unauthorized' }, { status: 401, headers: noStore });
  }
  try {
    const escalated = await escalateOverdue(db);
    return Response.json({ ok: true, escalated }, { headers: noStore });
  } catch (e) {
    console.error('[cron] escalation failed', e);
    return Response.json({ ok: false, error: 'server_error' }, { status: 500, headers: noStore });
  }
}
