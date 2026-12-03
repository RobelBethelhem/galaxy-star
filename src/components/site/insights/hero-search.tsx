'use client';
/** @jsxImportSource @/lib/copy */
// The search hero's box and category tabs (Insights.dc.html `.qbox`, `.cat-tabs`): the search filters as you type;
// each tab shows how many articles of its category match the search (`cats[].n`). A tab is the URL's `category`
// (/insights?category=press, the menu's "Read" and "Newsroom" links).
import { INSIGHT_TABS, tabCount } from '@/lib/site/insights-search';
import { useInsights } from './state';

export function HeroSearch() {
  const { articles, filters, pickCategory, setQuery } = useInsights();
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
        <span className="sr">Search articles</span>
        <input
          type="search"
          placeholder="Search title deed, diaspora, payment plan…"
          value={filters.q}
          onChange={(e) => setQuery(e.target.value)}
        />
        <a className="btn btn-gold" href="#results">
          Search
        </a>
      </label>
      <div className="cat-tabs rise d4" role="tablist" aria-label="Category">
        {INSIGHT_TABS.map(([key, label, icon]) => {
          const on = filters.category === key;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={on}
              className={on ? 'cat on' : 'cat'}
              onClick={() => pickCategory(key)}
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
              <span className="n">{tabCount(articles, filters, key)}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}
