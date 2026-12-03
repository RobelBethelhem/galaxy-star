// The CRM access model (src/server/auth/permissions.ts, screens.ts, the shell's nav): the matrix is the design's,
// and every role gets exactly the access written out below (Req §9, §10; plan Phase 2 "role × endpoint matrix").
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../scripts/lib/env';
import { NAV, viewOnly, type NavKey } from '../../src/components/crm/shell/nav';
import { viewOnlyText } from '../../src/components/crm/shell/view-only-notice';
import { CRM_SCREENS, type CrmSlug } from '../../src/lib/crm-screens';
import {
  CAPABILITIES,
  MATRIX_ROLES,
  MODULES,
  MODULE_KEYS,
  ROLES,
  ROLE_LABELS,
  can,
  contactVisible,
  maskEmail,
  maskPhone,
  permissionsOf,
  requiresTwoFactor,
  scopeOf,
  type Permission,
  type Role,
} from '../../src/server/auth/permissions';
import { canOpenScreen } from '../../src/server/auth/screens';

const ALL: Role[] = ['super_admin', 'sales_manager', 'sales_agent', 'marketing', 'content_editor', 'viewer'];
const as = (role: Role, id = `id-${role}`) => ({ id, role });

describe('the permission matrix', () => {
  it('is the CrmReports design matrix, row for row', () => {
    const html = readFileSync(join(ROOT, 'docs', 'design-handoff', 'design', 'CrmReports.dc.html'), 'utf8');
    const roleNames = /const roleNames = \[([^\]]+)\]/
      .exec(html)![1]!
      .match(/'[^']+'/g)!
      .map((s) => s.slice(1, -1));
    const modsSrc = /const mods = \[([\s\S]*?)\n\s*\];/.exec(html)![1]!;
    const mods = [...modsSrc.matchAll(/\['([^']+)', '([fevon ]+)'\]/g)].map((m) => [m[1], m[2]]);
    expect(mods).toEqual(MODULES.map((m) => [m.label, m.codes]));
    const short = { ...ROLE_LABELS, viewer: 'Viewer' };
    expect(roleNames).toEqual(MATRIX_ROLES.map((r) => short[r]));
    expect([...MATRIX_ROLES].sort()).toEqual([...ROLES].sort());
  });

  // Literal expectations, not derived from the matrix: who may do each thing.
  const EXPECTED: Record<Permission, Role[]> = {
    'leads.view': ['super_admin', 'sales_manager', 'sales_agent', 'marketing', 'viewer'],
    'leads.create': ['super_admin', 'sales_manager', 'sales_agent', 'marketing'],
    'leads.edit': ['super_admin', 'sales_manager', 'sales_agent', 'marketing'],
    'leads.manage': ['super_admin', 'sales_manager'],
    'pipeline.view': ['super_admin', 'sales_manager', 'sales_agent', 'marketing', 'viewer'],
    'pipeline.create': ['super_admin', 'sales_manager', 'sales_agent'],
    'pipeline.edit': ['super_admin', 'sales_manager', 'sales_agent'],
    'pipeline.manage': ['super_admin', 'sales_manager'],
    'visits.view': ['super_admin', 'sales_manager', 'sales_agent', 'marketing', 'viewer'],
    'visits.create': ['super_admin', 'sales_manager', 'sales_agent'],
    'visits.edit': ['super_admin', 'sales_manager', 'sales_agent'],
    'visits.manage': ['super_admin', 'sales_manager'],
    'reservations.view': ['super_admin', 'sales_manager', 'sales_agent', 'marketing', 'viewer'],
    'reservations.create': ['super_admin', 'sales_manager', 'sales_agent'],
    'reservations.edit': ['super_admin', 'sales_manager', 'sales_agent'],
    'reservations.manage': ['super_admin', 'sales_manager'],
    'catalogue.view': ALL,
    'catalogue.create': ['super_admin', 'sales_manager', 'content_editor'],
    'catalogue.edit': ['super_admin', 'sales_manager', 'content_editor'],
    'catalogue.manage': ['super_admin'],
    'content.view': ['super_admin', 'sales_manager', 'marketing', 'content_editor', 'viewer'],
    'content.create': ['super_admin', 'marketing', 'content_editor'],
    'content.edit': ['super_admin', 'marketing', 'content_editor'],
    'content.manage': ['super_admin'],
    'campaigns.view': ['super_admin', 'sales_manager', 'marketing', 'viewer'],
    'campaigns.create': ['super_admin', 'marketing'],
    'campaigns.edit': ['super_admin', 'marketing'],
    'campaigns.manage': ['super_admin', 'marketing'],
    'reports.view': ['super_admin', 'sales_manager', 'sales_agent', 'marketing', 'viewer'],
    'reports.create': ['super_admin', 'sales_manager', 'sales_agent', 'marketing'],
    'reports.edit': ['super_admin', 'sales_manager', 'sales_agent', 'marketing'],
    'reports.manage': ['super_admin', 'sales_manager'],
    'admin.view': ['super_admin'],
    'admin.create': ['super_admin'],
    'admin.edit': ['super_admin'],
    'admin.manage': ['super_admin'],
    'leads.assign': ['super_admin', 'sales_manager'],
    'leads.merge': ['super_admin', 'sales_manager'],
    'routing.manage': ['super_admin', 'sales_manager'],
    'leads.personal_data': ['super_admin'],
    'leads.reopen': ['super_admin', 'sales_manager'],
    'pipeline.bulk': ['super_admin', 'sales_manager'],
    'units.status': ['super_admin', 'sales_manager', 'sales_agent'],
    'reservations.decide': ['super_admin', 'sales_manager'],
    'reservations.unsell': ['super_admin', 'sales_manager'],
    'reports.export': ['super_admin', 'sales_manager', 'sales_agent', 'marketing', 'viewer'],
    'users.manage': ['super_admin'],
    'audit.view': ['super_admin'],
    'settings.manage': ['super_admin'],
    view_as: ['super_admin'],
  };

  it('covers every module operation and capability', () => {
    const every = [
      ...MODULE_KEYS.flatMap((m) => ['view', 'create', 'edit', 'manage'].map((op) => `${m}.${op}`)),
      ...Object.keys(CAPABILITIES),
    ].sort();
    expect(Object.keys(EXPECTED).sort()).toEqual(every);
  });

  const cases = Object.entries(EXPECTED).flatMap(([permission, roles]) =>
    ALL.map((role) => [role, permission as Permission, roles.includes(role)] as const),
  );
  it.each(cases)('%s → %s: %s', (role, permission, allowed) => {
    expect(can(as(role), permission)).toBe(allowed);
  });

  it('lists each role’s permissions for the client', () => {
    expect(permissionsOf(as('content_editor'))).toEqual(
      (Object.keys(EXPECTED) as Permission[]).filter((p) => EXPECTED[p].includes('content_editor')),
    );
  });
});

describe('scope rules ("Own records")', () => {
  const agent = as('sales_agent', 'agent-1');
  it('lets an agent see and work only their own leads, visits and reservations', () => {
    for (const p of ['leads.view', 'leads.edit', 'pipeline.edit', 'visits.edit', 'units.status'] as const) {
      expect(can(agent, p, { ownerId: 'agent-1' }), p).toBe(true);
      expect(can(agent, p, { ownerId: 'agent-2' }), p).toBe(false);
      expect(can(agent, p, { ownerId: null }), p).toBe(false);
    }
    expect(can(agent, 'leads.create')).toBe(true);
    expect(can(agent, 'leads.assign', { ownerId: 'agent-1' })).toBe(false);
    expect(scopeOf(agent, 'leads')).toBe('own');
    expect(scopeOf(agent, 'reports')).toBe('own');
    expect(scopeOf(agent, 'catalogue')).toBe('all');
  });
  it('gives managers every record, view-only roles every record read-only, content editors none', () => {
    expect(can(as('sales_manager'), 'leads.edit', { ownerId: 'someone' })).toBe(true);
    expect(scopeOf(as('sales_manager'), 'leads')).toBe('all');
    expect(can(as('viewer'), 'leads.view', { ownerId: 'someone' })).toBe(true);
    expect(can(as('viewer'), 'leads.edit', { ownerId: 'someone' })).toBe(false);
    expect(can(as('marketing'), 'pipeline.edit', { ownerId: 'someone' })).toBe(false);
    expect(scopeOf(as('content_editor'), 'leads')).toBe('none');
  });
  it('makes "View as" read-only, whatever the role viewed', () => {
    const viewing = { id: 'agent-1', role: 'sales_manager' as Role, readOnly: true };
    expect(can(viewing, 'leads.view')).toBe(true);
    expect(can(viewing, 'reports.export')).toBe(true);
    expect(can(viewing, 'leads.edit')).toBe(false);
    expect(can(viewing, 'leads.assign')).toBe(false);
    expect(can({ id: 'a', role: 'super_admin', readOnly: true }, 'users.manage')).toBe(false);
  });
});

describe('two-step login and contact details', () => {
  it('requires two-step login for Super Admin and Sales Manager only', () => {
    expect(ALL.filter(requiresTwoFactor)).toEqual(['super_admin', 'sales_manager']);
  });
  it('shows customer phone numbers and emails to the sales roles only', () => {
    expect(ALL.filter((role) => contactVisible(as(role)))).toEqual(['super_admin', 'sales_manager', 'sales_agent']);
    expect(maskPhone('+251 91 234 4471')).toBe('+251 91 *** 4471');
    expect(maskPhone('+1 416 555 2210')).toBe('+1 416 *** 2210');
    expect(maskEmail('selam@galaxystar.et')).toBe('s***@galaxystar.et');
  });
});

describe('screens and navigation per role', () => {
  const SCREENS: Record<Role, CrmSlug[]> = {
    super_admin: CRM_SCREENS.map((s) => s.slug),
    sales_manager: CRM_SCREENS.map((s) => s.slug),
    viewer: CRM_SCREENS.map((s) => s.slug),
    sales_agent: ['dashboard', 'leads', 'lead', 'pipeline', 'schedule', 'inventory', 'listings', 'projects', 'reports'],
    marketing: CRM_SCREENS.map((s) => s.slug),
    content_editor: ['dashboard', 'listings', 'projects', 'website', 'content', 'company'],
  };
  it.each(ALL)('%s opens exactly its screens', (role) => {
    const open = CRM_SCREENS.map((s) => s.slug).filter((slug) => canOpenScreen(as(role), slug));
    expect(open.sort()).toEqual([...SCREENS[role]].sort());
  });

  it('shows "Users, roles & audit" to Super Admins only, and every nav item maps to a real screen', () => {
    const items = NAV.flatMap((g) => g.items);
    // The designs' 15 items, and the media library (an addition, under Home & pages' access).
    expect(items.filter((i) => !i.extra)).toHaveLength(15);
    expect(items.filter((i) => i.extra).map((i) => [i.key, i.href, i.screen])).toEqual([
      ['sites', '/admin/sites', 'projects'],
      ['currencies', '/admin/currencies', 'listings'],
      ['media', '/admin/media', 'website'],
    ]);
    for (const it of items) expect(CRM_SCREENS.some((s) => s.slug === it.screen)).toBe(true);
    const roles = items.find((i) => i.key === 'roles')!;
    expect(ALL.filter((r) => canOpenScreen(as(r), roles.screen) && can(as(r), roles.needs!))).toEqual(['super_admin']);
  });
});

describe('the "view only" notice of a screen', () => {
  const keys = NAV.flatMap((g) => g.items).map((i) => i.key);
  const told = (role: Role): NavKey[] => keys.filter((k) => viewOnly(role, k));

  it('tells a role that can only look at a screen, and nobody else', () => {
    expect(told('super_admin')).toEqual([]);
    // A Sales Agent works on their own leads, visits and reservations; properties and projects are to look at.
    expect(told('sales_agent')).toEqual(['listings', 'projects', 'sites', 'currencies']);
    expect(told('sales_manager')).toEqual(['gen', 'camp', 'web', 'content', 'company', 'media']);
    expect(told('marketing')).toEqual(['pipe', 'sched', 'inv', 'listings', 'projects', 'sites', 'currencies']);
    expect(told('content_editor')).toEqual([]);
    // Everything a Viewer opens is to look at; the Dashboard and the Reports change nothing for anybody.
    expect(told('viewer')).toEqual(keys.filter((k) => !['dash', 'rep', 'roles'].includes(k)));
  });

  it('names the role and the roles that can change the screen', () => {
    expect(viewOnly('sales_agent', 'listings')).toEqual({
      role: 'Sales Agent',
      who: ['Super Admin', 'Sales Manager', 'Content Editor'],
    });
    expect(viewOnly('marketing', 'inv')).toEqual({
      role: 'Marketing',
      who: ['Super Admin', 'Sales Manager', 'Sales Agent'],
    });
    expect(viewOnlyText('Sales Agent', ['Super Admin', 'Sales Manager', 'Content Editor'])).toBe(
      'View only: your role (Sales Agent) can look at this screen but not add or change anything on it, so the buttons that would are switched off. A Super Admin, Sales Manager or Content Editor can.',
    );
    expect(viewOnlyText('Viewer / Management', ['Super Admin'])).toMatch(/switched off\. A Super Admin can\.$/);
  });
});
