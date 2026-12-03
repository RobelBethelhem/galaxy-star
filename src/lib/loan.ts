// A home bought with a loan (Website listings' "Can be bought with a loan"; the property page's loan calculator and its
// downloaded schedule): the down payment, then equal monthly installments of principal and interest on what is left
// (an amortised loan; with no interest, the loan in equal parts). Whole birr throughout: the installment is rounded up
// to the birr and the last one settles the balance, so the schedule always ends at exactly 0.
// The terms are the listing's own (set in the CRM, never assumed): the lowest down payment, the longest term and the
// yearly interest. The visitor chooses a down payment and a term within them.

/** A listing's loan terms as the CRM stores them. */
export type LoanTerms = {
  /** The lowest down payment, in percent of the price (0–95). */
  minDownPercent: number;
  /** The longest term, in years (1–40). */
  maxYears: number;
  /** Interest a year, in percent (0 = interest-free installments). */
  ratePercent: number;
};

export const LOAN_LIMITS = {
  minDown: [0, 95],
  years: [1, 40],
  rate: [0, 60],
  /** The highest down payment the calculator offers. */
  maxDown: 95,
} as const;

export type LoanRow = {
  /** 1 … months. */
  month: number;
  payment: number;
  principal: number;
  interest: number;
  /** What is still owed after this installment. */
  balance: number;
};

export type LoanPlan = {
  priceEtb: number;
  downPercent: number;
  years: number;
  ratePercent: number;
  down: number;
  loan: number;
  months: number;
  /** The regular monthly installment (the last one may be smaller). */
  monthly: number;
  totalInterest: number;
  /** The down payment and every installment. */
  totalPaid: number;
  rows: LoanRow[];
};

/** True when the terms can be offered (the CRM's rules; the website shows the calculator only then). */
export function validTerms(t: LoanTerms | null | undefined): t is LoanTerms {
  if (!t) return false;
  const whole = (n: number) => Number.isFinite(n) && Number.isInteger(n);
  return (
    whole(t.minDownPercent) &&
    t.minDownPercent >= LOAN_LIMITS.minDown[0] &&
    t.minDownPercent <= LOAN_LIMITS.minDown[1] &&
    whole(t.maxYears) &&
    t.maxYears >= LOAN_LIMITS.years[0] &&
    t.maxYears <= LOAN_LIMITS.years[1] &&
    Number.isFinite(t.ratePercent) &&
    t.ratePercent >= LOAN_LIMITS.rate[0] &&
    t.ratePercent <= LOAN_LIMITS.rate[1]
  );
}

/** A visitor's choice kept within the listing's terms (a link edited by hand can't ask for less down or more years). */
export function withinTerms(t: LoanTerms, downPercent: number, years: number): { downPercent: number; years: number } {
  const down = Number.isFinite(downPercent) ? Math.round(downPercent) : t.minDownPercent;
  const y = Number.isFinite(years) ? Math.round(years) : t.maxYears;
  return {
    downPercent: Math.min(LOAN_LIMITS.maxDown, Math.max(t.minDownPercent, down)),
    years: Math.min(t.maxYears, Math.max(1, y)),
  };
}

/** The plan for a price, a down payment and a term, with its schedule month by month. */
export function loanPlan(input: {
  priceEtb: number;
  downPercent: number;
  years: number;
  ratePercent: number;
}): LoanPlan {
  const priceEtb = Math.max(0, Math.round(input.priceEtb));
  const down = Math.round((priceEtb * input.downPercent) / 100);
  const loan = priceEtb - down;
  const months = Math.max(1, Math.round(input.years * 12));
  const r = input.ratePercent / 100 / 12;
  const exact = r > 0 ? (loan * r) / (1 - Math.pow(1 + r, -months)) : loan / months;
  const monthly = loan > 0 ? Math.ceil(exact - 1e-9) : 0;

  const rows: LoanRow[] = [];
  let balance = loan;
  let totalInterest = 0;
  for (let month = 1; month <= months && balance > 0; month++) {
    const interest = Math.round(balance * r);
    // The last installment settles what is left (rounding the installment up makes it the smaller one).
    const last = month === months || balance + interest <= monthly;
    const payment = last ? balance + interest : monthly;
    const principal = payment - interest;
    balance -= principal;
    totalInterest += interest;
    rows.push({ month, payment, principal, interest, balance });
  }
  return {
    priceEtb,
    downPercent: input.downPercent,
    years: input.years,
    ratePercent: input.ratePercent,
    down,
    loan,
    months: rows.length || months,
    monthly,
    totalInterest,
    totalPaid: down + rows.reduce((a, x) => a + x.payment, 0),
    rows,
  };
}

/** "16.5%" / "16%": the yearly interest as the website and the schedule show it. */
export const rateText = (ratePercent: number) => `${Number(ratePercent.toFixed(2))}%`;
