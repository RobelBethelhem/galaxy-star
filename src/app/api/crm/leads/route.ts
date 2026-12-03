import { leadCreateRoute, leadsListRoute } from '@/server/crm/leads-api';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  return leadsListRoute(request);
}

export async function POST(request: Request) {
  return leadCreateRoute(request);
}
