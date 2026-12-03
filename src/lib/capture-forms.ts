// The single registry of website capture forms (HANDOFF §9; plan §4 deviation 9).
// `leads.capture_form` and `form_settings.form_key` hold these keys.
//
// Provisional labels: CrmLeads and CrmLeadGen name some forms differently. One label set is fixed when those screens
// are ported (Phases 2 and 4); the keys stay.

/** The Leads inbox source tabs (data/leads.sample.json `sources`). */
export const INBOX_GROUPS = {
  prop: 'Property enquiry',
  proj: 'Project interest',
  visit: 'Site visit',
  bro: 'Brochure & plans',
  launch: 'Launch list & waitlist',
  search: 'Saved search & brief',
  news: 'Newsletter & media',
  meet: 'Meeting request',
  dia: 'Diaspora consult',
} as const;
export type InboxGroup = keyof typeof INBOX_GROUPS;

/** What a submission writes (HANDOFF §9 "or the record named"). */
export type CaptureRecord = 'lead' | 'subscriber' | 'follower' | 'media_request' | 'application';
/** Default routing when no routing rule matches. */
export type DefaultRouting = 'project_team' | 'sales' | 'nurture' | 'diaspora' | 'communications' | 'hr' | 'none';

export type CaptureForm = { label: string; group: InboxGroup | null; record: CaptureRecord; routing: DefaultRouting };

export const CAPTURE_FORMS = {
  request_info: { label: 'Request info', group: 'prop', record: 'lead', routing: 'project_team' },
  book_viewing: { label: 'Book a viewing', group: 'visit', record: 'lead', routing: 'project_team' },
  site_visit: { label: 'Request a site visit', group: 'visit', record: 'lead', routing: 'project_team' },
  brochure: { label: 'Brochure download', group: 'bro', record: 'lead', routing: 'project_team' },
  payment_plan: { label: 'Send me this payment plan', group: 'bro', record: 'lead', routing: 'project_team' },
  plan_to_whatsapp: { label: 'Payment plan to WhatsApp', group: 'bro', record: 'lead', routing: 'project_team' },
  waitlist: { label: 'Join the waitlist', group: 'launch', record: 'lead', routing: 'project_team' },
  register_interest: { label: 'Register interest', group: 'proj', record: 'lead', routing: 'project_team' },
  launch_list: { label: 'Join the launch list', group: 'launch', record: 'lead', routing: 'nurture' },
  similar_projects: { label: 'Similar projects', group: 'proj', record: 'lead', routing: 'nurture' },
  resale: { label: 'Resale', group: 'proj', record: 'lead', routing: 'nurture' },
  save_search: { label: 'Save search', group: 'search', record: 'lead', routing: 'nurture' },
  price_alert: { label: 'Price alert', group: 'search', record: 'lead', routing: 'nurture' },
  brief: { label: 'Tell us your brief', group: 'search', record: 'lead', routing: 'sales' },
  general_enquiry: { label: 'General enquiry', group: 'prop', record: 'lead', routing: 'sales' },
  diaspora_consultation: { label: 'Book a consultation', group: 'dia', record: 'lead', routing: 'diaspora' },
  meeting: { label: 'Book a meeting', group: 'meet', record: 'lead', routing: 'sales' },
  /** A new subscriber also gets a nurture lead, as the Leads inbox shows (src/server/leads/intake.ts). */
  monthly_brief: { label: 'Monthly brief', group: 'news', record: 'subscriber', routing: 'nurture' },
  follow_updates: { label: 'Follow updates', group: null, record: 'follower', routing: 'none' },
  media_kit: { label: 'Media kit request', group: 'news', record: 'media_request', routing: 'communications' },
  job_application: { label: 'Job application', group: null, record: 'application', routing: 'hr' },
  /** Created by staff with the CRM's "New lead" button (walk-in, phone…), not by a website form. */
  manual: { label: 'Added in the CRM', group: null, record: 'lead', routing: 'none' },
} as const satisfies Record<string, CaptureForm>;

export type CaptureFormKey = keyof typeof CAPTURE_FORMS;
export const CAPTURE_FORM_KEYS = Object.keys(CAPTURE_FORMS) as CaptureFormKey[];
