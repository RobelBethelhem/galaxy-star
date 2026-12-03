'use client';
/** @jsxImportSource @/lib/copy */
// The sticky filter bar (Projects.dc.html `.fbar`): area, project type, handover, starting price, "More filters" (unit
// types in the project, pay during construction, has units available), sort, view, and the saved and compare
// buttons. Every filter, the sort and the view are written to the URL (state.tsx).
import { PROJECT_TYPE_KEYS, UNIT_KEYS, type ProjectFilters } from '@/lib/site/project-query';
import { moreProjectFiltersCount, PROJECT_TYPE_LABEL, UNIT_KEY_LABEL } from '@/lib/site/project-search';
import { HEART_PATH } from '@/components/site/properties/listing-card';
import { useProjects } from './state';

const HANDOVERS: [ProjectFilters['handover'], string][] = [
  ['any', 'Any handover'],
  ['ready', 'Ready now'],
  ['2027', 'Handover 2027'],
  ['2028', '2028 or later'],
];
const PRICES: [number, string][] = [
  [0, 'Any starting price'],
  [10, 'From under 10M'],
  [20, 'From under 20M'],
  [30, 'From under 30M'],
  [60, 'From under 60M'],
];
const SORTS: [ProjectFilters['sort'], string][] = [
  ['featured', 'Featured'],
  ['handover', 'Handover: soonest'],
  ['price', 'Starting price: lowest'],
  ['available', 'Most units available'],
];
const VIEWS: [ProjectFilters['view'], string, string][] = [
  ['grid', 'Grid', 'M3 3h8v8H3zM13 3h8v8h-8zM3 13h8v8H3zM13 13h8v8h-8z'],
  // The Properties page's list view (an addition to Projects.dc.html, marked `data-qa-extra`).
  ['list', 'List', 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01'],
  ['map', 'Map', 'M9 4L3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14'],
];

export function FilterBar() {
  const p = useProjects();
  const { filters: f, setFilters } = p;
  const moreCount = moreProjectFiltersCount(f);
  const savedCount = Object.keys(p.saved).filter((k) => p.saved[k]).length;
  // A starting price the select does not offer (a hand-written URL) is still shown.
  const prices = PRICES.some(([v]) => v === f.max) ? PRICES : [...PRICES, [f.max, `From under ${f.max}M`] as const];
  return (
    <div className="fbar">
      <div className="fbar-in" role="group" aria-label="Filter projects">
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
          <span className="sr">Project type</span>
          <select
            className="fsel"
            value={f.type}
            onChange={(e) => setFilters({ type: e.target.value as ProjectFilters['type'] })}
          >
            <option value="">All types</option>
            {PROJECT_TYPE_KEYS.map((t) => (
              <option key={t} value={t}>
                {PROJECT_TYPE_LABEL[t]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="sr">Handover</span>
          <select
            className="fsel"
            value={f.handover}
            onChange={(e) => setFilters({ handover: e.target.value as ProjectFilters['handover'] })}
          >
            {HANDOVERS.map(([v, text]) => (
              <option key={v} value={v}>
                {text}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="sr">Starting price</span>
          <select
            className="fsel"
            value={String(f.max)}
            onChange={(e) => setFilters({ max: Number(e.target.value) || 0 })}
          >
            {prices.map(([v, text]) => (
              <option key={v} value={String(v)}>
                {text}
              </option>
            ))}
          </select>
        </label>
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
            <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12" />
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
            onChange={(e) => setFilters({ sort: e.target.value as ProjectFilters['sort'] })}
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
              data-qa-extra={v === 'list' ? 'view-list' : undefined}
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
            <path d={HEART_PATH} />
          </svg>
          {`Saved · ${savedCount}`}
        </button>
        <button type="button" className={p.compare.length ? 'fbtn on' : 'fbtn'} onClick={p.openCompare}>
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
      </div>
      {p.more && (
        <div className="more">
          <div className="grp" style={{ gridColumn: '1 / -1' }}>
            <span>Unit types in the project</span>
            <div className="tick-row">
              {UNIT_KEYS.map((k) => {
                const on = f.units.includes(k);
                return (
                  <button
                    key={k}
                    type="button"
                    className={on ? 'tchip on' : 'tchip'}
                    onClick={() =>
                      setFilters({ units: UNIT_KEYS.filter((x) => (x === k ? !on : f.units.includes(x))) })
                    }
                    aria-pressed={on}
                  >
                    {UNIT_KEY_LABEL[k]}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="grp">
            <span>Buying options</span>
            <div className="tick-row">
              <button
                type="button"
                className={f.pay ? 'tchip on' : 'tchip'}
                onClick={() => setFilters({ pay: !f.pay })}
                aria-pressed={f.pay}
              >
                Pay during construction
              </button>
              <button
                type="button"
                className={f.available ? 'tchip on' : 'tchip'}
                onClick={() => setFilters({ available: !f.available })}
                aria-pressed={f.available}
              >
                Has units available
              </button>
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
              {`Show ${p.results.length} projects`}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
