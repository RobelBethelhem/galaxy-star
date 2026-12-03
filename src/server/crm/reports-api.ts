// The exports of "Reports, roles & audit" (design/CrmReports.dc.html): a report's CSV ("Export CSV", in the user's
// scope: an agent's own records) and the audit log's CSV (Super Admin). Both are audited as `report.exported`.
// Listed in CRM_ENDPOINTS for the role × endpoint test.
import 'server-only';
import { REPORT_KEYS, parseReportsQuery, type ReportKey } from '@/lib/crm/reports';
import { crmRoute } from '@/server/auth/guards';
import { auditCsv } from '@/server/reports/audit-log';
import { csvResponse } from '@/server/reports/csv';
import { reportCsv } from '@/server/reports/reports';

/** The report in /api/crm/reports/<report>/csv */
const reportOf = (request: Request): ReportKey | null => {
  const key = /^\/api\/crm\/reports\/([a-z]+)\/csv$/.exec(new URL(request.url).pathname)?.[1];
  return key && (REPORT_KEYS as string[]).includes(key) ? (key as ReportKey) : null;
};

/** GET /api/crm/reports/<report>/csv?period=&from=&to=&agent=&project=&by=&touch= */
export const reportCsvRoute = crmRoute('reports.export', async (request, { user, db }) => {
  const report = reportOf(request);
  if (!report) return Response.json({ ok: false, error: 'not_found' }, { status: 404 });
  const q = { ...parseReportsQuery(new URL(request.url).searchParams), report };
  const res = await reportCsv(db, user, q);
  return csvResponse(res.csv, res.filename, { 'X-Row-Count': String(res.count), 'X-Report-Total': String(res.total) });
});

/** GET /api/crm/audit/export?au=&q=&auFrom=&auTo=: the audit log as filtered (up to 10,000 events). */
export const auditCsvRoute = crmRoute('audit.view', async (request, { user, db }) => {
  const q = parseReportsQuery(new URL(request.url).searchParams);
  const res = await auditCsv(db, user, q);
  const day = new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
  return csvResponse(res.csv, `galaxy-star-audit-log-${day}.csv`, { 'X-Row-Count': String(res.count) });
});

export const REPORT_ENDPOINTS = {
  'GET /api/crm/reports/[report]/csv': reportCsvRoute,
  'GET /api/crm/audit/export': auditCsvRoute,
};
