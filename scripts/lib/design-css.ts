// Single definition of every stylesheet the app takes from the design handoff.
// Used by scripts/extract-design-css.ts (writes the copies) and scripts/check-css.ts (proves they are byte-identical).
//
// Everything works on Buffers so the copies match the handoff byte for byte (no newline or encoding changes).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CRM_SCREENS } from '../../src/lib/crm-screens.ts';

export { CRM_SCREENS };
export const ROOT = join(import.meta.dirname, '..', '..');
export const HANDOFF = join(ROOT, 'docs', 'design-handoff');
export const DESIGN_DIR = join(HANDOFF, 'design');

/** The 7 website pages. Each design loads gs-web.css plus a page <style> that is only `body{margin:0}`. */
export const SITE_PAGES = ['Main', 'Properties', 'Property', 'Projects', 'Diaspora', 'Insights', 'About'] as const;

/** Font stylesheet (scripts/fonts.ts) standing in for each CRM design's Google Fonts link. */
export const crmFontSheet = (slug: string) => (slug === 'website' ? 'fonts/crm-website.css' : 'fonts/crm.css');

/** Route-group folder holding a CRM screen's root layout. */
export const crmGroupDir = (slug: string) => join(ROOT, 'src', 'app', `(crm-${slug})`);

/** Whole-file copies of the handoff stylesheets. */
export const FILE_COPIES = [
  { from: 'assets/css/gs-web.css', to: 'src/styles/site/gs-web.css' },
  { from: 'assets/css/crm-tokens.css', to: 'src/styles/crm/crm-tokens.css' },
  { from: 'assets/css/crm-ui.css', to: 'src/styles/crm/crm-ui.css' },
] as const;

/** The only page-level CSS the website designs and the …Light wrappers carry. */
export const BODY_MARGIN_ONLY = Buffer.from('body{margin:0}');

export type ExpectedFile = { to: string; content: Buffer; origin: string };

export const designPath = (name: string) => join(DESIGN_DIR, `${name}.dc.html`);

/** Exact bytes between `<style>` and `</style>` for every style block in a design file. */
export function styleBlocks(html: Buffer): Buffer[] {
  const open = Buffer.from('<style>');
  const close = Buffer.from('</style>');
  const blocks: Buffer[] = [];
  let at = 0;
  for (;;) {
    const start = html.indexOf(open, at);
    if (start === -1) break;
    const end = html.indexOf(close, start + open.length);
    if (end === -1) throw new Error('unterminated <style>');
    blocks.push(html.subarray(start + open.length, end));
    at = end + close.length;
  }
  return blocks;
}

/** The stylesheets a design file links in its <head>, in order (file names only). */
export function stylesheetLinks(html: Buffer): string[] {
  const text = html.toString('utf8');
  return [...text.matchAll(/<link rel="stylesheet" href="\.\.\/assets\/css\/([^"]+)">/g)].map((m) => m[1]!);
}

function onlyStyle(name: string): Buffer {
  const blocks = styleBlocks(readFileSync(designPath(name)));
  if (blocks.length !== 1) throw new Error(`${name}.dc.html: expected exactly 1 <style> block, found ${blocks.length}`);
  return blocks[0]!;
}

/**
 * Every file under src/styles/ that must be byte-identical to the handoff, with its expected bytes.
 * Also asserts the assumptions the copies rely on, so a changed handoff fails loudly instead of silently.
 */
export function expectedFiles(): ExpectedFile[] {
  const out: ExpectedFile[] = FILE_COPIES.map(({ from, to }) => ({
    to,
    content: readFileSync(join(HANDOFF, from)),
    origin: from,
  }));

  // Website: all 7 pages share the same page <style>; it becomes src/styles/site/page.css.
  for (const page of SITE_PAGES) {
    for (const variant of [page, `${page}Light`]) {
      const css = onlyStyle(variant);
      if (!css.equals(BODY_MARGIN_ONLY)) {
        throw new Error(
          `${variant}.dc.html: page <style> is not just body{margin:0}; extend scripts/lib/design-css.ts`,
        );
      }
      const links = stylesheetLinks(readFileSync(designPath(variant)));
      if (links.join() !== 'gs-web.css')
        throw new Error(`${variant}.dc.html links ${links.join()}, expected gs-web.css`);
    }
  }
  out.push({ to: 'src/styles/site/page.css', content: onlyStyle('Main'), origin: 'design/Main.dc.html <style>' });

  // CRM: each dark design's <style> is the screen CSS. The …Light wrapper must add nothing but body{margin:0}.
  for (const { design, slug } of CRM_SCREENS) {
    const light = onlyStyle(`${design}Light`);
    if (!light.equals(BODY_MARGIN_ONLY)) {
      throw new Error(`${design}Light.dc.html has its own CSS; extend scripts/lib/design-css.ts`);
    }
    out.push({
      to: `src/styles/crm/screens/${slug}.css`,
      content: onlyStyle(design),
      origin: `design/${design}.dc.html <style>`,
    });
  }
  return out;
}

/**
 * The stylesheets a CRM screen's root layout must import, in order, as paths under src/styles/:
 * the self-hosted fonts, then exactly the design's <link rel="stylesheet"> files, then the screen's own <style>.
 */
export function crmScreenStylesheets(design: string, slug: string): string[] {
  const links = stylesheetLinks(readFileSync(designPath(design)));
  return [crmFontSheet(slug), ...links.map((l) => `crm/${l}`), `crm/screens/${slug}.css`];
}

/** What the website root layout and global-not-found must import, in order. */
export const SITE_STYLESHEETS = ['fonts/site.css', 'site/gs-web.css', 'site/page.css'];

/** The `@/styles/…` imports of a layout file, in order. */
export function styleImports(source: string): string[] {
  return [...source.matchAll(/^import '@\/styles\/([^']+)';$/gm)].map((m) => m[1]!);
}

/** The CRM screens without a design (src/app/(crm-auth): sign-in, two-step login, invitation, reset). */
export const CRM_AUTH_STYLESHEETS = ['fonts/crm.css', 'crm/crm-tokens.css', 'crm/crm-ui.css'];
