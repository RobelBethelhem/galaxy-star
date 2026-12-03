/** @jsxImportSource @/lib/copy */
// `header.hdr` from the website designs (Main.dc.html lines 19-57): logo, the menu (mega menu in English, the
// Amharic nav under /am), EN/አማ switch, theme toggle, the page's primary button and the menu button.
import type { CSSProperties } from 'react';
import type { MenuItem } from '@/server/queries/menu';
import { MediaImage } from '@/components/site/media-image';
import { hrefFor, localizeHref, pickL10n, type Locale } from '@/lib/site/l10n';
import { ChromeLink } from './chrome-link';
import { CurrencySelect } from './currency-select';
import { LangSwitch } from './lang-switch';
import { MegaPanel } from './mega-panel';
import { MenuButton } from './menu-button';
import { NavMain } from './nav-main';
import { SECTION_ROUTES, type ChromePreset, type NavSection } from './presets';
import { ThemeButton } from './theme-button';

const isCurrent = (item: MenuItem, current: NavSection | undefined) =>
  !!current && item.href === SECTION_ROUTES[current];

/**
 * The two theme versions of the horizontal logo (CSS shows one): the design's plain <img>s, with an optimised srcset
 * (the files are 1281 px wide and shown 173–228 px wide; 50 KB each as PNG). `sizes` follows the CSS height:
 * header 50 px (38 px up to 680 px), drawer 40 px, compact footer 44 px. Off-screen copies load lazily.
 * The light-theme logo is not preloaded (fetchpriority="low"): the site opens dark unless the visitor chose light, and
 * the preload competed with the hero photo. In the light theme it still loads from its <img> at the top of the page.
 */
export function BrandLockup({
  sizes = '(max-width: 680px) 173px, 228px',
  lazy = false,
  style,
}: {
  sizes?: string;
  lazy?: boolean;
  style?: CSSProperties;
}) {
  const loading = lazy ? 'lazy' : undefined;
  return (
    <>
      <MediaImage
        media="/brand/gs-lockup-dark.min.png"
        className="b-dark"
        alt="Galaxy Star Real Estate"
        sizes={sizes}
        loading={loading}
        style={style}
      />
      <MediaImage
        media="/brand/gs-lockup-light.min.png"
        className="b-light"
        alt="Galaxy Star Real Estate"
        sizes={sizes}
        loading={loading}
        fetchPriority={lazy ? undefined : 'low'}
        style={style}
      />
    </>
  );
}

const Chevron = () => (
  <svg
    width="12"
    height="12"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M6 9l6 6 6-6" />
  </svg>
);

export function Header({
  locale,
  menu,
  preset,
}: {
  locale: Locale;
  menu: MenuItem[];
  preset: Pick<ChromePreset, 'path' | 'current' | 'cta'>;
}) {
  const href = (h: string) => hrefFor(h, locale, preset.path);
  return (
    <header className="hdr">
      <div className="hdr-in" style={{ maxWidth: 'none' }}>
        <ChromeLink className="brand" href={localizeHref('/', locale)} aria-label="Galaxy Star Real Estate — home">
          <BrandLockup />
        </ChromeLink>
        <NavMain>
          {locale === 'am' ? (
            // Main.dc.html's Amharic nav (`isAm`): plain links, no dropdowns.
            <div className="nav am">
              {menu.map((item) => {
                const cur = isCurrent(item, preset.current);
                return (
                  <ChromeLink
                    key={item.id}
                    className={cur ? 'cur' : undefined}
                    href={href(item.href)}
                    aria-current={cur ? 'page' : undefined}
                  >
                    {pickL10n(item.label, locale)}
                  </ChromeLink>
                );
              })}
            </div>
          ) : (
            <div className="nav">
              {menu.map((item) => {
                const cur = isCurrent(item, preset.current);
                const label = pickL10n(item.label, locale);
                if (item.kind !== 'dropdown') {
                  return (
                    <ChromeLink
                      key={item.id}
                      className={cur ? 'cur' : undefined}
                      href={href(item.href)}
                      aria-current={cur ? 'page' : undefined}
                    >
                      {label}
                    </ChromeLink>
                  );
                }
                return (
                  <div className="nv" key={item.id}>
                    <ChromeLink
                      className={cur ? 'nv-t cur' : 'nv-t'}
                      href={href(item.href)}
                      aria-current={cur ? 'page' : undefined}
                      aria-haspopup="true"
                    >
                      {label}
                      <Chevron />
                    </ChromeLink>
                    <MegaPanel item={item} label={label} href={href} />
                  </div>
                );
              })}
            </div>
          )}
        </NavMain>
        <div className="hdr-actions">
          <LangSwitch locale={locale} />
          <CurrencySelect />
          <ThemeButton />
          <ChromeLink
            className="btn btn-gold btn-sm btn-book"
            href={href(preset.cta.href)}
            data-magnetic={magnetic(preset.cta)}
          >
            {preset.cta.label}
          </ChromeLink>
          <MenuButton />
        </div>
      </div>
    </header>
  );
}

const magnetic = (cta: ChromePreset['cta']) => ('magnetic' in cta && cta.magnetic ? '1' : undefined);
