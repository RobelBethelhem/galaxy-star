// Turbopack loader for the design stylesheets (src/styles/**, byte-identical copies of the handoff CSS).
//
// Lightning CSS 1.33, which compiles every stylesheet in Next.js 16, keeps only the second of two declarations when a
// standard property is followed by its -webkit- twin: `backdrop-filter: blur(14px); -webkit-backdrop-filter:
// blur(14px)` came out as `-webkit-backdrop-filter: blur(14px)`, which Chrome and Firefox ignore, so every glass
// panel of the website and the CRM lost its blur. With the prefixed declaration first it keeps both.
//
// This swaps exactly those pairs (same property, same value) in the code handed to Lightning CSS. The files on disk
// stay untouched (pnpm css:check), and the result is the same in every browser: a browser that knows both
// declarations gets the same value either way.
'use strict';

const PAIR = /(^|[{;\s])([a-z-]+)\s*:\s*([^;{}]+?)\s*;(\s*)-webkit-\2\s*:\s*\3\s*(?=[;}])/g;

module.exports = function cssPrefixOrderLoader(source) {
  return String(source).replace(PAIR, '$1-webkit-$2:$3;$4$2:$3');
};
