// Currencies & rates (the CRM screen, an addition at the owner's request, 12 Nov 2026): what the screen shows and what
// "Save today's rates" sends. Browser-safe.
import type { CurrencyCode } from '@/lib/currency';

/** A currency staff have added. */
export type RateRow = {
  code: CurrencyCode;
  name: string;
  /** Offered to the website's visitors (the header's currency list). */
  offered: boolean;
  /** Its latest rate (birr for one unit), or null before the first one. */
  rate: number | null;
  /** The day of that rate (YYYY-MM-DD). */
  day: string | null;
  /** Saved for today already. */
  today: boolean;
  /** "today by Robel A." / "10 Nov 2026 by Hana G." / "no rate yet" */
  when: string;
};

/** One day of the history: each currency's rate that day. */
export type RateHistoryRow = {
  day: string;
  /** "12 Nov 2026" */
  label: string;
  rates: Partial<Record<CurrencyCode, number>>;
  /** Who entered them ("Robel A.", or several names). */
  by: string;
};

export type RatesData = {
  /** The Addis Ababa day the rates are saved for (YYYY-MM-DD), and as text. */
  today: string;
  todayLabel: string;
  rows: RateRow[];
  /** The currencies that can still be added. */
  addable: { code: CurrencyCode; name: string }[];
  /** The history's columns: every currency with a rate in it. */
  historyCodes: CurrencyCode[];
  history: RateHistoryRow[];
  canEdit: boolean;
};

/** POST /api/crm/currencies: today's rates by currency code, and the currencies the website offers, in order. */
export type RatesBody = { rates?: Record<string, number>; offered?: string[] };
export type RatesAnswer =
  | { ok: true; message: string; unchanged?: true }
  | { ok: false; error: string; message: string; errors?: Record<string, string> };

/** How many days of history the screen lists. */
export const HISTORY_DAYS = 90;
