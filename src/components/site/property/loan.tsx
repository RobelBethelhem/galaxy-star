'use client';
/** @jsxImportSource @/lib/copy */
// The property page's loan calculator (an addition at the owner's request, 12 Nov 2026: "if a home can be bought with a
// loan, the system calculates the installments and the buyer can download them"). It shows only for a home whose
// listing says so in the CRM (Website listings › Details › "Can be bought with a loan"), with that listing's own
// terms: the lowest down payment, the longest term and the yearly interest; never assumed ones.
// Built from the design's own classes: a `.panel` like the page's other sections, with Home's payment plan
// calculator's parts (`label.fld` + range inputs, `.out` tiles, `span.mini`). The amounts follow the unit type chosen
// on the page. The schedule downloads as Excel or CSV (GET /api/properties/<id>/loan-schedule), in birr and, when the
// visitor chose a currency, also in it.
import { useState, type MouseEvent } from 'react';
import { savedCurrency } from '@/lib/currency-boot';
import { loanPlan, rateText, withinTerms, type LoanTerms } from '@/lib/loan';
import { etbFull } from '@/lib/site/property-page';
import { useChosenUnit } from './state';

/** The highest down payment the slider offers (something is left to borrow). */
const MAX_DOWN = 90;

export function LoanCalculator({ terms }: { terms: LoanTerms }) {
  const { chosen, listingId, unit } = useChosenUnit();
  const [down, setDown] = useState(terms.minDownPercent);
  const [years, setYears] = useState(terms.maxYears);
  if (chosen.price === null || chosen.status !== 'available') return null;

  const choice = withinTerms(terms, down, years);
  const plan = loanPlan({ priceEtb: chosen.price, ...choice, ratePercent: terms.ratePercent });
  const maxDown = Math.max(terms.minDownPercent, MAX_DOWN);
  const file = (format: 'xlsx' | 'csv') =>
    `/api/properties/${listingId}/loan-schedule?unit=${unit}&down=${choice.downPercent}&years=${choice.years}&format=${format}`;
  // The schedule also in the currency the visitor is looking at (the header's currency list): the link is completed
  // as it is clicked (the page itself is the same for every visitor).
  const withCurrency = (format: 'xlsx' | 'csv') => (e: MouseEvent<HTMLAnchorElement>) => {
    const currency = savedCurrency();
    e.currentTarget.href = currency ? `${file(format)}&currency=${currency}` : file(format);
  };

  return (
    <section className="panel" id="loan" aria-labelledby="loan-h" data-qa-extra="loan">
      <h2 id="loan-h" className="h3">
        Loan calculator
      </h2>
      <p className="t-ink2" style={{ margin: '0', fontSize: '16px', lineHeight: '1.8' }}>
        {terms.ratePercent > 0
          ? `This home can be bought with a loan: from ${terms.minDownPercent}% down, over up to ${terms.maxYears} ${terms.maxYears === 1 ? 'year' : 'years'}, at ${rateText(terms.ratePercent)} interest a year.`
          : `This home can be bought in installments without interest: from ${terms.minDownPercent}% down, over up to ${terms.maxYears} ${terms.maxYears === 1 ? 'year' : 'years'}.`}
      </p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '20px' }}>
        <label className="fld">
          {`Down payment · ${choice.downPercent}%`}
          <input
            type="range"
            min={terms.minDownPercent}
            max={maxDown}
            step={terms.minDownPercent % 5 === 0 ? 5 : 1}
            value={choice.downPercent}
            disabled={maxDown === terms.minDownPercent}
            onChange={(e) => setDown(Number(e.currentTarget.value))}
          />
        </label>
        <label className="fld">
          {`Term · ${choice.years} ${choice.years === 1 ? 'year' : 'years'}`}
          <input
            type="range"
            min={1}
            max={terms.maxYears}
            step={1}
            value={choice.years}
            disabled={terms.maxYears === 1}
            onChange={(e) => setYears(Number(e.currentTarget.value))}
          />
        </label>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
        <div className="out">
          <span className="mini">Down payment</span>
          <span className="disp" style={{ fontSize: '20px' }}>
            {etbFull(plan.down)}
          </span>
        </div>
        <div className="out">
          <span className="mini">Loan</span>
          <span className="disp" style={{ fontSize: '20px' }}>
            {etbFull(plan.loan)}
          </span>
        </div>
        <div className="out" style={{ borderColor: 'var(--gold-line)' }}>
          <span className="mini">Monthly installment</span>
          <span className="disp t-gold" style={{ fontSize: '20px' }}>
            {etbFull(plan.monthly)}
          </span>
        </div>
        <div className="out">
          <span className="mini">{terms.ratePercent > 0 ? 'Interest in all' : 'Total to pay'}</span>
          <span className="disp" style={{ fontSize: '20px' }}>
            {etbFull(terms.ratePercent > 0 ? plan.totalInterest : plan.totalPaid)}
          </span>
        </div>
      </div>
      <span className="mini">
        {`${plan.months} monthly installments for the ${chosen.name}. An estimate, not an offer: the final terms are confirmed in writing.`}
      </span>
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
        <a className="btn btn-ghost btn-sm" href={file('xlsx')} onClick={withCurrency('xlsx')} download>
          Download the schedule (Excel)
        </a>
        <a className="btn btn-ghost btn-sm" href={file('csv')} onClick={withCurrency('csv')} download>
          Download as CSV
        </a>
      </div>
    </section>
  );
}
