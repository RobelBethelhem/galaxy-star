/** @jsxImportSource @/lib/copy */
// The website footers, one per design variant (copy exactly as designed):
// - MainFooter: Home (Main.dc.html lines 484-506)
// - CompactFooter: Properties, Projects, Insights, About (`footer.foot` with padding 48px 0 32px); `note` differs per page
// - PlainFooter: Diaspora (a plain <footer> with one row of links)
// Links the canvas could only point at a page now use the obvious filtered route (docs/qa/chrome/README.md);
// the design's placeholder links (Privacy, Terms, Sitemap) keep pointing to the contact section, and so do the social
// icons until the CRM's Home & pages saves an account's address (`social`, site_settings `social`).
import { hrefFor, localizeHref, type Locale } from '@/lib/site/l10n';
import type { SocialLinks, SocialNetwork } from '@/lib/site/social';
import { MediaImage } from '@/components/site/media-image';
import { ChromeLink } from './chrome-link';
import { BrandLockup } from './header';

type FooterProps = { locale: Locale; path: string };

const CONTACT = '/#contact';

const SOCIAL: { key: SocialNetwork; label: string; svg: React.ReactNode }[] = [
  {
    key: 'facebook',
    label: 'Facebook',
    svg: (
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M15 3h-2.5A3.5 3.5 0 0 0 9 6.5V10H6v4h3v7h4v-7h3l1-4h-4V7a1 1 0 0 1 1-1h2z" />
      </svg>
    ),
  },
  {
    key: 'instagram',
    label: 'Instagram',
    svg: (
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        aria-hidden="true"
      >
        <rect x="3" y="3" width="18" height="18" rx="5" />
        <circle cx="12" cy="12" r="4" />
        <circle cx="17.5" cy="6.5" r=".8" fill="currentColor" />
      </svg>
    ),
  },
  {
    key: 'tiktok',
    label: 'TikTok',
    svg: (
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M14 3v11.5a3.5 3.5 0 1 1-3.5-3.5M14 3c.5 2.5 2.5 4.5 5 4.5" />
      </svg>
    ),
  },
  {
    key: 'youtube',
    label: 'YouTube',
    svg: (
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="2.5" y="5.5" width="19" height="13" rx="4" />
        <path d="M10 9.5v5l4.5-2.5z" fill="currentColor" />
      </svg>
    ),
  },
];

const COLUMNS: { title: string; links: [label: string, href: string][] }[] = [
  {
    title: 'Properties',
    links: [
      ['Bole', '/properties?area=bole'],
      ['CMC', '/properties?area=cmc'],
      ['Ayat', '/properties?area=ayat'],
      ['Sarbet', '/properties?area=sarbet'],
      ['Villas', '/properties?type=villa'],
      ['Commercial', '/properties?type=office'],
    ],
  },
  {
    title: 'Company',
    links: [
      ['About us', '/about'],
      ['Projects', '/projects'],
      ['Insights', '/insights'],
      ['Press releases', '/insights?category=press'],
      ['Careers', '/about#careers'],
      ['Contact', CONTACT],
    ],
  },
  {
    title: 'Buying',
    links: [
      ['Buying from abroad', '/diaspora'],
      ['Verification process', '/#why'],
      ['Payment plans', '/#plan'],
      ['Book a viewing', CONTACT],
    ],
  },
];

const COLUMN_STYLE = { display: 'flex', flexDirection: 'column', gap: '4px', minWidth: '150px' } as const;

export function MainFooter({ locale, path, social = {} }: FooterProps & { social?: SocialLinks }) {
  const href = (h: string) => hrefFor(h, locale, path);
  return (
    <footer className="foot">
      <div className="wrap" style={{ display: 'flex', flexDirection: 'column', gap: '48px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '40px', justifyContent: 'space-between' }}>
          <div style={{ flex: '1 1 280px', display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '340px' }}>
            <ChromeLink className="brand" href={localizeHref('/', locale)} aria-label="Galaxy Star Real Estate — home">
              {/* 132 px high (720 × 546 files): an optimised srcset, loaded when the footer comes near. */}
              <MediaImage
                media="/brand/gs-logo-dark.min.png"
                className="b-dark"
                alt="Galaxy Star Real Estate — Where trust meets quality"
                sizes="174px"
                loading="lazy"
              />
              <MediaImage
                media="/brand/gs-logo-light.min.png"
                className="b-light"
                alt="Galaxy Star Real Estate — Where trust meets quality"
                sizes="174px"
                loading="lazy"
              />
            </ChromeLink>
            <p className="t-muted" style={{ margin: '0', fontSize: '14px', lineHeight: '1.7' }}>
              Verified residential and commercial property in Addis Ababa, for buyers at home and abroad.
            </p>
            <div style={{ display: 'flex', gap: '8px' }}>
              {SOCIAL.map((s) => {
                const account = social[s.key];
                return (
                  <ChromeLink
                    key={s.label}
                    className="icon-btn"
                    href={account ?? href(CONTACT)}
                    aria-label={s.label}
                    {...(account && { target: '_blank', rel: 'noopener noreferrer' })}
                  >
                    {s.svg}
                  </ChromeLink>
                );
              })}
            </div>
          </div>
          {COLUMNS.map((col) => (
            <nav key={col.title} aria-label={col.title} style={COLUMN_STYLE}>
              <strong>{col.title}</strong>
              {col.links.map(([label, to]) => (
                <ChromeLink key={label} href={href(to)}>
                  {label}
                </ChromeLink>
              ))}
            </nav>
          ))}
        </div>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '16px',
            justifyContent: 'space-between',
            alignItems: 'center',
            paddingTop: '24px',
            borderTop: '1px solid var(--line)',
          }}
        >
          <span style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <span className="mini">© 2026 Galaxy Star Real Estate. All rights reserved.</span>
            <span className="credit">
              Sample photography: Unsplash &amp; Pexels contributors — replace with Galaxy Star project photos.
            </span>
          </span>
          <div style={{ display: 'flex', gap: '20px' }}>
            <ChromeLink href={href(CONTACT)}>Privacy</ChromeLink>
            <ChromeLink href={href(CONTACT)}>Terms</ChromeLink>
            <ChromeLink href={href(CONTACT)}>Sitemap</ChromeLink>
          </div>
        </div>
      </div>
    </footer>
  );
}

export function CompactFooter({ locale, note }: { locale: Locale; note: string }) {
  return (
    <footer className="foot" style={{ padding: '48px 0 32px' }}>
      <div
        className="wrap"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '24px',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}
      >
        <ChromeLink
          className="brand"
          href={localizeHref('/', locale)}
          aria-label="Galaxy Star Real Estate — home"
          style={{ lineHeight: '0' }}
        >
          <BrandLockup sizes="200px" lazy style={{ height: '44px' }} />
        </ChromeLink>
        <span style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <span className="mini">{`© 2026 Galaxy Star Real Estate · ${note}`}</span>
          <span className="credit">Sample photography: Unsplash &amp; Pexels contributors</span>
        </span>
      </div>
    </footer>
  );
}

export function PlainFooter({ locale, path }: FooterProps) {
  const href = (h: string) => hrefFor(h, locale, path);
  return (
    <footer style={{ padding: '32px 0', borderTop: '1px solid var(--line)' }}>
      <div
        className="wrap"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '16px',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}
      >
        <span className="mini">© 2026 Galaxy Star Real Estate</span>
        <div style={{ display: 'flex', gap: '20px', fontSize: '14px' }}>
          <ChromeLink href={href('/')} className="t-body">
            Home
          </ChromeLink>
          <ChromeLink href={href('/properties')} className="t-body">
            Properties
          </ChromeLink>
          <ChromeLink href={href(CONTACT)} className="t-body">
            Contact
          </ChromeLink>
          <ChromeLink href={href(CONTACT)} className="t-body">
            Privacy
          </ChromeLink>
        </div>
      </div>
    </footer>
  );
}
