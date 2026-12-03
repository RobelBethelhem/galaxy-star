'use client';
/** @jsxImportSource @/lib/copy */
// Home § 2: the search console (Main.dc.html `#search`). The purpose tabs and the four selects become the query of
// the Properties page (HANDOFF §6), so "Search properties" is a real link: /properties?area=bole&type=villa&beds=3&…
// Without JavaScript it still opens /properties.
import { useState } from 'react';
import { ChromeLink } from '@/components/site/chrome/chrome-link';
import { localizeHref, type Locale } from '@/lib/site/l10n';
import { propertiesQuery, type PropertySearch } from '@/lib/site/property-query';

const PURPOSES = [
  ['residence', 'Residence'],
  ['investment', 'Investment'],
  ['commercial', 'Commercial'],
] as const;

/** The selects' options, as designed, with the query value each one sends ('' = any). */
const AREAS = [
  ['', 'Any area'],
  ['bole', 'Bole'],
  ['cmc', 'CMC'],
  ['ayat', 'Ayat'],
  ['sarbet', 'Sarbet'],
  ['kazanchis', 'Kazanchis'],
  ['lebu', 'Lebu'],
  ['old-airport', 'Old Airport'],
] as const;
const TYPES = [
  ['', 'Any type'],
  ['apartment', 'Apartment'],
  ['villa', 'Villa'],
  ['penthouse', 'Penthouse'],
  ['office', 'Office / retail'],
] as const;
const BEDS = [
  [0, 'Any'],
  [1, '1+'],
  [2, '2+'],
  [3, '3+'],
  [4, '4+'],
] as const;
/** ETB millions: [min, max] (0 = open-ended). */
const BUDGETS = [
  [0, 0, 'Any budget'],
  [0, 10, 'Under 10M'],
  [10, 20, '10M – 20M'],
  [20, 40, '20M – 40M'],
  [40, 0, '40M +'],
] as const;

export function SearchConsole({ locale }: { locale: Locale }) {
  const [purpose, setPurpose] = useState<PropertySearch['purpose']>('residence');
  const [area, setArea] = useState(0);
  const [type, setType] = useState(0);
  const [beds, setBeds] = useState(0);
  const [budget, setBudget] = useState(0);

  const href = localizeHref(
    `/properties${propertiesQuery({
      purpose,
      area: AREAS[area]![0],
      type: TYPES[type]![0],
      beds: BEDS[beds]![0],
      min: BUDGETS[budget]![0],
      max: BUDGETS[budget]![1],
    })}`,
    locale,
  );

  return (
    <section className="search-wrap" aria-label="Find a property">
      <div className="wrap">
        <div
          id="search"
          role="search"
          aria-label="Find a property"
          className="glass"
          style={{ padding: '22px', borderRadius: '26px', display: 'flex', flexDirection: 'column', gap: '18px' }}
        >
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            {PURPOSES.map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={id === purpose ? 'tab on' : 'tab'}
                onClick={() => setPurpose(id)}
              >
                {label}
              </button>
            ))}
            <span
              className="t-muted"
              style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '13px' }}
            >
              <span
                style={{
                  width: '8px',
                  height: '8px',
                  borderRadius: '50%',
                  background: 'var(--ok)',
                  animation: 'pulseGr 2s infinite',
                }}
              />
              Live availability from our inventory
            </span>
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
              gap: '12px',
              alignItems: 'end',
            }}
          >
            <label className="fld">
              Location
              <select value={area} onChange={(e) => setArea(Number(e.target.value))}>
                {AREAS.map(([, label], i) => (
                  <option key={label} value={i}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="fld">
              Property type
              <select value={type} onChange={(e) => setType(Number(e.target.value))}>
                {TYPES.map(([, label], i) => (
                  <option key={label} value={i}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="fld">
              Bedrooms
              <select value={beds} onChange={(e) => setBeds(Number(e.target.value))}>
                {BEDS.map(([, label], i) => (
                  <option key={label} value={i}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="fld">
              Budget (ETB)
              <select value={budget} onChange={(e) => setBudget(Number(e.target.value))}>
                {BUDGETS.map(([, , label], i) => (
                  <option key={label} value={i}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <ChromeLink className="btn btn-gold" href={href} style={{ height: '52px', borderRadius: '14px' }}>
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-4-4" />
              </svg>
              Search properties
            </ChromeLink>
          </div>
        </div>
      </div>
    </section>
  );
}
