// What a home's loan schedule says (the file a visitor downloads from the property page's loan calculator;
// src/server/loans/schedule.ts serves it as Excel or CSV): the listing's own terms and the price the page shows, the
// visitor's down payment and term kept within those terms (src/lib/loan.ts), and, with a currency the website offers,
// the installments also in it at the rate named in the file. Pure: no database, no request.
import { BASE_CURRENCY, dayText, fromEtb, isCurrency, rateLine, type Rate } from '@/lib/currency';
import { loanPlan, rateText, withinTerms, type LoanPlan } from '@/lib/loan';
import type { PropertyPageData } from '@/lib/site/property-page';
import type { Cell } from '@/server/xlsx';

export type ScheduleInput = { unit: number; downPercent: number; years: number; currency: string | null };

/** The schedule's rows: the summary, then one line an installment. Numbers stay numbers (Excel sums them). */
export function scheduleRows(
  home: { id: string; title: string; unitName: string },
  plan: LoanPlan,
  rate: Rate | null,
): Cell[][] {
  const money = (v: number): Cell => ({ v, money: true });
  const other = (v: number): Cell => ({ v: Math.round(fromEtb(v, rate!.rate)), money: true });
  const term = `${plan.years} ${plan.years === 1 ? 'year' : 'years'} (${plan.months} monthly installments)`;
  const summary: Cell[][] = [
    [{ v: 'Galaxy Star Real Estate · loan schedule (an estimate)', bold: true }],
    ['Home', `${home.title} (${home.id})`],
    ['Unit type', home.unitName],
    [`Price (${BASE_CURRENCY})`, money(plan.priceEtb)],
    [`Down payment, ${plan.downPercent}% (${BASE_CURRENCY})`, money(plan.down)],
    [`Loan (${BASE_CURRENCY})`, money(plan.loan)],
    ['Term', term],
    ['Interest a year', plan.ratePercent > 0 ? rateText(plan.ratePercent) : 'None (interest-free installments)'],
    [`Monthly installment (${BASE_CURRENCY})`, { v: plan.monthly, money: true, bold: true }],
    [`Interest in all (${BASE_CURRENCY})`, money(plan.totalInterest)],
    [`Total to pay, with the down payment (${BASE_CURRENCY})`, money(plan.totalPaid)],
    ...(rate
      ? ([
          [
            'Exchange rate',
            `${rateLine(rate)} (the rate of ${dayText(rate.day)}). Amounts in ${rate.code} are a conversion at that rate, not the price: prices are set and paid in birr.`,
          ],
          [`Monthly installment (≈ ${rate.code})`, other(plan.monthly)],
          [`Total to pay (≈ ${rate.code})`, other(plan.totalPaid)],
        ] satisfies Cell[][])
      : []),
    ['Note', 'An estimate, not an offer. The final terms are confirmed in writing.'],
    [],
  ];
  const head: Cell[] = [
    'Month',
    `Installment (${BASE_CURRENCY})`,
    `Principal (${BASE_CURRENCY})`,
    `Interest (${BASE_CURRENCY})`,
    `Balance (${BASE_CURRENCY})`,
    ...(rate ? [`Installment (≈ ${rate.code})`, `Balance (≈ ${rate.code})`] : []),
  ].map((v) => ({ v, bold: true }));
  const lines: Cell[][] = plan.rows.map((r) => [
    r.month,
    money(r.payment),
    money(r.principal),
    money(r.interest),
    money(r.balance),
    ...(rate ? [other(r.payment), other(r.balance)] : []),
  ]);
  return [...summary, head, ...lines];
}

/** The plan and the file's rows for a home's page data, or the reason there is none. */
export function scheduleOf(
  data: PropertyPageData | null,
  input: ScheduleInput,
  rates: Rate[],
): { rows: Cell[][]; plan: LoanPlan } | { error: string } {
  if (!data?.loan) return { error: 'This home has no loan schedule.' };
  const unit = data.units[input.unit] ?? data.units[data.unitIndex];
  if (!unit || unit.price === null)
    return { error: 'This home’s price is on request: ask an advisor for its schedule.' };
  const choice = withinTerms(data.loan, input.downPercent, input.years);
  const plan = loanPlan({ priceEtb: unit.price, ...choice, ratePercent: data.loan.ratePercent });
  const rate = (isCurrency(input.currency) && rates.find((r) => r.code === input.currency)) || null;
  return {
    plan,
    rows: scheduleRows({ id: data.id, title: `${data.unitName} at ${data.name}`, unitName: unit.name }, plan, rate),
  };
}
