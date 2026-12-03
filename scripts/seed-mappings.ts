// Explicit mappings the seed needs because the sample JSON does not state them (docs/plan.md §4 "Seeding").
// Everything here is SAMPLE data taken from the designs; nothing describes real Galaxy Star records.
import type {
  LeadChannel,
  LeadSource,
  LeadStage,
  Role,
  RoutingAction,
  RoutingCondition,
  UnitStatus,
  VISIT_STATUSES,
  VISIT_TYPES,
} from '../src/server/db/schema/index.ts';
import type { CaptureFormKey } from '../src/lib/capture-forms.ts';

/** Staff from CrmReports.dc.html (`users`). Created WITHOUT passwords: nobody can sign in as them. */
export const STAFF: { key: string; name: string; email: string; role: Role }[] = [
  { key: 'admin', name: 'System Admin', email: 'admin@galaxystar.et', role: 'super_admin' },
  { key: 'selam', name: 'Selam Tesfaye', email: 'selam@galaxystar.et', role: 'sales_manager' },
  { key: 'dawit', name: 'Dawit Mengistu', email: 'dawit@galaxystar.et', role: 'sales_agent' },
  { key: 'hana', name: 'Hana Girma', email: 'hana@galaxystar.et', role: 'sales_agent' },
  { key: 'yonas', name: 'Yonas Kebede', email: 'yonas@galaxystar.et', role: 'sales_agent' },
  { key: 'liya', name: 'Liya Abebe', email: 'liya@galaxystar.et', role: 'sales_agent' },
  { key: 'mekdes', name: 'Mekdes Wolde', email: 'mekdes@galaxystar.et', role: 'marketing' },
  { key: 'rahel', name: 'Rahel Assefa', email: 'rahel@galaxystar.et', role: 'content_editor' },
];

/** Short names used in the lead and inventory samples ("Hana G.") → staff key. */
export const STAFF_BY_SHORT_NAME: Record<string, string> = {
  'Selam T.': 'selam',
  'Dawit M.': 'dawit',
  'Hana G.': 'hana',
  'Yonas K.': 'yonas',
  'Liya A.': 'liya',
};

/**
 * Teams named in the samples (lead owners and suggestions, plan §4). Membership is an assumption for sample data,
 * taken from the suggestions in data/leads.sample.json ("Hana G. · Bole Sky team", "Yonas K. · Sarbet team").
 */
export const TEAMS = [
  { id: 'bole-sky', name: 'Bole Sky team', kind: 'project_sales', members: ['hana'], projects: ['bole'] },
  { id: 'sarbet', name: 'Sarbet team', kind: 'project_sales', members: ['yonas'], projects: ['sarbet'] },
  { id: 'diaspora-desk', name: 'Diaspora desk', kind: 'diaspora', members: ['selam'], projects: [] },
  { id: 'marketing-nurture', name: 'Marketing nurture', kind: 'nurture', members: ['mekdes'], projects: [] },
  { id: 'communications', name: 'Communications', kind: 'communications', members: ['mekdes'], projects: [] },
  { id: 'hr', name: 'HR', kind: 'hr', members: [], projects: [] },
] as const;

/** Lead owners that are desks rather than people. */
export const TEAM_BY_OWNER: Record<string, string> = {
  'Marketing nurture': 'marketing-nurture',
  'Diaspora desk': 'diaspora-desk',
};

/** Sample lead `status` → Req §5.2 stage. "nurture" is a team, not a stage (plan §4 deviation 3). */
export const STAGE_BY_STATUS: Record<string, LeadStage> = {
  new: 'new',
  contacted: 'contacted',
  qualified: 'qualified',
  nurture: 'new',
};

/** Sample `form` labels → capture form registry keys (src/lib/capture-forms.ts). */
export const FORM_BY_LABEL: Record<string, CaptureFormKey> = {
  'Request info': 'request_info',
  'Join the launch list': 'launch_list',
  'Request a site visit': 'site_visit',
  'Book a meeting': 'meeting',
  'Register interest': 'register_interest',
  'Tell us your brief': 'brief',
  'Brochure download': 'brochure',
  'Send me this payment plan': 'payment_plan',
  'Save search': 'save_search',
  'Join the waitlist': 'waitlist',
  'Monthly brief': 'monthly_brief',
  'Book a consultation': 'diaspora_consultation',
};

/**
 * The three routing rules of the Leads inbox (HANDOFF §9 "Routing rules shown in the Leads inbox"; CrmLeads RULES),
 * evaluated in `sort` order by src/server/leads/routing.ts. Team IDs are the TEAMS above. Names and descriptions are
 * the design's own copy (CrmLeads `RULES`); the inbox's other two switches (first response target, acknowledgement)
 * are settings (`sla`, `leads.ack`), not routing rules.
 */
export const ROUTING_RULES: {
  sort: number;
  name: string;
  description: string;
  condition: RoutingCondition;
  action: RoutingAction;
}[] = [
  {
    sort: 0,
    name: 'Diaspora leads go to the diaspora desk',
    description: 'Phone country code outside Ethiopia, or the Diaspora page',
    // Phone outside Ethiopia, the Diaspora page or its consultation form, or About → Book a meeting with the diaspora
    // topic ("Buying from abroad").
    condition: {
      phoneOutside: '+251',
      page: '/diaspora',
      forms: ['diaspora_consultation'],
      topics: ['from_abroad'],
      match: 'any',
      // Nurture forms stay with nurture even from abroad: the design's sample lead GS-000132 (launch list, Toronto)
      // is owned by Marketing nurture, while GS-000126 (payment plan, Dubai) goes to the Diaspora desk.
      exceptForms: ['monthly_brief', 'save_search', 'price_alert', 'launch_list'] satisfies CaptureFormKey[],
    },
    action: { mode: 'fixed', teamId: 'diaspora-desk' },
  },
  {
    sort: 1,
    name: 'Project leads round-robin within each project team',
    description: 'Bole Sky, Sarbet, Plaza, villas and townhouses teams',
    condition: {
      forms: [
        'request_info',
        'book_viewing',
        'site_visit',
        'brochure',
        'payment_plan',
        'plan_to_whatsapp',
        'waitlist',
        'register_interest',
      ] satisfies CaptureFormKey[],
      // HANDOFF §9 Projects row: only selling projects go to the project team; coming-soon and sold-out projects fall
      // through to the default routing (nurture).
      projectStatuses: ['under_construction', 'ready_to_move'],
    },
    action: { mode: 'round_robin', teamFromProject: true },
  },
  {
    sort: 2,
    name: 'Newsletter, saved searches and launch lists go to nurture',
    description: 'Automated emails and WhatsApp; no call unless they reply',
    condition: { forms: ['monthly_brief', 'save_search', 'price_alert', 'launch_list'] satisfies CaptureFormKey[] },
    action: { mode: 'nurture', teamId: 'marketing-nurture' },
  },
];

/**
 * The campaign registry: CrmLeadGen.dc.html's sample campaigns (`camps0`: name, utm, channel text, status). The
 * platform, channel and project are read from the design's channel text and campaign names; spend stays empty (the
 * design shows "ETB [—]").
 */
export const CAMPAIGNS: {
  name: string;
  utmCampaign: string;
  channelLabel: string;
  platform: LeadSource;
  channel: LeadChannel;
  projectId: string | null;
  status: 'live' | 'paused';
}[] = [
  {
    name: 'Sky Living',
    utmCampaign: 'sky_living_q4',
    channelLabel: 'Instagram · Facebook Lead Ads',
    platform: 'instagram',
    channel: 'lead_ads',
    projectId: 'bole',
    status: 'live',
  },
  {
    name: 'Diaspora Q4',
    utmCampaign: 'diaspora_q4',
    channelLabel: 'Facebook · Lead Ad',
    platform: 'facebook',
    channel: 'lead_ads',
    projectId: null,
    status: 'live',
  },
  {
    name: 'Sarbet off-plan',
    utmCampaign: 'sarbet_offplan',
    channelLabel: 'TikTok · video',
    platform: 'tiktok',
    channel: 'paid_social',
    projectId: 'sarbet',
    status: 'live',
  },
  {
    name: 'Office space',
    utmCampaign: 'office_kazanchis',
    channelLabel: 'Google · Search',
    platform: 'google',
    channel: 'paid_search',
    projectId: 'kaz',
    status: 'live',
  },
  {
    name: 'Open house · Nov',
    utmCampaign: 'open_house_nov',
    channelLabel: 'Website · WhatsApp',
    platform: 'whatsapp',
    channel: 'messaging',
    projectId: null,
    status: 'live',
  },
  {
    name: 'Referral programme',
    utmCampaign: 'referral',
    channelLabel: 'Existing customers',
    platform: 'referral',
    channel: 'referral',
    projectId: null,
    status: 'paused',
  },
];

/**
 * SAMPLE tracked links, one per placement (docs/lead-attribution.md §4), for the campaigns above: `/go/<code>`
 * redirects to `destination` (an English route) with the UTM tags. Sources and mediums come from the builder's
 * vocabulary (src/lib/attribution/vocabulary.ts). Placeholders in brackets stay until the client names real places.
 */
export const TRACKED_LINKS: {
  code: string;
  campaign: string;
  placement: string;
  destination: string;
  source: string;
  medium: string;
  content: string;
}[] = [
  {
    code: 'tiktok-bio',
    campaign: 'sarbet_offplan',
    placement: 'TikTok bio',
    destination: '/projects/sarbet-heights',
    source: 'tiktok',
    medium: 'bio_link',
    content: 'tiktok_bio',
  },
  {
    code: 'ig-bio',
    campaign: 'sky_living_q4',
    placement: 'Instagram bio',
    destination: '/projects/bole-sky-residences',
    source: 'instagram',
    medium: 'bio_link',
    content: 'instagram_bio',
  },
  {
    code: 'fb-diaspora',
    campaign: 'diaspora_q4',
    placement: 'Facebook post',
    destination: '/diaspora',
    source: 'facebook',
    medium: 'organic_social',
    content: 'facebook_post',
  },
  {
    code: 'li-office',
    campaign: 'office_kazanchis',
    placement: 'LinkedIn post',
    destination: '/projects/kazanchis-business-tower',
    source: 'linkedin',
    medium: 'organic_social',
    content: 'linkedin_post',
  },
  {
    code: 'tg-open-house',
    campaign: 'open_house_nov',
    placement: 'Telegram channel post',
    destination: '/',
    source: 'telegram',
    medium: 'organic_social',
    content: 'telegram_post',
  },
  {
    code: 'wa-open-house',
    campaign: 'open_house_nov',
    placement: 'WhatsApp status',
    destination: '/',
    source: 'whatsapp',
    medium: 'organic_social',
    content: 'whatsapp_status',
  },
  {
    code: 'billboard-bole',
    campaign: 'sky_living_q4',
    placement: 'Billboard · [location]',
    destination: '/projects/bole-sky-residences',
    source: 'print_outdoor',
    medium: 'qr',
    content: 'billboard',
  },
  {
    code: 'brochure-sarbet',
    campaign: 'sarbet_offplan',
    placement: 'Brochure QR',
    destination: '/projects/sarbet-heights',
    source: 'print_outdoor',
    medium: 'qr',
    content: 'brochure',
  },
  {
    code: 'agent-referral',
    campaign: 'referral',
    placement: 'Agent link · [Full name]',
    destination: '/properties',
    source: 'partner',
    medium: 'referral',
    content: 'agent',
  },
];

/** Unit-type label prefix for generated unit codes (CrmInventory's own codes are used where it has them). */
export const UNIT_CODE_PREFIX = (label: string): string =>
  label
    .replace(/\b(\d) bed\b/i, '$1B')
    .replace(/[^A-Za-z0-9]+/g, '')
    .toUpperCase()
    .slice(0, 8);

type Reservation = {
  lead: { id: string; name: string };
  agent: string;
  /** "Expires in N days" in the design, kept relative to the time of seeding. */
  expiresInDays: number;
  /** Length of the design's date range ("28 Oct → 4 Nov" = 7 days). */
  lengthDays: number;
  listingId?: string;
};

/** The units CrmInventory.dc.html shows, with its codes, sizes, prices and reservations. */
export const INVENTORY_UNITS: {
  code: string;
  project: string;
  unitType: string;
  sizeM2: number;
  priceEtbMillions: number;
  status: UnitStatus;
  /** The building within the project, where the designs name it. */
  building?: string;
  reservation?: Reservation;
}[] = [
  { code: 'B-1203', project: 'bole', unitType: '3 bed', sizeM2: 168, priceEtbMillions: 21.4, status: 'sold' },
  // GS-P-0142's unit: "Tower B" (Property.dc.html's kicker "Bole · Apartment · Tower B"; listings.json: "floor 12 of
  // Tower B").
  {
    code: 'B-1204',
    project: 'bole',
    unitType: '3 bed',
    sizeM2: 168,
    priceEtbMillions: 21.4,
    status: 'available',
    building: 'Tower B',
  },
  { code: 'B-0807', project: 'bole', unitType: '2 bed', sizeM2: 128, priceEtbMillions: 16.2, status: 'available' },
  {
    code: 'D-1516',
    project: 'bole',
    unitType: '4 bed duplex',
    sizeM2: 236,
    priceEtbMillions: 31.8,
    status: 'reserved',
    reservation: {
      lead: { id: 'GS-000117', name: 'Bethlehem Assefa' },
      agent: 'hana',
      expiresInDays: 3,
      lengthDays: 7,
      listingId: 'GS-P-0150',
    },
  },
  { code: 'PH-1801', project: 'bole', unitType: 'Penthouse', sizeM2: 296, priceEtbMillions: 58.5, status: 'available' },
  { code: 'B-0804', project: 'sarbet', unitType: '2 bed', sizeM2: 112, priceEtbMillions: 12.9, status: 'available' },
  {
    code: 'B-0805',
    project: 'sarbet',
    unitType: '2 bed',
    sizeM2: 112,
    priceEtbMillions: 12.9,
    status: 'reserved',
    reservation: { lead: { id: 'GS-000112', name: 'Mikias Fikre' }, agent: 'dawit', expiresInDays: 8, lengthDays: 14 },
  },
  {
    code: 'V-07',
    project: 'cmcvilla',
    unitType: '4 bed villa',
    sizeM2: 320,
    priceEtbMillions: 48,
    status: 'reserved',
    reservation: {
      lead: { id: 'GS-000101', name: 'Yohannes Bekele' },
      agent: 'hana',
      expiresInDays: 5,
      lengthDays: 7,
      listingId: 'GS-P-0301',
    },
  },
  { code: 'T-12', project: 'kaz', unitType: 'Office floor', sizeM2: 410, priceEtbMillions: 65, status: 'available' },
  { code: 'A-0304', project: 'ayat', unitType: '3 bed', sizeM2: 145, priceEtbMillions: 14.6, status: 'sold' },
];

/**
 * Listing → project and unit type. `projectKey` in listings.json is not a project id: `villa` covers CMC Garden Villas
 * and Lebu, `town` covers CMC and Ayat Townhomes, and `retail` / "Bole Sky Penthouse" belong to `bole` (plan §4).
 * `code` attaches the listing to a CrmInventory unit where the two clearly describe the same home.
 */
export const LISTING_UNITS: Record<string, { project: string; unitType: string; code?: string }> = {
  'GS-P-0142': { project: 'bole', unitType: '3 bed', code: 'B-1204' },
  'GS-P-0143': { project: 'bole', unitType: '2 bed', code: 'B-0807' },
  'GS-P-0150': { project: 'bole', unitType: '4 bed duplex', code: 'D-1516' },
  'GS-P-0151': { project: 'bole', unitType: 'Penthouse', code: 'PH-1801' },
  'GS-P-0207': { project: 'sarbet', unitType: '2 bed', code: 'B-0804' },
  'GS-P-0208': { project: 'sarbet', unitType: '1 bed' },
  'GS-P-0209': { project: 'sarbet', unitType: 'Studio' },
  'GS-P-0301': { project: 'cmcvilla', unitType: '4 bed villa', code: 'V-07' },
  'GS-P-0302': { project: 'cmcvilla', unitType: '5 bed villa' },
  'GS-P-0310': { project: 'cmctown', unitType: '3 bed townhouse' },
  'GS-P-0311': { project: 'ayattown', unitType: '4 bed townhouse' },
  'GS-P-0401': { project: 'ayat', unitType: '3 bed', code: 'A-0304' },
  'GS-P-0402': { project: 'ayat', unitType: '2 bed' },
  'GS-P-0501': { project: 'kaz', unitType: 'Office floor', code: 'T-12' },
  'GS-P-0502': { project: 'kaz', unitType: 'Office suite' },
  'GS-P-0601': { project: 'bole', unitType: 'Retail shop' },
  'GS-P-0701': { project: 'lebu', unitType: '5 bed villa' },
  'GS-P-0801': { project: 'oldair', unitType: '3 bed' },
};

/** Floor-plan names (data/floor-plans.json has ids and rooms only). */
export const FLOOR_PLAN_NAMES: Record<string, string> = {
  studio: 'Studio',
  b1: '1 bed',
  b2: '2 bed',
  b3: '3 bed',
  b4: '4 bed duplex',
  ph: 'Penthouse',
  vg: 'Villa · ground floor',
  vf: 'Villa · first floor',
  tg: 'Townhouse · ground floor',
  tf: 'Townhouse · first floor',
  off: 'Office floor',
  osuite: 'Office suite',
  ret: 'Retail shop',
};

/** Projects in the menu's "Featured" column (data/navigation.json → projs|p-…). */
export const MENU_FEATURED_PROJECTS = ['sarbet', 'plaza', 'lebu'];

/** The six website pages (navigation.json `pageKeys`). */
export const PAGE_KEYS = ['home', 'properties', 'projects', 'diaspora', 'insights', 'about'] as const;

/**
 * What the menu markup in Main.dc.html has and data/navigation.json lacks (the same in all 7 website designs):
 * - `am`: the Amharic label (Main's `div.nav.am` and drawer `mlinks`)
 * - `drawer`: the phone drawer's English label where it differs from the menu ("About us")
 * - `card`: the photo card's destination (`data-go` on `a.mf`), call-to-action line and image object-position
 * - `icons`: link label → icon key (MENU_ICONS in src/components/site/chrome/menu-icon.tsx, the design's SVG paths)
 * - `sub`: link captions where the design's copy differs from navigation.json (the design is the source of truth)
 * tests/unit/menu-design.test.ts checks all of it against the design file.
 */
export const MENU_DESIGN: Record<
  string,
  {
    am: string;
    drawer?: string;
    card?: { to: string; cta: string; objectPosition: string };
    icons?: Record<string, string>;
    sub?: Record<string, string>;
  }
> = {
  Properties: {
    am: 'ንብረቶች',
    card: { to: 'props|all', cta: 'Filters, map and side-by-side compare →', objectPosition: 'center' },
    icons: {
      Apartments: 'building',
      Villas: 'house',
      Townhouses: 'townhouse',
      Penthouses: 'penthouse',
      'Offices & retail': 'office',
      Bole: 'pin',
      CMC: 'pin',
      Ayat: 'pin',
      Sarbet: 'pin',
      'Virtual walk-through': 'play',
    },
  },
  Projects: {
    am: 'ፕሮጀክቶች',
    card: { to: 'projs|p-summit', cta: 'Early-bird prices for the launch list →', objectPosition: 'center' },
    icons: {
      'Under construction': 'crane',
      'Ready to move': 'key',
      'Coming soon': 'sparkle',
      'Sold out': 'check',
      'Sarbet Heights': 'building',
      'Galaxy Plaza Megenagna': 'office',
      'Lebu Hillside Villas': 'house',
      'Delivery record': 'trophy',
    },
    sub: { 'Sarbet Heights': 'From ETB 5.9M · handover Q3 2027' },
  },
  'Diaspora & Investment': { am: 'ዳያስፖራ እና ኢንቨስትመንት' },
  Insights: {
    am: 'ግንዛቤዎች',
    card: { to: 'ins|r-a01', cta: 'Read the latest report →', objectPosition: 'center 30%' },
    icons: {
      'Market reports': 'chart',
      'Buyer guides': 'book',
      Diaspora: 'globe',
      'Project news': 'news',
      'Press releases': 'megaphone',
      'Media kit': 'kit',
      'Monthly brief': 'mail',
    },
  },
  About: {
    am: 'ስለ እኛ',
    drawer: 'About us',
    card: { to: 'projs|record', cta: 'See the delivery record →', objectPosition: 'center' },
    icons: {
      'About Galaxy Star': 'info',
      'Our story': 'clock',
      Leadership: 'team',
      'How we build': 'tools',
      Careers: 'briefcase',
      'Contact & sales gallery': 'phone',
      'Book a meeting': 'calendar',
    },
  },
  Contact: { am: 'ያግኙን' },
};

/**
 * Home's "Available now" gallery: the six homes of Main.dc.html (`homes` in renderVals), in its order. The seed
 * features exactly these on Home (`featured_on_home`, `home_sort`); data/listings.json's `crm.featuredOnHome` follows
 * CrmListings instead (0142, 0151, 0207, 0302), and the Home design is the source of truth for the Home page.
 */
export const HOME_FEATURED = ['GS-P-0142', 'GS-P-0301', 'GS-P-0207', 'GS-P-0501', 'GS-P-0401', 'GS-P-0151'];

/**
 * Listings published on the website although data/listings.json has `crm.published: false`. GS-P-0401 (sold) is shown
 * by both website designs: Main.dc.html's "Available now" (a Sold card, "Notify me about similar homes") and
 * Properties.dc.html under "Including sold". (CrmListings derives `pub` from the status, `st !== 'sd'`.)
 */
export const PUBLISHED_OVERRIDES = ['GS-P-0401'];

/**
 * Alt text of the sample photos (media.alt), from the website designs' own <img> alt attributes: Main.dc.html where
 * it shows the photo, otherwise Diaspora.dc.html. Photos the designs only show decoratively (alt="") have none.
 */
export const MEDIA_ALT: Record<string, string> = {
  'gs-hero.jpg': 'Luxury residence with a lit pool terrace at blue hour',
  'gs-arrive.jpg': 'Lit residence and landscaped lawn at dusk',
  'gs-enter.jpg': 'Double-height living room with tall windows',
  'gs-gather.jpg': 'Bright white kitchen with island seating',
  'gs-rest.jpg': 'Calm bedroom with soft lighting',
  'gs-keys.jpg': 'House model with keys on a table',
  'gs-band.jpg': 'Furnished living room with fireplace and large windows',
  'gs-tower.jpg': 'Residential tower with balconies',
  'gs-villa-pool.jpg': 'Modern white villa with a pool',
  'gs-facade.jpg': 'Contemporary apartment building façade',
  'gs-glass.jpg': 'Glass commercial building',
  'gs-living-blue.jpg': 'Family living room',
  'gs-lounge.jpg': 'Penthouse lounge',
  'gs-docs.jpg': 'Reviewing documents and plans on a laptop',
  'gs-advisors.jpg': 'Advisors reviewing options with a client',
  'gs-house-dusk.jpg': 'Family home lit at dusk',
  'gs-white-house.jpg': 'White family home',
  'gs-bath.jpg': 'Bathroom with double basins and a wall-wide mirror',
  'gs-living-bright.jpg': 'Bright living room with a blue sofa and a parquet floor',
};

/**
 * Home's page sections (page_sections, page `home`): the photos of its static sections and the curated collections,
 * as Main.dc.html shows them. Images are sample file names (→ media ids); copy stays in the page's markup.
 * `real/<file>`: the owner's real media instead of the sample (docs/real-media.md, data/media/real): the hero's
 * cinematic photo and thumbnail, and the walk-through's first scene ("Arrive"); the other slots keep the samples.
 * - hero: the cinematic photo, and the inset and thumbnail photos of its decorative scene
 * - walk: the four walk-through scenes (arrive, enter, gather, rest), the "Walk it for real" backdrop, and the
 *   listing its "Take the 360° tour" button opens (Bole Sky Residences, the home the walk-through shows)
 * - band: the photo band, and the listing "Explore a property" opens
 * - delivered: the three delivered projects, in the design's order
 * - contact: the advisors photo
 */
export const HOME_SECTIONS = [
  {
    key: 'hero',
    kind: 'manual',
    content: {
      image: 'real/towers-sunset.webp',
      inset: 'gs-living-bright.jpg',
      thumb: 'real/towers-aerial-night.webp',
    },
  },
  {
    key: 'walk',
    kind: 'manual',
    content: {
      scenes: ['real/towers-kit-curved-podium.webp', 'gs-enter.jpg', 'gs-gather.jpg', 'gs-rest.jpg'],
      backdrop: 'gs-keys.jpg',
      listingId: 'GS-P-0142',
    },
  },
  { key: 'band', kind: 'manual', content: { image: 'gs-band.jpg', listingId: 'GS-P-0142' } },
  { key: 'delivered', kind: 'collection', content: { projectIds: ['ayattown', 'cmcvilla', 'bole'] } },
  { key: 'contact', kind: 'manual', content: { image: 'gs-advisors.jpg' } },
] as const;

/**
 * Properties' page sections (page_sections, page `properties`): the search hero's photo, as Properties.dc.html shows
 * it (`.srch-hero .bgimg`). Copy stays in the page's markup.
 */
export const PROPERTIES_SECTIONS = [{ key: 'hero', kind: 'manual', content: { image: 'gs-arrive.jpg' } }] as const;

/**
 * Projects' page sections (page_sections, page `projects`): the hero's photo, as Projects.dc.html shows it
 * (`.srch-hero .bgimg`). Copy stays in the page's markup; the figures, tabs, spotlight, cards and delivery record come
 * from the projects.
 */
export const PROJECTS_SECTIONS = [{ key: 'hero', kind: 'manual', content: { image: 'gs-glass.jpg' } }] as const;

/**
 * Diaspora's page sections (page_sections, page `diaspora`), from Diaspora.dc.html. Headings and the page's fixed UI
 * copy stay in its markup; these are what the Diaspora desk would edit in the CRM (text as L10n, English until the
 * client supplies Amharic). `imageAlt` is the design's alt where it differs from the photo's media.alt.
 * - hero: the photo
 * - journey: the six steps of "The buying journey" (renderVals() `steps`: title, what happens, "You receive")
 * - book: the consultation booker (src/lib/site/diaspora-booking.ts):
 *   - the advisors photo
 *   - "Where are you?": the design's cities and zone labels (`zones`), each with its IANA zone and country, for the
 *     lead. The design's fixed hour offsets (Washington DC −8 … Dubai +1) are those zones' offsets from Addis Ababa
 *     in November; production computes each day's offset, so summer time is right too.
 *   - the desk's call slots in Addis Ababa time (`addis`)
 *   - the days it takes calls: the design's `dayList` ("Mon 2 Nov", "Tue 3 Nov", "Wed 4 Nov", "Thu 5 Nov",
 *     "Sat 7 Nov") is the next five days from Monday 2 Nov 2026 without Friday and Sunday, so the call days are Monday
 *     to Thursday and Saturday, five shown (today while one of its slots is still ahead)
 * - handover: the keys band's photo
 * - paths: the three investment paths (photo, title, text, link label, link). The design links each to the whole
 *   Properties page (the canvas had no query strings); they open the filter their label names, as the chrome does
 *   (docs/qa/chrome/README.md): ready to move, off-plan, commercial (offices and retail, Home's "Commercial" tab).
 * - faq: where "Read the full diaspora checklist →" leads: the checklist article (d01, "Buying from abroad: the
 *   diaspora checklist, step by step"); the design pointed at Home's Insights section, the only place the canvas
 *   could reach. The questions are the `faqs` collection (DIASPORA_FAQS).
 * Destination codes (`ins|r-d01`) become routes in the seed, like the menu's.
 */
export const DIASPORA_SECTIONS = [
  { key: 'hero', kind: 'manual', content: { image: 'gs-house-dusk.jpg' } },
  {
    key: 'journey',
    kind: 'manual',
    content: {
      steps: [
        {
          title: { en: 'Discover & shortlist' },
          text: {
            en:
              'Browse verified listings with live availability. Ask for a recorded video walkthrough of any unit and ' +
              'we send it to your WhatsApp.',
          },
          receive: [
            { en: 'Shortlist with live status' },
            { en: 'Video walkthroughs' },
            { en: 'Brochures & floor plans' },
          ],
        },
        {
          title: { en: 'Virtual consultation' },
          text: {
            en:
              'Meet your diaspora advisor on video at a time that suits your time zone. Agree budget, timeline and the ' +
              'homes worth seeing live.',
          },
          receive: [{ en: 'Named advisor' }, { en: 'Indicative payment plan' }, { en: 'Document checklist for you' }],
        },
        {
          title: { en: 'Live video site visit' },
          text: {
            en:
              'Your advisor walks the unit, building and neighbourhood with you on a live call — or meets your ' +
              'representative on site.',
          },
          receive: [{ en: 'Live tour' }, { en: 'Recorded copy' }, { en: 'Site visit notes' }],
        },
        {
          title: { en: 'Reserve' },
          text: {
            en:
              'Reserve the unit against your name. The reservation date, expiry and deposit terms are confirmed in ' +
              'writing, and the unit shows as Reserved on the website.',
          },
          receive: [{ en: 'Written reservation' }, { en: 'Expiry date' }, { en: 'Unit removed from sale' }],
        },
        {
          title: { en: 'Verification & contract' },
          text: {
            en:
              'We share title deed, permit and encumbrance checks, then the sale contract and payment schedule. Sign ' +
              'in person, or through a representative with power of attorney.',
          },
          receive: [{ en: 'Verification summary' }, { en: 'Draft contract' }, { en: 'Payment schedule' }],
        },
        {
          title: { en: 'Payment & handover' },
          text: {
            en:
              'Pay by bank transfer on the agreed schedule. At handover, keys, documents and registration are ' +
              'completed with you or your representative.',
          },
          receive: [{ en: 'Payment receipts' }, { en: 'Keys & documents' }, { en: 'Registration on record' }],
        },
      ],
    },
  },
  {
    key: 'book',
    kind: 'form',
    content: {
      image: 'gs-advisors.jpg',
      imageAlt: { en: 'Diaspora advisors preparing a client consultation' },
      zones: [
        { city: 'Washington DC', label: 'Eastern Time', timeZone: 'America/New_York', country: 'United States' },
        { city: 'Toronto', label: 'Eastern Time', timeZone: 'America/Toronto', country: 'Canada' },
        { city: 'London', label: 'GMT', timeZone: 'Europe/London', country: 'United Kingdom' },
        { city: 'Frankfurt', label: 'CET', timeZone: 'Europe/Berlin', country: 'Germany' },
        { city: 'Stockholm', label: 'CET', timeZone: 'Europe/Stockholm', country: 'Sweden' },
        { city: 'Dubai', label: 'GST', timeZone: 'Asia/Dubai', country: 'United Arab Emirates' },
        { city: 'Addis Ababa', label: 'EAT', timeZone: 'Africa/Addis_Ababa', country: 'Ethiopia' },
      ],
      slots: ['09:00', '11:00', '14:00', '16:00', '18:00', '20:00'],
      callDays: ['mon', 'tue', 'wed', 'thu', 'sat'],
      daysShown: 5,
    },
  },
  {
    key: 'handover',
    kind: 'manual',
    content: { image: 'gs-keys.jpg', imageAlt: { en: 'House model with a set of keys' } },
  },
  {
    key: 'paths',
    kind: 'manual',
    content: {
      items: [
        {
          image: 'gs-white-house.jpg',
          title: { en: 'A home for family' },
          text: {
            en: 'Ready-to-move apartments and villas for parents or relatives, with handover to your representative.',
          },
          cta: { en: 'See ready homes →' },
          href: '/properties?completion=ready',
        },
        {
          image: 'gs-tower.jpg',
          imageAlt: { en: 'Apartment tower' },
          objectPosition: 'center 30%',
          title: { en: 'Rental investment' },
          text: {
            en: 'Off-plan entry with a payment plan, in areas close to business districts and international schools.',
          },
          cta: { en: 'See off-plan units →' },
          href: '/properties?completion=off-plan',
        },
        {
          image: 'gs-glass.jpg',
          title: { en: 'Commercial space' },
          text: { en: 'Office floors and retail units in Kazanchis and Bole, to buy or lease.' },
          cta: { en: 'See commercial →' },
          href: '/properties?purpose=commercial',
        },
      ],
    },
  },
  { key: 'faq', kind: 'collection', content: { checklistHref: 'ins|r-d01' } },
] as const;

/** Diaspora's FAQ (`faqs`, page `diaspora`): the design's `faqs`, in its order. */
export const DIASPORA_FAQS: [question: string, answer: string][] = [
  [
    'Can I buy if I hold foreign citizenship?',
    'Many buyers of Ethiopian origin who hold foreign citizenship purchase residential property using the Ethiopian ' +
      'Origin ID. Your situation is confirmed with our documentation team before you reserve, so you know what ' +
      'applies to you.',
  ],
  [
    'How do I pay from abroad?',
    'Payments are made by bank transfer according to the schedule in your contract. Every payment is acknowledged in ' +
      'writing and recorded against your file.',
  ],
  [
    'Can someone sign on my behalf?',
    'Yes — a family member or lawyer can act for you with a valid power of attorney. We explain what the document ' +
      'should cover during your consultation.',
  ],
  [
    'How do I know the title is genuine?',
    'We complete title deed, permit and encumbrance checks before a unit is listed, and share the verification ' +
      'summary with you before you pay.',
  ],
  [
    'What if I cannot visit before handover?',
    'Everything up to handover can be done remotely: live video tours, digital documents and a representative on ' +
      'site for the keys.',
  ],
];

/**
 * Insights' page sections (page_sections, page `insights`), from Insights.dc.html. Headings and the page's fixed UI
 * copy stay in its markup; the articles, the featured report and the press releases come from `articles`.
 * - hero: the search hero's photo (`.srch-hero .bgimg`)
 * - press: the press room's media contact ("[Name] · Communications", "[press@email-address]", "+251 [00 000 0000]"):
 *   placeholders kept on purpose until the client supplies them (HANDOFF §10). Press releases repeat it in their
 *   boilerplate (the article reader).
 *   `boilerplate`: the first sentence of the releases' "About Galaxy Star" paragraph (Insights.dc.html `boiler`), the
 *   company description Communications edits. The design's second sentence ("Since 2017 it has delivered eight
 *   projects and handed over 532 homes, every one on or before the contract date.") is not stored: the reader computes
 *   it from the projects, as the Projects list's hero figures, and the founding year (site_settings `about.figures`).
 */
export const INSIGHTS_SECTIONS = [
  { key: 'hero', kind: 'manual', content: { image: 'gs-docs.jpg' } },
  {
    key: 'press',
    kind: 'manual',
    content: {
      boilerplate: { en: 'Galaxy Star Real Estate develops residential and commercial projects across Addis Ababa.' },
      mediaContact: {
        name: '[Name]',
        role: { en: 'Communications' },
        email: '[press@email-address]',
        phone: '+251 [00 000 0000]',
      },
    },
  },
] as const;

/**
 * Article bylines (`articles.author`): data/articles.json has none; Insights.dc.html `author()` signs every article by
 * its category (press releases: Communications, project news: the Projects team, the rest: Research).
 */
export const ARTICLE_AUTHORS: Record<'market' | 'guides' | 'diaspora' | 'news' | 'press', string> = {
  market: 'Galaxy Star Research',
  guides: 'Galaxy Star Research',
  diaspora: 'Galaxy Star Research',
  news: 'Galaxy Star Projects team',
  press: 'Galaxy Star Communications',
};

/**
 * The featured report (`articles.featured`): Insights.dc.html features `A[0]`, the Q3 2026 market review (a01), above
 * the grid (also the Insights menu card's "Read the latest report").
 */
export const FEATURED_ARTICLES = ['a01'];

/**
 * About's page sections (page_sections, page `about`), from About.dc.html. Headings, the mission and vision and the
 * page's fixed UI copy stay in its markup; the company content CrmCompany edits (figures, timeline, values,
 * leadership, how we build) is in site_settings `about.*`, the open roles are `job_roles`.
 * - hero: the photo (`.srch-hero .bgimg`, decorative)
 * - story: the keys photo (the design's alt, "House keys on a table", differs from the photo's media.alt) and the
 *   figure on it ("100%" "of listed units title-verified before sale"): sample data, like the company figures
 * - visit: the days "Book a meeting" offers. The design's `DAYS` ("Mon 2 Nov" … "Sat 7 Nov") are the six days from
 *   Monday 2 Nov 2026 without Sunday: the sales gallery meets Monday to Saturday, six days shown from today (the
 *   opening hours are still a placeholder, so today is offered all day; the advisor confirms the time).
 */
export const ABOUT_SECTIONS = [
  { key: 'hero', kind: 'manual', content: { image: 'gs-advisors.jpg' } },
  {
    key: 'story',
    kind: 'manual',
    content: {
      image: 'gs-keys.jpg',
      imageAlt: { en: 'House keys on a table' },
      figure: { value: '100%', label: { en: 'of listed units title-verified before sale' } },
    },
  },
  {
    key: 'visit',
    kind: 'form',
    content: { meetingDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'], daysShown: 6 },
  },
] as const;

/**
 * The icons of About's four values (site_settings `about.values` `icon`, keys of ABOUT_VALUE_ICONS in
 * src/lib/site/about.ts): About.dc.html draws one SVG path per value; data/company.json has none.
 */
export const ABOUT_VALUE_ICONS: Record<string, string> = {
  'Verified first': 'shield-check',
  'Dates we keep': 'calendar-check',
  'Built to last': 'building',
  'Open books': 'ledger',
};

/**
 * data/company.json's timeline links are the canvas's page + hash ("/projects#p-atlas"): the design's `yr.go` turns
 * them into destination codes (`projs|p-atlas`), which the seed turns into routes ("/projects/bole-atlas-residences").
 */
export const COMPANY_LINK_PAGES: Record<string, string> = {
  '/': 'main',
  '/properties': 'props',
  '/projects': 'projs',
  '/diaspora': 'dia',
  '/insights': 'ins',
  '/about': 'about',
};

/** Every page's FAQ collection (`faqs`), by page key. */
export const PAGE_FAQS: Partial<Record<(typeof PAGE_KEYS)[number], [string, string][]>> = {
  diaspora: DIASPORA_FAQS,
};

/** Every page's sections, by page key. */
export const PAGE_SECTIONS: Record<
  (typeof PAGE_KEYS)[number],
  readonly { key: string; kind: 'manual' | 'auto' | 'collection' | 'form'; content: object }[]
> = {
  home: HOME_SECTIONS,
  properties: PROPERTIES_SECTIONS,
  projects: PROJECTS_SECTIONS,
  diaspora: DIASPORA_SECTIONS,
  insights: INSIGHTS_SECTIONS,
  about: ABOUT_SECTIONS,
};

/**
 * The property page (Property.dc.html) is one template, drawn for GS-P-0142 (Bole Sky Residences, 3 bed). What it shows
 * beyond data/*.json is seeded from it here, for that listing and its project; every other listing shows what its own
 * data has and leaves out the rest (docs/qa/property/README.md, "How the data reproduces the design").
 */
export const PROPERTY_PAGE = {
  listings: {
    'GS-P-0142': {
      // The design's Overview paragraph (longer than the cards' description in listings.json).
      overview:
        'A bright corner home on the upper floors of Tower B, with floor-to-ceiling glazing toward the city and a ' +
        'covered balcony. The building is complete and ready to move into, with verified title, backup power and a ' +
        'dedicated parking space.',
      // Key fact "Parking: 1 space" (listings.json's description: "one parking space").
      parking: '1 space',
      // The gallery's labels (`shots`), and the tower photo's framing in the main frame.
      photos: {
        'gs-tower.jpg': { caption: 'Tower exterior', objectPosition: 'center 38%' },
        'gs-enter.jpg': { caption: 'Living room' },
        'gs-gather.jpg': { caption: 'Kitchen' },
        'gs-rest.jpg': { caption: 'Master bedroom' },
        'gs-bath.jpg': { caption: 'Bathroom' },
      },
    },
  } as Record<
    string,
    {
      overview?: string;
      parking?: string;
      photos?: Record<string, { caption: string; objectPosition?: string }>;
    }
  >,
  projects: {
    bole: {
      // The Brochure option's title.
      brochureTitle: 'Bole Sky brochure · 2027',
      // Overview's amenity tiles, in the design's order (icons: AMENITY_ICONS in
      // src/components/site/property/amenity-icon.tsx).
      amenities: [
        { icon: 'shield', label: 'Security & CCTV' },
        { icon: 'bolt', label: 'Backup generator' },
        { icon: 'lift', label: '2 passenger lifts' },
        { icon: 'parking', label: 'Underground parking' },
        { icon: 'gym', label: "Residents' gym" },
        { icon: 'sun', label: 'Rooftop terrace' },
        { icon: 'drop', label: 'Water reserve tank' },
        { icon: 'person', label: "Children's play area" },
      ],
      // The address line ("Bole, near Edna Mall · Addis Ababa") and the Location map: pin and places in % of the map
      // box, drive times as the design prints them (Projects.dc.html's drive times for Bole Sky differ: sample data).
      location: {
        near: 'near Edna Mall',
        map: {
          description: 'Map showing the property in Bole near Edna Mall, Bole International Airport and Meskel Square',
          pin: { xPercent: 52.5, yPercent: 50 },
          places: [
            { name: 'Bole Intl. Airport', minutes: 10, xPercent: 74, yPercent: 18 },
            { name: 'Edna Mall', minutes: 5, xPercent: 58, yPercent: 70 },
            { name: 'Meskel Square', minutes: 15, xPercent: 8, yPercent: 64 },
            { name: 'International schools', minutes: null, xPercent: 22, yPercent: 14 },
          ],
        },
      },
    },
  } as Record<
    string,
    {
      brochureTitle?: string;
      amenities?: { icon: string; label: string }[];
      location?: {
        near?: string;
        map?: {
          description: string;
          pin: { xPercent: number; yPercent: number };
          places: { name: string; minutes: number | null; xPercent: number; yPercent: number }[];
        };
      };
    }
  >,
};

/**
 * The Projects page's launch spotlight (Projects.dc.html `.pj-feat`), for the coming-soon project it shows (Summit Park
 * Residences, `spotlight` from its status). projects.json has neither the launch date nor the spotlight's copy:
 * - `launchAt`: the countdown's target, `Date.UTC(2027, 0, 20)` in Projects.dc.html (`launchDays`); the menu's photo card
 *   says "Launching Jan 2027" and the cards "Launch Jan 2027"
 * - `pitch`, `imageAlt`, `earlyBirdPercent`: the spotlight's paragraph, photo alt and "−7% Early-bird" as the design
 *   writes them
 * The sign-ups before the CRM ("On the list") are projects.json `crm.launchListCount` (312), read by the seed itself.
 */
export const PROJECT_LAUNCHES: Record<
  string,
  { launchAt: string; pitch: string; imageAlt: string; earlyBirdPercent: number }
> = {
  summit: {
    launchAt: '2027-01-20T00:00:00Z',
    pitch:
      "160 homes around a two-acre private park with a residents' pool club. Launch-list members choose floors and " +
      'views first, pay early-bird prices and reserve with 10% down.',
    imageAlt: 'Summit Park Residences — pool club',
    earlyBirdPercent: 7,
  },
};

/**
 * The project page's Construction tab (Projects.dc.html `MS`): the line under each of the seven milestones, by the
 * milestone's label in projects.json (which has the labels, statuses and dates, not these lines).
 */
export const MILESTONE_DESCRIPTIONS: Record<string, string> = {
  'Land & title secured': 'Title deed registered to Galaxy Star',
  'Permits approved': 'Building permit and approved drawings',
  Foundations: 'Excavation, piling and basement',
  Structure: 'Frame and floor slabs',
  'Facade & roofing': 'Envelope, windows and waterproofing',
  'Finishes & services': 'Lifts, MEP, interiors and landscaping',
  Handover: 'Keys, title transfer and snag list',
};

/**
 * The site updates of a delivered project, which projects.json gives none: the three the project page's design shows
 * for it (Projects.dc.html `upd` when a project has none): the handover (its date and homes), the "Finishes & services"
 * milestone ("Final inspection…") and the "Facade & roofing" milestone, newest first, dated like those milestones
 * ("Jun 2025", "2025", "2024").
 */
export function deliveredSiteUpdates(
  handover: string,
  milestoneDates: string[],
  homes: number,
): { date: string; text: string }[] {
  return [
    { date: handover, text: `Keys handed over to ${homes} owners and title transfers completed.` },
    { date: milestoneDates[5]!, text: 'Final inspection passed and occupancy certificate issued.' },
    { date: milestoneDates[4]!, text: 'Facade, lifts and landscaping completed.' },
  ];
}

/**
 * A site update's date ("Oct 2026" or a year, "2025") → `published_on` (the first day of that month or year) and the
 * `date_label` the page shows for a year (NULL for a month: the page writes the month itself).
 */
export function siteUpdateDate(label: string): { publishedOn: string; dateLabel: string | null } {
  const year = /^\d{4}$/.exec(label.trim());
  if (year) return { publishedOn: `${year[0]}-01-01`, dateLabel: year[0] };
  const at = new Date(`1 ${label.trim()} UTC`);
  if (Number.isNaN(at.getTime())) throw new Error(`Unreadable site update date "${label}"`);
  return { publishedOn: at.toISOString().slice(0, 10), dateLabel: null };
}

/**
 * A listing's parking from its project's (projects.json `parking`), where that is a per-home allowance: "1 per home" →
 * "1 space", "2 per home" → "2 spaces", "Double garage" as it is. Building totals ("210 spaces") and shared allowances
 * ("1 per 2 homes") say nothing about one unit: NULL (the property page leaves the fact out).
 */
export function parkingOfProject(parking: string | null | undefined): string | null {
  if (!parking) return null;
  const perHome = /^(\d+) per home$/i.exec(parking.trim());
  if (perHome) return `${perHome[1]} ${perHome[1] === '1' ? 'space' : 'spaces'}`;
  return /garage/i.test(parking) ? parking.trim() : null;
}

/** A time in the sample, relative to the day of seeding in Addis Ababa: `day` 0 is today (the design's "1 Nov"). */
export type SampleTime = { day: number; time: string };

/**
 * The customer profile's SAMPLE lead (CrmLead.dc.html: Abel Girma, GS-000123), also named by CrmPipeline, CrmSchedule
 * (SV-2035, SV-2047), CrmInventory and CrmDashboard. The design's dates are kept relative to the day of seeding (its
 * "1 Nov" = today). Contact details are the sample's (+1 202 555 numbers and example.com are reserved for fiction).
 * The visits are recorded as the website would have: three sessions, seven pages, the payment plan calculator.
 */
export const LEAD_PROFILE = {
  id: 'GS-000123',
  name: 'Abel Girma',
  phone: '+1 202 555 7741',
  phoneE164: '+12025557741',
  email: 'abel.girma@example.com',
  country: 'USA',
  location: 'Washington DC, USA',
  timeZone: 'America/New_York',
  language: 'en' as const,
  contactPrefs: { prefers: 'WhatsApp, evenings ET', languages: ['en', 'am'], whatsappVerified: true },
  purpose: 'investment' as const,
  budgetMinEtb: 50_000_000,
  budgetMaxEtb: 60_000_000,
  priority: 'high' as const,
  stage: 'negotiation' as const,
  owner: 'yonas',
  team: 'diaspora-desk',
  listingId: 'GS-P-0151',
  project: 'bole',
  captureForm: 'request_info' as CaptureFormKey,
  // A Facebook Lead Ad of the Diaspora Q4 campaign (CAMPAIGNS: "Facebook · Lead Ad"), with the ad's tags.
  source: 'facebook' as LeadSource,
  channel: 'lead_ads' as LeadChannel,
  campaign: 'diaspora_q4',
  utm: { source: 'facebook', medium: 'paid_social', campaign: 'diaspora_q4', content: 'penthouse_video' },
  createdAt: { day: -3, time: '19:02' } as SampleTime,
  visitor: {
    id: '0123abe1f00dfacebeef0123abe1f00d',
    sessions: [
      {
        at: { day: -3, time: '18:51' } as SampleTime,
        device: 'mobile',
        lead: true,
        pages: ['/properties/GS-P-0151', '/projects/{bole}', '/diaspora'],
      },
      {
        at: { day: -2, time: '17:40' } as SampleTime,
        device: 'desktop',
        lead: false,
        pages: ['/projects/{bole}', '/properties'],
      },
      {
        at: { day: -1, time: '21:31' } as SampleTime,
        device: 'mobile',
        lead: false,
        pages: ['/properties/GS-P-0151', '/about'],
        calculator: { day: -1, time: '21:40' } as SampleTime,
      },
    ],
  },
  /** The design's timeline, oldest first (`tone`: the design's dot). The calculator entry is the visitor event. */
  activities: [
    {
      kind: 'created',
      at: { day: -3, time: '19:02' } as SampleTime,
      by: null,
      body: 'Diaspora Q4 campaign · auto-assigned to Yonas K. by the “Diaspora desk” routing rule. Contact details validated.',
    },
    {
      kind: 'whatsapp',
      at: { day: -3, time: '20:15' } as SampleTime,
      by: 'yonas',
      title: 'Brochure sent on WhatsApp',
      body: 'Bole Sky 2027 brochure (PDF) · delivered and read.',
      tone: '',
    },
    {
      kind: 'stage_change',
      at: { day: -2, time: '10:05' } as SampleTime,
      by: 'yonas',
      body: 'Site visit → Negotiation',
      from: 'site_visit',
      to: 'negotiation',
      tone: '',
    },
    {
      kind: 'visit',
      at: { day: -2, time: '18:00' } as SampleTime,
      by: 'yonas',
      title: 'Video site visit completed',
      body: '42-minute live tour of PH-1801 and the rooftop. Asked about USD payments and power of attorney for his brother. Recording shared.',
    },
    {
      kind: 'system',
      at: { day: 0, time: '09:12' } as SampleTime,
      by: null,
      title: 'Follow-up overdue',
      // {due}: the follow-up's due time below, as the seed sets it (the design's “31 Oct, 15:00”).
      body: '“Call Abel — payment schedule” was due {due}. Yonas K. and the Sales Manager were notified.',
      tone: 'r',
    },
  ],
  task: {
    title: 'Call Abel — payment schedule',
    kind: 'payment_info' as const,
    due: { day: -1, time: '15:00' } as SampleTime,
    created: { day: -2, time: '18:45' } as SampleTime,
  },
  /** CrmSchedule's SV-2035 and SV-2047. */
  visits: [
    {
      id: 'SV-2035',
      type: 'video' as const,
      at: { day: -2, time: '18:00' } as SampleTime,
      minutes: 42,
      status: 'completed' as const,
      videoChannel: 'whatsapp',
      outcome: 'recording shared',
      notes: '42-min live tour. Asked about USD payment and POA.',
    },
    {
      id: 'SV-2047',
      type: 'representative' as const,
      at: { day: 3, time: '18:00' } as SampleTime,
      minutes: 60,
      status: 'scheduled' as const,
      videoChannel: null,
      outcome: null,
      notes: 'brother (POA) on site',
    },
  ],
};

/**
 * CrmSchedule's sample week (design/CrmSchedule.dc.html `weeksData`), on the seed's leads. The design's visits keep
 * their slot (`week` -1 = last week, 0 = this week, Monday to Saturday, from the Monday of the week the seed runs, so
 * the calendar looks as designed whatever the day), length, agent, status, type and property; their people are the
 * seed's (the design gives most of its IDs to other people than the Leads inbox, or to leads the seed doesn't have),
 * each a lead of the same agent where the seed has one. Notes that would contradict the seed are shortened (a sale, a
 * referral). A closed visit's note is its outcome. SV-2035 and SV-2047 are GS-000123's (LEAD_PROFILE); the open house
 * (SV-2052) is not seeded: open-house events are deferred (plan §4 deviation 7). Some visits precede their lead's sample
 * creation date: the design's dates are kept.
 */
export type SampleVisit = {
  id: string;
  week: -1 | 0;
  /** 0 = Monday … 5 = Saturday. */
  day: number;
  time: string;
  minutes: number;
  lead: string;
  agent: string;
  project: string;
  unit?: string;
  listing?: string;
  type: (typeof VISIT_TYPES)[number];
  channel?: string;
  status: (typeof VISIT_STATUSES)[number];
  notes?: string;
  outcome?: string;
  /** Booked on the website (no staff creator). */
  website?: boolean;
  /**
   * A website consultation or meeting (Diaspora → Consultation, About → Book a meeting): its `meetings` row's topic,
   * linked to this visit as the intake writes it (CrmCompany's Meetings).
   */
  meeting?: string;
};
export const SCHEDULE_WEEK: SampleVisit[] = [
  // Last week
  {
    id: 'SV-2031',
    week: -1,
    day: 0,
    time: '11:00',
    minutes: 60,
    lead: 'GS-000126',
    agent: 'selam',
    project: 'bole',
    unit: 'B-1203',
    type: 'on_site',
    status: 'completed',
    outcome: 'Asked for the payment plan to compare with Sarbet.',
  },
  {
    id: 'SV-2032',
    week: -1,
    day: 1,
    time: '15:00',
    minutes: 60,
    lead: 'GS-000128',
    agent: 'dawit',
    project: 'ayat',
    listing: 'GS-P-0401',
    type: 'on_site',
    status: 'no_show',
    outcome: 'No answer on the day. Two follow-up calls unanswered.',
  },
  {
    id: 'SV-2033',
    week: -1,
    day: 2,
    time: '10:00',
    minutes: 90,
    lead: 'GS-000117',
    agent: 'hana',
    project: 'bole',
    listing: 'GS-P-0150',
    type: 'on_site',
    status: 'completed',
    outcome: 'Loved the duplex terrace. Reserved the same day.',
  },
  {
    id: 'SV-2034',
    week: -1,
    day: 3,
    time: '14:00',
    minutes: 60,
    lead: 'GS-000129',
    agent: 'liya',
    project: 'kaz',
    listing: 'GS-P-0501',
    type: 'on_site',
    status: 'cancelled',
    outcome: 'Cancelled by customer — rebooking next week.',
  },
  {
    id: 'SV-2036',
    week: -1,
    day: 5,
    time: '10:30',
    minutes: 60,
    lead: 'GS-000101',
    agent: 'hana',
    project: 'cmcvilla',
    listing: 'GS-P-0301',
    type: 'on_site',
    status: 'completed',
    outcome: 'Second visit with family. Negotiating finishes.',
  },
  // This week
  {
    id: 'SV-2041',
    week: 0,
    day: 0,
    time: '10:00',
    minutes: 60,
    lead: 'GS-000128',
    agent: 'dawit',
    project: 'sarbet',
    listing: 'GS-P-0207',
    type: 'on_site',
    status: 'confirmed',
    notes: 'Bring Sarbet payment plan printout. Customer prefers mornings.',
  },
  {
    id: 'SV-2042',
    week: 0,
    day: 0,
    time: '14:00',
    minutes: 60,
    lead: 'GS-000130',
    agent: 'selam',
    project: 'bole',
    type: 'on_site',
    status: 'scheduled',
    notes: 'Time not yet confirmed.',
  },
  {
    id: 'SV-2043',
    week: 0,
    day: 0,
    time: '16:30',
    minutes: 60,
    lead: 'GS-000101',
    agent: 'hana',
    project: 'cmcvilla',
    listing: 'GS-P-0301',
    type: 'on_site',
    status: 'confirmed',
    notes: 'Final walkthrough before offer.',
  },
  {
    id: 'SV-2044',
    week: 0,
    day: 1,
    time: '11:30',
    minutes: 60,
    lead: 'GS-000124',
    agent: 'hana',
    project: 'cmcvilla',
    type: 'on_site',
    status: 'confirmed',
    notes: 'Show garden and parking.',
  },
  {
    id: 'SV-2045',
    week: 0,
    day: 1,
    time: '15:00',
    minutes: 60,
    lead: 'GS-000129',
    agent: 'liya',
    project: 'kaz',
    listing: 'GS-P-0501',
    type: 'on_site',
    status: 'scheduled',
    notes: 'Company team of 3. Needs parking count and fit-out options.',
  },
  {
    id: 'SV-2046',
    week: 0,
    day: 2,
    time: '10:00',
    minutes: 60,
    lead: 'GS-000124',
    agent: 'hana',
    project: 'sarbet',
    type: 'on_site',
    status: 'scheduled',
    notes: 'First visit.',
  },
  {
    id: 'SV-2048',
    week: 0,
    day: 3,
    time: '09:30',
    minutes: 60,
    lead: 'GS-000131',
    agent: 'selam',
    project: 'bole',
    listing: 'GS-P-0142',
    type: 'on_site',
    status: 'scheduled',
    notes: 'Booked from the website property page.',
    website: true,
  },
  {
    id: 'SV-2049',
    week: 0,
    day: 3,
    time: '17:00',
    minutes: 60,
    lead: 'GS-000122',
    agent: 'yonas',
    project: 'bole',
    listing: 'GS-P-0151',
    type: 'video',
    channel: 'zoom',
    status: 'confirmed',
    notes: 'Booked from the Diaspora page. Share the 360° tour link beforehand.',
    website: true,
    meeting: 'Diaspora consultation',
  },
  {
    id: 'SV-2050',
    week: 0,
    day: 4,
    time: '11:00',
    minutes: 60,
    lead: 'GS-000126',
    agent: 'selam',
    project: 'bole',
    listing: 'GS-P-0143',
    type: 'on_site',
    status: 'cancelled',
    outcome: 'Customer travelling. Rebook next week.',
  },
  {
    id: 'SV-2051',
    week: 0,
    day: 4,
    time: '15:00',
    minutes: 60,
    lead: 'GS-000112',
    agent: 'dawit',
    project: 'sarbet',
    unit: 'B-0805',
    type: 'on_site',
    status: 'confirmed',
    notes: 'Reservation expires soon — push for contract.',
  },
];

/**
 * CrmCompany's Careers: the design's sample applications (`APPS0`), placeholders kept as the design writes them
 * (HANDOFF §10), on the seed's roles (company.json `openRoles`), dated as the design dates them from its Monday 2 Nov.
 */
export const CAREER_APPLICATIONS: {
  name: string;
  role: string;
  daysAgo: number;
  stage: 'new' | 'screening' | 'interview' | 'offer';
}[] = [
  { name: '[Applicant A]', role: 'Sales advisor', daysAgo: 1, stage: 'new' },
  { name: '[Applicant B]', role: 'Digital marketing specialist', daysAgo: 2, stage: 'new' },
  { name: '[Applicant C]', role: 'Site engineer', daysAgo: 4, stage: 'screening' },
  { name: '[Applicant D]', role: 'Diaspora relationship manager', daysAgo: 6, stage: 'screening' },
  { name: '[Applicant E]', role: 'Sales advisor', daysAgo: 11, stage: 'interview' },
  { name: '[Applicant F]', role: 'Quantity surveyor', daysAgo: 18, stage: 'offer' },
];
