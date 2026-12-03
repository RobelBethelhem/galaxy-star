import { ratesRoute } from '@/server/crm/rates-api';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return ratesRoute(request);
}
