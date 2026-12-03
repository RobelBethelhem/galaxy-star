// The pages' parts (src/lib/site/page-layout.ts): the registry the page editor and the website share, the order a
// page's parts render in with hidden and added parts, an added part's copy per language and its button's address.
import { describe, expect, it } from 'vitest';
import {
  ADDED_KEY,
  EMPTY_COPY,
  EMPTY_LAYOUT,
  LAYOUT_PAGES,
  PAGES,
  addedCopyFor,
  hideableKeys,
  isLayoutPage,
  renderOrder,
  validHref,
  type AddedPart,
  type PageLayout,
} from '../../src/lib/site/page-layout';

const added = (key: string, after: string, over: Partial<AddedPart> = {}): PageLayout['added'][number] => ({
  key,
  type: 'text',
  after,
  copy: { en: { ...EMPTY_COPY, title: 'Hello' }, am: { ...EMPTY_COPY } },
  href: '',
  image: null,
  visible: true,
  photo: null,
  ...over,
});

describe('the pages’ parts', () => {
  it('names every page’s parts once, with a selector, and keeps the first part of a page fixed', () => {
    expect(LAYOUT_PAGES).toHaveLength(9);
    for (const page of LAYOUT_PAGES) {
      const { parts, label } = PAGES[page];
      expect(label).not.toBe('');
      expect(new Set(parts.map((p) => p.key)).size, page).toBe(parts.length);
      expect(new Set(parts.map((p) => p.selector)).size, page).toBe(parts.length);
      for (const p of parts) {
        expect(p.key, page).toMatch(/^[a-z]+$/);
        expect(ADDED_KEY.test(p.key)).toBe(false);
        expect(p.selector).not.toBe('');
      }
      expect(parts[0]!.fixed, `${page}: its first part is always shown`).toBe(true);
    }
    expect(isLayoutPage('home')).toBe(true);
    expect(isLayoutPage('contact')).toBe(false);
    expect(hideableKeys('home')).toEqual([
      'ticker',
      'statement',
      'walk',
      'why',
      'properties',
      'band',
      'delivered',
      'plan',
      'insights',
    ]);
    expect(hideableKeys('project')).toEqual([]);
    // The full-screen sheets have a fixed layout.
    expect(LAYOUT_PAGES.filter((p) => !PAGES[p].canAdd)).toEqual(['project', 'article']);
  });

  it('renders a page’s own parts in order, without the hidden ones, the added ones after their part', () => {
    const own = (keys: string[]) => keys.map((k) => ({ own: k }));
    expect(renderOrder('diaspora', EMPTY_LAYOUT)).toEqual(
      own(['hero', 'journey', 'book', 'handover', 'paths', 'faq', 'banner']),
    );
    const layout: PageLayout = {
      hidden: ['book', 'faq'],
      added: [
        added('x-00000001', 'journey'),
        added('x-00000002', 'book'), // stays in its place when the part before it is hidden
        added('x-00000003', 'journey'),
        added('x-00000004', 'hero', { visible: false }),
        added('x-00000005', 'gone'), // its part no longer exists: last
      ],
    };
    expect(renderOrder('diaspora', layout)).toEqual([
      { own: 'hero' },
      { own: 'journey' },
      { added: 'x-00000001' },
      { added: 'x-00000003' },
      { added: 'x-00000002' },
      { own: 'handover' },
      { own: 'paths' },
      { own: 'banner' },
      { added: 'x-00000005' },
    ]);
  });

  it('shows an added part’s Amharic copy field by field, else the English', () => {
    const part = added('x-00000001', 'hero', {
      copy: {
        en: { kicker: 'New', title: 'Visit us', text: 'Open on Saturdays.', button: 'Plan a visit' },
        am: { kicker: '', title: 'ይጎብኙን', text: ' ', button: '' },
      },
    });
    expect(addedCopyFor(part, 'en')).toEqual(part.copy.en);
    expect(addedCopyFor(part, 'am')).toEqual({
      kicker: 'New',
      title: 'ይጎብኙን',
      text: 'Open on Saturdays.',
      button: 'Plan a visit',
    });
  });

  it('links a button to the website’s own pages or an https, tel or mailto address only', () => {
    for (const ok of [
      '',
      '/properties',
      '/projects/sarbet-heights',
      '/#contact',
      '#visit',
      'https://wa.me/251900000000',
    ]) {
      expect(validHref(ok), ok).toBe(true);
    }
    for (const ok of ['tel:+251911000000', 'mailto:sales@example.com']) expect(validHref(ok), ok).toBe(true);
    for (const bad of [
      'javascript:alert(1)',
      'http://example.com',
      '//evil.example',
      'properties',
      'https://',
      '/a b',
      'tel:+251 911 000 000',
      '/x"onclick="y',
      'data:text/html,x',
    ]) {
      expect(validHref(bad), bad).toBe(false);
    }
  });
});
