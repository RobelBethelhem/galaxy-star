// Projects' pure parts (src/lib/crm/projects.ts): the URL state, the design's wording (`ST`, the list's progress and
// availability, the payment plan's example, the building graphic and its floors line) and the handover's sort key.
import { describe, expect, it } from 'vitest';
import {
  STATUS_VIEW,
  budgetText,
  floorCells,
  floorsBuilt,
  floorsText,
  handoverSortOf,
  handoverText,
  leftText,
  milestoneDot,
  milestoneOfValue,
  parseProjectsQuery,
  planExample,
  previewProgress,
  progressText,
  projectsHref,
  slugOf,
  statusOfValue,
  unitsText,
} from '../../src/lib/crm/projects';

describe('the URL', () => {
  it('reads and writes the status tab, the project, the editor tab and the searches', () => {
    expect(
      parseProjectsQuery({
        status: 'coming-soon',
        project: 'Summit-Park-Residences',
        tab: 'list',
        q: ' Bole ',
        lq: 'Liya',
      }),
    ).toEqual({ status: 'coming_soon', project: 'summit-park-residences', tab: 'list', q: 'Bole', lq: 'Liya' });
    expect(parseProjectsQuery({ status: 'built', project: '../x', tab: 'gallery' })).toEqual({
      status: 'all',
      project: '',
      tab: 'construction',
      q: '',
      lq: '',
    });
    expect(projectsHref()).toBe('/admin/projects');
    expect(projectsHref({ status: 'sold_out', project: 'gerji-garden-apartments', tab: 'plan' })).toBe(
      '/admin/projects?status=sold-out&project=gerji-garden-apartments&tab=plan',
    );
    const q = parseProjectsQuery(new URLSearchParams(projectsHref({ tab: 'units', q: 'CMC' }).split('?')[1]));
    expect(q).toMatchObject({ tab: 'units', q: 'CMC' });
  });
});

describe('the design’s wording', () => {
  it('has the design’s status pills, colours and select values (`ST`)', () => {
    expect(STATUS_VIEW.under_construction).toMatchObject({ value: 'uc', pill: 'cp bl', color: '#9FB0FF' });
    expect(STATUS_VIEW.ready_to_move).toMatchObject({ value: 'rd', pill: 'cp ok', color: '#4BE39A' });
    expect(STATUS_VIEW.coming_soon).toMatchObject({ value: 'cs', pill: 'cp g', color: '#F3D48C' });
    expect(STATUS_VIEW.sold_out).toMatchObject({ value: 'so', pill: 'cp rd', color: '#FF9C9C' });
    expect(statusOfValue('rd')).toBe('ready_to_move');
    expect(statusOfValue('x')).toBeNull();
  });

  it('words a list row and the editor’s header', () => {
    expect(handoverText('under_construction', 'Q3 2027')).toBe('Handover Q3 2027');
    expect(handoverText('sold_out', 'Aug 2022')).toBe('Delivered Aug 2022');
    expect(progressText('under_construction', 48, null)).toBe('48% built');
    expect(progressText('coming_soon', 6, 'Jan 2027')).toBe('Launch Jan 2027');
    expect(leftText('under_construction', 38, 96)).toBe('38 / 96 left');
    expect(leftText('sold_out', 0, 84)).toBe('Sold out');
    expect(unitsText('under_construction', 38, 96)).toBe('96 units · 38 available');
    expect(unitsText('sold_out', 0, 84)).toBe('84 units · sold out');
    expect(previewProgress('under_construction', 48, null)).toEqual({ label: 'Construction progress', value: '48%' });
    expect(previewProgress('coming_soon', 6, 'Jan 2027')).toEqual({
      label: 'Registrations open',
      value: 'Launch Jan 2027',
    });
    expect(previewProgress('ready_to_move', 100, null)).toEqual({ label: 'Completed', value: '100%' });
  });

  it('gives the payment plan’s example as the design computes it', () => {
    // Sarbet Heights' studio: ETB 5.9M, 30 / 50 / 20, 8 installments.
    expect(planExample(5.9, 30, 50, 20, 8)).toBe('ETB 1,770,000 down, then 8 × ETB 368,750, 20% at handover');
    expect(planExample(null, 30, 50, 20, 8)).toBe('Not for sale');
  });

  it('draws the building and words its floors (`builtF`, `floorTxt`)', () => {
    expect(floorsBuilt(12, 7, 48, 48, false)).toBe(7);
    // The slider moves the floors built from the stored ratio, else the design's 20%–90% structure.
    expect(floorsBuilt(12, 7, 48, 60, true)).toBe(9);
    expect(floorsBuilt(20, 0, 0, 55, true)).toBe(10);
    expect(floorsBuilt(12, 7, 48, 100, true)).toBe(12);
    expect(floorCells(4, 2, true)).toEqual(['d', 'd', 'n', '']);
    expect(floorCells(3, 1, false)).toEqual(['d', '', '']);
    expect(floorsText('under_construction', 7, 12)).toBe('7 of 12 floors structurally complete');
    expect(floorsText('under_construction', 3, 3)).toBe('3 of 3 levels complete');
    expect(floorsText('coming_soon', 0, 14)).toBe('Pre-construction');
  });

  it('reads the milestones’ select values and dots', () => {
    expect(['d', 'n', 'p'].map(milestoneOfValue)).toEqual(['done', 'in_progress', 'planned']);
    expect(milestoneDot('d')).toBe('dt d');
    expect(milestoneDot('n')).toBe('dt n');
    expect(milestoneDot('p')).toBe('dt');
  });

  it('words a sign-up’s budget', () => {
    expect(budgetText(10_000_000, 12_000_000)).toBe('ETB 10–12M');
    expect(budgetText(null, 14_500_000)).toBe('ETB 14.5M');
    expect(budgetText(null, null)).toBe('—');
  });

  it('sorts a handover by its words, as the seed does', () => {
    expect(handoverSortOf('Q3 2027')).toBe(2027.3);
    expect(handoverSortOf('Jun 2025')).toBe(2025.2);
    expect(handoverSortOf('Dec 2025')).toBe(2025.4);
    expect(handoverSortOf('2029 (est.)')).toBe(2029.2);
    expect(handoverSortOf('soon')).toBeNull();
    expect(slugOf('Summit Park & Gardens')).toBe('summit-park-and-gardens');
  });
});
