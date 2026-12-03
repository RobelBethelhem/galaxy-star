/** @jsxImportSource @/lib/copy */
// Home § 12: Contact (#contact). The advisor column is server-rendered (contact details from site_settings
// `contact`, placeholders until the client supplies them); the enquiry form is a client island (ContactForm).
import { MediaImage } from '@/components/site/media-image';
import type { ContactSettings } from '@/server/queries/menu';
import type { HomeSections } from '@/server/queries/home';
import { ContactForm, type InterestOption } from './contact-form';

const ROW_ICON = {
  width: '20',
  height: '20',
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: '1.8',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

export function Contact({
  contact,
  image,
  interests,
}: {
  contact: ContactSettings;
  image: HomeSections['contact']['image'];
  interests: InterestOption[];
}) {
  return (
    <section id="contact" className="sec">
      <div className="stars s2" aria-hidden="true" style={{ opacity: 'calc(var(--star-op) * .5)' }} />
      <div
        className="wrap"
        style={{ position: 'relative', display: 'flex', flexWrap: 'wrap', gap: '48px', alignItems: 'flex-start' }}
      >
        <div
          className="reveal"
          style={{ flex: '1 1 360px', minWidth: '0', display: 'flex', flexDirection: 'column', gap: '22px' }}
        >
          <span className="kicker">
            <span className="dot" />
            Talk to an advisor
          </span>
          <h2 className="h2">Tell us what you are looking for. A named advisor replies.</h2>
          <p className="lead">
            Your message goes straight to the advisor responsible for that property — not a shared inbox.
          </p>
          <div className="frame" style={{ height: '240px' }}>
            {image && (
              <MediaImage media={image} alt={image.alt} sizes="(max-width: 760px) 100vw, 560px" loading="lazy" />
            )}
            <span className="lbl">Your advisors · English &amp; አማርኛ</span>
          </div>
          {/* The numbers and address are placeholders (HANDOFF §10), so the rows link to this section, as designed. */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginTop: '8px' }}>
            <a className="contact-row" href="#contact">
              <span
                className="ico"
                style={{
                  width: '44px',
                  height: '44px',
                  color: 'var(--ok)',
                  borderColor: 'var(--ok-line)',
                  background: 'var(--ok-bg)',
                }}
              >
                <svg {...ROW_ICON}>
                  <path d="M20.5 11.6a8.5 8.5 0 0 1-12.6 7.5L3 20.5l1.5-4.6A8.5 8.5 0 1 1 20.5 11.6z" />
                </svg>
              </span>
              <span style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                <strong style={{ fontSize: '15px' }}>WhatsApp</strong>
                <span className="mini">{contact.whatsapp}</span>
              </span>
            </a>
            <a className="contact-row" href="#contact">
              <span className="ico" style={{ width: '44px', height: '44px' }}>
                <svg {...ROW_ICON}>
                  <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" />
                </svg>
              </span>
              <span style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                <strong style={{ fontSize: '15px' }}>Call the sales office</strong>
                <span className="mini">{`${contact.phone} · ${contact.hours}`}</span>
              </span>
            </a>
            <a className="contact-row" href="#contact">
              <span className="ico" style={{ width: '44px', height: '44px' }}>
                <svg {...ROW_ICON}>
                  <path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z" />
                  <circle cx="12" cy="10" r="2.5" />
                </svg>
              </span>
              <span style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                <strong style={{ fontSize: '15px' }}>Visit the sales gallery</strong>
                <span className="mini">{`${contact.address}, Addis Ababa`}</span>
              </span>
            </a>
          </div>
        </div>
        <ContactForm interests={interests} />
      </div>
    </section>
  );
}
