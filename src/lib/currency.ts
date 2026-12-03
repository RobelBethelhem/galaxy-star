// Display currencies (at the owner's request, 12 Nov 2026). Every price is set, stored and paid in birr. Staff enter
// what one unit of a currency is worth in birr each day (Currencies & rates in the CRM); a visitor may then choose to
// see the website's prices in one of the currencies offered. The pages themselves stay in birr (they are static): the
// converter (src/lib/currency-runtime.ts) rewrites the amounts in the page, and marks them "≈" because they are a
// conversion at a day's rate, not the price.
// Browser-safe and pure: used by the CRM screen, the server and the website's lazy converter.

export const BASE_CURRENCY = 'ETB';

/** The currencies staff can add (ISO 4217), with their names. */
export const CURRENCIES = {
  USD: 'US dollar',
  EUR: 'Euro',
  GBP: 'British pound',
  AED: 'UAE dirham',
  SAR: 'Saudi riyal',
  CAD: 'Canadian dollar',
  AUD: 'Australian dollar',
  CHF: 'Swiss franc',
  SEK: 'Swedish krona',
  NOK: 'Norwegian krone',
  DKK: 'Danish krone',
  CNY: 'Chinese yuan',
  KWD: 'Kuwaiti dinar',
  QAR: 'Qatari riyal',
  ZAR: 'South African rand',
  KES: 'Kenyan shilling',
} as const;
export type CurrencyCode = keyof typeof CURRENCIES;
export const CURRENCY_CODES = Object.keys(CURRENCIES) as CurrencyCode[];
export const isCurrency = (v: unknown): v is CurrencyCode => typeof v === 'string' && Object.hasOwn(CURRENCIES, v);

/** One unit of `code` in birr on `day` ("1 USD = ETB 164"). */
export type Rate = { code: CurrencyCode; rate: number; day: string };
/** GET /api/rates: the currencies the website offers, each with its latest rate. */
export type RatesAnswer = { rates: Rate[] };

/** A rate staff can enter: more than 0, at most a million birr a unit, four decimals. */
export const RATE_LIMITS = { max: 1_000_000, decimals: 4 } as const;
export const validRate = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= RATE_LIMITS.max;
export const roundRate = (v: number) => Math.round(v * 10 ** RATE_LIMITS.decimals) / 10 ** RATE_LIMITS.decimals;

const trim = (s: string) => (s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s);
const grouped = (v: number, decimals = 0) =>
  v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

/** "164", "164.5", "0.0061": a rate as it is written. */
export const rateNumber = (rate: number) => (rate >= 1 ? trim(grouped(rate, 2)) : trim(rate.toFixed(4)));
/** "1 USD = ETB 164" */
export const rateLine = (r: { code: string; rate: number }) => `1 ${r.code} = ${BASE_CURRENCY} ${rateNumber(r.rate)}`;

/** "12 Nov 2026" for a YYYY-MM-DD day. */
export function dayText(day: string): string {
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? ''} ${m[1]}` : day;
}

/** Birr in the currency. */
export const fromEtb = (etb: number, rate: number) => etb / rate;

/** An amount in full: "130,488"; small ones with cents ("61.25"). */
export const amountFull = (v: number) => (Math.abs(v) < 100 ? grouped(v, 2) : grouped(Math.round(v)));
/** An amount in short: "1.31M", "130K", "3.8K", "899" (where the page writes "21.4M" or "624K"). */
export function amountShort(v: number): string {
  const a = Math.abs(v);
  if (a >= 999_500) return `${trim((v / 1_000_000).toFixed(2))}M`;
  if (a >= 99_950) return `${Math.round(v / 1000)}K`;
  if (a >= 1000) return `${trim((v / 1000).toFixed(1))}K`;
  return a < 10 ? trim(v.toFixed(2)) : String(Math.round(v));
}

/** "≈ USD 130,488": a converted amount is an estimate at a day's rate. */
export const converted = (code: string, amount: string) => `≈ ${code} ${amount}`;

// "ETB 21,400,000" · "ETB 21.4M" · "ETB 624K" · "ETB 10M – 20M" (a range: the second number has no "ETB").
// Never "140 ETB" (a rate), "Budget (ETB)" or "ETB on request": the code must be followed by a number.
const AMOUNT = /\bETB\s(\d[\d,]*(?:\.\d+)?)([MK])?(?:(\s[–-]\s)(\d[\d,]*(?:\.\d+)?)([MK]))?/g;
const UNIT = { M: 1_000_000, K: 1000 } as const;
const valueOf = (digits: string, unit: string | undefined) =>
  Number(digits.replace(/,/g, '')) * (unit ? UNIT[unit as 'M' | 'K'] : 1);

/**
 * A text of the page with its birr amounts in the currency: "From ETB 624K / month" → "From ≈ USD 3.8K / month".
 * An amount written in short stays short, one written in full stays full. A text without amounts comes back as it is
 * (the same string, so the caller can tell nothing changed).
 */
export function convertText(text: string, code: string, rate: number): string {
  if (!text.includes(BASE_CURRENCY) || !(rate > 0)) return text;
  return text.replace(
    AMOUNT,
    (all, n1: string, u1: string | undefined, dash: string | undefined, n2?: string, u2?: string) => {
      const first = fromEtb(valueOf(n1, u1), rate);
      if (!Number.isFinite(first)) return all;
      const one = u1 ? amountShort(first) : amountFull(first);
      if (!dash || !n2) return converted(code, one);
      return `${converted(code, one)}${dash}${amountShort(fromEtb(valueOf(n2, u2), rate))}`;
    },
  );
}

/** A map pin's bare price ("21.4M" → "130K"); anything else comes back as it is. */
export function convertPin(text: string, rate: number): string {
  const m = /^(\d+(?:\.\d+)?)([MK])$/.exec(text.trim());
  return m && rate > 0 ? amountShort(fromEtb(valueOf(m[1]!, m[2]), rate)) : text;
}
