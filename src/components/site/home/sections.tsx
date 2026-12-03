/** @jsxImportSource @/lib/copy */
// Home's static sections (Main.dc.html), server-rendered: the ticker, the word-reveal statement, the walk-through,
// Why Galaxy Star and the photo band. Their scroll effects (marquee push, word lighting, stacked scenes and the rail,
// the process runner, the band's window) are CSS in gs-web.css; reveals come from the shared motion layer.
import { MediaImage } from '@/components/site/media-image';
import { ChromeLink } from '@/components/site/chrome/chrome-link';
import { css } from '@/lib/site/css';
import { IconShapes } from '@/components/site/icon-shapes';
import { LISTS, listItems } from '@/lib/site/content-lists';
import { hrefFor, localizeHref, type Locale } from '@/lib/site/l10n';
import type { HomeData, HomeSections } from '@/server/queries/home';

/**
 * § 3: the neighbourhood ticker (four copies of the list, for the seamless marquee). The names are a card group the
 * CRM manages (`home.ticker`, src/lib/site/content-lists.ts): the design's until one is published.
 */
export function Ticker({ locale, items }: { locale: Locale; items: unknown }) {
  const TICKER = listItems(LISTS['home.ticker'], items, locale).map((x) => x.name!);
  return (
    <div className="mqwrap" aria-hidden="true">
      <div className="mq mq4">
        {[0, 1, 2, 3].flatMap((copy) =>
          TICKER.flatMap((area, i) => [
            <span key={`${copy}-${i}`}>{area}</span>,
            <span key={`${copy}-${i}-s`} className="s">
              ✦
            </span>,
          ]),
        )}
      </div>
    </div>
  );
}

const STATEMENT =
  'We sell homes you can verify — title checked, permits matched, every payment in writing, keys handed over on record. Certainty, from Addis Ababa or from anywhere.';
const GOLD_WORDS = new Set(['verify', 'Certainty,']);

/** § 4: the statement whose words light up one by one as it scrolls through (CSS, `--i` of `--n`). */
export function Statement() {
  const words = STATEMENT.split(' ');
  return (
    <section className="statement" aria-label={STATEMENT}>
      <div className="st-stage">
        <div className="wrap" style={{ width: '100%' }}>
          <span className="kicker">
            <span className="dot" />
            Our promise
          </span>
          <p className="st-text" aria-hidden="true" style={css({ '--n': words.length })}>
            {words.map((word, i) => (
              <span key={i} className={GOLD_WORDS.has(word) ? 'w g' : 'w'} style={css({ '--i': i })}>
                {`${word} `}
              </span>
            ))}
          </p>
        </div>
      </div>
    </section>
  );
}

const SCENES = [
  {
    id: 'w1',
    n: '01',
    tag: 'Arrival · dusk',
    label: '01 · ARRIVE',
    title: 'Come home at golden hour',
    text: 'A landscaped approach, warm façade lighting and a private entrance — the first impression, every evening.',
  },
  {
    id: 'w2',
    n: '02',
    tag: 'Living · double height',
    label: '02 · ENTER',
    title: 'Light that fills the room',
    text: 'Tall windows pull daylight deep into an open plan made for family life and long evenings.',
  },
  {
    id: 'w3',
    n: '03',
    tag: 'Kitchen · island',
    label: '03 · GATHER',
    title: 'A kitchen built for gathering',
    text: 'Island seating, generous storage and room to host — finishes you can inspect before you reserve.',
  },
  {
    id: 'w4',
    n: '04',
    tag: 'Bedroom · en suite',
    label: '04 · REST',
    title: 'Quiet, finished, yours',
    text: 'Calm bedrooms with built-in storage and soft layered light, handed over with documents on record.',
  },
];
const RAIL = ['01 · Arrive', '02 · Enter', '03 · Gather', '04 · Rest'];

/** § 5: the walk-through (#walk): four stacked scenes; the rail highlights the scene in view (CSS scroll timelines). */
export function Walk({ locale, walk }: { locale: Locale; walk: HomeSections['walk'] }) {
  return (
    <section id="walk" className="sec walk" aria-labelledby="walk-h">
      <div className="wrap wide" style={{ display: 'flex', flexDirection: 'column', gap: '48px' }}>
        <div
          className="reveal"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '24px 64px',
            alignItems: 'flex-end',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '18px', maxWidth: '680px' }}>
            <span className="kicker">
              <span className="dot" />
              Walk through Bole Sky
            </span>
            <h2 id="walk-h" className="h2">
              Scroll to step inside.
            </h2>
          </div>
          <p className="lead" style={{ maxWidth: '440px' }}>
            From the front door to the bedroom in four scenes. Each room slides over the last as you scroll — then book
            the real walkthrough.
          </p>
        </div>
        <div className="walk-grid">
          <nav className="walk-rail" aria-label="Walkthrough scenes">
            {RAIL.flatMap((label, i) => [
              <a key={label} className={`wr-item i${i + 1}`} href={`#w${i + 1}`}>
                <span className="wr-dot" />
                {label}
              </a>,
              i < RAIL.length - 1 ? <span key={`${label}-line`} className="wr-line" aria-hidden="true" /> : null,
            ])}
            <a
              className="btn btn-gold btn-sm"
              href="#contact"
              data-magnetic="1"
              style={{ marginTop: '22px', alignSelf: 'flex-start' }}
            >
              Book the real tour
            </a>
          </nav>
          <div className="walk-scenes">
            <div className="walk-stack">
              <div className="walk-stage">
                {SCENES.map((scene, i) => {
                  const photo = walk.scenes[i];
                  return (
                    <article
                      key={scene.id}
                      id={scene.id}
                      className="pscene"
                      style={css({ '--i': String(i) })}
                      aria-labelledby={`${scene.id}-h`}
                    >
                      <div className="pimg">
                        {photo && (
                          <MediaImage
                            media={photo}
                            alt={photo.alt}
                            sizes="(max-width: 900px) 100vw, 1180px"
                            loading="lazy"
                          />
                        )}
                      </div>
                      <div className="pveil" aria-hidden="true" />
                      <span className="big-n" aria-hidden="true">
                        {scene.n}
                      </span>
                      <span className="st st-n sc-tag">{scene.tag}</span>
                      <div className="cap">
                        <span className="n">{scene.label}</span>
                        <h3 id={`${scene.id}-h`}>{scene.title}</h3>
                        <p>{scene.text}</p>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
            <div className="walk-cta reveal" style={{ isolation: 'isolate' }}>
              <div aria-hidden="true" style={{ position: 'absolute', inset: '0', zIndex: '-2' }}>
                {walk.backdrop && (
                  <MediaImage
                    media={walk.backdrop}
                    alt=""
                    className="fit"
                    sizes="(max-width: 900px) 100vw, 1180px"
                    loading="lazy"
                  />
                )}
              </div>
              <div
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  inset: '0',
                  zIndex: '-1',
                  background: 'var(--glass)',
                  backdropFilter: 'blur(2px)',
                }}
              />
              <div className="keyring" aria-hidden="true">
                <svg
                  width="48"
                  height="48"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="8" cy="15" r="4" />
                  <path d="M11 12l9-9M17 6l3 3M15 8l2 2" />
                </svg>
              </div>
              <h3
                className="disp"
                style={{ margin: '0', fontSize: 'clamp(26px, 2.8vw, 38px)', fontWeight: '400', position: 'relative' }}
              >
                Walk it for real.
              </h3>
              <p
                className="t-body"
                style={{ margin: '0', maxWidth: '520px', fontSize: '17px', lineHeight: '1.7', position: 'relative' }}
              >
                Book a private viewing or a live video tour — your advisor meets you at the door, or on your screen.
              </p>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '12px',
                  justifyContent: 'center',
                  position: 'relative',
                }}
              >
                <a className="btn btn-gold" href="#contact" data-magnetic="1">
                  Book a viewing
                </a>
                <ChromeLink className="btn btn-ghost" href={localizeHref(walk.listingHref, locale)} data-magnetic="1">
                  Take the 360° tour
                </ChromeLink>
                <a className="btn btn-wa" href="#contact" data-magnetic="1">
                  WhatsApp an advisor
                </a>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

const ICON = {
  width: '24',
  height: '24',
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: '1.7',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

/**
 * § 6: Why Galaxy Star (#why). The two published company figures come from the CMS (site_settings `about.figures`);
 * the other two are the design's placeholders until the client supplies them (HANDOFF §10).
 */
export function Why({
  locale,
  figures,
  lists,
}: {
  locale: Locale;
  figures: HomeData['figures'];
  lists: Pick<HomeSections['lists'], 'cards' | 'steps'>;
}) {
  // The reason cards and the verification steps are card groups the CRM manages (`home.cards`, `home.steps`): the
  // design's until one is published.
  const cards = listItems(LISTS['home.cards'], lists.cards, locale);
  const steps = listItems(LISTS['home.steps'], lists.steps, locale);
  const stats = [
    [figures.projectsDelivered, 'Projects delivered', 'Source: completed project register'],
    [figures.homesHandedOver, 'Homes handed over', 'Source: signed handover certificates'],
    ['[00]', 'Years building in Addis Ababa', 'Source: company registration'],
    ['[000]', 'Title deeds transferred', 'Source: registration records'],
  ];
  return (
    <section id="why" className="sec alt">
      <div className="wrap" style={{ display: 'flex', flexDirection: 'column', gap: '48px' }}>
        <div
          className="reveal"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '24px 64px',
            alignItems: 'flex-end',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '18px', maxWidth: '640px' }}>
            <span className="kicker">Why Galaxy Star?</span>
            <h2 className="h2">
              {'Evidence, '}
              <span className="t-gold">not adjectives.</span>
            </h2>
          </div>
          <p className="lead" style={{ maxWidth: '460px' }}>
            Every figure here comes from our delivery and registration records and is published from the CMS by our
            team. No rounding up, no unsupported claims.
          </p>
        </div>
        <div
          className="reveal"
          style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '16px' }}
        >
          {stats.map(([value, label, source]) => (
            <div key={label} className="stat">
              <span className="v">{value}</span>
              <strong style={{ fontSize: '16px' }}>{label}</strong>
              <span className="mini">{source}</span>
            </div>
          ))}
        </div>
        <div
          className="reveal"
          style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '16px' }}
        >
          {cards.map((c, i) => {
            const external = /^https:/.test(c.href!);
            return (
              <div key={i} className="pill">
                <span className="ico">
                  <svg {...ICON}>
                    <IconShapes name={c.icon!} />
                  </svg>
                </span>
                <h3 style={{ margin: '0', fontSize: '18px' }}>{c.title}</h3>
                <p>{c.text}</p>
                {c.link && c.href && (
                  <a
                    className="lnk"
                    href={external ? c.href : hrefFor(c.href, locale, '/')}
                    {...(external && { target: '_blank', rel: 'noopener noreferrer' })}
                    style={{ fontSize: '14px' }}
                  >
                    {c.link}
                  </a>
                )}
              </div>
            );
          })}
        </div>
        <div className="box reveal">
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              gap: '12px',
              alignItems: 'center',
            }}
          >
            <h3 className="h3" style={{ fontSize: '22px' }}>
              How we verify every property before you pay
            </h3>
            <a className="lnk" href="#insights" style={{ fontSize: '14px' }}>
              Read the full verification guide →
            </a>
          </div>
          <div className="proc" aria-hidden="true">
            <div className="fill" />
            <div className="runner" />
          </div>
          <ol
            style={{
              listStyle: 'none',
              margin: '0',
              padding: '0',
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: '24px',
            }}
          >
            {steps.map((step, i) => (
              <li key={i} style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <span className="disp t-gold" style={{ fontSize: '14px' }}>
                  {String(i + 1).padStart(2, '0')}
                </span>
                <strong style={{ fontSize: '16px' }}>{step.title}</strong>
                <span className="t-muted" style={{ fontSize: '14px', lineHeight: '1.6' }}>
                  {step.text}
                </span>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}

/** § 8: the photo band ("See it before you sign"); its window opening and zoom are CSS scroll effects. */
export function PhotoBand({ locale, band }: { locale: Locale; band: HomeSections['band'] }) {
  return (
    <section className="pband" aria-labelledby="band-h">
      <div className="pimg">
        {band.image && <MediaImage media={band.image} alt={band.image.alt} sizes="100vw" loading="lazy" />}
      </div>
      <div className="pveil" aria-hidden="true" />
      <div className="wrap" style={{ width: '100%', paddingTop: '80px', paddingBottom: '80px' }}>
        <div className="reveal" style={{ maxWidth: '560px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <span className="kicker">
            <span className="dot" />
            See it before you sign
          </span>
          <h2 id="band-h" className="h2">
            Every home shown as it is — then verified on paper.
          </h2>
          <p className="lead">
            Book a viewing or a live video tour to see the actual unit, finishes and view before you reserve.
          </p>
          <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
            <a className="btn btn-gold" href="#contact" data-magnetic="1">
              Book a viewing
            </a>
            <ChromeLink className="btn btn-ghost" href={localizeHref(band.listingHref, locale)} data-magnetic="1">
              Explore a property
            </ChromeLink>
          </div>
        </div>
      </div>
    </section>
  );
}
