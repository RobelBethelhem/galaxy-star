import { db } from '@/server/db/client';
import { cronAuthorized } from '@/server/cron/auth';
import { runCleanup } from '@/server/attribution/retention';
import { removeUnusedUploads } from '@/server/media/cleanup';

export const dynamic = 'force-dynamic';

/**
 * Data retention (docs/lead-attribution.md §8): ended rate-limit windows, journey events older than 13 months, and
 * touchpoints and visitors of 13 months ago that never became a lead; uploads no listing or floor plan kept after a day
 * (src/server/media/cleanup.ts). Called by the cron container (daily).
 */
export async function POST(request: Request) {
  if (!cronAuthorized(request)) {
    return Response.json(
      { ok: false, error: 'unauthorized' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  try {
    const deleted = { ...(await runCleanup(db)), uploads: await removeUnusedUploads(db) };
    return Response.json({ ok: true, deleted }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('[cron] cleanup failed', e);
    return Response.json(
      { ok: false, error: 'server_error' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
