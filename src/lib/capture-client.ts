// Browser helper for the website forms: posts to POST /api/leads with the page, locale and attribution attached.
// Use it from form islands instead of calling fetch by hand (docs/porting.md "Lead intake contract").
import type { VisitPayload } from '@/lib/attribution/events';
import type { CaptureContext, CaptureFields, WebsiteFormKey } from '@/server/leads/forms';

/** The referrer when it is another site. */
function externalReferrer(): string | undefined {
  try {
    const ref = document.referrer;
    return ref && new URL(ref).host !== location.host ? ref.slice(0, 512) : undefined;
  } catch {
    return undefined;
  }
}

export type { CaptureContext, CaptureFields, WebsiteFormKey };

export type CapturePayload<K extends WebsiteFormKey> = {
  /** What the visitor entered (per-form field names: docs/porting.md). */
  fields: CaptureFields<K>;
  /** What the page attaches: listing, project, unit type, filters, compared IDs, plan, currency… */
  context?: CaptureContext;
  /** The honeypot input's value, if the page renders one (real visitors leave it empty). */
  website?: string;
  /** Cloudflare Turnstile token, once the widget is enabled. */
  turnstileToken?: string;
  /** job_application only: the CV (PDF, DOC or DOCX, ≤ 5 MB). Sent as multipart/form-data. */
  cv?: File | null;
  /** Defaults to the current path + query. */
  page?: string;
  /** Defaults to the locale of the current path (/am… = Amharic). */
  locale?: 'en' | 'am';
};

export type CaptureResult =
  | { ok: true; reference: string | null }
  | {
      ok: false;
      /** Field → short English message (400). */
      errors?: Record<string, string>;
      /** 'rate_limited' (429), 'form_disabled' (403), 'too_large' (413), 'server_error' (500), 'network'… */
      error?: string;
      status: number;
    };

/** Submits one form. Never throws: network failures come back as `{ ok: false, error: 'network' }`. */
export async function submitCapture<K extends WebsiteFormKey>(
  form: K,
  payload: CapturePayload<K>,
): Promise<CaptureResult> {
  const { cv, fields, context, website = '', turnstileToken } = payload;
  // Lead source attribution (docs/lead-attribution.md §3.4): the visitor, its first and current touchpoints and the
  // queued journey events go with the form. The capture is loaded here if the page has not loaded it yet; if it can't
  // be, the server classifies the page's own URL and referrer instead.
  const capture = await import('./attribution/capture').catch(() => null);
  let visitor: VisitPayload | undefined;
  try {
    visitor = capture?.forSubmission();
  } catch {
    visitor = undefined;
  }
  const body = {
    form,
    locale: payload.locale ?? (/^\/am(\/|$)/.test(location.pathname) ? 'am' : 'en'),
    page: payload.page ?? location.pathname + location.search,
    fields,
    context,
    attribution: visitor ? undefined : { referrer: externalReferrer() },
    visitor,
    website,
    turnstileToken,
  };
  let init: RequestInit;
  if (cv) {
    const data = new FormData();
    data.set('payload', JSON.stringify(body));
    data.set('cv', cv);
    init = { method: 'POST', body: data };
  } else {
    init = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  }
  try {
    const res = await fetch('/api/leads', init);
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      reference?: string | null;
      errors?: Record<string, string>;
      error?: string;
    } | null;
    if (data?.ok === true) {
      // A lead took the visit with it: its events are not sent again (other records leave them to the beacon).
      if (visitor && data.reference) capture?.submitted(visitor);
      return { ok: true, reference: data.reference ?? null };
    }
    return { ok: false, errors: data?.errors, error: data?.error ?? 'server_error', status: res.status };
  } catch {
    return { ok: false, error: 'network', status: 0 };
  }
}
