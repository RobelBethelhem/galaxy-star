/**
 * Public pages measured by `pnpm perf` (Lighthouse budget) and the JS size report after `pnpm build`.
 * Add every page here as soon as it is ported (docs/plan.md §7: run `pnpm perf` after every page).
 */
export const PUBLIC_PAGES = [
  '/',
  '/am',
  '/properties',
  '/am/properties',
  '/properties/GS-P-0142',
  '/am/properties/GS-P-0142',
  '/projects',
  '/am/projects',
  '/projects/sarbet-heights',
  '/am/projects/sarbet-heights',
  '/diaspora',
  '/am/diaspora',
  '/insights',
  '/am/insights',
  '/insights/addis-ababa-homes-market-q3-2026-review',
  '/am/insights/addis-ababa-homes-market-q3-2026-review',
  '/about',
  '/am/about',
];

/** docs/plan.md §7. TBT is the lab stand-in for INP. */
export const BUDGET = {
  performance: 90,
  accessibility: 95,
  lcpMs: 2500,
  cls: 0.1,
  tbtMs: 200,
} as const;
