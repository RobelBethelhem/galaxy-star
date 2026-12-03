import { leadTaskCreateRoute } from '@/server/crm/lead-api';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return leadTaskCreateRoute(request);
}
