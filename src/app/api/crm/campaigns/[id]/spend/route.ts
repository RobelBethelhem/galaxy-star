import { spendRoute } from '@/server/crm/lead-gen-api';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return spendRoute(request);
}
