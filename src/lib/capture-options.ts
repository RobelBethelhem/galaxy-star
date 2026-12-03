// Option keys the website forms send to POST /api/leads (docs/porting.md "Lead intake contract"), with the design's
// English labels. Client-safe (no zod): form islands import these to map their buttons and selects to keys.

/** Home → Contact intent buttons (Main.dc.html `intents`). */
export const ENQUIRY_INTENTS = {
  info: 'Request information',
  view: 'Book a viewing',
  brochure: 'Request brochure',
  call: 'Virtual consultation',
} as const;

/** Home → Contact "Budget (ETB)" → leads.budget_min_etb / budget_max_etb (whole birr; null = open-ended). */
export const ETB_BUDGETS = {
  not_sure: { label: 'Not sure yet', min: null, max: null },
  under_10m: { label: 'Under 10M', min: null, max: 10_000_000 },
  '10m_20m': { label: '10M – 20M', min: 10_000_000, max: 20_000_000 },
  '20m_40m': { label: '20M – 40M', min: 20_000_000, max: 40_000_000 },
  '40m_plus': { label: '40M +', min: 40_000_000, max: null },
} as const;

/** Diaspora → consultation "Budget" (USD; kept in form_data, never converted at a sample rate). */
export const USD_BUDGETS = {
  not_sure: 'Not sure yet',
  under_100k: 'Under USD 100k',
  '100k_250k': 'USD 100k – 250k',
  '250k_500k': 'USD 250k – 500k',
  '500k_plus': 'USD 500k +',
} as const;

/** Home → Contact "Purpose" (= leads.purpose). */
export const PURPOSE_LABELS = {
  residence: 'Residence',
  investment: 'Investment',
  commercial: 'Commercial',
  other: 'Other',
} as const;

/** Home → Contact "Preferred time". */
export const TIMES_OF_DAY = {
  morning: 'Morning (9–12)',
  afternoon: 'Afternoon (12–4)',
  evening: 'Evening (4–6)',
} as const;

/** Diaspora → consultation "Call on". */
export const CALL_CHANNELS = {
  whatsapp_video: 'WhatsApp video',
  zoom: 'Zoom',
  google_meet: 'Google Meet',
  phone: 'Phone call',
} as const;

/** About → Book a meeting "What would you like to discuss?". `from_abroad` routes to the Diaspora desk. */
export const MEETING_TOPICS = {
  buying_home: 'Buying a home',
  from_abroad: 'Buying from abroad',
  investment: 'Investment',
  partnership_media: 'Partnership or media',
} as const;
export const DIASPORA_TOPIC = 'from_abroad' satisfies keyof typeof MEETING_TOPICS;

/** About → Book a meeting "At the sales gallery" / "Video call" (= meetings.type). */
export const MEETING_MODES = {
  sales_gallery: 'At the sales gallery',
  video: 'Video call',
} as const;

/** Properties → Save search (and Home → Price alert) alert frequency. */
export const SEARCH_FREQUENCIES = { instant: 'Instant', daily: 'Daily', weekly: 'Weekly' } as const;

/** Insights → Monthly brief: topics (= article categories) and frequency. */
export const BRIEF_TOPICS = {
  market: 'Market reports',
  guides: 'Buyer guides',
  diaspora: 'Diaspora',
  news: 'Project news',
  press: 'Press releases',
} as const;
export const BRIEF_FREQUENCIES = { monthly: 'Monthly brief', every_article: 'Every new article' } as const;

/** Projects → Launch list "Home types". (Areas are sent as the area names shown.) */
export const HOME_TYPES = {
  apartment: 'Apartment',
  villa: 'Villa',
  townhouse: 'Townhouse',
  commercial: 'Commercial',
} as const;

export const CURRENCIES = ['ETB', 'USD'] as const;

/** The keys of an option map, as a non-empty tuple (for zod enums). */
export const keysOf = <T extends Record<string, unknown>>(o: T) =>
  Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
