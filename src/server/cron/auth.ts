// The /api/cron/* routes are called by the production `cron` container with `Authorization: Bearer $CRON_SECRET`.
import 'server-only';
import { createHash, timingSafeEqual } from 'node:crypto';

const digest = (s: string) => createHash('sha256').update(s).digest();

/** True when the request carries the cron secret. Refuses everything while CRON_SECRET is unset. */
export function cronAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = request.headers.get('authorization') ?? '';
  const token = /^Bearer (.+)$/.exec(header)?.[1] ?? '';
  return timingSafeEqual(digest(token), digest(secret));
}
