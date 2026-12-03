import { db } from '@/server/db/client';
import { handleLeadRequest } from '@/server/leads/http';

/**
 * The single lead intake: every website form posts here (docs/porting.md "Lead intake contract: POST /api/leads").
 * Public by design (visitors aren't signed in); protected by the same-site check, a honeypot, rate limits per IP and
 * form, a body size limit and, once keys exist, Cloudflare Turnstile.
 */
export async function POST(request: Request) {
  return handleLeadRequest(db, request);
}
