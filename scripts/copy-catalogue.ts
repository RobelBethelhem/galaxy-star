// `pnpm copy:extract`: lists the website's wording for the CRM's "Page text" editor (Home & pages).
//
// The website's pages keep the design's copy in their markup. This script reads that markup (TypeScript's parser, no
// type checking) and writes every text a visitor can read or hear to src/lib/copy/catalogue.generated.json, grouped
// by page and by the component it is in, in source order:
// - the text between tags;
// - the placeholder, aria-label, alt and title attributes, and text given to a component as a prop;
// - text in expressions and in the components' data (labels, messages, lists).
// Text that is put together from data (`${count} homes`) cannot be listed as one text: its fixed parts are, when
// they are separate pieces of the markup. The editor's "Any other text" covers the rest.
//
// tests/unit/copy-catalogue.test.ts fails when the file is out of date.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import ts from 'typescript';
import { COPY_ATTRIBUTES, copyKey, isWording } from '../src/lib/copy/text';

export type CatalogueText = {
  /** The design's text: the key a wording is published under. */
  text: string;
  /** What it is: text on the page, a field's hint, a label read by screen readers, an image description. */
  kind: 'text' | 'hint' | 'label' | 'image';
};
export type CatalogueGroup = { name: string; texts: CatalogueText[] };
export type CataloguePage = { id: string; label: string; groups: CatalogueGroup[] };
export type Catalogue = { pages: CataloguePage[] };

const ROOT = join(import.meta.dirname, '..');
export const CATALOGUE_FILE = join(ROOT, 'src', 'lib', 'copy', 'catalogue.generated.json');

/** The pages, in the CRM's page tree order, and the folders whose components they show. */
const PAGES: { id: string; label: string; dirs: string[] }[] = [
  { id: 'home', label: 'Home', dirs: ['src/components/site/home', 'src/app/(site)/[locale]/page.tsx'] },
  {
    id: 'properties',
    label: 'Properties',
    dirs: ['src/components/site/properties', 'src/app/(site)/[locale]/properties/page.tsx'],
  },
  {
    id: 'property',
    label: 'Property page',
    dirs: ['src/components/site/property', 'src/app/(site)/[locale]/properties/[id]'],
  },
  {
    id: 'projects',
    label: 'Projects',
    dirs: ['src/components/site/projects', 'src/app/(site)/[locale]/projects/page.tsx'],
  },
  {
    id: 'project',
    label: 'Project page',
    dirs: ['src/components/site/project', 'src/app/(site)/[locale]/projects/[slug]'],
  },
  {
    id: 'diaspora',
    label: 'Diaspora & Investment',
    dirs: ['src/components/site/diaspora', 'src/app/(site)/[locale]/diaspora'],
  },
  {
    id: 'insights',
    label: 'Insights',
    dirs: ['src/components/site/insights', 'src/app/(site)/[locale]/insights/page.tsx'],
  },
  {
    id: 'article',
    label: 'Article page',
    dirs: ['src/components/site/article', 'src/app/(site)/[locale]/insights/[slug]'],
  },
  { id: 'about', label: 'About us', dirs: ['src/components/site/about', 'src/app/(site)/[locale]/about'] },
  { id: 'chrome', label: 'Header, menu & footer', dirs: ['src/components/site/chrome'] },
  {
    id: 'shared',
    label: 'Shared by several pages',
    dirs: [
      'src/components/site/street-map.tsx',
      'src/components/site/location-map.tsx',
      'src/components/site/media-image.tsx',
      'src/lib/site',
    ],
  },
];

/** Props that never hold wording, on any component. */
const NOT_WORDING_PROPS = new Set([
  'className',
  'class',
  'href',
  'id',
  'name',
  'type',
  'variant',
  'kind',
  'page',
  'as',
  'src',
  'slug',
  'path',
  'rel',
  'target',
  'role',
  'method',
  'action',
  'autoComplete',
  'inputMode',
  'htmlFor',
  'key',
  'mode',
  'size',
  'sizes',
  'tone',
  'icon',
  'form',
  'field',
  'value',
  'defaultValue',
  'pattern',
  'lang',
  'dir',
  'style',
  'viewBox',
  'd',
  'fill',
  'stroke',
  'points',
  'transform',
  'anchor',
  'source',
  'position',
  'align',
  'loading',
  'decoding',
  'fetchPriority',
  'crossOrigin',
  'accept',
  'enterKeyHint',
  'wrap',
  'scope',
  'headers',
  'media',
  'event',
  'qa',
]);
/** Object keys whose value is never wording. */
const NOT_WORDING_KEYS = new Set([
  ...NOT_WORDING_PROPS,
  'fontFamily',
  'font',
  'color',
  'background',
  'border',
  'display',
  'transition',
  'animation',
  'easing',
  'ease',
  'cursor',
  'filter',
  'boxShadow',
  'gridTemplateColumns',
  'gridTemplateRows',
  'gridTemplateAreas',
  'inset',
  'translate',
  'rotate',
  'scale',
  'content',
  'tag',
  'selector',
  'query',
  'param',
  'sort',
  'view',
  'status',
  'state',
  'code',
  'locale',
  'timeZone',
  'tz',
  'iso',
  'format',
  'unit',
  'currency',
  'weekday',
  'month',
  'day',
  'year',
  'hour',
  'minute',
  'second',
  'dateStyle',
  'timeStyle',
  'hourCycle',
  'numberingSystem',
  'notation',
  'behavior',
  'block',
  'inline',
  'rootMargin',
  'passive',
  'capture',
  'credentials',
  'cache',
  'redirect',
  'referrerPolicy',
  'utm_source',
  'utm_medium',
  'utm_campaign',
]);
/** Calls whose text arguments are never shown (lookups, events, storage, errors thrown at developers). */
const NOT_WORDING_CALLS =
  /^(require|import|hrefFor|localizeHref|track|getElementById|querySelector|querySelectorAll|closest|matches|addEventListener|removeEventListener|dispatchEvent|getItem|setItem|removeItem|getAttribute|setAttribute|removeAttribute|hasAttribute|toggleAttribute|add|remove|toggle|contains|includes|startsWith|endsWith|indexOf|split|join|replace|replaceAll|match|test|padStart|padEnd|get|set|has|delete|append|createElement|createElementNS|matchMedia|scrollIntoView|scrollTo|toLocaleString|toLocaleDateString|toLocaleTimeString|localeCompare|Error|TypeError|RangeError|RegExp|URL|URLSearchParams|Intl\..*|DateTimeFormat|NumberFormat|PluralRules|fetch|preload|notFound|redirect|setProperty|getPropertyValue|removeProperty|cx|clsx|console\..*)$/;

const KIND_OF_ATTRIBUTE: Record<string, CatalogueText['kind']> = {
  placeholder: 'hint',
  alt: 'image',
  'aria-label': 'label',
  title: 'label',
  'aria-roledescription': 'label',
  label: 'label',
};

/** Not wording, whatever its place: code, addresses, styles, formats. */
function looksLikeCode(s: string): boolean {
  return (
    /^(https?:|mailto:|tel:|\/|#|\.\.?\/|@\/|data:)/.test(s) || // addresses and paths
    /^[a-z][a-z0-9]*([-_.:/][a-z0-9]+)+$/.test(s) || // kebab, snake, dotted names, class names, event names
    (/^[a-z0-9-]+( [a-z0-9-]+)*$/.test(s) === true && /-/.test(s)) || // class lists ("btn btn-gold")
    /^[A-Z0-9_]+$/.test(s) || // CONSTANTS
    /^[a-z]+[A-Z][A-Za-z0-9]*$/.test(s) || // camelCase names
    /^[MmLlHhVvCcSsQqTtAaZz][\d\s.,MmLlHhVvCcSsQqTtAaZz-]+$/.test(s) || // SVG paths
    /^(rgb|rgba|hsl|hsla|var|calc|url|translate|rotate|scale|linear-gradient|radial-gradient|cubic-bezier)\(/.test(s) ||
    /^#[0-9a-fA-F]{3,8}$/.test(s) ||
    /^-?[\d.]+(px|rem|em|%|vh|vw|s|ms|deg|fr)?( -?[\d.]+(px|rem|em|%|vh|vw|s|ms|deg|fr)?)*$/.test(s) ||
    /(^|[ ,])(sans-serif|serif|monospace|system-ui)\b/.test(s) || // font lists
    /^\d+ \d+(px)? /.test(s) || // "600 12px Manrope…"
    (/^[a-z-]+: ?[^ ]/.test(s) && /;|^[a-z-]+: ?[a-z0-9#(-]/.test(s) && !/[A-Z]/.test(s)) || // CSS declarations
    /^[.:#[*>]/.test(s) || // CSS selectors
    /\[[a-z-]+\]|:not\(|var\(--| > /.test(s) ||
    /^(clamp|min|max|repeat|minmax)\(/.test(s) ||
    /^[A-Z][A-Za-z]+\/[A-Z][A-Za-z_]+$/.test(s) || // time zones
    /^(use client|use server|use strict)$/.test(s) ||
    /^[a-z]+\/[a-z0-9.+-]+$/.test(s) || // MIME types
    /^\([a-z-]+: ?[^)]+\)/.test(s) || // media queries
    /^[yMdHhmsEaz/:.,\- ]+$/.test(s) // date formats
  );
}

/** A text in the components' data or logic (not directly in the markup) that reads as wording. */
function readsAsWording(s: string): boolean {
  if (!isWording(s) || looksLikeCode(s)) return false;
  if (/[^\x00-\x7F]/.test(s)) return true; // Amharic, typographic quotes, dashes, arrows
  if (/^[a-z0-9]+( [a-z0-9]+)*$/.test(s)) return false; // names and class lists ("tab on")
  if (/\s/.test(s)) return /[A-Za-z]{2,}/.test(s); // several words
  return /^[A-Z][a-z]{2,}/.test(s) || /^[A-Z][a-z]+[.!?…:]?$/.test(s); // one capitalised word
}

/** JSX collapses a text's line breaks and the spaces around them (the React JSX transform's rule). */
function jsxText(raw: string): string {
  const lines = raw.split(/\r\n|\n|\r/);
  const kept: string[] = [];
  lines.forEach((line, i) => {
    let l = line.replace(/\t/g, ' ');
    if (i !== 0) l = l.replace(/^ +/, '');
    if (i !== lines.length - 1) l = l.replace(/ +$/, '');
    if (l) kept.push(l);
  });
  return decodeEntities(kept.join(' '));
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  middot: '·',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  rarr: '→',
  larr: '←',
  times: '×',
  copy: '©',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  bull: '•',
  check: '✓',
  deg: '°',
};
const decodeEntities = (s: string): string =>
  s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, name: string) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name] ?? whole;
  });

const words = (name: string): string =>
  name
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase());

function filesOf(entry: string): string[] {
  const full = join(ROOT, entry);
  if (/\.tsx?$/.test(entry)) return [full];
  return readdirSync(full, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && /\.tsx?$/.test(e.name) && !/\.(test|d)\.tsx?$/.test(e.name) && !NOT_COPY.has(e.name))
    .map((e) => join(e.parentPath, e.name))
    .sort();
}

/** Files of those folders whose text is the CRM's, not the website's (the page editor's names of the parts). */
const NOT_COPY = new Set([
  'page-layout.ts',
  'page-parts.tsx',
  'portrait-frame.ts',
  // The card groups the CRM manages as content: their texts are edited as the items they belong to.
  'content-lists.ts',
  'icons.ts',
]);

type Found = CatalogueText & { group: string };

/** The wording in one source file, in source order. */
export function wordingIn(fileName: string, source: string): Found[] {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const base = fileName
    .split(/[\\/]/)
    .pop()!
    .replace(/\.tsx?$/, '');
  const found: Found[] = [];
  const add = (raw: string, kind: CatalogueText['kind'], group: string) => {
    const text = copyKey(raw);
    if (text && isWording(text)) found.push({ text, kind, group });
  };

  /** The top-level function, component or constant a node is in: its group in the editor. */
  const groupOf = (node: ts.Node): string => {
    let name = '';
    for (let n: ts.Node | undefined = node; n && n.parent; n = n.parent) {
      if (n.parent.kind !== ts.SyntaxKind.SourceFile) continue;
      if (ts.isFunctionDeclaration(n) && n.name) name = n.name.text;
      else if (ts.isVariableStatement(n)) {
        const d = n.declarationList.declarations[0];
        if (d && ts.isIdentifier(d.name)) name = d.name.text;
      }
    }
    const file = words(base === 'page' ? 'page' : base);
    return name ? `${file} › ${words(name)}` : file;
  };

  const calleeName = (call: ts.CallExpression | ts.NewExpression): string => {
    const e = call.expression;
    if (ts.isIdentifier(e)) return e.text;
    if (ts.isPropertyAccessExpression(e)) {
      const owner = ts.isIdentifier(e.expression) ? e.expression.text : '';
      return owner === 'Intl' || owner === 'console' ? `${owner}.${e.name.text}` : e.name.text;
    }
    return '';
  };

  /** Is this literal a value that could be shown (not a key, a type, a comparison, an import or a lookup)? */
  const shownValue = (node: ts.Node): boolean => {
    let child: ts.Node = node;
    for (let p: ts.Node | undefined = node.parent; p; child = p, p = p.parent) {
      if (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isSatisfiesExpression(p)) continue;
      if (ts.isConditionalExpression(p)) {
        if (p.condition === child) return false;
        continue;
      }
      if (ts.isBinaryExpression(p)) {
        const op = p.operatorToken.kind;
        if (op === ts.SyntaxKind.PlusToken) return false; // joined texts are handled where the chain starts
        if (
          op === ts.SyntaxKind.BarBarToken ||
          op === ts.SyntaxKind.QuestionQuestionToken ||
          (op === ts.SyntaxKind.AmpersandAmpersandToken && p.right === child)
        )
          continue;
        return op === ts.SyntaxKind.EqualsToken && p.right === child;
      }
      if (ts.isTemplateSpan(p) || ts.isTemplateExpression(p)) return false; // put together from data
      if (ts.isArrayLiteralExpression(p)) continue;
      if (ts.isPropertyAssignment(p)) {
        if (p.name === child) return false;
        const key = ts.isIdentifier(p.name) || ts.isStringLiteral(p.name) ? p.name.text : '';
        if (NOT_WORDING_KEYS.has(key)) return false;
        continue;
      }
      if (ts.isObjectLiteralExpression(p)) continue;
      if (ts.isCallExpression(p) || ts.isNewExpression(p)) {
        if (p.expression === child) return false;
        return !NOT_WORDING_CALLS.test(calleeName(p));
      }
      if (ts.isJsxExpression(p)) {
        // A child of an element is shown; an attribute's expression only where the attribute holds wording.
        const attribute = p.parent;
        if (!ts.isJsxAttribute(attribute)) return true;
        const name = ts.isIdentifier(attribute.name) ? attribute.name.text : attribute.name.getText(file);
        if ((COPY_ATTRIBUTES as readonly string[]).includes(name)) return true;
        const tag = attribute.parent.parent.tagName.getText(file);
        return (/^[A-Z]/.test(tag) || tag.includes('.')) && !NOT_WORDING_PROPS.has(name) && !name.startsWith('data-');
      }
      if (ts.isJsxAttribute(p)) return false; // handled where the attribute is visited
      if (
        ts.isImportDeclaration(p) ||
        ts.isExportDeclaration(p) ||
        ts.isExternalModuleReference(p) ||
        ts.isLiteralTypeNode(p) ||
        ts.isTypeNode(p) ||
        ts.isCaseClause(p) ||
        ts.isElementAccessExpression(p) ||
        ts.isEnumMember(p) ||
        ts.isExpressionStatement(p) || // directives
        ts.isPropertySignature(p) ||
        ts.isPropertyDeclaration(p)
      )
        return false;
      return true;
    }
    return false;
  };

  const visit = (node: ts.Node): void => {
    if (ts.isJsxText(node)) {
      if (!node.containsOnlyTriviaWhiteSpaces) add(jsxText(node.text), 'text', groupOf(node));
      return;
    }
    if (ts.isJsxAttribute(node)) {
      const name = ts.isIdentifier(node.name) ? node.name.text : node.name.getText(file);
      const init = node.initializer;
      const literal =
        init && ts.isStringLiteral(init)
          ? init.text
          : init &&
              ts.isJsxExpression(init) &&
              init.expression &&
              (ts.isStringLiteral(init.expression) || ts.isNoSubstitutionTemplateLiteral(init.expression))
            ? init.expression.text
            : null;
      if (literal !== null) {
        const tag = node.parent.parent.tagName.getText(file);
        const isComponent = /^[A-Z]/.test(tag) || tag.includes('.');
        if ((COPY_ATTRIBUTES as readonly string[]).includes(name)) {
          add(decodeEntities(literal), KIND_OF_ATTRIBUTE[name] ?? 'label', groupOf(node));
        } else if (
          isComponent &&
          !NOT_WORDING_PROPS.has(name) &&
          !name.startsWith('data-') &&
          readsAsWording(literal)
        ) {
          add(literal, 'text', groupOf(node));
        }
        return;
      }
    }
    // 'a long text ' + 'split over lines': one text. With data in the chain it is put together when shown.
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const parts: string[] = [];
      const literal = (n: ts.Expression): boolean => {
        if (ts.isParenthesizedExpression(n)) return literal(n.expression);
        if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken)
          return literal(n.left) && literal(n.right);
        if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return parts.push(n.text) > 0;
        return false;
      };
      if (literal(node)) {
        const text = parts.join('');
        if (shownValue(node) && readsAsWording(text)) add(text, 'text', groupOf(node));
      }
      return;
    }
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const inMarkup = ts.isJsxExpression(node.parent);
      if (
        shownValue(node) &&
        (inMarkup ? isWording(node.text) && !looksLikeCode(node.text) : readsAsWording(node.text))
      ) {
        add(node.text, 'text', groupOf(node));
      }
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** The whole catalogue, from the source files. */
export function buildCatalogue(): Catalogue {
  const pages: CataloguePage[] = [];
  for (const page of PAGES) {
    const groups = new Map<string, CatalogueText[]>();
    const seen = new Set<string>();
    for (const fileName of page.dirs.flatMap(filesOf)) {
      const rel = relative(ROOT, fileName).split(sep).join('/');
      for (const { group, ...text } of wordingIn(rel, readFileSync(fileName, 'utf8'))) {
        if (seen.has(text.text)) continue;
        seen.add(text.text);
        groups.set(group, [...(groups.get(group) ?? []), text]);
      }
    }
    pages.push({ id: page.id, label: page.label, groups: [...groups].map(([name, texts]) => ({ name, texts })) });
  }
  return { pages };
}

export const catalogueJson = (c: Catalogue): string => `${JSON.stringify(c, null, 2)}\n`;

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const catalogue = buildCatalogue();
  writeFileSync(CATALOGUE_FILE, catalogueJson(catalogue));
  const count = (p: CataloguePage) => p.groups.reduce((n, g) => n + g.texts.length, 0);
  console.log(
    `Page text: ${catalogue.pages.reduce((n, p) => n + count(p), 0)} texts → src/lib/copy/catalogue.generated.json\n` +
      catalogue.pages.map((p) => `  ${p.label}: ${count(p)}`).join('\n'),
  );
}
