import { leadsExportRoute } from '@/server/crm/leads-api';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  return leadsExportRoute(request);
}
