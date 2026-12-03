import { db } from '@/server/db/client';
import { handleTrackRequest } from '@/server/attribution/http';

/**
 * The visit beacon (docs/lead-attribution.md §3): the website's touchpoints and journey events, sent with
 * navigator.sendBeacon after the page is idle. First-party, same site only, rate-limited, bots dropped, no IP stored.
 */
export async function POST(request: Request) {
  return handleTrackRequest(db, request);
}
