import { unitsPreviewRoute } from '@/server/crm/inventory-api';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return unitsPreviewRoute(request);
}
