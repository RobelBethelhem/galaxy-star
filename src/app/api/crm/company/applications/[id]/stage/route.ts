import { applicationStageRoute } from '@/server/crm/company-api';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return applicationStageRoute(request);
}
