// Verifies docs/design-handoff/ against its SHA-256 manifest (docs/design-handoff.sha256.txt):
// every listed file must exist with the same hash, and no file may be added.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = join(import.meta.dirname, '..');
const handoff = join(root, 'docs', 'design-handoff');
const manifest = readFileSync(join(root, 'docs', 'design-handoff.sha256.txt'), 'utf8');

const listed = new Map<string, string>();
for (const line of manifest.split(/\r?\n/)) {
  const m = /^([0-9a-f]{64}) [ *]\.\/(.+)$/.exec(line.trim());
  if (m) listed.set(m[2]!, m[1]!);
}

const problems: string[] = [];
for (const [file, hash] of listed) {
  const path = join(handoff, file);
  if (!existsSync(path)) {
    problems.push(`missing: ${file}`);
    continue;
  }
  const actual = createHash('sha256').update(readFileSync(path)).digest('hex');
  if (actual !== hash) problems.push(`modified: ${file}`);
}

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [relative(handoff, p).replaceAll('\\', '/')];
  });
for (const file of walk(handoff)) if (!listed.has(file)) problems.push(`added: ${file}`);

if (problems.length) {
  console.error(`docs/design-handoff/ does NOT match its manifest:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(`docs/design-handoff/ matches its manifest (${listed.size} files).`);
