/** @jsxImportSource @/lib/copy */
// The shared website chrome around a page, in the designs' order:
//   div.progress · header.hdr · <page content> · footer · a.fab · div.cursor-view · <overlays> · div#mnav
// Server component: the menu and settings come from MySQL (cached, tags `menu` and `settings`); only the islands
// (nav keyboard, theme, language, drawer, motion) ship JavaScript.
//
//   <SitePage page="properties" overlays={<QuickView />}>…sections…</SitePage>
//
// `page` picks the design's chrome variant (presets.ts); any preset field can be overridden with a prop.
import type { ReactNode } from 'react';
import { getLocale } from 'next-intl/server';
import { getChromeSettings, getMenu } from '@/server/queries/menu';
import { hrefFor, type Locale } from '@/lib/site/l10n';
import { DrawerPanel } from './drawer-panel';
import { CompactFooter, MainFooter, PlainFooter } from './footer';
import { Header } from './header';
import { Motion } from './motion';
import { CHROME_PRESETS, type ChromePage, type ChromePreset } from './presets';

export type SitePageProps = Partial<ChromePreset> & {
  page: ChromePage;
  children: ReactNode;
  /** Page-level dialogs and bars the design places after the footer (quick view, compare tray, `div.mbar`…). */
  overlays?: ReactNode;
};

export async function SitePage({ page, children, overlays, ...overrides }: SitePageProps) {
  const preset: ChromePreset = { ...CHROME_PRESETS[page], ...overrides };
  const [locale, menu, settings] = await Promise.all([getLocale(), getMenu(), getChromeSettings()]);
  const lang = locale as Locale;
  const { footer } = preset;
  return (
    <>
      <div className="progress" aria-hidden="true" />
      <Header locale={lang} menu={menu} preset={preset} />
      {children}
      {footer.variant === 'main' && <MainFooter locale={lang} path={preset.path} social={settings.social} />}
      {footer.variant === 'compact' && <CompactFooter locale={lang} note={footer.note} />}
      {footer.variant === 'plain' && <PlainFooter locale={lang} path={preset.path} />}
      {preset.fab && (
        <a className="fab" href={hrefFor('/#contact', lang, preset.path)} aria-label="Chat with an advisor on WhatsApp">
          <svg
            width="28"
            height="28"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M20.5 11.6a8.5 8.5 0 0 1-12.6 7.5L3 20.5l1.5-4.6A8.5 8.5 0 1 1 20.5 11.6z" />
            <path d="M9 8.5c0 3.5 2.6 6.5 6.5 6.5l1-1.6-2-1-1 1c-1.2-.5-2.3-1.6-2.8-2.8l1-1-1-2z" />
          </svg>
        </a>
      )}
      {preset.cursor && (
        <div className="cursor-view" aria-hidden="true">
          View
        </div>
      )}
      {overlays}
      <DrawerPanel
        locale={lang}
        menu={menu}
        quickLinks={settings.quickLinks}
        contact={settings.contact}
        preset={preset}
      />
      <Motion {...preset.motion} />
    </>
  );
}
