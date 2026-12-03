// Parses a design file. Uses htmlparser2, not a spec HTML parser: the designs put `<sc-for>` directly inside `<tbody>`,
// which spec parsing would move out of the table ("foster parenting"). htmlparser2 keeps every element where it is
// written and keeps attribute case (`onClick`, `viewBox`).
import { parseDocument } from 'htmlparser2';
import type { ChildNode, Element } from 'domhandler';
import type { DcDocument, DcNode } from './types';

/** Whitespace-only text is meaningless (and invalid in React) directly inside these. */
const NO_WHITESPACE_TEXT = new Set(['table', 'thead', 'tbody', 'tfoot', 'tr', 'colgroup', 'select', 'optgroup']);

/** Template tags render no element of their own, so their children follow the enclosing element's rules. */
const TEMPLATE_TAGS = new Set(['sc-for', 'sc-if']);

const isElement = (n: ChildNode): n is Element => n.type === 'tag' || n.type === 'script' || n.type === 'style';
const textOf = (n: Element): string =>
  n.children.map((c) => ('data' in c && c.type === 'text' ? c.data : isElement(c) ? textOf(c) : '')).join('');

function find(nodes: ChildNode[], pred: (e: Element) => boolean): Element | undefined {
  for (const n of nodes) {
    if (!isElement(n)) continue;
    if (pred(n)) return n;
    const inner = find(n.children, pred);
    if (inner) return inner;
  }
  return undefined;
}

function convert(nodes: ChildNode[], parentTag: string): DcNode[] {
  const out: DcNode[] = [];
  for (const n of nodes) {
    if (n.type === 'text') {
      const text = n.data;
      if (!text.trim() && NO_WHITESPACE_TEXT.has(parentTag)) continue;
      out.push(text);
    } else if (isElement(n)) {
      const effectiveParent = TEMPLATE_TAGS.has(n.name) ? parentTag : n.name;
      out.push({ tag: n.name, attrs: Object.entries(n.attribs), children: convert(n.children, effectiveParent) });
    }
    // comments and processing instructions are dropped
  }
  return out;
}

function collectImports(nodes: DcNode[], into: Set<string>) {
  for (const n of nodes) {
    if (typeof n === 'string') continue;
    if (n.tag === 'dc-import') {
      const name = n.attrs.find(([k]) => k === 'name')?.[1];
      if (name) into.add(name);
    }
    collectImports(n.children, into);
  }
}

export function parseDesign(html: string, name: string): DcDocument {
  const doc = parseDocument(html, {
    lowerCaseTags: false,
    lowerCaseAttributeNames: false,
    recognizeSelfClosing: true,
    decodeEntities: true,
  });
  const head = find(doc.children, (e) => e.name === 'head');
  const xdc = find(doc.children, (e) => e.name === 'x-dc');
  if (!head || !xdc) throw new Error(`${name}.dc.html: missing <head> or <x-dc>`);
  const script = find(doc.children, (e) => e.name === 'script' && e.attribs.type === 'text/x-dc');
  if (!script) throw new Error(`${name}.dc.html: missing <script type="text/x-dc">`);

  const headEls = head.children.filter(isElement);
  const helmet = xdc.children.filter(isElement).find((e) => e.name === 'helmet');
  const helmetEls = helmet?.children.filter(isElement) ?? [];

  const props = JSON.parse(script.attribs['data-props'] ?? '{}') as Record<string, { default?: unknown }>;
  const defaultProps = Object.fromEntries(
    Object.entries(props)
      .filter(([k, v]) => !k.startsWith('$') && v && 'default' in v)
      .map(([k, v]) => [k, v.default]),
  );

  const root = convert(
    xdc.children.filter((n) => n !== helmet),
    'x-dc',
  );
  // Drop leading/trailing whitespace around the root markup.
  while (typeof root[0] === 'string' && !root[0].trim()) root.shift();
  while (typeof root.at(-1) === 'string' && !(root.at(-1) as string).trim()) root.pop();
  const imports = new Set<string>();
  collectImports(root, imports);

  return {
    name,
    title: textOf(headEls.find((e) => e.name === 'title') ?? ({ children: [] } as unknown as Element)),
    stylesheets: headEls.filter((e) => e.name === 'link' && e.attribs.rel === 'stylesheet').map((e) => e.attribs.href!),
    scripts: headEls
      .filter((e) => e.name === 'script' && e.attribs.src && !e.attribs.src.endsWith('support.js'))
      .map((e) => e.attribs.src!),
    helmet: {
      links: helmetEls.filter((e) => e.name === 'link').map((e) => e.attribs.href!),
      styles: helmetEls.filter((e) => e.name === 'style').map(textOf),
    },
    root,
    logic: textOf(script),
    defaultProps,
    imports: [...imports],
  };
}
