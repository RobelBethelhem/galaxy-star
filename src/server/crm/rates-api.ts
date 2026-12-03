// Currencies & rates' CRM API (src/server/rates/rates.ts). The route file in src/app/api/crm/currencies only forwards
// the request; `crmRoute` checks the session, the permission and the same-origin rule, and answers 401/403 as JSON.
import 'server-only';
import { crmRoute } from '@/server/auth/guards';
import { saveRates, type RatesOutcome } from '@/server/rates/rates';

function answer(r: RatesOutcome): Response {
  if (r.ok) return Response.json(r);
  return Response.json(
    { ok: false, error: r.error, message: r.message, ...(r.errors && { errors: r.errors }) },
    { status: r.status },
  );
}

/** POST /api/crm/currencies {rates?, offered?}: "Save today's rates" and the currencies the website offers. */
export const ratesRoute = crmRoute('catalogue.edit', async (request, { db, user }) =>
  answer(await saveRates(db, user, await request.json().catch(() => null))),
);

export const RATES_ENDPOINTS = {
  'POST /api/crm/currencies': ratesRoute,
};
