/** @jsxImportSource @/lib/copy */
// Home § 1: the cinematic hero (Main.dc.html `section.cine-hero`). The copy has an English and an Amharic version
// (the design's isEn / isAm branches): the copy published from the CRM's Home & pages (`images.copy`, rendered into the
// same lines by heroLines(), src/lib/site/home-hero.ts), else messages/{en,am}.json "Home". The photo is the page's LCP
// image.
// The scroll-driven intro (frame, settle, lift) and the pointer tilt (--mx/--my from the motion layer) are CSS.
import { Fragment } from 'react';
import { getTranslations } from 'next-intl/server';
import { MediaImage } from '@/components/site/media-image';
import { ChromeLink } from '@/components/site/chrome/chrome-link';
import { css } from '@/lib/site/css';
import { heroLines, heroTitle } from '@/lib/site/home-hero';
import { localizeHref, type Locale } from '@/lib/site/l10n';
import type { HomeSections } from '@/server/queries/home';

const shine = (chunks: React.ReactNode) => <span className="shine">{chunks}</span>;

export async function Hero({ locale, images }: { locale: Locale; images: HomeSections['hero'] }) {
  const t = await getTranslations('Home');
  const copy = images.copy[locale];
  const text = {
    kicker: copy?.kicker ?? t('heroKicker'),
    title: copy ? heroTitle(copy) : t('heroTitle'),
    body: copy?.body ?? t('heroBody'),
    find: copy?.cta1 ?? t('heroFind'),
    book: copy?.cta2 ?? t('heroBook'),
    whatsApp: copy?.cta3 ?? t('heroWhatsApp'),
  };
  // The headline's animated lines (`.hl`, `--i` 0, 1, 2).
  const lines: React.ReactNode[] = copy
    ? heroLines(copy, locale).map((l, i) => (
        <Fragment key={i}>
          {l.text}
          {l.shine && <span className="shine">{l.shine}</span>}
          {l.after}
        </Fragment>
      ))
    : locale === 'am'
      ? [t('heroLine1'), t.rich('heroLine2', { shine })]
      : [t('heroLine1'), t.rich('heroLine2', { shine }), t.rich('heroLine3', { shine })];
  const headline = lines.map((line, i) => (
    <span className="hl" aria-hidden="true" key={i}>
      <span style={css({ '--i': String(i) })}>{line}</span>
    </span>
  ));
  return (
    <section className="cine-hero" aria-label="Galaxy Star — Live higher. Own with certainty.">
      <div className="ch-stage">
        <div className="ch-stars" aria-hidden="true">
          <div className="stars" />
          <div className="stars s2" />
        </div>
        <div className="ch-intro">
          <div className="ch-frame">
            <div className="ch-scroll">
              <div className="ch-depth d-layer" style={css({ '--d': '.35' })}>
                {images.image && <MediaImage media={images.image} alt={images.image.alt} sizes="100vw" priority />}
              </div>
            </div>
            <div className="veil" aria-hidden="true" />
            <div className="fade" aria-hidden="true" />
          </div>
        </div>
        <div className="ch-label" aria-hidden="true">
          <span className="kicker">Bole · Tower B</span>
          <strong>Bole Sky Residences</strong>
        </div>
        <div
          className="wrap ch-content"
          style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '32px' }}
        >
          <div
            className="ch-copy"
            style={{ flex: '1 1 520px', minWidth: '0', display: 'flex', flexDirection: 'column', gap: '28px' }}
          >
            {locale === 'am' ? (
              <div className="am" style={{ display: 'flex', flexDirection: 'column', gap: '28px' }}>
                <div className="kicker rise am">
                  <span className="dot" />
                  {text.kicker}
                </div>
                <h1
                  className="am"
                  aria-label={text.title}
                  style={{ margin: '0', fontSize: 'clamp(38px, 4.4vw, 62px)', lineHeight: '1.2', fontWeight: '600' }}
                >
                  {headline}
                </h1>
                <p
                  className="rise t-body"
                  style={{ margin: '0', maxWidth: '560px', fontSize: '18px', lineHeight: '1.8', animationDelay: '.7s' }}
                >
                  {text.body}
                </p>
                <div
                  className="rise"
                  style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', animationDelay: '.85s' }}
                >
                  <a className="btn btn-gold am" href="#search" data-magnetic="1">
                    {text.find}
                  </a>
                  <a className="btn btn-ghost am" href="#contact" data-magnetic="1">
                    {text.book}
                  </a>
                  <a className="btn btn-wa am" href="#contact" data-magnetic="1">
                    {text.whatsApp}
                  </a>
                </div>
                <a className="lnk rise am" href="#contact" style={{ animationDelay: '1s' }}>
                  {t('heroBrochure')}
                </a>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '28px' }}>
                <div className="kicker rise">
                  <span className="dot" />
                  {text.kicker}
                </div>
                <h1
                  className="disp"
                  aria-label={text.title}
                  style={{
                    margin: '0',
                    fontSize: 'clamp(42px, 5vw, 76px)',
                    lineHeight: '1.02',
                    fontWeight: '400',
                    letterSpacing: '-.035em',
                  }}
                >
                  {headline}
                </h1>
                <p
                  className="rise t-body"
                  style={{
                    margin: '0',
                    maxWidth: '560px',
                    fontSize: '18px',
                    lineHeight: '1.7',
                    animationDelay: '.75s',
                  }}
                >
                  {text.body}
                </p>
                <div className="rise" style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', animationDelay: '.9s' }}>
                  <a className="btn btn-gold" href="#search" data-magnetic="1">
                    {`${text.find} `}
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
                      <path d="M5 12h14M13 6l6 6-6 6" />
                    </svg>
                  </a>
                  <a className="btn btn-ghost" href="#contact" data-magnetic="1">
                    <svg
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      aria-hidden="true"
                    >
                      <rect x="3" y="4.5" width="18" height="17" rx="3" />
                      <path d="M16 2.5v4M8 2.5v4M3 10h18" />
                    </svg>
                    {text.book}
                  </a>
                  <a className="btn btn-wa" href="#contact" data-magnetic="1">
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
                    {text.whatsApp}
                  </a>
                </div>
                <div
                  className="rise"
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: '8px 24px',
                    alignItems: 'center',
                    animationDelay: '1.05s',
                  }}
                >
                  <a className="lnk" href="#contact">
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
                    {t('heroBrochure')}
                  </a>
                  <ChromeLink className="lnk t-ink2" href={localizeHref('/diaspora', locale)}>
                    <svg
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      aria-hidden="true"
                    >
                      <circle cx="12" cy="12" r="9" />
                      <path d="M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18" />
                    </svg>
                    {t('heroDiaspora')}
                  </ChromeLink>
                </div>
              </div>
            )}
          </div>
          <HeroScene images={images} />
        </div>
        <a className="scroll-cue ch-cue" href="#walk">
          <span className="mouse" aria-hidden="true" />
          Scroll to walk through
        </a>
      </div>
    </section>
  );
}

/**
 * The decorative scene beside the copy (aria-hidden): orbits, an inset photo and three floating glass cards.
 * Its two photos load lazily (the design has no `loading`): the scene is hidden on phones (≤ 700 px).
 */
function HeroScene({ images }: { images: HomeSections['hero'] }) {
  return (
    <div
      className="ch-visual"
      aria-hidden="true"
      style={{ position: 'relative', flex: '1 1 460px', minWidth: '0', height: '560px' }}
    >
      <div className="d-layer" style={css({ '--d': '.55', position: 'absolute', inset: '0' })}>
        <div
          className="halo"
          style={{
            left: '50%',
            top: '28%',
            width: '600px',
            height: '600px',
            marginLeft: '-300px',
            marginTop: '-200px',
          }}
        />
        <div className="orbits">
          <div className="orbit o3" />
          <div className="orbit o2" />
          <div className="orbit o1" />
        </div>
      </div>
      <div className="d-layer" style={css({ '--d': '1', position: 'absolute', inset: '0' })}>
        <div className="inset-photo float f3" style={{ left: '30px', bottom: '24px', width: '290px', height: '196px' }}>
          {images.inset && <MediaImage media={images.inset} alt="" sizes="290px" loading="lazy" />}
          <span className="lbl">Inside · 3 bed · 168 m²</span>
        </div>
      </div>
      <div className="d-layer" style={css({ '--d': '1.5', position: 'absolute', inset: '0' })}>
        <div
          className="glass float"
          style={{
            position: 'absolute',
            left: '0',
            top: '54px',
            padding: '16px 18px',
            display: 'flex',
            gap: '14px',
            alignItems: 'center',
            width: '250px',
          }}
        >
          {images.thumb && (
            <MediaImage
              media={images.thumb}
              alt=""
              sizes="46px"
              loading="lazy"
              style={{ width: '46px', height: '46px', borderRadius: '12px', objectFit: 'cover', flex: 'none' }}
            />
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', minWidth: '0' }}>
            <span style={{ fontSize: '14px', fontWeight: '700' }}>Bole Sky Residences</span>
            <span className="t-muted" style={{ fontSize: '12px' }}>
              {'3 bed · 168 m² · '}
              <span className="t-ok" style={{ fontWeight: '700' }}>
                Available
              </span>
            </span>
          </div>
        </div>
        <div
          className="glass float f2"
          style={{
            position: 'absolute',
            right: '0',
            top: '0',
            padding: '14px 16px',
            display: 'flex',
            gap: '12px',
            alignItems: 'center',
          }}
        >
          <span className="play" style={{ width: '38px', height: '38px' }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
              <path d="M7 4.5v15l13-7.5z" />
            </svg>
          </span>
          <span style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <span style={{ fontSize: '13px', fontWeight: '700' }}>Virtual tour</span>
            <span className="t-muted" style={{ fontSize: '12px' }}>
              Walk through from anywhere
            </span>
          </span>
        </div>
        <div
          className="glass float f3"
          style={{
            position: 'absolute',
            right: '8px',
            bottom: '110px',
            padding: '16px 18px',
            width: '240px',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '13px', fontWeight: '700' }}>
            <span className="t-ok">
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" />
                <path d="M9 12l2 2 4-4" />
              </svg>
            </span>
            Title deed verified
          </div>
          <div style={{ display: 'flex', gap: '6px' }}>
            <span style={{ flex: '1', height: '4px', borderRadius: '4px', background: 'var(--ok)' }} />
            <span style={{ flex: '1', height: '4px', borderRadius: '4px', background: 'var(--ok)' }} />
            <span style={{ flex: '1', height: '4px', borderRadius: '4px', background: 'var(--ok)' }} />
            <span style={{ flex: '1', height: '4px', borderRadius: '4px', background: 'var(--line2)' }} />
          </div>
          <span className="t-muted" style={{ fontSize: '12px' }}>
            Step 3 of 4 · Contract review
          </span>
        </div>
      </div>
    </div>
  );
}
