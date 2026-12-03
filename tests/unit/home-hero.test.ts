// Home's hero copy (src/lib/site/home-hero.ts): the editor's fields read from the website's messages, and turned back
// into the hero's lines exactly as the messages render them, so publishing unchanged copy changes nothing on the page.
import { describe, expect, it } from 'vitest';
import { heroFromJson, heroLines, heroOf, heroTitle, sameHero } from '../../src/lib/site/home-hero';
import am from '../../messages/am.json';
import en from '../../messages/en.json';

/** A message line as the hero renders it: plain text, `<shine>` as the gold word. */
const asLine = (m: string) => {
  const shine = /<shine>(.*?)<\/shine>/.exec(m);
  if (!shine) return { text: m };
  const after = m.slice(shine.index + shine[0].length);
  return { text: m.slice(0, shine.index), shine: shine[1], ...(after && { after }) };
};

describe('heroOf + heroLines', () => {
  it('reproduces the English lines', () => {
    const copy = heroOf(en.Home);
    expect(copy).toMatchObject({ head: 'Live higher. Own with', accent: 'certainty.', tail: '', sep: ' ' });
    expect(heroLines(copy, 'en')).toEqual([en.Home.heroLine1, en.Home.heroLine2, en.Home.heroLine3].map(asLine));
    expect(heroTitle(copy)).toBe(en.Home.heroTitle);
  });
  it('reproduces the Amharic lines (the gold word inside the second line)', () => {
    const copy = heroOf(am.Home, en.Home);
    expect(copy).toMatchObject({ head: 'ከፍ ብለው ይኑሩ። በ', accent: 'እርግጠኝነት', sep: '', tail: ' ባለቤት ይሁኑ።' });
    expect(heroLines(copy, 'am')).toEqual([am.Home.heroLine1, am.Home.heroLine2].map(asLine));
    expect(heroTitle(copy)).toBe(am.Home.heroTitle);
  });
  it('splits an edited headline at its first sentence', () => {
    const copy = { ...heroOf(en.Home), head: 'Better homes. Built to last, owned with', accent: 'pride.' };
    expect(heroLines(copy, 'en')).toEqual([
      { text: 'Better homes.' },
      { text: 'Built to last, owned with' },
      { text: '', shine: 'pride.' },
    ]);
    expect(heroLines({ ...copy, head: 'One line only' }, 'en')).toEqual([
      { text: 'One line only' },
      { text: '', shine: 'pride.' },
    ]);
    expect(heroTitle(copy)).toBe('Better homes. Built to last, owned with pride.');
  });
  it('compares the fields the editor has', () => {
    const copy = heroOf(en.Home);
    expect(sameHero(copy, { ...copy, tail: 'x' })).toBe(true);
    expect(sameHero(copy, { ...copy, cta2: 'Visit us' })).toBe(false);
  });
});

describe('heroFromJson', () => {
  it('reads stored copy back and refuses incomplete copy', () => {
    const copy = heroOf(am.Home, en.Home);
    expect(heroFromJson(JSON.parse(JSON.stringify(copy)))).toEqual(copy);
    expect(heroFromJson({ ...copy, head: '' })).toBeNull();
    expect(heroFromJson({ kicker: 'x' })).toBeNull();
    expect(heroFromJson(null)).toBeNull();
  });
});
