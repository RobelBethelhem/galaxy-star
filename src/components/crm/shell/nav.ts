// The CRM sidebar as every Crm*.dc.html builds it in renderVals(): the `nav` groups (identical in all 13 designs), the
// icon set `I` (two variants) and the user block at the bottom (three variants). Hrefs are the real routes
// (src/lib/crm-screens.ts) instead of the canvas's CPX links.
import type { CrmSlug } from '@/lib/crm-screens';
import { LEVELS, MATRIX_ROLES, ROLE_LABELS, type Module, type Role } from '@/server/auth/permissions';

export type NavKey =
  | 'dash'
  | 'inbox'
  | 'pipe'
  | 'lead'
  | 'sched'
  | 'inv'
  | 'listings'
  | 'projects'
  | 'currencies'
  | 'sites'
  | 'gen'
  | 'camp'
  | 'web'
  | 'content'
  | 'company'
  | 'media'
  | 'rep'
  | 'roles';

type IconSet = Record<
  'dash' | 'leads' | 'user' | 'cal' | 'bld' | 'form' | 'mega' | 'globe' | 'chart' | 'shield',
  string
>;

/** `I` in CrmDashboard, CrmLead, CrmPipeline, CrmSchedule, CrmInventory, CrmLeadGen, CrmWebsite and CrmReports. */
const ICONS_A: IconSet = {
  dash: 'M4 13h6V4H4zM14 20h6v-9h-6zM14 4v4h6V4zM4 20h6v-3H4z',
  leads:
    'M16 20v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 20v-1a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6',
  cal: 'M3 6.5A2.5 2.5 0 0 1 5.5 4h13A2.5 2.5 0 0 1 21 6.5v12a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 18.5zM16 2.5v3M8 2.5v3M3 10h18',
  bld: 'M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16M15 9h4a1 1 0 0 1 1 1v11M3 21h18M8 8h3M8 12h3M8 16h3',
  form: 'M4 4h16v6H4zM4 14h10v6H4zM18 14v6M15 17h6',
  mega: 'M3 11v3a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1zM15 8a5 5 0 0 1 0 8M18 5a9 9 0 0 1 0 14',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.5 2.6 2.5 15.4 0 18M12 3c-2.5 2.6-2.5 15.4 0 18',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4',
};

/** `I` in CrmLeads, CrmListings, CrmProjects, CrmContent and CrmCompany (the screens that also load crm-ui.css). */
const ICONS_B: IconSet = {
  ...ICONS_A,
  cal: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  form: 'M5 4h14v16H5zM9 9h6M9 13h6M9 17h3',
  mega: 'M3 11v2a1 1 0 0 0 1 1h3l6 4V6L7 10H4a1 1 0 0 0-1 1zM17 8a5 5 0 0 1 0 8',
  globe:
    'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
};

/** How the bottom of the sidebar looks in each design. */
export type FootVariant = 'live' | 'plain' | 'colored' | 'inline';

export type ScreenChrome = { active: NavKey; icons: 'a' | 'b'; foot: FootVariant };

/** Per screen: the highlighted nav item (`const active`), its icon set and its user block. */
export const SCREEN_CHROME: Record<CrmSlug, ScreenChrome> = {
  dashboard: { active: 'dash', icons: 'a', foot: 'live' },
  leads: { active: 'inbox', icons: 'b', foot: 'live' },
  lead: { active: 'lead', icons: 'a', foot: 'colored' },
  pipeline: { active: 'pipe', icons: 'a', foot: 'plain' },
  schedule: { active: 'sched', icons: 'a', foot: 'plain' },
  inventory: { active: 'inv', icons: 'a', foot: 'inline' },
  listings: { active: 'listings', icons: 'b', foot: 'live' },
  projects: { active: 'projects', icons: 'b', foot: 'live' },
  'lead-gen': { active: 'gen', icons: 'a', foot: 'inline' },
  website: { active: 'web', icons: 'a', foot: 'inline' },
  content: { active: 'content', icons: 'b', foot: 'live' },
  company: { active: 'company', icons: 'b', foot: 'live' },
  reports: { active: 'rep', icons: 'a', foot: 'colored' },
};

export type BadgeKey = 'inbox' | 'pipe' | 'sched';

export type NavItemDef = {
  key: NavKey;
  label: string;
  href: string;
  /** An icon of the set, or the design's literal path. */
  icon: keyof IconSet | { d: string };
  /** The screen it opens (whose access rule hides it from roles that can't open it). */
  screen: CrmSlug;
  /** Extra permission for items that open part of a screen ("Users, roles & audit"). */
  needs?: 'audit.view';
  badge?: { key: BadgeKey; cls: 'badge' | 'badge g' };
  /** Not in the designs' sidebar (an approved addition): marked `data-qa-extra` for the design comparison. */
  extra?: true;
  /**
   * The module whose records the screen adds and changes (the permission matrix's row). A role that can only view
   * that module is told so at the top of the screen (`viewOnly`), because its buttons are switched off.
   */
  edits?: Module;
};

export type NavGroupDef = { title: string; items: NavItemDef[] };

export const NAV: NavGroupDef[] = [
  {
    title: 'Overview',
    items: [{ key: 'dash', label: 'Dashboard', href: '/admin/dashboard', icon: 'dash', screen: 'dashboard' }],
  },
  {
    title: 'Sales',
    items: [
      {
        key: 'inbox',
        label: 'Leads inbox',
        href: '/admin/leads',
        icon: { d: 'M4 13h4l2 3h4l2-3h4M4 13l2-8h12l2 8v6H4z' },
        screen: 'leads',
        edits: 'leads',
        badge: { key: 'inbox', cls: 'badge' },
      },
      {
        key: 'pipe',
        label: 'Pipeline',
        href: '/admin/pipeline',
        icon: 'leads',
        screen: 'pipeline',
        edits: 'pipeline',
        badge: { key: 'pipe', cls: 'badge g' },
      },
      // The design links "Customers" to the customer profile; with no lead chosen, the pipeline's list of everyone.
      {
        key: 'lead',
        label: 'Customers',
        href: '/admin/pipeline?view=list',
        icon: 'user',
        screen: 'lead',
        edits: 'leads',
      },
      {
        key: 'sched',
        label: 'Follow-ups & visits',
        href: '/admin/schedule',
        icon: 'cal',
        screen: 'schedule',
        edits: 'visits',
        badge: { key: 'sched', cls: 'badge' },
      },
    ],
  },
  {
    title: 'Inventory',
    items: [
      {
        key: 'inv',
        label: 'Units & reservations',
        href: '/admin/inventory',
        icon: 'bld',
        screen: 'inventory',
        edits: 'reservations',
      },
      {
        key: 'listings',
        label: 'Website listings',
        href: '/admin/listings',
        icon: { d: 'M3 3h8v8H3zM13 3h8v8h-8zM3 13h8v8H3zM13 13h8v8h-8z' },
        screen: 'listings',
        edits: 'catalogue',
      },
      {
        key: 'projects',
        label: 'Projects',
        href: '/admin/projects',
        icon: { d: 'M4 21V9h7v12M11 13h9v8M2 21h20M6 9V4l9 3M15 7v6' },
        screen: 'projects',
        edits: 'catalogue',
      },
      // Sites & locations (12 Nov 2026, at the owner's request): the places the company builds or sells in, each with
      // its point on the map; a project is linked to its site. No design: an addition, like Media library.
      {
        key: 'sites',
        label: 'Sites & locations',
        href: '/admin/sites',
        icon: { d: 'M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z' },
        screen: 'projects',
        edits: 'catalogue',
        extra: true,
      },
      // Currencies & rates (12 Nov 2026, at the owner's request): each day's exchange rates, and the currencies the
      // website's visitors can see prices in. It has no design: an addition to the designs' sidebar, like Media library.
      {
        key: 'currencies',
        label: 'Currencies & rates',
        href: '/admin/currencies',
        icon: {
          d: 'M12 3v18M16.5 7.5c-.6-1.4-2.3-2.3-4.5-2.3-2.6 0-4.5 1.3-4.5 3.3 0 4.6 9 2.3 9 7 0 2-1.9 3.3-4.5 3.3-2.2 0-3.9-.9-4.5-2.3',
        },
        screen: 'listings',
        edits: 'catalogue',
        extra: true,
      },
    ],
  },
  {
    title: 'Marketing',
    items: [
      {
        key: 'gen',
        label: 'Lead capture & forms',
        href: '/admin/lead-capture',
        icon: 'form',
        screen: 'lead-gen',
        edits: 'campaigns',
      },
      {
        key: 'camp',
        label: 'Campaigns & UTM',
        href: '/admin/lead-capture#ca-h',
        icon: 'mega',
        screen: 'lead-gen',
        edits: 'campaigns',
      },
    ],
  },
  {
    title: 'Website CMS',
    items: [
      {
        key: 'web',
        label: 'Home & pages',
        href: '/admin/website',
        icon: 'globe',
        screen: 'website',
        edits: 'content',
      },
      {
        key: 'content',
        label: 'Insights & newsroom',
        href: '/admin/content',
        icon: { d: 'M4 5h13v14a2 2 0 0 0 2 2H6a2 2 0 0 1-2-2zM17 9h3v10a2 2 0 0 1-2 2M8 9h5M8 13h5M8 17h3' },
        screen: 'content',
        edits: 'content',
      },
      {
        key: 'company',
        label: 'Menu, about & careers',
        href: '/admin/company',
        icon: { d: 'M3 8h18v12H3zM8 8V5h8v3M3 13h18' },
        screen: 'company',
        edits: 'content',
      },
      // The media library (10 Nov 2026, at the owner's request): the website's photos, added once and chosen anywhere.
      {
        key: 'media',
        label: 'Media library',
        href: '/admin/media',
        icon: { d: 'M4 5h16v14H4zM4 15l4.5-4.5 4 4 3-3L20 16M8.5 9.5h.01' },
        screen: 'website',
        edits: 'content',
        extra: true,
      },
    ],
  },
  {
    title: 'Admin',
    items: [
      { key: 'rep', label: 'Reports', href: '/admin/reports', icon: 'chart', screen: 'reports' },
      {
        key: 'roles',
        label: 'Users, roles & audit',
        href: '/admin/reports#ro-h',
        icon: 'shield',
        screen: 'reports',
        needs: 'audit.view',
      },
    ],
  },
];

/**
 * The "view only" notice of a screen: set when the role can look at the module the screen changes but not add or
 * change its records (the matrix's "View only"), with the roles that can. Not for "Own records" (the person works on
 * their own), nor for screens that change nothing (Dashboard, Reports).
 */
export function viewOnly(role: Role, active: NavKey): { role: string; who: string[] } | null {
  const item = NAV.flatMap((g) => g.items).find((it) => it.key === active);
  if (!item?.edits || LEVELS[item.edits][role] !== 'view') return null;
  const levels = LEVELS[item.edits];
  return {
    role: ROLE_LABELS[role],
    who: MATRIX_ROLES.filter((r) => levels[r] === 'full' || levels[r] === 'edit' || levels[r] === 'own').map(
      (r) => ROLE_LABELS[r],
    ),
  };
}

export const iconPath = (icon: NavItemDef['icon'], set: 'a' | 'b'): string =>
  typeof icon === 'string' ? (set === 'a' ? ICONS_A : ICONS_B)[icon] : icon.d;

/** Avatar colours of the design's users table (CrmReports), assigned per user. */
const AVATAR_COLORS = [
  'var(--k-F3D48C)',
  'var(--k-D9AE5F)',
  'var(--k-9FB0FF)',
  'var(--k-4BE39A)',
  'var(--k-F7A8C8)',
  'var(--k-7FD3F7)',
  'var(--k-C9A7FF)',
];

export function avatarColor(userId: string): string {
  let h = 0;
  for (const ch of userId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length]!;
}

/** "Selam Tesfaye" → "ST". */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = (parts.length > 1 ? [parts[0]!, parts[parts.length - 1]!] : parts).map((p) => p[0] ?? '');
  return letters.join('').toUpperCase() || '?';
}
