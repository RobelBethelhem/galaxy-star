'use client';
/** @jsxImportSource @/lib/copy */
// The panes that follow the chosen unit type (Projects.dc.html `pv.units`, `pv.u`, `pv.unitTabs`, `paySegs`,
// `sched`): Units & floor plans (the unit-type cards with their availability from units.status, and the chosen
// type's floor plan, one tab per floor for villas and townhouses) and Payment plan (the calculator: unit type, ETB or
// USD at the settings' sample rate, the plan's bar and schedule).
import type { CSSProperties } from 'react';
import { ChromeLink } from '@/components/site/chrome/chrome-link';
import { PlanDrawing } from '@/components/site/plan-drawing';
import { localizeHref } from '@/lib/site/l10n';
import { paneProps, paymentView, planAria, unitCard, unitFacts, type Currency } from '@/lib/site/project-page';
import { unitsLeftText } from '@/lib/site/project-search';
import { useChosenUnit } from './state';

const HEAD_STYLE: CSSProperties = { display: 'flex', flexDirection: 'column', gap: '10px' };
const H2_STYLE: CSSProperties = { fontSize: 'clamp(22px, 2.3vw, 32px)' };
const SCHEDULE_COLUMNS: CSSProperties = {
  gridTemplateColumns: 'minmax(0, 1.6fr) minmax(0, 1.6fr) minmax(0, 1fr)',
};

export function UnitsPane() {
  const v = useChosenUnit();
  const { u, plan, floorIndex } = v;
  const units = v.data.units;
  const facts = u ? unitFacts(u) : null;
  return (
    <div {...paneProps('units')}>
      <div style={HEAD_STYLE}>
        <span className="kicker">Units &amp; floor plans</span>
        <h2 className="h3" style={H2_STYLE}>
          {`${units.length} unit types · ${unitsLeftText(v.data.project)} available`}
        </h2>
        <span className="mini">Choose a unit type to see its floor plan, size and starting price.</span>
      </div>
      <div className="ut">
        {units.map((x, i) => {
          const card = unitCard(x);
          const on = i === v.index;
          return (
            <button
              key={x.label}
              type="button"
              className={`utc${on ? ' on' : ''}${card.soldOut ? ' so' : ''}`}
              onClick={() => v.pickUnit(i)}
              aria-pressed={on}
            >
              <span className="nm">{x.label}</span>
              <span className="sm">{`${x.m2} m² · ${card.left}`}</span>
              <span className="pr">{card.price}</span>
              <span className="avm" style={{ '--p': `${card.percent}%` } as CSSProperties}>
                <i />
              </span>
            </button>
          );
        })}
      </div>
      {u && facts && (
        <section className="panel" aria-labelledby="pv-fp">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              gap: '12px',
              flexWrap: 'wrap',
              alignItems: 'center',
            }}
          >
            <h3 id="pv-fp" className="h3" style={{ fontSize: '20px' }}>
              {`Floor plan · ${u.label}`}
            </h3>
            <span className="mini">{u.plans.length > 1 ? 'Switch between floors' : 'Single level'}</span>
          </div>
          {u.plans.length > 1 && (
            <div className="ptabs" role="tablist" aria-label="Floor">
              {u.plans.map((f, i) => (
                <button
                  key={f.floorPlanId}
                  type="button"
                  role="tab"
                  aria-selected={i === floorIndex}
                  className={i === floorIndex ? 'ptab on' : 'ptab'}
                  onClick={() => v.pickFloor(i)}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 24px', fontSize: '14px' }}>
            <span className="t-muted">
              Size: <strong className="t-ink">{`${u.m2} m²`}</strong>
            </span>
            <span className="t-muted">
              Available: <strong className="t-ink">{facts.available}</strong>
            </span>
            <span className="t-muted">
              From: <strong className="t-gold">{facts.price}</strong>
            </span>
          </div>
          {plan?.drawing && <PlanDrawing drawing={plan.drawing} alt={planAria(u, plan)} />}
          {plan && !plan.drawing && plan.rooms.length > 0 && (
            <div className="plan" role="img" aria-label={planAria(u, plan)}>
              {plan.rooms.map((r, i) => (
                <div
                  key={`${plan.floorPlanId}-${i}`}
                  className="room"
                  style={{ gridColumn: r.column, gridRow: r.row, animationDelay: `${(i * 0.05).toFixed(2)}s` }}
                >
                  <span className="n">{r.name}</span>
                  <span className="a">{`${r.areaM2} m²`}</span>
                </div>
              ))}
            </div>
          )}
          <div
            style={{
              display: 'flex',
              gap: '10px',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <span className="mini">Indicative layout. Approved plans are shared during verification.</span>
            <span style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={v.goPay}>
                See payment plan
              </button>
              <button type="button" className="btn btn-gold btn-sm" onClick={v.askUnit}>
                Enquire about this unit
              </button>
            </span>
          </div>
        </section>
      )}
      <ChromeLink className="lnk" href={localizeHref('/properties', v.locale)}>
        See individual homes for sale on the Properties page →
      </ChromeLink>
    </div>
  );
}

const CURRENCIES: Currency[] = ['ETB', 'USD'];

export function PaymentPane() {
  const v = useChosenUnit();
  const { u } = v;
  const view = paymentView(v.data.project, { priceEtb: u?.priceEtb ?? null }, v.currency, v.data.usd);
  return (
    <div {...paneProps('pay')}>
      <div style={HEAD_STYLE}>
        <span className="kicker">Payment plan</span>
        <h2 className="h3" style={H2_STYLE}>
          {view.title}
        </h2>
        <p className="t-body" style={{ margin: '0', lineHeight: '1.75', maxWidth: '720px' }}>
          {view.note}
        </p>
      </div>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '12px',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div className="ptabs" role="group" aria-label="Unit type">
          {v.data.units.map((x, i) => (
            <button
              key={x.label}
              type="button"
              className={i === v.index ? 'ptab on' : 'ptab'}
              onClick={() => v.pickUnit(i)}
              aria-pressed={i === v.index}
            >
              {x.label}
            </button>
          ))}
        </div>
        <div className="vt" role="group" aria-label="Currency">
          {CURRENCIES.filter((c) => c === 'ETB' || v.data.usd).map((c) => (
            <button
              key={c}
              type="button"
              className={v.currency === c ? 'on' : undefined}
              onClick={() => v.setCurrency(c)}
              aria-pressed={v.currency === c}
            >
              {c}
            </button>
          ))}
        </div>
      </div>
      <div className="ppbar" aria-hidden="true">
        {view.segments.map((g) => (
          <div key={g.cls} className={g.cls} style={{ flex: `${g.pct} 1 0`, animationDelay: `${g.delay}s` }}>
            <b>{`${g.pct}%`}</b>
            <span>{g.label}</span>
          </div>
        ))}
      </div>
      <div className="panel" style={{ padding: 'clamp(14px, 2.4vw, 24px)', gap: '0', overflowX: 'auto' }}>
        <div className="tbl" style={{ minWidth: '520px' }}>
          <div className="trow th" style={SCHEDULE_COLUMNS}>
            <span>Milestone</span>
            <span>When</span>
            <span className="r">Amount</span>
          </div>
          {view.schedule.map((r) => (
            <div key={r.milestone} className="trow" style={SCHEDULE_COLUMNS}>
              <strong>{r.milestone}</strong>
              <span className="t-muted">{r.when}</span>
              <span className="r">{r.amount}</span>
            </div>
          ))}
          <div className="trow tf" style={SCHEDULE_COLUMNS}>
            <span>{`Total · ${u?.label ?? ''}`}</span>
            <span className="t-muted" style={{ fontWeight: '600' }}>
              {view.rateNote}
            </span>
            <span className="r t-gold">{view.total}</span>
          </div>
        </div>
      </div>
      <div className="hl-list">
        <div>
          <span className="tick">✓</span>
          <span>The schedule is written into your sale contract.</span>
        </div>
        <div>
          <span className="tick">✓</span>
          <span>Diaspora buyers can pay in USD from abroad.</span>
        </div>
        <div>
          <span className="tick">✓</span>
          <span>No interest on installments during construction.</span>
        </div>
      </div>
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-gold" onClick={v.askPlan}>
          Send me this payment plan
        </button>
        <ChromeLink className="btn btn-ghost" href={localizeHref('/diaspora', v.locale)}>
          Buying from abroad?
        </ChromeLink>
      </div>
    </div>
  );
}
