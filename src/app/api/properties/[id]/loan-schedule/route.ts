// GET /api/properties/<id>/loan-schedule: a home's loan schedule as Excel or CSV (src/server/loans/schedule.ts).
import { db } from '@/server/db/client';
import { loanScheduleResponse } from '@/server/loans/schedule';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const id = /\/api\/properties\/([^/]+)\/loan-schedule/.exec(new URL(request.url).pathname)?.[1] ?? '';
  return loanScheduleResponse(db, request, decodeURIComponent(id));
}
