import { subscribersCsvRoute } from '@/server/crm/content-api';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  return subscribersCsvRoute(request);
}
