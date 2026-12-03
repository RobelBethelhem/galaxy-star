// Loads a design file and every design it mounts with <dc-import>, parsed (development tooling, Node only).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDesign } from './parse';
import type { DcDocument } from './types';

// Read at request time in development only; keep the file tracer from copying docs/ into the standalone output.
export const DESIGN_DIR = join(/*turbopackIgnore: true*/ process.cwd(), 'docs', 'design-handoff', 'design');

/** All 40 design files, by name (e.g. "Main", "MainLight", "CrmLeads"). */
export function designNames(): string[] {
  return readdirSync(/*turbopackIgnore: true*/ DESIGN_DIR)
    .filter((f) => f.endsWith('.dc.html'))
    .map((f) => f.slice(0, -'.dc.html'.length))
    .sort();
}

export function loadDesign(name: string): DcDocument {
  if (!/^[A-Za-z]+$/.test(name)) throw new Error(`Invalid design name "${name}"`);
  return parseDesign(readFileSync(join(/*turbopackIgnore: true*/ DESIGN_DIR, `${name}.dc.html`), 'utf8'), name);
}

/** The design plus everything it imports, keyed by name. */
export function loadDesignTree(name: string): Record<string, DcDocument> {
  const docs: Record<string, DcDocument> = {};
  const visit = (n: string) => {
    if (docs[n]) return;
    docs[n] = loadDesign(n);
    docs[n].imports.forEach(visit);
  };
  visit(name);
  return docs;
}
