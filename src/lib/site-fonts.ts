/**
 * Website font loading after the first paint (scripts/fonts.ts, docs/porting.md "Performance lessons").
 *
 * The weights no page shows above the fold (SITE_DEFERRED_FACES) are declared with the FontFace API once the page has
 * loaded and painted, or at the visitor's first interaction (pointer, key, touch, wheel, scroll), whichever comes
 * first, and at once when the URL has a #fragment (the page opens below the fold). Until then nothing on screen uses
 * them; afterwards the browser loads the ones the page uses, exactly as it would from @font-face rules (same files,
 * weights, unicode-ranges, `font-display: swap`). On wide screens (SITE_WIDE_MEDIA) the deferred faces some page shows
 * above the fold there (SITE_WIDE_FACES) are declared at once, before the first layout.
 *
 * At the same moment the other locale's Noto Sans Ethiopic subsets are loaded into memory, so the language switch (a
 * client-side navigation) renders its Amharic or "አማ" text without a font swap.
 *
 * `window.gsFontsReady` resolves when the deferred faces are declared and every font the page uses has loaded
 * (`pnpm qa` waits for it before its screenshots).
 *
 * The script is the same for both locales (it reads <html lang>) and runs once, on the page load: a language switch
 * re-mounts the layout without running it again (src/components/site/chrome/inline-script.tsx), and the faces it
 * declared stay in document.fonts.
 */
import { SITE_DEFERRED_FACES, SITE_ETHIOPIC_SUBSETS, SITE_WIDE_FACES, SITE_WIDE_MEDIA } from './fonts.generated';

export const SITE_FONTS_SCRIPT = `(function(){var w=window,d=document,F=w.FontFace,done=0,ok;w.gsFontsReady=new Promise(function(r){ok=r});
var E=['pointerdown','pointermove','keydown','touchstart','wheel','scroll'],S=${JSON.stringify(SITE_ETHIOPIC_SUBSETS)},D=${JSON.stringify(SITE_DEFERRED_FACES)},W=${JSON.stringify(SITE_WIDE_FACES)},wide=!!(F&&d.fonts&&w.matchMedia&&w.matchMedia(${JSON.stringify(SITE_WIDE_MEDIA)}).matches);
function add(f){d.fonts.add(new F(f[0],'url('+f[1]+') format("woff2")',{weight:String(f[2]),display:'swap',unicodeRange:f[3]}))}
function isW(f){return W.indexOf(f[1])>=0}
if(wide)try{D.filter(isW).forEach(add)}catch(e){}
function all(){if(done)return;done=1;E.forEach(function(t){w.removeEventListener(t,all,true)});
if(!F||!d.fonts)return;
try{D.forEach(function(f){if(!(wide&&isW(f)))add(f)});
w.gsWarmFonts=S[d.documentElement.lang==='am'?'en':'am'].map(function(u){var f=new F('gs-warm','url('+u+') format("woff2")');f.load().catch(function(){});return f})}catch(e){}}
function settle(){all();if(!d.fonts){ok();return}d.documentElement.getBoundingClientRect();d.fonts.ready.then(function(){ok()},function(){ok()})}
E.forEach(function(t){w.addEventListener(t,all,{capture:true,passive:true})});
if(location.hash.length>1)all();
function later(){requestAnimationFrame(function(){requestAnimationFrame(function(){setTimeout(settle,0)})})}
if(d.readyState==='complete')later();else w.addEventListener('load',later,{once:true})})();`;
