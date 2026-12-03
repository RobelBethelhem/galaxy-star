import { siteRoute } from '@/server/crm/sites-api';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return siteRoute(request);
}
