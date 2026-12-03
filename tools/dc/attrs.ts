// HTML/SVG attributes in the designs → React props (shared by the reference renderer and the codemod).
// `class` → `className`, inline style strings → objects, kebab-case SVG attributes → camelCase, and so on.

/** HTML attributes whose React name differs (other than by the generic kebab → camel rule). */
const RENAMED: Record<string, string> = {
  class: 'className',
  for: 'htmlFor',
  tabindex: 'tabIndex',
  readonly: 'readOnly',
  maxlength: 'maxLength',
  minlength: 'minLength',
  colspan: 'colSpan',
  rowspan: 'rowSpan',
  autocomplete: 'autoComplete',
  autofocus: 'autoFocus',
  inputmode: 'inputMode',
  enterkeyhint: 'enterKeyHint',
  crossorigin: 'crossOrigin',
  datetime: 'dateTime',
  fetchpriority: 'fetchPriority',
  srcset: 'srcSet',
  novalidate: 'noValidate',
  spellcheck: 'spellCheck',
  contenteditable: 'contentEditable',
  'accept-charset': 'acceptCharset',
  'http-equiv': 'httpEquiv',
  referrerpolicy: 'referrerPolicy',
  allowfullscreen: 'allowFullScreen',
  frameborder: 'frameBorder',
  usemap: 'useMap',
  'xlink:href': 'xlinkHref',
  'xml:space': 'xmlSpace',
  'xml:lang': 'xmlLang',
};

/** Attributes that are true when present (`<input disabled>`). */
export const BOOLEAN_ATTRS = new Set([
  'disabled',
  'checked',
  'selected',
  'hidden',
  'required',
  'readOnly',
  'multiple',
  'autoFocus',
  'open',
  'noValidate',
  'allowFullScreen',
  'controls',
  'muted',
  'loop',
  'playsInline',
  'inert',
]);

/** Canvas editor hints (`hint-size`, `hint-placeholder-count`…): not part of the page. */
export const isEditorHint = (name: string) => name.startsWith('hint-');

/** The React prop name for a design attribute. */
export function reactPropName(name: string): string {
  if (RENAMED[name]) return RENAMED[name];
  if (name.startsWith('aria-') || name.startsWith('data-')) return name;
  if (/^on[A-Z]/.test(name)) return name; // the designs already write onClick, onChange…
  if (name.includes('-')) return name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
  return name;
}

/** Splits a CSS declaration list on `;` outside parentheses and quotes. */
function splitDeclarations(css: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < css.length; i++) {
    const c = css[i]!;
    if (quote) {
      if (c === quote && css[i - 1] !== '\\') quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ';' && depth === 0) {
      out.push(css.slice(start, i));
      start = i + 1;
    }
  }
  out.push(css.slice(start));
  return out.map((d) => d.trim()).filter(Boolean);
}

/** `font-size` → `fontSize`, `-webkit-mask` → `WebkitMask`, `-ms-x` → `msX`; custom properties stay as they are. */
export function cssPropName(prop: string): string {
  if (prop.startsWith('--')) return prop;
  const p = prop.toLowerCase();
  const camel = p.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
  if (p.startsWith('-ms-')) return camel.charAt(0).toLowerCase() + camel.slice(1);
  return camel;
}

/** An inline style string → `[reactName, value]` pairs, in order. */
export function parseStyle(css: string): [string, string][] {
  return splitDeclarations(css).flatMap((decl) => {
    const colon = decl.indexOf(':');
    if (colon < 1) return [];
    return [[cssPropName(decl.slice(0, colon).trim()), decl.slice(colon + 1).trim()] as [string, string]];
  });
}

/** True if the element binds a change handler, so `value`/`checked` are controlled (else they become defaults). */
export function hasChangeHandler(attrs: [string, string][]): boolean {
  return attrs.some(([n]) => n === 'onChange' || n === 'onInput');
}
