import { visitRescheduleRoute } from '@/server/crm/schedule-api';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return visitRescheduleRoute(request);
}
