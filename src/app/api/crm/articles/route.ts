import { createRoute } from '@/server/crm/content-api';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return createRoute(request);
}
