// Validation for POST /api/leads: the request envelope, the page context and one field schema per capture form
// (HANDOFF §9; fields and required flags from the forms in docs/design-handoff/design/*.dc.html).
// docs/porting.md "Lead intake contract" lists the same fields for page ports.
import 'server-only';
import { z } from 'zod';
import { CAPTURE_FORMS, type CaptureFormKey } from '@/lib/capture-forms';
import { visitSchema } from '@/server/attribution/payload';
import {
  BRIEF_FREQUENCIES,
  BRIEF_TOPICS,
  CALL_CHANNELS,
  CURRENCIES,
  ENQUIRY_INTENTS,
  ETB_BUDGETS,
  HOME_TYPES,
  MEETING_MODES,
  MEETING_TOPICS,
  PURPOSE_LABELS,
  SEARCH_FREQUENCIES,
  TIMES_OF_DAY,
  USD_BUDGETS,
  keysOf,
} from '@/lib/capture-options';

/** Short English messages, as the designs word them. */
export const MSG = {
  name: 'Please enter your name.',
  phone: 'Enter a number we can reach you on.',
  contact: 'Enter a WhatsApp number or email.',
  email: 'Enter a valid email.',
  workEmail: 'Enter a work email.',
  date: 'Pick a day.',
  futureDate: 'Pick a day from today on.',
  time: 'Pick a time.',
  timeZone: 'Pick where you are.',
  consent: 'Please confirm we may contact you.',
  choice: 'Choose one of the options.',
  tooLong: 'This is too long.',
  url: 'Enter a link starting with https://',
  project: 'This project could not be found.',
  plan: 'Choose a down payment and a term.',
} as const;

// ── Field building blocks ─────────────────────────────────────────────────────────
const name = z.string({ error: MSG.name }).trim().min(2, MSG.name).max(160, MSG.tooLong);
/** Any text with 7+ digits; normalised to E.164 by the service (phone.ts), which reports MSG.phone if it can't. */
const phone = z
  .string({ error: MSG.phone })
  .trim()
  .max(40, MSG.phone)
  .refine((v) => v.replace(/\D/g, '').length >= 7, MSG.phone);
/** "WhatsApp number or email": an email if it contains @, else a phone number. */
const contact = z
  .string({ error: MSG.contact })
  .trim()
  .min(1, MSG.contact)
  .max(254, MSG.contact)
  .refine((v) => (v.includes('@') ? z.email().safeParse(v).success : v.replace(/\D/g, '').length >= 7), MSG.contact);
const email = z.email({ error: MSG.email }).trim().max(254, MSG.email);
const message = z.string().trim().max(2000, MSG.tooLong);
/** A calendar day, YYYY-MM-DD (Addis Ababa date). The service also rejects past days. */
const date = z.iso.date({ error: MSG.date });
/** A clock time, HH:MM (Addis Ababa time). */
const time = z.string({ error: MSG.time }).regex(/^([01]\d|2[0-3]):[0-5]\d$/, MSG.time);
const choice = <T extends Record<string, unknown>>(options: T) => z.enum(keysOf(options), { error: MSG.choice });
const shortList = z.array(z.string().trim().min(1).max(40)).max(12);
const ianaTimeZone = z
  .string({ error: MSG.timeZone })
  .max(64, MSG.timeZone)
  .refine((tz) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, MSG.timeZone);

/** Optional extras every lead form accepts (the Home contact form has all three). */
const leadExtras = {
  email: email.optional(),
  message: message.optional(),
  /** "I agree to be contacted…" (only Home → Contact shows the checkbox). */
  consent: z.boolean().optional(),
};
const person = { name, phone, ...leadExtras };
/** A way to reach the visitor: `phone` (tel inputs) or `contact` (the "WhatsApp or email" inputs). */
const reachable = { phone: phone.optional(), contact: contact.optional() };
const needsReach = <T extends { phone?: string; contact?: string }>(v: T) => Boolean(v.phone || v.contact);

// ── One schema per capture form ───────────────────────────────────────────────────
export const FORM_FIELDS = {
  // Properties quick view · Property detail · compare table
  request_info: z.object(person),
  book_viewing: z.object({ ...person, date, time: time.optional() }),
  waitlist: z.object(person),
  // Quick view / Property detail / project panel ask for name + phone; the project page's brochure tab only for
  // "WhatsApp or email".
  brochure: z
    .object({ ...leadExtras, name: name.optional(), ...reachable })
    .refine(needsReach, { message: MSG.contact, path: ['contact'] }),
  payment_plan: z.object(person),
  // Home → Payment plan: "Send me this plan" (WhatsApp number only; the plan is in the context).
  plan_to_whatsapp: z.object({ ...leadExtras, phone }),
  // Projects → project page enquiry panel
  register_interest: z.object(person),
  site_visit: z.object({ ...person, date }),
  similar_projects: z.object(person),
  resale: z.object(person),
  // Projects → launch-list section (name + "WhatsApp or email" + interests) or a coming-soon project's panel
  // (name + phone).
  launch_list: z
    .object({
      ...leadExtras,
      name,
      ...reachable,
      areas: shortList.optional(),
      homeTypes: z.array(choice(HOME_TYPES)).max(4).optional(),
    })
    .refine(needsReach, { message: MSG.contact, path: ['contact'] }),
  // Properties → Save search · Home → Price alert
  save_search: z.object({ ...leadExtras, contact, frequency: choice(SEARCH_FREQUENCIES) }),
  price_alert: z.object({ ...leadExtras, contact, frequency: choice(SEARCH_FREQUENCIES).optional() }),
  // Properties → Tell us your brief (the textarea is `message`)
  brief: z.object(person),
  // Home → Contact
  general_enquiry: z.object({
    ...person,
    intent: choice(ENQUIRY_INTENTS),
    /** The country-code select next to the phone field, e.g. "+1". */
    dialCode: z
      .string()
      .regex(/^\+\d{1,4}$/, MSG.phone)
      .optional(),
    interest: z.string().trim().max(160, MSG.tooLong).optional(),
    budget: choice(ETB_BUDGETS).optional(),
    purpose: choice(PURPOSE_LABELS).optional(),
    date: date.optional(),
    timeOfDay: choice(TIMES_OF_DAY).optional(),
    consent: z.literal(true, { error: MSG.consent }),
  }),
  // Diaspora → consultation booker
  diaspora_consultation: z.object({
    ...person,
    /** IANA time zone of "Where are you?", e.g. "America/New_York". */
    timeZone: ianaTimeZone,
    city: z.string().trim().max(80, MSG.tooLong).optional(),
    country: z.string().trim().max(80, MSG.tooLong).optional(),
    channel: choice(CALL_CHANNELS).optional(),
    budget: choice(USD_BUDGETS).optional(),
    date,
    time,
  }),
  // About → Visit us → Book a meeting
  meeting: z.object({ ...person, topic: choice(MEETING_TOPICS), mode: choice(MEETING_MODES), date }),
  // Insights → Monthly brief (subscriber)
  monthly_brief: z.object({
    contact,
    topics: z.array(choice(BRIEF_TOPICS)).max(5).optional(),
    frequency: choice(BRIEF_FREQUENCIES),
  }),
  // Projects → Construction → "Send me updates" (project follower)
  follow_updates: z.object({ contact }),
  // Insights → Press room → Media kit (media request, not a lead)
  media_kit: z.object({
    email: z.email({ error: MSG.workEmail }).trim().max(254, MSG.workEmail),
    name: name.optional(),
    publication: z.string().trim().max(160, MSG.tooLong).optional(),
    message: message.optional(),
  }),
  // About → Careers → Apply / Open application (application, not a lead); the CV file is a multipart part.
  job_application: z.object({
    name,
    contact,
    cvUrl: z
      .url({ protocol: /^https?$/, error: MSG.url })
      .max(512, MSG.tooLong)
      .optional(),
  }),
} satisfies Record<Exclude<CaptureFormKey, 'manual'>, z.ZodType>;

export type WebsiteFormKey = keyof typeof FORM_FIELDS;
export const isWebsiteForm = (key: string): key is WebsiteFormKey => Object.hasOwn(FORM_FIELDS, key);

/** The `fields` object a page sends for a form. */
export type CaptureFields<K extends WebsiteFormKey> = z.input<(typeof FORM_FIELDS)[K]>;
export type ParsedFields = { [K in WebsiteFormKey]: z.output<(typeof FORM_FIELDS)[K]> }[WebsiteFormKey];

// ── Context: what the page attaches. Invalid values are dropped, never fatal (HANDOFF §9 "Context to attach"). ──
const dropInvalid = <T extends z.ZodType>(schema: T) => schema.optional().catch(undefined);
const filterValue = z.union([
  z.string().max(200),
  z.number(),
  z.boolean(),
  z.array(z.union([z.string().max(100), z.number()])).max(30),
]);

export const contextSchema = z.object({
  /** Listing ID, e.g. "GS-P-0142" (case-insensitive). */
  listingId: dropInvalid(z.string().trim().max(16)),
  /** Project ID ("bole") or slug. A listing's own project wins. */
  projectId: dropInvalid(z.string().trim().max(128)),
  /** Unit-type label within the project, e.g. "3 bed" (→ leads.unit_type_id). */
  unitType: dropInvalid(z.string().trim().max(60)),
  floorPlanId: dropInvalid(z.string().trim().max(16)),
  /** The visitor's current filters (the URL query of Properties/Projects, or Home's chips). */
  filters: dropInvalid(
    z.record(z.string().max(40), filterValue).refine((f) => Object.keys(f).length <= 40, 'Too many filters'),
  ),
  /** Listing IDs in the compare tray. */
  compared: dropInvalid(z.array(z.string().trim().max(16)).max(4)),
  currency: dropInvalid(z.enum(CURRENCIES)),
  /** Payment-plan calculator: down payment % and term in months. */
  downPercent: dropInvalid(z.number().int().min(0).max(100)),
  termMonths: dropInvalid(z.number().int().min(1).max(360)),
  /** Source article (ID or slug) for the monthly brief. */
  articleId: dropInvalid(z.string().trim().max(200)),
  /** Job role (job_roles.id); omitted = open application. */
  roleId: dropInvalid(z.number().int().positive()),
});
export type CaptureContext = z.input<typeof contextSchema>;
export type ParsedContext = z.output<typeof contextSchema>;

const utmPart = dropInvalid(z.string().trim().min(1).max(120));
const utmSchema = z.object({
  source: utmPart,
  medium: utmPart,
  campaign: utmPart,
  content: utmPart,
  term: utmPart,
});
/** Added by src/lib/capture-client.ts from the first-touch recorder and the current URL. */
export const attributionSchema = z.object({
  utmFirst: dropInvalid(utmSchema),
  utmLast: dropInvalid(utmSchema),
  landingPage: dropInvalid(z.string().max(512)),
  referrer: dropInvalid(z.string().max(512)),
});
export type CaptureAttribution = z.input<typeof attributionSchema>;

/** The JSON body of POST /api/leads (for multipart requests, the `payload` part). */
export const envelopeSchema = z.object({
  form: z.string().max(48),
  locale: z.enum(['en', 'am']).catch('en').default('en'),
  /** Path + query where the form was submitted, e.g. "/properties?type=villa". */
  page: dropInvalid(z.string().trim().startsWith('/').max(255)),
  fields: z.record(z.string(), z.unknown()).default({}),
  context: z.record(z.string(), z.unknown()).optional().catch(undefined),
  attribution: dropInvalid(attributionSchema),
  /** The visitor ID, its first and current touchpoints and the queued journey events (docs/lead-attribution.md §3.4). */
  visitor: dropInvalid(visitSchema),
  /** Honeypot: a hidden input that people leave empty. Anything but an empty string counts as filled. */
  website: z.unknown().optional(),
  /** Cloudflare Turnstile response, once keys are configured (turnstile.ts). */
  turnstileToken: dropInvalid(z.string().max(2048)),
});
export type Envelope = z.output<typeof envelopeSchema>;

/** Context a form can't do without (field errors keyed by the context name). */
export const REQUIRED_CONTEXT: Partial<Record<WebsiteFormKey, { keys: (keyof ParsedContext)[]; message: string }>> = {
  plan_to_whatsapp: { keys: ['downPercent', 'termMonths'], message: MSG.plan },
  follow_updates: { keys: ['projectId'], message: MSG.project },
};

/** Forms send '' for untouched inputs: treat empty strings and nulls as absent. */
export function cleanFields(fields: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(fields).filter(([, v]) => v !== null && v !== undefined && !(typeof v === 'string' && !v.trim())),
  );
}

/** zod issues → `{ field: message }`, first message per top-level field. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? 'form');
    out[key] ??= issue.message;
  }
  return out;
}

export const formLabel = (key: CaptureFormKey) => CAPTURE_FORMS[key].label;
