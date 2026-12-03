// POST /api/t: the visit beacon (docs/lead-attribution.md §3). navigator.sendBeacon posts JSON as text/plain, so the
// body is parsed whatever its content type. Same site only, 16 KB at most, rate-limited per IP (the IP is used for the
// limit only and never stored with the visit), bots and prefetches answered without storing anything.
import 'server-only';
import { clientIp, readBody, sameSite, siteHosts, TooLarge } from '@/server/leads/http';
import type { Database } from '@/server/leads/db';
import { hitRateLimit, type RateWindow } from '@/server/leads/rate-limit';
import { isAutomated } from './bots';
import { visitSchema } from './payload';
import { recordVisit } from './record';

export const TRACK_BODY_LIMIT = 16 * 1024;
/** Generous: many visitors share an address behind mobile carriers' NAT. */
export const TRACK_LIMITS: readonly RateWindow[] = [
  { window: 'minute', limit: 120, ms: 60_000 },
  { window: 'hour', limit: 2000, ms: 3_600_000 },
];

const status = (code: number) => new Response(null, { status: code, headers: { 'Cache-Control': 'no-store' } });

export async function handleTrackRequest(db: Database, request: Request): Promise<Response> {
  if (!sameSite(request)) return status(403);
  // Not a person: accepted and dropped, so nothing retries.
  if (isAutomated(request.headers)) return status(204);

  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(await readBody(request, TRACK_BODY_LIMIT)));
  } catch (e) {
    return status(e instanceof TooLarge ? 413 : 400);
  }
  const visit = visitSchema.safeParse(payload);
  if (!visit.success) return status(400);

  try {
    const now = new Date();
    const limit = await hitRateLimit(db, clientIp(request.headers), 'visit', now, TRACK_LIMITS, 'track');
    if (limit.limited) return status(429);
    await db.transaction((tx) =>
      recordVisit(tx, visit.data, {
        userAgent: request.headers.get('user-agent'),
        now,
        siteHosts: siteHosts(request),
      }),
    );
    return status(204);
  } catch (e) {
    console.error('[track] failed', e);
    return status(500);
  }
}
