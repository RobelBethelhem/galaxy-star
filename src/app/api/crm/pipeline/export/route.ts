import { pipelineExportRoute } from '@/server/crm/pipeline-api';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  return pipelineExportRoute(request);
}
