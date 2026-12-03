// The About page's pure logic (src/lib/site/about.ts) against About.dc.html renderVals(): the timeline's classes and
// opening year, the story's count, the meeting form's days and confirmation, the dialog's title.
import { describe, expect, it } from 'vitest';
import {
  applyTitle,
  heroLead,
  initialYearIndex,
  meetingConfirmation,
  meetingDays,
  storyRuleSentence,
  yearClass,
  type MeetingRules,
} from '../../src/lib/site/about';

const RULES: MeetingRules = { meetingDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'], daysShown: 6 };
const YEARS = ['2017', '2019', '2021', '2022', '2024', '2025', '2026', '2027'];
const labels = (now: string, rules = RULES) => meetingDays(Date.parse(now), rules).map((d) => `${d.dow} ${d.date}`);

describe('timeline', () => {
  it('marks the years up to the chosen one done, and the chosen one on (the design’s `years[].cls`)', () => {
    expect(YEARS.map((_, i) => yearClass(i, 6))).toEqual([
      'tl-y done',
      'tl-y done',
      'tl-y done',
      'tl-y done',
      'tl-y done',
      'tl-y done',
      'tl-y done on',
      'tl-y',
    ]);
    expect(yearClass(0, 0)).toBe('tl-y done on');
  });

  it('opens on the current year: 2026 in the design (`yr: 6`), the next one as the years go by', () => {
    expect(initialYearIndex(YEARS, 2026)).toBe(6);
    expect(initialYearIndex(YEARS, 2027)).toBe(7);
    expect(initialYearIndex(YEARS, 2030)).toBe(7);
    expect(initialYearIndex(YEARS, 2023)).toBe(3);
    expect(initialYearIndex(YEARS, 2010)).toBe(0);
  });
});

describe('story and hero copy', () => {
  it('counts the delivered projects as the design writes them', () => {
    expect(storyRuleSentence(8)).toBe(
      'Eight delivered projects later, that rule still shapes everything: titles are verified before a unit is ' +
        'listed, payment schedules are written into every contract, and buyers receive monthly construction updates ' +
        'until the day they collect their keys.',
    );
    expect(storyRuleSentence(1)).toMatch(/^One delivered project later, that rule still/);
    expect(storyRuleSentence(12)).toMatch(/^12 delivered projects later, that rule still/);
    expect(storyRuleSentence(0)).toMatch(/^That rule still shapes everything: /);
  });

  it('writes the founding year into the hero’s lead', () => {
    expect(heroLead('2017')).toBe(
      'Since 2017 we have developed residences, villas and offices across Addis Ababa, with verified titles, ' +
        'written payment schedules and handover dates we keep.',
    );
    expect(heroLead(null)).toMatch(/^We have developed residences/);
  });

  it('titles the application dialog by role, or as an open application', () => {
    expect(applyTitle('Sales advisor')).toBe('Apply · Sales advisor');
    expect(applyTitle(null)).toBe('Open application');
  });
});

describe('meeting days', () => {
  it('are the design’s six days on its Monday (2 Nov 2026, the QA runner’s clock)', () => {
    expect(labels('2026-11-02T09:00:00Z')).toEqual([
      'Mon 2 Nov',
      'Tue 3 Nov',
      'Wed 4 Nov',
      'Thu 5 Nov',
      'Fri 6 Nov',
      'Sat 7 Nov',
    ]);
    expect(meetingDays(Date.parse('2026-11-02T09:00:00Z'), RULES)[1]!.iso).toBe('2026-11-03');
  });

  it('start from today in Addis Ababa (UTC+3), skip Sundays and cross month ends', () => {
    // 22:30 UTC on Saturday 7 Nov is already Sunday 8 Nov in Addis Ababa.
    expect(labels('2026-11-07T22:30:00Z')).toEqual([
      'Mon 9 Nov',
      'Tue 10 Nov',
      'Wed 11 Nov',
      'Thu 12 Nov',
      'Fri 13 Nov',
      'Sat 14 Nov',
    ]);
    expect(labels('2026-11-28T08:00:00Z')).toEqual([
      'Sat 28 Nov',
      'Mon 30 Nov',
      'Tue 1 Dec',
      'Wed 2 Dec',
      'Thu 3 Dec',
      'Fri 4 Dec',
    ]);
    expect(meetingDays(Date.parse('2026-12-31T21:00:00Z'), RULES)[0]!.iso).toBe('2027-01-01');
  });

  it('follow the CRM’s days', () => {
    expect(labels('2026-11-02T09:00:00Z', { meetingDays: ['sat'], daysShown: 2 })).toEqual(['Sat 7 Nov', 'Sat 14 Nov']);
  });

  it('confirm as the design does (`vDoneText`)', () => {
    const [, tue] = meetingDays(Date.parse('2026-11-02T09:00:00Z'), RULES);
    expect(meetingConfirmation(false, tue!, 'Buying a home')).toBe(
      'We will confirm your visit on Tue 3 Nov about “buying a home” on WhatsApp.',
    );
    expect(meetingConfirmation(true, tue!, 'Partnership or media')).toBe(
      'We will confirm your video call on Tue 3 Nov about “partnership or media” on WhatsApp.',
    );
  });
});
