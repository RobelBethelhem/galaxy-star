'use client';
/** @jsxImportSource @/lib/copy */
// The shared motion layer (Main.dc.html componentDidMount + the root's onPointerMove/onPointerOut): Lenis smooth
// scrolling, one-shot reveals, the View cursor and magnetic buttons. The scroll progress bar and the cinematic
// effects are CSS-only (gs-web.css) and need no JavaScript.
// Approved deviation (CLAUDE.md): the runtime is a separate chunk, downloaded only on desktops with a fine pointer
// (`(min-width: 1024px) and (pointer: fine)`) and never with prefers-reduced-motion. Phones never download it.
import { useEffect } from 'react';
import type { MotionOptions } from './presets';

const DESKTOP = '(min-width: 1024px) and (pointer: fine)';
const REDUCED = '(prefers-reduced-motion: reduce)';

export function Motion({ anchorOffset, frames, pointer }: MotionOptions) {
  useEffect(() => {
    if (!window.matchMedia(DESKTOP).matches || window.matchMedia(REDUCED).matches) return;
    let stop: (() => void) | undefined;
    let cancelled = false;
    import('./motion-runtime').then(({ startMotion }) => {
      if (!cancelled) stop = startMotion({ anchorOffset, frames, pointer });
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [anchorOffset, frames, pointer]);
  return null;
}
