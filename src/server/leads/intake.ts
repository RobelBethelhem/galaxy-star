// The single lead intake (HANDOFF §9, plan Phase 1 "Single lead intake"). POST /api/leads is a thin HTTP layer over
// `intake()`; the tests call it directly. One submission = one transaction:
//   rate limit → honeypot → form switch → Turnstile → validation → context → record(s) → routing → notifications.
import 'server-only';
import { randomInt } from 'node:crypto';
import { and, asc, eq, gte, inArray, isNull, or } from 'drizzle-orm';
import type { CountryCode } from 'libphonenumber-js';
import { CAPTURE_FORMS } from '@/lib/capture-forms';
import { ETB_BUDGETS, MEETING_TOPICS } from '@/lib/capture-options';
import { deviceOf } from '@/server/attribution/device';
import { attributeSubmission, linkVisitor } from '@/server/attribution/lead';
import { audit } from '@/server/audit';
import * as t from '@/server/db/schema';
import { createVisitRequest, isBookingForm } from '@/server/visits/requests';
import { acknowledgeSubmission } from './acknowledge';
import { CV_ERROR, cvKind, storeCv, type StoredCv, type UploadedFile } from './cv';
import { nextId, type Database, type Tx } from './db';
import {
  FORM_FIELDS,
  MSG,
  REQUIRED_CONTEXT,
  cleanFields,
  contextSchema,
  envelopeSchema,
  fieldErrors,
  formLabel,
  isWebsiteForm,
  type Envelope,
  type ParsedContext,
  type WebsiteFormKey,
} from './forms';
import { countryName, normalizePhone } from './phone';
import { hitRateLimit } from './rate-limit';
import { routeLead, type Assignment, type Rule } from './routing';
import { verifyTurnstile } from './turnstile';

export type IntakeResponse =
  { ok: true; reference: string | null } | { ok: false; errors?: Record<string, string>; error?: string };
export type IntakeResult = { status: number; body: IntakeResponse; headers?: Record<string, string> };
export type IntakeMeta = {
  /** Client IP (http.ts), for rate limiting and Turnstile. */
  ip: string;
  userAgent?: string | null;
  /** This site's hosts (a referrer from one of them is not a source). */
  siteHosts?: string[];
  /** The CV part of a multipart job application. */
  file?: UploadedFile | null;
  now?: Date;
};

/** An earlier lead with the same phone or email within this window is flagged (CrmLeadGen: "last 30 days"). */
export const DUPLICATE_WINDOW_DAYS = 30;
const DAY = 86_400_000;
/** Addis Ababa is UTC+3 all year (no daylight saving time). */
const ADDIS_OFFSET = 3 * 3_600_000;

const fail = (status: number, error: string, headers?: Record<string, string>): IntakeResult => ({
  status,
  body: { ok: false, error },
  headers,
});
const invalid = (errors: Record<string, string>): IntakeResult => ({ status: 400, body: { ok: false, errors } });

/** Every field any form can send, after validation. */
type Fields = {
  name?: string;
  phone?: string;
  contact?: string;
  email?: string;
  message?: string;
  consent?: boolean;
  dialCode?: string;
  date?: string;
  time?: string;
  intent?: string;
  interest?: string;
  budget?: string;
  purpose?: (typeof t.PURPOSES)[number];
  timeOfDay?: string;
  timeZone?: string;
  city?: string;
  country?: string;
  channel?: string;
  topic?: string;
  mode?: 'sales_gallery' | 'video';
  topics?: string[];
  frequency?: string;
  areas?: string[];
  homeTypes?: string[];
  publication?: string;
  cvUrl?: string;
};

/** How to reach the visitor, normalised. */
type Reach = {
  /** The visitor's own text (leads.phone). */
  phoneRaw: string | null;
  phoneE164: string | null;
  phoneCountry: CountryCode | null;
  email: string | null;
  /** The "WhatsApp or email" value, normalised (E.164 or lower-case email). */
  contact: string | null;
  contactType: 'email' | 'phone' | null;
};

type Resolved = {
  listing: { id: string; projectId: string; unitTypeId: number } | null;
  project: { id: string; status: t.ProjectStatus; salesTeamId: string | null } | null;
  unitType: { id: number; label: string } | null;
  floorPlanId: string | null;
  compared: string[] | null;
  articleId: string | null;
  role: { id: number; title: string } | null;
};

type Submission = {
  form: WebsiteFormKey;
  req: Envelope;
  fields: Fields;
  reach: Reach;
  context: ParsedContext;
  resolved: Resolved;
  cv: StoredCv | null;
  now: Date;
  userAgent: string | null;
  siteHosts: string[];
};

class FieldErrors extends Error {
  constructor(readonly errors: Record<string, string>) {
    super('invalid');
  }
}

/** Validates and records one website form submission. */
export async function intake(db: Database, raw: unknown, meta: IntakeMeta): Promise<IntakeResult> {
  const now = meta.now ?? new Date();
  const envelope = envelopeSchema.safeParse(raw);
  if (!envelope.success) return fail(400, 'invalid_request');
  const req = envelope.data;
  if (!isWebsiteForm(req.form)) return fail(400, 'unknown_form');
  const form = req.form;

  const limit = await hitRateLimit(db, meta.ip, form, now);
  if (limit.limited) return fail(429, 'rate_limited', { 'Retry-After': String(limit.retryAfterSeconds) });

  // Bots fill the hidden `website` input: answer like a success and store nothing.
  if (honeypotFilled(req.website)) {
    const reference = CAPTURE_FORMS[form].record === 'lead' ? `GS-${String(randomInt(100_000, 1_000_000))}` : null;
    return { status: 201, body: { ok: true, reference } };
  }

  const [setting] = await db
    .select({ enabled: t.formSettings.enabled })
    .from(t.formSettings)
    .where(eq(t.formSettings.formKey, form))
    .limit(1);
  if (setting && !setting.enabled) return fail(403, 'form_disabled');

  if (!(await verifyTurnstile(req.turnstileToken, meta.ip))) return fail(403, 'verification_failed');

  // ── Validation ──────────────────────────────────────────────────────────────────
  const input = cleanFields(req.fields);
  const parsed = FORM_FIELDS[form].safeParse(input);
  const errors: Record<string, string> = parsed.success ? {} : fieldErrors(parsed.error);
  const fields = (parsed.success ? parsed.data : {}) as Fields;
  // Phone numbers and days are checked even when other fields failed, so the visitor sees every error at once.
  const passed = (key: keyof Fields) => {
    const value = input[key];
    return !errors[key] && typeof value === 'string' ? value.trim() : undefined;
  };
  const probe: Fields = parsed.success
    ? fields
    : { phone: passed('phone'), contact: passed('contact'), dialCode: passed('dialCode'), date: passed('date') };
  const { reach, errors: reachErrors } = deriveReach(probe);
  for (const [key, message] of Object.entries(reachErrors)) errors[key] ??= message;
  if (probe.date && /^\d{4}-\d{2}-\d{2}$/.test(probe.date)) {
    const dateError = checkDate(probe.date, now);
    if (dateError) errors.date ??= dateError;
  }
  const context = contextSchema.safeParse(req.context ?? {}).data ?? {};
  const required = REQUIRED_CONTEXT[form];
  for (const key of required?.keys ?? []) if (context[key] === undefined) errors[key] ??= required!.message;
  const cvFile = form === 'job_application' ? (meta.file ?? null) : null;
  const kind = cvFile ? cvKind(cvFile) : null;
  if (cvFile && !kind) errors.cv = CV_ERROR;
  if (Object.keys(errors).length) return invalid(errors);

  // ── Records ─────────────────────────────────────────────────────────────────────
  let cv: StoredCv | null = null;
  let reference: string | null;
  try {
    if (cvFile && kind) cv = await storeCv(cvFile, kind);
    reference = await db.transaction(async (tx) => {
      const resolved = await resolveContext(tx, context);
      if (REQUIRED_CONTEXT[form]?.keys.includes('projectId') && !resolved.project) {
        throw new FieldErrors({ projectId: MSG.project });
      }
      const s: Submission = {
        form,
        req,
        fields,
        reach,
        context,
        resolved,
        cv,
        now,
        userAgent: meta.userAgent ?? null,
        siteHosts: meta.siteHosts ?? [],
      };
      switch (CAPTURE_FORMS[form].record) {
        case 'lead':
          return createLead(tx, s);
        case 'subscriber':
          // A new (or returning) subscriber also appears in the Leads inbox as a nurture lead (design: GS-000125).
          return (await upsertSubscriber(tx, s)) ? createLead(tx, s) : null;
        case 'follower':
          await tx
            .insert(t.projectFollowers)
            .values({ projectId: resolved.project!.id, contact: reach.contact!, createdAt: now })
            .onDuplicateKeyUpdate({ set: { unsubscribedAt: null } });
          return null;
        case 'media_request':
          await createMediaRequest(tx, s);
          return null;
        case 'application':
          await createApplication(tx, s);
          return null;
      }
    });
  } catch (e) {
    await cv?.discard();
    if (e instanceof FieldErrors) return invalid(e.errors);
    console.error('[leads] submission failed', e);
    return fail(500, 'server_error');
  }

  try {
    await acknowledgeSubmission({
      form,
      reference,
      locale: req.locale,
      phoneE164: reach.phoneE164,
      email: reach.email,
      consent: fields.consent === true,
    });
  } catch (e) {
    console.error('[leads] acknowledgement failed', e);
  }
  return { status: 201, body: { ok: true, reference } };
}

// ── Helpers ───────────────────────────────────────────────────────────────────────

function honeypotFilled(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  return typeof value !== 'string' || value.trim() !== '';
}

const addisDate = (d: Date) => new Date(d.getTime() + ADDIS_OFFSET).toISOString().slice(0, 10);
/** A day + time picked in Addis Ababa time → UTC. */
export const addisDateTime = (date: string, time: string) => new Date(`${date}T${time}:00.000+03:00`);

function checkDate(date: string, now: Date): string | null {
  if (date < addisDate(now)) return MSG.futureDate;
  if (date > addisDate(new Date(now.getTime() + 366 * DAY))) return MSG.date;
  return null;
}

function deriveReach(f: Fields): { reach: Reach; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const reach: Reach = {
    phoneRaw: null,
    phoneE164: null,
    phoneCountry: null,
    email: f.email?.toLowerCase() ?? null,
    contact: null,
    contactType: null,
  };
  if (f.phone) {
    const n = normalizePhone(f.phone, f.dialCode);
    if (!n) errors.phone = MSG.phone;
    else {
      const typed = f.dialCode && !/^(\+|00)/.test(f.phone) ? `${f.dialCode} ${f.phone}` : f.phone;
      Object.assign(reach, { phoneRaw: typed.slice(0, 40), phoneE164: n.e164, phoneCountry: n.country });
    }
  }
  if (f.contact) {
    if (f.contact.includes('@')) {
      reach.contact = f.contact.toLowerCase();
      reach.contactType = 'email';
      reach.email ??= reach.contact;
    } else {
      const n = normalizePhone(f.contact);
      if (!n) errors.contact = MSG.contact;
      else {
        reach.contact = n.e164;
        reach.contactType = 'phone';
        if (!reach.phoneE164) {
          Object.assign(reach, { phoneRaw: f.contact.slice(0, 40), phoneE164: n.e164, phoneCountry: n.country });
        }
      }
    }
  }
  return { reach, errors };
}

/** Context IDs that exist; unknown ones are dropped (HANDOFF §9 context fields). */
async function resolveContext(tx: Tx, c: ParsedContext): Promise<Resolved> {
  const [listing] = c.listingId
    ? await tx
        .select({ id: t.listings.id, projectId: t.units.projectId, unitTypeId: t.units.unitTypeId })
        .from(t.listings)
        .innerJoin(t.units, eq(t.units.id, t.listings.unitId))
        .where(eq(t.listings.id, c.listingId))
        .limit(1)
    : [];
  const projectKey = listing?.projectId ?? c.projectId;
  const [project] = projectKey
    ? await tx
        .select({ id: t.projects.id, status: t.projects.status, salesTeamId: t.projects.salesTeamId })
        .from(t.projects)
        .where(or(eq(t.projects.id, projectKey), eq(t.projects.slug, projectKey)))
        .limit(1)
    : [];
  let [unitType] =
    c.unitType && project
      ? await tx
          .select({ id: t.unitTypes.id, label: t.unitTypes.label })
          .from(t.unitTypes)
          .where(and(eq(t.unitTypes.projectId, project.id), eq(t.unitTypes.label, c.unitType)))
          .limit(1)
      : [];
  if (!unitType && listing) {
    [unitType] = await tx
      .select({ id: t.unitTypes.id, label: t.unitTypes.label })
      .from(t.unitTypes)
      .where(eq(t.unitTypes.id, listing.unitTypeId))
      .limit(1);
  }
  const [floorPlan] = c.floorPlanId
    ? await tx.select({ id: t.floorPlans.id }).from(t.floorPlans).where(eq(t.floorPlans.id, c.floorPlanId)).limit(1)
    : [];
  let compared: string[] | null = null;
  if (c.compared?.length) {
    const rows = await tx.select({ id: t.listings.id }).from(t.listings).where(inArray(t.listings.id, c.compared));
    const found = new Map(rows.map((r) => [r.id.toUpperCase(), r.id]));
    compared = c.compared.map((id) => found.get(id.toUpperCase())).filter((id): id is string => Boolean(id));
    if (!compared.length) compared = null;
  }
  const [article] = c.articleId
    ? await tx
        .select({ id: t.articles.id })
        .from(t.articles)
        .where(or(eq(t.articles.id, c.articleId), eq(t.articles.slug, c.articleId)))
        .limit(1)
    : [];
  const [role] = c.roleId
    ? await tx
        .select({ id: t.jobRoles.id, title: t.jobRoles.title })
        .from(t.jobRoles)
        .where(and(eq(t.jobRoles.id, c.roleId), eq(t.jobRoles.open, true)))
        .limit(1)
    : [];
  return {
    listing: listing ?? null,
    project: project ?? null,
    unitType: unitType ?? null,
    floorPlanId: floorPlan?.id ?? null,
    compared,
    articleId: article?.id ?? null,
    role: role ?? null,
  };
}

const compact = (o: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null));

/** The person's earliest lead (not deleted, not merged away) with the same phone or email in the last 30 days. */
export async function findDuplicate(
  tx: Tx,
  reach: Pick<Reach, 'phoneE164' | 'email'>,
  now: Date,
): Promise<string | null> {
  const same = [
    reach.phoneE164 ? eq(t.leads.phoneE164, reach.phoneE164) : undefined,
    reach.email ? eq(t.leads.email, reach.email) : undefined,
  ].filter((c) => c !== undefined);
  if (!same.length) return null;
  const [match] = await tx
    .select({ id: t.leads.id, duplicateOf: t.leads.duplicateOf })
    .from(t.leads)
    .where(
      and(
        or(...same),
        isNull(t.leads.deletedAt),
        isNull(t.leads.mergedInto),
        gte(t.leads.createdAt, new Date(now.getTime() - DUPLICATE_WINDOW_DAYS * DAY)),
      ),
    )
    .orderBy(asc(t.leads.createdAt), asc(t.leads.id))
    .limit(1);
  return match ? (match.duplicateOf ?? match.id) : null;
}

export async function activeUsers(tx: Tx, where: ReturnType<typeof eq>): Promise<string[]> {
  const rows = await tx
    .select({ id: t.users.id })
    .from(t.users)
    .where(and(where, eq(t.users.active, true), eq(t.users.banned, false)));
  return rows.map((r) => r.id);
}

export async function teamMemberIds(tx: Tx, teamId: string): Promise<string[]> {
  const rows = await tx
    .select({ id: t.users.id })
    .from(t.teamMembers)
    .innerJoin(t.users, eq(t.users.id, t.teamMembers.userId))
    .where(and(eq(t.teamMembers.teamId, teamId), eq(t.users.active, true), eq(t.users.banned, false)));
  return rows.map((r) => r.id);
}

async function teamOfKind(tx: Tx, kind: (typeof t.TEAM_KINDS)[number]): Promise<string | null> {
  const [team] = await tx
    .select({ id: t.teams.id })
    .from(t.teams)
    .where(eq(t.teams.kind, kind))
    .orderBy(asc(t.teams.id))
    .limit(1);
  return team?.id ?? null;
}

async function notify(tx: Tx, userIds: string[], n: { kind: string; title: string; href: string }, now: Date) {
  const unique = [...new Set(userIds)];
  if (unique.length) {
    await tx.insert(t.notifications).values(unique.map((userId) => ({ userId, ...n, createdAt: now })));
  }
}

// ── Records ───────────────────────────────────────────────────────────────────────

async function createLead(tx: Tx, s: Submission): Promise<string> {
  const { form, req, fields, reach, context, resolved, now } = s;
  const label = formLabel(form);

  const rules: Rule[] = await tx
    .select({
      id: t.routingRules.id,
      name: t.routingRules.name,
      condition: t.routingRules.condition,
      action: t.routingRules.action,
    })
    .from(t.routingRules)
    .where(eq(t.routingRules.enabled, true))
    .orderBy(asc(t.routingRules.sort), asc(t.routingRules.id));
  const assignment = await routeLead(tx, rules, {
    form,
    page: req.page ?? null,
    phoneE164: reach.phoneE164,
    projectId: resolved.project?.id ?? null,
    projectStatus: resolved.project?.status ?? null,
    projectTeamId: resolved.project?.salesTeamId ?? null,
    topic: fields.topic ?? null,
  });
  const id = await nextId(tx, 'lead');
  const duplicateOf = await findDuplicate(tx, reach, now);

  // Where the lead came from (docs/lead-attribution.md §3.4). A returning person (the duplicate rule) keeps the
  // original source of their first lead; the latest source is this submission's.
  const attr = await attributeSubmission(tx, {
    visit: req.visitor,
    form: req.attribution,
    page: req.page ?? null,
    userAgent: s.userAgent,
    siteHosts: s.siteHosts,
    now,
    formLabel: label,
  });
  const [person] = duplicateOf
    ? await tx
        .select({
          source: t.leads.source,
          channel: t.leads.channel,
          campaign: t.leads.campaign,
          sourceDetail: t.leads.sourceDetail,
          firstTouchpointId: t.leads.firstTouchpointId,
        })
        .from(t.leads)
        .where(eq(t.leads.id, duplicateOf))
        .limit(1)
    : [];
  const original = person ?? attr;
  const latest = {
    latestSource: attr.latestSource,
    latestChannel: attr.latestChannel,
    latestCampaign: attr.latestCampaign,
  };
  const budget =
    form === 'general_enquiry' && fields.budget ? ETB_BUDGETS[fields.budget as keyof typeof ETB_BUDGETS] : null;
  const { name: _n, phone: _p, contact: _c, email: _e, consent: _k, dialCode, ...rest } = fields;
  const consent = fields.consent === true;
  const country = fields.country ?? countryName(reach.phoneCountry);

  await tx.insert(t.leads).values({
    id,
    // Forms that don't ask for a name (price alert, plan to WhatsApp, save search, brochure gate, monthly brief)
    // store an empty name; the CRM shows the contact instead.
    name: fields.name ?? '',
    phone: reach.phoneRaw,
    phoneE164: reach.phoneE164,
    email: reach.email,
    country,
    location: fields.city ? [fields.city, fields.country].filter(Boolean).join(', ') : null,
    timeZone: fields.timeZone ?? null,
    language: req.locale,
    source: original.source,
    channel: original.channel,
    campaign: original.campaign,
    sourceDetail: original.sourceDetail,
    ...latest,
    visitorId: attr.visitorId,
    firstTouchpointId: person ? person.firstTouchpointId : attr.firstTouchpointId,
    conversionTouchpointId: attr.conversionTouchpointId,
    utmFirst: attr.utmFirst,
    utmLast: attr.utmLast,
    landingPage: attr.landingPage,
    referrer: attr.referrer,
    device: deviceOf(s.userAgent),
    journey: attr.journey,
    captureForm: form,
    page: req.page ?? null,
    formData: compact({
      ...rest,
      dialCode,
      unitType: resolved.unitType?.label,
      currency: context.currency,
      downPercent: context.downPercent,
      termMonths: context.termMonths,
      projectStatus: resolved.project?.status,
      articleId: resolved.articleId,
    }),
    listingId: resolved.listing?.id ?? null,
    projectId: resolved.project?.id ?? null,
    unitTypeId: resolved.unitType?.id ?? null,
    floorPlanId: resolved.floorPlanId,
    filtersAtSubmit: context.filters ?? null,
    comparedListingIds: resolved.compared,
    budgetMinEtb: budget?.min ?? null,
    budgetMaxEtb: budget?.max ?? null,
    purpose: fields.purpose ?? null,
    assignedUserId: assignment.userId,
    assignedTeamId: assignment.teamId,
    consentWhatsapp: consent,
    consentPhone: consent,
    consentEmail: consent,
    consentAt: consent ? now : null,
    duplicateOf,
    createdAt: now,
    updatedAt: now,
  });

  if (attr.visitorId) await linkVisitor(tx, attr.visitorId, id, duplicateOf ?? id, now);
  // The person's original lead: its original source stays, its latest source moves to this submission.
  if (duplicateOf)
    await tx
      .update(t.leads)
      .set({ ...latest, updatedAt: now })
      .where(eq(t.leads.id, duplicateOf));

  await tx.insert(t.leadActivities).values({
    leadId: id,
    kind: 'created',
    // The path only: the campaign tags in the query (long, unbroken) are in the profile's "Source & attribution", and
    // the full address stays in `meta.page`.
    body: `Submitted “${label}” on ${req.page?.split(/[?#]/)[0] || 'the website'}`,
    meta: compact({ form, page: req.page, locale: req.locale, duplicateOf }),
    at: now,
  });
  await recordAssignment(tx, id, assignment, now);

  const who = fields.name || reach.contact || reach.phoneRaw || reach.email;
  const recipients = assignment.userId
    ? [assignment.userId]
    : assignment.teamId
      ? await teamMemberIds(tx, assignment.teamId)
      : await activeUsers(tx, eq(t.users.role, 'sales_manager'));
  await notify(
    tx,
    recipients,
    {
      kind: assignment.userId || assignment.teamId ? 'lead.new' : 'lead.unassigned',
      title: `New lead ${id} · ${label}${who ? ` · ${who}` : ''}`.slice(0, 255),
      href: `/admin/leads/${id}`,
    },
    now,
  );

  // The record named next to the lead (HANDOFF §9).
  if (form === 'save_search' || form === 'price_alert') {
    await tx.insert(t.savedSearches).values({
      contact: reach.contact!,
      channel: reach.contactType === 'phone' ? 'whatsapp' : 'email',
      filters: compact({ ...context.filters, listingId: resolved.listing?.id }),
      frequency: (fields.frequency ?? 'instant') as 'instant' | 'daily' | 'weekly',
      leadId: id,
      createdAt: now,
      updatedAt: now,
    });
  }
  // A booking is also a visit request on the Follow-ups & visits calendar (src/server/visits/requests.ts).
  const topic =
    form === 'diaspora_consultation'
      ? 'Diaspora consultation'
      : form === 'meeting'
        ? MEETING_TOPICS[fields.topic as keyof typeof MEETING_TOPICS]
        : null;
  const visitId =
    isBookingForm(form) && fields.date
      ? await createVisitRequest(tx, {
          leadId: id,
          form,
          date: fields.date,
          time: fields.time ?? null,
          listingId: resolved.listing?.id ?? null,
          projectId: resolved.project?.id ?? null,
          agentId: assignment.userId,
          timeZone: fields.timeZone ?? null,
          mode: fields.mode ?? null,
          channel: fields.channel ?? null,
          topic,
          page: req.page ?? null,
          now,
        })
      : null;
  if (form === 'diaspora_consultation' || form === 'meeting') {
    const diaspora = form === 'diaspora_consultation';
    await tx.insert(t.meetings).values({
      leadId: id,
      topic: topic!,
      type: diaspora ? 'video' : fields.mode!,
      // About asks for a day only: the advisor confirms the time (the day is in the lead's form_data); the visit
      // request holds it at 10:00 meanwhile, and its time, status and advisor follow the visit's from then on.
      at: diaspora ? addisDateTime(fields.date!, fields.time!) : null,
      timeZone: fields.timeZone ?? null,
      advisorUserId: assignment.userId,
      advisorTeamId: assignment.teamId,
      status: 'requested',
      visitId,
      createdAt: now,
      updatedAt: now,
    });
  }
  return id;
}

/**
 * lead_activities 'assignment' + the audit event (Req §10), when the lead went to someone. `actorId`: the staff member
 * who created the lead (null = the website).
 */
export async function recordAssignment(
  tx: Tx,
  leadId: string,
  a: Assignment,
  now: Date,
  actorId: string | null = null,
) {
  if (!a.userId && !a.teamId) return;
  const [user] = a.userId
    ? await tx.select({ name: t.users.name }).from(t.users).where(eq(t.users.id, a.userId)).limit(1)
    : [];
  const [team] = a.teamId
    ? await tx.select({ name: t.teams.name }).from(t.teams).where(eq(t.teams.id, a.teamId)).limit(1)
    : [];
  const to = [user?.name, team?.name].filter(Boolean).join(' · ');
  const after = { userId: a.userId, teamId: a.teamId, rule: a.via, ruleId: a.ruleId };
  await tx.insert(t.leadActivities).values({
    leadId,
    kind: 'assignment',
    body: `Assigned to ${to} (${a.via})`,
    meta: after,
    byUserId: actorId,
    at: now,
  });
  await audit(tx, { actorId, action: 'lead.assigned', entity: 'lead', entityId: leadId, after, at: now });
}

/** Insights → Monthly brief. Returns true when the subscription is new or was cancelled before. */
async function upsertSubscriber(tx: Tx, s: Submission): Promise<boolean> {
  const { reach, fields, req, resolved, now } = s;
  const prefs = {
    contactType: reach.contactType!,
    topics: fields.topics ?? [],
    frequency: fields.frequency as 'monthly' | 'every_article',
    language: req.locale,
    consentAt: now,
    unsubscribedAt: null,
    updatedAt: now,
  };
  const origin = { sourcePage: req.page ?? null, sourceArticleId: resolved.articleId };
  const [existing] = await tx
    .select({ id: t.subscribers.id, unsubscribedAt: t.subscribers.unsubscribedAt })
    .from(t.subscribers)
    .where(eq(t.subscribers.contact, reach.contact!))
    .for('update');
  if (existing) {
    const returning = existing.unsubscribedAt !== null;
    await tx
      .update(t.subscribers)
      .set(returning ? { ...prefs, ...origin } : prefs)
      .where(eq(t.subscribers.id, existing.id));
    return returning;
  }
  await tx
    .insert(t.subscribers)
    .values({ contact: reach.contact!, ...prefs, ...origin, createdAt: now })
    .onDuplicateKeyUpdate({ set: prefs });
  return true;
}

/** Insights → Media kit: a media request for Communications (not a sales lead). */
async function createMediaRequest(tx: Tx, s: Submission) {
  const { fields, reach, now } = s;
  await tx.insert(t.mediaRequests).values({
    name: fields.name ?? '',
    publication: fields.publication ?? null,
    email: reach.email!,
    message: fields.message ?? null,
    createdAt: now,
    updatedAt: now,
  });
  const team = await teamOfKind(tx, 'communications');
  await notify(
    tx,
    team ? await teamMemberIds(tx, team) : [],
    { kind: 'media.request', title: `Media kit request · ${reach.email}`.slice(0, 255), href: '/admin/content' },
    now,
  );
}

/** About → Careers: a job application for HR (not a sales lead), with an optional private CV. */
async function createApplication(tx: Tx, s: Submission) {
  const { fields, reach, resolved, cv, now } = s;
  if (cv) {
    await tx.insert(t.media).values({
      id: cv.id,
      url: cv.url,
      pathname: cv.pathname,
      kind: 'document',
      mime: cv.mime,
      bytes: cv.bytes,
      folder: 'private/cv',
      private: true,
      approvedForWeb: false,
      createdAt: now,
      updatedAt: now,
    });
  }
  await tx.insert(t.applications).values({
    roleId: resolved.role?.id ?? null,
    name: fields.name!,
    contact: reach.contact!,
    cvUrl: fields.cvUrl ?? null,
    cvMediaId: cv?.id ?? null,
    createdAt: now,
    updatedAt: now,
  });
  const team = await teamOfKind(tx, 'hr');
  await notify(
    tx,
    team ? await teamMemberIds(tx, team) : [],
    {
      kind: 'application.new',
      title: `Application · ${resolved.role?.title ?? 'Open application'} · ${fields.name}`.slice(0, 255),
      href: '/admin/company?tab=careers',
    },
    now,
  );
}
