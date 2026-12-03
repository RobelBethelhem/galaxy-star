import { listCsvRoute } from '@/server/crm/projects-api';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  return listCsvRoute(request);
}
