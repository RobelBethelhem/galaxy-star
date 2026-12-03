import { reportCsvRoute } from '@/server/crm/reports-api';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  return reportCsvRoute(request);
}
