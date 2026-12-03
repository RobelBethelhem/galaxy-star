import { homePhotoRoute } from '@/server/crm/website-api';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return homePhotoRoute(request);
}
