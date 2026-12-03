// Home's hero copy (Main.dc.html `section.cine-hero`), as the CRM's Home & pages screen edits it and the website renders
// it. Browser-safe and pure: the CRM island, src/server/website/* and src/components/site/home/hero.tsx share it.
//
// The editor (design/CrmWebsite.dc.html) has a two-field headline: the words before the gold word, and the gold word.
// The website's messages (messages/{en,am}.json "Home") split the same headline into the hero's animated lines:
// English "Live higher." / "Own with" / "<shine>certainty.</shine>"; Amharic two lines, the first sentence, then the rest
// with the gold word inside it (joined to the word before it, and followed by more words). `heroOf` reads the messages
// into the editor's fields (keeping what has no field: the words after the gold word, and whether a space comes before
// it), and `heroLines` turns the fields back into the lines, so unchanged copy renders exactly as the messages do.
// (No Ethiopic characters in this file: scripts/fonts.ts subsets the English pages' Ethiopic font from src/lib.)

export type Lang = 'en' | 'am';

export type HeroCopy = {
  kicker: string;
  /** The headline's words before the gold word ("Live higher. Own with"). */
  head: string;
  /** The gold word ("certainty."). */
  accent: string;
  body: string;
  cta1: string;
  cta2: string;
  cta3: string;
  /** What follows the gold word, as stored (the Amharic headline's last words; none in English). No field in the editor. */
  tail?: string;
  /** '' when the gold word is joined to the word before it (the Amharic prefix "be-"); a space otherwise. */
  sep?: string;
};

/** One animated line of the headline: plain words, then the gold word and what follows it. */
export type HeroLine = { text: string; shine?: string; after?: string };

/** The hero's message keys (messages/{en,am}.json "Home") the editor's fields come from. */
type HeroMessages = Partial<Record<string, string>>;

export const HERO_LIMITS = { kicker: 80, head: 100, accent: 40, body: 400, cta: 40, tail: 60 } as const;

/** The hero's copy from the website's messages: "Live higher. Own with" + gold "certainty.". */
export function heroOf(m: HeroMessages, fallback: HeroMessages = {}): HeroCopy {
  const get = (k: string) => m[k] ?? fallback[k] ?? '';
  // The lines come from one language (Amharic has two, English three): never mix them.
  const src = m.heroLine1 !== undefined ? m : fallback;
  const lines = [src.heroLine1, src.heroLine2, src.heroLine3].filter(Boolean).join(' ');
  const shine = /<shine>(.*?)<\/shine>/.exec(lines);
  const before = shine ? lines.slice(0, shine.index) : lines;
  const after = shine ? lines.slice(shine.index + shine[0].length) : '';
  return {
    kicker: get('heroKicker'),
    head: before.replace(/<[^>]+>/g, '').trim(),
    accent: shine?.[1] ?? '',
    body: get('heroBody'),
    cta1: get('heroFind'),
    cta2: get('heroBook'),
    cta3: get('heroWhatsApp'),
    tail: after.replace(/<[^>]+>/g, ''),
    sep: shine && !/\s$/.test(before) && before.trim() ? '' : ' ',
  };
}

/** The headline's first sentence and the rest ("Live higher." + "Own with"). */
function splitHead(head: string): [string, string] {
  const h = head.trim();
  // A sentence ends at . ! ? or the Ethiopic full stop (code point 0x1362), followed by a space and more words.
  for (let i = 0; i < h.length; i++) {
    if (!'.!?'.includes(h[i]!) && h.charCodeAt(i) !== 0x1362) continue;
    const rest = h.slice(i + 1);
    if (/^\s+\S/.test(rest)) return [h.slice(0, i + 1), rest.trim()];
  }
  return [h, ''];
}

/**
 * The hero's animated lines for the copy: English has three (the first sentence, the rest, the gold word on its own),
 * Amharic two (the first sentence, then the rest with the gold word inside it), as the design draws them.
 */
export function heroLines(copy: HeroCopy, lang: Lang): HeroLine[] {
  const [first, rest] = splitHead(copy.head);
  const tail = copy.tail ?? '';
  const sep = copy.sep ?? ' ';
  const lines: HeroLine[] = [];
  if (first) lines.push({ text: first });
  if (lang === 'en') {
    if (rest) lines.push({ text: rest });
    if (copy.accent || tail.trim()) lines.push({ text: '', shine: copy.accent || undefined, after: tail || undefined });
  } else if (rest || copy.accent || tail.trim()) {
    lines.push({
      text: rest && copy.accent ? rest + sep : rest,
      shine: copy.accent || undefined,
      after: tail || undefined,
    });
  }
  return lines;
}

/** The headline as one sentence (the h1's accessible name): "Live higher. Own with certainty.". */
export function heroTitle(copy: HeroCopy): string {
  const head = copy.head.trim();
  return `${head}${head && copy.accent ? (copy.sep ?? ' ') : ''}${copy.accent}${copy.tail ?? ''}`.trim();
}

/** Same copy (what the editor shows and what the website renders)? */
export function sameHero(a: HeroCopy, b: HeroCopy): boolean {
  return (['kicker', 'head', 'accent', 'body', 'cta1', 'cta2', 'cta3'] as const).every((k) => a[k] === b[k]);
}

/** Stored copy (page_sections `home`/`hero` content `copy.<lang>`) read back, or null when it is not complete. */
export function heroFromJson(v: unknown): HeroCopy | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const s = (k: string) => (typeof o[k] === 'string' ? (o[k] as string) : null);
  const kicker = s('kicker');
  const head = s('head');
  const accent = s('accent');
  const body = s('body');
  const cta1 = s('cta1');
  const cta2 = s('cta2');
  const cta3 = s('cta3');
  if (kicker === null || !head || accent === null || body === null || !cta1 || !cta2 || !cta3) return null;
  return { kicker, head, accent, body, cta1, cta2, cta3, tail: s('tail') ?? '', sep: s('sep') === '' ? '' : ' ' };
}
