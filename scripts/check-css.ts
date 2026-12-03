// Fails (exit 1) unless:
//   1. every stylesheet under src/styles/ that comes from the handoff is byte-identical to its source, with no
//      unexpected file next to them (CLAUDE.md: "The CSS is used unchanged"), and
//   2. every root layout imports exactly the stylesheets its design file loads, in the same order
//      (CLAUDE.md: "Each CRM screen loads only the stylesheets its design file loads").
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import {
  CRM_AUTH_STYLESHEETS,
  CRM_SCREENS,
  ROOT,
  SITE_STYLESHEETS,
  crmGroupDir,
  crmScreenStylesheets,
  expectedFiles,
  styleImports,
} from './lib/design-css.ts';

const problems: string[] = [];
const expected = expectedFiles();

// 2. Root layouts load exactly their design's stylesheets.
const layouts: [string, string[]][] = [
  ['src/app/(site)/[locale]/layout.tsx', SITE_STYLESHEETS],
  ['src/app/global-not-found.tsx', SITE_STYLESHEETS],
  // The sign-in screens have no design: the CRM tokens and component classes only.
  ['src/app/(crm-auth)/layout.tsx', CRM_AUTH_STYLESHEETS],
  ...CRM_SCREENS.map(
    ({ design, slug }) =>
      [
        relative(ROOT, join(crmGroupDir(slug), 'layout.tsx')).replaceAll('\\', '/'),
        crmScreenStylesheets(design, slug),
      ] as [string, string[]],
  ),
];
for (const [file, want] of layouts) {
  const path = join(ROOT, file);
  if (!existsSync(path)) {
    problems.push(`missing root layout: ${file}`);
    continue;
  }
  const got = styleImports(readFileSync(path, 'utf8'));
  if (got.join() !== want.join()) {
    problems.push(`${file} imports [${got.join(', ')}], its design loads [${want.join(', ')}]`);
  }
}
// No other file may import design CSS (it would leak into a root layout that shouldn't have it).
const srcFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? srcFiles(p) : /\.(tsx?|css)$/.test(name) ? [p] : [];
  });
const layoutPaths = new Set(layouts.map(([f]) => join(ROOT, f)));
for (const file of srcFiles(join(ROOT, 'src'))) {
  if (layoutPaths.has(file) || file.includes(`${join('src', 'styles')}`)) continue;
  if (styleImports(readFileSync(file, 'utf8')).length) {
    problems.push(`${relative(ROOT, file)} imports design CSS; only root layouts may`);
  }
}
const expectedPaths = new Set(expected.map((f) => f.to));

for (const file of expected) {
  const path = join(ROOT, file.to);
  if (!existsSync(path)) {
    problems.push(`missing: ${file.to} (run pnpm css:extract)`);
    continue;
  }
  const actual = readFileSync(path);
  if (!actual.equals(file.content)) {
    let i = 0;
    while (i < Math.min(actual.length, file.content.length) && actual[i] === file.content[i]) i++;
    problems.push(
      `changed: ${file.to} differs from ${file.origin} at byte ${i} ` +
        `(${actual.length} B vs ${file.content.length} B). The design CSS must not be edited.`,
    );
  }
}

// Only the handoff copies (and generated files listed in .gitignore) may live in the copied folders.
const allowedExtra = new Set<string>();
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [relative(ROOT, p).replaceAll('\\', '/')];
  });
for (const dir of ['src/styles/site', 'src/styles/crm']) {
  if (!existsSync(join(ROOT, dir))) continue;
  for (const file of walk(join(ROOT, dir))) {
    if (!expectedPaths.has(file) && !allowedExtra.has(file)) {
      problems.push(`unexpected: ${file} (src/styles/site and src/styles/crm hold handoff copies only)`);
    }
  }
}

if (problems.length) {
  console.error(`CSS byte-identity check FAILED:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(
  `CSS check passed: ${expected.length} files byte-identical to docs/design-handoff/; ` +
    `${layouts.length} root layouts load exactly their design's stylesheets.`,
);
