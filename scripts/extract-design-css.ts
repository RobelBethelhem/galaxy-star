// Copies the handoff CSS into src/styles/, byte for byte:
//   - gs-web.css, crm-tokens.css, crm-ui.css (whole files)
//   - the website page <style> (body{margin:0}) → src/styles/site/page.css
//   - each CRM screen's <style> block → src/styles/crm/screens/<slug>.css
// Run `pnpm css:check` afterwards (CI runs it on every commit).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ROOT, expectedFiles } from './lib/design-css.ts';

for (const file of expectedFiles()) {
  const dest = join(ROOT, file.to);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, file.content);
  console.log(`${file.to.padEnd(44)} ${String(file.content.length).padStart(7)} B  ← ${file.origin}`);
}
