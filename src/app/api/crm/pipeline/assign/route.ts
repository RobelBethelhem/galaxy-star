import { pipelineAssignRoute } from '@/server/crm/pipeline-api';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return pipelineAssignRoute(request);
}
