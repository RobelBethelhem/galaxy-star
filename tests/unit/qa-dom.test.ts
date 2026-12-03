// The DOM-structure comparison behind `pnpm qa` (scripts/qa/dom.ts).
import { describe, expect, it } from 'vitest';
import { collapse, diffDom, type DomNode } from '../../scripts/qa/dom';

const n = (tag: string, cls: string[] = [], children: DomNode[] = []): DomNode => ({ tag, cls, children });
const link = () => n('a', [], [n('span', ['mi'], [n('svg', [], [n('path')])]), n('span', [], [n('small')])]);

describe('qa DOM diff', () => {
  it('collapses runs of identical siblings, so list length does not count', () => {
    const a = n('div', ['ml'], [link(), link(), link()]);
    const b = n('div', ['ml'], [link(), link(), link(), link(), link()]);
    expect(collapse(a).children).toHaveLength(1);
    expect(diffDom(a, b)).toEqual([]);
  });

  it('reports class, missing and extra elements with a readable path', () => {
    const ref = n('header', ['hdr'], [n('div', ['hdr-in'], [n('a', ['brand']), n('nav', ['nav-main']), n('button')])]);
    const ours = n('header', ['hdr'], [n('div', ['hdr-in'], [n('a', ['brand', 'x']), n('nav', ['nav-main']), n('i')])]);
    expect(diffDom(ref, ours)).toEqual([
      '~ class  header.hdr > div.hdr-in > a.brand: reference "brand" · ours "brand x"',
      '- missing header.hdr > div.hdr-in > button  (button)',
      '+ extra   header.hdr > div.hdr-in > i  (i)',
    ]);
  });

  it('compares nested structure', () => {
    const ref = n('div', [], [n('p', [], [n('b')])]);
    const ours = n('div', [], [n('p', [], [n('b'), n('i')])]);
    expect(diffDom(ref, ours)).toEqual(['+ extra   div > p > i  (i)']);
  });
});
