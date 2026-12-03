// tools/dc: the design parser, holes, attribute mapping and the codemod, over all 40 design files.
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { parseStyle, reactPropName } from '../../tools/dc/attrs';
import { designToTsx } from '../../tools/dc/codemod';
import { interpolate, resolveHole, singleHole } from '../../tools/dc/holes';
import { designNames, loadDesign } from '../../tools/dc/load';
import type { DcNode } from '../../tools/dc/types';
import { rewriteUrl } from '../../tools/dc/urls';

const names = designNames();
const walk = (nodes: DcNode[], visit: (n: Exclude<DcNode, string>, parent: string) => void, parent = '') => {
  for (const n of nodes) {
    if (typeof n === 'string') continue;
    visit(n, parent);
    walk(n.children, visit, n.tag);
  }
};

describe('parser', () => {
  it('finds all 40 design files', () => {
    expect(names).toHaveLength(40);
  });

  it.each(names)('parses %s', (name) => {
    const doc = loadDesign(name);
    expect(doc.logic).toMatch(/class Component extends DCLogic/);
    expect(doc.root.length).toBeGreaterThan(0);
    expect(doc.stylesheets.length).toBeGreaterThan(0);
    // The logic class compiles (syntax only: running it needs a browser).
    expect(() => new Function('DCLogic', `${doc.logic}\n;return Component;`)).not.toThrow();
    if (name.endsWith('Light')) expect(doc.imports).toEqual([name.slice(0, -'Light'.length)]);
  });

  it('keeps <sc-for> inside <tbody> (no HTML foster parenting)', () => {
    let found = false;
    walk(loadDesign('CrmPipeline').root, (n, parent) => {
      if (n.tag === 'sc-for' && parent === 'tbody') found = true;
    });
    expect(found).toBe(true);
  });

  it('keeps attribute case (onClick, viewBox)', () => {
    const attrs = new Set<string>();
    walk(loadDesign('Main').root, (n) => n.attrs.forEach(([k]) => attrs.add(k)));
    expect(attrs).toContain('onClick');
    expect(attrs).toContain('viewBox');
    expect(attrs).toContain('stroke-width');
  });
});

describe('holes', () => {
  const scope = { a: { b: 2 }, s: 'x', f: false };
  it('resolves paths and literals', () => {
    expect(resolveHole('a.b', scope)).toBe(2);
    expect(resolveHole(' true ', scope)).toBe(true);
    expect(resolveHole('missing.x', scope)).toBeUndefined();
    expect(singleHole('{{a.b}}')).toBe('a.b');
    expect(singleHole('x {{a.b}}')).toBeNull();
  });
  it('interpolates text, dropping null and false', () => {
    expect(interpolate('w: {{a.b}}% {{f}}{{nope}}', scope)).toBe('w: 2% ');
  });
});

describe('attributes', () => {
  it('maps names to React props', () => {
    expect(reactPropName('class')).toBe('className');
    expect(reactPropName('stroke-width')).toBe('strokeWidth');
    expect(reactPropName('aria-label')).toBe('aria-label');
    expect(reactPropName('onClick')).toBe('onClick');
  });
  it('parses inline styles, keeping url() and custom properties intact', () => {
    expect(
      parseStyle('font-family: Manrope, system-ui; background:url(data:a;b) center; --w: 3px; -webkit-mask: none'),
    ).toEqual([
      ['fontFamily', 'Manrope, system-ui'],
      ['background', 'url(data:a;b) center'],
      ['--w', '3px'],
      ['WebkitMask', 'none'],
    ]);
  });
  it('rewrites handoff asset paths and design links', () => {
    expect(rewriteUrl('../assets/img/gs-hero.jpg')).toBe('/dev/handoff/assets/img/gs-hero.jpg');
    expect(rewriteUrl('CrmLeadLight.dc.html#x')).toBe('/dev/design/CrmLeadLight#x');
  });
});

describe('codemod', () => {
  it.each(names)('emits valid TSX for %s', (name) => {
    const out = ts.transpileModule(designToTsx(loadDesign(name)), {
      reportDiagnostics: true,
      fileName: `${name}.tsx`,
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    });
    expect(out.diagnostics?.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')) ?? []).toEqual([]);
  });

  it('keeps tags, classes and copy', () => {
    const tsx = designToTsx(loadDesign('Main'));
    expect(tsx).toContain('className={v.rootCls}');
    expect(tsx).toContain('<header className="hdr">');
    expect(tsx).toContain('strokeWidth="2.6"');
    expect(tsx).toMatch(/\.map\(\(/);
  });
});
