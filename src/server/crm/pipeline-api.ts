// The Pipeline's API (design/CrmPipeline.dc.html). Each handler declares its module permission (crmRoute answers
// 401/403 first); the services (src/server/leads/pipeline.ts) make the record-level check per lead ("Own records": an
// agent moves only their own cards). A card's agent uses the inbox's `POST /api/crm/leads/<id>/assign`. Listed in
// CRM_ENDPOINTS for the role × endpoint test.
import 'server-only';
import { crmRoute } from '@/server/auth/guards';
import type { Refused } from '@/server/leads/manage';
import { bulkAdvance, bulkAssign, exportSelected, moveCard, type PipelineOutcome } from '@/server/leads/pipeline';

const body = (request: Request) => request.json().catch(() => null) as Promise<unknown>;
const answer = (r: PipelineOutcome | Refused) =>
  r.ok
    ? Response.json(r)
    : Response.json(
        { ok: false, error: r.error, message: r.message, ...(r.errors && { errors: r.errors }) },
        { status: r.status },
      );

/** POST /api/crm/pipeline/move {id, stage, reason?}: a card dropped on a column, moved with the keyboard or →, or lost. */
export const pipelineMoveRoute = crmRoute('pipeline.edit', async (request, { user, db }) =>
  answer(await moveCard(db, user, await body(request))),
);

/** POST /api/crm/pipeline/assign {ids, owner: 'u:<id>'}: the bulk bar's "Assign to…" (each assignment audited). */
export const pipelineAssignRoute = crmRoute('pipeline.bulk', async (request, { user, db }) =>
  answer(await bulkAssign(db, user, await body(request))),
);

/** POST /api/crm/pipeline/advance {ids}: the bulk bar's "Move to next stage". */
export const pipelineAdvanceRoute = crmRoute('pipeline.bulk', async (request, { user, db }) =>
  answer(await bulkAdvance(db, user, await body(request))),
);

/** GET /api/crm/pipeline/export?ids=GS-000123,GS-000131: "Export selected" (CSV, audited as report.exported). */
export const pipelineExportRoute = crmRoute('reports.export', async (request, { user, db }) => {
  const ids = (new URL(request.url).searchParams.get('ids') ?? '').split(',').filter(Boolean);
  const res = await exportSelected(db, user, ids);
  if (!res.ok) return answer(res);
  const day = new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
  return new Response(res.csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="galaxy-star-pipeline-${day}.csv"`,
      'X-Lead-Count': String(res.count),
    },
  });
});

export const PIPELINE_ENDPOINTS = {
  'POST /api/crm/pipeline/move': pipelineMoveRoute,
  'POST /api/crm/pipeline/assign': pipelineAssignRoute,
  'POST /api/crm/pipeline/advance': pipelineAdvanceRoute,
  'GET /api/crm/pipeline/export': pipelineExportRoute,
};
