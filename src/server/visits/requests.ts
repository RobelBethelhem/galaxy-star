// Website bookings on the Follow-ups & visits calendar (HANDOFF §9; plan Phase 3). Book a viewing (Properties quick
// view, the property page), Request a site visit (a project page), Book a consultation (Diaspora) and Book a meeting
// (About) each create a visit request beside their lead, in the intake's transaction (src/server/leads/intake.ts):
// status 'scheduled' (the design's "Scheduled": not confirmed with the customer yet), `created_by` null, the lead's
// owner as agent (none while a desk holds the lead), audited `visit.requested` by the system. A request that names a
// day only is put at 10:00 (the first viewing slot) with a note, until the agent agrees the time and reschedules it.
import 'server-only';
import { eq } from 'drizzle-orm';
import { videoChannelOf } from '@/lib/crm/schedule';
import { audit } from '@/server/audit';
import * as t from '@/server/db/schema';
import { nextId, type Tx } from '@/server/leads/db';

export const BOOKING_FORMS = ['book_viewing', 'site_visit', 'diaspora_consultation', 'meeting'] as const;
export type BookingForm = (typeof BOOKING_FORMS)[number];
export const isBookingForm = (form: string): form is BookingForm => (BOOKING_FORMS as readonly string[]).includes(form);

/** Where a day-only request goes on the calendar until its time is agreed. */
export const DAY_ONLY_TIME = '10:00';

export type VisitRequest = {
  leadId: string;
  form: BookingForm;
  /** The visitor's day and time (Addis Ababa), as the forms send them. */
  date: string;
  time: string | null;
  listingId: string | null;
  projectId: string | null;
  agentId: string | null;
  /** The visitor's IANA zone (the Diaspora booker). */
  timeZone: string | null;
  /** About → Book a meeting: at the sales gallery or a video call. */
  mode?: 'sales_gallery' | 'video' | null;
  /** The Diaspora booker's "Call on". */
  channel?: string | null;
  /** The meeting's topic ("Buying from abroad"). */
  topic?: string | null;
  page: string | null;
  now: Date;
};

function noteOf(r: VisitRequest, dayOnly: boolean): string {
  const later = dayOnly ? ' Time to confirm: the visitor picked the day only.' : '';
  switch (r.form) {
    case 'book_viewing':
      return /^(\/am)?\/properties\/[^/?]+/.test(r.page ?? '')
        ? `Booked from the website property page.${later}`
        : `Booked from the website (Properties quick view).${later}`;
    case 'site_visit':
      return `Requested on the website project page.${later}`;
    case 'diaspora_consultation':
      return `Booked from the Diaspora page.${later}`;
    case 'meeting':
      return `Requested on the About page${r.topic ? `: ${r.topic}` : ''}.${later}`;
  }
}

/** The visit request for a booking form; null when its day is malformed (the form schema checks it first). */
export async function createVisitRequest(tx: Tx, r: VisitRequest): Promise<string | null> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date)) return null;
  const time = r.time && /^([01]\d|2[0-3]):[0-5]\d$/.test(r.time) ? r.time : null;
  const at = new Date(`${r.date}T${time ?? DAY_ONLY_TIME}:00.000+03:00`);
  if (Number.isNaN(at.getTime())) return null;

  let unitId: string | null = null;
  let projectId = r.projectId;
  if (r.listingId) {
    const [l] = await tx
      .select({ unitId: t.listings.unitId, projectId: t.units.projectId })
      .from(t.listings)
      .innerJoin(t.units, eq(t.units.id, t.listings.unitId))
      .where(eq(t.listings.id, r.listingId));
    unitId = l?.unitId ?? null;
    projectId = l?.projectId ?? projectId;
  }
  const type: (typeof t.VISIT_TYPES)[number] =
    r.form === 'diaspora_consultation' ? 'video' : r.form === 'meeting' ? (r.mode ?? 'sales_gallery') : 'on_site';
  const id = await nextId(tx, 'site_visit');
  await tx.insert(t.siteVisits).values({
    id,
    leadId: r.leadId,
    listingId: r.listingId,
    projectId,
    unitId,
    agentId: r.agentId,
    at,
    durationMinutes: 60,
    type,
    videoChannel: type === 'video' ? videoChannelOf(r.channel) : null,
    status: 'scheduled',
    notes: noteOf(r, !time),
    timeZone: r.timeZone,
    createdBy: null,
    createdAt: r.now,
    updatedAt: r.now,
  });
  await audit(tx, {
    actorId: null,
    action: 'visit.requested',
    entity: 'visit',
    entityId: id,
    after: { leadId: r.leadId, form: r.form, at: at.toISOString(), agentId: r.agentId, dayOnly: !time },
    at: r.now,
  });
  return id;
}
