// Follow-ups & visits' API (design/CrmSchedule.dc.html). Each handler declares its module permission (crmRoute answers
// 401/403 first); the services make the record-level check ("Own records": the visit's agent) and audit
// (src/server/visits/visits.ts). A task's tick is the customer profile's `POST /api/crm/leads/<id>/tasks/<task id>`.
// Listed in CRM_ENDPOINTS for the role × endpoint test.
import 'server-only';
import { crmRoute } from '@/server/auth/guards';
import {
  changeVisitStatus,
  createVisit,
  logWhatsAppReminder,
  rescheduleVisit,
  type VisitOutcome,
} from '@/server/visits/visits';

/** The visit ID in /api/crm/visits/SV-2041/…. */
const visitIdOf = (request: Request) =>
  /^\/api\/crm\/visits\/(SV-\d{1,10})\//i.exec(new URL(request.url).pathname)?.[1]?.toUpperCase() ?? null;

const notFound = () => Response.json({ ok: false, error: 'not_found' }, { status: 404 });
const body = (request: Request) => request.json().catch(() => null) as Promise<unknown>;
const answer = (r: VisitOutcome) =>
  r.ok
    ? Response.json({ ...r, status: undefined }, { status: r.status ?? 200 })
    : Response.json(
        { ok: false, error: r.error, message: r.message, ...(r.errors && { errors: r.errors }) },
        { status: r.status },
      );

/** POST /api/crm/visits {lead, property: l:<listing>|p:<project>|'', type, channel?, date, time, minutes, agent, notes, confirmed}: "New site visit" (201). */
export const visitCreateRoute = crmRoute('visits.create', async (request, { user, db }) =>
  answer(await createVisit(db, user, await body(request))),
);

/** POST /api/crm/visits/<id>/status {status, outcome?, next?: {kind, date, time}, stage?}: the status buttons and the outcome form. */
export const visitStatusRoute = crmRoute('visits.edit', async (request, { user, db }) => {
  const id = visitIdOf(request);
  return id ? answer(await changeVisitStatus(db, user, id, await body(request))) : notFound();
});

/** POST /api/crm/visits/<id>/reschedule {date, time, minutes, agent?, confirmed?}: "Reschedule" (and reassign). */
export const visitRescheduleRoute = crmRoute('visits.edit', async (request, { user, db }) => {
  const id = visitIdOf(request);
  return id ? answer(await rescheduleVisit(db, user, id, await body(request))) : notFound();
});

/** POST /api/crm/visits/<id>/reminder: "Send reminder" opened WhatsApp with the reminder text (logged and audited). */
export const visitReminderRoute = crmRoute('visits.edit', async (request, { user, db }) => {
  const id = visitIdOf(request);
  return id ? answer(await logWhatsAppReminder(db, user, id)) : notFound();
});

export const SCHEDULE_ENDPOINTS = {
  'POST /api/crm/visits': visitCreateRoute,
  'POST /api/crm/visits/[id]/status': visitStatusRoute,
  'POST /api/crm/visits/[id]/reschedule': visitRescheduleRoute,
  'POST /api/crm/visits/[id]/reminder': visitReminderRoute,
};
