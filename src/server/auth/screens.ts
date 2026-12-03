// Which CRM screens each role may open: a screen is open to anyone who has one of its permissions (an empty list =
// every signed-in user). The sidebar shows only these screens; each page checks again with `requireScreen`.
import type { CrmSlug } from '@/lib/crm-screens';
import { can, type Permission, type Subject } from './permissions';

export const SCREEN_ACCESS: Record<CrmSlug, readonly Permission[]> = {
  // The sales command centre narrows its figures per role (the design's "View as" banners), so everyone opens it.
  dashboard: [],
  leads: ['leads.view'],
  lead: ['leads.view'],
  pipeline: ['pipeline.view'],
  schedule: ['pipeline.view', 'visits.view'],
  inventory: ['reservations.view'],
  listings: ['catalogue.view'],
  projects: ['catalogue.view'],
  'lead-gen': ['campaigns.view'],
  website: ['content.view'],
  content: ['content.view'],
  company: ['content.view'],
  // "Reports, roles & audit": the reports for reports.view, the users and audit log for Super Admins.
  reports: ['reports.view', 'audit.view'],
};

export const canOpenScreen = (subject: Subject, slug: CrmSlug): boolean => {
  const needs = SCREEN_ACCESS[slug];
  return needs.length === 0 || needs.some((p) => can(subject, p));
};
