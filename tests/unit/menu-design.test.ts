// The seeded menu (data/navigation.json + scripts/seed-mappings.ts MENU_DESIGN + the icon registry) must reproduce
// the menu markup of Main.dc.html exactly: labels, captions, icons, photo cards, destinations, Amharic and drawer labels.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MENU_DESIGN } from '../../scripts/seed-mappings';
import { MENU_ICONS } from '../../src/lib/site/menu-icons';
import { loadDesign } from '../../tools/dc/load';
import type { DcNode } from '../../tools/dc/types';

type El = Exclude<DcNode, string>;
const els = (nodes: DcNode[]) => nodes.filter((n): n is El => typeof n !== 'string');
const attr = (n: El, name: string) => n.attrs.find(([k]) => k === name)?.[1];
const cls = (n: El) => attr(n, 'class') ?? '';
const text = (n: DcNode): string => (typeof n === 'string' ? n : n.children.map(text).join(''));
const decode = (s: string) => s.replace(/&amp;/g, '&');
function findAll(nodes: DcNode[], pred: (e: El) => boolean, out: El[] = []): El[] {
  for (const n of els(nodes)) {
    if (pred(n)) out.push(n);
    findAll(n.children, pred, out);
  }
  return out;
}

type JMenu = {
  label: string;
  kind: 'dropdown' | 'link';
  featureCard: { image: string; kicker: string; title: string } | null;
  columns: { title: string; links: { label: string; sub?: string; to: string }[] }[];
};
const nav = JSON.parse(
  readFileSync(join(process.cwd(), 'docs', 'design-handoff', 'data', 'navigation.json'), 'utf8'),
) as { menu: JMenu[] };

const main = loadDesign('Main');
const enNav = findAll(main.root, (e) => e.tag === 'div' && cls(e) === 'nav')[0]!;
const amNav = findAll(main.root, (e) => e.tag === 'div' && cls(e) === 'nav am')[0]!;

describe('menu seed vs Main.dc.html', () => {
  it('has the same top-level items, in order', () => {
    const items = els(enNav.children).map((n) => decode(text(n.tag === 'a' ? n : els(n.children)[0]!).trim()));
    expect(items).toEqual(nav.menu.map((m) => m.label));
  });

  for (const m of nav.menu.filter((x) => x.kind === 'dropdown')) {
    it(`reproduces the ${m.label} panel`, () => {
      const design = MENU_DESIGN[m.label]!;
      const item = els(enNav.children).find((n) => cls(n) === 'nv' && text(els(n.children)[0]!).trim() === m.label)!;
      const megaIn = findAll(item.children, (e) => cls(e) === 'mega-in')[0]!;
      const columns = els(megaIn.children).filter((e) => e.tag === 'div');
      expect(columns).toHaveLength(m.columns.length);
      m.columns.forEach((col, i) => {
        const el = columns[i]!;
        expect(text(findAll(el.children, (e) => e.tag === 'h6')[0]!)).toBe(col.title);
        const links = findAll(el.children, (e) => e.tag === 'a');
        expect(links).toHaveLength(col.links.length);
        col.links.forEach((link, j) => {
          const a = links[j]!;
          const [mi, body] = els(a.children);
          const label = decode(
            body!.children
              .filter((c) => typeof c === 'string')
              .join('')
              .trim(),
          );
          const sub = text(findAll(body!.children, (e) => e.tag === 'small')[0]!);
          expect(label).toBe(link.label);
          expect(design.sub?.[link.label] ?? link.sub).toBe(sub);
          expect(attr(a, 'data-go')).toBe(link.to);
          const icon = design.icons?.[link.label] as keyof typeof MENU_ICONS;
          const paths = findAll(mi!.children, (e) => e.tag === 'path').map((p) => attr(p, 'd'));
          expect(paths, link.label).toEqual([MENU_ICONS[icon]]);
        });
      });
      const card = findAll(megaIn.children, (e) => cls(e) === 'mf')[0]!;
      const img = findAll(card.children, (e) => e.tag === 'img')[0]!;
      const [kicker, title, cta] = els(card.children).filter((e) => e.tag !== 'img');
      expect(attr(card, 'data-go')).toBe(design.card!.to);
      expect(attr(img, 'src')).toBe(`../${m.featureCard!.image}`);
      expect(attr(img, 'style')).toBe(`object-position: ${design.card!.objectPosition}`);
      expect(text(kicker!)).toBe(m.featureCard!.kicker);
      expect(text(title!)).toBe(m.featureCard!.title);
      expect(text(cta!)).toBe(design.card!.cta);
    });
  }

  it('has the Amharic labels of the Amharic nav', () => {
    const labels = els(amNav.children).map((a) => text(a).trim());
    expect(labels).toEqual(nav.menu.map((m) => MENU_DESIGN[m.label]!.am));
  });

  it('has the drawer labels of the design (mlinks)', () => {
    const source = /mlinks: \[(.*?)\]\.map/.exec(main.logic)![1]!;
    const triples = [...source.matchAll(/\[[^,]+, '([^']+)', '([^']+)'\]/g)].map((m) => [m[1], m[2]]);
    expect(triples).toHaveLength(nav.menu.length);
    nav.menu.forEach((m, i) => {
      const [en, am] = triples[i]!;
      const design = MENU_DESIGN[m.label]!;
      expect(design.drawer ?? m.label).toBe(en);
      expect(design.am).toBe(am);
    });
  });

  it('uses every registered icon and nothing else', () => {
    const used = new Set(Object.values(MENU_DESIGN).flatMap((d) => Object.values(d.icons ?? {})));
    expect([...used].sort()).toEqual(Object.keys(MENU_ICONS).sort());
  });
});
