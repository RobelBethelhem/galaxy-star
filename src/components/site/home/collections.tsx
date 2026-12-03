/** @jsxImportSource @/lib/copy */
// Home's collections from the CMS (Main.dc.html): "Delivered, not promised" (#delivered) and Insights (#insights).
// Server-rendered; the data comes from getHomeData().
import { MediaImage } from '@/components/site/media-image';
import { ChromeLink } from '@/components/site/chrome/chrome-link';
import { LISTS, listItems } from '@/lib/site/content-lists';
import { localizeHref, type Locale } from '@/lib/site/l10n';
import type { HomeData } from '@/server/queries/home';

const CARD_SIZES = '(max-width: 760px) 100vw, 400px';

/** § 9: delivered projects (Home's `delivered` collection) and the handover stories. */
export function Delivered({
  locale,
  data,
  stories,
}: {
  locale: Locale;
  data: Pick<HomeData, 'delivered' | 'projectCount'>;
  /** The handover stories as stored (`home.stories`, src/lib/site/content-lists.ts): a card group the CRM manages. */
  stories: unknown;
}) {
  // The design's placeholders stay until approved stories are published (HANDOFF §10).
  const STORIES = listItems(LISTS['home.stories'], stories, locale);
  return (
    <section id="delivered" className="sec alt">
      <div className="wrap" style={{ display: 'flex', flexDirection: 'column', gap: '40px' }}>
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
            <span className="kicker">Proof of execution</span>
            <h2 className="h2">Delivered, not promised.</h2>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', maxWidth: '460px' }}>
            <p className="lead">
              Completed projects with real photography, unit counts and handover dates — so you can judge us on what is
              already standing.
            </p>
            <ChromeLink className="lnk" href={localizeHref('/projects', locale)}>
              {`See all ${data.projectCount} projects and construction progress →`}
            </ChromeLink>
          </div>
        </div>
        <div
          className="reveal"
          style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '24px' }}
        >
          {data.delivered.map((p) => (
            <article key={p.id} className="card" data-cursor="view">
              <div className="cimg tall">
                {p.image && <MediaImage media={p.image} alt={p.image.alt} sizes={CARD_SIZES} loading="lazy" />}
                <span className="st st-av" style={{ position: 'absolute', top: '16px', left: '16px' }}>
                  Delivered
                </span>
              </div>
              <div style={{ padding: '22px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <h3 className="disp" style={{ margin: '0', fontSize: '18px', fontWeight: '500' }}>
                  {p.name}
                </h3>
                <span className="t-muted" style={{ fontSize: '14px' }}>
                  {p.summary}
                </span>
                <ChromeLink className="lnk" href={localizeHref(p.href, locale)} style={{ fontSize: '14px' }}>
                  View project story →
                </ChromeLink>
              </div>
            </article>
          ))}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <h3 className="h3" style={{ fontSize: '22px' }}>
            Handover stories
          </h3>
          <div
            className="reveal"
            style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '20px' }}
          >
            {STORIES.map((s, i) => (
              <figure key={i} className="quote" style={{ margin: '0' }}>
                <span className="disp t-gold" style={{ fontSize: '44px', lineHeight: '.6' }} aria-hidden="true">
                  “
                </span>
                <blockquote>{s.story}</blockquote>
                <figcaption style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: 'auto' }}>
                  <span className="av">{s.initial}</span>
                  <span style={{ display: 'flex', flexDirection: 'column', gap: '3px', flex: '1' }}>
                    <strong style={{ fontSize: '14px' }}>{s.name}</strong>
                    <span className="mini">{s.detail}</span>
                  </span>
                  <button type="button" className="play" aria-label="Play video story">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path d="M7 4.5v15l13-7.5z" />
                    </svg>
                  </button>
                </figcaption>
              </figure>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/** § 11: the three latest published articles (#insights). */
export function Insights({ locale, articles }: { locale: Locale; articles: HomeData['articles'] }) {
  return (
    <section id="insights" className="sec alt">
      <div className="wrap" style={{ display: 'flex', flexDirection: 'column', gap: '36px' }}>
        <div
          className="reveal"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '24px',
            alignItems: 'flex-end',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '18px', maxWidth: '680px' }}>
            <span className="kicker">Insights</span>
            <h2 className="h2">Straight answers to the questions buyers actually ask.</h2>
          </div>
          <ChromeLink className="lnk" href={localizeHref('/insights', locale)}>
            All insights →
          </ChromeLink>
        </div>
        <div
          className="reveal"
          style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '24px' }}
        >
          {articles.map((a) => (
            <article key={a.id} className="card" data-cursor="view">
              <div className="cimg mid">
                {a.image && (
                  <MediaImage
                    media={a.image}
                    alt={a.image.alt}
                    sizes={CARD_SIZES}
                    loading="lazy"
                    style={
                      a.objectPosition && a.objectPosition !== 'center'
                        ? { objectPosition: a.objectPosition }
                        : undefined
                    }
                  />
                )}
                <span className="tag" style={{ left: '16px', right: 'auto' }}>
                  {a.tag}
                </span>
              </div>
              <div style={{ padding: '22px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <h3 style={{ margin: '0', fontSize: '18px', lineHeight: '1.4' }}>{a.title}</h3>
                <span className="mini">{a.meta}</span>
                <ChromeLink className="lnk" href={localizeHref(a.href, locale)} style={{ fontSize: '14px' }}>
                  Read article →
                </ChromeLink>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
