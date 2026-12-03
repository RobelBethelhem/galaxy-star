'use client';
/** @jsxImportSource @/lib/copy */
// The Projects list's shared state (Projects.dc.html `this.state`), for every island of the page: the status tabs,
// the filter bar, the results (cards, map, chips) and the overlays (compare tray and table).
//
// - Filters, the status tab, sort and view live in the URL query (src/lib/site/project-query.ts). They are read with
//   useSearchParams(), so the server renders exactly the URL's state, and the back button, shared links and menu links
//   (/projects?status=under-construction, which drops every other filter) just work. A change writes the URL with the
//   native history API (pushState; Next.js syncs useSearchParams with it, without a server round trip). Until the
//   router has caught up, the new state is shown from memory.
// - Saved projects persist in this browser (localStorage `gs-fav-projs`, as in the design); "Saved" (show saved only),
//   "More filters", "Show more", the map hover and the open compare table are page state. The compared projects
//   persist for this tab's session (compare-store.ts), shared with the project page's "+ Compare".
// - The design's full-screen project view is the project page (/projects/[slug]): cards, pins, the compare table and
//   the spotlight link to it. The list remembers its URL for the page's back and close controls (list-return.ts).
import { createContext, use, useCallback, useMemo, useState, type ReactNode } from 'react';
import { track } from '@/lib/attribution/track';
import { useSearchParams } from 'next/navigation';
import { getLenis } from '@/components/site/chrome/stores';
import type { Locale } from '@/lib/site/l10n';
import {
  CLEARED_PROJECT_FILTERS,
  parseProjectFilters,
  projectFiltersQuery,
  type ProjectFilters,
} from '@/lib/site/project-query';
import {
  projectChips,
  projectCriteriaText,
  searchProjects,
  type ProjectChip,
  type ProjectSummary,
} from '@/lib/site/project-search';
import { clearComparedProjects, toggleComparedProject, useComparedProjects } from './compare-store';
import { projectsListReturn } from './list-return';
import { toggleSavedProject, useSavedProjects } from './saved-projects';

/** What the page's islands need from the database (src/server/queries/projects.ts). */
export type ProjectsListData = {
  projects: ProjectSummary[];
  areas: { name: string; slug: string }[];
};

type ProjectsState = {
  data: ProjectsListData;
  locale: Locale;
  filters: ProjectFilters;
  setFilters: (patch: Partial<ProjectFilters>) => void;
  clearAll: () => void;
  clearChip: (chip: ProjectChip) => void;
  results: ProjectSummary[];
  chips: ProjectChip[];
  criteria: string;
  saved: Record<string, boolean>;
  toggleSaved: (id: string) => void;
  savedOnly: boolean;
  toggleSavedOnly: () => void;
  compare: string[];
  toggleCompare: (id: string) => void;
  clearCompare: () => void;
  compareOpen: boolean;
  openCompare: () => void;
  closeCompare: () => void;
  more: boolean;
  toggleMore: () => void;
  shown: number;
  loadMore: () => void;
  hover: string;
  setHover: (id: string) => void;
};

const Ctx = createContext<ProjectsState | null>(null);

export function useProjects(): ProjectsState {
  const ctx = use(Ctx);
  if (!ctx) throw new Error('useProjects() outside <ProjectsProvider>');
  return ctx;
}

const SHOWN = 9;
const lenisStop = () => getLenis()?.stop();
const lenisStart = () => getLenis()?.start();

export function ProjectsProvider({
  data,
  locale,
  children,
}: {
  data: ProjectsListData;
  locale: Locale;
  children: ReactNode;
}) {
  // ── Filters from the URL ────────────────────────────────────────────────────────────────────────────────────
  const params = useSearchParams();
  const urlKey = params.toString();
  const urlFilters = useMemo(() => parseProjectFilters(new URLSearchParams(urlKey)), [urlKey]);
  // What we just wrote, shown until useSearchParams reports it (or anything else: back, a menu link).
  const [pending, setPending] = useState<{ from: string; filters: ProjectFilters } | null>(null);
  if (pending && pending.from !== urlKey) setPending(null); // the URL has moved on (ours arrived, or back/forward)
  const filters = pending && pending.from === urlKey ? pending.filters : urlFilters;

  projectsListReturn.useRememberList(urlKey);

  const setFilters = useCallback(
    (patch: Partial<ProjectFilters>) => {
      const next = { ...filters, ...patch };
      const qs = projectFiltersQuery(next);
      const url = `${location.pathname}${qs ? `?${qs}` : ''}`;
      if (url === `${location.pathname}${location.search}`) return;
      setPending({ from: urlKey, filters: next });
      history.pushState(null, '', url);
      track('filter_applied', { d: { q: qs } });
    },
    [filters, urlKey],
  );

  // ── Page state ──────────────────────────────────────────────────────────────────────────────────────────────
  const saved = useSavedProjects();
  const [savedOnly, setSavedOnly] = useState(false);
  const compare = useComparedProjects();
  const [compareOpenState, setCompareOpen] = useState(false);
  const [more, setMore] = useState(false);
  const [hover, setHover] = useState('');

  // "Show more" starts again at 9 whenever the filters change (Projects.dc.html `set`); sort and view keep it.
  const filterKey = `${projectFiltersQuery({ ...filters, sort: 'featured', view: 'grid' })}|${savedOnly}`;
  const [shownState, setShownState] = useState({ key: filterKey, n: SHOWN });
  if (shownState.key !== filterKey) setShownState({ key: filterKey, n: SHOWN });

  const ctx = useMemo(() => ({ saved, savedOnly }), [saved, savedOnly]);
  const results = useMemo(() => searchProjects(data.projects, filters, ctx), [data.projects, filters, ctx]);
  const areaName = useCallback((slug: string) => data.areas.find((a) => a.slug === slug)?.name ?? slug, [data.areas]);
  const chips = useMemo(() => projectChips(filters, { savedOnly }, areaName), [filters, savedOnly, areaName]);
  const criteria = projectCriteriaText(chips);

  const value = useMemo(
    (): ProjectsState => ({
      data,
      locale,
      filters,
      setFilters,
      clearAll: () => {
        setSavedOnly(false);
        setFilters(CLEARED_PROJECT_FILTERS);
      },
      clearChip: (chip) => (chip.clear === 'savedOnly' ? setSavedOnly(false) : setFilters(chip.clear)),
      results,
      chips,
      criteria,
      saved,
      toggleSaved: toggleSavedProject,
      savedOnly,
      toggleSavedOnly: () => setSavedOnly((v) => !v),
      compare,
      toggleCompare: toggleComparedProject,
      clearCompare: () => {
        clearComparedProjects();
        setCompareOpen(false);
      },
      compareOpen: compareOpenState && compare.length >= 2,
      openCompare: () => {
        if (compare.length < 2) return;
        track('compare_opened', { d: { count: compare.length, ids: compare.join(',') } });
        setCompareOpen(true);
        lenisStop();
      },
      closeCompare: () => {
        setCompareOpen(false);
        lenisStart();
      },
      more,
      toggleMore: () => setMore((m) => !m),
      shown: shownState.n,
      loadMore: () => setShownState((s) => ({ ...s, n: s.n + 6 })),
      hover,
      setHover,
    }),
    [
      data,
      locale,
      filters,
      setFilters,
      results,
      chips,
      criteria,
      saved,
      savedOnly,
      compare,
      compareOpenState,
      more,
      shownState.n,
      hover,
    ],
  );

  return <Ctx value={value}>{children}</Ctx>;
}
