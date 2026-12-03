'use client';
/** @jsxImportSource @/lib/copy */
// The Insights list's shared state (Insights.dc.html `this.state`: `cat`, `q`, `sort`, `shown`), for every island of
// the page: the hero's search box and category tabs, the featured report's slot and the results.
//
// - The category, the search text, the sort and the number of cards shown live in the URL query
//   (src/lib/site/insights-query.ts). They are read with useSearchParams(), so the server renders exactly the URL's
//   state, and the back button, shared links and menu links (/insights?category=press, which drops every other
//   filter) just work. A change writes the URL with the native history API (Next.js syncs useSearchParams with it,
//   without a server round trip): pushState for a tab, the sort and "Clear filters"; replaceState while typing in the
//   search box and for "Load more" (back leaves the list as it was, not one page of cards at a time). Until the
//   router has caught up, the new state is shown from memory.
// - The design's full-screen article reader is the article page (/insights/[slug]): the featured report, the cards
//   and the press releases link to it. The list remembers its URL for the reader's back and close (list-return.ts).
import { createContext, use, useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { track } from '@/lib/attribution/track';
import { useSearchParams } from 'next/navigation';
import type { ArticleSummary } from '@/lib/site/articles';
import type { Locale } from '@/lib/site/l10n';
import {
  FIRST_PAGE,
  PAGE_STEP,
  insightsFiltersQuery,
  parseInsightsFilters,
  type InsightsFilters,
} from '@/lib/site/insights-query';
import { searchInsights, type InsightsResults } from '@/lib/site/insights-search';
import { insightsListReturn } from './list-return';

type InsightsState = InsightsResults & {
  articles: ArticleSummary[];
  locale: Locale;
  filters: InsightsFilters;
  pickCategory: (category: InsightsFilters['category']) => void;
  /** The search box (live; the URL follows after a pause). */
  setQuery: (q: string) => void;
  setSort: (sort: InsightsFilters['sort']) => void;
  clearAll: () => void;
  loadMore: () => void;
};

const Ctx = createContext<InsightsState | null>(null);

export function useInsights(): InsightsState {
  const ctx = use(Ctx);
  if (!ctx) throw new Error('useInsights() outside <InsightsProvider>');
  return ctx;
}

export function InsightsProvider({
  articles,
  locale,
  children,
}: {
  articles: ArticleSummary[];
  locale: Locale;
  children: ReactNode;
}) {
  // ── State from the URL ──────────────────────────────────────────────────────────────────────────────────────
  const params = useSearchParams();
  const urlKey = params.toString();
  const urlFilters = useMemo(() => parseInsightsFilters(new URLSearchParams(urlKey)), [urlKey]);
  // What we just wrote, shown until useSearchParams reports it (or anything else: back, a menu link).
  const [pending, setPending] = useState<{ from: string; filters: InsightsFilters } | null>(null);
  if (pending && pending.from !== urlKey) setPending(null); // the URL has moved on (ours arrived, or back/forward)
  const base = pending && pending.from === urlKey ? pending.filters : urlFilters;

  // The search box: the live text; the URL is written after a pause. A `q` arriving in the URL replaces the text
  // (back, a menu link, "Clear filters"), except the ones we wrote ourselves (`inflight`): the visitor may have typed on.
  const [query, setQueryState] = useState({ text: urlFilters.q, seen: urlFilters.q, inflight: [] as string[] });
  if (urlFilters.q !== query.seen) {
    const at = query.inflight.indexOf(urlFilters.q);
    setQueryState(
      at >= 0
        ? { text: query.text, seen: urlFilters.q, inflight: query.inflight.slice(at + 1) }
        : { text: urlFilters.q, seen: urlFilters.q, inflight: [] },
    );
  }
  // A new search starts again at the first 9 cards (Insights.dc.html `setQ`), before the URL has it.
  const filters = useMemo(
    () => ({ ...base, q: query.text, shown: query.text === base.q ? base.shown : FIRST_PAGE }),
    [base, query.text],
  );

  insightsListReturn.useRememberList(urlKey);

  /** Writes the state into the URL (history entry or replacement); the search text it carries counts as ours. */
  const writeUrl = useCallback(
    (next: InsightsFilters, how: 'push' | 'replace') => {
      const qs = insightsFiltersQuery(next);
      const url = `${location.pathname}${qs ? `?${qs}` : ''}`;
      if (url === `${location.pathname}${location.search}`) return;
      setPending({ from: urlKey, filters: next });
      if (next.q !== (new URLSearchParams(location.search).get('q') ?? '')) {
        setQueryState((s) => ({ ...s, inflight: [...s.inflight, next.q] }));
      }
      // A category, search or sort is a filter for the journey; "Load more" is not.
      const filtersOf = (query: string) => {
        const p = new URLSearchParams(query);
        p.delete('shown');
        return p.toString();
      };
      const filtered = filtersOf(qs) !== filtersOf(location.search);
      if (how === 'push') history.pushState(null, '', url);
      else history.replaceState(null, '', url);
      if (filtered) track('filter_applied', { d: { q: filtersOf(qs) } });
    },
    [urlKey],
  );

  const typing = useRef<ReturnType<typeof setTimeout> | null>(null);
  const update = useCallback(
    (patch: Partial<InsightsFilters>, how: 'push' | 'replace' = 'push') => {
      if (typing.current) clearTimeout(typing.current);
      if ('q' in patch) setQueryState((s) => ({ ...s, text: patch.q ?? '' }));
      writeUrl({ ...filters, ...patch }, how);
    },
    [filters, writeUrl],
  );

  const setQuery = useCallback(
    (q: string) => {
      setQueryState((s) => ({ ...s, text: q }));
      if (typing.current) clearTimeout(typing.current);
      const next = { ...filters, q, shown: FIRST_PAGE };
      typing.current = setTimeout(() => writeUrl(next, 'replace'), 350);
    },
    [filters, writeUrl],
  );

  const view = useMemo(() => searchInsights(articles, filters), [articles, filters]);

  const value = useMemo(
    (): InsightsState => ({
      ...view,
      articles,
      locale,
      filters,
      // Insights.dc.html: a tab, the search and "Clear filters" start again at 9 cards; the sort keeps them.
      pickCategory: (category) => update({ category, shown: FIRST_PAGE }),
      setQuery,
      setSort: (sort) => update({ sort }),
      clearAll: () => update({ category: 'all', q: '', shown: FIRST_PAGE }),
      loadMore: () => update({ shown: filters.shown + PAGE_STEP }, 'replace'),
    }),
    [view, articles, locale, filters, update, setQuery],
  );

  return <Ctx value={value}>{children}</Ctx>;
}
