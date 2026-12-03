// The customer profile's API (design/CrmLead.dc.html). Each handler declares its module permission (crmRoute answers
// 401/403 first); the services make the record-level check ("Own records": the lead is assigned to them)
// (src/server/leads/stage.ts, followups.ts). Owner changes use the inbox's `POST /api/crm/leads/<id>/assign`.
// Listed in CRM_ENDPOINTS for the role × endpoint test.
import 'server-only';
import { crmRoute } from '@/server/auth/guards';
import { createTask, logActivity, setPriority, updateTask } from '@/server/leads/followups';
import type { Refused } from '@/server/leads/manage';
import { changeStage, markLost, reopenLead, type ProfileOutcome } from '@/server/leads/stage';

/** The lead ID in /api/crm/leads/GS-000123/…, and a task ID in …/tasks/<n>. */
const leadIdOf = (request: Request) =>
  /^\/api\/crm\/leads\/(GS-\d{6})(?:\/|$)/i.exec(new URL(request.url).pathname)?.[1]?.toUpperCase() ?? null;
const taskIdOf = (request: Request) => {
  const n = Number(/\/tasks\/(\d{1,12})\/?$/.exec(new URL(request.url).pathname)?.[1]);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

const notFound = () => Response.json({ ok: false, error: 'not_found' }, { status: 404 });
const body = (request: Request) => request.json().catch(() => null) as Promise<unknown>;
const answer = (r: ProfileOutcome | Refused) =>
  r.ok
    ? Response.json(r)
    : Response.json(
        { ok: false, error: r.error, message: r.message, ...(r.errors && { errors: r.errors }) },
        { status: r.status },
      );

/** POST /api/crm/leads/<id>/stage {stage}: the stepper (New … Negotiation; Reserved and Sold are refused). */
export const leadStageRoute = crmRoute('pipeline.edit', async (request, { user, db }) => {
  const id = leadIdOf(request);
  return id ? answer(await changeStage(db, user, id, await body(request))) : notFound();
});

/** POST /api/crm/leads/<id>/lost {reason}: "Confirm lost" (a reason from LOST_REASONS is required). */
export const leadLostRoute = crmRoute('pipeline.edit', async (request, { user, db }) => {
  const id = leadIdOf(request);
  return id ? answer(await markLost(db, user, id, await body(request))) : notFound();
});

/** POST /api/crm/leads/<id>/reopen: "Reopen lead" (Sales Manager and above). */
export const leadReopenRoute = crmRoute('leads.reopen', async (request, { user, db }) => {
  const id = leadIdOf(request);
  return id ? answer(await reopenLead(db, user, id)) : notFound();
});

/** POST /api/crm/leads/<id>/activities {kind: note|call|whatsapp|email|task, text}: "Log activity". */
export const leadActivityRoute = crmRoute('pipeline.edit', async (request, { user, db }) => {
  const id = leadIdOf(request);
  return id ? answer(await logActivity(db, user, id, await body(request))) : notFound();
});

/** POST /api/crm/leads/<id>/tasks {kind, date: YYYY-MM-DD, time: HH:MM} (Addis Ababa): "Add next action". */
export const leadTaskCreateRoute = crmRoute('pipeline.edit', async (request, { user, db }) => {
  const id = leadIdOf(request);
  return id ? answer(await createTask(db, user, id, await body(request))) : notFound();
});

/** POST /api/crm/leads/<id>/tasks/<task id> {action: done|undo|tomorrow|week}: the follow-up card's buttons. */
export const leadTaskRoute = crmRoute('pipeline.edit', async (request, { user, db }) => {
  const id = leadIdOf(request);
  const taskId = taskIdOf(request);
  return id && taskId ? answer(await updateTask(db, user, id, taskId, await body(request))) : notFound();
});

/** POST /api/crm/leads/<id>/priority {priority: high|medium|low} */
export const leadPriorityRoute = crmRoute('pipeline.edit', async (request, { user, db }) => {
  const id = leadIdOf(request);
  return id ? answer(await setPriority(db, user, id, await body(request))) : notFound();
});

export const PROFILE_ENDPOINTS = {
  'POST /api/crm/leads/[id]/stage': leadStageRoute,
  'POST /api/crm/leads/[id]/lost': leadLostRoute,
  'POST /api/crm/leads/[id]/reopen': leadReopenRoute,
  'POST /api/crm/leads/[id]/activities': leadActivityRoute,
  'POST /api/crm/leads/[id]/tasks': leadTaskCreateRoute,
  'POST /api/crm/leads/[id]/tasks/[taskId]': leadTaskRoute,
  'POST /api/crm/leads/[id]/priority': leadPriorityRoute,
};
