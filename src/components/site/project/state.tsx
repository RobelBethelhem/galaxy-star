'use client';
/** @jsxImportSource @/lib/copy */
// The project page's shared state (Projects.dc.html's project view: `pvTab`, `pvUnit`, `pvFloor`, `cur`, `eMode`, and
// the Construction and Brochure forms' `sub*` / `bro*`), for every island of the page: the bar, the tabs and their
// panes, and the enquiry panel. One provider around the view; a context renders no DOM.
//
// - The tab is the URL hash (`#overview`, `#units`, `#payment`, `#construction`, `#location`, `#brochure`): a link can
//   open any tab, and choosing one rewrites the hash in place (history.replaceState: back still leaves the page).
//   Server HTML and hydration show Overview; the hash's tab follows right after.
// - The view (`.pv`) is its own scroller: it takes focus on load so the keyboard scrolls it.
// - The design's buttons that pick an enquiry mode ("Book a site visit", "Enquire about this unit", "Send me this
//   payment plan") also bring the panel into view when it is off screen (phones: it sits below the tabs).
import { createContext, use, useCallback, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { track } from '@/lib/attribution/track';
import type { Locale } from '@/lib/site/l10n';
import {
  defaultMode,
  planEnquiryMode,
  projectTabs,
  tabHash,
  tabOfHash,
  topCta,
  unitEnquiryMode,
  type Currency,
  type EnquiryMode,
  type ProjectPageData,
  type ProjectTab,
} from '@/lib/site/project-page';
import { useSheetFocus } from '../sheet-focus';

/** What the islands need from the page's data. */
export type ProjectViewData = Pick<ProjectPageData, 'project' | 'units' | 'usd'>;

/** A small form kept across tab switches (the design keeps `subDone`/`broDone` at the top). */
export type ContactForm = {
  value: string;
  /** "Send" was pressed with an invalid contact (the design's `subTried` / `broTried`). */
  tried: boolean;
  /** The server's answer when it refused the submission. */
  serverError: string | null;
  done: boolean;
  /** The lead's reference (brochure; none for follow_updates). */
  reference: string;
};
const EMPTY_FORM: ContactForm = { value: '', tried: false, serverError: null, done: false, reference: '' };

type ProjectViewState = {
  data: ProjectViewData;
  locale: Locale;
  tabs: ProjectTab[];
  tab: ProjectTab;
  /** A tab from the tab strip: also scrolls back up to the tabs when the visitor is below them (`toTabs`). */
  pickTab: (tab: ProjectTab) => void;
  /** Index in data.units */
  unit: number;
  pickUnit: (index: number) => void;
  floor: number;
  pickFloor: (index: number) => void;
  currency: Currency;
  setCurrency: (c: Currency) => void;
  mode: EnquiryMode;
  setMode: (mode: EnquiryMode) => void;
  /** Bumped when the panel must start again from its form (the design's `eDone: false`). */
  enquiryReset: number;
  /** The bar's gold button (`ctaTop`). */
  ctaTop: () => void;
  /** Units tab: "See payment plan" (`goPay`), "Enquire about this unit" (`askUnit`). */
  goPay: () => void;
  askUnit: () => void;
  /** Payment tab: "Send me this payment plan" (`askPlan`). */
  askPlan: () => void;
  follow: ContactForm;
  setFollow: (patch: Partial<ContactForm>) => void;
  brochure: ContactForm;
  setBrochure: (patch: Partial<ContactForm>) => void;
};

const Ctx = createContext<ProjectViewState | null>(null);

export function useProjectView(): ProjectViewState {
  const ctx = use(Ctx);
  if (!ctx) throw new Error('useProjectView() outside <ProjectViewProvider>');
  return ctx;
}

// ── The URL hash as a store (hashchange, and our own replaceState writes) ────────────────────────────────────────
const hashListeners = new Set<() => void>();
const subscribeHash = (listener: () => void) => {
  hashListeners.add(listener);
  window.addEventListener('hashchange', listener);
  return () => {
    hashListeners.delete(listener);
    window.removeEventListener('hashchange', listener);
  };
};
const readHash = () => location.hash;
const serverHash = () => '';

function writeHash(hash: string) {
  if (location.hash === `#${hash}`) return;
  history.replaceState(history.state, '', `${location.pathname}${location.search}#${hash}`);
  hashListeners.forEach((l) => l());
}

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Back up to the tabs when the visitor has scrolled past the hero (Projects.dc.html `toTabs`). */
function scrollToTabs() {
  const view = document.querySelector<HTMLElement>('.gs .pv');
  const hero = document.querySelector<HTMLElement>('.gs .pv-hero');
  if (!view || !hero) return;
  const top = hero.offsetTop + hero.offsetHeight - 68;
  if (view.scrollTop > top) view.scrollTo({ top, behavior: reducedMotion() ? 'auto' : 'smooth' });
}

/** Brings the enquiry panel into view when it is off screen (below the tabs on phones; always in view on desktop). */
function revealEnquiry() {
  const panel = document.getElementById('enquire');
  if (!panel) return;
  const r = panel.getBoundingClientRect();
  if (r.top >= 0 && r.top < innerHeight - 120) return;
  panel.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
}

export function ProjectViewProvider({
  data,
  locale,
  children,
}: {
  data: ProjectViewData;
  locale: Locale;
  children: ReactNode;
}) {
  const p = data.project;
  const tabs = useMemo(() => projectTabs(p), [p]);
  const hash = useSyncExternalStore(subscribeHash, readHash, serverHash);
  const tab = tabOfHash(hash, tabs) ?? 'over';

  const [unit, setUnit] = useState(0);
  const [floor, setFloor] = useState(0);
  const [currency, setCurrency] = useState<Currency>('ETB');
  const [mode, setModeState] = useState<EnquiryMode>(defaultMode(p.status));
  const [enquiryReset, setEnquiryReset] = useState(0);
  const [follow, setFollowState] = useState(EMPTY_FORM);
  const [brochure, setBrochureState] = useState(EMPTY_FORM);

  // The sheet scrolls by itself: focused on load, the keyboard scrolls it (sheet-focus.ts).
  useSheetFocus();

  const showTab = useCallback(
    (t: ProjectTab) => {
      writeHash(tabHash(t));
      // Journey events (docs/lead-attribution.md §3.3): the brochure and the payment-plan calculator.
      if (t === 'bro') track('brochure_opened', { pr: p.id });
      if (t === 'pay') track('calculator_used', { pr: p.id, d: { opened: true } });
    },
    [p.id],
  );
  /** A mode picked by a button outside the panel: the panel starts again from its form, in view. */
  const askFor = useCallback((m: EnquiryMode) => {
    setModeState(m);
    setEnquiryReset((n) => n + 1);
    revealEnquiry();
  }, []);

  const value = useMemo(
    (): ProjectViewState => ({
      data,
      locale,
      tabs,
      tab,
      pickTab: (t) => {
        showTab(t);
        scrollToTabs();
      },
      unit,
      pickUnit: (i) => {
        setUnit(i);
        setFloor(0);
      },
      floor,
      pickFloor: setFloor,
      currency,
      setCurrency: (c) => {
        if (c !== currency) track('calculator_used', { pr: p.id, d: { currency: c } });
        setCurrency(c);
      },
      mode,
      setMode: (m) => {
        if (m === 'bro' && mode !== 'bro') track('brochure_opened', { pr: p.id });
        setModeState(m);
      },
      enquiryReset,
      ctaTop: () => askFor(topCta(p.status).mode),
      goPay: () => (p.plan ? showTab('pay') : askFor(defaultMode(p.status))),
      askUnit: () => askFor(unitEnquiryMode(p.status)),
      askPlan: () => askFor(planEnquiryMode(p.status)),
      follow,
      setFollow: (patch) => setFollowState((f) => ({ ...f, ...patch })),
      brochure,
      setBrochure: (patch) => setBrochureState((f) => ({ ...f, ...patch })),
    }),
    [data, locale, tabs, tab, unit, floor, currency, mode, enquiryReset, follow, brochure, p, showTab, askFor],
  );
  return <Ctx value={value}>{children}</Ctx>;
}

/** The chosen unit type and the plan shown for it (its only plan, or the chosen floor). */
export function useChosenUnit() {
  const v = useProjectView();
  const units = v.data.units;
  const index = Math.min(v.unit, Math.max(0, units.length - 1));
  const u = units[index];
  const floorIndex = u ? Math.min(v.floor, Math.max(0, u.plans.length - 1)) : 0;
  return { ...v, index, u, floorIndex, plan: u?.plans[floorIndex] };
}
