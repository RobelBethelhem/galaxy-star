import { standaloneRoute } from '@/server/crm/listings-api';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return standaloneRoute(request);
}
