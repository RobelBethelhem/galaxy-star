// GET /api/rates: the currencies the website offers, each with the latest rate staff saved (Currencies & rates in the
// CRM). The visitor's currency converter reads it (src/lib/currency-runtime.ts). Cached until the rates are saved.
import type { RatesAnswer } from '@/lib/currency';
import { getPublicRates } from '@/server/queries/rates';

export const dynamic = 'force-dynamic';

export async function GET() {
  const body: RatesAnswer = { rates: await getPublicRates() };
  return Response.json(body, { headers: { 'Cache-Control': 'public, max-age=60' } });
}
