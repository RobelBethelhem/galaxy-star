// `pnpm dc:codemod <Design> [--out <file.tsx>]`  e.g. `pnpm dc:codemod Properties --out src/components/site/x.tsx`
// `pnpm dc:codemod --all`                          writes every design to tests/visual/.cache/codemod/ (smoke test)
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { designToTsx } from './codemod';
import { designNames, loadDesign } from './load';

const args = process.argv.slice(2);
const outAt = args.indexOf('--out');
const out = outAt >= 0 ? args[outAt + 1] : undefined;

if (args.includes('--all')) {
  const dir = join('tests', 'visual', '.cache', 'codemod');
  mkdirSync(dir, { recursive: true });
  for (const name of designNames()) writeFileSync(join(dir, `${name}.tsx`), designToTsx(loadDesign(name)));
  console.log(`Wrote ${designNames().length} files to ${dir}/`);
} else {
  const name = args.find((a) => !a.startsWith('--') && a !== out);
  if (!name) {
    console.error('Usage: pnpm dc:codemod <Design> [--out file.tsx] | --all');
    process.exit(1);
  }
  const tsx = designToTsx(loadDesign(name));
  if (out) {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, tsx);
    console.log(`Wrote ${out}`);
  } else process.stdout.write(tsx);
}
