'use client';
/** @jsxImportSource @/lib/copy */
// The view's tabs (Projects.dc.html `.pv-tabs`, `pvTabs`) and the pane they show. Only the chosen pane is in the
// page, as in the design (`sc-if`); the server renders every pane's markup into the payload and the chosen one is
// shown. Tabs follow the WAI-ARIA pattern: the chosen tab is the one in the tab order, arrow keys/Home/End move
// between tabs and choose them.
import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { PANE_ID, PROJECT_TABS, tabId, type ProjectTab } from '@/lib/site/project-page';
import { useProjectView } from './state';

export function ViewTabs() {
  const v = useProjectView();
  const strip = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const i = v.tabs.indexOf(v.tab);
    const next =
      e.key === 'ArrowRight'
        ? v.tabs[(i + 1) % v.tabs.length]
        : e.key === 'ArrowLeft'
          ? v.tabs[(i - 1 + v.tabs.length) % v.tabs.length]
          : e.key === 'Home'
            ? v.tabs[0]
            : e.key === 'End'
              ? v.tabs[v.tabs.length - 1]
              : undefined;
    if (!next) return;
    e.preventDefault();
    v.pickTab(next);
    strip.current?.querySelector<HTMLButtonElement>(`#${tabId(next)}`)?.focus();
  };
  return (
    <nav className="pv-tabs" aria-label="Project sections">
      <div ref={strip} className="pv-tabs-in" role="tablist">
        {PROJECT_TABS.filter(([k]) => v.tabs.includes(k)).map(([k, label]) => {
          const on = k === v.tab;
          return (
            <button
              key={k}
              id={tabId(k)}
              type="button"
              role="tab"
              aria-selected={on}
              aria-controls={on ? PANE_ID : undefined}
              tabIndex={on ? 0 : -1}
              className={on ? 'pv-tab on' : 'pv-tab'}
              onClick={() => v.pickTab(k)}
              onKeyDown={onKeyDown}
            >
              {label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}

/** The chosen tab's pane (each pane renders the design's `div.tabpane` with `paneProps(tab)`, project-page.ts). */
export function TabPanes({ panes }: { panes: Partial<Record<ProjectTab, ReactNode>> }) {
  const { tab } = useProjectView();
  return panes[tab] ?? panes.over ?? null;
}
