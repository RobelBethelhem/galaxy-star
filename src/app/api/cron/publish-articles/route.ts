import { publishDueArticles } from '@/server/content/manage';
import { db } from '@/server/db/client';
import { cronAuthorized } from '@/server/cron/auth';
import { recordRun } from '@/server/cron/runs';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };

/**
 * Scheduled articles (Insights & newsroom's "Save & schedule") whose publication time has come are published, audited
 * by the system, and the website's `articles` pages refreshed at once (src/server/content/manage.ts). Called by the
 * cron container every 5 minutes with `Authorization: Bearer $CRON_SECRET`; each run is recorded in `cron_runs`.
 */
export async function POST(request: Request) {
  if (!cronAuthorized(request)) {
    return Response.json({ ok: false, error: 'unauthorized' }, { status: 401, headers: noStore });
  }
  try {
    const done = await recordRun(db, 'publish-articles', () => publishDueArticles(db));
    return Response.json({ ok: true, ...done }, { headers: noStore });
  } catch (e) {
    console.error('[cron] publishing scheduled articles failed', e);
    return Response.json({ ok: false, error: 'server_error' }, { status: 500, headers: noStore });
  }
}
