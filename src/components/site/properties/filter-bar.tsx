'use client';
/** @jsxImportSource @/lib/copy */
// The sticky filter bar (Properties.dc.html `.fbar`): area, price range, bedrooms, "More filters" (bathrooms, size,
// completion, payment plan, include sold, amenities), sort, view, the compare and saved buttons, and "Save search".
// Every filter, the sort and the view are written to the URL (state.tsx).
import { PROPERTY_AMENITIES, type PropertyFilters } from '@/lib/site/property-query';
import { moreFiltersCount } from '@/lib/site/property-search';
import { useProperties } from './state';

const MIN_PRICES: [number, string][] = [
  [0, 'Min price'],
  [5, 'ETB 5M+'],
  [10, 'ETB 10M+'],
  [20, 'ETB 20M+'],
  [30, 'ETB 30M+'],
  [50, 'ETB 50M+'],
];
const MAX_PRICES: [number, string][] = [
  [0, 'Max price'],
  [10, 'Up to 10M'],
  [15, 'Up to 15M'],
  [20, 'Up to 20M'],
  [30, 'Up to 30M'],
  [50, 'Up to 50M'],
  [70, 'Up to 70M'],
];
const BEDS: [number, string][] = [
  [-1, 'Any'],
  [0, 'Studio'],
  [1, '1+'],
  [2, '2+'],
  [3, '3+'],
  [4, '4+'],
  [5, '5+'],
];
const BATHS: [number, string][] = [
  [0, 'Any'],
  [1, '1+'],
  [2, '2+'],
  [3, '3+'],
  [4, '4+'],
];
const SIZES: [number, string][] = [
  [0, 'Any size'],
  [50, '50 m²+'],
  [100, '100 m²+'],
  [150, '150 m²+'],
  [250, '250 m²+'],
  [400, '400 m²+'],
];
const COMPLETION: [PropertyFilters['completion'], string][] = [
  ['any', 'Any'],
  ['ready', 'Ready to move'],
  ['off-plan', 'Off-plan'],
];
const SORTS: [PropertyFilters['sort'], string][] = [
  ['new', 'Newest first'],
  ['price-asc', 'Price: low to high'],
  ['price-desc', 'Price: high to low'],
  ['size', 'Largest first'],
];
const VIEWS: [PropertyFilters['view'], string, string][] = [
  ['grid', 'Grid', 'M3 3h8v8H3zM13 3h8v8h-8zM3 13h8v8H3zM13 13h8v8h-8z'],
  ['list', 'List', 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01'],
  ['map', 'Map', 'M9 4L3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14'],
];

/** The design's options, plus the URL's own value when it is not one of them (e.g. Home's "40M +" budget). */
function withValue(options: [number, string][], value: number, label: (v: number) => string): [number, string][] {
  return options.some(([v]) => v === value) ? options : [...options, [value, label(value)]];
}

/** The bedroom and bathroom chips (`.bchips`). */
function Chips({
  label,
  options,
  value,
  onPick,
}: {
  label: string;
  options: [number, string][];
  value: number;
  onPick: (v: number) => void;
}) {
  return (
    <div className="bchips" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button
          key={v}
          type="button"
          className={value === v ? 'on' : undefined}
          onClick={() => onPick(v)}
          aria-pressed={value === v}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

export function FilterBar() {
  const p = useProperties();
  const { filters: f, setFilters } = p;
  const moreCount = moreFiltersCount(f);
  const savedCount = Object.keys(p.saved).filter((k) => p.saved[k]).length;
  return (
    <div className="fbar">
      <div className="fbar-in" role="group" aria-label="Filters">
        <label>
          <span className="sr">Location</span>
          <select className="fsel" value={f.area} onChange={(e) => setFilters({ area: e.target.value })}>
            <option value="">All areas</option>
            {p.data.areas.map((a) => (
              <option key={a.slug} value={a.slug}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="sr">Minimum price</span>
          <select
            className="fsel"
            value={String(f.min)}
            onChange={(e) => setFilters({ min: Number(e.target.value) || 0 })}
          >
            {withValue(MIN_PRICES, f.min, (v) => `ETB ${v}M+`).map(([v, text]) => (
              <option key={v} value={String(v)}>
                {text}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="sr">Maximum price</span>
          <select
            className="fsel"
            value={String(f.max)}
            onChange={(e) => setFilters({ max: Number(e.target.value) || 0 })}
          >
            {withValue(MAX_PRICES, f.max, (v) => `Up to ${v}M`).map(([v, text]) => (
              <option key={v} value={String(v)}>
                {text}
              </option>
            ))}
          </select>
        </label>
        <Chips label="Bedrooms" options={BEDS} value={f.beds} onPick={(beds) => setFilters({ beds })} />
        <button type="button" className={p.more ? 'fbtn on' : 'fbtn'} onClick={p.toggleMore} aria-expanded={p.more}>
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
            <circle cx="16" cy="6" r="2" />
            <circle cx="10" cy="12" r="2" />
            <circle cx="18" cy="18" r="2" />
          </svg>
          More filters
          {moreCount > 0 && <span className="dotc">{moreCount}</span>}
        </button>
        <span style={{ flex: '1 1 0' }} />
        <label className="hide-m">
          <span className="sr">Sort</span>
          <select
            className="fsel"
            value={f.sort}
            onChange={(e) => setFilters({ sort: e.target.value as PropertyFilters['sort'] })}
          >
            {SORTS.map(([v, text]) => (
              <option key={v} value={v}>
                {text}
              </option>
            ))}
          </select>
        </label>
        <div className="vt" role="group" aria-label="View">
          {VIEWS.map(([v, text, icon]) => (
            <button
              key={v}
              type="button"
              className={f.view === v ? 'on' : undefined}
              onClick={() => {
                p.setHover('');
                setFilters({ view: v });
              }}
              aria-pressed={f.view === v}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d={icon} />
              </svg>
              {text}
            </button>
          ))}
        </div>
        <button type="button" className={p.compare.length ? 'fbtn hide-m on' : 'fbtn hide-m'} onClick={p.openCompare}>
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
            <path d="M9 4v16M15 4v16M4 8h5M15 16h5M4 16h5M15 8h5" />
          </svg>
          {`Compare · ${p.compare.length}`}
        </button>
        <button
          type="button"
          className={p.savedOnly ? 'fbtn hide-m on' : 'fbtn hide-m'}
          onClick={p.toggleSavedOnly}
          aria-pressed={p.savedOnly}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />
          </svg>
          {`Saved · ${savedCount}`}
        </button>
        <button type="button" className="btn btn-gold btn-sm" onClick={p.openSave}>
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
            <path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0" />
          </svg>
          Save search
        </button>
      </div>
      {p.more && (
        <div className="more">
          <div className="grp">
            <span>Bathrooms</span>
            <Chips label="Bathrooms" options={BATHS} value={f.baths} onPick={(baths) => setFilters({ baths })} />
          </div>
          <div className="grp">
            <span>Size</span>
            <label>
              <span className="sr">Minimum size</span>
              <select
                className="fsel"
                value={String(f.size)}
                onChange={(e) => setFilters({ size: Number(e.target.value) || 0 })}
              >
                {withValue(SIZES, f.size, (v) => `${v} m²+`).map(([v, text]) => (
                  <option key={v} value={String(v)}>
                    {text}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="grp">
            <span>Completion</span>
            <div className="tick-row">
              {COMPLETION.map(([v, text]) => (
                <button
                  key={v}
                  type="button"
                  className={f.completion === v ? 'tchip on' : 'tchip'}
                  onClick={() => setFilters({ completion: v })}
                  aria-pressed={f.completion === v}
                >
                  {text}
                </button>
              ))}
            </div>
          </div>
          <div className="grp">
            <span>Buying options</span>
            <div className="tick-row">
              <button
                type="button"
                className={f.plan ? 'tchip on' : 'tchip'}
                onClick={() => setFilters({ plan: !f.plan })}
                aria-pressed={f.plan}
              >
                Payment plan available
              </button>
              <button
                type="button"
                className={f.sold ? 'tchip on' : 'tchip'}
                onClick={() => setFilters({ sold: !f.sold })}
                aria-pressed={f.sold}
              >
                Include sold
              </button>
            </div>
          </div>
          <div className="grp" style={{ gridColumn: '1 / -1' }}>
            <span>Amenities</span>
            <div className="tick-row">
              {PROPERTY_AMENITIES.map((a) => {
                const on = f.amenities.includes(a);
                return (
                  <button
                    key={a}
                    type="button"
                    className={on ? 'tchip on' : 'tchip'}
                    onClick={() =>
                      setFilters({
                        amenities: PROPERTY_AMENITIES.filter((x) => (x === a ? !on : f.amenities.includes(x))),
                      })
                    }
                    aria-pressed={on}
                  >
                    {a}
                  </button>
                );
              })}
            </div>
          </div>
          <div
            style={{
              gridColumn: '1 / -1',
              display: 'flex',
              gap: '10px',
              justifyContent: 'flex-end',
              flexWrap: 'wrap',
            }}
          >
            <button type="button" className="btn btn-ghost btn-sm" onClick={p.clearAll}>
              Clear all
            </button>
            <button type="button" className="btn btn-gold btn-sm" onClick={p.toggleMore}>
              {`Show ${p.results.length} results`}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
