// DOM-structure comparison for `pnpm qa`: the tag + class tree of an element (text, attributes and styles ignored),
// with runs of identical siblings collapsed so a different number of list items (data length) does not count.

export type DomNode = { tag: string; cls: string[]; children: DomNode[]; repeat?: number };

export type ExtractOptions = {
  /** Classes ignored everywhere (e.g. state set by scripts the reference does not run). */
  ignoreClasses: string[];
  /** Element names left out with their subtree (script, style…). Elements marked `data-qa-extra` (approved additions
   * to a design, such as the CRM sidebar's sign-out button) are always left out. */
  skipTags: string[];
  /** Elements left out with their subtree when they match one of these selectors (data-driven presence). */
  skipSelectors?: string[];
  /** Classes ignored only on elements that match a selector (data-driven state of one kind of element). */
  ignoreClassesIn?: Record<string, string[]>;
};

/**
 * Browser-side extractor, as source text: `page.evaluate` receives it as a string so the bundler's helpers (tsx adds
 * `__name(...)` wrappers to named functions) never end up in the page.
 * Call as `(${EXTRACT_DOM})(selector, options)`; resolves to a DomNode or null.
 */
export const EXTRACT_DOM = `function (selector, opts) {
  var root = document.querySelector(selector);
  if (!root) return null;
  function walk(el) {
    var ignored = opts.ignoreClasses;
    Object.keys(opts.ignoreClassesIn || {}).forEach(function (s) { if (el.matches(s)) ignored = ignored.concat(opts.ignoreClassesIn[s]); });
    var cls = Array.prototype.slice.call(el.classList).filter(function (c) { return ignored.indexOf(c) < 0; }).sort();
    var kids = Array.prototype.slice.call(el.children).filter(function (c) {
      return opts.skipTags.indexOf(c.tagName.toLowerCase()) < 0 && !c.hasAttribute('data-qa-extra')
        && !(opts.skipSelectors || []).some(function (s) { return c.matches(s); });
    });
    return { tag: el.tagName.toLowerCase(), cls: cls, children: kids.map(walk) };
  }
  return walk(root);
}`;

export const signature = (n: DomNode): string => n.tag + n.cls.map((c) => `.${c}`).join('');

const structureKey = (n: DomNode): string => `${signature(n)}(${n.children.map(structureKey).join(',')})`;

/** Collapses runs of structurally identical siblings into one node (with `repeat` = run length). */
export function collapse(node: DomNode): DomNode {
  const children: DomNode[] = [];
  for (const child of node.children.map(collapse)) {
    const prev = children[children.length - 1];
    if (prev && structureKey(prev) === structureKey(child)) prev.repeat = (prev.repeat ?? 1) + 1;
    else children.push({ ...child });
  }
  return { ...node, children };
}

const count = (n: DomNode): number => 1 + n.children.reduce((s, c) => s + count(c), 0);

/** Longest common subsequence of two signature lists → matched index pairs. */
function lcs(a: string[], b: string[]): [number, number][] {
  const dp = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const pairs: [number, number][] = [];
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] === b[j]) pairs.push([i++, j++]);
    else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) i++;
    else j++;
  }
  return pairs;
}

/**
 * Readable differences between the reference tree and ours (both collapsed first):
 *   `~ class  <path>: reference "a b" · ours "a c"`, `- missing  <path>` (in the reference only),
 *   `+ extra  <path>` (in ours only), `~ tag  <path>`.
 */
export function diffDom(reference: DomNode, ours: DomNode): string[] {
  const out: string[] = [];
  walk(collapse(reference), collapse(ours), signature(reference), out);
  return out;
}

function describe(n: DomNode): string {
  const size = count(n);
  return size > 1 ? `${signature(n)} (+${size - 1} inside)` : signature(n);
}

function walk(ref: DomNode, ours: DomNode, path: string, out: string[]) {
  if (ref.tag !== ours.tag) {
    out.push(`~ tag    ${path}: reference <${signature(ref)}> · ours <${signature(ours)}>`);
    return;
  }
  if (signature(ref) !== signature(ours)) {
    out.push(`~ class  ${path}: reference "${ref.cls.join(' ')}" · ours "${ours.cls.join(' ')}"`);
  }
  const a = ref.children;
  const b = ours.children;
  const pairs = lcs(a.map(signature), b.map(signature));
  const childPath = (n: DomNode, list: DomNode[]) => {
    const same = list.filter((x) => signature(x) === signature(n));
    const nth = same.length > 1 ? `[${same.indexOf(n) + 1}]` : '';
    return `${path} > ${signature(n)}${nth}`;
  };
  let i = 0;
  let j = 0;
  for (const [pi, pj] of [...pairs, [a.length, b.length] as [number, number]]) {
    // Unmatched runs before this anchor: pair same-tag elements (class differences), report the rest.
    const missing = a.slice(i, pi);
    const extra = b.slice(j, pj);
    while (missing.length && extra.length && missing[0]!.tag === extra[0]!.tag) {
      const r = missing.shift()!;
      const o = extra.shift()!;
      walk(r, o, childPath(r, a), out);
    }
    for (const r of missing) out.push(`- missing ${childPath(r, a)}  (${describe(r)})`);
    for (const o of extra) out.push(`+ extra   ${childPath(o, b)}  (${describe(o)})`);
    if (pi < a.length && pj < b.length) walk(a[pi]!, b[pj]!, childPath(a[pi]!, a), out);
    i = pi + 1;
    j = pj + 1;
  }
}

/** The tree as indented text (for debugging a page's structure). */
export function printDom(node: DomNode, depth = 0): string {
  const line = `${'  '.repeat(depth)}${signature(node)}${node.repeat ? ` ×${node.repeat}` : ''}`;
  return [line, ...node.children.map((c) => printDom(c, depth + 1))].join('\n');
}
