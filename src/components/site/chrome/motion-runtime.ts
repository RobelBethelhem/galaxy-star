// The motion layer's runtime, loaded on demand by <Motion> (desktop, fine pointer, no reduced motion).
// Ported from Main.dc.html (componentDidMount, onMove, onOut) with each page's settings (presets.ts).
import Lenis from 'lenis';
import type { MotionOptions } from './presets';
import { isDrawerOpen, setLenis, setRootIo } from './stores';

export function startMotion({ anchorOffset, frames, pointer }: MotionOptions): () => void {
  const cleanups: (() => void)[] = [];

  // Lenis 1.3.4 with the design's settings, only on viewports under 1300 px tall (as designed).
  if (window.innerHeight < 1300) {
    try {
      const lenis = new Lenis({ lerp: 0.09, smoothWheel: true, anchors: { offset: anchorOffset }, autoRaf: true });
      if (isDrawerOpen()) lenis.stop();
      setLenis(lenis);
      cleanups.push(() => {
        setLenis(null);
        lenis.destroy();
      });
    } catch {
      // as in the design: no smooth scrolling
    }
  }

  // One-shot reveals: `io` on the root hides `.reveal` (and `.frame`) until IntersectionObserver sets --in: 1.
  if ('IntersectionObserver' in window) {
    const selector = frames ? '.gs .reveal, .gs .frame' : '.gs .reveal';
    const io = new IntersectionObserver(
      (entries) =>
        entries.forEach((en) => {
          if (en.isIntersecting) {
            (en.target as HTMLElement).style.setProperty('--in', '1');
            io.unobserve(en.target);
          }
        }),
      { rootMargin: '0px 0px -10% 0px' },
    );
    const seen = new WeakSet<Element>();
    const observe = (el: Element) => {
      if (seen.has(el)) return;
      seen.add(el);
      io.observe(el);
    };
    setRootIo(true);
    // As the design (`setState({ io: true }, () => observe…)`): observe once the class is on the root.
    const frame = requestAnimationFrame(() => document.querySelectorAll(selector).forEach(observe));
    // Reveal targets rendered later (client-side updates) are observed too, so none stays hidden.
    const added = new MutationObserver((records) => {
      for (const record of records) {
        record.addedNodes.forEach((node) => {
          if (!(node instanceof Element)) return;
          if (node.matches(selector)) observe(node);
          node.querySelectorAll(selector).forEach(observe);
        });
      }
    });
    added.observe(document.body, { childList: true, subtree: true });
    cleanups.push(() => {
      cancelAnimationFrame(frame);
      added.disconnect();
      io.disconnect();
      setRootIo(false);
    });
  }

  // The root's pointer effects (Main only): View cursor position, hero tilt (--mx/--my) and magnetic buttons.
  const root = document.querySelector<HTMLElement>('.gs');
  if (pointer && root && window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
    let cursor: HTMLElement | null = null;
    let hero: HTMLElement | null = null;
    const onMove = (e: PointerEvent) => {
      cursor = cursor || root.querySelector<HTMLElement>('.cursor-view');
      if (cursor) {
        cursor.style.setProperty('--cx', `${e.clientX}px`);
        cursor.style.setProperty('--cy', `${e.clientY}px`);
      }
      hero = hero || root.querySelector<HTMLElement>('.ch-stage');
      if (hero) {
        hero.style.setProperty('--mx', (e.clientX / window.innerWidth - 0.5).toFixed(3));
        hero.style.setProperty('--my', (e.clientY / window.innerHeight - 0.5).toFixed(3));
      }
      const m = (e.target as Element | null)?.closest?.<HTMLElement>('[data-magnetic]');
      if (m) {
        const r = m.getBoundingClientRect();
        m.style.setProperty('--tx', `${((e.clientX - r.left - r.width / 2) * 0.25).toFixed(1)}px`);
        m.style.setProperty('--ty', `${((e.clientY - r.top - r.height / 2) * 0.35).toFixed(1)}px`);
      }
    };
    const onOut = (e: PointerEvent) => {
      const m = (e.target as Element | null)?.closest?.<HTMLElement>('[data-magnetic]');
      if (m && !m.contains(e.relatedTarget as Node | null)) {
        m.style.setProperty('--tx', '0px');
        m.style.setProperty('--ty', '0px');
      }
    };
    root.addEventListener('pointermove', onMove);
    root.addEventListener('pointerout', onOut);
    cleanups.push(() => {
      root.removeEventListener('pointermove', onMove);
      root.removeEventListener('pointerout', onOut);
    });
  }

  return () =>
    cleanups
      .splice(0)
      .reverse()
      .forEach((fn) => fn());
}
