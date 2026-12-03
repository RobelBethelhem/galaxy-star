// The loan schedule a visitor downloads from a home's page (the loan calculator's "Download the schedule"):
// GET /api/properties/<id>/loan-schedule?unit=&down=&years=&format=xlsx|csv&currency=
// The home's own terms (Website listings' "Can be bought with a loan") and the price the page shows; the visitor's down
// payment and term are kept within those terms (src/lib/loan.ts), so a link edited by hand can't ask for more. With a
// currency the website offers, the installments are also given in it, at the rate named in the file.
// Excel (src/server/xlsx.ts) or CSV (the CRM's CSV rules: quoted cells, formulas defused). Public and unauthenticated,
// like the page it comes from: nothing is stored; rate-limited per address.
import 'server-only';
import { scheduleOf } from '@/lib/loan-schedule';
import { clientIp } from '@/server/client-ip';
import type { Database } from '@/server/leads/db';
import { hitRateLimit } from '@/server/leads/rate-limit';
import { getPropertyPage } from '@/server/queries/property';
import { getPublicRates } from '@/server/queries/rates';
import { csvCell, csvText } from '@/server/reports/csv';
import { xlsx, XLSX_TYPE, type Cell } from '@/server/xlsx';

const DOWNLOAD_LIMITS = [
  { window: 'minute', limit: 20, ms: 60_000 },
  { window: 'hour', limit: 200, ms: 3_600_000 },
] as const;

const json = (status: number, message: string, headers: Record<string, string> = {}) =>
  Response.json({ ok: false, message }, { status, headers: { 'Cache-Control': 'no-store', ...headers } });

const cellValue = (c: Cell) => (c !== null && typeof c === 'object' ? c.v : c);

/** GET /api/properties/<id>/loan-schedule */
export async function loanScheduleResponse(db: Database, request: Request, id: string): Promise<Response> {
  const limit = await hitRateLimit(db, clientIp(request.headers), 'loan-schedule', new Date(), DOWNLOAD_LIMITS, 'file');
  if (limit.limited) {
    return json(429, 'Too many downloads: wait a minute and try again.', {
      'Retry-After': String(limit.retryAfterSeconds),
    });
  }
  const q = new URL(request.url).searchParams;
  const number = (key: string) => (q.get(key)?.trim() ? Number(q.get(key)) : Number.NaN);
  const [data, rates] = await Promise.all([getPropertyPage(id.toUpperCase(), 'en'), getPublicRates()]);
  const made = scheduleOf(
    data,
    {
      unit: Number.isInteger(number('unit')) ? number('unit') : -1,
      downPercent: number('down'),
      years: number('years'),
      currency: q.get('currency'),
    },
    rates,
  );
  if ('error' in made) return json(404, made.error);

  const name = `loan-schedule-${data!.id}`;
  const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'X-Content-Type-Options': 'nosniff' };
  if (q.get('format') === 'csv') {
    const [first, ...rest] = made.rows;
    const csv = csvText(
      first!.map(cellValue),
      rest.map((row) => row.map((c) => csvCell(cellValue(c))).join(',')),
    );
    return new Response(csv, {
      headers: {
        ...headers,
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${name}.csv"`,
      },
    });
  }
  const file = xlsx({ name: 'Loan schedule', rows: made.rows, widths: [44, 22, 18, 18, 20, 22, 20] });
  return new Response(new Uint8Array(file), {
    headers: {
      ...headers,
      'Content-Type': XLSX_TYPE,
      'Content-Length': String(file.length),
      'Content-Disposition': `attachment; filename="${name}.xlsx"`,
    },
  });
}
