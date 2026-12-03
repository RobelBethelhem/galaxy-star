// The project page (`/projects/[slug]`): the full-screen project view of Projects.dc.html (`renderVals()`, "project
// view": `pv`, `pvTabs`, `eModes`) as rules over one project's data. Pure and client-safe; the data comes from MySQL
// through src/server/queries/project.ts, the islands in src/components/site/project use these rules, and
// tests/unit/project-page.test.ts covers them.
//
// Availability, "Units left", starting prices and "Sold out" are computed from units.status (unit_type_availability,
// Req §6), never stored. Copy is the design's.
import type { ProjectStatus } from '@/server/db/schema/_shared';
import type { WebsiteFormKey } from '@/lib/capture-client';
import {
  fromPrice,
  fromText,
  monthYear,
  noneLeftText,
  PROJECT_STATUS_TEXT,
  totalUnits,
  type ProjectSummary,
} from './project-search';
import { etbShort, type PlanDrawing, type PlanRoom, type SearchPhoto } from './property-search';

// ── Data ────────────────────────────────────────────────────────────────────────────────────────────────────────
/** One floor plan of a unit type: its only plan, or one floor of a villa or townhouse. */
export type ProjectUnitPlan = {
  label: string;
  floorPlanId: string;
  rooms: PlanRoom[];
  /** Its own drawing, shown in place of the room diagram. */
  drawing: PlanDrawing | null;
};

/** One unit type of the project (Units & floor plans, the payment plan, the enquiry's unit type). */
export type ProjectPageUnit = {
  /** unit_types.label: "Studio", "2 bed", "5 bed villa" */
  label: string;
  m2: number;
  total: number;
  available: number;
  /** Units sold; the rest of `total` − `available` are reserved. */
  sold: number;
  /** The cheapest available unit, whole ETB; null when none is available. */
  fromPriceEtb: number | null;
  /**
   * The price the payment-plan calculator works with (the design's unit-type price): the cheapest available unit,
   * else the type's base price; null when neither is known (a sold-out project).
   */
  priceEtb: number | null;
  plans: ProjectUnitPlan[];
};

export type MilestoneStatus = 'done' | 'in_progress' | 'planned';
export type ProjectMilestone = { label: string; description: string; status: MilestoneStatus; date: string };
/** A site update; its photos (posted in CrmProjects) are shown under its text. */
export type ProjectUpdate = {
  date: string;
  text: string;
  photos?: { url: string; width: number | null; height: number | null; alt: string }[];
};
export type GalleryPhoto = SearchPhoto & { alt: string };

/** A project in "You might also like". */
export type SimilarProject = {
  slug: string;
  name: string;
  area: string;
  status: ProjectStatus;
  image: SearchPhoto | null;
  /** "From ETB 8.4M", or "Sold out" */
  from: string;
};

/** Everything the project page shows (one locale). */
export type ProjectPageData = {
  /** Header facts, status, type, area, payment plan, launch date, map position, amenities, parking (the list's). */
  project: ProjectSummary;
  headline: string;
  description: string;
  highlights: string[];
  /** Storeys (levels for villas and townhouses); null when not recorded. */
  floors: number | null;
  /** Floors with their structure complete (the building graphic). */
  floorsBuilt: number;
  gallery: GalleryPhoto[];
  units: ProjectPageUnit[];
  milestones: ProjectMilestone[];
  /** The latest site updates, newest first. */
  updates: ProjectUpdate[];
  /** Typical drive times in minutes (projects.nearby_drive_minutes), by NEARBY key. */
  nearby: Partial<Record<NearbyKey, number>>;
  similar: SimilarProject[];
  /** The USD rate of the payment-plan calculator (site_settings `fx.usd_etb`); null = ETB only. */
  usd: { rate: number; sample: boolean } | null;
};

// ── Tabs (`T`) ──────────────────────────────────────────────────────────────────────────────────────────────────
export type ProjectTab = 'over' | 'units' | 'pay' | 'cons' | 'loc' | 'bro';

/** [tab, label, URL hash]: `/projects/<slug>#construction` opens that tab. */
export const PROJECT_TABS: [ProjectTab, string, string][] = [
  ['over', 'Overview', 'overview'],
  ['units', 'Units & floor plans', 'units'],
  ['pay', 'Payment plan', 'payment'],
  ['cons', 'Construction', 'construction'],
  ['loc', 'Location', 'location'],
  ['bro', 'Brochure', 'brochure'],
];

/** The project's tabs: a sold-out project has no payment plan or brochure, and a project without a plan no plan tab. */
export function projectTabs(p: Pick<ProjectSummary, 'status' | 'plan'>): ProjectTab[] {
  return PROJECT_TABS.map(([k]) => k).filter(
    (k) => (p.status !== 'sold_out' || (k !== 'pay' && k !== 'bro')) && (k !== 'pay' || !!p.plan),
  );
}

/** The tab a URL hash opens ("#construction"), if the project has it. */
export function tabOfHash(hash: string, tabs: ProjectTab[]): ProjectTab | null {
  const h = hash.replace(/^#/, '');
  const tab = PROJECT_TABS.find(([, , slug]) => slug === h)?.[0];
  return tab && tabs.includes(tab) ? tab : null;
}

export const tabHash = (tab: ProjectTab): string => PROJECT_TABS.find(([k]) => k === tab)![2];

/** The id of a tab button (the pane's aria-labelledby) and of the one pane shown (the chosen tab's aria-controls). */
export const tabId = (tab: ProjectTab): string => `pv-tab-${tabHash(tab)}`;
export const PANE_ID = 'pv-pane';

/** The attributes of a pane's `div.tabpane`. */
export const paneProps = (tab: ProjectTab) =>
  ({ className: 'tabpane', id: PANE_ID, role: 'tabpanel', 'aria-labelledby': tabId(tab) }) as const;

// ── Header and bar (`decorate`, `ctaTopTxt`) ────────────────────────────────────────────────────────────────────
/** The bar's gold button and the enquiry mode it picks. */
export function topCta(status: ProjectStatus): { label: string; mode: EnquiryMode } {
  if (status === 'coming_soon') return { label: 'Join launch list', mode: 'launch' };
  if (status === 'sold_out') return { label: 'Notify me', mode: 'similar' };
  return { label: 'Book a site visit', mode: 'view' };
}

// ── Overview (`facts`) ──────────────────────────────────────────────────────────────────────────────────────────
/**
 * Developer, total units (from units), floors ("2 levels" for villas and townhouses), parking, building permit and
 * title. The permit and title read the first two of the seven milestones ("Land & title secured", "Permits
 * approved"): "On file" once permits are approved, else "In review"; "Verified" once the title is secured, else left
 * out. Unknown floors and parking are left out.
 */
export function projectFacts(d: Pick<ProjectPageData, 'project' | 'floors' | 'milestones'>): [string, string][] {
  const p = d.project;
  const levels = p.type === 'villas' || p.type === 'townhouses';
  const [title, permits] = d.milestones;
  const facts: [string, string][] = [
    ['Developer', 'Galaxy Star'],
    ['Total units', String(totalUnits(p))],
  ];
  if (d.floors !== null) facts.push(['Floors', levels ? `${d.floors} levels` : String(d.floors)]);
  if (p.parking) facts.push(['Parking', p.parking]);
  const permitted = permits ? permits.status === 'done' : p.status !== 'coming_soon';
  facts.push(['Building permit', permitted ? 'On file' : 'In review']);
  if (title?.status === 'done') facts.push(['Title', 'Verified']);
  return facts;
}

// ── Units & floor plans (`units`, `u`) ──────────────────────────────────────────────────────────────────────────
/**
 * A unit-type card: "From ETB 5.9M" / "6 of 14 left" / the availability bar; with none available, "Sold out" (every
 * unit sold) or "No units left" (the last ones are reserved). `soldOut`: nothing to offer (the card's muted look).
 */
export function unitCard(u: ProjectPageUnit): { price: string; left: string; percent: number; soldOut: boolean } {
  const soldOut = u.available === 0;
  const none = noneLeftText(u);
  return {
    price: !soldOut && u.fromPriceEtb ? `From ETB ${etbShort(u.fromPriceEtb / 1_000_000)}` : none,
    left: soldOut ? none : `${u.available} of ${u.total} left`,
    percent: u.total ? Math.round((u.available / u.total) * 100) : 0,
    soldOut,
  };
}

/** The chosen unit type's line: size, "6 of 14" and "ETB 5.9M" (or "Sold out" / "No units left"). */
export function unitFacts(u: ProjectPageUnit): { available: string; price: string } {
  const none = noneLeftText(u);
  return {
    available: u.available ? `${u.available} of ${u.total}` : none,
    price: u.available && u.fromPriceEtb ? `ETB ${etbShort(u.fromPriceEtb / 1_000_000)}` : none,
  };
}

/** "Indicative floor plan: 5 bed villa, first floor" */
export const planAria = (u: ProjectPageUnit, plan: ProjectUnitPlan): string =>
  `Indicative floor plan: ${u.label}${u.plans.length > 1 ? `, ${plan.label.toLowerCase()}` : ''}`;

// ── Payment plan (`payTitle`, `payNote`, `paySegs`, `sched`, `fmt`) ─────────────────────────────────────────────
export type Currency = 'ETB' | 'USD';

/** "ETB 1,770,000" or, at the sample rate, "USD 12,643" (whole ETB in). */
export function money(etb: number, currency: Currency, usdRate: number | null): string {
  if (currency === 'USD' && usdRate) return `USD ${Math.round(etb / usdRate).toLocaleString('en-US')}`;
  return `ETB ${Math.round(etb).toLocaleString('en-US')}`;
}

export type PaymentView = {
  title: string;
  note: string;
  segments: { pct: number; label: string; cls: string; delay: string }[];
  schedule: { milestone: string; when: string; amount: string }[];
  total: string;
  /** "Sample rate 1 USD = 140 ETB" in USD, else '' */
  rateNote: string;
};

export function paymentView(
  p: Pick<ProjectSummary, 'status' | 'plan' | 'handover' | 'launchAt'>,
  unit: Pick<ProjectPageUnit, 'priceEtb'>,
  currency: Currency,
  usd: ProjectPageData['usd'],
): PaymentView {
  const plan = p.plan;
  const usdRate = usd?.rate ?? null;
  const inUsd = currency === 'USD' && !!usdRate;
  const rateNote = inUsd ? `${usd!.sample ? 'Sample rate' : 'Rate'} 1 USD = ${usdRate} ETB` : '';
  const price = unit.priceEtb;
  const total = price ? money(price, currency, usdRate) : '—';
  if (!plan) return { title: 'This project is sold out', note: '', segments: [], schedule: [], total, rateNote };
  const { downPaymentPercent: down, duringConstructionPercent: during, onHandoverPercent: onHandover } = plan;
  const n = plan.installments;
  const soon = p.status === 'coming_soon';
  const months = n * (plan.frequency === 'quarterly' ? 3 : 1);
  const title =
    p.status === 'ready_to_move'
      ? `Ready now: ${down}% down, the rest over ${months} months`
      : `${down}% down, ${during}% during construction, ${onHandover}% on handover`;
  const note = soon
    ? `Reserve at launch with ${down}% down. Installments follow construction milestones and the balance is due when you receive your keys.`
    : p.status === 'under_construction'
      ? 'Installments are linked to construction milestones, so you pay as the building rises. The balance is due at handover with your keys and title.'
      : 'Move in after your down payment. The balance is paid in equal monthly installments with no interest.';
  const segments = (
    [
      [down, soon ? 'At launch' : 'On signing'],
      [during, `${n} ${plan.frequency} installments`],
      [onHandover, 'On handover'],
    ] as [number, string][]
  )
    .filter(([pct]) => pct > 0)
    .map(([pct, label], i) => ({ pct, label, cls: `s${i}`, delay: (i * 0.15).toFixed(2) }));
  const fmt = (etb: number) => money(etb, currency, usdRate);
  const schedule = !price
    ? []
    : [
        {
          milestone: soon ? 'Reservation' : 'Down payment',
          when: soon
            ? p.launchAt
              ? `At launch · ${monthYear(p.launchAt)}`
              : 'At launch'
            : 'On signing (within 7 days)',
          amount: fmt((price * down) / 100),
        },
        {
          milestone: `${n} installments`,
          when: `${n} × ${fmt((price * during) / 100 / n)} · ${plan.frequency}`,
          amount: fmt((price * during) / 100),
        },
        ...(onHandover
          ? [
              {
                milestone: 'On handover',
                when: `${p.handover} · with keys & title`,
                amount: fmt((price * onHandover) / 100),
              },
            ]
          : []),
      ];
  return { title, note, segments, schedule, total, rateNote };
}

// ── Construction (`consTitle`, `consNote`, `floorViz`, `floorTxt`, `miles`) ─────────────────────────────────────
export type ConstructionView = {
  title: string;
  note: string;
  /** The building graphic, ground floor first: `fl`, `fl done`, `fl now` (the floor being built). */
  floors: { cls: string; delay: string }[];
  floorText: string;
  milestones: { label: string; description: string; date: string; cls: string; icon: string }[];
};

export function constructionView(
  d: Pick<ProjectPageData, 'project' | 'floors' | 'floorsBuilt' | 'milestones'>,
): ConstructionView {
  const p = d.project;
  const ms = d.milestones;
  const done = ms.length > 0 && ms.every((m) => m.status === 'done');
  const current = ms.find((m) => m.status === 'in_progress') ?? ms.find((m) => m.status !== 'done');
  const building = p.status === 'under_construction';
  const title =
    p.status === 'coming_soon'
      ? 'Pre-construction · permits in progress'
      : done
        ? `Completed and handed over · ${p.handover}`
        : `${p.progress}% complete${current ? ` · ${current.label.toLowerCase()} under way` : ''}`;
  const note =
    p.status === 'coming_soon'
      ? 'Groundbreaking follows the launch. Launch-list members receive the construction schedule first.'
      : done
        ? 'Every milestone below was completed on schedule. Walk through the finished project with an advisor any day of the week.'
        : 'Progress is verified monthly by our site engineer and shared with every buyer.';
  const total = d.floors ?? 0;
  const built = d.floorsBuilt;
  const floors = Array.from({ length: total }, (_, i) => ({
    cls: `fl${i < built ? ' done' : i === built && !done && building ? ' now' : ''}`,
    delay: (i * 0.06).toFixed(2),
  }));
  const levels = p.type === 'villas' || p.type === 'townhouses';
  const floorText = levels
    ? `${total}-level homes · ${
        done
          ? 'all homes complete'
          : building
            ? built === 0
              ? 'foundations under way'
              : built >= total
                ? 'structure complete'
                : `structure ${built} of ${total} levels`
            : 'not started'
      }`
    : `Structure: ${built} of ${total} floors`;
  const milestones = ms.map((m, i) => ({
    label: m.label,
    description: m.description,
    date: m.status === 'in_progress' ? `Now · ${m.date}` : m.date,
    cls: m.status === 'done' ? 'done' : m.status === 'in_progress' ? 'now' : '',
    icon: m.status === 'done' ? '✓' : String(i + 1),
  }));
  return { title, note, floors, floorText, milestones };
}

/** A site update's date: its label for a coarser date ("2025"), else the month ("Oct 2026"). */
export function updateDate(publishedOn: string, dateLabel: string | null): string {
  if (dateLabel) return dateLabel;
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'short', year: 'numeric' }).format(
    new Date(`${publishedOn}T00:00:00Z`),
  );
}

// ── Location (`NEAR`) ───────────────────────────────────────────────────────────────────────────────────────────
export type NearbyKey = 'internationalSchool' | 'hospital' | 'shoppingMall' | 'airport' | 'ringRoad';

/** The drive-time tiles in the design's order: key, label, icon path. */
export const NEARBY: [NearbyKey, string, string][] = [
  ['internationalSchool', 'International school', 'M3 10l9-5 9 5-9 5zM7 12v5c3 2 7 2 10 0v-5'],
  ['hospital', 'Hospital', 'M4 21V7l8-4 8 4v14M9 21v-5h6v5M12 8v5M9.5 10.5h5'],
  ['shoppingMall', 'Shopping mall', 'M5 8h14l-1 13H6zM9 8V6a3 3 0 0 1 6 0v2'],
  ['airport', 'Bole International Airport', 'M2 16l20-6-2-2-7 2-5-6-2 1 3 6-5 2-2-2-1 1 2 4z'],
  ['ringRoad', 'Ring road access', 'M4 20L10 4M20 20L14 4M12 6v2M12 11v2M12 16v2'],
];

// ── "You might also like" (`simList`) ───────────────────────────────────────────────────────────────────────────
/** Up to three other projects that are not sold out, the same type first, then in the list's order. */
export function similarProjects(all: ProjectSummary[], current: ProjectSummary): SimilarProject[] {
  return all
    .filter((x) => x.id !== current.id && x.status !== 'sold_out')
    .sort((a, b) => (a.type === current.type ? 0 : 1) - (b.type === current.type ? 0 : 1) || a.order - b.order)
    .slice(0, 3)
    .map((x) => {
      const from = fromPrice(x);
      return {
        slug: x.slug,
        name: x.name,
        area: x.area,
        status: x.status,
        image: x.image,
        from: from ? `From ETB ${etbShort(from)}` : fromText(x),
      };
    });
}

// ── Enquiry panel (`M`, `keys`, `eTitle`, `eSub`) ───────────────────────────────────────────────────────────────
export type EnquiryMode = 'info' | 'view' | 'plan' | 'bro' | 'launch' | 'similar' | 'resale';

export type EnquiryModeText = {
  mode: EnquiryMode;
  /** The segmented control's label */
  label: string;
  /** The gold button */
  cta: string;
  /** The confirmation's title */
  done: string;
  form: WebsiteFormKey;
};

const FORM_OF: Record<EnquiryMode, WebsiteFormKey> = {
  info: 'register_interest',
  view: 'site_visit',
  plan: 'payment_plan',
  bro: 'brochure',
  launch: 'launch_list',
  similar: 'similar_projects',
  resale: 'resale',
};

/** The modes by status (HANDOFF §5): selling, coming soon (launch list, brochure, sales gallery), sold out. */
export function enquiryModes(status: ProjectStatus): EnquiryModeText[] {
  const soon = status === 'coming_soon';
  const text: Record<EnquiryMode, [string, string, string]> = {
    info: ['Register interest', 'Register my interest', 'Interest registered'],
    view: [
      soon ? 'Sales gallery' : 'Site visit',
      soon ? 'Book a sales-gallery visit' : 'Request a site visit',
      'Visit requested',
    ],
    plan: ['Payment plan', 'Send me the payment plan', 'Payment plan on its way'],
    bro: ['Brochure', 'Send me the brochure', 'Brochure on its way'],
    launch: ['Launch list', 'Join the launch list', 'You are on the launch list'],
    similar: ['Similar projects', 'Notify me of similar projects', 'We will keep you posted'],
    resale: ['Resale', 'Ask about resale units', 'Resale enquiry received'],
  };
  const keys: EnquiryMode[] = soon
    ? ['launch', 'bro', 'view']
    : status === 'sold_out'
      ? ['similar', 'resale']
      : ['info', 'view', 'plan', 'bro'];
  return keys.map((mode) => {
    const [label, cta, done] = text[mode];
    return { mode, label, cta, done, form: FORM_OF[mode] };
  });
}

/** The panel's mode when the page opens (`defMode`): launch list, similar projects, or register interest. */
export const defaultMode = (status: ProjectStatus): EnquiryMode =>
  status === 'coming_soon' ? 'launch' : status === 'sold_out' ? 'similar' : 'info';

/** "Enquire about this unit" (`askUnit`) and "Send me this payment plan" (`askPlan`). */
export const unitEnquiryMode = (status: ProjectStatus): EnquiryMode =>
  status === 'coming_soon' ? 'launch' : status === 'sold_out' ? 'resale' : 'info';
export const planEnquiryMode = (status: ProjectStatus): EnquiryMode => (status === 'coming_soon' ? 'launch' : 'plan');

export function enquiryHeading(p: Pick<ProjectSummary, 'status' | 'name'>): { title: string; sub: string } {
  if (p.status === 'coming_soon') {
    return { title: `Be first in line for ${p.name}`, sub: 'Early-bird prices and first choice of floors.' };
  }
  if (p.status === 'sold_out') {
    return { title: `${p.name} is sold out`, sub: 'We will tell you when a similar project launches.' };
  }
  return { title: `Interested in ${p.name}?`, sub: 'An advisor replies on WhatsApp within the hour.' };
}

/** The confirmation's line before "Reference …" (`eDoneText`). */
export const enquiryDoneText = (mode: EnquiryMode, day: string): string =>
  mode === 'view' ? `We will confirm ${day} on WhatsApp.` : 'Your advisor will contact you on WhatsApp shortly.';

export const statusText = (status: ProjectStatus): [string, string] => PROJECT_STATUS_TEXT[status];
