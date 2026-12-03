import { unitTypeRoute } from '@/server/crm/projects-api';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return unitTypeRoute(request);
}
