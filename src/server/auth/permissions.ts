// Who may do what in the CRM: the role × module matrix of design/CrmReports.dc.html ("Roles & permissions"), encoded
// once and used everywhere (Req §9, §10; plan §4 "Permissions are code"). Pages, server actions and route handlers ask
// `can()` through the guards in ./guards.ts; list queries narrow "Own records" with `scopeOf()`.
//
// Pure logic, no I/O: safe to import from server components, scripts and tests.
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import { ROLES, type Role } from '../db/schema/_shared';

export { ROLES, type Role };

/** The design's five access levels: Full · Create & edit · Own records · View only · No access. */
export type Level = 'full' | 'edit' | 'own' | 'view' | 'none';
/** What a permission asks to do with a module's records. */
export type Op = 'view' | 'create' | 'edit' | 'manage';

/** The matrix columns, in the design's order (`roleNames` in CrmReports.dc.html). */
export const MATRIX_ROLES = [
  'super_admin',
  'marketing',
  'sales_manager',
  'sales_agent',
  'content_editor',
  'viewer',
] as const satisfies readonly Role[];

const CODES: Record<string, Level> = { f: 'full', e: 'edit', o: 'own', v: 'view', n: 'none' };

/**
 * The matrix rows (`mods` in CrmReports.dc.html), with the design's codes verbatim, one per role in MATRIX_ROLES order:
 * f full · e create & edit · o own records · v view only · n no access. tests/unit/permissions.test.ts compares this
 * table with the design file, so it can't drift.
 */
export const MODULES = [
  { key: 'leads', label: 'Leads & customer profiles', codes: 'f e f o n v' },
  { key: 'pipeline', label: 'Pipeline, notes & follow-ups', codes: 'f v f o n v' },
  { key: 'visits', label: 'Site visits', codes: 'f v f o n v' },
  { key: 'reservations', label: 'Reservations', codes: 'f v f o n v' },
  { key: 'catalogue', label: 'Properties & projects', codes: 'f v e v e v' },
  { key: 'content', label: 'Website content & media', codes: 'f e v n e v' },
  { key: 'campaigns', label: 'Campaigns & sources', codes: 'f f v n n v' },
  { key: 'reports', label: 'Reports & exports', codes: 'f e f o n v' },
  { key: 'admin', label: 'Users, roles & settings', codes: 'f n n n n n' },
] as const;

export type Module = (typeof MODULES)[number]['key'];
export const MODULE_KEYS = MODULES.map((m) => m.key) as Module[];

/** LEVELS[module][role]. */
export const LEVELS = Object.fromEntries(
  MODULES.map((m) => {
    const codes = m.codes.split(' ');
    if (codes.length !== MATRIX_ROLES.length) throw new Error(`permissions: row "${m.label}" needs 6 codes`);
    return [m.key, Object.fromEntries(MATRIX_ROLES.map((role, i) => [role, CODES[codes[i]!]!]))];
  }),
) as Record<Module, Record<Role, Level>>;

/** `module.op`: e.g. `leads.view`, `catalogue.edit`, `admin.manage`. */
export type ModulePermission = `${Module}.${Op}`;

/**
 * Named capabilities, each granted by one module operation, so the matrix stays the only source of truth.
 * - `manage` = the "Full" column only: settings, deleting, acting on other people's records.
 * - `edit` / `create` = "Create & edit", and "Own records" on the user's own records.
 */
export const CAPABILITIES = {
  /** Assign or reassign a lead to any agent or desk (criterion 3). */
  'leads.assign': 'leads.manage',
  /** Merge duplicates. */
  'leads.merge': 'leads.manage',
  /** The Leads inbox routing-rule switches. */
  'routing.manage': 'leads.manage',
  /** Export or erase a person's data (leads, visits, touchpoints, journey events): Super Admin, audited. */
  'leads.personal_data': 'admin.manage',
  /** Reopen a lost or sold lead: Sales Manager and above (plan Phase 2, CrmLead). */
  'leads.reopen': 'pipeline.manage',
  /** Bulk select and assign on the Pipeline. */
  'pipeline.bulk': 'pipeline.manage',
  /** Change a unit's status through a reservation or sale (Req §6: only in Units & reservations). */
  'units.status': 'reservations.edit',
  /** Confirm or extend an expired reservation, and "unsell" (plan §4 deviation 2): Sales Manager and above. */
  'reservations.decide': 'reservations.manage',
  'reservations.unsell': 'reservations.manage',
  /** CSV exports; every export is audited (the Dashboard's Viewer banner: "exports are logged"). */
  'reports.export': 'reports.view',
  /** Invite users, change roles and teams, deactivate, reset two-step login. */
  'users.manage': 'admin.manage',
  /** The audit log viewer. */
  'audit.view': 'admin.view',
  'settings.manage': 'admin.manage',
  /** "View as" another role or user (Dashboard design), read-only and audited. */
  view_as: 'admin.manage',
} as const satisfies Record<string, ModulePermission>;

export type Capability = keyof typeof CAPABILITIES;
export type Permission = ModulePermission | Capability;

/** The signed-in subject a check is about: the user, or the role/user being viewed as (then read-only). */
export type Subject = { id: string; role: Role; readOnly?: boolean };
/** A record checked under "Own records": its owner (lead.assigned_user_id, visit.agent_id, reservation.agent_id…). */
export type Owned = { ownerId: string | null | undefined };

/** Splits a permission into its module and operation. */
export function resolvePermission(permission: Permission): [Module, Op] {
  const granted: string = (CAPABILITIES as Record<string, string>)[permission] ?? permission;
  const [module, op] = granted.split('.') as [Module, Op];
  if (!LEVELS[module] || !['view', 'create', 'edit', 'manage'].includes(op)) {
    throw new Error(`Unknown permission "${permission}"`);
  }
  return [module, op];
}

export const levelOf = (role: Role, module: Module): Level => LEVELS[module][role];

/**
 * May `subject` do `permission`?
 * - Without `resource`: may they use it at all (for "Own records", on their own records: narrow lists with
 *   `scopeOf`). With `resource`: may they do it to that record ("Own records" = they own it).
 * - Read-only subjects ("View as") may only view.
 */
export function can(subject: Subject, permission: Permission, resource?: Owned): boolean {
  const [module, op] = resolvePermission(permission);
  if (subject.readOnly && op !== 'view') return false;
  const level = LEVELS[module][subject.role];
  switch (level) {
    case 'full':
      return true;
    case 'edit':
      return op !== 'manage';
    case 'view':
      return op === 'view';
    case 'none':
      return false;
    case 'own':
      if (op === 'manage') return false;
      if (op === 'create' || resource === undefined) return true;
      return !!resource.ownerId && resource.ownerId === subject.id;
  }
}

/** Which records of a module the subject sees: all, only their own, or none. */
export function scopeOf(subject: Subject, module: Module): 'all' | 'own' | 'none' {
  const level = LEVELS[module][subject.role];
  return level === 'none' ? 'none' : level === 'own' ? 'own' : 'all';
}

/** Every permission (module operations and capabilities) the subject has, for client islands and /api/crm/me. */
export function permissionsOf(subject: Subject): Permission[] {
  const all: Permission[] = [
    ...MODULE_KEYS.flatMap((m) => (['view', 'create', 'edit', 'manage'] as const).map((op) => `${m}.${op}` as const)),
    ...(Object.keys(CAPABILITIES) as Capability[]),
  ];
  return all.filter((p) => can(subject, p));
}

// ── Roles ────────────────────────────────────────────────────────────────────────

/** Labels as the design writes them (users table and "View as": "Viewer / Management"). */
export const ROLE_LABELS: Record<Role, string> = {
  super_admin: 'Super Admin',
  sales_manager: 'Sales Manager',
  sales_agent: 'Sales Agent',
  marketing: 'Marketing',
  content_editor: 'Content Editor',
  viewer: 'Viewer / Management',
};

export const isRole = (value: unknown): value is Role => typeof value === 'string' && ROLES.includes(value as Role);

/** Two-step login is required for these roles (CLAUDE.md "Staff sign-in"): no CRM access until enrolled. */
export const TWO_FACTOR_ROLES: readonly Role[] = ['super_admin', 'sales_manager'];
export const requiresTwoFactor = (role: Role): boolean => TWO_FACTOR_ROLES.includes(role);

// ── Customer contact details ─────────────────────────────────────────────────────

/**
 * Phone numbers and emails are shown in full to the sales roles only (CrmReports security checklist: "Phone numbers
 * masked for non-sales roles"; plan §4 deviation 11). Marketing and Viewer see them masked; Content Editors have no
 * lead access at all.
 */
export const contactVisible = (subject: Subject): boolean =>
  subject.role === 'super_admin' || subject.role === 'sales_manager' || subject.role === 'sales_agent';

/** "+251 91 *** 4471", the sample data's masked format. */
export function maskPhone(phone: string): string {
  const parsed = parsePhoneNumberFromString(phone);
  const code = parsed ? `+${parsed.countryCallingCode}` : '';
  const national = parsed ? String(parsed.nationalNumber) : phone.replace(/\D/g, '');
  if (national.length < 6) return '***';
  // The operator prefix of Ethiopian mobiles ("91"), the area code elsewhere ("+1 416 *** 2210").
  const head = national.length === 9 ? 2 : 3;
  return [code, national.slice(0, head), '***', national.slice(-4)].filter(Boolean).join(' ');
}

/** "s***@galaxystar.et". */
export function maskEmail(email: string): string {
  const at = email.indexOf('@');
  if (at < 1) return '***';
  return `${email[0]}***${email.slice(at)}`;
}
