/** @jsxImportSource @/lib/copy */
// The phone drawer's markup (Main.dc.html lines 510-531), server-rendered inside the Drawer island:
// brand + close button, the six section links (`mlinks`), the quick links (site_settings `nav.phone_quick_links`),
// language and theme, the page's two buttons and its contact line.
import type { ContactSettings, MenuItem, QuickLink } from '@/server/queries/menu';
import { hrefFor, localizeHref, type Locale } from '@/lib/site/l10n';
import { ChromeLink } from './chrome-link';
import { CurrencySelect } from './currency-select';
import { Drawer } from './drawer';
import { BrandLockup } from './header';
import { LangSwitch } from './lang-switch';
import { SECTION_ROUTES, type ChromePreset } from './presets';
import { ThemeTextButton } from './theme-button';

/** The drawer's label: its own label where it differs ("About us"), else the menu label; Amharic first under /am. */
function drawerLabel(item: MenuItem, locale: Locale): string {
  if (locale === 'am') return item.drawerLabel?.am || item.label.am || item.drawerLabel?.en || item.label.en;
  return item.drawerLabel?.en || item.label.en;
}

export function DrawerPanel({
  locale,
  menu,
  quickLinks,
  contact,
  preset,
}: {
  locale: Locale;
  menu: MenuItem[];
  quickLinks: QuickLink[];
  contact: ContactSettings;
  preset: Pick<ChromePreset, 'path' | 'current' | 'drawer'>;
}) {
  const href = (h: string) => hrefFor(h, locale, preset.path);
  const current = preset.current ? SECTION_ROUTES[preset.current] : undefined;
  const { primary, whatsapp, note } = preset.drawer;
  return (
    <Drawer>
      <button type="button" className="scrim" tabIndex={-1} aria-label="Close menu" />
      <div className="panel" role="dialog" aria-modal="true" aria-label="Site menu">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
          <ChromeLink className="brand" href={localizeHref('/', locale)} aria-label="Galaxy Star Real Estate — home">
            <BrandLockup sizes="182px" lazy />
          </ChromeLink>
          <button type="button" className="icon-btn" aria-label="Close menu">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <nav className="mlinks" aria-label="Menu">
          {menu.map((item, i) => (
            <ChromeLink key={item.id} href={href(item.href)} className={item.href === current ? 'cur' : ''}>
              {drawerLabel(item, locale)}
              <span className="mn">{`0${i + 1}`}</span>
            </ChromeLink>
          ))}
        </nav>
        <div className="mquick" aria-label="Quick links">
          {quickLinks.map((q) => (
            <ChromeLink key={q.href} href={href(q.href)}>
              {q.label}
            </ChromeLink>
          ))}
        </div>
        <div className="mrow">
          <LangSwitch locale={locale} />
          <CurrencySelect />
          <ThemeTextButton />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <ChromeLink className="btn btn-gold" href={href(primary.href)}>
            {primary.label}
          </ChromeLink>
          <ChromeLink className="btn btn-wa" href={href(whatsapp.href)}>
            {whatsapp.label}
          </ChromeLink>
        </div>
        {note === 'diaspora' ? (
          <span className="mini" style={{ lineHeight: '1.7' }}>
            {`Diaspora desk · WhatsApp ${contact.whatsapp}`}
            <br />
            Replies in English and Amharic
          </span>
        ) : (
          // One text node per line, as in the design (separate nodes can shape the text slightly differently).
          <span className="mini" style={{ lineHeight: '1.7' }}>
            {`Sales gallery · ${contact.address}, Addis Ababa`}
            <br />
            {`${contact.phone} · ${contact.hours}`}
          </span>
        )}
      </div>
    </Drawer>
  );
}
