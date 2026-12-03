'use client';
/** @jsxImportSource @/lib/copy */
// The design's root element (Main.dc.html: `<div class="{{rootCls}}" style="font-family: Manrope…; color: var(--ink)">`).
// It owns the root class so the theme (and `io`, set by the motion layer) survives client-side navigation and
// re-renders. The server renders "gs dark"; SITE_THEME_SCRIPT (its first child) switches to the saved theme before
// the first paint, and suppressHydrationWarning keeps React from reverting that during hydration.
import { usePathname } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { bootCapture, track } from '@/lib/attribution/track';
import { bootCurrency } from '@/lib/currency-boot';
import { useRootIo, useTheme } from './stores';

const ROOT_STYLE = { fontFamily: 'Manrope, system-ui, sans-serif', color: 'var(--ink)' } as const;

export function SiteRoot({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const io = useRootIo();
  const pathname = usePathname();
  // Lead source attribution (docs/lead-attribution.md §3): the visit capture loads on the first interaction (or once
  // the page has settled); every page (client-side navigations too) is a page view.
  useEffect(bootCapture, []);
  // The visitor's display currency (src/lib/currency-boot.ts): the converter loads only for one who chose one.
  useEffect(bootCurrency, []);
  useEffect(() => track('page_view'), [pathname]);
  return (
    <div className={`gs ${theme}${io ? ' io' : ''}`} style={ROOT_STYLE} suppressHydrationWarning>
      {children}
    </div>
  );
}
