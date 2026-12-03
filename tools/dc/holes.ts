// Template holes: `{{name}}`, `{{item.field}}`, `{{ true }}` (HANDOFF §3).

const HOLE = /\{\{\s*([^{}]+?)\s*\}\}/g;
const SINGLE_HOLE = /^\{\{\s*([^{}]+?)\s*\}\}$/;

export type Scope = Record<string, unknown>;

/** The expression of a value that is exactly one hole (so its raw value — function, boolean… — is kept), else null. */
export function singleHole(raw: string): string | null {
  return SINGLE_HOLE.exec(raw)?.[1] ?? null;
}

export function hasHoles(raw: string): boolean {
  HOLE.lastIndex = 0;
  return HOLE.test(raw);
}

/** Every hole expression in a string, in order. */
export function holeExpressions(raw: string): string[] {
  return [...raw.matchAll(HOLE)].map((m) => m[1]!);
}

/** Evaluates a hole expression: a literal (`true`, `12`, `'x'`) or a dotted path into the scope. */
export function resolveHole(expr: string, scope: Scope): unknown {
  const e = expr.trim();
  if (e === 'true') return true;
  if (e === 'false') return false;
  if (e === 'null') return null;
  if (/^-?\d+(\.\d+)?$/.test(e)) return Number(e);
  if (/^'[^']*'$|^"[^"]*"$/.test(e)) return e.slice(1, -1);
  let value: unknown = scope;
  for (const key of e.split('.')) {
    if (value == null) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

/** Replaces every hole in a string; null, undefined and false render as nothing. */
export function interpolate(raw: string, scope: Scope): string {
  return raw.replace(HOLE, (_, expr: string) => {
    const v = resolveHole(expr, scope);
    return v == null || v === false ? '' : String(v);
  });
}

/** A string with holes as a JS template literal over `ref(expr)` (used by the codemod). */
export function toTemplateLiteral(raw: string, ref: (expr: string) => string): string {
  let out = '`';
  let last = 0;
  for (const m of raw.matchAll(HOLE)) {
    out += escapeTemplate(raw.slice(last, m.index));
    out += '${' + ref(m[1]!) + '}';
    last = m.index! + m[0].length;
  }
  return out + escapeTemplate(raw.slice(last)) + '`';
}

const escapeTemplate = (s: string) => s.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
