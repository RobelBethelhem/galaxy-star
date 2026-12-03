'use client';
/** @jsxImportSource @/lib/copy */
// The search hero's box and category tabs (Properties.dc.html `.qbox`, `.cat-tabs`): the text search filters as you
// type, each tab shows how many homes it would match with the other filters (`cats[].n`).
import { matches, TYPE_TABS } from '@/lib/site/property-search';
import { useProperties } from './state';

export function HeroSearch() {
  const { data, filters, setFilters, setQuery, saved, savedOnly } = useProperties();
  const ctx = { saved, savedOnly };
  return (
    <>
      <label className="qbox rise d3">
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden="true"
          style={{ color: 'var(--gold-ink)', flex: 'none' }}
        >
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-4-4" />
        </svg>
        <span className="sr">Search by area, project or listing ID</span>
        <input
          type="search"
          placeholder="Search Bole, Sarbet, villa, GS-P-0142…"
          value={filters.q}
          onChange={(e) => setQuery(e.target.value)}
        />
        <a className="btn btn-gold" href="#results">
          Search
        </a>
      </label>
      <div className="cat-tabs rise d4" role="tablist" aria-label="Property type">
        {TYPE_TABS.map(([key, label, icon]) => {
          const on = filters.type === key;
          const n = data.listings.filter(
            (l) => (key === 'all' || l.category === key) && matches(l, filters, ctx, true),
          ).length;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={on}
              className={on ? 'cat on' : 'cat'}
              onClick={() => setFilters({ type: key })}
            >
              <svg
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d={icon} />
              </svg>
              {`${label} `}
              <span className="n">{n}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}
