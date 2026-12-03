import { leadContactRoute } from '@/server/crm/leads-api';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return leadContactRoute(request);
}
