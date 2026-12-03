import { usersRoute } from '@/server/crm/api';
import { inviteRoute } from '@/server/crm/users-api';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  return usersRoute(request);
}

export async function POST(request: Request) {
  return inviteRoute(request);
}
