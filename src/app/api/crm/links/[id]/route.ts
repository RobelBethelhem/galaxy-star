import { updateLinkRoute } from '@/server/crm/lead-gen-api';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return updateLinkRoute(request);
}
