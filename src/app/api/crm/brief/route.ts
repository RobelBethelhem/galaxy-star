import { briefRoute } from '@/server/crm/content-api';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return briefRoute(request);
}
