import { leadMergeRoute } from '@/server/crm/leads-api';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return leadMergeRoute(request);
}
