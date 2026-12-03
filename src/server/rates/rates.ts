// Currencies & rates (at the owner's request, 12 Nov 2026): staff enter what one unit of a currency is worth in birr
// ("1 USD = 164 ETB"), each day; every day's rate is kept (exchange_rates: one row a currency a day), and the website's
// visitors can see prices in the currencies switched on for the website (site_settings `currencies`).
// - `loadRates`: the screen: each currency with its latest rate, whether it is on the website, and the history by day.
// - `saveRates` ("Save today's rates"): today's rate per currency (an upsert: a rate saved again the same day corrects
//   it) and the currencies offered, in one transaction; each change audited (`exchange_rate.set`, `currency.offered`)
//   with the actor; then the website's `rates` tag is refreshed.
// - `publicRates`: what the website converts with: the offered currencies that have a rate, each with its latest.
// Properties & projects edit (catalogue: Super Admin, Sales Manager, Content Editor); "View as" is read-only.
import 'server-only';
import { desc, eq, gte, sql } from 'drizzle-orm';
import { revalidateTag } from 'next/cache';
import * as z from 'zod';
import { HISTORY_DAYS, type RateHistoryRow, type RateRow, type RatesData } from '@/lib/crm/rates';
import { addisDate } from '@/lib/crm/time';
import {
  CURRENCIES,
  CURRENCY_CODES,
  dayText,
  isCurrency,
  rateLine,
  roundRate,
  validRate,
  type CurrencyCode,
  type Rate,
} from '@/lib/currency';
import { audit } from '@/server/audit';
import type { CrmUser } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { Database, DbOrTx } from '@/server/db/types';
import { shortName } from '@/server/leads/inbox';
import { FORBIDDEN, invalid, type Refused } from '@/server/leads/manage';

/** The website's cache tag for the rates (GET /api/rates, the header's currency list, the project page's USD plan). */
export const RATES_TAG = 'rates';
const SETTING = 'currencies';
const DAY_MS = 86_400_000;

export type RatesOutcome = { ok: true; message: string; unchanged?: true } | Refused;

type Revalidator = (tags: readonly string[]) => void;
const nextRevalidator: Revalidator = (tags) => {
  for (const tag of tags) {
    try {
      revalidateTag(tag, { expire: 0 });
    } catch (e) {
      if (!process.env.VITEST) console.warn(`[rates] could not refresh "${tag}":`, e instanceof Error ? e.message : e);
    }
  }
};
let revalidator: Revalidator = nextRevalidator;
/** Tests: record the refreshes instead (pass nothing to restore Next.js's). */
export function setRatesRevalidator(fn?: Revalidator): void {
  revalidator = fn ?? nextRevalidator;
}

/** The currencies the website offers, in their order (site_settings `currencies`). */
export async function offeredCurrencies(db: DbOrTx): Promise<CurrencyCode[]> {
  const [row] = await db
    .select({ content: t.siteSettings.content })
    .from(t.siteSettings)
    .where(eq(t.siteSettings.key, SETTING));
  const offered = (row?.content as { offered?: unknown } | undefined)?.offered;
  return Array.isArray(offered) ? [...new Set(offered.filter(isCurrency))] : [];
}

type Latest = { code: CurrencyCode; rate: number; day: string; by: string | null };
/** Each currency's latest rate (a rate is only ever entered for the day it is entered on, so none is in the future). */
async function latestRates(db: DbOrTx): Promise<Map<CurrencyCode, Latest>> {
  const rows = await db
    .select({
      code: t.exchangeRates.currency,
      rate: t.exchangeRates.etbPerUnit,
      day: t.exchangeRates.day,
      by: t.users.name,
    })
    .from(t.exchangeRates)
    .leftJoin(t.users, eq(t.users.id, t.exchangeRates.enteredBy))
    .where(
      sql`(${t.exchangeRates.currency}, ${t.exchangeRates.day}) in (select e.currency, max(e.day) from exchange_rates e group by e.currency)`,
    );
  const out = new Map<CurrencyCode, Latest>();
  for (const r of rows) if (isCurrency(r.code)) out.set(r.code, { ...r, code: r.code, rate: Number(r.rate) });
  return out;
}

/** What the website converts with: the offered currencies that have a rate, in their order. */
export async function publicRates(db: DbOrTx): Promise<Rate[]> {
  const [offered, latest] = await Promise.all([offeredCurrencies(db), latestRates(db)]);
  return offered.flatMap((code) => {
    const r = latest.get(code);
    return r ? [{ code, rate: r.rate, day: r.day }] : [];
  });
}

/** The latest rate of one currency, offered or not (the project page's USD payment plan), or null. */
export async function latestRate(db: DbOrTx, code: CurrencyCode): Promise<Rate | null> {
  const r = (await latestRates(db)).get(code);
  return r ? { code, rate: r.rate, day: r.day } : null;
}

/** The screen. */
export async function loadRates(db: DbOrTx, user: CrmUser, now = new Date()): Promise<RatesData> {
  const today = addisDate(now);
  const since = addisDate(new Date(now.getTime() - HISTORY_DAYS * DAY_MS));
  const [offered, latest, past] = await Promise.all([
    offeredCurrencies(db),
    latestRates(db),
    db
      .select({
        code: t.exchangeRates.currency,
        rate: t.exchangeRates.etbPerUnit,
        day: t.exchangeRates.day,
        by: t.users.name,
      })
      .from(t.exchangeRates)
      .leftJoin(t.users, eq(t.users.id, t.exchangeRates.enteredBy))
      .where(gte(t.exchangeRates.day, since))
      .orderBy(desc(t.exchangeRates.day), t.exchangeRates.currency),
  ]);
  // Listed: the currencies on the website first, in their order; then the others that have a rate.
  const codes = [...offered, ...CURRENCY_CODES.filter((c) => latest.has(c) && !offered.includes(c))];
  const rows: RateRow[] = codes.map((code) => {
    const r = latest.get(code);
    const who = r?.by ? ` by ${shortName(r.by)}` : '';
    return {
      code,
      name: CURRENCIES[code],
      offered: offered.includes(code),
      rate: r?.rate ?? null,
      day: r?.day ?? null,
      today: r?.day === today,
      when: !r ? 'no rate yet' : r.day === today ? `today${who}` : `${dayText(r.day)}${who}`,
    };
  });

  const days = new Map<string, RateHistoryRow & { people: Set<string> }>();
  for (const r of past) {
    if (!isCurrency(r.code)) continue;
    let row = days.get(r.day);
    if (!row) days.set(r.day, (row = { day: r.day, label: dayText(r.day), rates: {}, by: '', people: new Set() }));
    row.rates[r.code] = Number(r.rate);
    if (r.by) row.people.add(shortName(r.by));
  }
  const history = [...days.values()].map(({ people, ...row }) => ({ ...row, by: [...people].join(', ') }));
  return {
    today,
    todayLabel: dayText(today),
    rows,
    addable: CURRENCY_CODES.filter((c) => !codes.includes(c)).map((code) => ({ code, name: CURRENCIES[code] })),
    historyCodes: CURRENCY_CODES.filter((c) => history.some((h) => h.rates[c] !== undefined)),
    history,
    canEdit: can(user, 'catalogue.edit'),
  };
}

const bodySchema = z
  .object({
    rates: z.record(z.string(), z.number()),
    offered: z.array(z.string()).max(CURRENCY_CODES.length),
  })
  .partial()
  .strict();

/** "Save today's rates": the rates typed for today and the currencies the website offers. */
export async function saveRates(db: Database, user: CrmUser, body: unknown, now = new Date()): Promise<RatesOutcome> {
  if (!can(user, 'catalogue.edit')) return FORBIDDEN;
  const parsed = bodySchema.safeParse(body ?? {});
  if (!parsed.success) return invalid('These rates could not be read: reload the page and try again.');
  const errors: Record<string, string> = {};
  const typed = new Map<CurrencyCode, number>();
  for (const [code, rate] of Object.entries(parsed.data.rates ?? {})) {
    if (!isCurrency(code)) return invalid(`“${code}” is not a currency the website can show.`);
    if (!validRate(rate)) errors[`rate:${code}`] = `Enter what 1 ${code} is worth in birr (for example 164).`;
    else typed.set(code, roundRate(rate));
  }
  const offered = parsed.data.offered === undefined ? undefined : [...new Set(parsed.data.offered)];
  for (const code of offered ?? []) {
    if (!isCurrency(code)) return invalid(`“${code}” is not a currency the website can show.`);
  }
  if (Object.keys(errors).length) return invalid(Object.values(errors)[0]!, errors);
  const today = addisDate(now);

  const done = await db.transaction(async (tx): Promise<RatesOutcome | { saved: Rate[]; offer: boolean }> => {
    const todays = await tx.select().from(t.exchangeRates).where(eq(t.exchangeRates.day, today)).for('update');
    const [setting] = await tx
      .select({ content: t.siteSettings.content })
      .from(t.siteSettings)
      .where(eq(t.siteSettings.key, SETTING))
      .for('update');
    const latest = await latestRates(tx);
    const before = await offeredCurrencies(tx);
    const next = (offered as CurrencyCode[] | undefined) ?? before;

    // A currency goes on the website with a rate: the one typed now, or its latest.
    for (const code of next) {
      if (!typed.has(code) && !latest.has(code)) {
        return invalid(`Enter the rate of ${code} before it goes on the website.`, {
          [`rate:${code}`]: `Enter what 1 ${code} is worth in birr.`,
        });
      }
    }

    const saved: Rate[] = [];
    for (const [code, rate] of typed) {
      const row = todays.find((r) => r.currency === code);
      if (row && Number(row.etbPerUnit) === rate) continue;
      await tx
        .insert(t.exchangeRates)
        .values({
          currency: code,
          day: today,
          etbPerUnit: rate,
          enteredBy: user.actor.id,
          createdAt: now,
          updatedAt: now,
        })
        .onDuplicateKeyUpdate({ set: { etbPerUnit: rate, enteredBy: user.actor.id, updatedAt: now } });
      const was = latest.get(code);
      await audit(tx, {
        actorId: user.actor.id,
        action: 'exchange_rate.set',
        entity: 'exchange_rate',
        entityId: `${code} ${today}`,
        before: was ? { rate: was.rate, day: was.day } : null,
        after: { code, rate, day: today },
        ip: user.ip,
        at: now,
      });
      saved.push({ code, rate, day: today });
    }

    const offer = next.join(',') !== before.join(',');
    if (offer) {
      const content = { ...((setting?.content ?? {}) as object), offered: next };
      await tx
        .insert(t.siteSettings)
        .values({ key: SETTING, content, updatedBy: user.actor.id, createdAt: now, updatedAt: now })
        .onDuplicateKeyUpdate({ set: { content, draft: null, updatedBy: user.actor.id, updatedAt: now } });
      await audit(tx, {
        actorId: user.actor.id,
        action: 'currency.offered',
        entity: 'site_setting',
        entityId: SETTING,
        before: { offered: before },
        after: { offered: next },
        ip: user.ip,
        at: now,
      });
    }
    return { saved, offer };
  });
  if ('ok' in done) return done;
  if (!done.saved.length && !done.offer) {
    return { ok: true, unchanged: true, message: 'Nothing to save: these are already today’s rates.' };
  }
  revalidator([RATES_TAG]);
  const parts = [
    done.saved.length ? `Rates of ${dayText(today)} saved: ${done.saved.map(rateLine).join(' · ')}` : '',
    done.offer ? 'the website’s currency list updated' : '',
  ].filter(Boolean);
  const text = parts.join(' · ');
  return { ok: true, message: `${text[0]!.toUpperCase()}${text.slice(1)}.` };
}
