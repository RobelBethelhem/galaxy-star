// The Leads inbox's pure parts: the URL state, the SLA chip (the design's slaOf()), and the times as the design writes
// them ("4 min ago", "today 10:02", "tomorrow 10:00").
import { describe, expect, it } from 'vitest';
import { DEFAULT_QUERY, cameFromPatch, cameFromValue, inboxHref, parseInboxQuery } from '../../src/lib/crm/leads-query';
import { addisAt, agoText, dueText, whenText } from '../../src/lib/crm/time';
import { slaView, type SlaSettings } from '../../src/server/leads/sla';

const NOW = new Date('2026-11-04T07:00:00.000Z'); // 10:00 in Addis Ababa
const MIN = 60_000;
const ON: SlaSettings = { enabled: true, firstResponseMin: 15, escalateMin: 30 };

describe('the inbox URL', () => {
  it('reads every filter and drops what it does not know', () => {
    expect(parseInboxQuery(new URLSearchParams(''))).toEqual(DEFAULT_QUERY);
    const q = parseInboxQuery({
      tab: 'prop',
      q: ' bole ',
      status: 'all',
      owner: 't:diaspora-desk',
      source: 'instagram',
      channel: 'paid_social',
      campaign: 'bole-sky-oct',
      sort: 'sla',
      lead: 'gs-000131',
      new: '1',
    });
    expect(q).toEqual({
      tab: 'prop',
      q: 'bole',
      status: 'all',
      owner: 't:diaspora-desk',
      source: 'instagram',
      channel: 'paid_social',
      campaign: 'bole-sky-oct',
      sort: 'sla',
      lead: 'GS-000131',
      create: true,
    });
    expect(parseInboxQuery({ tab: 'x', status: 'nope', owner: "u:'; drop", source: 'myspace', lead: 'GS-1' })).toEqual(
      DEFAULT_QUERY,
    );
  });

  it('writes only what differs from the default, and round-trips', () => {
    expect(inboxHref()).toBe('/admin/leads');
    const href = inboxHref({ tab: 'dia', status: 'nurture', lead: 'GS-000122', create: true });
    expect(href).toBe('/admin/leads?tab=dia&status=nurture&lead=GS-000122&new=1');
    expect(parseInboxQuery(new URL(href, 'http://x').searchParams)).toMatchObject({
      tab: 'dia',
      status: 'nurture',
      lead: 'GS-000122',
      create: true,
    });
  });

  it('keeps the three attribution filters in one "Came from" value', () => {
    expect(cameFromPatch('source:tiktok')).toEqual({ source: 'tiktok', channel: '', campaign: '' });
    expect(cameFromPatch('channel:paid_search')).toEqual({ source: '', channel: 'paid_search', campaign: '' });
    expect(cameFromPatch('campaign:diaspora_q4')).toEqual({ source: '', channel: '', campaign: 'diaspora_q4' });
    expect(cameFromPatch('source:nope')).toEqual({ source: '', channel: '', campaign: '' });
    expect(cameFromValue({ source: '', channel: '', campaign: 'sky_living_q4' })).toBe('campaign:sky_living_q4');
  });
});

describe('the SLA chip (the design’s slaOf)', () => {
  const lead = (minutesAgo: number, extra: Partial<Parameters<typeof slaView>[0]> = {}) => ({
    stage: 'new' as const,
    createdAt: new Date(NOW.getTime() - minutesAgo * MIN),
    firstResponseAt: null,
    nurture: false,
    ...extra,
  });

  it('counts down the 15-minute first response target', () => {
    expect(slaView(lead(4), ON, NOW)).toEqual({ cls: 'sla ok', text: '11 min left' });
    expect(slaView(lead(14), ON, NOW)).toEqual({ cls: 'sla warn', text: '1 min left' });
    expect(slaView(lead(22), ON, NOW)).toEqual({ cls: 'sla bad', text: 'Breached 7 min' });
    expect(slaView(lead(15 + 180), ON, NOW)).toEqual({ cls: 'sla bad', text: 'Breached 3 h' });
  });

  it('says Responded, Auto nurture or No target when no countdown applies', () => {
    expect(slaView(lead(60, { stage: 'contacted' }), ON, NOW)).toEqual({ cls: 'sla ok', text: 'Responded' });
    expect(slaView(lead(5, { firstResponseAt: NOW }), ON, NOW).text).toBe('Responded');
    expect(slaView(lead(5, { nurture: true }), ON, NOW)).toEqual({ cls: 'sla ok', text: 'Auto nurture' });
    expect(slaView(lead(5), { ...ON, enabled: false }, NOW)).toEqual({ cls: 'sla ok', text: 'No target' });
  });
});

describe('CRM times (Addis Ababa)', () => {
  it('writes ages as the design does', () => {
    expect(agoText(new Date(NOW.getTime() - 4 * MIN), NOW)).toBe('4 min ago');
    expect(agoText(new Date(NOW.getTime() - 125 * MIN), NOW)).toBe('2 h ago');
    expect(agoText(new Date('2026-11-03T12:00:00Z'), NOW)).toBe('Yesterday');
    expect(agoText(new Date('2026-11-01T12:00:00Z'), NOW)).toBe('3 days ago');
    expect(agoText(new Date('2026-10-12T12:00:00Z'), NOW)).toBe('12 Oct');
    expect(agoText(new Date('2025-09-15T08:00:00Z'), NOW)).toBe('15 Sep 2025');
  });

  it('writes journey steps and follow-ups', () => {
    const at = new Date('2026-11-04T07:02:00Z');
    expect(whenText(at, NOW)).toBe('today 10:02');
    expect(whenText(new Date('2026-11-04T07:09:00Z'), NOW, at)).toBe('10:09');
    expect(whenText(new Date('2026-11-03T15:40:00Z'), NOW)).toBe('yesterday 18:40');
    expect(dueText(addisAt(NOW, 0, '16:00'), NOW)).toBe('today 16:00');
    expect(dueText(addisAt(NOW, 1, '10:00'), NOW)).toBe('tomorrow 10:00');
    expect(addisAt(NOW, 1, '10:00').toISOString()).toBe('2026-11-05T07:00:00.000Z');
  });
});
