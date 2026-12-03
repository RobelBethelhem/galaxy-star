// Session rules (docs/lead-attribution.md §3.1, as GA4): a session ends after 30 minutes without activity, and a
// visit from a different campaign or source starts a new one. A click on a tracked link (/go/) always does.
import type { Classification } from './classify';
import type { TouchPayload } from './events';

export const SESSION_TIMEOUT_MS = 30 * 60_000;

/** The browser's current session (localStorage `gs_ses`). */
export type StoredSession = {
  id: string;
  /** Last activity (ms). */
  last: number;
  /** What the session came from (sessionKey); '' for a direct visit. */
  key: string;
  /** Its touchpoint has been handed to sendBeacon. */
  sent: boolean;
  touch: TouchPayload;
};

/** source | channel | campaign | content of a visit that carries a source; '' for a direct (or internal) one. */
export function sessionKey(c: Pick<Classification, 'rule' | 'source' | 'channel' | 'campaign' | 'content'>): string {
  return c.rule === 'direct' ? '' : [c.source, c.channel, c.campaign ?? '', c.content ?? ''].join('|');
}

/**
 * Whether a page load (or an event) continues the stored session. `key` is the visit's sessionKey; '' (direct, or
 * a page reached from our own site) never ends a session by itself. `trackedClick`: the visit came through /go/.
 */
export function continuesSession(
  prev: StoredSession | null | undefined,
  key: string,
  now: number,
  trackedClick = false,
): prev is StoredSession {
  if (!prev || trackedClick) return false;
  if (now - prev.last > SESSION_TIMEOUT_MS) return false;
  return key === '' || key === prev.key;
}
