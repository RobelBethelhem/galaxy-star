'use client';
/** @jsxImportSource @/lib/copy */
// The parts of the property page that follow the chosen unit type (Property.dc.html `u`, `units`, `planTabs`): the
// price line, the key facts, the "Choose a unit type" picker and the floor plans. Each renders exactly the design's
// markup for its part; the rest of the page is server-rendered around them.
import { etbFull, monthlyEtb, planAria, priceFull, unitCardLine, type PropertyUnit } from '@/lib/site/property-page';
import { STATUS_BADGE } from '@/lib/site/listing-text';
import { PlanDrawing } from '@/components/site/plan-drawing';
import { useChosenUnit, useProperty } from './state';

/** The price and the 24-month plan's monthly figure (`u.priceFull`, `u.monthly`). */
export function UnitPrice() {
  const { chosen: u } = useChosenUnit();
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px 28px', alignItems: 'baseline' }}>
      <span className="price" style={{ fontSize: '30px' }}>
        {priceFull(u)}
      </span>
      {u.plan && u.price !== null && (
        <span className="t-muted" style={{ fontSize: '15px' }}>
          {`or ${etbFull(monthlyEtb(u.price))} / month on the 24-month plan`}
        </span>
      )}
    </div>
  );
}

/** Bedrooms, bathrooms, size, floor (from the chosen unit type), parking and title. */
export function KeyFacts({ parking }: { parking: string | null }) {
  const { chosen: u } = useChosenUnit();
  const facts: [string, string][] = [
    ['Bedrooms', u.beds],
    ['Bathrooms', u.baths],
    ['Size', `${u.m2} m²`],
    ...(u.floor ? [['Floor', u.floor] as [string, string]] : []),
    ...(parking ? [['Parking', parking] as [string, string]] : []),
  ];
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px' }}>
      {facts.map(([k, v]) => (
        <div key={k} className="kf">
          <span className="k">{k}</span>
          <span className="v">{v}</span>
        </div>
      ))}
      <div className="kf">
        <span className="k">Title</span>
        <span className="v t-ok">Verified</span>
      </div>
    </div>
  );
}

/** "Choose a unit type": every unit type of the project, its size, price and availability (units.status). */
export function UnitPicker() {
  const p = useProperty();
  return (
    <section className="panel" aria-labelledby="units-h">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
          alignItems: 'center',
        }}
      >
        <h2 id="units-h" className="h3">
          Choose a unit type
        </h2>
        <span className="mini" style={{ display: 'inline-flex', gap: '8px', alignItems: 'center' }}>
          <span
            style={{
              width: '8px',
              height: '8px',
              borderRadius: '50%',
              background: 'var(--ok)',
              animation: 'pulseGr 2s infinite',
            }}
          />
          Availability updates live from inventory
        </span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px' }}>
        {p.units.map((x, i) => (
          <UnitCard key={x.name} unit={x} on={i === p.unit} pick={() => p.pickUnit(i)} />
        ))}
      </div>
    </section>
  );
}

function UnitCard({ unit: x, on, pick }: { unit: PropertyUnit; on: boolean; pick: () => void }) {
  const badge = STATUS_BADGE[x.status];
  return (
    <button type="button" className={on ? 'unit on' : 'unit'} onClick={pick} aria-pressed={on}>
      <span style={{ fontSize: '15px', fontWeight: '800' }}>{x.name}</span>
      <span className="t-muted" style={{ fontSize: '13px' }}>
        {unitCardLine(x)}
      </span>
      <span className={badge.cls} style={{ marginTop: '6px', alignSelf: 'flex-start' }}>
        {badge.label}
      </span>
    </button>
  );
}

/**
 * "Floor plans · 3 bed": a tab per unit type (the same choice as the picker), or, for a villa or townhouse, a tab per
 * floor of the chosen type; the indicative plan (floor_plans rooms on the design's 6 × 4 grid).
 */
export function FloorPlans() {
  const p = useChosenUnit();
  const { chosen: u, floors, plan } = p;
  const tabs = floors
    ? u.plans.map((f, i) => ({ key: f.floorPlanId, label: `${f.label} · ${f.m2} m²`, on: f === plan, i }))
    : p.units.map((x, i) => ({ key: x.name, label: `${x.name} · ${x.m2} m²`, on: i === p.unit, i }));
  return (
    <section className="panel" aria-labelledby="fp-h">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
          alignItems: 'center',
        }}
      >
        <h2 id="fp-h" className="h3">
          {`Floor plans · ${u.name}`}
        </h2>
        <a className="lnk" href="#enquire">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 3v12M7 10l5 5 5-5M5 21h14" />
          </svg>
          Download plan (PDF)
        </a>
      </div>
      <div className="ptabs" role="tablist" aria-label="Choose a floor plan">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={t.on}
            className={t.on ? 'ptab on' : 'ptab'}
            onClick={() => (floors ? p.pickFloor(t.i) : p.pickUnit(t.i, true))}
          >
            {t.label}
          </button>
        ))}
      </div>
      {plan?.drawing && <PlanDrawing drawing={plan.drawing} alt={planAria(u, plan, floors)} />}
      {plan && !plan.drawing && plan.rooms.length > 0 && (
        <div className="plan" role="img" aria-label={planAria(u, plan, floors)}>
          {plan.rooms.map((r, i) => (
            <div
              key={`${plan.floorPlanId}-${i}`}
              className="room"
              style={{ gridColumn: r.column, gridRow: r.row, animationDelay: `${(i * 0.06).toFixed(2)}s` }}
            >
              <span className="n">{r.name}</span>
              <span className="a">{`${r.areaM2} m²`}</span>
            </div>
          ))}
        </div>
      )}
      <span className="mini">
        {plan?.drawing
          ? 'Approved plans are shared during the verification step.'
          : 'Indicative layout. Approved plans are shared during the verification step.'}
      </span>
    </section>
  );
}
