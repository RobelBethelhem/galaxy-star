// Imports the owner's real project media (docs/real-media.md) as web copies: data/media/real/*.webp and its
// manifest.json, committed; the seed and scripts/media/apply-real.ts load them into the media library. The originals
// (297 MB) are never committed or modified.
//   pnpm media:real --source "C:\Users\…\galaxy star realstate gallary" [--python python]
// What is imported, and how each file is described, is REAL_CATALOGUE (scripts/media/real-media.ts). The sales kit's
// pages are rendered by scripts/media/real-gallery.py (PyMuPDF), run with `python -I`.
// Each copy is re-encoded like a CRM upload (src/server/media/upload.ts): upright, sRGB, at most 2560 px on its long
// side, WebP (quality 80), with every metadata block dropped. Running it again writes the same files.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import sharp from 'sharp';
import { ROOT } from '../lib/env.ts';
import { REAL_CATALOGUE, REAL_DIR, REAL_MANIFEST, SALES_KIT, type RealFile } from './real-media.ts';

const MAX_SIDE = 2560;
const QUALITY = 80;

const { values } = parseArgs({
  options: { source: { type: 'string' }, python: { type: 'string', default: 'python' } },
});
const source = values.source ?? process.env.REAL_GALLERY_SOURCE;
if (!source || !existsSync(source)) {
  console.error('Usage: pnpm media:real --source "<folder with the owner\'s photos and the sales kit>"');
  process.exit(1);
}

mkdirSync(REAL_DIR, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'gs-real-'));
try {
  // 1. The sales kit's pages → PNG (one Python run for all of them).
  const pages = REAL_CATALOGUE.flatMap((e) =>
    'kitPage' in e.source ? [`${e.source.kitPage}:${e.source.mode}:${e.name.replace(/\.webp$/, '')}`] : [],
  );
  const py = spawnSync(
    values.python!,
    ['-I', join(ROOT, 'scripts', 'media', 'real-gallery.py'), join(source, SALES_KIT), work, ...pages],
    { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' },
  );
  if (py.status !== 0) throw new Error(`real-gallery.py failed (${py.error?.message ?? `exit ${py.status}`})`);

  // 2. Every file → WebP without metadata.
  const manifest: RealFile[] = [];
  for (const e of REAL_CATALOGUE) {
    const input = 'file' in e.source ? join(source, e.source.file) : join(work, `${e.name.replace(/\.webp$/, '')}.png`);
    const { data, info } = await sharp(input, { failOn: 'error' })
      .rotate()
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .toColourspace('srgb')
      .webp({ quality: QUALITY })
      .toBuffer({ resolveWithObject: true });
    writeFileSync(join(REAL_DIR, e.name), data);
    manifest.push({
      file: e.name,
      group: e.group,
      alt: e.alt,
      web: e.web,
      width: info.width,
      height: info.height,
      bytes: data.byteLength,
      source: 'file' in e.source ? e.source.file : `Sales kit, page ${e.source.kitPage}`,
    });
    console.log(`${e.name.padEnd(36)} ${info.width}×${info.height}  ${Math.round(data.byteLength / 1024)} KB`);
  }

  // 3. Copies no longer in the catalogue go.
  const keep = new Set([...manifest.map((m) => m.file), 'manifest.json']);
  for (const f of readdirSync(REAL_DIR)) if (!keep.has(f)) unlinkSync(join(REAL_DIR, f));

  writeFileSync(REAL_MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
  const total = manifest.reduce((n, m) => n + m.bytes, 0) + statSync(REAL_MANIFEST).size;
  console.log(`\n${manifest.length} files, ${(total / 1024 / 1024).toFixed(1)} MB in data/media/real`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
