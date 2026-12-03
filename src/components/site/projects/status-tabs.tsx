'use client';
/** @jsxImportSource @/lib/copy */
// The hero's status tabs (Projects.dc.html `.cat-tabs`, `stTabs`): All projects, Under construction, Ready to move,
// Coming soon, Sold out, each with how many projects it would show with the other filters. A tab is the URL's
// `status` (/projects?status=under-construction, the menu's "By status" links).
import { matchesProject, STATUS_TABS } from '@/lib/site/project-search';
import { useProjects } from './state';

export function StatusTabs() {
  const { data, filters, setFilters, saved, savedOnly } = useProjects();
  const ctx = { saved, savedOnly };
  return (
    <div className="cat-tabs rise d4" role="tablist" aria-label="Project status">
      {STATUS_TABS.map(([key, label, icon]) => {
        const on = filters.status === key;
        const n = data.projects.filter(
          (p) => (key === 'all' || p.status === key) && matchesProject(p, filters, ctx, true),
        ).length;
        return (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={on}
            className={on ? 'cat on' : 'cat'}
            onClick={() => setFilters({ status: key })}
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
  );
}
