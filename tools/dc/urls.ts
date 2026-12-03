/** Handoff paths → the dev asset route; links between design files (`CrmLead.dc.html#x`) → the renderer. */
export function rewriteUrl(value: string): string {
  return value
    .replaceAll('../assets/', '/dev/handoff/assets/')
    .replace(/(^|[\s,])\.?\/?([A-Z][A-Za-z]+)\.dc\.html/g, '$1/dev/design/$2');
}
