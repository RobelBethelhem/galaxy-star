import { markReadRoute } from '@/server/crm/api';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return markReadRoute(request);
}
