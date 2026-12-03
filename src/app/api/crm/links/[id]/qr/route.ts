import { linkQrRoute } from '@/server/crm/lead-gen-api';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  return linkQrRoute(request);
}
