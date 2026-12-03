import { planFileRoute } from '@/server/crm/listings-api';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return planFileRoute(request);
}
