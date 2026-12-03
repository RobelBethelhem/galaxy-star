'use client';
/** @jsxImportSource @/lib/copy */
// The Properties page's shared state (Properties.dc.html `this.state`), for every island of the page: the hero
// search, the filter bar, the results, the brief form and the overlays (quick view, compare, save search).
//
// - Filters, sort and view live in the URL query (src/lib/site/property-query.ts). They are read with
//   useSearchParams(), so the server renders exactly the URL's state and the back button, shared links and menu links
//   (/properties?type=villa, which drops every other filter) just work. A change writes the URL with the native
//   history API (Next.js syncs useSearchParams with it, without a server round trip): pushState for a filter,
//   replaceState for typing in the search box. Until the router has caught up, the new state is shown from memory.
// - Saved homes persist in this browser (localStorage `gs-fav-props`, as in the design); "Saved" (show saved only),
//   the compare tray, the open dialogs, "More filters", "Show more" and the map hover are page state.
import { createContext, use, useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { getLenis } from '@/components/site/chrome/stores';
import { track } from '@/lib/attribution/track';
import { toggleSavedHome, useSavedHomes } from './saved-homes';
import type { Locale } from '@/lib/site/l10n';
import {
  CLEARED_FILTERS,
  parsePropertyFilters,
  propertyFiltersQuery,
  type PropertyFilters,
} from '@/lib/site/property-query';
import {
  criteriaText,
  filterChips,
  searchListings,
  type FilterChip,
  type PropertiesSearchData,
  type SearchListing,
} from '@/lib/site/property-search';

/** The quick view's enquiry modes (Properties.dc.html `modes`). */
export type EnquiryMode = 'info' | 'view' | 'bro' | 'plan' | 'wait';

/** `round` restarts the enquiry panel ("Enquire about this plan" after a request was sent). */
export type QuickViewState = { id: string; shot: number; plan: number; mode: EnquiryMode; round: number };

type PropertiesState = {
  data: PropertiesSearchData;
  locale: Locale;
  filters: PropertyFilters;
  setFilters: (patch: Partial<PropertyFilters>) => void;
  /** The hero search box (live; the URL follows after a pause). */
  setQuery: (q: string) => void;
  clearAll: () => void;
  clearChip: (chip: FilterChip) => void;
  results: SearchListing[];
  chips: FilterChip[];
  criteria: string;
  /** The current search for a lead's `filters` context: the URL query, plus the criteria as shown. */
  leadFilters: () => Record<string, string>;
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
  quickView: QuickViewState | null;
  openQuickView: (id: string, mode: EnquiryMode) => void;
  updateQuickView: (patch: Partial<QuickViewState>) => void;
  closeQuickView: () => void;
  saveOpen: boolean;
  openSave: () => void;
  closeSave: () => void;
};

const Ctx = createContext<PropertiesState | null>(null);

export function useProperties(): PropertiesState {
  const ctx = use(Ctx);
  if (!ctx) throw new Error('useProperties() outside <PropertiesProvider>');
  return ctx;
}

const SHOWN = 9;
const lenisStop = () => getLenis()?.stop();
const lenisStart = () => getLenis()?.start();

export function PropertiesProvider({
  data,
  locale,
  children,
}: {
  data: PropertiesSearchData;
  locale: Locale;
  children: ReactNode;
}) {
  // ── Filters from the URL ────────────────────────────────────────────────────────────────────────────────────
  const params = useSearchParams();
  const urlKey = params.toString();
  const urlFilters = useMemo(() => parsePropertyFilters(new URLSearchParams(urlKey)), [urlKey]);
  // What we just wrote, shown until useSearchParams reports it (or anything else: back, a menu link).
  const [pending, setPending] = useState<{ from: string; filters: PropertyFilters } | null>(null);
  if (pending && pending.from !== urlKey) setPending(null); // the URL has moved on (ours arrived, or back/forward)
  const base = pending && pending.from === urlKey ? pending.filters : urlFilters;

  // The search box: the live text; the URL is written after a pause. A `q` arriving in the URL replaces the text
  // (back, a menu link, a cleared chip), except the ones we wrote ourselves (`inflight`): the visitor may have typed on.
  const [query, setQueryState] = useState({ text: urlFilters.q, seen: urlFilters.q, inflight: [] as string[] });
  if (urlFilters.q !== query.seen) {
    const at = query.inflight.indexOf(urlFilters.q);
    setQueryState(
      at >= 0
        ? { text: query.text, seen: urlFilters.q, inflight: query.inflight.slice(at + 1) }
        : { text: urlFilters.q, seen: urlFilters.q, inflight: [] },
    );
  }
  const filters = useMemo(() => ({ ...base, q: query.text }), [base, query.text]);

  /** Writes the state into the URL (history entry or replacement); the search text it carries counts as ours. */
  const writeUrl = useCallback(
    (next: PropertyFilters, how: 'push' | 'replace') => {
      const qs = propertyFiltersQuery(next);
      const url = `${location.pathname}${qs ? `?${qs}` : ''}`;
      if (url === `${location.pathname}${location.search}`) return;
      setPending({ from: urlKey, filters: next });
      if (next.q !== (new URLSearchParams(location.search).get('q') ?? '')) {
        setQueryState((s) => ({ ...s, inflight: [...s.inflight, next.q] }));
      }
      if (how === 'push') history.pushState(null, '', url);
      else history.replaceState(null, '', url);
      track('filter_applied', { d: { q: qs } });
    },
    [urlKey],
  );

  const typing = useRef<ReturnType<typeof setTimeout> | null>(null);
  const setFilters = useCallback(
    (patch: Partial<PropertyFilters>) => {
      if (typing.current) clearTimeout(typing.current);
      if ('q' in patch) setQueryState((s) => ({ ...s, text: patch.q ?? '' }));
      writeUrl({ ...filters, ...patch }, 'push');
    },
    [filters, writeUrl],
  );

  const setQuery = useCallback(
    (q: string) => {
      setQueryState((s) => ({ ...s, text: q }));
      if (typing.current) clearTimeout(typing.current);
      const next = { ...filters, q };
      typing.current = setTimeout(() => writeUrl(next, 'replace'), 350);
    },
    [filters, writeUrl],
  );

  // ── Page state ──────────────────────────────────────────────────────────────────────────────────────────────
  const saved = useSavedHomes();
  const [savedOnly, setSavedOnly] = useState(false);
  const [compare, setCompare] = useState<string[]>([]);
  const [compareOpenState, setCompareOpen] = useState(false);
  const [more, setMore] = useState(false);
  const [hover, setHover] = useState('');
  const [quickView, setQuickView] = useState<QuickViewState | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);

  // "Show more" starts again at 9 whenever the filters change (Properties.dc.html `set`).
  const filterKey = `${propertyFiltersQuery({ ...filters, sort: 'new', view: 'grid' })}|${savedOnly}`;
  const [shownState, setShownState] = useState({ key: filterKey, n: SHOWN });
  if (shownState.key !== filterKey) setShownState({ key: filterKey, n: SHOWN });

  const ctx = useMemo(() => ({ saved, savedOnly }), [saved, savedOnly]);
  const results = useMemo(() => searchListings(data.listings, filters, ctx), [data.listings, filters, ctx]);
  const areaName = useCallback((slug: string) => data.areas.find((a) => a.slug === slug)?.name ?? slug, [data.areas]);
  const chips = useMemo(() => filterChips(filters, { savedOnly }, areaName), [filters, savedOnly, areaName]);
  const criteria = criteriaText(chips);

  const value = useMemo((): PropertiesState => {
    const byId = (id: string) => data.listings.find((l) => l.id === id);
    return {
      data,
      locale,
      filters,
      setFilters,
      setQuery,
      clearAll: () => {
        setSavedOnly(false);
        setFilters(CLEARED_FILTERS);
      },
      clearChip: (chip) => (chip.clear === 'savedOnly' ? setSavedOnly(false) : setFilters(chip.clear)),
      results,
      chips,
      criteria,
      leadFilters: () => {
        const out: Record<string, string> = Object.fromEntries(new URLSearchParams(propertyFiltersQuery(filters)));
        if (savedOnly) out.saved = 'only';
        out.summary = criteria;
        return out;
      },
      saved,
      toggleSaved: toggleSavedHome,
      savedOnly,
      toggleSavedOnly: () => setSavedOnly((v) => !v),
      compare,
      toggleCompare: (id) => {
        if (!compare.includes(id) && compare.length < 3) track('home_compared', { l: id });
        setCompare((c) => (c.includes(id) ? c.filter((x) => x !== id) : c.length < 3 ? [...c, id] : c));
      },
      clearCompare: () => {
        setCompare([]);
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
      quickView,
      openQuickView: (id, mode) => {
        const l = byId(id);
        if (!l) return;
        setQuickView({ id, shot: 0, plan: l.planIndex, mode, round: 0 });
        track('quick_view_opened', { l: id });
        if (mode === 'bro') track('brochure_opened', { l: id });
        setCompareOpen(false);
        lenisStop();
      },
      updateQuickView: (patch) => {
        if (quickView && patch.mode === 'bro' && quickView.mode !== 'bro')
          track('brochure_opened', { l: quickView.id });
        setQuickView((q) => (q ? { ...q, ...patch } : q));
      },
      closeQuickView: () => {
        setQuickView(null);
        lenisStart();
      },
      saveOpen,
      openSave: () => {
        setSaveOpen(true);
        lenisStop();
      },
      closeSave: () => {
        setSaveOpen(false);
        lenisStart();
      },
    };
  }, [
    data,
    locale,
    filters,
    setFilters,
    setQuery,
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
    quickView,
    saveOpen,
  ]);

  return <Ctx value={value}>{children}</Ctx>;
}
