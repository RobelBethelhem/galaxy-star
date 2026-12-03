// What the browser sends about a visit (docs/lead-attribution.md §3): the touchpoint of each session start and the
// journey events, to POST /api/t (navigator.sendBeacon) and with every form (submitCapture → the lead intake).
// Types and the event list only: the server validates them (src/server/attribution/payload.ts).

/** Journey events (§3.3). Page views of listings, projects and articles carry their entity from the path. */
export const VISITOR_EVENTS = [
  'page_view',
  'filter_applied',
  'home_saved',
  'home_compared',
  'compare_opened',
  'project_saved',
  'project_compared',
  'quick_view_opened',
  'brochure_opened',
  'calculator_used',
  'whatsapp_click',
  'phone_click',
] as const;
export type VisitorEventType = (typeof VISITOR_EVENTS)[number];

export type EventData = Record<string, string | number | boolean>;

export type EventPayload = {
  t: VisitorEventType;
  /** When (ms since 1970, the browser's clock). */
  at: number;
  /** The page's path (no query). */
  p: string;
  /** Listing ID (GS-P-0142). */
  l?: string;
  /** Project ID or slug. */
  pr?: string;
  d?: EventData;
};

/** A session start. The server reads the UTM tags and click IDs from the landing URL, the in-app browser from the UA. */
export type TouchPayload = {
  /** Session ID: 32 hex characters. */
  s: string;
  at: number;
  /** Landing page: path + query. */
  lp: string;
  /** The external referrer (our own pages are left out). */
  ref?: string;
  /** The tracked link code, when the visit came through /go/<code>. */
  go?: string;
};

/** The body of POST /api/t, and `visitor` in a form submission. */
export type VisitPayload = {
  /** The visitor ID (`gs_vid`): 32 hex characters. */
  v: string;
  tp?: TouchPayload[];
  ev?: EventPayload[];
  /** With a form: the session the form was sent in (its touchpoint is the lead's latest source). */
  cur?: string;
};
