// The Leads inbox API (design/CrmLeads.dc.html). Each handler declares its module permission (crmRoute answers 401/403
// first); the record-level check ("Own records": the lead is assigned to them) is made by the service it calls
// (src/server/leads/manage.ts, inbox.ts). Listed in CRM_ENDPOINTS for the role × endpoint test.
import 'server-only';
import { parseInboxQuery } from '@/lib/crm/leads-query';
import { crmRoute } from '@/server/auth/guards';
import { canSeeLead, findLead, leadDetail, listLeads, rowView } from '@/server/leads/inbox';
import {
  addNote,
  assignLead,
  createStaffLead,
  exportLeadsCsv,
  logFirstContact,
  mergeLeads,
  qualifyLead,
  setRoutingSwitch,
  type ActionOutcome,
} from '@/server/leads/manage';
import { slaSettings } from '@/server/leads/sla';

/** The lead ID in /api/crm/leads/GS-000131/… */
const leadIdOf = (request: Request) =>
  /^\/api\/crm\/leads\/(GS-\d{6})(?:\/|$)/i.exec(new URL(request.url).pathname)?.[1]?.toUpperCase() ?? null;

const notFound = () => Response.json({ ok: false, error: 'not_found' }, { status: 404 });
const body = (request: Request) => request.json().catch(() => null) as Promise<Record<string, unknown> | null>;
const answer = (r: ActionOutcome) =>
  r.ok
    ? Response.json(r, { status: r.id ? 201 : 200 })
    : Response.json(
        { ok: false, error: r.error, message: r.message, ...(r.errors && { errors: r.errors }) },
        { status: r.status },
      );

/** GET /api/crm/leads?tab=&q=&status=&owner=&source=&channel=&campaign=&sort=: the inbox list, in the user's scope. */
export const leadsListRoute = crmRoute('leads.view', async (request, { user, db }) => {
  const q = parseInboxQuery(new URL(request.url).searchParams);
  const now = new Date();
  const [sla, list] = await Promise.all([slaSettings(db), listLeads(db, user, q)]);
  return Response.json({ ok: true, total: list.total, leads: list.rows.map((l) => rowView(l, sla, now, user)) });
});

/** GET /api/crm/leads/<id>: the panel's data; 403 for a lead outside the user's scope. */
export const leadRoute = crmRoute('leads.view', async (request, { user, db }) => {
  const id = leadIdOf(request);
  const lead = id ? await findLead(db, id) : null;
  if (!id || !lead) return notFound();
  if (!canSeeLead(user, lead)) return Response.json({ ok: false, error: 'forbidden' }, { status: 403 });
  return Response.json({ ok: true, lead: await leadDetail(db, user, id) });
});

/** GET /api/crm/leads/export?<the inbox filters>: "Export CSV" (audited as report.exported). */
export const leadsExportRoute = crmRoute('reports.export', async (request, { user, db }) => {
  const res = await exportLeadsCsv(db, user, parseInboxQuery(new URL(request.url).searchParams));
  if (!res.ok) return Response.json({ ok: false, error: res.error }, { status: res.status });
  const day = new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
  return new Response(res.csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="galaxy-star-leads-${day}.csv"`,
      'X-Lead-Count': String(res.count),
    },
  });
});

/** POST /api/crm/leads {name, phone, email, heard, detail, projectId, note}: "New lead" (staff-created) → 201 {id}. */
export const leadCreateRoute = crmRoute('leads.create', async (request, { user, db }) =>
  answer(await createStaffLead(db, user, await body(request))),
);

/** POST /api/crm/leads/<id>/assign {owner: '' | 'u:<id>' | 't:<id>'} */
export const leadAssignRoute = crmRoute('leads.assign', async (request, { user, db }) => {
  const id = leadIdOf(request);
  if (!id) return notFound();
  const b = await body(request);
  return answer(await assignLead(db, user, id, typeof b?.owner === 'string' ? b.owner : '\u0000'));
});

/** POST /api/crm/leads/<id>/contact: "Log first contact". */
export const leadContactRoute = crmRoute('pipeline.edit', async (request, { user, db }) => {
  const id = leadIdOf(request);
  return id ? answer(await logFirstContact(db, user, id)) : notFound();
});

/** POST /api/crm/leads/<id>/qualify: "Qualify → pipeline". */
export const leadQualifyRoute = crmRoute('pipeline.edit', async (request, { user, db }) => {
  const id = leadIdOf(request);
  return id ? answer(await qualifyLead(db, user, id)) : notFound();
});

/** POST /api/crm/leads/<id>/notes {note, next}: "Save" (a note and the next step). */
export const leadNotesRoute = crmRoute('pipeline.edit', async (request, { user, db }) => {
  const id = leadIdOf(request);
  return id ? answer(await addNote(db, user, id, await body(request))) : notFound();
});

/** POST /api/crm/leads/<id>/merge {with: '<other id>'}: "Merge records" (the other record merges into this one). */
export const leadMergeRoute = crmRoute('leads.merge', async (request, { user, db }) => {
  const id = leadIdOf(request);
  if (!id) return notFound();
  const b = await body(request);
  const other = typeof b?.with === 'string' ? b.with.toUpperCase() : '';
  return answer(await mergeLeads(db, user, id, other));
});

/** POST /api/crm/routing {key: 'rule:<id>' | 'sla' | 'ack', enabled}: the routing-rule switches. */
export const routingSwitchRoute = crmRoute('routing.manage', async (request, { user, db }) =>
  answer(await setRoutingSwitch(db, user, await body(request))),
);

export const LEAD_ENDPOINTS = {
  'GET /api/crm/leads': leadsListRoute,
  'POST /api/crm/leads': leadCreateRoute,
  'GET /api/crm/leads/export': leadsExportRoute,
  'GET /api/crm/leads/[id]': leadRoute,
  'POST /api/crm/leads/[id]/assign': leadAssignRoute,
  'POST /api/crm/leads/[id]/contact': leadContactRoute,
  'POST /api/crm/leads/[id]/qualify': leadQualifyRoute,
  'POST /api/crm/leads/[id]/notes': leadNotesRoute,
  'POST /api/crm/leads/[id]/merge': leadMergeRoute,
  'POST /api/crm/routing': routingSwitchRoute,
};
