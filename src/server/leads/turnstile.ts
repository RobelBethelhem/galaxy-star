// ── HOOK: Cloudflare Turnstile ───────────────────────────────────────────────────
// Disabled until TURNSTILE_SECRET_KEY is set (keys are not available yet). When it is, every submission must carry the
// widget's `turnstileToken` (pages render the widget with NEXT_PUBLIC_TURNSTILE_SITE_KEY) and it is verified here.
import 'server-only';

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export const turnstileEnabled = () => Boolean(process.env.TURNSTILE_SECRET_KEY);

/**
 * true = let the submission through. Fails closed on a missing or rejected token, but open when Cloudflare can't be
 * reached, so an outage there never loses leads (the honeypot and rate limits still apply).
 */
export async function verifyTurnstile(token: string | undefined, ip: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true;
  if (!token) return false;
  try {
    const body = new URLSearchParams({ secret, response: token });
    if (ip && ip !== 'unknown') body.set('remoteip', ip);
    const res = await fetch(VERIFY_URL, { method: 'POST', body, signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`siteverify HTTP ${res.status}`);
    const data = (await res.json()) as { success?: boolean };
    return data.success === true;
  } catch (e) {
    console.warn('[leads] Turnstile verification unavailable, accepting the submission:', e);
    return true;
  }
}
