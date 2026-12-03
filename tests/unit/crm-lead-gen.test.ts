// Lead capture & campaigns' pure helpers (src/lib/crm/lead-gen.ts, the rule wording in src/server/lead-gen/screen.ts):
// the design's UTM slug, short codes, the builder's link, costs as the source report rounds them, months, the
// controlled vocabulary, and routing rules as "If … Then …" lines.
import { describe, expect, it } from 'vitest';
import {
  CODE_PATTERN,
  FORM_INVENTORY,
  INVENTORY_FORMS,
  LINK_MEDIUMS,
  LINK_SOURCES,
  codeOf,
  costPer,
  etbText,
  leadGenHref,
  monthLabel,
  utmQuery,
  utmSlug,
} from '../../src/lib/crm/lead-gen';
import { CAPTURE_FORMS } from '../../src/lib/capture-forms';
import { actionText, conditionText } from '../../src/server/lead-gen/screen';

describe('the UTM builder', () => {
  it('slugs as the design does and builds its link', () => {
    expect(utmSlug('Sky Living Nov')).toBe('sky_living_nov');
    expect(utmSlug('  Open house · Nov!  ')).toBe('open_house_nov');
    expect(utmQuery({ source: 'instagram', medium: 'paid_social', campaign: 'Sky Living Nov', content: '' })).toBe(
      '?utm_source=instagram&utm_medium=paid_social&utm_campaign=sky_living_nov',
    );
    expect(utmQuery({ source: 'tiktok', medium: 'bio_link', campaign: '', content: 'Reel Terrace' })).toBe(
      '?utm_source=tiktok&utm_medium=bio_link&utm_campaign=campaign&utm_content=reel_terrace',
    );
  });

  it('keeps the design’s sources and mediums first, then the additions', () => {
    expect(LINK_SOURCES.slice(0, 6)).toEqual(['instagram', 'facebook', 'tiktok', 'google', 'whatsapp', 'youtube']);
    expect(LINK_SOURCES).toEqual(expect.arrayContaining(['linkedin', 'telegram', 'x']));
    expect(LINK_MEDIUMS.slice(0, 5)).toEqual(['paid_social', 'organic_social', 'cpc', 'qr', 'bio_link']);
  });

  it('makes short codes from a placement', () => {
    expect(codeOf('TikTok bio')).toBe('tiktok-bio');
    expect(codeOf('Billboard · Bole Road ')).toBe('billboard-bole-road');
    expect(CODE_PATTERN.test('tiktok-bio')).toBe(true);
    expect(CODE_PATTERN.test('-x')).toBe(false);
    expect(CODE_PATTERN.test('a')).toBe(false);
  });
});

describe('costs and URLs', () => {
  it('rounds costs as the source report’s CSV does', () => {
    expect(costPer(120_000, 7)).toBe(17_143);
    expect(costPer(null, 7)).toBeNull();
    expect(costPer(120_000, 0)).toBeNull();
    expect(etbText(17_143)).toBe('ETB 17,143');
    expect(etbText(null)).toBe('—');
    expect(monthLabel('2026-11')).toBe('Nov 2026');
  });

  it('writes the URL state', () => {
    expect(leadGenHref({ form: 'general_enquiry' })).toBe('/admin/lead-capture');
    expect(leadGenHref({ form: 'brochure', campaign: 'new', links: 'archived' }, '#ce-h')).toBe(
      '/admin/lead-capture?form=brochure&campaign=new&links=archived#ce-h',
    );
  });

  it('lists only website forms that make a lead or subscriber', () => {
    for (const key of INVENTORY_FORMS) {
      expect(['lead', 'subscriber']).toContain(CAPTURE_FORMS[key].record);
      expect(FORM_INVENTORY[key].fields.length).toBeGreaterThan(0);
    }
    expect(INVENTORY_FORMS).not.toContain('manual');
  });
});

describe('routing rules as the design words them', () => {
  const teams = new Map([['diaspora-desk', { id: 'diaspora-desk', name: 'Diaspora desk', members: ['Yonas K.'] }]]);
  it('words conditions and actions', () => {
    expect(
      conditionText(
        { forms: ['diaspora_consultation'], page: '/diaspora', phoneOutside: '+251', match: 'any' },
        new Map(),
      ),
    ).toBe('form is Book a consultation, or page is /diaspora, or phone country code is not +251');
    expect(conditionText({}, new Map())).toBe('any website lead');
    expect(actionText({ mode: 'fixed', teamId: 'diaspora-desk' }, teams, new Map())).toBe('Diaspora desk');
    expect(actionText({ mode: 'round_robin', teamFromProject: true }, teams, new Map())).toBe(
      'Project team · round-robin',
    );
    expect(actionText({ mode: 'round_robin', teamId: 'diaspora-desk' }, teams, new Map())).toBe(
      'Round-robin · Yonas K.',
    );
  });
});
