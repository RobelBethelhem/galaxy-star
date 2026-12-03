// The exchange rates the website converts with (src/server/rates/rates.ts), cached until staff save new ones
// (Currencies & rates in the CRM refreshes the tag `rates`).
import 'server-only';
import { unstable_cache } from 'next/cache';
import type { Rate } from '@/lib/currency';
import { db } from '@/server/db/client';
import { publicRates, RATES_TAG } from '@/server/rates/rates';

/** The currencies the website offers, each with its latest rate (GET /api/rates; the header's currency list). */
export const getPublicRates = unstable_cache(async (): Promise<Rate[]> => publicRates(db), ['public-rates'], {
  tags: [RATES_TAG],
});
