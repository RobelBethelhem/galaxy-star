// The page registry for `pnpm qa <page>` (scripts/qa/run.ts, docs/porting.md "QA"). Each entry compares one of our
// routes with the reference render of its design file:
//   reference: /dev/design/<design>?motion=off (dark) and /dev/design/<design>Light?motion=off (light)
//   ours:      <path>, the theme preset in localStorage before load (CRM screens: the `crm-theme` cookie, signed in as
//              a Super Admin)
// at each width × theme, with reduced motion, a frozen clock and fonts loaded. A variant is the whole page (default)
// or one element in a given state (an open menu, a dialog…), set up by `setup` on both sides.
import type { Page } from '@playwright/test';
import type { Role } from '../../src/server/auth/permissions';

export type QaSide = 'reference' | 'ours';
export type QaTheme = 'dark' | 'light';

export type QaVariant = {
  /** Used in file names and the report: `docs/qa/<page>/<name>-<theme>-<width>.jpg`. */
  name: string;
  /** The element compared (screenshot + DOM tree). Omitted: the whole page (full-page shot, the `.gs` root's tree). */
  target?: string;
  /** Our route for this variant, when it differs from the page's (e.g. the Amharic page "/am"). */
  path?: string;
  /** Capture the viewport instead of the target's box (fixed overlays such as the drawer). */
  viewport?: boolean;
  widths?: number[];
  themes?: QaTheme[];
  /** Puts the page into the state to compare (hover, click…). Runs on both sides. */
  setup?: (page: Page, side: QaSide) => Promise<void>;
  /** Hidden (visibility: hidden) on both sides before the capture: fixed or sticky elements overlapping the target. */
  hide?: string[];
  /** Painted over on both sides: data-driven values that legitimately differ (list them in docs/qa/<page>/README.md). */
  mask?: string[];
  /** Pass mark for this variant, in % of mismatched pixels (default 0.5). */
  maxMismatch?: number;
  /**
   * Capture with motion: no reduced motion, and the reference without `?motion=off` (its `still` class turns every
   * animation off). For a state only motion shows, such as a scroll-driven animation that `setup` freezes in place
   * (the screenshot itself still finishes or cancels running animations).
   */
  motion?: boolean;
  /**
   * An approved addition with no design to compare it with (docs/qa/<page>/README.md "Deviations"): only ours is
   * captured, with the additions shown, and written as `<variant>-<theme>-<width>.jpg` for review (not scored).
   */
  oursOnly?: boolean;
  /** Elements left out of the DOM comparison on both sides, on top of the page's `domSkip`. */
  domSkip?: string[];
  /**
   * CRM screens: ours captured as the QA Super Admin "viewing as" this role (a session of its own with the view set,
   * as `viewAsAction` sets it; for Sales Agent, as the first active agent by name, as the Dashboard's select does), so
   * the screen shows what the role sees. The read-only banner is an approved addition (hidden when scored).
   */
  viewAs?: Role;
};

export type QaPage = {
  /** Design file name without `.dc.html`, e.g. "Main". */
  design: string;
  /** Our route, e.g. "/" or "/properties". */
  path: string;
  /** Default [1440, 390]. */
  widths?: number[];
  /** Default ['dark', 'light']. */
  themes?: QaTheme[];
  /** Default: one full-page variant named "page". */
  variants?: QaVariant[];
  /**
   * An island of ours that has hydrated once the page is ready to capture (default: the header's menu button; a page
   * without the site header names one of its own).
   */
  ready?: string;
  /**
   * The browser's time zone on both sides (default: this computer's). For pages that adapt to the visitor's zone
   * (Diaspora's booker preselects the visitor's city), so ours shows the design's default state.
   */
  timezoneId?: string;
  /**
   * A CRM screen (design/Crm*.dc.html): the `.crm` root instead of `.gs`; ours signed in as a Super Admin (a QA user
   * in the dev database, `qa-super-admin@crm-test.invalid`, so every nav item shows) with the theme in the
   * `crm-theme` cookie; approved additions (`data-qa-extra`) are left out of the DOM diff and hidden
   * (`display: none`) for the pixel comparison, and shown in `oursOnly` variants.
   */
  crm?: boolean;
  /**
   * CSS added on both sides before the capture: neutralises the layout effect of a data-driven value (a masked text
   * whose length would otherwise move its neighbours). Explain it in docs/qa/<page>/README.md.
   */
  css?: string;
  /** Classes the DOM comparison ignores on this page: data-driven state (avatar colours, SLA states…). */
  ignoreClasses?: string[];
  /**
   * Classes ignored only on the elements a selector matches: data-driven state of one kind of element (a list row's
   * "featured" star) where the same class elsewhere is the page's own state (a tab's `on`).
   */
  ignoreClassesIn?: Record<string, string[]>;
  /**
   * Elements whose presence depends on the data (a badge shown only when its count is above zero, the bell's unread
   * dot): left out of the DOM comparison on both sides. Mask them too.
   */
  domSkip?: string[];
};

/** Viewport height per width (the page shots are full-page; this matters for 100vh/100svh layouts and overlays). */
export const VIEWPORT_HEIGHT: Record<number, number> = { 1440: 900, 390: 844 };

/** The design's own EN/አማ switch: the reference renders Amharic after a click on አማ. */
const referenceInAmharic = async (page: Page, side: QaSide) => {
  // A DOM click: at 390 px the header's switch is hidden (the drawer has the same one).
  if (side === 'reference') {
    await page.locator('header.hdr .lang button[aria-label="Amharic"]').dispatchEvent('click');
    await page.locator('header.hdr .nav.am').waitFor({ state: 'attached' });
  }
};

const NAV_ITEM = (n: number) => `header.hdr .nav > div.nv:nth-of-type(${n})`;

/** A mega panel opened by hovering its trigger (1440 px: panels only exist from 1340 px). */
const megaPanel = (n: number, name: string): QaVariant => ({
  name: `mega-${name}`,
  widths: [1440],
  target: `${NAV_ITEM(n)} .mega-in`,
  setup: async (page) => {
    await page.hover(`${NAV_ITEM(n)} > a.nv-t`);
    await page.locator(`${NAV_ITEM(n)} > .mega`).waitFor({ state: 'visible' });
  },
});

/**
 * Ours answers the lead forms with the design's own reference (GS-000126) instead of creating a lead in the dev
 * database: QA compares what the confirmation looks like; the real API is covered by tests/e2e/home.spec.ts.
 */
const fakeLeadApi = async (page: Page, side: QaSide) => {
  if (side === 'ours') {
    await page.route('**/api/leads', (route) =>
      route.fulfill({ status: 201, contentType: 'application/json', body: '{"ok":true,"reference":"GS-000126"}' }),
    );
  }
};

/** Fixed elements that can overlap an element scrolled into view by a click (the sticky header, the WhatsApp button). */
const OVERLAYS = ['header.hdr', '.fab', '.progress', '.cursor-view'];

/** Like fakeLeadApi, with the reference a design's confirmation shows (Properties: GS-000129, GS-000130). */
const fakeLead = async (page: Page, side: QaSide, reference: string) => {
  if (side === 'ours') {
    await page.route('**/api/leads', (route) =>
      route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ok: true, reference }) }),
    );
  }
};

/** Back to the top after a click scrolled the page: sticky elements (the filter bar) return to their place. */
const toTop = (page: Page) => page.evaluate(() => window.scrollTo(0, 0));

/** The pointer off whatever it clicked (a hover state would otherwise depend on when Chromium re-checks it). */
const pointerAway = (page: Page) => page.mouse.move(1, 400);

/**
 * Every image of the page loaded (lazy ones too). The capture itself only waits for the target's images; a viewport
 * capture of a dialog also shows the page behind its scrim.
 */
const loadAllImages = (page: Page) =>
  page.evaluate(async () => {
    const imgs = Array.from(document.images);
    imgs.forEach((img) => {
      if (img.loading === 'lazy') img.loading = 'eager';
    });
    await Promise.all(
      imgs.map((img) =>
        img.complete
          ? null
          : new Promise((done) => {
              img.addEventListener('load', done, { once: true });
              img.addEventListener('error', done, { once: true });
            }),
      ),
    );
    await Promise.all(imgs.map((img) => img.decode().catch(() => null)));
  });

/** A dialog's backdrop: the top of the page, every image loaded, no hover. */
const settleBehind = async (page: Page) => {
  await toTop(page);
  await pointerAway(page);
  await loadAllImages(page);
};

/** Properties: the quick view of GS-P-0142 (the 4th card), opened from its photo. */
const openQuickView = async (page: Page) => {
  await page.locator('#results .cimg-btn').nth(3).click();
  await page.locator('.qv .qv-body').waitFor();
  await settleBehind(page);
};

/**
 * Scrolls the quick view's sheet so `selector` sits under its sticky top bar (on a whole pixel), once the fonts have
 * loaded: our below-the-fold weights are declared after the first interaction (src/lib/site-fonts.ts) and change the
 * layout above the target when they arrive.
 */
const scrollSheetTo = (page: Page, selector: string) =>
  page.evaluate(async (sel) => {
    const w = window as unknown as { gsFontsReady?: Promise<void> };
    if (w.gsFontsReady) await w.gsFontsReady;
    await document.fonts.ready;
    const sheet = document.querySelector<HTMLElement>('.qv .sheet')!;
    const el = document.querySelector<HTMLElement>(sel)!;
    const delta = el.getBoundingClientRect().top - sheet.getBoundingClientRect().top - 90;
    sheet.scrollTop = Math.round(sheet.scrollTop + delta);
  }, selector);

/** Home's data-driven content that legitimately differs from the design's samples (docs/qa/home/README.md). */
const HOME_MASK = [
  // Insights: the three latest published articles (the design shows three older ones, with other photos).
  '#insights .card',
  // The Bole Sky penthouse's payment note: its project's plan is 50 % down (the design's sample says 40 %).
  '#properties .hz-track > .card:nth-child(6) .rule .mini',
];

// ── The owner's real media (docs/real-media.md) ─────────────────────────────────────────────────────────────────
// The design's footer asks for it ("Sample photography … replace with Galaxy Star project photos"): where a real
// photo replaced a sample one, it differs from the design by intent. Large photos with copy over them are hidden on
// both sides (`css`, so the copy is still compared); the others are masked. The DOM comparison still runs.
/** Home: the hero's cinematic photo and thumbnail, and the walk-through's first scene. */
const HOME_REAL_CSS =
  '.cine-hero .ch-depth img,.cine-hero .ch-visual .glass.float > img,#w1 .pimg img{visibility:hidden}';
/** Summit Park Residences' cover wherever another page shows it (a card, the spotlight, "You might also like"). */
const SUMMIT_COVER_MASK = [
  '#results .card:has-text("Summit Park Residences") .cimg img',
  '.pj-feat .fimg img',
  '.sim .simc:has-text("Summit Park Residences") img',
];
/**
 * Summit Park Residences' own page: its hero is masked; its gallery has 44 real photos, the gallery's tree is data.
 */
const SUMMIT_PAGE_REAL: Partial<QaVariant> = { mask: ['.pv .pv-hero .bgimg'], domSkip: ['.pj-gal'] };
/**
 * The project page, every variant: the gallery shows the design's first five tiles, and the gallery's and "You might
 * also like"'s photos are hidden on both sides (Summit Park's are real; its card is in every other project's list).
 * Hidden rather than masked: the reference opens the view over the Projects list, and masks below its first screen
 * do not land there.
 */
const PROJECT_REAL_CSS = '.pj-gal .g:nth-child(n+6){display:none}.pv .pj-gal img,.pv .sim img{visibility:hidden}';
/** Adds masks to every variant of a page. */
const withMask = (mask: string[], variants: QaVariant[]): QaVariant[] =>
  variants.map((v) => ({ ...v, mask: [...(v.mask ?? []), ...mask] }));

// ── Property (Property.dc.html) ─────────────────────────────────────────────────────────────────────────────────
/** "All 24 photos": the design's sample count; ours counts the listing's photos (5). */
const PROPERTY_MASK = ['.gal-main button:last-of-type'];
/**
 * The penthouse plan's last room: "Wraparound terrace" in Property.dc.html, "Terrace & pool" in data/floor-plans.json
 * (and Properties, Projects and CrmListings), which the page shows.
 */
const PENTHOUSE_MASK = ['.plan .room:last-child .n'];
/** Fixed and sticky elements over a scrolled-to target: the chrome's, and the phone bar. */
const PROPERTY_OVERLAYS = [...OVERLAYS, '.mbar'];
/** The main column and the enquiry panel: everything the chosen unit type changes. */
const PROPERTY_BODY = '.wrap.wide:has(> main)';

/** A unit type picked in "Choose a unit type" (0 = 2 bed … 3 = Penthouse; 1, 3 bed, is the listing's own). */
const pickUnit = (n: number, name: string, mask?: string[]): QaVariant => ({
  name: `unit-${name}`,
  target: PROPERTY_BODY,
  hide: PROPERTY_OVERLAYS,
  mask,
  setup: async (page) => {
    await page.locator('section[aria-labelledby="units-h"] .unit').nth(n).click();
    await pointerAway(page);
    await toTop(page);
  },
});

/** A floor-plan tab (the same choice as the picker). */
const planTab = (n: number, name: string, mask?: string[]): QaVariant => ({
  name: `plan-${name}`,
  target: 'section[aria-labelledby="fp-h"]',
  hide: PROPERTY_OVERLAYS,
  mask,
  setup: async (page) => {
    await page.locator('.ptabs button').nth(n).click();
    await pointerAway(page);
    await toTop(page);
  },
});

/** The enquiry panel in a mode (1 = Book viewing, 2 = Brochure). */
const enquiryMode = async (page: Page, n: number) => {
  await page.locator('#enquire .seg2 button').nth(n).click();
};
const fillEnquiry = async (page: Page) => {
  await page.locator('#enquire input[autocomplete="name"]').fill('Hirut Alemayehu');
  await page.locator('#enquire input[type="tel"]').fill('0911 223 344');
};

// ── Project page (Projects.dc.html's project view) ──────────────────────────────────────────────────────────────
/** The projects' cards in the design's list (featured order): the reference opens a project from its card. */
const PROJECT_CARD = {
  summit: 0,
  sarbet: 1,
  plaza: 2,
  cmctown: 3,
  lebu: 4,
  bole: 5,
  cmcvilla: 6,
  ayattown: 7,
  oldair: 8,
  kaz: 9,
  ayat: 10,
  gerji: 11,
  atlas: 12,
} as const;
type ProjectKey = keyof typeof PROJECT_CARD;
const PROJECT_SLUG: Record<ProjectKey, string> = {
  summit: 'summit-park-residences',
  sarbet: 'sarbet-heights',
  plaza: 'galaxy-plaza-megenagna',
  cmctown: 'cmc-townhomes',
  lebu: 'lebu-hillside-villas',
  bole: 'bole-sky-residences',
  cmcvilla: 'cmc-garden-villas',
  ayattown: 'ayat-townhomes',
  oldair: 'old-airport-residences',
  kaz: 'kazanchis-business-tower',
  ayat: 'ayat-family-residences',
  gerji: 'gerji-garden-apartments',
  atlas: 'bole-atlas-residences',
};

/** The reference opens the project's view from its card, as a visitor does ("Show more projects" first for 10+). */
const openProjectView = async (page: Page, side: QaSide, project: ProjectKey) => {
  if (side !== 'reference') return;
  const n = PROJECT_CARD[project];
  if (n >= 9) await page.locator('#results button', { hasText: 'Show more projects' }).click();
  await page.locator('#results .cimg-btn').nth(n).click();
  await page.locator('.pv .pv-body').waitFor();
};

/**
 * The view is a fixed, full-viewport sheet that scrolls inside (on both sides). For the capture it is laid out at
 * its full height at the top of the page (same rule on both sides), so the whole view is compared, not just its
 * first screen; sticky parts (bar, tabs, enquiry panel) stay at their natural place.
 */
const unfixView = async (page: Page) => {
  await page.addStyleTag({
    content: '.gs .pv{position:absolute!important;inset:0 0 auto 0!important;overflow:visible!important}',
  });
  await pointerAway(page);
  await toTop(page);
  await loadAllImages(page);
};

/**
 * A project view in a state: open it (reference), run the steps (both sides), lay it out for the capture. `lead`: the
 * reference our faked /api/leads answers with (null for a form that creates no lead). It is installed before anything
 * happens on the page: Playwright's request interception, switched on while a font is downloading (the visit mode's
 * days pull in Manrope 600), stalls that download, and the capture then waits for the fonts forever.
 */
const projectState =
  (project: ProjectKey, steps?: (page: Page, side: QaSide) => Promise<unknown>, lead?: string | null) =>
  async (page: Page, side: QaSide) => {
    if (lead !== undefined && side === 'ours') {
      const body = JSON.stringify({ ok: true, reference: lead });
      await page.route('**/api/leads', (route) =>
        route.fulfill({ status: 201, contentType: 'application/json', body }),
      );
    }
    await openProjectView(page, side, project);
    if (steps) await steps(page, side);
    await unfixView(page);
  };

const pickProjectTab = (page: Page, label: string) => page.locator('.pv-tab', { hasText: label }).click();
const enquiryPanel = (page: Page) => page.locator('.pv-side .glowb');
const pickEnquiryMode = (page: Page, label: string) =>
  enquiryPanel(page).locator('.seg2 button', { hasText: label }).click();
const fillProjectEnquiry = async (page: Page) => {
  await enquiryPanel(page).locator('input[autocomplete="name"]').fill('Hirut Alemayehu');
  await enquiryPanel(page).locator('input[type="tel"]').fill('0911 223 344');
};
/** Sends the panel (its `-sent` variant fakes the API: the design's GS-000131) and waits for its confirmation. */
const sendProjectEnquiry = async (page: Page) => {
  await fillProjectEnquiry(page);
  await enquiryPanel(page).locator('.btn-gold').click();
  await enquiryPanel(page).locator('[role="status"]').waitFor();
};

/** One project in one view state, as a variant of the `project` page. */
const projectVariant = (
  name: string,
  project: ProjectKey,
  steps?: (page: Page, side: QaSide) => Promise<unknown>,
  { lead, ...extra }: Partial<QaVariant> & { lead?: string | null } = {},
): QaVariant => ({
  name,
  target: '.pv',
  ...(project !== 'sarbet' && { path: `/projects/${PROJECT_SLUG[project]}` }),
  setup: projectState(project, steps, lead),
  ...extra,
});

/** The enquiry panel (`aside.pv-side`) of a project in a state. */
const enquiryVariant = (
  name: string,
  project: ProjectKey,
  steps: (page: Page, side: QaSide) => Promise<unknown>,
  widths = [1440],
): QaVariant =>
  projectVariant(name, project, steps, {
    target: '.pv-side',
    widths,
    // Confirmations: the design's GS-000131.
    ...(name.endsWith('-sent') && { lead: 'GS-000131' }),
  });

// ── Diaspora (Diaspora.dc.html) ─────────────────────────────────────────────────────────────────────────────────
/**
 * The booker once our island has hydrated and follows the browser's (frozen) clock: its first day chip is the
 * design's "Mon 2 Nov" on both sides (the server renders its own day first).
 */
const bookerReady = (page: Page) => page.locator('#book .chipb', { hasText: 'Mon 2 Nov' }).waitFor();
const BOOKER = '#book .glowb';

/** The journey with step `n` (0-based) chosen. */
const journeyStep = (n: number, name: string, widths: number[]): QaVariant => ({
  name,
  widths,
  target: '#journey',
  hide: OVERLAYS,
  setup: async (page) => {
    await bookerReady(page);
    await page.locator('#journey [role="tab"]').nth(n).click();
    await pointerAway(page);
  },
});

/** The FAQ after a click on question `n` (0-based; the first is open, so a click on it closes it). */
const faqState = (n: number, name: string, widths: number[]): QaVariant => ({
  name,
  widths,
  target: 'section.sec:has(.faq)',
  hide: OVERLAYS,
  setup: async (page) => {
    await bookerReady(page);
    await page.locator('.faq button').nth(n).click();
    await pointerAway(page);
  },
});

/** A section of /am/diaspora (English copy under the Amharic header) vs the design's. */
const diasporaAm = (name: string, target: string): QaVariant => ({
  name,
  path: '/am/diaspora',
  target,
  hide: OVERLAYS,
  setup: bookerReady,
});

/** Like fakeLead, for forms that may answer without a reference (Insights' media kit: `reference: null`). */
const fakeLeadReference = async (page: Page, side: QaSide, reference: string | null) => {
  if (side === 'ours') {
    await page.route('**/api/leads', (route) =>
      route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ok: true, reference }) }),
    );
  }
};

/**
 * Insights: a category tab. Ours opens its URL (/insights?category=market, the menu's link); the reference clicks the
 * tab. `whole`: the whole page (the tab selected, the featured report gone), else `#results`.
 */
const insightsCategory = (n: number, category: string, whole = false): QaVariant => ({
  name: `cat-${category}`,
  path: `/insights?category=${category}`,
  ...(whole ? {} : { target: '#results', hide: OVERLAYS }),
  setup: async (page, side) => {
    if (side === 'reference') await page.locator('.cat-tabs button').nth(n).click();
    await page.locator('.cat-tabs button.on').nth(0).waitFor();
    // The click scrolled the reference's tab strip sideways (at 390 px); a link does not.
    await page.evaluate(() => document.querySelector('.cat-tabs')!.scrollTo(0, 0));
    await pointerAway(page);
    await toTop(page);
  },
});

// ── Article page (Insights.dc.html's article reader) ─────────────────────────────────────────────────────────────
/** The articles the `article` variants read: their slug (ours) and title (the card the reference clicks). */
const ARTICLES = {
  a01: { slug: 'addis-ababa-homes-market-q3-2026-review', title: 'Addis Ababa homes market: Q3 2026 review' },
  g02: {
    slug: 'how-to-verify-a-title-deed-in-addis-ababa-before-you-pay',
    title: 'How to verify a title deed in Addis Ababa before you pay',
  },
  g01: { slug: 'off-plan-or-ready-to-move-how-to-choose', title: 'Off-plan or ready to move? How to choose' },
  p01: {
    slug: 'galaxy-star-opens-the-launch-list-for-summit-park-residences',
    title: 'Galaxy Star opens the launch list for Summit Park Residences',
  },
  d01: {
    slug: 'buying-from-abroad-the-diaspora-checklist-step-by-step',
    title: 'Buying from abroad: the diaspora checklist, step by step',
  },
} as const;
type ArticleKey = keyof typeof ARTICLES;

/**
 * The reference opens the reader the way a visitor does: "Read the report" for the featured report (a01), else the
 * article's card in the grid ("Load more" first when it is past the first nine).
 */
const openArticle = async (page: Page, side: QaSide, key: ArticleKey) => {
  if (side !== 'reference') return;
  if (key === 'a01') await page.locator('.pj-feat .btn-gold', { hasText: 'Read the report' }).click();
  else {
    const card = page.locator(`#results .cimg-btn[aria-label="Read: ${ARTICLES[key].title}"]`);
    if (!(await card.count())) await page.locator('#results .btn-ghost', { hasText: 'Load more' }).click();
    await card.click();
  }
  await page.locator('.pv .rd-body').waitFor();
};

/**
 * An article in a state: the faked lead API first (`lead`), open it (reference), run the steps (both sides), lay the
 * sheet out at full height for the capture (unfixView, as the project page).
 */
const articleState =
  (key: ArticleKey, steps?: (page: Page, side: QaSide) => Promise<unknown>, lead?: string | null) =>
  async (page: Page, side: QaSide) => {
    if (lead !== undefined) await fakeLeadReference(page, side, lead);
    await openArticle(page, side, key);
    if (steps) await steps(page, side);
    await unfixView(page);
  };

/** One article in one state, as a variant of the `article` page (the whole sheet by default). */
const articleVariant = (
  name: string,
  key: ArticleKey,
  steps?: (page: Page, side: QaSide) => Promise<unknown>,
  { lead, ...extra }: Partial<QaVariant> & { lead?: string | null } = {},
): QaVariant => ({
  name,
  target: '.pv',
  ...(key !== 'a01' && { path: `/insights/${ARTICLES[key].slug}` }),
  setup: articleState(key, steps, lead),
  ...extra,
});

/** "Copy link": the clipboard may take it (ours only confirms once it has), then the confirmation shows. */
const copyLink = async (page: Page, button: string) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.locator(button).click();
  await page.locator(button, { hasText: '✓ Link copied' }).waitFor();
  await pointerAway(page);
};

const ASIDE_BRIEF = '.rd-side .panel';

// ── About (About.dc.html) ───────────────────────────────────────────────────────────────────────────────────────
/**
 * The meeting form once our island has hydrated and follows the browser's (frozen) clock: its first day is the
 * design's "Mon 2 Nov" on both sides (the server renders its own days first).
 */
const meetingReady = (page: Page) => page.locator('#visit .day', { hasText: '2 Nov' }).first().waitFor();
const MILESTONES = '#story > .wrap > div:last-child';
const MEETING = '#visit .glowb';

/** The timeline with year `n` (0-based) chosen. */
const timelineYear = (n: number, year: string, widths: number[]): QaVariant => ({
  name: `timeline-${year}`,
  widths,
  target: MILESTONES,
  hide: OVERLAYS,
  setup: async (page) => {
    await meetingReady(page);
    await page.locator('.tl-rail .tl-y').nth(n).click();
    await page.locator('.tl-card .kicker', { hasText: year }).waitFor();
    await loadAllImages(page);
    await pointerAway(page);
  },
});

/** The application dialog, opened by a role's "Apply" (`role` = its 0-based row) or by the open application. */
const openApplication = async (page: Page, role: number | 'open') => {
  await meetingReady(page);
  await (role === 'open' ? page.locator('#careers button.lnk') : page.locator('#careers .role .btn').nth(role)).click();
  await page.locator('.mdl .box2').waitFor();
};

/** A careers dialog state, compared in the viewport (the dialog is fixed, over the page). */
const careersVariant = (name: string, setup: (page: Page, side: QaSide) => Promise<void>): QaVariant => ({
  name,
  target: '.mdl',
  viewport: true,
  setup: async (page, side) => {
    await setup(page, side);
    await settleBehind(page);
  },
});

/** A section of /am/about (English copy under the Amharic header) vs the design's. */
const aboutAm = (name: string, target: string): QaVariant => ({
  name,
  path: '/am/about',
  target,
  hide: OVERLAYS,
  setup: meetingReady,
});

// ── CRM screens ─────────────────────────────────────────────────────────────────────────────────────────────────

/** The sidebar's data-driven parts (badge counts, the signed-in person) and the bell (its unread dot). */
const CRM_CHROME_MASK = [
  '.side .badge',
  // The schedule badge: open follow-ups due by tonight (the seed has one, GS-000123’s overdue call).
  '.side a.ni:has-text("Follow-ups")',
  'aside.side > div:last-child > div:last-child',
  'header.top button[aria-label^="Notifications"]',
];
/** The list's data-driven values: avatars (colours), "GS-000131 · 4 min ago" (time), the SLA chips (time). */
const CRM_LIST_MASK = ['.lrow > span:first-child', '.lrow > span:nth-child(2) > .sub', '.lrow > .sla'];
/** The panel's: the avatar, the SLA chip, the score ring (not in R1: hidden), the suggested owner (routing state). */
const CRM_PANEL_MASK = [
  'aside.r > section.card:first-child > div:first-child > span:first-child',
  'aside.r .sla',
  'aside.r .ring',
  'aside.r .t-gold',
];
/** Panel variants: the sticky top bar would cover the panel once a click scrolled it; the toast is fixed. */
const CRM_PANEL_HIDE = ['header.top', '.toast'];
const CRM_LEADS_MASK = [...CRM_CHROME_MASK, '.kv2 b', ...CRM_LIST_MASK, ...CRM_PANEL_MASK];

/** Ours re-renders from the server after a URL change: wait until `selector`'s text has `want` and nothing is pending. */
async function crmSettled(page: Page, selector: string, want: string) {
  await page.waitForFunction(
    ([sel, w]) =>
      (document.querySelector(sel)?.textContent ?? '').includes(w) &&
      !document.querySelector('main.content[aria-busy="true"]'),
    [selector, want] as const,
  );
}

/** Picks a lead in the list (both sides); ours waits for the server's panel. */
const crmPick = (id: string, name: string) => async (page: Page, side: QaSide) => {
  await page.locator('section.l button.row', { hasText: id }).click();
  if (side === 'ours') await crmSettled(page, 'aside.r strong', name);
};

/** The status segment (Open, Nurture, All). */
const crmStatus = (label: string) => async (page: Page, side: QaSide) => {
  await page.locator('.seg button', { hasText: label }).click();
  if (side === 'ours') await crmSettled(page, '.seg button.on', label);
};

/**
 * Ours answers the panel's actions with what the CRM API would (its message and the change on screen) instead of
 * changing the dev database: QA compares what the result looks like; the real API is covered by
 * tests/db/crm-leads.test.ts and tests/e2e/crm-leads.spec.ts.
 */
const fakeCrmAction = async (
  page: Page,
  side: QaSide,
  answer: (body: Record<string, unknown>) => Record<string, unknown>,
) => {
  if (side !== 'ours') return;
  await page.route('**/api/crm/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, ...answer((route.request().postDataJSON() ?? {}) as Record<string, unknown>) }),
    }),
  );
};

/** The design's toast after an action (both sides), with the pointer off the button it clicked. */
const crmToast = async (page: Page) => {
  await page.locator('main .toast').waitFor();
  await pointerAway(page);
};

// ── The customer profile (CrmLead) ──────────────────────────────────────────────────────────────────────────────

const LEAD_HEADER = 'main.content > .card';
const LEAD_TIMELINE = 'section[aria-labelledby="tl-h"]';
const LEAD_FOLLOW_UP = 'section[aria-labelledby="nf-h"]';
const LEAD_LOG = 'section[aria-labelledby="log-h"]';
const LEAD_RESERVATION = 'section[aria-labelledby="rs-h"]';
/** Data-driven values: the user block, badges, dates (seeded relative to today), and texts listed in the README. */
const CRM_LEAD_MASK = [
  '.side .badge',
  '.side a.ni:has-text("Follow-ups")',
  'aside.side > div:last-child',
  `${LEAD_HEADER} > div:first-child .sub`,
  'section[aria-labelledby="a-h"] dl > dd:nth-of-type(3)',
  'section[aria-labelledby="a-h"] dl > dd:nth-of-type(4)',
  '.utm',
  '.prop .sub',
  `${LEAD_TIMELINE} .tl .sub`,
  `${LEAD_TIMELINE} .tl > li:nth-last-child(5) > .body`,
  // The seeded "Follow-up overdue" names the follow-up's due date.
  `${LEAD_TIMELINE} .tl > li:nth-last-child(6) > .body`,
  `${LEAD_FOLLOW_UP} .task .sub`,
  'section[aria-labelledby="sv-h"] .sub',
  'input[type="date"]',
];
/** The sticky top bar would cover a card once a click scrolled the page. */
const LEAD_HIDE = ['header.top'];

type FakeAnswer = { status?: number; body: Record<string, unknown> };
/**
 * Ours answers the profile's actions with what the CRM API would (the change and the new timeline entry) instead of
 * changing the dev database; the real API is covered by tests/db/crm-lead.test.ts and tests/e2e/crm-lead.spec.ts.
 */
const fakeProfileApi = async (page: Page, side: QaSide, answer: (path: string) => FakeAnswer) => {
  if (side !== 'ours') return;
  await page.route('**/api/crm/**', (route) => {
    const a = answer(new URL(route.request().url()).pathname);
    return route.fulfill({
      status: a.status ?? 200,
      contentType: 'application/json',
      body: JSON.stringify(a.status && a.status >= 400 ? a.body : { ok: true, message: 'Saved', ...a.body }),
    });
  });
};
let fakeEvent = 0;
/** A timeline entry as the API answers it ("just now", by the person who acted). */
const justNow = (title: string, text: string, tone: '' | 'g' | 'r' | 'gr' = 'g') => ({
  id: `a:qa-${++fakeEvent}`,
  title,
  when: 'just now',
  by: 'Selam T.',
  text,
  tone,
  web: false,
  at: new Date().toISOString(),
});
const LOST = {
  patch: { stage: 'lost', lostFrom: 'negotiation', lostReason: 'Budget too low' },
  events: [justNow('Marked lost', 'Reason: Budget too low', 'r')],
};
const REOPENED = {
  patch: { stage: 'negotiation', lostReason: null },
  events: [justNow('Lead reopened', 'Back to Negotiation')],
};
/** Ours: the action's answer applied and the refreshed page rendered. */
const leadSettled = (page: Page) =>
  page.waitForFunction(() => !document.querySelector('main.content[aria-busy="true"]'));
const pickStage = (label: string) => async (page: Page, side: QaSide) => {
  const key = label.toLowerCase().replace(' ', '_');
  await fakeProfileApi(page, side, () => ({
    body: {
      patch: { stage: key },
      events: [justNow('Stage changed', `Negotiation → ${label} · logged in audit trail`)],
    },
  }));
  await page.locator('.steps button', { hasText: label }).click();
  await page.locator('.steps button.cur', { hasText: label }).waitFor();
  if (side === 'ours') await leadSettled(page);
  await pointerAway(page);
};
const markLostWith = (reason: string | null) => async (page: Page, side: QaSide) => {
  await fakeProfileApi(page, side, (path) => ({ body: path.endsWith('/reopen') ? REOPENED : LOST }));
  await page.getByRole('button', { name: 'Mark lost' }).click();
  await page.locator('.modal[aria-label="Mark lead as lost"]').waitFor();
  if (reason) {
    await page.locator('.modal[aria-label="Mark lead as lost"] select').selectOption({ label: reason });
    await page.getByRole('button', { name: 'Confirm lost' }).click();
    await page.locator('section[aria-labelledby="oc-h"]').waitFor();
    if (side === 'ours') await leadSettled(page);
  }
  await pointerAway(page);
};
const taskButton = (name: string, task: Record<string, unknown>) => async (page: Page, side: QaSide) => {
  await fakeProfileApi(page, side, () => ({
    body: {
      patch: {
        task: {
          id: 1,
          title: 'Call Abel — payment schedule',
          sub: 'Assigned to Yonas K. · created by system',
          ...task,
        },
      },
    },
  }));
  await page.locator(LEAD_FOLLOW_UP).getByRole('button', { name, exact: true }).click();
  await page.locator(`${LEAD_FOLLOW_UP} .task .p`, { hasText: String(task.due) }).waitFor();
  if (side === 'ours') await leadSettled(page);
  await pointerAway(page);
};

// ── The Pipeline (CrmPipeline) ────────────────────────────────────────────────────────────────────────────────

/** The sidebar's data (badges, the signed-in person) and the bell's unread dot. */
const PIPE_CHROME = [
  '.side .badge',
  '.side a.ni:has-text("Follow-ups")',
  'aside.side > div:last-child',
  'header.top button[aria-label^="Notifications"]',
];
/** "14 leads shown · ETB 204.4M active pipeline · …": counts and sums of the data. */
const PIPE_SUB = 'main.content > div:first-child > div:first-child > .sub';
/** A card's data: its ID and priority, name and company, property, source line, and its agent and due date (or the
 * "Assign agent…" select). */
const CARD_TEXT = [
  '.lc > div:first-child > .sub',
  '.lc > div:first-child > .pri',
  '.lc > a',
  '.lc > span',
  '.lc > div:nth-of-type(2)',
  '.lc > div:last-child > :first-child',
];
/** The masked card texts whose width follows the data (priority, the agent and due date) get one width on both
 * sides, and an empty company line the height of a full one. */
const CARD_CSS =
  '.lc > div:first-child > .pri{width:72px;justify-content:flex-end}' +
  '.lc > div:last-child > :first-child{width:130px}.lc > a > .sub{min-height:1lh}';
/** A column's value ("ETB 12.9M · unit held for lead"). */
const COL_VALUE = '.colh > .sub';
/** The list's cells whose text length differs (phone, campaign), held at one width on both sides, and masked. */
const LIST_CSS =
  '.tbl td:nth-child(3) .sub,.tbl td:nth-child(5) .sub{display:block;width:140px;overflow:hidden;white-space:nowrap}';
const LIST_MASK = ['.tbl td:nth-child(3) .sub', '.tbl td:nth-child(5) .sub'];

const addCss = (css: string) => async (page: Page) => {
  await page.addStyleTag({ content: css });
};
const steps =
  (...fns: ((page: Page, side: QaSide) => Promise<unknown>)[]) =>
  async (page: Page, side: QaSide) => {
    for (const fn of fns) await fn(page, side);
  };
/** Ours re-renders from the server after a URL change: wait until the URL has `part` and nothing is pending. */
async function pipeSettled(page: Page, part: string) {
  await page.waitForURL((u) => u.search.includes(part));
  await page.waitForFunction(() => !document.querySelector('main.content[aria-busy="true"]'));
}
const pipeAgent = (label: string) => async (page: Page, side: QaSide) => {
  await page.locator('main .card label', { hasText: 'Agent' }).first().locator('select').selectOption({ label });
  if (side === 'ours') await pipeSettled(page, 'owner=');
};
const pipeDue = (label: string) => async (page: Page, side: QaSide) => {
  await page.locator('.seg[aria-label="Follow-up due"] button', { hasText: label }).click();
  if (side === 'ours') await pipeSettled(page, 'due=');
  await pointerAway(page);
};
const pipeList = async (page: Page, side: QaSide) => {
  await page.locator('.seg[aria-label="View"] button', { hasText: 'List' }).click();
  if (side === 'ours') await pipeSettled(page, 'view=list');
  await page.locator('.tbl').waitFor();
};
/** Brings a column into view (the board scrolls sideways; the capture clips the page at the element's box). */
const showColumn = (name: string) => async (page: Page) => {
  await page
    .locator(`section.col[aria-label="${name}"]`)
    .evaluate((el) => el.scrollIntoView({ block: 'nearest', inline: 'start' }));
};
/** The first row's checkbox (both sides list GS-000123 alone when searching "Abel"). */
/** The top bar's search (both sides filter as you type; ours through the URL). */
const pipeSearch = (text: string) => async (page: Page, side: QaSide) => {
  const input = page.locator('header.top input[type="search"]');
  await input.fill(text);
  await input.press('Enter');
  if (side === 'ours') await pipeSettled(page, 'q=');
  await input.blur();
};
/** Next's dev-mode "Issue" badge (the reference's runtime logs one) and the sticky top bar, over low targets. */
const PIPE_HIDE = ['header.top', 'nextjs-portal'];
const pipeSelectFirst = async (page: Page) => {
  await page.locator('.tbl tbody input.ck').first().check();
  await page.locator('.bulk').waitFor();
  await pointerAway(page);
};

// ── The Dashboard (CrmDashboard) ──────────────────────────────────────────────────────────────────────────────

/** The sidebar's data, the bell, and the "View as" select (the role in effect: the design's Sales Manager). */
const DASH_CHROME = [...PIPE_CHROME, 'header.top label:has(> select)'];
const DASH_HEAD = 'main.content > div:first-child > div:first-child';
/** Every figure and list on the page: the dev database's, not the design's sample (docs/qa/crm-dashboard/README.md). */
const DASH_DATA = [
  `${DASH_HEAD} > .live`,
  `${DASH_HEAD} > .sub`,
  '.kpi .kv',
  '.kpi .kd',
  // The chart with its axis and end labels (they stand outside its box).
  'section[aria-labelledby="trend-h"] > div:last-child',
  '.frow .ftrack',
  '.frow > span:nth-child(3)',
  'section[aria-labelledby="fun-h"] > div:last-child strong',
  '#sources > div:last-child',
  'section[aria-labelledby="rl-h"] .tw',
  'section[aria-labelledby="fu-h"] .ch .sub',
  'section[aria-labelledby="fu-h"] > div:last-child',
  '#visits > div:last-child',
  '.feed',
  '#top .tw',
  '#inventory .ch .sub',
  '#inventory .stack',
  '#inventory strong',
  '#inventory .vis',
  '#team > div:last-child',
];
/**
 * On both sides: the lists whose length is data get one height (and are masked); the date line, the KPI notes, a
 * follow-up's title and line, and the latest properties one line each, so what is around them lines up.
 */
const DASH_CSS =
  `${DASH_HEAD} > .sub{max-width:300px;white-space:nowrap;overflow:hidden}` +
  '.kpi .kd{white-space:nowrap;overflow:hidden}' +
  '.fu .fut,.fu .fut + .sub{white-space:nowrap;overflow:hidden}' +
  '#sources > div:last-child{height:330px;overflow:hidden}' +
  'section[aria-labelledby="fu-h"] > div:last-child,#visits > div:last-child,.feed{height:420px;overflow:hidden}' +
  '#top .tw{height:300px;overflow:hidden}' +
  '#inventory .vis > span:first-child{min-width:0;overflow:hidden;white-space:nowrap}' +
  '.tip{width:180px}';
const DASH_ROLE_LABELS: Record<'sales_agent' | 'marketing' | 'content_editor' | 'viewer', string> = {
  sales_agent: 'Sales Agent',
  marketing: 'Marketing',
  content_editor: 'Content Editor',
  viewer: 'Viewer / Management',
};
/** The design shows a role with its own "View as" select; ours is captured viewing as that role (`viewAs`). */
const designRole = (role: keyof typeof DASH_ROLE_LABELS) => async (page: Page, side: QaSide) => {
  if (side === 'reference') {
    await page.locator('header.top select').selectOption({ label: DASH_ROLE_LABELS[role] });
    await page.locator('.banner').waitFor();
  }
};
/** Ours re-renders from the server after a URL change or an action. */
const dashSettled = (page: Page) =>
  page.waitForFunction(() => !document.querySelector('main.content[aria-busy="true"]'));

// ── Follow-ups & visits (CrmSchedule) ─────────────────────────────────────────────────────────────────────────

const SCHED_CHROME = ['.side .badge', '.side a.ni:has-text("Follow-ups")', 'aside.side > div:last-child'];
const SCHED_CAL = 'section[aria-labelledby="cal-h"]';
const SCHED_DRAWER = 'aside.drawer';
const SCHED_TASKS = 'section[aria-labelledby="fu-h"]';
/** The calendar and the drawer side by side. */
const SCHED_ROW = 'main.content > div:nth-child(2)';
/** "Every visit is linked … · 12 visits this week": the count is the data's. */
const SCHED_SUB = 'main.content > div:first-child > div:first-child > .sub';
/** A card's person and its time · place line: the seed's people (docs/qa/crm-schedule/README.md). */
const SCHED_SHOWN = '.ev:not([aria-label^="Abel Girma"]):not([aria-label^="Open house"])';
const SCHED_CARD_TEXT = [`${SCHED_SHOWN} > b`, `${SCHED_SHOWN} > span:first-of-type`];
/** The drawer's person and lead line, and its last line (ours names the agent's reminders: a copy change). */
const SCHED_WHO = [
  `${SCHED_DRAWER} strong.disp`,
  `${SCHED_DRAWER} strong.disp + .sub`,
  `${SCHED_DRAWER} > .sub:last-child`,
];
/** The tasks are the dev database's: the list and the tab counts masked, the list held at one height. */
const SCHED_TASK_DATA = [`${SCHED_TASKS} .seg button`, `${SCHED_TASKS} > div:last-child`];
/**
 * Hidden on both sides: GS-000123's visits (SV-2035, SV-2047) follow CrmLead's dates (relative to the seeding day,
 * so their weekday changes), and the design's open house (SV-2052) is not seeded (open-house events are deferred).
 */
const SCHED_HIDDEN = ['.ev[aria-label^="Abel Girma"]', '.ev[aria-label^="Open house"]'];
const SCHED_CSS =
  `${SCHED_HIDDEN.join(',')}{visibility:hidden!important}` +
  // Today's date is gold: the design's Monday, ours the day QA runs (both plain).
  '.dh b{color:inherit!important}' +
  `${SCHED_TASKS} > div:last-child{height:300px;overflow:hidden}` +
  `${SCHED_SUB}{display:inline-block;width:420px;white-space:nowrap;overflow:hidden}`;
/** Ours re-renders from the server after a URL change or an action. */
const schedSettled = (page: Page) =>
  page.waitForFunction(() => !document.querySelector('main.content[aria-busy="true"]'));
const schedAgent = (label: string) => async (page: Page, side: QaSide) => {
  await page.locator('main.content label', { hasText: 'Agent' }).locator('select').selectOption({ label });
  if (side === 'ours') {
    await page.waitForURL((u) => u.search.includes('agent='));
    await schedSettled(page);
  }
  await pointerAway(page);
};
const schedWeek = (label: string) => async (page: Page, side: QaSide) => {
  await page.locator('.seg[aria-label="Week"] button', { hasText: label }).click();
  if (side === 'ours') {
    await page.waitForURL((u) => u.search.includes('week='));
    await schedSettled(page);
  }
  await pointerAway(page);
};
/** Picks the card whose time · place line is `line` (the same visit on both sides). */
const schedPick = (line: string) => async (page: Page) => {
  await page.locator('.ev', { hasText: line }).click();
  await page.locator('.ev.on', { hasText: line }).waitFor();
  // At 390 px the click scrolls the calendar sideways, by a different amount on each side: back to the start.
  await page.evaluate(() => document.querySelector('.calw')?.scrollTo(0, 0));
  await pointerAway(page);
};
/**
 * A status button on the selected visit. Ours answers with what the API would (the new status) instead of changing the
 * dev database; Completed, No-show and Cancelled first open the outcome form (an addition), filled and saved.
 */
const schedStatus = (label: string) => async (page: Page, side: QaSide) => {
  const key = {
    Scheduled: 'scheduled',
    Confirmed: 'confirmed',
    Completed: 'completed',
    Cancelled: 'cancelled',
    'No-show': 'no_show',
  }[label]!;
  if (side === 'ours') {
    await page.route('**/api/crm/visits/**', (route) => {
      const id = /\/visits\/(SV-\d+)\//.exec(route.request().url())?.[1] ?? '';
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, message: `${id} ${label.toLowerCase()}`, id, patch: { id, status: key } }),
      });
    });
  }
  await page.locator('.stbtns button', { hasText: label }).click();
  if (side === 'ours' && ['completed', 'cancelled', 'no_show'].includes(key)) {
    const form = page.locator('form[data-qa-extra="outcome"]');
    await form.locator('textarea').fill('QA outcome');
    await form.locator('button[type="submit"]').click();
    await form.waitFor({ state: 'detached' });
  }
  await page.locator('.stbtns button.on', { hasText: label }).first().waitFor();
  if (side === 'ours') await schedSettled(page);
  await pointerAway(page);
};

// ── Reports, roles & audit (CrmReports) ───────────────────────────────────────────────────────────────────────

const REP = 'section[aria-labelledby="rp-h"]';
/** The report's right column: its block (title, bars) and its table. */
const REP_BODY = `${REP} > div:last-child > div:last-child`;
const REP_BARS = `${REP_BODY} > div:first-child > div:last-child`;
const REP_TOTAL = `${REP_BODY} > div:first-child > div:first-child > .sub`;
const REP_TABLE = `${REP_BODY} > .tw:not([data-qa-extra])`;
const USERS = 'section[aria-labelledby="us-h"]';
const AUDIT = 'section[aria-labelledby="au-h"]';
const SEC = 'section[aria-labelledby="sec-h"]';
/** The sidebar's live counts and the signed-in person (the design: System Admin). */
const REP_CHROME = ['.side .badge', '.side a.ni:has-text("Follow-ups")', 'aside.side > div:last-child'];
/**
 * The data (docs/qa/crm-reports/README.md): the report's total, bars and table; the users (the count, the people);
 * the security checks' lines and the ones not done yet; the audit log's events.
 */
const REP_DATA = [
  REP_TOTAL,
  REP_BARS,
  REP_TABLE,
  `${USERS} > div:first-child > .sub`,
  `${USERS} .tw`,
  `${SEC} .chk .sub`,
  `${SEC} .chk:nth-child(n+3) .tick`,
  `${AUDIT} .tw`,
];
/**
 * On both sides: the lists whose length is data at one height (their boxes masked whole: a wider table overflows its
 * clipped box), the texts whose length is data on one line, and the Project select at one width (ours lists the 13
 * real projects).
 */
const REP_CSS =
  `${REP_BARS}{height:240px;overflow:hidden}${REP_TABLE}{height:340px;overflow:hidden}` +
  `${USERS} .tw{height:500px;overflow:hidden}${AUDIT} .tw{height:480px;overflow:hidden}` +
  `${USERS} > div:first-child > .sub{width:250px;white-space:nowrap;overflow:hidden}` +
  `${SEC} .chk .sub{display:inline-block;width:220px;white-space:nowrap;overflow:hidden;vertical-align:top}` +
  `${REP} > div:first-child label:nth-of-type(3) > .sel{width:150px}`;
/** The design's seven reports, in its order (src/lib/crm/reports.ts `REPORTS`). */
const REPORT_TABS = [
  ['leads', 'Lead report'],
  ['property', 'Property interest'],
  ['visits', 'Site visit report'],
  ['reservations', 'Reservation report'],
  ['sales', 'Sales report'],
  ['source', 'Marketing source'],
  ['lost', 'Lost lead report'],
] as const;
/** Reports whose rows are fixed (every status or outcome, 0 included): their rows' structure is compared. */
const FIXED_ROWS: string[] = ['leads', 'visits', 'reservations'];
/** Ours re-renders from the server after a URL change: wait until the URL has `part` and nothing is pending. */
async function repSettled(page: Page, part: string) {
  await page.waitForURL((u) => u.search.includes(part));
  await page.waitForFunction(() => !document.querySelector('main.content[aria-busy="true"]'));
}
const pickReport = (key: string, title: string) => async (page: Page, side: QaSide) => {
  await page.locator('nav.rl button', { hasText: new RegExp(`^${title}`) }).click();
  if (side === 'ours' && key !== 'lost') await repSettled(page, `report=${key}`);
  await pointerAway(page);
};

// ── Units & reservations (CrmInventory) ───────────────────────────────────────────────────────────────────────

/** The sidebar's live counts and the signed-in person (the design: Selam Tesfaye, Sales Manager). */
const INV_CHROME = ['.side .badge', '.side a.ni:has-text("Follow-ups")', 'aside.side > div:last-child'];
const INV_TILES = 'section[aria-label="Projects"]';
const INV_UNITS = 'section[aria-labelledby="u-h"]';
const INV_UNITS_HEAD = `${INV_UNITS} > div:first-child`;
const INV_ASIDE = 'main.content > div:last-child > aside';
const INV_CARD = 'section[aria-labelledby="sel-h"]';
const INV_TRAIL = 'section[aria-labelledby="au-h"]';
/**
 * The data (docs/qa/crm-inventory/README.md): the sync line, the expiry count, the tiles' names, figures and stacks,
 * the chips' counts, the table's cells, the selected unit's project name, its reservation's dates and the trail.
 */
const INV_DATA = [
  'main.content > div:first-child > .sync',
  '.alertb',
  `${INV_TILES} .proj > span`,
  `${INV_UNITS_HEAD} .chipv`,
  `${INV_UNITS} .tbl tbody td`,
  '#sel-h',
  `${INV_CARD} .preview strong.disp`,
  `${INV_CARD} > div[style*="--r-247-194-90"] > .sub`,
  `${INV_TRAIL} .audit`,
];
/**
 * On both sides: four tiles (the design's four projects; ours lists every project, the picked one first) and ten rows
 * (ours pages 50 units) in columns of one width (the cells' lengths are data); the trail at one height; the sync line, the chips and the heading at one width; the tiles'
 * lines and the preview's title on one line (ours names the projects in full: "Bole Sky Residences").
 */
const INV_CSS =
  `${INV_TILES} > .proj:nth-child(n+5){display:none}` +
  `${INV_TILES}:has(> .proj[aria-pressed="true"]) > .proj:nth-child(n+4):not([aria-pressed="true"]){display:none}` +
  `${INV_TILES} > .proj[aria-pressed="true"]{order:-1;display:flex}` +
  `${INV_UNITS} .tbl tbody tr:nth-child(n+11){display:none}${INV_UNITS} .tbl{table-layout:fixed}` +
  `${INV_TRAIL} .audit{height:170px;overflow:hidden}` +
  `${INV_TILES} .proj > span,${INV_CARD} .preview strong.disp{white-space:nowrap;overflow:hidden}` +
  'main.content > div:first-child > .sync{width:330px;white-space:nowrap;overflow:hidden}' +
  `${INV_UNITS_HEAD} .chipv{width:112px;overflow:hidden;white-space:nowrap}` +
  '#sel-h{width:210px;white-space:nowrap;overflow:hidden}';
/** Ours re-renders from the server after a URL change: wait until the URL has `part` and nothing is pending. */
async function invSettled(page: Page, part?: string) {
  if (part) await page.waitForURL((u) => u.search.includes(part));
  await page.waitForFunction(() => !document.querySelector('main.content[aria-busy="true"]'));
}
const invStatus = (label: 'Available' | 'Reserved' | 'Sold') => async (page: Page, side: QaSide) => {
  await page.locator(`${INV_UNITS_HEAD} .chipv`, { hasText: new RegExp(`^${label} · `) }).click();
  if (side === 'ours') await invSettled(page, `status=${label.toLowerCase()}`);
  await pointerAway(page);
};
/** The reference selects a unit with its row; ours opens it from the URL (`path`), its row maybe on another page. */
const invPick = (code: string) => async (page: Page, side: QaSide) => {
  if (side === 'reference') await page.locator('.tbl .rowbtn', { hasText: new RegExp(`^${code}$`) }).click();
  await page.locator('#sel-h', { hasText: code }).waitFor();
  await pointerAway(page);
};
/** A status button of the selected unit (opens the reserve form or a confirmation). */
const invSeg = (label: 'Available' | 'Reserved' | 'Sold') => async (page: Page) => {
  await page.locator('.seg[aria-label="Unit status"] button', { hasText: label }).click();
  await page.locator(`${INV_CARD} .modal`).waitFor();
  await pointerAway(page);
};
/**
 * Confirms the open dialog. Ours answers with what the API would (the design's resulting unit and trail entry) instead
 * of changing the dev database; the real transitions are covered by tests/db/crm-inventory.test.ts and the e2e tests.
 */
const invConfirm =
  (action: string, answer: (unitId: string) => Record<string, unknown>, button: string) =>
  async (page: Page, side: QaSide) => {
    if (side === 'ours') {
      await page.route(`**/api/crm/inventory/units/*/${action}`, (route) => {
        const unitId = /units\/([0-9a-f-]{36})\//.exec(route.request().url())?.[1] ?? '';
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, ...answer(unitId) }),
        });
      });
    }
    await page.locator(INV_CARD).getByRole('button', { name: button, exact: true }).click();
    await page.locator(`${INV_CARD} .modal`).waitFor({ state: 'detached' });
    await page.locator(`${INV_TRAIL} .au.new`).first().waitFor();
    if (side === 'ours') await invSettled(page);
    await pointerAway(page);
  };
/** The unit the design's reserve form makes: "Reserved for Abel Girma · GS-000123", 1 Nov → 8 Nov, Yonas K. */
const invReservedAnswer = (unitId: string) => ({
  message: 'PH-1801 reserved for GS-000123 until 8 Nov · the website now shows Reserved',
  unit: {
    id: unitId,
    status: 'reserved',
    reservation: {
      id: 'RS-0004',
      leadId: 'GS-000123',
      lead: 'Abel Girma · GS-000123',
      leadHref: '/admin/leads/GS-000123',
      agent: 'Yonas K.',
      agentId: null,
      resDates: '1 Nov → 8 Nov',
      left: 'Expires in 7 days',
      expired: false,
      expiresAt: '2026-11-08T20:59:00.000Z',
    },
  },
  audit: [{ id: 'au:qa', t: 'Available → Reserved · for GS-000123', s: 'just now · Selam T.' }],
});

// ── Website listings (CrmListings) ───────────────────────────────────────────────────────────────────────────────

/** The sidebar's live counts and the signed-in person (the design: Selam Tesfaye, Sales Manager). */
const LST_CHROME = ['.side .badge', 'aside.side > div:last-child'];
const LST_LIST = 'section[aria-label="Listings"]';
const LST_EDITOR = 'aside[aria-label="Edit listing"] > section:first-child';
const LST_PREVIEW = 'section[aria-labelledby="pv-h"]';
/** The rows' data-driven state: the unit's status pill, the featured star, the published switch. */
const LST_ROW_STATE = [`${LST_LIST} .lrow > .p`, `${LST_LIST} .lrow > .star`, `${LST_LIST} .lrow > .sw2`];
/**
 * Data (docs/qa/crm-listings/README.md): the figures, the tabs' counts, the rows' figures and state, the editor's
 * "last edited" line.
 */
const LST_DATA = [
  '.kv2 b',
  '.tabs2[aria-label="Type"] .n',
  `${LST_LIST} .hm`,
  ...LST_ROW_STATE,
  `${LST_EDITOR} > .ch .sub`,
];
/** Ours re-renders from the server after a URL change: wait until the URL has `part` and nothing is pending. */
async function lstSettled(page: Page, part?: string) {
  if (part) await page.waitForURL((u) => u.search.includes(part));
  await page.waitForFunction(() => !document.querySelector('main.content[aria-busy="true"]'));
}
/** A type tab (its label is followed by its count). */
const lstType = (label: string, key: string) => async (page: Page, side: QaSide) => {
  await page.locator('.tabs2[aria-label="Type"] button', { hasText: new RegExp(`^${label}`) }).click();
  if (side === 'ours') await lstSettled(page, `type=${key}`);
  await pointerAway(page);
};
/** An editor tab. */
const lstTab = (label: string) => async (page: Page) => {
  await page.locator('.tabs2[aria-label="Editor"] button', { hasText: label }).click();
  await pointerAway(page);
};
/**
 * "Publish changes" or a row's switch. Ours answers with what the API would instead of changing the dev database; the
 * real services are covered by tests/db/crm-listings.test.ts and the browser tests.
 */
const lstAnswer = (path: string, message: string) => async (page: Page, side: QaSide) => {
  if (side !== 'ours') return;
  await page.route(`**/api/crm/listings/${path}`, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, message }) }),
  );
};
/** The listing's title typed in the editor (a draft: "Unsaved changes", the preview follows). */
const lstTitle = (text: string) => async (page: Page) => {
  await page.locator(`${LST_EDITOR} .fg input[type="text"]`).first().fill(text);
  await pointerAway(page);
};
/** A toast is compared on its own: everything else hidden, the page at the top (the two sides scroll differently). */
const LST_TOAST_HIDE = ['aside.side', 'header.top', 'main.content > :not(.toast)'];
const lstTop = async (page: Page) => {
  await page.evaluate('window.scrollTo(0, 0)');
};
/** The floor plan's rooms are data (the seed's floor-plans.json; the design draws its own sample rooms). */
const LST_PLAN = [...LST_DATA, `${LST_EDITOR} .mplan`];
/** The Visibility & SEO tab's data: the page address and the search result's address and title. */
const LST_SEO = [
  ...LST_DATA,
  `${LST_EDITOR} label.f input[readonly]`,
  `${LST_EDITOR} .serp2 .u`,
  `${LST_EDITOR} .serp2 .t`,
];
/** On both sides: the rows' figures on two lines, the "last edited" line at two lines' height (its length is data). */
const LST_CSS =
  `${LST_LIST} .hm{white-space:nowrap;overflow:hidden}` +
  `${LST_EDITOR} > .ch .sub{display:block;height:34px;overflow:hidden}` +
  `${LST_EDITOR} .serp2 .u,${LST_EDITOR} .serp2 .t{white-space:nowrap;overflow:hidden}`;

// ── Projects (CrmProjects) ───────────────────────────────────────────────────────────────────────────────────────

const PJ_CHROME = ['.side .badge', 'aside.side > div:last-child'];
const PJ_LIST = 'section[aria-label="Projects"]';
const PJ_EDITOR = 'aside[aria-label="Edit project"] > section:first-child';
const PJ_PREVIEW = 'section[aria-labelledby="pv-h"]';
/**
 * Data (docs/qa/crm-projects/README.md): the figures, the milestones' names (the seed's, as the project page shows
 * them), the followers count on "Send to … followers".
 */
const PJ_DATA = [
  '.kv2 b',
  `${PJ_EDITOR} .ms strong`,
  `${PJ_EDITOR} .glowb2 > div:last-child > span:first-child > .sub`,
];
/** The launch list and waitlist: their figures and people are data (the design's sample; ours the website's sign-ups). */
const PJ_LIST_DATA = [...PJ_DATA, `${PJ_EDITOR} .tw`];
/** Ours re-renders from the server after a URL change: wait until the URL has `part` and nothing is pending. */
async function pjSettled(page: Page, part?: string) {
  if (part) await page.waitForURL((u) => u.search.includes(part));
  await page.waitForFunction(() => !document.querySelector('main.content[aria-busy="true"]'));
}
/** A status tab (its label is followed by its count). */
const pjStatus = (label: string, slug: string) => async (page: Page, side: QaSide) => {
  await page.locator('.tabs2[aria-label="Status"] button', { hasText: new RegExp(`^${label}`) }).click();
  if (side === 'ours') await pjSettled(page, `status=${slug}`);
  await pointerAway(page);
};
/** A project picked in the list. */
const pjPick = (name: string, slug: string) => async (page: Page, side: QaSide) => {
  await page.locator(`${PJ_LIST} button.row`, { hasText: name }).click();
  if (side === 'ours') await pjSettled(page, `project=${slug}`);
  await pointerAway(page);
};
/** An editor tab (the last one: the tab strip, which scrolls when it overflows, at its end on both sides). */
const pjTab = (label: string) => async (page: Page) => {
  await page.locator('.tabs2[aria-label="Editor"] button', { hasText: label }).click();
  if (label === 'Launch list' || label === 'Waitlist & followers') {
    await page.locator('.tabs2[aria-label="Editor"]').evaluate((el) => {
      el.scrollLeft = el.scrollWidth;
    });
  }
  await pointerAway(page);
};
/** Ours answers with what the API would instead of changing the dev database (the real API: tests/db). */
const pjAnswer = (path: string, body: Record<string, unknown>) => async (page: Page, side: QaSide) => {
  if (side !== 'ours') return;
  await page.route(`**/api/crm/projects${path}`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, ...body }),
    }),
  );
};
const PJ_TOAST_HIDE = ['aside.side', 'header.top', 'main.content > :not(.toast)'];
/** Summit Park Residences' row: its cover is the owner's real render (docs/real-media.md). */
const PJ_REAL_MASK = [`${PJ_LIST} button.row:has-text("Summit Park Residences") img.thb`];

// ── Insights & newsroom (CrmContent) ─────────────────────────────────────────────────────────────────────────────

const CT_CHROME = ['.side .badge', 'aside.side > div:last-child'];
const CT_LIST = 'section[aria-label="Articles"]';
const CT_EDITOR = 'aside[aria-label="Edit article"] > section:first-child';
const CT_PREVIEW = 'section[aria-labelledby="apv-h"]';
/**
 * Data (docs/qa/crm-content/README.md): the tabs' and filters' counts, the rows' figures and thumbnails, the editor's
 * words line, cover choices and excerpt, the card preview's photo, read time and excerpt.
 */
const CT_DATA = [
  '.tabs2[aria-label="Section"] .n',
  '.seg[aria-label="Status"] button',
  `${CT_LIST} .hm`,
  `${CT_LIST} .thb`,
  `${CT_EDITOR} > .ch .sub`,
  `${CT_EDITOR} .covs`,
  `${CT_EDITOR} textarea`,
  `${CT_PREVIEW} .wi img`,
  `${CT_PREVIEW} .wb > span`,
];
/**
 * On both sides: the design's twelve rows (the seed has four older articles below them), the excerpt at one height, the
 * subscribers' and media requests' tables at one height (their rows are data).
 */
const CT_CSS =
  `${CT_LIST} > button:nth-of-type(n+13){display:none}` +
  `${CT_EDITOR} textarea{height:76px;overflow:hidden}` +
  `${CT_PREVIEW} .wb > span:last-child{display:block;height:60px;overflow:hidden}` +
  `.split .tw{height:330px;overflow:hidden}` +
  // The editor's blocks: the design's six, each on one line (the seed's articles have up to ten, in full sentences).
  `${CT_EDITOR} .blk:nth-child(n+7){display:none}${CT_EDITOR} .blk .bx{height:21px;overflow:hidden}` +
  // The search result, the switches' explanations and the brief's line at one height (their lengths are data).
  `${CT_EDITOR} .serp2{height:150px;overflow:hidden}` +
  `${CT_EDITOR} span > strong + .sub{display:block;width:200px;height:18px;overflow:hidden;white-space:nowrap}` +
  `aside.r > section.card > span.sub{display:block;height:39px;overflow:hidden}`;
/** A tab of the section strip or of the editor. */
const ctTab = (strip: 'Section' | 'Editor', label: string) => async (page: Page) => {
  await page.locator(`.tabs2[aria-label="${strip}"] button`, { hasText: label }).click();
  await pointerAway(page);
};

// ── Menu, about & careers (CrmCompany) ──
/** The sidebar's badges and user block, and the bell (docs/qa/crm-company/README.md). */
const CO_CHROME = ['.side .badge', 'aside.side > div:last-child', 'header.top button[aria-label^="Notifications"]'];
/** The Meetings tab's count: the design's four sample meetings, ours the website's. */
const CO_COUNT = '.tabs2 button:last-child .n';
/** The timeline year's text (About's own, longer than the design's sample). */
const CO_YEAR_TEXT = 'main.content .fg textarea';
/**
 * On both sides: the Meetings table at one height (its rows are data: the design's four samples, ours the bookings
 * the website recorded).
 */
const CO_CSS = 'main.content > section.card .tw{height:340px;overflow:hidden}';
const coTab = (label: string) => async (page: Page) => {
  await page.locator('.tabs2[aria-label="Section"] button', { hasText: label }).click();
  // At 390 px the strip scrolls to the clicked tab, as far as the masked count's width allows: back to its start.
  await page.evaluate("document.querySelector('.tabs2').scrollLeft = 0");
  await pointerAway(page);
};
/**
 * The Projects dropdown's "Featured" descriptions are the website's menu ("From ETB 5.9M · handover Q3 2027"), longer
 * than this design's sample: on one line on both sides, masked.
 */
const CO_FEATURED = 'main.content .mm > div:nth-child(2) small';
/** "Change photo" over the dropdown preview's photo card (an approved addition): hidden on both sides. */
const CO_PHOTO = '[data-qa-extra="card-photo"]';
const coItem = (label: string) => async (page: Page) => {
  await page.locator('.split .row > button', { hasText: label }).first().click();
  await pointerAway(page);
};

// ── Home & pages (CrmWebsite) ────────────────────────────────────────────────────────────────────────────────────

const WS_CHROME = ['.side .badge', 'aside.side > div:last-child'];
/** The page editor's preview has loaded the page and the editor has read its parts. */
const wsPreview = (page: Page, part: string) =>
  page.frameLocator('iframe[title^="Preview of"]').locator(`[data-gs-part="${part}"]`).first().waitFor();

export const QA_PAGES: Record<string, QaPage> = {
  // Home (src/app/(site)/[locale]/page.tsx) vs Main.dc.html: the whole page, the Amharic page and interactive states.
  home: {
    design: 'Main',
    path: '/',
    css: HOME_REAL_CSS,
    variants: [
      { name: 'page', mask: HOME_MASK },
      { name: 'page-am', path: '/am', widths: [1440, 390], setup: referenceInAmharic, mask: HOME_MASK },
      {
        name: 'filter-offplan',
        widths: [1440],
        target: '#properties',
        hide: OVERLAYS,
        setup: async (page) => {
          await page.locator('#properties [role="group"] button').nth(3).click();
        },
      },
      {
        name: 'calculator',
        widths: [1440, 390],
        target: '#plan .glowb',
        hide: OVERLAYS,
        setup: async (page) => {
          await page.locator('#plan select').selectOption({ index: 2 });
          await page.locator('#plan input[type="range"]').nth(0).fill('45');
          await page.locator('#plan input[type="range"]').nth(1).fill('24');
        },
      },
      {
        name: 'calculator-error',
        widths: [1440],
        target: '#plan .glowb',
        hide: OVERLAYS,
        setup: async (page) => {
          await page.locator('#plan .btn-wa').click();
          await page.locator('#plan .err').waitFor();
        },
      },
      {
        name: 'calculator-sent',
        widths: [1440],
        target: '#plan .glowb',
        hide: OVERLAYS,
        setup: async (page, side) => {
          await fakeLeadApi(page, side);
          await page.locator('#plan-wa').fill('0911 223 344');
          await page.locator('#plan .btn-wa').click();
          await page.locator('#plan .okmsg').waitFor();
        },
      },
      {
        name: 'price-alert-sent',
        widths: [1440, 390],
        target: '#properties > .wrap:last-child',
        hide: OVERLAYS,
        setup: async (page, side) => {
          await fakeLeadApi(page, side);
          await page.locator('#alert-contact').fill('buyer@example.com');
          await page.locator('#properties .glass .btn-gold').click();
          await page.locator('#properties .glass .t-ok').waitFor();
        },
      },
      {
        name: 'contact-errors',
        widths: [1440, 390],
        target: '#contact .glowb',
        hide: OVERLAYS,
        setup: async (page) => {
          await page.locator('#contact .seg button').nth(1).click(); // Book a viewing: date and time fields
          await page.locator('#contact .btn-gold').click();
          await page.locator('#contact .err').first().waitFor();
        },
      },
      {
        name: 'contact-sent',
        widths: [1440, 390],
        target: '#contact .glowb',
        hide: OVERLAYS,
        setup: async (page, side) => {
          await fakeLeadApi(page, side);
          await page.locator('#contact input[autocomplete="name"]').fill('Hirut Alemayehu');
          await page.locator('#c-phone').fill('911 223 344');
          await page.locator('#contact input[type="checkbox"]').check();
          await page.locator('#contact .btn-gold').click();
          await page.locator('#contact [role="status"]').waitFor();
        },
      },
    ],
  },
  // Properties (src/app/(site)/[locale]/properties/page.tsx) vs Properties.dc.html: the whole page, a filtered URL and
  // the interactive states (docs/qa/properties/README.md).
  properties: {
    design: 'Properties',
    path: '/properties',
    variants: [
      { name: 'page' },
      // A menu link: ours opens the URL, the reference picks the same tab.
      {
        name: 'type-villa',
        path: '/properties?type=villa',
        setup: async (page, side) => {
          if (side === 'reference') await page.locator('.cat-tabs button').nth(2).click();
          // The click scrolled the reference's tab strip sideways (at 390 px); a menu link does not.
          await page.evaluate(() => document.querySelector('.cat-tabs')!.scrollTo(0, 0));
          await toTop(page);
        },
      },
      {
        name: 'more-filters',
        target: '.fbar',
        hide: OVERLAYS,
        setup: async (page) => {
          await page.locator('.fbar-in > button.fbtn').first().click();
          await page.locator('.fbar .more').waitFor();
          await toTop(page);
        },
      },
      {
        name: 'list-view',
        target: '#results',
        hide: [...OVERLAYS, '.fbar'],
        setup: async (page) => {
          await page.locator('.fbar .vt button').nth(1).click();
          await page.locator('#results .res-list').waitFor();
          await toTop(page);
        },
      },
      {
        name: 'map-view',
        // The street map replaced the design's illustrative map (8 Nov 2026, the owner's request): ours only.
        oursOnly: true,
        target: '#results',
        hide: [...OVERLAYS, '.fbar'],
        setup: async (page) => {
          await page.locator('.fbar .vt button').nth(2).click();
          await page.locator('#results .mapbox .ppin').first().waitFor({ timeout: 60_000 });
          await toTop(page);
        },
      },
      // Hovering a card highlights it and its price pin.
      {
        name: 'map-hover',
        // The street map replaced the design's illustrative map (8 Nov 2026, the owner's request): ours only.
        oursOnly: true,
        widths: [1440],
        target: '#results',
        // The viewport, not the full page: resizing for a full-page shot moves the card from under the pointer.
        viewport: true,
        hide: [...OVERLAYS, '.fbar'],
        setup: async (page) => {
          await page.locator('.fbar .vt button').nth(2).click();
          await page.locator('#results .mapbox .ppin').first().waitFor({ timeout: 60_000 });
          await page.evaluate(() => window.scrollTo(0, document.getElementById('results')!.offsetTop));
          await loadAllImages(page);
          // The first card, at a fixed point of the viewport (a locator hover would scroll the sticky map).
          const box = (await page.locator('#results .res-grid > .card').first().boundingBox())!;
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
          await page.locator('#results .ppin.on').waitFor();
        },
      },
      // Several filters from the URL (ours) or the controls (reference): the chips, the criteria and the counts.
      {
        name: 'filters-url',
        path: '/properties?area=bole&beds=2&sold=1',
        target: '#results',
        hide: [...OVERLAYS, '.fbar'],
        setup: async (page, side) => {
          if (side === 'reference') {
            await page.locator('.fbar select').first().selectOption('Bole');
            await page.locator('.fbar .bchips button').nth(3).click();
            await page.locator('.fbar-in > button.fbtn').first().click();
            await page.locator('.fbar .more .tchip', { hasText: 'Include sold' }).click();
            await page.locator('.fbar-in > button.fbtn').first().click();
          }
          await pointerAway(page);
          await toTop(page);
        },
      },
      {
        name: 'compare',
        target: '.mdl',
        viewport: true,
        setup: async (page) => {
          for (const n of [0, 1, 2]) await page.locator('#results .cmpk').nth(n).click();
          await settleBehind(page);
          await page.locator('.cmp-tray .btn-gold').click();
          await page.locator('.mdl .tbl').waitFor();
          await pointerAway(page);
        },
      },
      {
        name: 'compare-tray',
        widths: [1440],
        target: '.cmp-tray',
        viewport: true,
        setup: async (page) => {
          for (const n of [0, 3]) await page.locator('#results .cmpk').nth(n).click();
          await page.locator('.cmp-tray').waitFor();
          await settleBehind(page);
        },
      },
      { name: 'quick-view', target: '.qv', viewport: true, setup: openQuickView },
      // A floor-plan tab and the viewing mode with its day picker, the sheet scrolled to the floor plans.
      {
        name: 'quick-view-plan',
        target: '.qv',
        viewport: true,
        setup: async (page) => {
          await openQuickView(page);
          await page.locator('.qv .ptabs button').nth(2).click();
          await page.locator('.qv .seg2 button').nth(1).click();
          await page.locator('.qv .days').waitFor();
          await scrollSheetTo(page, '.qv .panel');
        },
      },
      {
        name: 'quick-view-sent',
        widths: [1440],
        target: '.qv',
        viewport: true,
        setup: async (page, side) => {
          await fakeLead(page, side, 'GS-000129');
          await openQuickView(page);
          await page.locator('.qv input[autocomplete="name"]').fill('Hirut Alemayehu');
          await page.locator('.qv input[type="tel"]').fill('0911 223 344');
          await page.locator('.qv aside .btn-gold').click();
          await page.locator('.qv [role="status"]').waitFor();
          await pointerAway(page);
          await scrollSheetTo(page, '.qv .panel');
        },
      },
      {
        name: 'save-search',
        target: '.mdl',
        viewport: true,
        setup: async (page) => {
          await page.locator('.fbar-in > .btn-gold').click();
          await page.locator('.mdl .box2').waitFor();
          await settleBehind(page);
        },
      },
      {
        name: 'empty',
        target: '#results',
        hide: [...OVERLAYS, '.fbar'],
        setup: async (page) => {
          await page.locator('.qbox input').fill('Gondar');
          await page.locator('#results .empty').waitFor();
          await toTop(page);
        },
      },
      {
        name: 'brief-errors',
        widths: [1440, 390],
        target: '#request .glowb',
        hide: [...OVERLAYS, '.fbar'],
        setup: async (page) => {
          await page.locator('#request .btn-gold').click();
          await page.locator('#request .err').waitFor();
          await pointerAway(page);
        },
      },
      {
        name: 'brief-sent',
        target: '#request .glowb',
        hide: [...OVERLAYS, '.fbar'],
        setup: async (page, side) => {
          await fakeLead(page, side, 'GS-000130');
          await page.locator('#request input[autocomplete="name"]').fill('Hirut Alemayehu');
          await page.locator('#request input[type="tel"]').fill('0911 223 344');
          await page.locator('#request .btn-gold').click();
          await page.locator('#request [role="status"]').waitFor();
          await pointerAway(page);
        },
      },
    ],
  },
  // Property detail (src/app/(site)/[locale]/properties/[id]/page.tsx) vs Property.dc.html, on GS-P-0142 (the
  // design's own listing): the whole page, the Amharic page and every state (docs/qa/property/README.md).
  property: {
    design: 'Property',
    path: '/properties/GS-P-0142',
    // The street map (8 Nov 2026, the owner's request) replaced the design's illustrative Location map, and its nearby
    // places moved under it: both left out on both sides (docs/qa/property/README.md "Deviations").
    css: '.map{visibility:hidden}[data-qa-extra="nearby"]{display:none!important}',
    domSkip: ['.map', '[data-qa-extra="nearby"]'],
    variants: [
      { name: 'page', mask: PROPERTY_MASK },
      // Amharic (/am): the page copy stays English (the design has no Amharic deck beyond the menu); the header's
      // Amharic nav is the chrome's (`pnpm qa chrome`, header-am), so the content is compared below it.
      { name: 'body-am', path: '/am/properties/GS-P-0142', target: PROPERTY_BODY, hide: PROPERTY_OVERLAYS },
      {
        name: 'related-am',
        path: '/am/properties/GS-P-0142',
        target: 'section.sec.alt',
        hide: PROPERTY_OVERLAYS,
      },
      pickUnit(0, '2bed'),
      pickUnit(2, 'duplex'),
      pickUnit(3, 'penthouse', PENTHOUSE_MASK),
      planTab(0, '2bed'),
      planTab(2, 'duplex'),
      planTab(3, 'penthouse', PENTHOUSE_MASK),
      {
        name: 'gallery-thumb',
        target: 'section[aria-label="Gallery"]',
        hide: PROPERTY_OVERLAYS,
        mask: PROPERTY_MASK,
        setup: async (page) => {
          await page.locator('.gal-thumbs .thumb').nth(1).click();
          await pointerAway(page);
          await loadAllImages(page);
          await toTop(page);
        },
      },
      {
        name: 'enquiry-view',
        target: '#enquire .glowb',
        hide: PROPERTY_OVERLAYS,
        setup: async (page) => {
          await enquiryMode(page, 1);
          await page.locator('#enquire .days .day').nth(3).click();
          await page.locator('#enquire .slots .slotb').nth(2).click();
          await pointerAway(page);
        },
      },
      {
        name: 'enquiry-brochure',
        target: '#enquire .glowb',
        hide: PROPERTY_OVERLAYS,
        setup: async (page) => {
          await enquiryMode(page, 2);
          await pointerAway(page);
        },
      },
      {
        name: 'enquiry-errors',
        target: '#enquire .glowb',
        hide: PROPERTY_OVERLAYS,
        setup: async (page) => {
          await page.locator('#enquire .btn-gold').click();
          await page.locator('#enquire .err').waitFor();
          await pointerAway(page);
        },
      },
      {
        name: 'enquiry-sent',
        target: '#enquire .glowb',
        hide: PROPERTY_OVERLAYS,
        setup: async (page, side) => {
          await fakeLead(page, side, 'GS-000127');
          await fillEnquiry(page);
          await page.locator('#enquire .btn-gold').click();
          await page.locator('#enquire [role="status"]').waitFor();
          await pointerAway(page);
        },
      },
      {
        name: 'enquiry-view-sent',
        target: '#enquire .glowb',
        hide: PROPERTY_OVERLAYS,
        setup: async (page, side) => {
          await fakeLead(page, side, 'GS-000127');
          await enquiryMode(page, 1);
          await fillEnquiry(page);
          await page.locator('#enquire .btn-gold').click();
          await page.locator('#enquire [role="status"]').waitFor();
          await pointerAway(page);
        },
      },
      // The phone bar (fixed at the bottom below 760 px) over the top of the page.
      { name: 'mbar', widths: [390], target: '.mbar', viewport: true, mask: PROPERTY_MASK },
    ],
  },
  // Projects list (src/app/(site)/[locale]/projects/page.tsx) vs Projects.dc.html: the whole page, URL states, the
  // interactive states and the Amharic page (docs/qa/projects/README.md). The design's full-screen project view is the
  // project page (/projects/[slug]), compared separately.
  projects: {
    design: 'Projects',
    path: '/projects',
    // The List view button is an addition (12 Nov 2026, at the owner's request): not in the design's filter bar.
    css: '[data-qa-extra="view-list"]{display:none!important}',
    variants: withMask(SUMMIT_COVER_MASK, [
      { name: 'page' },
      // A menu link (/projects?status=under-construction): ours opens the URL, the reference picks the same tab.
      {
        name: 'status-uc',
        path: '/projects?status=under-construction',
        setup: async (page, side) => {
          if (side === 'reference') await page.locator('.cat-tabs button').nth(1).click();
          // The click scrolled the reference's tab strip sideways (at 390 px); a menu link does not.
          await page.evaluate(() => document.querySelector('.cat-tabs')!.scrollTo(0, 0));
          await pointerAway(page);
          await toTop(page);
        },
      },
      ...(
        [
          [2, 'rd', 'ready-to-move'],
          [3, 'cs', 'coming-soon'],
          [4, 'so', 'sold-out'],
        ] as const
      ).map(([n, name, status]): QaVariant => ({
        name: `status-${name}`,
        path: `/projects?status=${status}`,
        target: '#results',
        hide: [...OVERLAYS, '.fbar'],
        setup: async (page, side) => {
          if (side === 'reference') await page.locator('.cat-tabs button').nth(n).click();
          await pointerAway(page);
          await toTop(page);
        },
      })),
      // Filters from the URL (ours) or the selects (reference): chips, criteria, counts and cards.
      {
        name: 'filters-url',
        path: '/projects?type=apartments&max=20',
        target: '#results',
        hide: [...OVERLAYS, '.fbar'],
        setup: async (page, side) => {
          if (side === 'reference') {
            await page.locator('.fbar select').nth(1).selectOption('apartments');
            await page.locator('.fbar select').nth(3).selectOption('20');
          }
          await pointerAway(page);
          await toTop(page);
        },
      },
      {
        name: 'more-filters',
        target: '.fbar',
        hide: OVERLAYS,
        setup: async (page) => {
          await page.locator('.fbar-in > button.fbtn').first().click();
          await page.locator('.fbar .more').waitFor();
          await page.locator('.fbar .more .tchip').nth(2).click();
          await page.locator('.fbar .more .tchip', { hasText: 'Has units available' }).click();
          await pointerAway(page);
          await toTop(page);
        },
      },
      {
        name: 'map-view',
        // The street map replaced the design's illustrative map (8 Nov 2026, the owner's request): ours only.
        oursOnly: true,
        target: '#results',
        hide: [...OVERLAYS, '.fbar'],
        setup: async (page) => {
          await page.locator('.fbar .vt button').nth(1).click();
          await page.locator('#results .mapbox .ppin').first().waitFor({ timeout: 60_000 });
          await pointerAway(page);
          await toTop(page);
        },
      },
      // Hovering a card highlights it and its pin.
      {
        name: 'map-hover',
        // The street map replaced the design's illustrative map (8 Nov 2026, the owner's request): ours only.
        oursOnly: true,
        widths: [1440],
        target: '#results',
        viewport: true,
        hide: [...OVERLAYS, '.fbar'],
        setup: async (page) => {
          await page.locator('.fbar .vt button').nth(1).click();
          await page.locator('#results .mapbox .ppin').first().waitFor({ timeout: 60_000 });
          await page.evaluate(() => window.scrollTo(0, document.getElementById('results')!.offsetTop));
          await loadAllImages(page);
          // The first card, at a fixed point of the viewport (a locator hover would scroll the sticky map).
          const box = (await page.locator('#results .res-grid > .card').first().boundingBox())!;
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
          await page.locator('#results .ppin.on').waitFor();
        },
      },
      {
        name: 'compare',
        target: '.mdl',
        viewport: true,
        setup: async (page) => {
          for (const n of [1, 2, 5]) await page.locator('#results .cmpk').nth(n).click();
          await settleBehind(page);
          await page.locator('.cmp-tray .btn-gold').click();
          await page.locator('.mdl .tbl').waitFor();
          await pointerAway(page);
        },
      },
      {
        name: 'compare-tray',
        widths: [1440],
        target: '.cmp-tray',
        viewport: true,
        setup: async (page) => {
          for (const n of [0, 3]) await page.locator('#results .cmpk').nth(n).click();
          await page.locator('.cmp-tray').waitFor();
          await settleBehind(page);
        },
      },
      // Two projects saved, then "Saved · 2" (a DOM click: the button is hidden below 760 px).
      {
        name: 'saved',
        target: '#results',
        hide: [...OVERLAYS, '.fbar'],
        setup: async (page) => {
          for (const n of [1, 4]) await page.locator('#results .heart').nth(n).click();
          await page.locator('.fbar-in > button.fbtn.hide-m').dispatchEvent('click');
          await page.locator('#results .fchip').waitFor();
          await pointerAway(page);
          await toTop(page);
        },
      },
      // "Saved" with nothing saved: the design's own empty state for it.
      {
        name: 'saved-empty',
        target: '#results',
        hide: [...OVERLAYS, '.fbar'],
        setup: async (page) => {
          await page.locator('.fbar-in > button.fbtn.hide-m').dispatchEvent('click');
          await page.locator('#results .empty').waitFor();
          await pointerAway(page);
          await toTop(page);
        },
      },
      {
        name: 'empty',
        path: '/projects?area=bole&type=commercial',
        target: '#results',
        hide: [...OVERLAYS, '.fbar'],
        setup: async (page, side) => {
          if (side === 'reference') {
            await page.locator('.fbar select').nth(0).selectOption('Bole');
            await page.locator('.fbar select').nth(1).selectOption('commercial');
          }
          await page.locator('#results .empty').waitFor();
          await pointerAway(page);
          await toTop(page);
        },
      },
      {
        name: 'launch-errors',
        target: '#launch .glowb',
        hide: [...OVERLAYS, '.fbar'],
        setup: async (page) => {
          await page.locator('#launch .btn-gold').click();
          await page.locator('#launch .err').waitFor();
          await pointerAway(page);
        },
      },
      {
        name: 'launch-sent',
        target: '#launch .glowb',
        hide: [...OVERLAYS, '.fbar'],
        setup: async (page, side) => {
          await fakeLead(page, side, 'GS-000132');
          await page.locator('#launch input[autocomplete="name"]').fill('Hirut Alemayehu');
          await page.locator('#launch input[autocomplete="tel"]').fill('0911 223 344');
          for (const n of [0, 2]) await page.locator('#launch .tick-row').first().locator('button').nth(n).click();
          await page.locator('#launch .btn-gold').click();
          await page.locator('#launch [role="status"]').waitFor();
          await pointerAway(page);
        },
      },
      // Amharic (/am): the page copy stays English (the design has no Amharic deck beyond the menu); the header's
      // Amharic nav is the chrome's (`pnpm qa chrome`, header-am), so the content is compared below it.
      { name: 'hero-am', path: '/am/projects', target: '.srch-hero', hide: OVERLAYS },
      {
        name: 'spotlight-am',
        path: '/am/projects',
        target: 'section[aria-labelledby="feat-h"]',
        hide: [...OVERLAYS, '.fbar'],
      },
      { name: 'results-am', path: '/am/projects', target: '#results', hide: [...OVERLAYS, '.fbar'] },
      { name: 'record-am', path: '/am/projects', target: '#record', hide: [...OVERLAYS, '.fbar'] },
      { name: 'launch-am', path: '/am/projects', target: '#launch', hide: [...OVERLAYS, '.fbar'] },
    ]),
  },
  // Project page (src/app/(site)/[locale]/projects/[slug]/page.tsx) vs the project view of Projects.dc.html, opened
  // from the project's card: the whole view per tab and per status, the calculator, the construction graphic, the
  // forms' errors and confirmations (faked API), the Amharic page (docs/qa/project/README.md).
  project: {
    design: 'Projects',
    path: '/projects/sarbet-heights',
    ready: '.pv-tabs .pv-tab',
    // The street map (8 Nov 2026, the owner's request) replaced the design's illustrative Location map: left out on
    // both sides (docs/qa/project/README.md "Deviations").
    css: `${PROJECT_REAL_CSS}.pv .map{visibility:hidden}`,
    domSkip: ['.pv .map'],
    variants: [
      // Sarbet Heights (under construction): every tab.
      projectVariant('page', 'sarbet'),
      projectVariant('units', 'sarbet', (page) => pickProjectTab(page, 'Units & floor plans')),
      projectVariant('units-2bed', 'sarbet', async (page) => {
        await pickProjectTab(page, 'Units & floor plans');
        await page.locator('.ut .utc').nth(2).click();
      }),
      projectVariant('payment', 'sarbet', (page) => pickProjectTab(page, 'Payment plan')),
      projectVariant('payment-usd', 'sarbet', async (page) => {
        await pickProjectTab(page, 'Payment plan');
        await page.locator('.tabpane .ptabs button').nth(1).click();
        await page.locator('.tabpane .vt button', { hasText: 'USD' }).click();
      }),
      projectVariant('construction', 'sarbet', (page) => pickProjectTab(page, 'Construction')),
      projectVariant('location', 'sarbet', (page) => pickProjectTab(page, 'Location')),
      projectVariant('brochure', 'sarbet', (page) => pickProjectTab(page, 'Brochure')),
      // The tabs' forms: errors, then the confirmations (faked API: the design's GS-000133; following has none).
      projectVariant(
        'follow-errors',
        'sarbet',
        async (page) => {
          await pickProjectTab(page, 'Construction');
          await page.locator('.tabpane .glowb .btn-gold').click();
          await page.locator('.tabpane .glowb .err').waitFor();
        },
        { target: '.tabpane .glowb', widths: [1440, 390] },
      ),
      projectVariant(
        'follow-sent',
        'sarbet',
        async (page) => {
          await pickProjectTab(page, 'Construction');
          await page.locator('.tabpane .glowb input').fill('0911 223 344');
          await page.locator('.tabpane .glowb .btn-gold').click();
          await page.locator('.tabpane .glowb [role="status"]').waitFor();
        },
        { target: '.tabpane .glowb', widths: [1440, 390], lead: null },
      ),
      projectVariant(
        'brochure-errors',
        'sarbet',
        async (page) => {
          await pickProjectTab(page, 'Brochure');
          await page.locator('.tabpane .btn-gold').click();
          await page.locator('.tabpane .err').waitFor();
        },
        { target: '.tabpane', widths: [1440, 390] },
      ),
      projectVariant(
        'brochure-sent',
        'sarbet',
        async (page) => {
          await pickProjectTab(page, 'Brochure');
          await page.locator('.tabpane input').fill('hirut@example.com');
          await page.locator('.tabpane .btn-gold').click();
          await page.locator('.tabpane [role="status"]').waitFor();
        },
        { target: '.tabpane', widths: [1440, 390], lead: 'GS-000133' },
      ),
      // The enquiry panel of a selling project: its modes, errors and confirmations.
      enquiryVariant('enquiry-errors', 'sarbet', async (page) => {
        await enquiryPanel(page).locator('.btn-gold').click();
        await enquiryPanel(page).locator('.err').waitFor();
      }),
      enquiryVariant('enquiry-sent', 'sarbet', sendProjectEnquiry, [1440, 390]),
      enquiryVariant('enquiry-visit', 'sarbet', async (page) => {
        await pickEnquiryMode(page, 'Site visit');
        await enquiryPanel(page).locator('.days .day').nth(3).click();
        await enquiryPanel(page).locator('.ptabs button').nth(2).click();
      }),
      enquiryVariant('enquiry-visit-sent', 'sarbet', async (page) => {
        await pickEnquiryMode(page, 'Site visit');
        await sendProjectEnquiry(page);
      }),
      enquiryVariant('enquiry-plan-sent', 'sarbet', async (page) => {
        await pickEnquiryMode(page, 'Payment plan');
        await sendProjectEnquiry(page);
      }),
      enquiryVariant('enquiry-brochure-sent', 'sarbet', async (page) => {
        await pickEnquiryMode(page, 'Brochure');
        await sendProjectEnquiry(page);
      }),
      // The bar's "Book a site visit" switches the panel to the visit mode.
      enquiryVariant('bar-cta', 'sarbet', (page) => page.locator('.pv-bar .btn-gold').click()),
      // Coming soon (Summit Park Residences): launch list, brochure and sales-gallery modes.
      projectVariant('soon-page', 'summit', undefined, SUMMIT_PAGE_REAL),
      projectVariant('soon-payment', 'summit', (page) => pickProjectTab(page, 'Payment plan'), SUMMIT_PAGE_REAL),
      projectVariant('soon-construction', 'summit', (page) => pickProjectTab(page, 'Construction'), SUMMIT_PAGE_REAL),
      enquiryVariant('soon-errors', 'summit', async (page) => {
        await enquiryPanel(page).locator('.btn-gold').click();
        await enquiryPanel(page).locator('.err').waitFor();
      }),
      enquiryVariant('soon-launch-sent', 'summit', sendProjectEnquiry, [1440, 390]),
      enquiryVariant('soon-gallery', 'summit', (page) => pickEnquiryMode(page, 'Sales gallery')),
      enquiryVariant('soon-gallery-sent', 'summit', async (page) => {
        await pickEnquiryMode(page, 'Sales gallery');
        await sendProjectEnquiry(page);
      }),
      // Ready to move (Bole Sky Residences): "Ready now" plan, a completed building.
      projectVariant('ready-page', 'bole'),
      projectVariant('ready-units', 'bole', (page) => pickProjectTab(page, 'Units & floor plans')),
      projectVariant('ready-payment', 'bole', async (page) => {
        await pickProjectTab(page, 'Payment plan');
        await page.locator('.tabpane .ptabs button').nth(2).click();
      }),
      projectVariant('ready-construction', 'bole', (page) => pickProjectTab(page, 'Construction')),
      // Villas (Lebu Hillside Villas): a plan per floor, and the building graphic of 2-level homes.
      projectVariant('villa-floors', 'lebu', async (page) => {
        await pickProjectTab(page, 'Units & floor plans');
        await page.locator('.panel .ptabs button', { hasText: 'First floor' }).click();
      }),
      projectVariant('villa-construction', 'lebu', (page) => pickProjectTab(page, 'Construction')),
      // Sold out (Gerji Garden Apartments): no payment or brochure tab; similar projects and resale.
      projectVariant('sold-page', 'gerji'),
      projectVariant('sold-construction', 'gerji', (page) => pickProjectTab(page, 'Construction')),
      enquiryVariant('sold-resale', 'gerji', (page) => pickEnquiryMode(page, 'Resale')),
      enquiryVariant('sold-similar-sent', 'gerji', sendProjectEnquiry),
      enquiryVariant('sold-resale-sent', 'gerji', async (page) => {
        await pickEnquiryMode(page, 'Resale');
        await sendProjectEnquiry(page);
      }),
      // Amharic (/am): the view's copy stays English (the design has no Amharic deck beyond the menu).
      projectVariant('page-am', 'sarbet', undefined, { path: '/am/projects/sarbet-heights' }),
    ],
  },
  // Diaspora (src/app/(site)/[locale]/diaspora/page.tsx) vs Diaspora.dc.html: the whole page, the journey's steps,
  // the booker's states, the FAQ and the Amharic page (docs/qa/diaspora/README.md). Both sides run in Washington DC's
  // time zone: our booker preselects the visitor's city, which is then the design's default.
  diaspora: {
    design: 'Diaspora',
    path: '/diaspora',
    timezoneId: 'America/New_York',
    variants: [
      { name: 'page', setup: bookerReady },
      journeyStep(2, 'journey-step-3', [1440, 390]),
      journeyStep(5, 'journey-step-6', [1440]),
      {
        name: 'book-london',
        target: BOOKER,
        hide: OVERLAYS,
        setup: async (page) => {
          await bookerReady(page);
          await page.locator('#book select').first().selectOption('2');
          await page.locator('#book .chipb').nth(3).click();
          await page.locator('#book .tslot').nth(0).click();
          await pointerAway(page);
        },
      },
      {
        name: 'book-dubai',
        widths: [1440],
        target: BOOKER,
        hide: OVERLAYS,
        setup: async (page) => {
          await bookerReady(page);
          await page.locator('#book select').first().selectOption('5');
          await page.locator('#book .chipb').nth(4).click();
          await page.locator('#book .tslot').nth(5).click();
          await pointerAway(page);
        },
      },
      {
        name: 'book-errors',
        target: BOOKER,
        hide: OVERLAYS,
        setup: async (page) => {
          await bookerReady(page);
          await page.locator('#book .btn-gold').click();
          await page.locator('#book .err').waitFor();
          await pointerAway(page);
        },
      },
      {
        name: 'book-sent',
        target: BOOKER,
        hide: OVERLAYS,
        setup: async (page, side) => {
          await bookerReady(page);
          await fakeLead(page, side, 'GS-000128');
          await page.locator('#book input[autocomplete="name"]').fill('Hirut Alemayehu');
          await page.locator('#book input[type="tel"]').fill('+1 202 555 0143');
          await page.locator('#book .btn-gold').click();
          await page.locator('#book [role="status"]').waitFor();
          await pointerAway(page);
        },
      },
      faqState(2, 'faq-3', [1440, 390]),
      faqState(0, 'faq-closed', [1440]),
      // Amharic (/am): the page copy stays English (the design has no Amharic deck beyond the menu); the header's
      // Amharic nav is the chrome's (`pnpm qa chrome`, header-am), so each section is compared below it.
      diasporaAm('hero-am', 'section.hero-photo'),
      diasporaAm('journey-am', '#journey'),
      diasporaAm('book-am', '#book'),
      diasporaAm('handover-am', 'section.pband'),
      diasporaAm('paths-am', 'section.sec.alt:has(.path)'),
      diasporaAm('faq-am', 'section.sec:has(.faq)'),
      diasporaAm('banner-am', 'section:has(.banner)'),
    ],
  },
  // Insights list (src/app/(site)/[locale]/insights/page.tsx) vs the list of Insights.dc.html: the whole page, each
  // category (ours opens the URL, the reference clicks the tab), a search with results and with none, the sort, "Load
  // more", the press room and both forms (faked API), and the Amharic page (docs/qa/insights/README.md).
  insights: {
    design: 'Insights',
    path: '/insights',
    variants: [
      { name: 'page' },
      insightsCategory(1, 'market', true),
      insightsCategory(2, 'guides'),
      insightsCategory(3, 'diaspora'),
      insightsCategory(4, 'news'),
      insightsCategory(5, 'press'),
      // A search with results (the whole page: the box, the tab counts, no featured report) and one without.
      {
        name: 'search',
        path: '/insights?q=diaspora',
        setup: async (page, side) => {
          if (side === 'reference') await page.locator('.qbox input').fill('diaspora');
          await page.locator('#results h2', { hasText: '“diaspora”' }).waitFor();
          await pointerAway(page);
          await toTop(page);
        },
      },
      {
        name: 'search-empty',
        path: '/insights?q=mortgage',
        target: '#results',
        hide: OVERLAYS,
        setup: async (page, side) => {
          if (side === 'reference') await page.locator('.qbox input').fill('mortgage');
          await page.locator('#results .empty').waitFor();
          await pointerAway(page);
          await toTop(page);
        },
      },
      {
        name: 'sort-read',
        path: '/insights?sort=read',
        target: '#results',
        hide: OVERLAYS,
        setup: async (page, side) => {
          if (side === 'reference') await page.locator('#results .fsel').selectOption('read');
          await page.locator('#results .mini', { hasText: 'most read first' }).waitFor();
          await pointerAway(page);
          await toTop(page);
        },
      },
      {
        name: 'load-more',
        path: '/insights?shown=15',
        target: '#results',
        hide: OVERLAYS,
        setup: async (page, side) => {
          if (side === 'reference') await page.locator('#results .btn-ghost', { hasText: 'Load more' }).click();
          await page.locator('#results .res-grid > article:nth-child(12)').waitFor();
          await pointerAway(page);
          await toTop(page);
        },
      },
      { name: 'press', target: '#press', hide: OVERLAYS },
      {
        name: 'media-kit-errors',
        target: '#press .glowb',
        hide: OVERLAYS,
        setup: async (page) => {
          await page.locator('#press .glowb .btn-gold').click();
          await page.locator('#press .err').waitFor();
          await pointerAway(page);
        },
      },
      {
        name: 'media-kit-sent',
        target: '#press .glowb',
        hide: OVERLAYS,
        setup: async (page, side) => {
          await fakeLeadReference(page, side, null);
          await page.locator('#press .glowb input').fill('editor@publication.example');
          await page.locator('#press .glowb .btn-gold').click();
          await page.locator('#press [role="status"]').waitFor();
          await pointerAway(page);
        },
      },
      {
        name: 'brief-errors',
        target: '#subscribe .glowb',
        hide: OVERLAYS,
        setup: async (page) => {
          await page.locator('#subscribe .btn-gold').click();
          await page.locator('#subscribe .err').waitFor();
          await pointerAway(page);
        },
      },
      {
        name: 'brief-sent',
        target: '#subscribe .glowb',
        hide: OVERLAYS,
        setup: async (page, side) => {
          await fakeLeadReference(page, side, 'GS-000136');
          await page.locator('#subscribe input').fill('hirut@example.com');
          await page.locator('#subscribe .tchip').nth(2).click();
          await page.locator('#subscribe .seg2 button').nth(1).click();
          await page.locator('#subscribe .btn-gold').click();
          await page.locator('#subscribe [role="status"]').waitFor();
          await pointerAway(page);
        },
      },
      // Amharic (/am): the page copy stays English (the design has no Amharic deck beyond the menu); the header's
      // Amharic nav is the chrome's (`pnpm qa chrome`, header-am), so the content is compared below it.
      { name: 'hero-am', path: '/am/insights', target: '.srch-hero', hide: OVERLAYS },
      { name: 'featured-am', path: '/am/insights', target: 'section[aria-labelledby="feat-h"]', hide: OVERLAYS },
      { name: 'results-am', path: '/am/insights', target: '#results', hide: OVERLAYS },
      { name: 'press-am', path: '/am/insights', target: '#press', hide: OVERLAYS },
      { name: 'subscribe-am', path: '/am/insights', target: '#subscribe', hide: OVERLAYS },
    ],
  },
  // Article page (src/app/(site)/[locale]/insights/[slug]/page.tsx) vs the article reader of Insights.dc.html, opened
  // from the article's card: the whole sheet for one article of each kind of body, the reading-progress bar halfway
  // down, both "Copy link" confirmations, the aside's sign-up (errors, faked API), "Keep reading" and the Amharic page
  // (docs/qa/article/README.md).
  article: {
    design: 'Insights',
    path: `/insights/${ARTICLES.a01.slug}`,
    ready: `${ASIDE_BRIEF} .btn`,
    variants: [
      // The featured market report: lead, key figures, headings, paragraphs, an in-article CTA, a list.
      articleVariant('page', 'a01'),
      // A buyer guide with lists and a quote; one with an image block.
      articleVariant('guide', 'g02'),
      articleVariant('guide-image', 'g01'),
      // A press release: quote, list, CTA, then the boilerplate (About Galaxy Star, the media contact).
      articleVariant('press', 'p01'),
      // Diaspora: the aside's "Diaspora & Investment".
      articleVariant('diaspora', 'd01'),
      // The reading-progress bar halfway down the sheet's own scroll: a scroll-driven animation, so the capture runs
      // with motion and freezes the bar where the scroll put it (the viewport, sheet fixed as on screen).
      {
        name: 'progress',
        motion: true,
        target: '.pv',
        viewport: true,
        setup: async (page, side) => {
          await openArticle(page, side, 'a01');
          await loadAllImages(page);
          // The sheet's final height first: our below-the-fold weights are declared after the first paint.
          await page.evaluate(async () => {
            const w = window as Window & { gsFontsReady?: Promise<unknown> };
            if (w.gsFontsReady) await w.gsFontsReady;
            await document.fonts.ready;
          });
          await page.evaluate(() => {
            const pv = document.querySelector<HTMLElement>('.gs .pv')!;
            pv.scrollTo({ top: Math.round((pv.scrollHeight - pv.clientHeight) / 2), behavior: 'instant' });
          });
          const scale = () => page.evaluate(() => getComputedStyle(document.querySelector('.gs .rd-prog')!).scale);
          await page.waitForFunction(() => getComputedStyle(document.querySelector('.gs .rd-prog')!).scale !== '0 1');
          await page.waitForTimeout(150);
          const frozen = await scale();
          await page.evaluate((s) => {
            const bar = document.querySelector<HTMLElement>('.gs .rd-prog')!;
            bar.style.animation = 'none';
            bar.style.scale = s;
          }, frozen);
          await pointerAway(page);
        },
      },
      // The bar's "Copy link" (on phones too: the bar wraps), then the one under the article.
      articleVariant('copied', 'a01', (page) => copyLink(page, '.pv-bar .fbtn'), { target: '.pv-bar' }),
      articleVariant('copied-foot', 'a01', (page) => copyLink(page, '.prose > .rule .fbtn'), {
        target: '.prose > .rule',
      }),
      articleVariant(
        'brief-errors',
        'a01',
        async (page) => {
          await page.locator(`${ASIDE_BRIEF} .btn`).click();
          await page.locator(`${ASIDE_BRIEF} .err`).waitFor();
          await pointerAway(page);
        },
        { target: ASIDE_BRIEF },
      ),
      articleVariant(
        'brief-sent',
        'a01',
        async (page) => {
          await page.locator(`${ASIDE_BRIEF} input`).fill('hirut@example.com');
          await page.locator(`${ASIDE_BRIEF} .btn`).click();
          await page.locator(`${ASIDE_BRIEF} [role="status"]`).waitFor();
          await pointerAway(page);
        },
        { target: ASIDE_BRIEF, lead: 'GS-000136' },
      ),
      articleVariant('related', 'a01', undefined, { target: 'section[aria-labelledby="rel-h"]' }),
      // Amharic (/am): the reader's copy stays English (the design has no Amharic deck beyond the menu).
      articleVariant('page-am', 'a01', undefined, { path: `/am/insights/${ARTICLES.a01.slug}` }),
    ],
  },
  // About (src/app/(site)/[locale]/about/page.tsx) vs About.dc.html: the whole page, the timeline on other years, the
  // careers dialog for a role and for the open application (errors, sent with a faked API), "Book a meeting" (topic,
  // mode and day changed, errors, sent) and the Amharic page (docs/qa/about/README.md).
  about: {
    design: 'About',
    path: '/about',
    variants: [
      { name: 'page', setup: meetingReady },
      timelineYear(0, '2017', [1440, 390]),
      timelineYear(3, '2022', [1440]),
      timelineYear(7, '2027', [1440, 390]),
      careersVariant('apply-role', (page) => openApplication(page, 0)),
      careersVariant('apply-open', (page) => openApplication(page, 'open')),
      careersVariant('apply-errors', async (page) => {
        await openApplication(page, 3);
        await page.locator('.mdl .btn-gold').click();
        await page.locator('.mdl .err').waitFor();
      }),
      careersVariant('apply-sent', async (page, side) => {
        await fakeLeadReference(page, side, null);
        await openApplication(page, 1);
        await page.locator('.mdl input').nth(0).fill('Hirut Alemayehu');
        await page.locator('.mdl input').nth(1).fill('hirut@example.com');
        await page.locator('.mdl input').nth(2).fill('https://www.linkedin.com/in/example');
        await page.locator('.mdl .btn-gold').click();
        await page.locator('.mdl [role="status"]').waitFor();
      }),
      {
        name: 'meeting-options',
        target: MEETING,
        hide: OVERLAYS,
        setup: async (page) => {
          await meetingReady(page);
          await page.locator('#visit .tchip').nth(1).click();
          await page.locator('#visit .seg2 button').nth(1).click();
          await page.locator('#visit .day').nth(4).click();
          await pointerAway(page);
        },
      },
      {
        name: 'meeting-errors',
        target: MEETING,
        hide: OVERLAYS,
        setup: async (page) => {
          await meetingReady(page);
          await page.locator('#visit .btn-gold').click();
          await page.locator('#visit .err').waitFor();
          await pointerAway(page);
        },
      },
      {
        name: 'meeting-sent',
        target: MEETING,
        hide: OVERLAYS,
        setup: async (page, side) => {
          await meetingReady(page);
          await fakeLead(page, side, 'GS-000134');
          await page.locator('#visit .tchip').nth(2).click();
          await page.locator('#visit .seg2 button').nth(1).click();
          await page.locator('#visit .day').nth(3).click();
          await page.locator('#visit input[autocomplete="name"]').fill('Hirut Alemayehu');
          await page.locator('#visit input[type="tel"]').fill('0911 223 344');
          await page.locator('#visit .btn-gold').click();
          await page.locator('#visit [role="status"]').waitFor();
          await pointerAway(page);
        },
      },
      // Amharic (/am): the page copy stays English (the design has no Amharic deck beyond the menu); the header's
      // Amharic nav is the chrome's (`pnpm qa chrome`, header-am), so each section is compared below it.
      aboutAm('hero-am', '.srch-hero'),
      aboutAm('story-am', '#story'),
      aboutAm('values-am', 'section[aria-labelledby="mv-h"]'),
      aboutAm('team-am', '#team'),
      aboutAm('process-am', '#process'),
      aboutAm('careers-am', '#careers'),
      aboutAm('visit-am', '#visit'),
    ],
  },
  // The shared chrome (src/components/site/chrome), compared on Home (our `/` vs Main.dc.html).
  chrome: {
    design: 'Main',
    path: '/',
    variants: [
      { name: 'header', target: 'header.hdr' },
      megaPanel(1, 'properties'),
      megaPanel(2, 'projects'),
      megaPanel(3, 'insights'),
      megaPanel(4, 'about'),
      {
        name: 'drawer',
        widths: [390],
        target: '#mnav',
        viewport: true,
        setup: async (page) => {
          await page.click('header.hdr .menu-btn');
          await page.locator('#mnav.open').waitFor();
        },
      },
      // The sticky header and the floating WhatsApp button would overlap the footer once it is scrolled into view.
      { name: 'footer', target: 'footer.foot', hide: ['header.hdr', '.fab', '.progress', '.cursor-view'] },
      // Amharic (/am): the header's Amharic nav and the drawer's Amharic section links.
      { name: 'header-am', path: '/am', target: 'header.hdr', setup: referenceInAmharic },
      {
        name: 'drawer-am',
        path: '/am',
        widths: [390],
        target: '#mnav',
        viewport: true,
        setup: async (page, side) => {
          await referenceInAmharic(page, side);
          await page.click('header.hdr .menu-btn');
          await page.locator('#mnav.open').waitFor();
        },
      },
    ],
  },
  // The Leads inbox (CrmLeads.dc.html ↔ /admin/leads), signed in as a Super Admin. docs/qa/crm-leads/README.md lists
  // the masks (data-driven values), the classes and elements left out of the DOM comparison, and the additions.
  'crm-leads': {
    design: 'CrmLeads',
    path: '/admin/leads',
    crm: true,
    ready: '.tabs2 button',
    // Avatar colours (stable per lead in ours, by list position in the design) and the SLA state (time-driven).
    ignoreClasses: ['a2', 'a3', 'a4', 'a5', 'ok', 'warn', 'bad'],
    // Shown only when their count is above zero.
    domSkip: ['.side .badge', 'header.top .dotn'],
    // Masked texts whose length would move their neighbours get a fixed width on both sides: the SLA chip (time-driven:
    // "11 min left" in the design, "Breached 2 h" hours after seeding) and the suggested owner (routing state).
    // The same for the panel's SLA chip, and a row's "GS-000131 · 4 min ago" (its age grows from "4 min" to "12 min"
    // while QA runs, and at 390 px the longer text wrapped).
    css:
      '.lrow > .sla{min-width:116px;justify-content:center}' +
      'aside.r .sla{display:inline-flex;width:130px;overflow:hidden;white-space:nowrap;justify-content:center}' +
      '.lrow > span:nth-child(2) > .sub{white-space:nowrap;overflow:hidden}' +
      'aside.r .t-gold{display:inline-block;width:170px;overflow:hidden;white-space:nowrap;vertical-align:bottom}',
    variants: [
      { name: 'page', mask: CRM_LEADS_MASK },
      // Each source tab (status Open, as the design opens): the list.
      ...(
        [
          'Property enquiry',
          'Project interest',
          'Site visit',
          'Brochure & plans',
          'Launch list & waitlist',
          'Saved search & brief',
          'Newsletter & media',
          'Meeting request',
          'Diaspora consult',
        ] as const
      ).map((label): QaVariant => ({
        name: `tab-${label.split(' ')[0]!.toLowerCase()}`,
        target: '.split > section.l',
        mask: CRM_LIST_MASK,
        setup: async (page, side) => {
          await page.locator('.tabs2 button', { hasText: label }).first().click();
          if (side === 'ours') await crmSettled(page, '.tabs2 button.on', label);
        },
      })),
      { name: 'status-nurture', target: '.split > section.l', mask: CRM_LIST_MASK, setup: crmStatus('Nurture') },
      // A lead picked from the list: its whole panel.
      {
        name: 'selected',
        target: 'aside.r',
        mask: CRM_PANEL_MASK,
        hide: CRM_PANEL_HIDE,
        setup: crmPick('GS-000129', 'Michael Girma'),
      },
      // GS-000128 and its earlier record GS-000098: the duplicate notice.
      {
        name: 'duplicate',
        target: 'aside.r',
        mask: CRM_PANEL_MASK,
        hide: CRM_PANEL_HIDE,
        setup: crmPick('GS-000128', 'Tewodros Assefa'),
      },
      {
        name: 'merged',
        target: 'aside.r > section.card:first-child',
        mask: CRM_PANEL_MASK,
        hide: CRM_PANEL_HIDE,
        setup: async (page, side) => {
          await crmPick('GS-000128', 'Tewodros Assefa')(page, side);
          await fakeCrmAction(page, side, () => ({
            message: 'Merged with the earlier record · history kept',
            patch: { detail: { dup: null } },
          }));
          await page.locator('aside.r .note2 button').click();
          if (side === 'ours') await page.locator('aside.r .modal button.btn-danger').click();
          await page.locator('aside.r .note2').waitFor({ state: 'detached' });
          await pointerAway(page);
        },
      },
      {
        name: 'assigned',
        target: 'aside.r > section.card:first-child',
        mask: CRM_PANEL_MASK,
        hide: CRM_PANEL_HIDE,
        setup: async (page, side) => {
          await fakeCrmAction(page, side, (body) => ({
            message: 'GS-000131 assigned to Hana G.',
            patch: { row: { owner: 'Hana G.' }, detail: { ownerVal: String(body.owner) } },
          }));
          await page.locator('aside.r > section.card:first-child select').selectOption({ label: 'Hana G.' });
          await crmToast(page);
        },
      },
      {
        name: 'contacted',
        target: 'aside.r > section.card:first-child',
        mask: CRM_PANEL_MASK,
        hide: CRM_PANEL_HIDE,
        setup: async (page, side) => {
          const done = { statusTxt: 'Contacted', pCls: 'p p-con', sla: { cls: 'sla ok', text: 'Responded' } };
          await fakeCrmAction(page, side, () => ({
            message: 'First contact logged · SLA met',
            patch: { row: done, detail: done },
          }));
          await page.getByRole('button', { name: 'Log first contact' }).click();
          await crmToast(page);
        },
      },
      {
        name: 'qualified',
        target: 'aside.r > section.card:first-child',
        mask: CRM_PANEL_MASK,
        hide: CRM_PANEL_HIDE,
        setup: async (page, side) => {
          const hana = await page
            .locator('aside.r > section.card:first-child select option', { hasText: 'Hana G.' })
            .getAttribute('value');
          const done = { statusTxt: 'Qualified', pCls: 'p p-qual', sla: { cls: 'sla ok', text: 'Responded' } };
          await fakeCrmAction(page, side, () => ({
            message: 'GS-000131 moved to the pipeline as Qualified',
            patch: { row: { ...done, owner: 'Hana G.' }, detail: { ...done, ownerVal: hana } },
          }));
          await page.getByRole('button', { name: 'Qualify → pipeline' }).click();
          await crmToast(page);
        },
      },
      {
        name: 'notes',
        target: 'aside.r > section.card:last-child',
        hide: CRM_PANEL_HIDE,
        setup: async (page, side) => {
          const note = 'Budget confirmed at ETB 22M; decides with his wife this weekend.';
          await fakeCrmAction(page, side, () => ({
            message: 'Saved · reminder created for you',
            patch: {
              notesAdded: [
                { who: 'Selam T.', t: note },
                { who: 'Next step', t: 'Call back today 16:00' },
              ],
            },
          }));
          await page.locator('aside.r textarea').fill(note);
          await page.getByRole('button', { name: 'Save', exact: true }).click();
          await page.locator('aside.r .blk').nth(1).waitFor();
          await pointerAway(page);
        },
      },
      {
        name: 'rules',
        target: 'section[aria-labelledby="rules-h"]',
        setup: async (page) => {
          await page.getByRole('button', { name: 'Routing rules' }).click();
          await page.locator('section[aria-labelledby="rules-h"]').waitFor();
          await pointerAway(page);
        },
      },
      {
        name: 'rule-off',
        target: 'section[aria-labelledby="rules-h"]',
        setup: async (page, side) => {
          await page.getByRole('button', { name: 'Routing rules' }).click();
          await fakeCrmAction(page, side, () => ({ message: 'off' }));
          await page.locator('section[aria-labelledby="rules-h"] .sw2').nth(2).click();
          await page.locator('section[aria-labelledby="rules-h"] .rule2:nth-child(3) .sw2:not(.on)').waitFor();
          await pointerAway(page);
        },
      },
      // Approved additions, captured for review (no design to compare): the page with them, the "New lead" form with
      // its validation error, the merge confirmation, the origin rows.
      { name: 'extras', oursOnly: true, mask: CRM_LEADS_MASK },
      {
        name: 'new-lead',
        oursOnly: true,
        target: '#new-lead',
        setup: async (page) => {
          await page.locator('header.top a.btn-gold').click();
          await page.locator('#new-lead').waitFor();
          await page.locator('#new-lead input').first().fill('Mulu Desta');
          await page.locator('#new-lead input[type="tel"]').fill('0911 000 000');
          await page.getByRole('button', { name: 'Add lead' }).click();
          await page.locator('#nl-heard-e').waitFor();
        },
      },
      {
        name: 'merge-confirm',
        oursOnly: true,
        target: 'aside.r > section.card:first-child',
        hide: CRM_PANEL_HIDE,
        setup: async (page, side) => {
          await crmPick('GS-000128', 'Tewodros Assefa')(page, side);
          await page.locator('aside.r .note2 button').click();
          await page.locator('aside.r .modal').waitFor();
        },
      },
      { name: 'origin', oursOnly: true, widths: [1440], target: 'section[aria-labelledby="cap-h"]' },
    ],
  },
  // The customer profile (CrmLead.dc.html ↔ /admin/leads/GS-000123, the seeded Abel Girma), signed in as a Super
  // Admin. docs/qa/crm-lead/README.md lists the masks, the fixed sizes and the additions.
  'crm-lead': {
    design: 'CrmLead',
    path: '/admin/leads/GS-000123',
    crm: true,
    ready: '.steps button',
    domSkip: ['.side .badge'],
    // Masked texts whose length differs (the design's sample wording, dates) get the same box on both sides, so they
    // don't move their neighbours: the calculator entry, the entries' times (where a title wraps at 390 px), the
    // property line, the UTM box, the follow-up's line, the first and last touch.
    css:
      `${LEAD_TIMELINE} .tl > li:nth-last-child(5) > .body{height:120px;overflow:hidden}` +
      `${LEAD_TIMELINE} .tl .sub{width:150px;white-space:nowrap;overflow:hidden}` +
      '.prop .sub{height:70px;overflow:hidden}.utm{height:140px;overflow:hidden}' +
      `${LEAD_FOLLOW_UP} .task > .sub{height:36px;overflow:hidden}` +
      'section[aria-labelledby="a-h"] dl > dd:nth-of-type(3),section[aria-labelledby="a-h"] dl > dd:nth-of-type(4){height:36px;overflow:hidden}',
    variants: [
      { name: 'page', mask: CRM_LEAD_MASK },
      // The stepper: each open stage the design draws (Reserved and Sold follow the unit: Units & reservations).
      ...(['New', 'Contacted', 'Qualified', 'Site visit'] as const).map((label): QaVariant => ({
        name: `stage-${label.toLowerCase().replace(' ', '-')}`,
        target: LEAD_HEADER,
        mask: CRM_LEAD_MASK,
        hide: LEAD_HIDE,
        setup: pickStage(label),
      })),
      {
        name: 'stage-timeline',
        target: LEAD_TIMELINE,
        mask: CRM_LEAD_MASK,
        hide: LEAD_HIDE,
        setup: pickStage('Qualified'),
      },
      // Mark lost: the dialog, its error without a reason, the lost state, its outcome card, reopen.
      { name: 'lost-dialog', target: LEAD_HEADER, mask: CRM_LEAD_MASK, hide: LEAD_HIDE, setup: markLostWith(null) },
      {
        name: 'lost-error',
        target: LEAD_HEADER,
        mask: CRM_LEAD_MASK,
        hide: LEAD_HIDE,
        setup: async (page, side) => {
          await markLostWith(null)(page, side);
          await page.getByRole('button', { name: 'Confirm lost' }).click();
          await page
            .locator('.modal[aria-label="Mark lead as lost"] span', { hasText: 'Choose a loss reason' })
            .waitFor();
          await pointerAway(page);
        },
      },
      {
        name: 'lost',
        target: LEAD_HEADER,
        mask: CRM_LEAD_MASK,
        hide: LEAD_HIDE,
        setup: markLostWith('Budget too low'),
      },
      { name: 'outcome', target: '.colR', mask: CRM_LEAD_MASK, hide: LEAD_HIDE, setup: markLostWith('Budget too low') },
      {
        name: 'lost-timeline',
        target: LEAD_TIMELINE,
        mask: CRM_LEAD_MASK,
        hide: LEAD_HIDE,
        setup: markLostWith('Budget too low'),
      },
      {
        name: 'reopen',
        target: LEAD_HEADER,
        mask: CRM_LEAD_MASK,
        hide: LEAD_HIDE,
        setup: async (page, side) => {
          await markLostWith('Budget too low')(page, side);
          await page.getByRole('button', { name: 'Reopen lead' }).click();
          await page.locator('section[aria-labelledby="oc-h"]').waitFor({ state: 'detached' });
          if (side === 'ours') await leadSettled(page);
          await pointerAway(page);
        },
      },
      // Log activity: a tab, then a saved note on the timeline.
      {
        name: 'log-call',
        target: LEAD_LOG,
        hide: LEAD_HIDE,
        setup: async (page) => {
          await page.locator(`${LEAD_LOG} [role="tab"]`, { hasText: 'Call log' }).click();
          await pointerAway(page);
        },
      },
      {
        name: 'note',
        target: LEAD_TIMELINE,
        mask: CRM_LEAD_MASK,
        hide: LEAD_HIDE,
        setup: async (page, side) => {
          const text = 'Wants the USD payment schedule before Friday; brother signs on his behalf.';
          await fakeProfileApi(page, side, () => ({ body: { events: [justNow('Note added', text, '')] } }));
          await page.locator(`${LEAD_LOG} textarea`).fill(text);
          await page.getByRole('button', { name: 'Save note' }).click();
          await page.locator(`${LEAD_TIMELINE} li.ev.new`).waitFor();
          if (side === 'ours') await leadSettled(page);
          await pointerAway(page);
        },
      },
      // Tasks: choose the next action, add it; the follow-up's buttons.
      {
        name: 'task-chip',
        target: LEAD_FOLLOW_UP,
        mask: CRM_LEAD_MASK,
        hide: LEAD_HIDE,
        setup: async (page) => {
          await page.locator(`${LEAD_FOLLOW_UP} .chips .chip`, { hasText: 'Send brochure' }).click();
          await pointerAway(page);
        },
      },
      {
        name: 'task-added',
        target: LEAD_TIMELINE,
        mask: CRM_LEAD_MASK,
        hide: LEAD_HIDE,
        setup: async (page, side) => {
          await fakeProfileApi(page, side, () => ({
            body: { events: [justNow('Task created', 'Send brochure · Tue 3 Nov, 18:00 · Yonas K.')] },
          }));
          await page.locator(`${LEAD_FOLLOW_UP} .chips .chip`, { hasText: 'Send brochure' }).click();
          await page.getByRole('button', { name: 'Add “Send brochure” task' }).click();
          await page.locator(`${LEAD_TIMELINE} li.ev.new`).waitFor();
          if (side === 'ours') await leadSettled(page);
          await pointerAway(page);
        },
      },
      {
        name: 'task-done',
        target: LEAD_FOLLOW_UP,
        mask: CRM_LEAD_MASK,
        hide: LEAD_HIDE,
        setup: taskButton('Mark done', { due: 'Done', late: false, done: true }),
      },
      {
        name: 'task-tomorrow',
        target: LEAD_FOLLOW_UP,
        mask: CRM_LEAD_MASK,
        hide: LEAD_HIDE,
        setup: taskButton('Tomorrow 18:00', { due: 'Tomorrow 18:00', late: false, done: false }),
      },
      {
        name: 'task-week',
        target: LEAD_FOLLOW_UP,
        mask: CRM_LEAD_MASK,
        hide: LEAD_HIDE,
        setup: taskButton('Next week', { due: 'Mon 9 Nov', late: false, done: false }),
      },
      // The owner select (a timeline entry) and the reservation dialog (confirmed in Units & reservations).
      {
        name: 'agent',
        target: LEAD_TIMELINE,
        mask: CRM_LEAD_MASK,
        hide: LEAD_HIDE,
        setup: async (page, side) => {
          await fakeProfileApi(page, side, () => ({
            body: { events: [justNow('Lead reassigned', 'Assigned to Hana Girma · agent notified')] },
          }));
          await page.locator('section[aria-labelledby="d-h"] select').first().selectOption({ label: 'Hana Girma' });
          await page.locator(`${LEAD_TIMELINE} li.ev.new`).waitFor();
          if (side === 'ours') await leadSettled(page);
          await pointerAway(page);
        },
      },
      {
        name: 'reserve',
        target: LEAD_RESERVATION,
        mask: CRM_LEAD_MASK,
        hide: LEAD_HIDE,
        setup: async (page) => {
          await page.getByRole('button', { name: 'Reserve property' }).click();
          await page.locator('.modal[aria-label="Reserve property"]').waitFor();
          await pointerAway(page);
        },
      },
      // Approved additions, for review: the page with them, the attribution in detail, a refused move.
      { name: 'extras', oursOnly: true, mask: CRM_LEAD_MASK },
      { name: 'attribution', oursOnly: true, widths: [1440], target: 'section[aria-labelledby="a-h"]' },
      {
        name: 'refused',
        oursOnly: true,
        widths: [1440],
        target: 'main.content',
        setup: async (page, side) => {
          await fakeProfileApi(page, side, () => ({
            status: 409,
            body: {
              ok: false,
              error: 'inventory',
              message: 'Reserving and selling happen in Units & reservations, with the unit.',
            },
          }));
          await page.locator('.steps button', { hasText: 'Reserved' }).click();
          await page.locator('main.content .alert.warn[role="alert"]').waitFor();
        },
      },
    ],
  },
  // The Pipeline (CrmPipeline.dc.html ↔ /admin/pipeline), signed in as a Super Admin. The board's cards are data: the
  // variants filter both sides to the same leads (Yonas K. + Overdue: GS-000123 alone; Dawit M.: one Contacted and one
  // Reserved card each) or mask the cards' texts. docs/qa/crm-pipeline/README.md lists the masks, the fixed sizes and
  // the additions.
  'crm-pipeline': {
    design: 'CrmPipeline',
    path: '/admin/pipeline',
    crm: true,
    ready: 'main.content .seg button',
    // Avatar colours: the design's by sales person; ours by the person's place in the list (two are swapped).
    ignoreClasses: ['a2', 'a3', 'a4', 'a5'],
    domSkip: ['.side .badge', 'header.top .dotn'],
    // The Agent and Source selects are as wide as their longest option: ours list the real campaigns (and any other
    // sales people), so both sides get the design's widths.
    css: 'main .card > label:nth-of-type(1) > .sel{width:117px}main .card > label:nth-of-type(2) > .sel{width:112px}',
    variants: [
      // The whole page: the board's cards are data (left out of the DOM diff; the board masked at one height).
      {
        name: 'page',
        mask: [...PIPE_CHROME, PIPE_SUB, '.board'],
        domSkip: ['article.lc'],
        setup: addCss('.board{height:720px;overflow:hidden!important}'),
      },
      // Agent Yonas K. + Overdue: GS-000123 (Abel Girma, Negotiation) alone on both boards.
      {
        name: 'filtered',
        target: 'main.content',
        mask: [PIPE_SUB, '.lc > div:nth-of-type(2) > .sub', '.lc .av'],
        hide: PIPE_HIDE,
        setup: steps(pipeAgent('Yonas K.'), pipeDue('Overdue')),
      },
      // Agent Dawit M.: one Contacted card and GS-000112 (Mikias Fikre, Reserved) on both boards.
      ...(['Contacted', 'Reserved'] as const).map((name): QaVariant => ({
        name: `col-${name.toLowerCase()}`,
        target: `section.col[aria-label="${name}"]`,
        mask: [...CARD_TEXT, COL_VALUE],
        hide: PIPE_HIDE,
        setup: steps(pipeAgent('Dawit M.'), showColumn(name), addCss(CARD_CSS)),
      })),
      // An unassigned card ("Assign agent…"): the design's GS-000127, our first in New. The design's source line wraps
      // to two lines: both sides' are held at that height (masked).
      {
        name: 'unassigned',
        target: 'section.col[aria-label="New"] > article.lc:has(select.asg)',
        mask: CARD_TEXT,
        hide: ['header.top'],
        setup: addCss(`${CARD_CSS}.lc > div:nth-of-type(2){height:44px;overflow:hidden}`),
      },
      // A card moved to the next stage (Yonas K.: the design's GS-000128, our GS-000133): the design by its → button,
      // ours dragged (at 390 px, by the button: the board scrolls under the pointer there).
      {
        name: 'moved',
        target: 'section.col[aria-label="Contacted"]',
        mask: [...CARD_TEXT, COL_VALUE],
        hide: [...PIPE_HIDE, '.toast'],
        setup: steps(pipeAgent('Yonas K.'), async (page, side) => {
          await page.addStyleTag({ content: CARD_CSS });
          await fakeCrmAction(page, side, (body) => ({
            message: `${String(body.id)} moved to Contacted · logged in audit trail`,
            patch: { [String(body.id)]: { stage: 'contacted' } },
          }));
          const card = page.locator('section.col[aria-label="New"] > article.lc').first();
          if (side === 'ours' && (page.viewportSize()?.width ?? 0) >= 1000) {
            const from = (await card.locator('> div').first().boundingBox())!;
            const to = (await page.locator('section.col[aria-label="Contacted"]').boundingBox())!;
            await page.mouse.move(from.x + 20, from.y + from.height / 2);
            await page.mouse.down();
            await page.mouse.move(from.x + 40, from.y + 20, { steps: 4 });
            await page.mouse.move(to.x + to.width / 2, to.y + 120, { steps: 12 });
            await page.mouse.up();
          } else {
            await card.getByRole('button', { name: /^Move .* to Contacted$/ }).click();
          }
          await page.locator('section.col[aria-label="Contacted"] > article.lc').waitFor();
          await page.locator('.toast').waitFor();
          if (side === 'ours') await leadSettled(page);
          await pointerAway(page);
        }),
      },
      // The list narrowed by the search to GS-000123's row ("Abel"; an agent filter would drop the row the design
      // reassigns), the row selected (the bulk bar), then assigned to Hana G.
      {
        name: 'list',
        target: 'main.content > div:last-child',
        mask: LIST_MASK,
        hide: PIPE_HIDE,
        setup: steps(pipeList, pipeSearch('Abel'), addCss(LIST_CSS)),
      },
      {
        name: 'bulk',
        target: '.bulk',
        hide: PIPE_HIDE,
        setup: steps(pipeList, pipeSearch('Abel'), pipeSelectFirst),
      },
      {
        name: 'bulk-assigned',
        target: '.tbl',
        // The design's runtime leaves the box ticked (it sets the attribute; the design's state clears the selection).
        mask: [...LIST_MASK, '.tbl td:first-child'],
        hide: [...PIPE_HIDE, '.toast'],
        setup: steps(pipeList, pipeSearch('Abel'), addCss(LIST_CSS), pipeSelectFirst, async (page, side) => {
          await fakeCrmAction(page, side, (body) => ({ message: '1 lead assigned to Hana G.', done: body.ids }));
          await page.locator('.bulk select').selectOption({ label: 'Hana G.' });
          await page.locator('.bulk').waitFor({ state: 'detached' });
          await page.locator('.tbl tbody .av', { hasText: 'HG' }).waitFor();
          if (side === 'ours') await leadSettled(page);
          await pointerAway(page);
        }),
      },
      // Approved additions, for review (no design to compare): the page with them, the list with its sort, the lost
      // dialog and its error, a refused drop (Reserved).
      { name: 'extras', oursOnly: true, mask: PIPE_CHROME },
      { name: 'extras-list', oursOnly: true, widths: [1440], target: 'main.content', setup: pipeList },
      {
        name: 'lost-dialog',
        oursOnly: true,
        target: 'section.col[aria-label="Negotiation"] > article.lc',
        hide: ['header.top'],
        setup: steps(pipeAgent('Yonas K.'), pipeDue('Overdue'), showColumn('Negotiation'), async (page) => {
          await page.getByRole('button', { name: 'Mark Abel Girma as lost' }).click();
          await page.locator('.modal[aria-label="Mark lead as lost"]').waitFor();
        }),
      },
      {
        name: 'lost-error',
        oursOnly: true,
        target: 'section.col[aria-label="Negotiation"] > article.lc',
        hide: ['header.top'],
        setup: steps(pipeAgent('Yonas K.'), pipeDue('Overdue'), showColumn('Negotiation'), async (page) => {
          await page.getByRole('button', { name: 'Mark Abel Girma as lost' }).click();
          await page.getByRole('button', { name: 'Confirm lost' }).click();
          await page.getByText('Choose a loss reason to continue.').waitFor();
        }),
      },
      {
        name: 'refused',
        oursOnly: true,
        widths: [1440],
        viewport: true,
        setup: steps(pipeAgent('Yonas K.'), pipeDue('Overdue'), showColumn('Negotiation'), async (page) => {
          await page.route('**/api/crm/**', (route) =>
            route.fulfill({
              status: 409,
              contentType: 'application/json',
              body: JSON.stringify({
                ok: false,
                error: 'inventory',
                message: 'Reserving and selling happen in Units & reservations, with the unit.',
              }),
            }),
          );
          await page.getByRole('button', { name: 'Move Abel Girma to Reserved' }).click();
          await page.locator('.toast[role="alert"]').waitFor();
        }),
      },
    ],
  },
  // The Dashboard (src/app/(crm-dashboard)/admin/dashboard/page.tsx, islands in src/components/crm/dashboard/). Its
  // figures and lists are the dev database's: masked, the variable lists held at one height on both sides. The design's
  // per-role views (its "View as" select) are compared with ours viewing as that role. docs/qa/crm-dashboard/README.md
  // lists the masks and the additions.
  'crm-dashboard': {
    design: 'CrmDashboard',
    path: '/admin/dashboard',
    crm: true,
    ready: '.seg[aria-label="Date range"] button',
    // Data-driven state: avatar colours, status pills, a KPI's rise or fall.
    ignoreClasses: [
      'a2',
      'a3',
      'a4',
      'a5',
      'p-new',
      'p-con',
      'p-qual',
      'p-visit',
      'p-neg',
      'p-res',
      'p-sold',
      'p-lost',
      'p-late',
      'p-ok',
      'up',
      'down',
    ],
    domSkip: ['.side .badge', 'header.top .dotn'],
    css: DASH_CSS,
    variants: [
      { name: 'page', mask: [...DASH_CHROME, ...DASH_DATA] },
      // The date range: "7 days" on, and the period's name in the date line (masked: the date is today's).
      {
        name: 'range',
        target: 'main.content > div:first-child',
        mask: [`${DASH_HEAD} > .live`, `${DASH_HEAD} > .sub`],
        setup: async (page, side) => {
          await page.locator('.seg[aria-label="Date range"] button', { hasText: '7 days' }).click();
          if (side === 'ours') await crmSettled(page, '.seg[aria-label="Date range"] button.on', '7 days');
          await pointerAway(page);
        },
      },
      // The trend card as a table, and the chart's tooltip on the 10th week.
      {
        name: 'trend-table',
        target: 'section[aria-labelledby="trend-h"]',
        mask: ['.tbl tbody'],
        setup: async (page) => {
          await page.locator('.seg[aria-label="View"] button', { hasText: 'Table' }).click();
          await page.locator('section[aria-labelledby="trend-h"] .tbl').waitFor();
          await pointerAway(page);
        },
      },
      {
        name: 'trend-hover',
        widths: [1440],
        target: 'section[aria-labelledby="trend-h"]',
        mask: ['.reveal', '.gl span', '.mk', '.tip', '.chart > div:last-child'],
        setup: async (page) => {
          await page.locator('.chart .hit').nth(9).hover();
          await page.locator('.chart .tip').waitFor();
        },
      },
      // The first follow-up ticked off (ours answered by a faked task endpoint).
      {
        name: 'follow-up-done',
        target: 'section[aria-labelledby="fu-h"] .fu',
        mask: ['.fut', '.fu .sub'],
        hide: ['header.top'],
        setup: async (page, side) => {
          await fakeCrmAction(page, side, () => ({ message: 'Done' }));
          await page.locator('.fu button.cb').first().click();
          await page.locator('.fu.done').first().waitFor();
          if (side === 'ours') await dashSettled(page);
          await pointerAway(page);
        },
      },
      // The design's banner per role (ours viewing as the role).
      ...(['sales_agent', 'marketing', 'content_editor', 'viewer'] as const).map((role): QaVariant => ({
        name: `banner-${role.replace('_', '-')}`,
        viewAs: role,
        target: '.banner:not([data-qa-extra])',
        setup: designRole(role),
      })),
      // Sales Agents and Content Editors don’t see the pipeline value: seven KPIs. (The overdue card is masked whole and
      // left out of the DOM diff: its alert state follows the data.)
      ...(['sales_agent', 'content_editor'] as const).map((role): QaVariant => ({
        name: `kpis-${role.replace('_', '-')}`,
        viewAs: role,
        target: '#kpis',
        mask: ['.kpi .kv', '.kpi .kd', '.kpi:last-child'],
        domSkip: ['.kpi:last-child'],
        setup: designRole(role),
      })),
      // Approved additions, for review: the page with them (the Agent filter), "View as" a Sales Agent (the read-only
      // banner and the person select), and a Content Editor's page ("—" and empty cards: no lead access).
      { name: 'extras', oursOnly: true, mask: DASH_CHROME },
      { name: 'view-as', oursOnly: true, viewAs: 'sales_agent', mask: DASH_CHROME },
      { name: 'content-editor', oursOnly: true, viewAs: 'content_editor', mask: DASH_CHROME },
    ],
  },
  // Reports, roles & audit (src/app/(crm-reports)/admin/reports/page.tsx, islands in src/components/crm/reports/).
  // The reports, users and audit events are the dev database's: masked, the variable lists held at one height on both
  // sides; the matrix, the checklists and every control are compared as they are. docs/qa/crm-reports/README.md lists
  // the masks and the additions.
  'crm-reports': {
    design: 'CrmReports',
    path: '/admin/reports',
    crm: true,
    ready: 'nav.rl button',
    // Data-driven state: the 2-step login pills (ours: On / Off per person) and the audit log's pills.
    ignoreClasses: ['p-ok', 'p-warn'],
    domSkip: ['.side .badge'],
    css: REP_CSS,
    variants: [
      // The whole page (the open report, the Lost lead report, may have no rows: its bars and rows are left out).
      // The audit log's events are left out too: the dev database has none after `pnpm db:reset`.
      {
        name: 'page',
        mask: [...REP_CHROME, ...REP_DATA],
        domSkip: ['.brow', `${REP_TABLE} tbody tr`, `${AUDIT} tbody tr`],
      },
      // Each report of the list, its figures masked (the fixed-row reports' rows compared, the others' left out).
      ...REPORT_TABS.map(([key, title]): QaVariant => ({
        name: `report-${key}`,
        target: REP,
        mask: [REP_TOTAL, REP_BARS, FIXED_ROWS.includes(key) ? `${REP_TABLE} tbody` : REP_TABLE],
        hide: ['header.top'],
        ...(FIXED_ROWS.includes(key) ? {} : { domSkip: ['.brow', `${REP_TABLE} tbody tr`] }),
        setup: pickReport(key, title),
      })),
      // "Export CSV" done: "CSV ready ✓" (ours answered by a faked export, so QA writes no audit row).
      {
        name: 'csv-ready',
        target: `${REP} > div:first-child`,
        hide: ['header.top'],
        setup: async (page, side) => {
          if (side === 'ours') {
            await page.route('**/api/crm/reports/**', (route) =>
              route.fulfill({
                status: 200,
                contentType: 'text/csv; charset=utf-8',
                headers: { 'content-disposition': 'attachment; filename="galaxy-star-lost.csv"' },
                body: '"Loss reason","Lost leads","Share (%)"\r\n',
              }),
            );
          }
          await page.locator(`${REP} button`, { hasText: 'Export CSV' }).click();
          await page.locator(`${REP} button`, { hasText: 'CSV ready ✓' }).waitFor();
          await pointerAway(page);
        },
      },
      // The matrix with another role picked (it is permissions.ts: compared as it is).
      {
        name: 'matrix-marketing',
        target: 'section[aria-labelledby="ro-h"]',
        hide: ['header.top'],
        setup: async (page) => {
          await page.locator('.mx th button', { hasText: 'Marketing' }).click();
          // At 390 px the click scrolls the table sideways, by a different amount on each side: back to the start.
          await page.evaluate(() => document.querySelector('.mx')!.parentElement!.scrollTo(0, 0));
          await pointerAway(page);
        },
      },
      // A role changed in the users table (the design's second row; ours its second, answered by a faked endpoint).
      {
        name: 'role-change',
        target: USERS,
        mask: [`${USERS} > div:first-child > .sub`, `${USERS} .tw`],
        hide: ['header.top'],
        setup: async (page, side) => {
          await fakeCrmAction(page, side, () => ({ message: 'Role changed' }));
          await page.locator(`${USERS} tbody tr`).nth(1).locator('select').selectOption({ label: 'Marketing' });
          if (side === 'ours') await page.locator('[data-qa-extra="users-status"]').waitFor();
          await pointerAway(page);
        },
      },
      // The audit log's "Status" filter.
      {
        name: 'audit-status',
        target: AUDIT,
        mask: [`${AUDIT} .tw`],
        domSkip: [`${AUDIT} tbody tr`],
        hide: ['header.top'],
        setup: async (page, side) => {
          await page.locator(`${AUDIT} button`, { hasText: 'Status' }).click();
          if (side === 'ours') await repSettled(page, 'au=status');
          await pointerAway(page);
        },
      },
      // Approved additions, for review: the invite dialog, and its validation; an agent's page (no users, roles and
      // audit; their own figures); the source report by campaign (grouping, attribution, the table from source to
      // sales with spend and costs); the audit log's date range, count, CSV and pages.
      {
        name: 'invite',
        oursOnly: true,
        viewport: true,
        setup: async (page) => {
          await page.getByRole('link', { name: 'Invite user' }).click();
          await page.getByRole('dialog').waitFor();
        },
      },
      {
        name: 'invite-errors',
        oursOnly: true,
        viewport: true,
        setup: async (page) => {
          await page.getByRole('link', { name: 'Invite user' }).click();
          await page.getByRole('dialog').getByRole('button', { name: 'Send invitation' }).click();
          await page.getByRole('dialog').getByText('Choose a role.').waitFor();
        },
      },
      { name: 'agent', oursOnly: true, viewAs: 'sales_agent', mask: REP_CHROME },
      {
        name: 'source-by-campaign',
        oursOnly: true,
        path: '/admin/reports?report=source&by=campaign',
        target: REP,
        hide: ['header.top'],
      },
      { name: 'audit-tools', oursOnly: true, target: AUDIT, hide: ['header.top'] },
    ],
  },
  // Follow-ups & visits (src/app/(crm-schedule)/admin/schedule/page.tsx, island src/components/crm/schedule/). The
  // calendar's cards are the seeded sample week (the design's slots, lengths, statuses, agents and properties on the
  // seed's people): their people and place lines masked, their places, sizes and colours compared. The follow-up
  // tasks are the dev database's (masked, held at one height). docs/qa/crm-schedule/README.md lists the masks and the
  // additions. Run it in the week of a fresh `pnpm db:reset` (the sample week is this week's).
  'crm-schedule': {
    design: 'CrmSchedule',
    path: '/admin/schedule',
    crm: true,
    ready: '.seg[aria-label="Week"] button',
    // Avatar colours: the design's by sales person, ours by the person's place in the list; `today`: the design's is
    // Monday 2 Nov, ours the day QA runs.
    ignoreClasses: ['a2', 'a3', 'a4', 'a5', 'today'],
    domSkip: ['.side .badge', ...SCHED_HIDDEN],
    css: SCHED_CSS,
    variants: [
      // The whole page: sidebar, top bar, title, week segment, Agent filter, the calendar, SV-2041's details, the tasks.
      { name: 'page', mask: [...SCHED_CHROME, SCHED_SUB, ...SCHED_CARD_TEXT, ...SCHED_WHO, ...SCHED_TASK_DATA] },
      // Agent Hana G.: her three visits this week (Mon 16:30, Tue 11:30, Wed 10:00).
      { name: 'agent', target: SCHED_CAL, mask: SCHED_CARD_TEXT, hide: ['header.top'], setup: schedAgent('Hana G.') },
      // Last week: Completed, No-show, Cancelled and Completed cards.
      {
        name: 'last-week',
        target: SCHED_CAL,
        mask: SCHED_CARD_TEXT,
        hide: ['header.top'],
        setup: schedWeek('Last week'),
      },
      // A card picked: SV-2045 (Tue 15:00, Kazanchis T-12, Liya A., Scheduled) in "Visit details".
      {
        name: 'selected',
        target: SCHED_DRAWER,
        mask: SCHED_WHO,
        hide: ['header.top'],
        setup: schedPick('15:00–16:00 · Kazanchis · T-12'),
      },
      // Each status the design draws, on SV-2045: the button on, the card's colours (Cancelled struck through).
      ...(['Confirmed', 'Completed', 'Cancelled', 'No-show'] as const).map((label): QaVariant => ({
        name: `status-${label.toLowerCase()}`,
        target: SCHED_ROW,
        mask: [...SCHED_CARD_TEXT, ...SCHED_WHO],
        hide: ['header.top'],
        setup: steps(schedPick('15:00–16:00 · Kazanchis · T-12'), schedStatus(label)),
      })),
      // SV-2041 (Confirmed, the first visit) back to Scheduled.
      {
        name: 'status-scheduled',
        target: SCHED_ROW,
        mask: [...SCHED_CARD_TEXT, ...SCHED_WHO],
        hide: ['header.top'],
        setup: schedStatus('Scheduled'),
      },
      // The task tabs with "Today" on (the tasks themselves are data).
      {
        name: 'tasks-today',
        target: SCHED_TASKS,
        mask: SCHED_TASK_DATA,
        domSkip: [`${SCHED_TASKS} > div:last-child > div`],
        hide: ['header.top'],
        setup: async (page, side) => {
          await page.locator(`${SCHED_TASKS} .seg button`, { hasText: 'Today' }).click();
          if (side === 'ours') {
            await page.waitForURL((u) => u.search.includes('tasks=today'));
            await schedSettled(page);
          }
          await pointerAway(page);
        },
      },
      // Approved additions, for review: the outcome form (and its validation), the reschedule form (and a refused
      // double booking), the booking form opened from a lead (CrmLead's "+ Schedule"), the page with every addition,
      // and an agent's own view.
      {
        name: 'outcome',
        oursOnly: true,
        target: SCHED_DRAWER,
        hide: ['header.top'],
        setup: steps(schedPick('15:00–16:00 · Kazanchis · T-12'), async (page) => {
          await page.locator('.stbtns button', { hasText: 'Completed' }).click();
          await page.locator('form[data-qa-extra="outcome"]').waitFor();
        }),
      },
      {
        name: 'outcome-error',
        oursOnly: true,
        target: SCHED_DRAWER,
        hide: ['header.top'],
        setup: steps(schedPick('15:00–16:00 · Kazanchis · T-12'), async (page) => {
          await page.locator('.stbtns button', { hasText: 'Cancelled' }).click();
          await page.locator('form[data-qa-extra="outcome"] button[type="submit"]').click();
          await page.getByText('Write why the visit was cancelled.').waitFor();
        }),
      },
      {
        name: 'reschedule',
        oursOnly: true,
        target: SCHED_DRAWER,
        hide: ['header.top'],
        setup: steps(schedPick('15:00–16:00 · Kazanchis · T-12'), async (page) => {
          await page.getByRole('button', { name: 'Reschedule' }).click();
          await page.locator('form[data-qa-extra="reschedule"]').waitFor();
        }),
      },
      {
        name: 'reschedule-clash',
        oursOnly: true,
        target: SCHED_DRAWER,
        hide: ['header.top'],
        setup: steps(schedPick('15:00–16:00 · Kazanchis · T-12'), async (page) => {
          const message = 'Liya A. already has SV-2034 on Thu 12 Nov, 14:00–15:00: pick another time or agent.';
          await page.route('**/api/crm/visits/**', (route) =>
            route.fulfill({
              status: 409,
              contentType: 'application/json',
              body: JSON.stringify({ ok: false, error: 'double_booked', message, errors: { when: message } }),
            }),
          );
          await page.getByRole('button', { name: 'Reschedule' }).click();
          await page.locator('form[data-qa-extra="reschedule"] button[type="submit"]').click();
          await page.locator('form[data-qa-extra="reschedule"] [role="alert"]').waitFor();
        }),
      },
      {
        name: 'create',
        oursOnly: true,
        path: '/admin/schedule?lead=GS-000123',
        target: SCHED_DRAWER,
        hide: ['header.top'],
      },
      { name: 'extras', oursOnly: true, mask: SCHED_CHROME },
      { name: 'agent-view', oursOnly: true, viewAs: 'sales_agent', mask: SCHED_CHROME },
    ],
  },
  // Units & reservations (src/app/(crm-inventory)/admin/inventory/page.tsx) vs CrmInventory.dc.html: the page with
  // PH-1801 selected (the design's default), each status filter, a project picked, a reserved unit (D-1516), each
  // dialog the design draws and the states its buttons lead to; the additions as review captures.
  'crm-inventory': {
    design: 'CrmInventory',
    path: '/admin/inventory?unit=PH-1801',
    crm: true,
    ready: '.seg[aria-label="Unit status"] button',
    // The table's pills follow each row's status (the design's sample units vs the dev database's first page).
    ignoreClasses: ['p-av', 'p-rs', 'p-sd'],
    // The selected row: the design's PH-1801 is in its ten rows, ours on a later page.
    domSkip: ['.side .badge', '.tbl tbody tr.on'],
    css: INV_CSS,
    variants: [
      { name: 'page', mask: [...INV_CHROME, ...INV_DATA] },
      // The status chips (the table's rows are data).
      ...(['Available', 'Reserved', 'Sold'] as const).map((label): QaVariant => ({
        name: `filter-${label.toLowerCase()}`,
        target: INV_UNITS_HEAD,
        mask: [`${INV_UNITS_HEAD} .chipv`],
        hide: ['header.top'],
        setup: invStatus(label),
      })),
      // A project tile picked: its gold border.
      {
        name: 'project',
        target: INV_TILES,
        mask: [`${INV_TILES} .proj > span`],
        hide: ['header.top'],
        setup: async (page, side) => {
          await page.locator(`${INV_TILES} .proj`, { hasText: 'Bole Sky' }).click();
          if (side === 'ours') await invSettled(page, 'project=bole');
          await pointerAway(page);
        },
      },
      // A reserved unit: D-1516 with its reservation's box and trail.
      {
        name: 'reserved-unit',
        path: '/admin/inventory?unit=D-1516',
        target: INV_ASIDE,
        mask: INV_DATA,
        hide: ['header.top'],
        setup: invPick('D-1516'),
      },
      // The design's dialogs: reserve PH-1801, release D-1516, mark PH-1801 sold, return the sold B-1203.
      {
        name: 'dialog-reserve',
        target: INV_CARD,
        mask: [...INV_DATA, `${INV_CARD} .modal .sel`, `${INV_CARD} .modal input[type="date"]`],
        hide: ['header.top'],
        setup: invSeg('Reserved'),
      },
      {
        name: 'dialog-release',
        path: '/admin/inventory?unit=D-1516',
        target: INV_CARD,
        mask: INV_DATA,
        hide: ['header.top'],
        setup: steps(invPick('D-1516'), invSeg('Available')),
      },
      {
        name: 'dialog-sold',
        target: INV_CARD,
        mask: INV_DATA,
        hide: ['header.top'],
        setup: invSeg('Sold'),
      },
      {
        name: 'dialog-unsell',
        path: '/admin/inventory?unit=B-1203',
        target: INV_CARD,
        mask: INV_DATA,
        hide: ['header.top'],
        setup: steps(invPick('B-1203'), invSeg('Available')),
      },
      // What the buttons lead to (ours answered as the API would): the unit's new status, the trail's new entry and
      // the sync line's flash.
      {
        name: 'reserved',
        target: INV_ASIDE,
        mask: INV_DATA,
        hide: ['header.top'],
        setup: steps(invSeg('Reserved'), invConfirm('reserve', invReservedAnswer, 'Confirm reservation')),
      },
      {
        name: 'sold',
        target: INV_ASIDE,
        mask: INV_DATA,
        hide: ['header.top'],
        setup: steps(
          invSeg('Sold'),
          invConfirm(
            'sell',
            (id) => ({
              message: 'PH-1801 marked as sold · the website now shows Sold',
              unit: { id, status: 'sold', reservation: null },
              audit: [{ id: 'au:qa', t: 'Available → Sold', s: 'just now · Selam T.' }],
            }),
            'Mark as sold',
          ),
        ),
      },
      {
        name: 'released',
        path: '/admin/inventory?unit=D-1516',
        target: INV_ASIDE,
        mask: INV_DATA,
        hide: ['header.top'],
        setup: steps(
          invPick('D-1516'),
          invSeg('Available'),
          invConfirm(
            'release',
            (id) => ({
              message: 'D-1516 released · the website now shows Available',
              unit: { id, status: 'available', reservation: null },
              audit: [{ id: 'au:qa', t: 'Reserved → Available', s: 'just now · Selam T.' }],
            }),
            'Release reservation',
          ),
        ),
      },
      // Approved additions, for review: "Add unit" (the generator; a CSV checked row by row), the dialogs' extra
      // fields, a refused reservation, every addition on the page, and an agent's own view.
      { name: 'add-generator', oursOnly: true, path: '/admin/inventory?unit=PH-1801&add=generator', mask: INV_CHROME },
      {
        name: 'add-csv',
        oursOnly: true,
        path: '/admin/inventory?unit=PH-1801&add=csv',
        target: 'section[data-qa-extra="add-units"]',
        hide: ['header.top'],
        setup: async (page) => {
          const box = page.locator('section[data-qa-extra="add-units"]');
          await box
            .locator('textarea')
            .fill(
              'project,code,unit_type,building,floor,size_m2,price_etb\nsarbet,QA-0101,2 bed,Tower A,1,112,12.9M\n' +
                'sarbet,B-0804,2 bed,,8,112,\nnowhere,QA-0102,2 bed,,1,,\nsarbet,QA-0103,9 bed,,1,,\n',
            );
          await box.getByRole('button', { name: 'Check rows' }).click();
          await box.locator('table').waitFor();
          await pointerAway(page);
        },
      },
      {
        name: 'dialog-unsell-reason',
        oursOnly: true,
        path: '/admin/inventory?unit=B-1203',
        target: INV_CARD,
        hide: ['header.top'],
        setup: async (page) => {
          await invSeg('Available')(page);
          await page.locator(INV_CARD).getByRole('button', { name: 'Return to Available' }).click();
          await page.locator(`${INV_CARD} [role="alert"]`).waitFor();
        },
      },
      { name: 'dialog-sold-buyer', oursOnly: true, target: INV_CARD, hide: ['header.top'], setup: invSeg('Sold') },
      {
        name: 'reserve-refused',
        oursOnly: true,
        target: INV_CARD,
        hide: ['header.top'],
        setup: async (page) => {
          await page.route('**/api/crm/inventory/units/*/reserve', (route) =>
            route.fulfill({
              status: 409,
              contentType: 'application/json',
              body: JSON.stringify({
                ok: false,
                error: 'already_reserved',
                message: 'PH-1801 was reserved by someone else a moment ago.',
              }),
            }),
          );
          await invSeg('Reserved')(page);
          await page.locator(INV_CARD).getByRole('button', { name: 'Confirm reservation' }).click();
          await page.locator(`${INV_CARD} [role="alert"]`).waitFor();
        },
      },
      { name: 'extras', oursOnly: true, mask: INV_CHROME },
      {
        name: 'agent-view',
        oursOnly: true,
        viewAs: 'sales_agent',
        path: '/admin/inventory?unit=D-1516',
        mask: INV_CHROME,
      },
    ],
  },
  // Website listings (src/app/(crm-listings)/admin/listings/page.tsx) vs CrmListings.dc.html.
  'crm-listings': {
    design: 'CrmListings',
    path: '/admin/listings',
    crm: true,
    ready: '.tabs2[aria-label="Editor"] button',
    domSkip: ['.side .badge', 'header.top .dotn'],
    // The rows' status, featured and published state is data (the design's sample vs the seed: Home's carousel follows
    // Main.dc.html, and the sold GS-P-0401 stays published there).
    ignoreClassesIn: {
      [`${LST_LIST} .lrow > .p`]: ['p-av', 'p-rs', 'p-sd'],
      [`${LST_LIST} .lrow > .star`]: ['on'],
      [`${LST_LIST} .lrow > .sw2`]: ['on'],
    },
    css: LST_CSS,
    variants: [
      // The whole page: sidebar, top bar, title, figures, type tabs, the list, GS-P-0142 in the editor (Details), the
      // website preview.
      { name: 'page', mask: [...LST_CHROME, ...LST_DATA] },
      // Each type tab: its highlight and the listings of that type.
      ...(
        [
          ['Apartments', 'apartment'],
          ['Villas', 'villa'],
          ['Townhouses', 'townhouse'],
          ['Penthouses', 'penthouse'],
          ['Studios', 'studio'],
          ['Offices', 'office'],
          ['Retail', 'retail'],
        ] as const
      ).map(([label, key]): QaVariant => ({
        name: `type-${key}`,
        target: 'main.content',
        mask: LST_DATA,
        hide: ['header.top'],
        setup: lstType(label, key),
      })),
      // The editor's other tabs.
      { name: 'tab-photos', target: LST_EDITOR, mask: LST_DATA, hide: ['header.top'], setup: lstTab('Photos') },
      { name: 'tab-plans', target: LST_EDITOR, mask: LST_PLAN, hide: ['header.top'], setup: lstTab('Floor plans') },
      { name: 'tab-seo', target: LST_EDITOR, mask: LST_SEO, hide: ['header.top'], setup: lstTab('Visibility & SEO') },
      // A floor plan picked (the third: 4 bed duplex).
      {
        name: 'plan-picked',
        target: LST_EDITOR,
        mask: LST_PLAN,
        hide: ['header.top'],
        setup: steps(lstTab('Floor plans'), async (page) => {
          await page.locator(`${LST_EDITOR} .cp`).nth(2).click();
          await pointerAway(page);
        }),
      },
      // Photo 3 made the cover: the draft's "Unsaved changes", the new cover in the grid and in the preview.
      {
        name: 'photo-cover',
        target: 'aside[aria-label="Edit listing"]',
        mask: LST_DATA,
        hide: ['header.top'],
        setup: steps(lstTab('Photos'), async (page) => {
          await page.locator(`${LST_EDITOR} .ph`).nth(2).getByRole('button', { name: 'Make cover' }).click();
          await pointerAway(page);
        }),
      },
      // A draft: the title changed and "Show price" off; the preview and the search result follow.
      {
        name: 'draft',
        target: 'aside[aria-label="Edit listing"]',
        mask: LST_SEO,
        hide: ['header.top'],
        setup: steps(lstTitle('3 bed corner apartment'), lstTab('Visibility & SEO'), async (page) => {
          await page.locator(`${LST_EDITOR} button.sw2[aria-label="Show price"]`).click();
          await pointerAway(page);
        }),
      },
      // The website preview in the light site theme.
      {
        name: 'preview-light',
        target: LST_PREVIEW,
        hide: ['header.top'],
        setup: async (page) => {
          await page.locator(`${LST_PREVIEW} .seg button`, { hasText: 'Light site' }).click();
          await pointerAway(page);
        },
      },
      // The website figures (the design's analytics strip; the values are data).
      { name: 'analytics', target: '.kv2', mask: ['.kv2 b'], hide: ['header.top'] },
      // "Publish changes" after an edit: the design's toast.
      {
        name: 'published',
        target: '.toast',
        viewport: true,
        widths: [1440],
        hide: LST_TOAST_HIDE,
        setup: steps(
          lstAnswer('GS-P-0142', 'GS-P-0142 published · Properties page updated · logged in audit trail'),
          lstTitle('3 bed corner apartment'),
          async (page) => {
            await page.locator(`${LST_EDITOR} .btn-gold`, { hasText: 'Publish changes' }).click();
            await page.locator('.toast').waitFor();
            await lstTop(page);
            await pointerAway(page);
          },
        ),
      },
      // A row's star: GS-P-0143 featured on Home, the toast.
      {
        name: 'featured',
        target: '.toast',
        viewport: true,
        widths: [1440],
        hide: LST_TOAST_HIDE,
        setup: steps(lstAnswer('GS-P-0143/feature', 'GS-P-0143 featured on Home'), async (page) => {
          await page.locator(`${LST_LIST} button.star[aria-label$="GS-P-0143"]`).click();
          await page.locator('.toast').waitFor();
          await lstTop(page);
          await pointerAway(page);
        }),
      },
      // Approved additions, for review.
      { name: 'extras', oursOnly: true, mask: LST_CHROME },
      {
        name: 'new-listing',
        oursOnly: true,
        path: '/admin/listings?new=1',
        target: 'section[data-qa-extra="new-listing"]',
        hide: ['header.top'],
      },
      {
        name: 'photos-extras',
        oursOnly: true,
        target: LST_EDITOR,
        hide: ['header.top'],
        setup: steps(lstTab('Photos'), async (page) => {
          await page.getByRole('button', { name: 'Remove photo 5' }).click();
          await page.locator('[data-qa-extra="remove-confirm"]').waitFor();
        }),
      },
      {
        name: 'rooms-editor',
        oursOnly: true,
        target: LST_EDITOR,
        hide: ['header.top'],
        setup: steps(lstTab('Floor plans'), async (page) => {
          await page.locator(`${LST_EDITOR} .btn`, { hasText: 'Edit room labels' }).click();
          await page.locator('[data-qa-extra="rooms"]').waitFor();
        }),
      },
      {
        name: 'seo-extras',
        oursOnly: true,
        target: LST_EDITOR,
        hide: ['header.top'],
        setup: lstTab('Visibility & SEO'),
      },
      { name: 'analytics-card', oursOnly: true, target: 'section[data-qa-extra="analytics"]', hide: ['header.top'] },
      { name: 'viewer-view', oursOnly: true, viewAs: 'viewer', mask: LST_CHROME },
    ],
  },
  // Lead capture & campaigns (src/app/(crm-lead-gen)/admin/lead-capture/page.tsx) vs CrmLeadGen.dc.html. Data
  // (docs/qa/crm-lead-gen/README.md): the figures, the capture points and the routing rules (each held at the design's
  // height), the inspector's heading and "On submit" lines, the campaigns' figures, the builder's values, link and QR
  // code, the lead magnets. The switches' answers are faked (the real API: tests/db/crm-lead-gen.test.ts).
  'crm-lead-gen': {
    design: 'CrmLeadGen',
    path: '/admin/lead-capture',
    crm: true,
    ready: '.forms .pickbtn',
    domSkip: ['.side .badge', '.qr i'],
    css:
      'main.content .forms{height:584px;overflow:hidden}' +
      'section[aria-labelledby="ru-h"] > div:last-child{height:272px;overflow:hidden}' +
      'section[aria-labelledby="fi-h"] ul{height:158px;overflow:hidden}' +
      '.kpi .sub{white-space:nowrap;overflow:hidden}' +
      '@media (max-width:760px){main.content .forms{height:615px}' +
      'section[aria-labelledby="ru-h"] > div:last-child{height:678.7px}}',
    variants: (() => {
      const chrome = ['.side .badge', 'aside.side > div:last-child'];
      const data = [
        '.kpi .kv',
        '.kpi .sub',
        '.flow .fnode:nth-child(7) > span',
        '.flow .fnode:nth-child(9) > span',
        '.forms',
        'section[aria-labelledby="fi-h"] > div:first-child',
        'section[aria-labelledby="fi-h"] ul',
        'section[aria-labelledby="ru-h"] > div:last-child',
        'section[aria-labelledby="ca-h"] tbody td:nth-child(n+4)',
        'section[aria-labelledby="ub-h"] .sel',
        'section[aria-labelledby="ub-h"] .inp',
        'section[aria-labelledby="ub-h"] .link',
        '.qr',
        '.mag .kv',
        '.mag .sub',
        'section[aria-labelledby="lm-h"] > .sub',
      ];
      const answer = (path: string, body: Record<string, unknown>) => async (page: Page, side: QaSide) => {
        if (side !== 'ours') return;
        await page.route(path, (route) =>
          route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ...body }) }),
        );
      };
      const variants: QaVariant[] = [
        { name: 'page', mask: [...chrome, ...data] },
        // The first capture point paused: its row dimmed, its switch off.
        {
          name: 'form-off',
          target: 'section[aria-labelledby="cp-h"]',
          mask: data,
          hide: ['header.top'],
          setup: steps(answer('**/api/crm/lead-capture/forms/**', { message: 'paused' }), async (page) => {
            await page.locator('.forms .fm:first-child .tog').click();
            await page.locator('.forms .fm.off').first().waitFor();
            await pointerAway(page);
          }),
        },
        // The first routing rule switched off.
        {
          name: 'rule-off',
          target: 'section[aria-labelledby="ru-h"]',
          mask: data,
          hide: ['header.top'],
          setup: steps(answer('**/api/crm/routing', { message: 'off' }), async (page) => {
            await page.locator('.rule .tog').first().click();
            await page.locator('.rule.off').first().waitFor();
            await pointerAway(page);
          }),
        },
        // "Copy link" → "Copied ✓" (the builder's buttons). Light only: in the dark theme both sides' clips of this
        // 40 px row land ~30 px too high (the same on both, a capture quirk), so they compare the QR code above it.
        {
          name: 'copied',
          themes: ['light'],
          target: 'section[aria-labelledby="ub-h"] > div:last-child',
          hide: ['header.top'],
          setup: async (page) => {
            await page.locator('section[aria-labelledby="ub-h"] .btn-gold').click();
            await page.locator('section[aria-labelledby="ub-h"] .btn-gold', { hasText: 'Copied' }).waitFor();
            await page.evaluate('window.scrollTo(0, 0)');
            await pointerAway(page);
          },
        },
        // Approved additions, for review: the campaign editor with its spend and costs, the tracked links, a link in
        // its editor, the builder after "Save to campaign", the page as a Viewer.
        { name: 'extras', oursOnly: true, mask: chrome },
        {
          name: 'campaign-editor',
          oursOnly: true,
          path: '/admin/lead-capture?campaign=1',
          target: 'section[data-qa-extra="campaign-editor"]',
          hide: ['header.top'],
        },
        {
          name: 'tracked-links',
          oursOnly: true,
          target: 'section[data-qa-extra="tracked-links"]',
          hide: ['header.top'],
        },
        {
          name: 'saved-link',
          oursOnly: true,
          widths: [1440],
          target: 'section[aria-labelledby="ub-h"]',
          hide: ['header.top'],
          setup: steps(
            answer('**/api/crm/links', {
              status: 201,
              id: 1,
              code: 'tiktok-bio',
              short: 'http://localhost:3000/go/tiktok-bio',
              message: 'Saved · localhost:3000/go/tiktok-bio',
            }),
            async (page) => {
              await page.locator('[data-qa-extra="placement"] input').fill('TikTok bio');
              await page.locator('section[aria-labelledby="ub-h"] .btn', { hasText: 'Save to campaign' }).click();
              await page.locator('[data-qa-extra="short-link"]').waitFor();
              await pointerAway(page);
            },
          ),
        },
        { name: 'viewer-view', oursOnly: true, viewAs: 'viewer', mask: chrome },
      ];
      return variants;
    })(),
  },
  // Projects (src/app/(crm-projects)/admin/projects/page.tsx) vs CrmProjects.dc.html.
  'crm-projects': {
    design: 'CrmProjects',
    path: '/admin/projects',
    crm: true,
    ready: '.tabs2[aria-label="Editor"] button',
    domSkip: ['.side .badge', 'header.top .dotn'],
    // On both sides: a milestone's name on one line (its length is data: the design's "Land & title", the seed's
    // "Land & title secured").
    // The list's table at one height (its rows are data: the design's five sample sign-ups, ours the website's).
    css:
      `${PJ_EDITOR} .ms strong{white-space:nowrap;overflow:hidden}` + `${PJ_EDITOR} .tw{height:380px;overflow:hidden}`,
    variants: withMask(PJ_REAL_MASK, [
      // The whole page: sidebar, top bar, title, figures, status tabs, the list, Sarbet Heights in the editor
      // (Construction: the design's default), the website preview.
      { name: 'page', mask: [...PJ_CHROME, ...PJ_DATA] },
      // Each status tab: its highlight and the projects of that status (the editor keeps Sarbet Heights).
      ...(
        [
          ['Under construction', 'under-construction'],
          ['Ready to move', 'ready-to-move'],
          ['Coming soon', 'coming-soon'],
          ['Sold out', 'sold-out'],
        ] as const
      ).map(([label, slug]): QaVariant => ({
        name: `status-${slug}`,
        target: 'main.content',
        mask: PJ_DATA,
        hide: ['header.top'],
        setup: pjStatus(label, slug),
      })),
      // The editor's other tabs, on Sarbet Heights.
      // The description is data: the design's CRM sample is a short line, ours the project page's paragraph.
      {
        name: 'tab-overview',
        target: PJ_EDITOR,
        mask: [...PJ_DATA, `${PJ_EDITOR} .fg textarea`],
        hide: ['header.top'],
        setup: pjTab('Overview'),
      },
      { name: 'tab-units', target: PJ_EDITOR, mask: PJ_DATA, hide: ['header.top'], setup: pjTab('Units & pricing') },
      { name: 'tab-plan', target: PJ_EDITOR, mask: PJ_DATA, hide: ['header.top'], setup: pjTab('Payment plan') },
      // The payment plan's error: the down payment at 25% (the parts total 95%).
      {
        name: 'plan-error',
        target: PJ_EDITOR,
        mask: PJ_DATA,
        hide: ['header.top'],
        setup: steps(pjTab('Payment plan'), async (page) => {
          await page.locator(`${PJ_EDITOR} .fg input`).first().fill('25');
          await pointerAway(page);
        }),
      },
      // The launch list (Summit Park Residences, coming soon) and the waitlist (Bole Sky Residences).
      {
        name: 'launch-list',
        target: PJ_EDITOR,
        mask: PJ_LIST_DATA,
        hide: ['header.top'],
        setup: steps(pjPick('Summit Park Residences', 'summit-park-residences'), pjTab('Launch list')),
      },
      {
        name: 'waitlist',
        target: PJ_EDITOR,
        mask: PJ_LIST_DATA,
        hide: ['header.top'],
        setup: steps(pjPick('Bole Sky Residences', 'bole-sky-residences'), pjTab('Waitlist & followers')),
      },
      // A draft: the name changed and the slider at 60%; the building graphic and the preview follow.
      {
        name: 'draft',
        target: 'aside[aria-label="Edit project"]',
        mask: PJ_DATA,
        hide: ['header.top'],
        setup: async (page) => {
          await page.locator(`${PJ_EDITOR} input[type="range"]`).fill('60');
          await pointerAway(page);
        },
      },
      // The website preview in the light site theme (the design has the class, not the switch: Website listings').
      {
        name: 'preview-light',
        target: PJ_PREVIEW,
        hide: ['header.top'],
        setup: async (page, side) => {
          if (side === 'ours') await page.locator(`${PJ_PREVIEW} .seg button`, { hasText: 'Light site' }).click();
          else await page.locator(`${PJ_PREVIEW} .prevw`).evaluate((el) => el.classList.add('lt'));
          await pointerAway(page);
        },
      },
      // "Publish changes" after an edit, "Post update", "+ New project": the design's toasts.
      {
        name: 'published',
        target: '.toast',
        viewport: true,
        widths: [1440],
        hide: PJ_TOAST_HIDE,
        setup: steps(
          pjAnswer('/sarbet', { message: 'Sarbet Heights published · Projects page updated' }),
          async (page) => {
            await page.locator(`${PJ_EDITOR} input[type="range"]`).fill('52');
            await page.locator(`${PJ_EDITOR} .btn-gold`, { hasText: 'Publish changes' }).click();
            await page.locator('.toast').waitFor();
            await page.evaluate('window.scrollTo(0, 0)');
            await pointerAway(page);
          },
        ),
      },
      {
        name: 'posted',
        target: '.toast',
        viewport: true,
        widths: [1440],
        hide: PJ_TOAST_HIDE,
        setup: steps(
          pjAnswer('/sarbet/updates', {
            message: 'Posted to the project page · sent to 214 followers',
            update: { id: 999_999, d: 'Nov 2026', t: 'Floor 8 slab poured.', photos: [], sent: null },
          }),
          async (page) => {
            await page.locator(`${PJ_EDITOR} .glowb2 textarea`).fill('Floor 8 slab poured.');
            await page.locator(`${PJ_EDITOR} .glowb2 .btn-gold`).click();
            await page.locator('.toast').waitFor();
            await page.evaluate('window.scrollTo(0, 0)');
            await pointerAway(page);
          },
        ),
      },
      // Approved additions, for review.
      { name: 'extras', oursOnly: true, mask: PJ_CHROME },
      { name: 'overview-extras', oursOnly: true, target: PJ_EDITOR, hide: ['header.top'], setup: pjTab('Overview') },
      {
        name: 'unit-type-form',
        oursOnly: true,
        target: PJ_EDITOR,
        hide: ['header.top'],
        setup: steps(pjTab('Units & pricing'), async (page) => {
          await page.locator(`${PJ_EDITOR} .btn`, { hasText: '+ Add unit type' }).click();
        }),
      },
      {
        name: 'milestone-editor',
        oursOnly: true,
        target: PJ_EDITOR,
        hide: ['header.top'],
        setup: async (page) => {
          await page.locator(`${PJ_EDITOR} .btn`, { hasText: 'Edit milestone list' }).click();
        },
      },
      {
        name: 'compose',
        oursOnly: true,
        target: PJ_EDITOR,
        hide: ['header.top'],
        setup: steps(pjPick('Summit Park Residences', 'summit-park-residences'), pjTab('Launch list'), async (page) => {
          await page.locator(`${PJ_EDITOR} .btn-gold`, { hasText: 'Send launch invitation' }).click();
          await page.locator('[data-qa-extra="compose"]').waitFor();
        }),
      },
      { name: 'viewer-view', oursOnly: true, viewAs: 'viewer', mask: PJ_CHROME },
    ]),
  },
  // Insights & newsroom (src/app/(crm-content)/admin/content/page.tsx) vs CrmContent.dc.html.
  'crm-content': {
    design: 'CrmContent',
    path: '/admin/content',
    crm: true,
    ready: '.tabs2[aria-label="Editor"] button',
    domSkip: ['.side .badge', 'header.top .dotn'],
    // The seed's search titles carry the website's title suffix (" · Galaxy Star Real Estate"), so some are over 60.
    // The Amharic and brief switches are data (the design's sample: an article over 2,000 views has its Amharic version).
    ignoreClassesIn: { [`${CT_EDITOR} .cnt2`]: ['bad'], [`${CT_EDITOR} .sw2`]: ['on'] },
    css: CT_CSS,
    variants: [
      // The whole page: sidebar, top bar, title, section tabs, filters, the list, a01 in the editor (Content), the
      // card preview.
      { name: 'page', mask: [...CT_CHROME, ...CT_DATA] },
      // The editor's other tabs, on a01.
      {
        name: 'tab-blocks',
        target: CT_EDITOR,
        mask: [...CT_DATA, `${CT_EDITOR} .blk .bx`, `${CT_EDITOR} .note2 > .sub`],
        hide: ['header.top'],
        setup: ctTab('Editor', 'Blocks & CTA'),
      },
      {
        name: 'tab-seo',
        target: CT_EDITOR,
        mask: [...CT_DATA, `${CT_EDITOR} .cnt2`, `${CT_EDITOR} input[type="text"]`, `${CT_EDITOR} .serp2`],
        hide: ['header.top'],
        setup: ctTab('Editor', 'SEO'),
      },
      {
        name: 'tab-publishing',
        target: CT_EDITOR,
        mask: [
          ...CT_DATA,
          `${CT_EDITOR} .kv2 b`,
          `${CT_EDITOR} .sw2`,
          `${CT_EDITOR} span > strong + .sub`,
          `${CT_EDITOR} label.f input`,
        ],
        hide: ['header.top'],
        setup: ctTab('Editor', 'Publishing'),
      },
      // A status filter: the drafts (m03 only, on both sides).
      {
        name: 'filter-drafts',
        target: CT_LIST,
        mask: CT_DATA,
        hide: ['header.top'],
        setup: async (page) => {
          await page.locator('.seg[aria-label="Status"] button', { hasText: /^Drafts/ }).click();
          await pointerAway(page);
        },
      },
      // A draft: the title typed; the editor's heading, "Unsaved changes" and the card preview follow.
      {
        name: 'draft',
        target: 'aside[aria-label="Edit article"]',
        mask: CT_DATA,
        hide: ['header.top'],
        setup: async (page) => {
          await page.locator(`${CT_EDITOR} label.f input[type="text"]`).first().fill('Addis Ababa homes: Q3 review');
          await pointerAway(page);
        },
      },
      // The subscribers and the media kit requests: the design's sample rows, ours the website's sign-ups (none in the
      // seed: the empty-state row is an addition), so the tables and figures are data.
      {
        name: 'subscribers',
        target: 'main.content',
        mask: [...CT_DATA, '.kv2 b', '.tw', '.bar2', 'aside.r .card .sub'],
        domSkip: ['.tbl tbody tr'],
        hide: ['header.top'],
        setup: ctTab('Section', 'Subscribers'),
      },
      {
        name: 'media-requests',
        target: 'main.content',
        mask: [...CT_DATA, '.tw'],
        domSkip: ['.tbl tbody tr'],
        hide: ['header.top'],
        setup: ctTab('Section', 'Media kit requests'),
      },
      // Approved additions, for review, without changing the dev database: a refused save (the API's answer faked: its
      // reason in the status line), the cover upload with its alt text, a block's "Edit block" and text field, the
      // empty tables.
      {
        name: 'save-refused',
        oursOnly: true,
        target: CT_EDITOR,
        hide: ['header.top'],
        setup: async (page) => {
          await page.route('**/api/crm/articles/**', (route) =>
            route.fulfill({
              status: 409,
              contentType: 'application/json',
              body: JSON.stringify({
                ok: false,
                error: 'not_ready',
                message: 'Not published: add a cover photo first.',
              }),
            }),
          );
          await page.locator(`${CT_EDITOR} .btn-gold`).click();
          await page.locator('[data-qa-extra="not-saved"]').waitFor();
        },
      },
      { name: 'cover-upload', oursOnly: true, target: CT_EDITOR, hide: ['header.top'] },
      {
        name: 'block-edit',
        oursOnly: true,
        target: CT_EDITOR,
        hide: ['header.top'],
        setup: steps(ctTab('Editor', 'Blocks & CTA'), async (page) => {
          await page.locator(`${CT_EDITOR} button[aria-label="Edit block"]`).first().click();
          await page.locator('[data-qa-extra="block-edit"]').waitFor();
          await pointerAway(page);
        }),
      },
      {
        name: 'subscribers-empty',
        oursOnly: true,
        target: 'main.content',
        hide: ['header.top'],
        setup: ctTab('Section', 'Subscribers'),
      },
      { name: 'viewer-view', oursOnly: true, viewAs: 'viewer', mask: CT_CHROME },
    ],
  },
  // Menu, about & careers (src/app/(crm-company)/admin/company/page.tsx) vs CrmCompany.dc.html.
  'crm-company': {
    design: 'CrmCompany',
    path: '/admin/company',
    crm: true,
    ready: '.tabs2[aria-label="Section"] button',
    domSkip: ['.side .badge', 'header.top .dotn'],
    css: CO_CSS,
    // A meeting's status pill is data (the design's sample mixes Requested and Confirmed).
    ignoreClassesIn: { 'main.content > section.card .tbl tbody .cp': ['am', 'ok'] },
    variants: [
      // The whole page: Navigation (the design's default tab), the top menu with Properties in the editor, its
      // dropdown preview, the phone drawer's quick links.
      { name: 'page', mask: [...CO_CHROME, CO_COUNT], hide: [CO_PHOTO] },
      // Another dropdown (Projects, with its "Featured" column) and a single link (Contact).
      {
        name: 'menu-projects',
        target: 'main.content',
        hide: ['header.top', CO_PHOTO],
        mask: [CO_COUNT, CO_FEATURED],
        setup: steps(addCss(`${CO_FEATURED}{white-space:nowrap;overflow:hidden}`), coItem('Projects')),
      },
      { name: 'menu-link', target: 'main.content', hide: ['header.top'], mask: [CO_COUNT], setup: coItem('Contact') },
      // About page: the figures calculated from Projects, then the manual ones; the timeline at 2025; leadership.
      // The year's text is data (the seed's 2025 text is About's, longer than this design's sample).
      {
        name: 'about',
        target: 'main.content',
        hide: ['header.top'],
        mask: [CO_COUNT, CO_YEAR_TEXT],
        setup: coTab('About page'),
      },
      {
        name: 'about-manual',
        target: 'main.content',
        hide: ['header.top'],
        mask: [CO_COUNT, CO_YEAR_TEXT],
        setup: steps(coTab('About page'), async (page) => {
          await page.locator('button[aria-label="Calculate figures from Projects"]').click();
          await pointerAway(page);
        }),
      },
      // Careers: the roles (applicant counts are data) and the applications (their dates are the seed's).
      {
        name: 'careers',
        target: 'main.content',
        hide: ['header.top'],
        mask: [CO_COUNT, '.tbl td:nth-child(5)', '.kan .ki .sub'],
        setup: coTab('Careers'),
      },
      // Meetings: the table's rows are data (masked, held at one height).
      {
        name: 'meetings',
        target: 'main.content',
        hide: ['header.top'],
        mask: [CO_COUNT, 'main.content > section.card .tw'],
        setup: coTab('Meetings'),
      },
      // For review, without changing the dev database: "Publish changes" with no draft (the API's answer as the
      // toast, "No changes to publish"), and "+ Add role" (a draft, with the design's toast).
      {
        name: 'publish-nothing',
        oursOnly: true,
        target: 'main.content',
        hide: ['header.top'],
        setup: async (page) => {
          await page.locator('.pgh .btn-gold', { hasText: 'Publish changes' }).click();
          await page.locator('.toast', { hasText: 'No changes to publish' }).waitFor();
          await pointerAway(page);
        },
      },
      {
        name: 'role-added',
        oursOnly: true,
        target: 'main.content',
        hide: ['header.top'],
        setup: steps(coTab('Careers'), async (page) => {
          await page.locator('.ch .btn-gold', { hasText: '+ Add role' }).click();
          await page.locator('.toast').waitFor();
          await pointerAway(page);
        }),
      },
      // The meetings as the dev database has them (unmasked), and a Viewer's Careers (applicants' initials).
      {
        name: 'meetings-data',
        oursOnly: true,
        target: 'main.content > section.card',
        hide: ['header.top'],
        setup: coTab('Meetings'),
      },
      { name: 'viewer-view', oursOnly: true, viewAs: 'viewer', mask: CO_CHROME, setup: coTab('Careers') },
      // "Change photo" opened: the new photo and its alt text (required).
      {
        name: 'card-photo',
        oursOnly: true,
        target: 'aside.r',
        hide: ['header.top'],
        setup: async (page) => {
          await page.locator('[data-qa-extra="card-photo"]').click();
          await page.locator('[data-qa-extra="card-photo-form"]').waitFor();
          await pointerAway(page);
        },
      },
    ],
  },
  // Home & pages (src/app/(crm-website)/admin/website/page.tsx): the page editor. At the owner's request (10 Nov 2026)
  // this screen no longer follows CrmWebsite.dc.html (docs/qa/crm-website/README.md), so nothing is compared with the
  // design: these are review captures of the editor, with the page it previews.
  'crm-website': {
    design: 'CrmWebsite',
    path: '/admin/website',
    crm: true,
    ready: '.sec[data-part="hero"] .secbtn',
    domSkip: ['.side .badge'],
    variants: [
      // Home: the preview and its parts.
      { name: 'editor', oursOnly: true, mask: WS_CHROME, setup: (page) => wsPreview(page, 'hero') },
      // A part open: its texts beside the preview, which shows it.
      {
        name: 'part-open',
        oursOnly: true,
        widths: [1440],
        target: 'main.content',
        hide: ['header.top'],
        setup: async (page) => {
          await wsPreview(page, 'why');
          await page.locator('.sec[data-part="why"] .secbtn').click();
          await page.locator('[data-qa="part-editor"] [data-key]').first().waitFor();
          await pointerAway(page);
        },
      },
      // "Add a part": the kinds and the place.
      {
        name: 'add-part',
        oursOnly: true,
        widths: [1440],
        target: 'section[aria-labelledby="pe-parts"]',
        hide: ['header.top'],
        setup: async (page) => {
          await page.getByRole('tab', { name: 'About us' }).click();
          await wsPreview(page, 'story');
          await page.getByRole('button', { name: '+ Add a part' }).click();
          await pointerAway(page);
        },
      },
      // "Contact & social": the contact details and the social accounts, beside Home's contact part.
      {
        name: 'contact',
        oursOnly: true,
        widths: [1440],
        target: 'main.content',
        hide: ['header.top'],
        setup: async (page) => {
          await page.getByRole('tab', { name: 'Contact & social' }).click();
          await wsPreview(page, 'contact');
          await pointerAway(page);
        },
      },
      // The answer of "Publish" with nothing changed (nothing is sent: the database stays as it is).
      {
        name: 'publish-status',
        oursOnly: true,
        target: 'header.top',
        setup: async (page) => {
          await page.locator('header.top .btn-gold').click();
          await page.locator('header.top [data-qa-extra="status"]').waitFor();
        },
      },
      {
        name: 'viewer-view',
        oursOnly: true,
        viewAs: 'viewer',
        mask: WS_CHROME,
        setup: (page) => wsPreview(page, 'hero'),
      },
    ],
  },
};
