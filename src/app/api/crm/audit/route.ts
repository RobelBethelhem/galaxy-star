import { auditRoute } from '@/server/crm/api';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  return auditRoute(request);
}
