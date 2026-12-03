// The website's editable wording: the lookup (src/lib/copy/text.ts), how the JSX runtime gives it to host elements
// (src/lib/copy/runtime.ts), the editor's list and changes (src/lib/crm/page-text.ts) and the list of the website's
// texts (scripts/copy-catalogue.ts → src/lib/copy/catalogue.generated.json, which must be up to date).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildCatalogue, CATALOGUE_FILE, catalogueJson, wordingIn } from '../../scripts/copy-catalogue';
import { carriesWording, reworded, withWording } from '../../src/lib/copy/runtime';
import { copyEntriesFor, copyKey, isWording, wordingOf } from '../../src/lib/copy/text';
import { draftChanges, matches, otherTexts, pagesOf, type PageTextData } from '../../src/lib/crm/page-text';

const map = new Map([
  ['Book a viewing', 'Arrange a visit'],
  ['Your name', 'Full name'],
  ['homes', 'residences'],
]);

describe('wordingOf', () => {
  it('replaces the exact text, keeping the spaces around it', () => {
    expect(wordingOf(map, 'Book a viewing')).toBe('Arrange a visit');
    expect(wordingOf(map, '  Book a viewing ')).toBe('  Arrange a visit ');
    expect(wordingOf(map, 'Book  a\n viewing')).toBe('Arrange a visit'); // inner whitespace as JSX collapses it
    expect(wordingOf(map, ' homes')).toBe(' residences');
  });
  it('leaves other text, numbers and symbols alone', () => {
    expect(wordingOf(map, 'Book a viewing today')).toBe('Book a viewing today');
    expect(wordingOf(map, 'book a viewing')).toBe('book a viewing');
    expect(wordingOf(map, '12 · 34')).toBe('12 · 34');
    expect(wordingOf(new Map(), 'Book a viewing')).toBe('Book a viewing');
    expect(isWording('—')).toBe(false);
    expect(isWording('አማ')).toBe(true);
    expect(copyKey('  a  b\n c ')).toBe('a b c');
  });
});

describe('copyEntriesFor', () => {
  const store = { en: { Hello: 'Hi', Bye: 'See you' }, am: { Hello: 'ሰላም', Empty: ' ' } };
  it('gives English its wordings, and Amharic its own over the English ones', () => {
    expect(new Map(copyEntriesFor(store, 'en'))).toEqual(
      new Map([
        ['Hello', 'Hi'],
        ['Bye', 'See you'],
      ]),
    );
    expect(new Map(copyEntriesFor(store, 'am'))).toEqual(
      new Map([
        ['Hello', 'ሰላም'],
        ['Bye', 'See you'],
      ]),
    );
    expect(copyEntriesFor(null, 'am')).toEqual([]);
  });
});

describe('the JSX runtime', () => {
  it('knows which host elements carry wording', () => {
    expect(carriesWording('h2', { children: 'Title' })).toBe(true);
    expect(carriesWording('p', { children: ['Showing ', 12, ' homes'] })).toBe(true);
    expect(carriesWording('input', { placeholder: 'Your name' })).toBe(true);
    expect(carriesWording('img', { alt: 'A tower', src: '/x.webp' })).toBe(true);
    expect(carriesWording('div', { className: 'card', children: 12 })).toBe(false);
    expect(carriesWording('span', { children: '·' })).toBe(false);
    expect(carriesWording('style', { children: '.a{color:red}' })).toBe(false);
    expect(carriesWording('script', { children: 'var a' })).toBe(false);
    expect(carriesWording(() => null, { children: 'Title' })).toBe(false);
  });
  it('rewords children and attributes, and returns the same props when nothing is published for them', () => {
    const props = { className: 'btn', children: 'Book a viewing' };
    expect(reworded(map, props)).toEqual({ className: 'btn', children: 'Arrange a visit' });
    expect(reworded(map, { children: ['12 ', 'homes', ' found'] })).toEqual({
      children: ['12 ', 'residences', ' found'],
    });
    expect(reworded(map, { placeholder: 'Your name', 'aria-label': 'Your name', name: 'Your name' })).toEqual({
      placeholder: 'Full name',
      'aria-label': 'Full name',
      name: 'Your name', // a field's name is not wording
    });
    const untouched = { children: 'Something else' };
    expect(reworded(map, untouched)).toBe(untouched);
    expect(reworded(new Map(), props)).toBe(props);
  });
  it('wraps only the elements with wording, keeping the key on the wrapper', () => {
    const calls: unknown[][] = [];
    const make = (...args: unknown[]) => (calls.push(args), { made: args }) as never;
    const jsx = withWording(make);
    jsx('div', { className: 'x' }, 'k1');
    expect(calls[0]).toEqual(['div', { className: 'x' }, 'k1']);
    jsx('h2', { children: 'Title' }, 'k2');
    const [type, props, key] = calls[1]!;
    expect(typeof type).toBe('function');
    expect(key).toBe('k2');
    expect(props).toMatchObject({ as: 'h2', props: { children: 'Title' } });
  });
});

describe('the editor', () => {
  const data: PageTextData = {
    pages: [
      { id: 'home', label: 'Home', groups: [{ name: 'Hero', texts: [{ text: 'Book a viewing', kind: 'text' }] }] },
      {
        id: 'about',
        label: 'About us',
        groups: [
          {
            name: 'Story',
            texts: [
              { text: 'Book a viewing', kind: 'text' },
              { text: 'Our story', kind: 'text' },
            ],
          },
        ],
      },
    ],
    store: { en: { 'Our story': 'How we began', 'Since 2009': 'From 2009' }, am: { 'Book a viewing': 'ጉብኝት ያስይዙ' } },
  };
  it('lists the published texts no page has, and where each text is', () => {
    expect(otherTexts(data)).toEqual(['Since 2009']);
    expect(pagesOf(data).get('Book a viewing')).toEqual(['Home', 'About us']);
  });
  it('sends only what differs from the published wordings', () => {
    expect(draftChanges(data.store, {})).toEqual([]);
    expect(
      draftChanges(data.store, {
        'Our story': { en: 'How we began', am: ' ታሪካችን ' }, // English unchanged, Amharic new
        'Book a viewing': { en: 'Book a viewing', am: '' }, // the design's own text is no rewording; Amharic removed
        'Since 2009': { en: '' }, // removed
        Untouched: { en: '' },
      }),
    ).toEqual([
      { text: 'Our story', am: 'ታሪካችን' },
      { text: 'Book a viewing', am: '' },
      { text: 'Since 2009', en: '' },
    ]);
  });
  it('searches the design’s text and the wordings', () => {
    expect(matches('began', 'Our story', data.store, {})).toBe(true);
    expect(matches('ጉብኝት', 'Book a viewing', data.store, {})).toBe(true);
    expect(matches('typed', 'Our story', data.store, { 'Our story': { en: 'Just typed' } })).toBe(true);
    expect(matches('nothing', 'Our story', data.store, {})).toBe(false);
  });
});

describe('the list of the website’s texts', () => {
  it('reads text, attributes, props and data from a component, and leaves code out', () => {
    const source = `
      const TABS = [{ id: 'buy', label: 'Buy a home' }, { id: 'rent', label: 'Rent' }];
      const LONG = 'A sentence split ' + 'over two lines.';
      export function Card({ n, open }: { n: number; open: boolean }) {
        return (
          <section className="card wide" data-x="Not text">
            <h2>
              Find a home
              in Addis
            </h2>
            <p>Showing {n} homes &amp; villas</p>
            <input className={open ? 'inp on' : 'inp'} placeholder="Your name" aria-label="Full name" />
            <img alt="A tower at dusk" src="/media/tower.webp" />
            <Field label="Phone / WhatsApp" name="phone" type="tel" />
            <button>{open ? 'Hide details' : 'Show details'}</button>
            <span style={{ fontSize: 'clamp(22px, 3vw, 36px)' }}>{n + ' of ' + n}</span>
          </section>
        );
      }`;
    expect(wordingIn('card.tsx', source).map((x) => `${x.kind}:${x.text}`)).toEqual([
      'text:Buy a home',
      'text:Rent',
      'text:A sentence split over two lines.',
      'text:Find a home in Addis',
      'text:Showing',
      'text:homes & villas',
      'hint:Your name',
      'label:Full name',
      'image:A tower at dusk',
      'label:Phone / WhatsApp',
      'text:Hide details',
      'text:Show details',
    ]);
  });
  it('is up to date (run `pnpm copy:extract` after changing the website’s wording)', () => {
    const catalogue = buildCatalogue();
    // Compared as a yes/no: the file is long.
    expect(catalogueJson(catalogue) === readFileSync(CATALOGUE_FILE, 'utf8')).toBe(true);
    const texts = catalogue.pages.flatMap((p) => p.groups.flatMap((g) => g.texts.map((x) => x.text)));
    expect(texts.length).toBeGreaterThan(800);
    for (const expected of ['From anywhere.', 'Buying from abroad, answered.', 'Talk to an advisor', 'Your name']) {
      expect(texts).toContain(expected);
    }
    expect(texts.filter((x) => /^[a-z-]+( [a-z-]+)*$/.test(x) && x.includes('-'))).toEqual([]); // no class lists
  });
});
