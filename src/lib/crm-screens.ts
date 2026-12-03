/**
 * The 13 CRM screens (HANDOFF §7). One design file, one route, one Next.js root layout each:
 * each layout loads only the stylesheets its design loads (CLAUDE.md), so the screens can't affect each other.
 */
export const CRM_SCREENS = [
  { design: 'CrmDashboard', slug: 'dashboard', path: '/admin/dashboard', title: 'Dashboard', phase: 2 },
  { design: 'CrmLeads', slug: 'leads', path: '/admin/leads', title: 'Leads inbox', phase: 2 },
  { design: 'CrmLead', slug: 'lead', path: '/admin/leads/[id]', title: 'Customer profile', phase: 2 },
  { design: 'CrmPipeline', slug: 'pipeline', path: '/admin/pipeline', title: 'Pipeline', phase: 2 },
  { design: 'CrmSchedule', slug: 'schedule', path: '/admin/schedule', title: 'Follow-ups & visits', phase: 3 },
  { design: 'CrmInventory', slug: 'inventory', path: '/admin/inventory', title: 'Units & reservations', phase: 3 },
  { design: 'CrmListings', slug: 'listings', path: '/admin/listings', title: 'Website listings', phase: 3 },
  { design: 'CrmProjects', slug: 'projects', path: '/admin/projects', title: 'Projects', phase: 3 },
  {
    design: 'CrmLeadGen',
    slug: 'lead-gen',
    path: '/admin/lead-capture',
    title: 'Lead capture & campaigns',
    phase: 4,
  },
  { design: 'CrmWebsite', slug: 'website', path: '/admin/website', title: 'Home & pages', phase: 5 },
  { design: 'CrmContent', slug: 'content', path: '/admin/content', title: 'Insights & newsroom', phase: 5 },
  { design: 'CrmCompany', slug: 'company', path: '/admin/company', title: 'Menu, about & careers', phase: 5 },
  { design: 'CrmReports', slug: 'reports', path: '/admin/reports', title: 'Reports, roles & audit', phase: 2 },
] as const;

export type CrmScreen = (typeof CRM_SCREENS)[number];
export type CrmSlug = CrmScreen['slug'];

export const crmScreen = (slug: CrmSlug): CrmScreen => CRM_SCREENS.find((s) => s.slug === slug)!;
