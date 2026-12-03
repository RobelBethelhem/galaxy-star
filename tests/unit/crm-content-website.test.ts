// Insights & newsroom and Home & pages: the pure parts (the design's wording and the section model). No database.
import { describe, expect, it } from 'vitest';
import { blockPreview, dateText, readMinutesOf, wordCount } from '../../src/lib/crm/content';

describe('CrmContent wording', () => {
  it('writes dates as the design does', () => {
    expect(dateText('2026-10-28')).toBe('28 Oct 2026');
    expect(dateText('2026-12-02')).toBe('2 Dec 2026');
    expect(dateText('')).toBe('');
  });

  it('shows a block as a one-line preview cut at a word', () => {
    expect(blockPreview('Ready-to-move homes sold first')).toBe('Ready-to-move homes sold first');
    const long =
      'Demand for ready-to-move homes stayed strong through the third quarter, while off-plan buyers focused on projects.';
    const preview = blockPreview(long);
    expect(preview.endsWith('…')).toBe(true);
    expect(preview.length).toBeLessThanOrEqual(81);
    expect(long.startsWith(preview.slice(0, -1))).toBe(true);
  });

  it('counts words and estimates the read time (at least 2 minutes) unless one is stored', () => {
    expect(wordCount('  one two   three ')).toBe(3);
    expect(wordCount('')).toBe(0);
    expect(readMinutesOf(null, 100)).toBe(2);
    expect(readMinutesOf(null, 1100)).toBe(5);
    expect(readMinutesOf(7, 100)).toBe(7);
  });
});
