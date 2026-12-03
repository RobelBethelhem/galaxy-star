// Menu, about & careers (CrmCompany): the URL's tab, the design's "Opens" destinations and the people's initials, and
// "Publish changes": the body from the page's drafts and its merge into what is stored. No database.
import { describe, expect, it } from 'vitest';
import {
  OPENS_OPTIONS,
  QUICK_OPTIONS,
  companyHref,
  initials,
  isPlaceholder,
  QUICK_DESTINATIONS,
  parseCompanyTab,
  publishBody,
} from '../../src/lib/crm/company';
import { destinationToHref } from '../../src/lib/destinations';
import { mergeFigures, mergeLeadership, mergeTimeline, sameJson, withEnglish } from '../../src/server/company/merge';

describe('CrmCompany', () => {
  it('reads and writes the section tab in the URL', () => {
    expect(parseCompanyTab(undefined)).toBe('n');
    expect(parseCompanyTab('careers')).toBe('c');
    expect(parseCompanyTab(['meetings', 'about'])).toBe('m');
    expect(parseCompanyTab('nope')).toBe('n');
    expect(companyHref('n')).toBe('/admin/company');
    expect(companyHref('a')).toBe('/admin/company?tab=about');
    expect(companyHref('c')).toBe('/admin/company?tab=careers');
  });

  it('every "Opens" option of the design is a route, and no two options open the same one', () => {
    const slugs: Record<string, string> = {
      sarbet: 'sarbet-heights',
      plaza: 'galaxy-plaza-megenagna',
      lebu: 'lebu-hillside-villas',
      summit: 'summit-park-residences',
    };
    const hrefs = OPENS_OPTIONS.map(([code]) =>
      destinationToHref(code, { projectSlug: (id) => slugs[id], articleSlug: () => undefined }),
    );
    expect(OPENS_OPTIONS).toHaveLength(34);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(hrefs).toContain('/properties?type=apartment');
    expect(hrefs).toContain('/projects/summit-park-residences');
    expect(hrefs).toContain('/about#visit');
    expect(QUICK_OPTIONS).toHaveLength(8);
  });

  it('masks a name to initials and keeps placeholders', () => {
    expect(initials('Sara Bekele')).toBe('S. B.');
    expect(initials('  yared  wolde ')).toBe('Y. W.');
    expect(initials('[Applicant A]')).toBe('[Applicant A]');
    expect(isPlaceholder('[Full name]')).toBe(true);
    expect(isPlaceholder('')).toBe(true);
    expect(isPlaceholder('Hana Girma')).toBe(false);
  });

  it('every quick-link choice opens a page', () => {
    const lookups = { projectSlug: () => undefined, articleSlug: () => undefined };
    expect(QUICK_OPTIONS.map((q) => destinationToHref(QUICK_DESTINATIONS[q], lookups))).toEqual([
      '/properties?type=villa',
      '/properties?type=apartment',
      '/properties?type=townhouse',
      '/projects?status=under-construction',
      '/projects?status=coming-soon',
      '/#walk',
      '/insights?category=press',
      '/about#visit',
    ]);
  });

  it('builds the publish body from the page’s drafts only', () => {
    const data = {
      figures: {
        auto: true,
        list: [
          { key: 'founded' as const, label: 'Founded', auto: null, manual: '2017' },
          { key: 'projectsDelivered' as const, label: 'Projects delivered', auto: '8', manual: '8' },
        ],
      },
      leaders: [
        { role: 'CEO', name: '' },
        { role: 'CFO', name: 'A B' },
      ],
    };
    const none = { menu: null, quick: null, auto: null, figures: {}, years: null, team: {}, roles: null };
    expect(publishBody(data, none)).toEqual({});
    expect(publishBody(data, { ...none, quick: { 'Book a meeting': true, Townhouses: false, Villas: true } })).toEqual({
      quick: ['Villas', 'Book a meeting'],
    });
    expect(publishBody(data, { ...none, figures: { founded: '2016' } })).toEqual({
      figures: { auto: true, values: { founded: '2016', projectsDelivered: '8' } },
    });
    expect(publishBody(data, { ...none, auto: false })).toEqual({
      figures: { auto: false, values: { founded: '2017', projectsDelivered: '8' } },
    });
    expect(publishBody(data, { ...none, team: { CEO: 'X Y' } })).toEqual({
      leaders: [
        { role: 'CEO', name: 'X Y' },
        { role: 'CFO', name: 'A B' },
      ],
    });
  });

  it('merges the drafts into what is stored, keeping what the editor does not show', () => {
    expect(sameJson({ a: 1, b: [{ c: 2, d: undefined }] }, { b: [{ c: 2 }], a: 1 })).toBe(true);
    expect(sameJson({ a: 1 }, { a: '1' })).toBe(false);
    expect(withEnglish({ en: 'About', am: 'ስለ እኛ' }, 'About us')).toEqual({ en: 'About us', am: 'ስለ እኛ' });
    expect(withEnglish('Plain', 'New')).toBe('New');
    expect(withEnglish(undefined, 'New')).toEqual({ en: 'New' });

    // Figures: unchanged values keep their type; typed numbers are stored as numbers.
    expect(
      mergeFigures(
        { auto: true, values: { founded: 2017, onTimeHandovers: '8 / 8' } },
        { auto: false, values: { founded: '2017', projectsDelivered: '9', onTimeHandovers: '9 / 9' } },
      ),
    ).toEqual({ auto: false, values: { founded: 2017, projectsDelivered: 9, onTimeHandovers: '9 / 9' } });

    // Timeline: a stored year keeps its photo, stats and link; an added one opens the Projects page; none removed.
    const stored = [
      {
        year: '2017',
        label: { en: 'Founded', am: 'ተመሠረተ' },
        title: { en: 'T' },
        text: { en: 'X' },
        image: 'm1',
        stats: [1],
      },
    ];
    expect(
      mergeTimeline(stored, [
        { y: '2017', s: 'Founded', t: 'New title', x: 'X' },
        { y: '2028', s: 'Next', t: 'New milestone', x: 'Describe what happened.' },
      ]),
    ).toEqual([
      { ...stored[0], title: { en: 'New title' } },
      {
        year: '2028',
        label: { en: 'Next' },
        title: { en: 'New milestone' },
        text: { en: 'Describe what happened.' },
        stats: [],
        href: '/projects',
        linkLabel: { en: 'See our projects' },
      },
    ]);
    expect(mergeTimeline(stored, [])).toBeNull();

    // Leadership: a typed name replaces the placeholder; empty or bracketed stays "[Full name]"; roles must match.
    const team = [
      { role: { en: 'CEO' }, name: '[Full name]', responsibility: { en: 'R' } },
      { role: { en: 'CFO' }, name: 'Old Name' },
    ];
    expect(
      mergeLeadership(team, [
        { role: 'CEO', name: '  Hana Girma ' },
        { role: 'CFO', name: '' },
      ]),
    ).toEqual([
      { ...team[0], name: 'Hana Girma' },
      { ...team[1], name: '[Full name]' },
    ]);
    expect(mergeLeadership(team, [{ role: 'CEO', name: '' }])).toBeNull();
    expect(
      mergeLeadership(team, [
        { role: 'CFO', name: '' },
        { role: 'CEO', name: '' },
      ]),
    ).toBeNull();
  });
});
