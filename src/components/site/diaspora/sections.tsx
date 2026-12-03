/** @jsxImportSource @/lib/copy */
// The Diaspora page's sections (Diaspora.dc.html), server-rendered in the design's markup: the hero with its globe of
// cities, "The buying journey" (its step tabs are an island), the consultation booker (an island next to its
// server-rendered column), the keys handover band, the investment paths, the FAQ (an island) and the desk's banner.
// Copy is the design's; what the CRM edits (photos, journey steps, booker settings, paths, FAQ, the desk's number)
// comes from MySQL (getDiasporaPage(), getChromeSettings()).
import { ChromeLink } from '@/components/site/chrome/chrome-link';
import { IconShapes } from '@/components/site/icon-shapes';
import { MediaImage } from '@/components/site/media-image';
import { hrefFor, localizeHref, type Locale } from '@/lib/site/l10n';
import type { DiasporaData } from '@/server/queries/diaspora';
import { Booker } from './booker';
import { FaqList } from './faq';
import { JourneySteps } from './journey';

const PATH = '/diaspora';

const FEAT_ICON = {
  width: '22',
  height: '22',
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: '1.8',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

/** The globe's flight paths to Addis Ababa and the cities they start from (decorative, `aria-hidden`). */
const ARCS: [path: string, flyerDelay: string | null][] = [
  ['M40 170 Q170 40 380 330', null],
  ['M80 80 Q240 10 380 330', '-.6s'],
  ['M230 50 Q330 90 380 330', '-1.2s'],
  ['M300 120 Q400 170 380 330', '-1.8s'],
  ['M340 24 Q470 120 380 330', '-2.4s'],
  ['M510 250 Q470 230 380 330', '-3s'],
];
const CITIES: [string, number, number][] = [
  ['Washington DC', 40, 170],
  ['Toronto', 80, 80],
  ['London', 230, 50],
  ['Frankfurt', 300, 120],
  ['Stockholm', 340, 24],
  ['Dubai', 470, 250],
];

const WA_ICON = (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M20.5 11.6a8.5 8.5 0 0 1-12.6 7.5L3 20.5l1.5-4.6A8.5 8.5 0 1 1 20.5 11.6z" />
  </svg>
);

export function Hero({ image, features }: { image: DiasporaData['hero']; features: DiasporaData['features'] }) {
  return (
    <section className="hero hero-photo" style={{ padding: '56px 0 72px' }}>
      <div className="bgimg px-bg">{image && <MediaImage media={image} alt={image.alt} sizes="100vw" priority />}</div>
      <div className="veil" aria-hidden="true" />
      <div className="fade" aria-hidden="true" />
      <div
        className="wrap"
        style={{ position: 'relative', display: 'flex', flexWrap: 'wrap', gap: '40px', alignItems: 'center' }}
      >
        <div
          className="px-text"
          style={{ flex: '1 1 480px', minWidth: '0', display: 'flex', flexDirection: 'column', gap: '26px' }}
        >
          <span className="kicker rise">
            <span className="dot" />
            Diaspora &amp; investment
          </span>
          <h1
            className="disp rise d1"
            style={{
              margin: '0',
              fontSize: 'clamp(38px, 4.6vw, 66px)',
              fontWeight: '400',
              lineHeight: '1.05',
              letterSpacing: '-.03em',
            }}
          >
            Own in Addis.
            <br />
            <span className="shine">From anywhere.</span>
          </h1>
          <p className="lead rise d2">
            Shortlist, tour, reserve and verify a home in Addis Ababa without booking a flight. A dedicated diaspora
            advisor works in your time zone and keeps every document on record.
          </p>
          <div className="rise d3" style={{ display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
            <a className="btn btn-gold" href="#book">
              Book a virtual consultation
            </a>
            <a className="btn btn-wa" href="#book">
              {WA_ICON}
              WhatsApp the diaspora desk
            </a>
          </div>
          {/* No buyer's guide PDF has been supplied yet: the link leads to the booker, as in the design. */}
          <a className="lnk rise d4" href="#book">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 3v12M7 10l5 5 5-5M5 21h14" />
            </svg>
            Download the diaspora buyer&apos;s guide (PDF)
          </a>
        </div>
        <div className="px-mid" aria-hidden="true">
          <div className="net">
            <div className="globe">
              <div className="mer" />
              <div className="mer m2" />
              <div className="mer m3" />
              {['22%', '40%', '58%', '76%'].map((top) => (
                <div key={top} className="par" style={{ top }} />
              ))}
            </div>
            <svg width="560" height="520" viewBox="0 0 560 520" style={{ position: 'absolute', inset: '0' }}>
              {ARCS.map(([d]) => (
                <path key={d} className="arc" d={d} />
              ))}
            </svg>
            {ARCS.map(([d, delay]) => (
              <span
                key={d}
                className="flyer"
                style={{ offsetPath: `path('${d}')`, ...(delay ? { animationDelay: delay } : {}) }}
              />
            ))}
            {CITIES.map(([city, left, top]) => (
              <span key={city} className="city" style={{ left: `${left}px`, top: `${top}px` }}>
                <i />
                {city}
              </span>
            ))}
            <span className="hub" />
            <span className="city home" style={{ left: '404px', top: '366px' }}>
              <i />
              Addis Ababa
            </span>
          </div>
        </div>
      </div>
      <div
        className="wrap reveal"
        style={{
          position: 'relative',
          marginTop: '40px',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))',
          gap: '12px',
        }}
      >
        {features.map((f, i) => (
          <div key={i} className="feat">
            <span className="ico" style={{ width: '46px', height: '46px' }}>
              <svg {...FEAT_ICON}>
                <IconShapes name={f.icon} />
              </svg>
            </span>
            <span style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
              <strong style={{ fontSize: '15px' }}>{f.title}</strong>
              <span className="mini">{f.text}</span>
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

export function Journey({ steps, documents }: { steps: DiasporaData['steps']; documents: DiasporaData['documents'] }) {
  return (
    <section id="journey" className="sec alt">
      <div className="wrap" style={{ display: 'flex', flexDirection: 'column', gap: '36px' }}>
        <div
          className="reveal"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '20px 60px',
            justifyContent: 'space-between',
            alignItems: 'flex-end',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '640px' }}>
            <span className="kicker">The buying journey</span>
            <h2 className="h2">Six steps from shortlist to keys — all of them possible from abroad.</h2>
          </div>
          <p className="lead" style={{ maxWidth: '420px' }}>
            Select a step to see exactly what happens and what you receive.
          </p>
        </div>
        {steps.length > 0 && (
          <JourneySteps
            steps={steps}
            documents={
              <div className="panel" style={{ flex: '2 1 340px', minWidth: '0' }}>
                <h3 className="h3" style={{ fontSize: '20px' }}>
                  Documents you may need
                </h3>
                <ul
                  className="t-ink2"
                  style={{
                    listStyle: 'none',
                    margin: '0',
                    padding: '0',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '14px',
                    fontSize: '15px',
                  }}
                >
                  {documents.map((d, i) => (
                    <li key={i} style={{ display: 'flex', gap: '12px' }}>
                      <span className="t-gold">✦</span>
                      {d}
                    </li>
                  ))}
                </ul>
                <span className="mini" style={{ lineHeight: '1.6' }}>
                  Requirements depend on your citizenship and how you buy. Our documentation team confirms your exact
                  list during the consultation.
                </span>
              </div>
            }
          />
        )}
      </div>
    </section>
  );
}

export function Book({ book, serverMinute }: { book: DiasporaData['book']; serverMinute: number }) {
  const { image, zones, ...rules } = book;
  return (
    <section id="book" className="sec">
      <div className="stars" aria-hidden="true" style={{ opacity: 'calc(var(--star-op) * .5)' }} />
      <div
        className="wrap"
        style={{ position: 'relative', display: 'flex', flexWrap: 'wrap', gap: '40px', alignItems: 'flex-start' }}
      >
        <div
          className="reveal"
          style={{ flex: '1 1 340px', minWidth: '0', display: 'flex', flexDirection: 'column', gap: '20px' }}
        >
          <span className="kicker">
            <span className="dot" />
            Virtual consultation
          </span>
          <h2 className="h2">30 minutes with your advisor, at a time that suits you.</h2>
          <p className="lead">
            Pick your city and we show every slot in your local time and in Addis Ababa time. You get a calendar invite
            and a WhatsApp reminder.
          </p>
          <div className="frame" style={{ height: '230px' }}>
            {image && (
              <MediaImage media={image} alt={image.alt} sizes="(max-width: 1080px) 100vw, 420px" loading="lazy" />
            )}
            <span className="lbl">Diaspora desk · video calls in your time zone</span>
          </div>
          <div className="panel" style={{ padding: '20px', gap: '12px' }}>
            <strong style={{ fontSize: '15px' }}>In the call we cover</strong>
            <span className="t-muted" style={{ lineHeight: '1.7', fontSize: '14px' }}>
              Your budget and timeline · shortlisted homes on video · payment plans in ETB or USD · documents for your
              situation · next steps to reserve.
            </span>
          </div>
        </div>
        {zones.length > 0 && rules.slots.length > 0 && rules.callDays.length > 0 && (
          <Booker zones={zones} rules={rules} serverMinute={serverMinute} />
        )}
      </div>
    </section>
  );
}

export function Handover({ image }: { image: DiasporaData['handover'] }) {
  return (
    <section className="pband" aria-labelledby="keys-h">
      <div className="pimg">{image && <MediaImage media={image} alt={image.alt} sizes="100vw" loading="lazy" />}</div>
      <div className="pveil" aria-hidden="true" />
      <div className="wrap" style={{ width: '100%', paddingTop: '80px', paddingBottom: '80px' }}>
        <div className="reveal" style={{ maxWidth: '560px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <span className="kicker">
            <span className="dot" />
            Handover
          </span>
          <h2 id="keys-h" className="h2">
            Keys handed to you — or to the person you trust.
          </h2>
          <p className="lead">
            Registration, documents and keys are completed together, in person or through your representative with power
            of attorney.
          </p>
          <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
            <a className="btn btn-gold" href="#book">
              Plan my purchase
            </a>
            <a className="btn btn-wa" href="#book">
              WhatsApp the diaspora desk
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}

export function Paths({ locale, paths }: { locale: Locale; paths: DiasporaData['paths'] }) {
  return (
    <section className="sec alt">
      <div className="wrap" style={{ display: 'flex', flexDirection: 'column', gap: '32px' }}>
        <div className="reveal" style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '700px' }}>
          <span className="kicker">Investment paths</span>
          <h2 className="h2">Buy for family, for income, or for business.</h2>
        </div>
        <div
          className="reveal"
          style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '18px' }}
        >
          {paths.map((p) => (
            <ChromeLink key={p.title} className="path" href={localizeHref(p.href, locale)}>
              <div className="cimg mid" style={{ margin: '-28px -28px 6px', borderRadius: '22px 22px 0 0' }}>
                {p.image && (
                  <MediaImage
                    media={p.image}
                    alt={p.image.alt}
                    sizes="(max-width: 660px) 100vw, (max-width: 960px) 50vw, 380px"
                    loading="lazy"
                    style={p.objectPosition ? { objectPosition: p.objectPosition } : undefined}
                  />
                )}
              </div>
              <strong className="disp" style={{ fontSize: '19px', fontWeight: '500' }}>
                {p.title}
              </strong>
              <p>{p.text}</p>
              <span className="lnk" style={{ fontSize: '14px' }}>
                {p.cta}
              </span>
            </ChromeLink>
          ))}
        </div>
      </div>
    </section>
  );
}

export function Faq({
  locale,
  faqs,
  checklistHref,
}: {
  locale: Locale;
  faqs: DiasporaData['faqs'];
  checklistHref: string;
}) {
  return (
    <section className="sec">
      <div className="wrap" style={{ display: 'flex', flexWrap: 'wrap', gap: '40px' }}>
        <div className="reveal" style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <span className="kicker">Questions</span>
          <h2 className="h2">Buying from abroad, answered.</h2>
          <ChromeLink className="lnk" href={hrefFor(checklistHref, locale, PATH)}>
            Read the full diaspora checklist →
          </ChromeLink>
        </div>
        <FaqList items={faqs} />
      </div>
    </section>
  );
}

export function DeskBanner({ whatsapp }: { whatsapp: string }) {
  return (
    <section style={{ padding: '0 0 96px' }}>
      <div className="wrap">
        <div className="banner reveal">
          <div className="stars" aria-hidden="true" />
          <div
            style={{ position: 'relative', display: 'flex', flexDirection: 'column', gap: '12px', maxWidth: '620px' }}
          >
            <h2 className="disp" style={{ margin: '0', fontSize: 'clamp(24px, 2.6vw, 34px)', fontWeight: '400' }}>
              Talk to the diaspora desk today.
            </h2>
            <span className="t-body" style={{ fontSize: '16px' }}>
              {`WhatsApp ${whatsapp} · Replies in English and Amharic`}
            </span>
          </div>
          {/* The desk's number is a placeholder (HANDOFF §10): both buttons lead to the booker, as designed. */}
          <div style={{ position: 'relative', display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
            <a className="btn btn-wa" href="#book">
              WhatsApp us
            </a>
            <a className="btn btn-gold" href="#book">
              Book a consultation
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}
