// Routing-rule matching and default routing (HANDOFF §9), with the seeded rules (scripts/seed-mappings.ts).
import { describe, expect, it } from 'vitest';
import { ROUTING_RULES } from '../../scripts/seed-mappings';
import {
  defaultTarget,
  matchesCondition,
  routeCandidates,
  routePath,
  type LeadFacts,
  type Rule,
} from '../../src/server/leads/routing';

const facts = (f: Partial<LeadFacts>): LeadFacts => ({
  form: 'request_info',
  page: '/properties',
  phoneE164: '+251911234567',
  projectId: null,
  projectStatus: null,
  projectTeamId: null,
  topic: null,
  ...f,
});
const rules: Rule[] = ROUTING_RULES.map((r, i) => ({ id: i + 1, ...r }));
/** The target of the first candidate (what routeLead uses when its team exists). */
const route = (f: Partial<LeadFacts>) => routeCandidates(rules, facts(f))[0]!;

describe('routePath', () => {
  it('drops the locale prefix, query and hash', () => {
    expect(routePath('/am/diaspora?x=1#book')).toBe('/diaspora');
    expect(routePath('/am')).toBe('/');
    expect(routePath('/properties?type=villa')).toBe('/properties');
  });
});

describe('matchesCondition', () => {
  it('matches every lead when the condition is empty', () => {
    expect(matchesCondition({}, facts({}))).toBe(true);
  });

  it('matches forms, pages (any locale, sub-paths), projects, statuses and topics', () => {
    expect(matchesCondition({ forms: ['request_info'] }, facts({}))).toBe(true);
    expect(matchesCondition({ forms: ['brief'] }, facts({}))).toBe(false);
    expect(matchesCondition({ page: '/diaspora' }, facts({ page: '/am/diaspora#book' }))).toBe(true);
    expect(matchesCondition({ page: '/diaspora' }, facts({ page: '/diaspora/faq' }))).toBe(true);
    expect(matchesCondition({ page: '/diaspora' }, facts({ page: '/diasporas' }))).toBe(false);
    expect(matchesCondition({ page: '/diaspora' }, facts({ page: null }))).toBe(false);
    expect(matchesCondition({ projectId: 'bole' }, facts({ projectId: 'bole' }))).toBe(true);
    expect(matchesCondition({ projectStatuses: ['coming_soon'] }, facts({ projectStatus: 'coming_soon' }))).toBe(true);
    expect(matchesCondition({ projectStatuses: ['coming_soon'] }, facts({}))).toBe(false);
    expect(matchesCondition({ topics: ['from_abroad'] }, facts({ topic: 'from_abroad' }))).toBe(true);
    expect(matchesCondition({ topics: ['from_abroad'] }, facts({ topic: 'investment' }))).toBe(false);
  });

  it('treats a phone outside the prefix as a match, and no phone as no match', () => {
    expect(matchesCondition({ phoneOutside: '+251' }, facts({ phoneE164: '+12025550143' }))).toBe(true);
    expect(matchesCondition({ phoneOutside: '+251' }, facts({ phoneE164: '+251911234567' }))).toBe(false);
    expect(matchesCondition({ phoneOutside: '+251' }, facts({ phoneE164: null }))).toBe(false);
  });

  it('combines with AND by default and OR with match: any', () => {
    const cond = { forms: ['brief'], page: '/properties' };
    expect(matchesCondition(cond, facts({}))).toBe(false);
    expect(matchesCondition({ ...cond, match: 'any' }, facts({}))).toBe(true);
  });
});

describe('defaultTarget', () => {
  it('sends project forms to the project team, or nurture when the project is not selling', () => {
    expect(defaultTarget(facts({ projectStatus: 'ready_to_move', projectTeamId: 'bole-sky' }))).toEqual({
      kind: 'round_robin',
      teamId: 'bole-sky',
    });
    expect(defaultTarget(facts({ projectStatus: 'coming_soon' }))).toEqual({ kind: 'team_kind', teamKind: 'nurture' });
    expect(defaultTarget(facts({ form: 'resale', projectStatus: 'sold_out' }))).toEqual({
      kind: 'team_kind',
      teamKind: 'nurture',
    });
    expect(defaultTarget(facts({ projectStatus: 'under_construction' }))).toEqual({ kind: 'unassigned' });
  });

  it('leaves sales forms unassigned, except a diaspora meeting topic', () => {
    expect(defaultTarget(facts({ form: 'brief' }))).toEqual({ kind: 'unassigned' });
    expect(defaultTarget(facts({ form: 'meeting', topic: 'investment' }))).toEqual({ kind: 'unassigned' });
    expect(defaultTarget(facts({ form: 'meeting', topic: 'from_abroad' }))).toEqual({
      kind: 'team_kind',
      teamKind: 'diaspora',
    });
  });

  it('sends nurture and diaspora forms to their desks', () => {
    expect(defaultTarget(facts({ form: 'monthly_brief' }))).toEqual({ kind: 'team_kind', teamKind: 'nurture' });
    expect(defaultTarget(facts({ form: 'similar_projects' }))).toEqual({ kind: 'team_kind', teamKind: 'nurture' });
    expect(defaultTarget(facts({ form: 'diaspora_consultation' }))).toEqual({
      kind: 'team_kind',
      teamKind: 'diaspora',
    });
  });
});

describe('the seeded rules', () => {
  it('send diaspora leads to the diaspora desk first', () => {
    const desk = { kind: 'team', teamId: 'diaspora-desk' };
    expect(
      route({ phoneE164: '+12025550143', projectStatus: 'ready_to_move', projectTeamId: 'bole-sky' }).target,
    ).toEqual(desk);
    expect(route({ page: '/am/diaspora' }).target).toEqual(desk);
    expect(route({ form: 'diaspora_consultation', page: null }).target).toEqual(desk);
    expect(route({ form: 'meeting', page: '/about', topic: 'from_abroad' }).target).toEqual(desk);
    expect(route({ form: 'meeting', page: '/about', topic: 'buying_home' }).target).toEqual({ kind: 'unassigned' });
  });

  it('round-robin project leads of selling projects within the project team', () => {
    const r = route({ projectId: 'bole', projectStatus: 'ready_to_move', projectTeamId: 'bole-sky' });
    expect(r.target).toEqual({ kind: 'round_robin', teamId: 'bole-sky' });
    expect(r.via).toBe('Project leads round-robin within each project team');
  });

  it('skip a matching rule whose team cannot be resolved', () => {
    // Plaza has no sales team in the sample data: rule 2 matches but resolves nothing → default (unassigned).
    expect(route({ projectId: 'plaza', projectStatus: 'under_construction' }).target).toEqual({ kind: 'unassigned' });
  });

  it('send coming-soon and sold-out project leads to nurture', () => {
    expect(route({ form: 'brochure', projectId: 'summit', projectStatus: 'coming_soon' }).target).toEqual({
      kind: 'team_kind',
      teamKind: 'nurture',
    });
    expect(route({ form: 'similar_projects', projectId: 'gerji', projectStatus: 'sold_out' }).target).toEqual({
      kind: 'team_kind',
      teamKind: 'nurture',
    });
  });

  it('send newsletter, saved searches and launch lists to nurture', () => {
    for (const form of ['monthly_brief', 'save_search', 'price_alert', 'launch_list'] as const) {
      expect(route({ form }).target, form).toEqual({ kind: 'team', teamId: 'marketing-nurture' });
    }
  });

  it('keep nurture forms with nurture even from abroad (sample lead GS-000132)', () => {
    expect(route({ form: 'launch_list', phoneE164: '+14165550100' }).target).toEqual({
      kind: 'team',
      teamId: 'marketing-nurture',
    });
    expect(route({ form: 'payment_plan', phoneE164: '+971501234567' }).target).toEqual({
      kind: 'team',
      teamId: 'diaspora-desk',
    });
  });

  it('end with the default routing', () => {
    const all = routeCandidates(rules, facts({ form: 'brief' }));
    expect(all.at(-1)!.via).toBe('Default routing: sales');
  });
});
