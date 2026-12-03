import { db } from '@/server/db/client';
import { cronAuthorized } from '@/server/cron/auth';
import { recordRun } from '@/server/cron/runs';
import { flagExpiredReservations } from '@/server/inventory/expiry';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };

/**
 * Reservations past their expiry (Units & reservations): each one's agent and the sales managers are told once, in
 * the CRM and by email; the unit stays Reserved until a manager extends the reservation or confirms the expiry.
 * Called by the cron container every 15 minutes with `Authorization: Bearer $CRON_SECRET`; idempotent
 * (`reservations.expiry_notified_at`), and each run is recorded in `cron_runs`.
 */
export async function POST(request: Request) {
  if (!cronAuthorized(request)) {
    return Response.json({ ok: false, error: 'unauthorized' }, { status: 401, headers: noStore });
  }
  try {
    const result = await recordRun(db, 'reservation-expiry', () => flagExpiredReservations(db));
    return Response.json({ ok: true, ...result }, { headers: noStore });
  } catch (e) {
    console.error('[cron] reservation expiry failed', e);
    return Response.json({ ok: false, error: 'server_error' }, { status: 500, headers: noStore });
  }
}
