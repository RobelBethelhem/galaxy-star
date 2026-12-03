import { linksCheckRoute } from '@/server/crm/website-api';

export const dynamic = 'force-dynamic';
// A crawl of the whole website can take a while.
export const maxDuration = 120;

export async function POST(request: Request) {
  return linksCheckRoute(request);
}
