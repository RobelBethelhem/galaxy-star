import { deactivateRoute } from '@/server/crm/users-api';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return deactivateRoute(request);
}
