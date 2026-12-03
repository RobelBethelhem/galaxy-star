/** @jsxImportSource @/lib/copy */
// The About page's sections (About.dc.html), server-rendered in the design's markup: the hero with the company
// figures, the story with the milestones timeline (an island), mission, vision and values, leadership (#team: the
// people's cards are ./team-cards.tsx), how
// we build (#process), careers (#careers: the Apply buttons are islands, the dialog is the page's overlay) and visit
// us (#visit: the map box, the gallery's details and the "Book a meeting" island). Copy is the design's; what
// CrmCompany edits comes from MySQL (getAboutPage(), getChromeSettings()).
import type { ReactNode } from 'react';
import { ChromeLink } from '@/components/site/chrome/chrome-link';
import { IconShapes } from '@/components/site/icon-shapes';
import { MediaImage } from '@/components/site/media-image';
import { heroLead, storyRuleSentence } from '@/lib/site/about';
import { hrefFor, localizeHref, type Locale } from '@/lib/site/l10n';
import type { ContactSettings } from '@/server/queries/menu';
import type { AboutData } from '@/server/queries/about';
import { ApplyButton, OpenApplicationButton } from './careers';
import { MeetingForm } from './meeting-form';
import { TeamCards } from './team-cards';
import { Timeline } from './timeline';

const PATH = '/about';

export function Hero({
  locale,
  image,
  figures,
}: {
  locale: Locale;
  image: AboutData['hero'];
  figures: AboutData['figures'];
}) {
  return (
    <section className="srch-hero" style={{ padding: 'clamp(80px, 12vh, 140px) 0 48px' }}>
      <div className="bgimg" aria-hidden="true">
        {image && <MediaImage media={image} alt="" sizes="100vw" priority style={{ objectPosition: 'center 30%' }} />}
      </div>
      <div className="veil" aria-hidden="true" />
      <div className="fade" aria-hidden="true" />
      <div className="wrap wide" style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
        <span className="kicker rise">
          <span className="dot" />
          About Galaxy Star
        </span>
        <h1
          className="disp rise d1"
          style={{
            margin: '0',
            fontSize: 'clamp(36px, 5vw, 72px)',
            fontWeight: '400',
            lineHeight: '1.02',
            letterSpacing: '-.03em',
            maxWidth: '900px',
          }}
        >
          We build homes Addis Ababa can trust.
        </h1>
        <p className="lead rise d2" style={{ maxWidth: '640px' }}>
          {heroLead(figures.founded)}
        </p>
        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }} className="rise d3">
          <ChromeLink className="btn btn-gold" href={localizeHref('/projects', locale)}>
            See our projects
          </ChromeLink>
          <a className="btn btn-ghost" href="#story">
            Read our story
          </a>
        </div>
        <div className="pj-stats rise d4">
          <div>
            <b>{figures.founded ?? '[0000]'}</b>
            <span>Founded in Addis Ababa</span>
          </div>
          <div>
            <b>{figures.projectsDelivered}</b>
            <span>Projects delivered</span>
          </div>
          <div>
            <b>{figures.homesHandedOver}</b>
            <span>Homes handed over</span>
          </div>
          <div>
            <b>{figures.onTime}</b>
            <span>Handed over on time</span>
          </div>
        </div>
      </div>
    </section>
  );
}

export function Story({
  locale,
  story,
  timeline,
  delivered,
  initialYear,
}: {
  locale: Locale;
  story: AboutData['story'];
  timeline: AboutData['timeline'];
  delivered: number | null;
  /** The year the timeline opens on (index). */
  initialYear: number;
}) {
  return (
    <section id="story" className="sec" aria-labelledby="story-h">
      <div className="wrap" style={{ display: 'flex', flexDirection: 'column', gap: '56px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '48px', alignItems: 'center' }}>
          <div
            className="reveal"
            style={{ flex: '1 1 420px', minWidth: '0', display: 'flex', flexDirection: 'column', gap: '18px' }}
          >
            <span className="kicker">
              <span className="dot" />
              Our story
            </span>
            <h2 id="story-h" className="h2">
              Started with one building and one promise.
            </h2>
            <p className="lead">
              Galaxy Star was founded by people who had watched friends and family lose savings to unfinished buildings
              and unclear titles. The rule from the first day: never sell a home we cannot prove we own, and never
              promise a date we cannot keep.
            </p>
            <p className="t-body" style={{ margin: '0', fontSize: '16px', lineHeight: '1.85' }}>
              {storyRuleSentence(delivered ?? 0)}
            </p>
          </div>
          <div className="reveal" style={{ flex: '1 1 420px', minWidth: '0', position: 'relative' }}>
            <div className="frame" style={{ height: '440px' }}>
              {story.image && (
                <MediaImage
                  media={story.image}
                  alt={story.image.alt}
                  sizes="(max-width: 920px) 100vw, 560px"
                  loading="lazy"
                  style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                />
              )}
            </div>
            {story.figure && (
              <div
                className="panel"
                style={{
                  position: 'absolute',
                  left: '-12px',
                  bottom: '-24px',
                  padding: '18px 20px',
                  gap: '4px',
                  boxShadow: 'var(--shadow)',
                  maxWidth: '260px',
                }}
              >
                <span className="disp" style={{ fontSize: '30px', color: 'var(--gold-ink)' }}>
                  {story.figure.value}
                </span>
                <span className="t-ink2" style={{ fontSize: '14px', lineHeight: '1.5' }}>
                  {story.figure.label}
                </span>
              </div>
            )}
          </div>
        </div>

        {timeline.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '22px' }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                gap: '12px',
                flexWrap: 'wrap',
                alignItems: 'flex-end',
              }}
            >
              <h3 className="h3" style={{ fontSize: '22px' }}>
                Milestones
              </h3>
              <span className="mini">Select a year</span>
            </div>
            <Timeline
              initial={initialYear}
              years={timeline.map(({ image: _image, href, ...y }) => ({ ...y, href: hrefFor(href, locale, PATH) }))}
              // One photo per year, server-rendered (optimised srcSet); the island shows the chosen year's in the same
              // <img> (one key for all: it takes the new photo in place, as the design's). Lazy: React would
              // otherwise preload every one of them.
              images={timeline.map((y) =>
                y.image ? (
                  <MediaImage
                    key="photo"
                    media={y.image}
                    alt={y.image.alt}
                    sizes="(max-width: 820px) 100vw, 560px"
                    loading="lazy"
                  />
                ) : null,
              )}
            />
          </div>
        )}
      </div>
    </section>
  );
}

export function Values({ values }: { values: AboutData['values'] }) {
  return (
    <section className="sec alt" aria-labelledby="mv-h">
      <div className="wrap" style={{ display: 'flex', flexDirection: 'column', gap: '40px' }}>
        <div className="reveal" style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '680px' }}>
          <span className="kicker">
            <span className="dot" />
            Mission &amp; values
          </span>
          <h2 id="mv-h" className="h2">
            What we stand for.
          </h2>
        </div>
        <div className="mv reveal">
          <div>
            <span className="kicker">Mission</span>
            <q>Make buying a home in Addis Ababa safe, clear and on time.</q>
            <span className="t-body" style={{ fontSize: '15px', lineHeight: '1.7' }}>
              For first-time buyers, growing families and Ethiopians abroad.
            </span>
          </div>
          <div>
            <span className="kicker">Vision</span>
            <q>To be the developer Ethiopian families, at home and abroad, trust first.</q>
            <span className="t-body" style={{ fontSize: '15px', lineHeight: '1.7' }}>
              Measured by referrals, repeat buyers and handovers kept.
            </span>
          </div>
        </div>
        <div className="vals">
          {values.map((v) => (
            <div key={v.number + v.title} className="val reveal">
              <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="vi">
                  <svg
                    width="22"
                    height="22"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <IconShapes name={v.icon} />
                  </svg>
                </span>
                <span className="vn">{v.number}</span>
              </span>
              <b>{v.title}</b>
              <span className="t-body" style={{ fontSize: '15px', lineHeight: '1.7' }}>
                {v.text}
              </span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/** The intro row of #team, #process and #careers: kicker + heading on the left, a lead or a link on the right. */
function SectionHead({ kicker, id, title, aside }: { kicker: string; id: string; title: string; aside: ReactNode }) {
  return (
    <div
      className="reveal"
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: '20px 48px',
        alignItems: 'flex-end',
        justifyContent: 'space-between',
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '640px' }}>
        <span className="kicker">
          <span className="dot" />
          {kicker}
        </span>
        <h2 id={id} className="h2">
          {title}
        </h2>
      </div>
      {aside}
    </div>
  );
}

export function Team({ leadership }: { leadership: AboutData['leadership'] }) {
  return (
    <section id="team" className="sec" aria-labelledby="team-h">
      <div className="wrap" style={{ display: 'flex', flexDirection: 'column', gap: '36px' }}>
        <SectionHead
          kicker="Leadership"
          id="team-h"
          title="The people accountable to you."
          aside={
            <p className="lead" style={{ maxWidth: '460px' }}>
              Each leader owns a promise we make to buyers, from title checks to handover day. Names, photos and bios
              are published from the CMS.
            </p>
          }
        />
        <div className="team">
          <TeamCards people={leadership} />
        </div>
      </div>
    </section>
  );
}

export function Process({ locale, process }: { locale: Locale; process: AboutData['process'] }) {
  return (
    <section id="process" className="sec alt" aria-labelledby="proc-h">
      <div className="wrap" style={{ display: 'flex', flexDirection: 'column', gap: '36px' }}>
        <SectionHead
          kicker="How we build"
          id="proc-h"
          title="Seven steps from title to keys."
          aside={
            <ChromeLink className="btn btn-ghost" href={localizeHref('/projects?status=under-construction', locale)}>
              Follow a project under construction
            </ChromeLink>
          }
        />
        <div className="bsteps">
          {process.map((p) => (
            <div key={p.title} className="reveal">
              <b>{p.title}</b>
              <span className="t-body" style={{ fontSize: '14px', lineHeight: '1.65' }}>
                {p.text}
              </span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

export function Careers({ roles }: { roles: AboutData['roles'] }) {
  return (
    <section id="careers" className="sec" aria-labelledby="car-h">
      <div className="wrap" style={{ display: 'flex', flexDirection: 'column', gap: '32px' }}>
        <SectionHead
          kicker="Careers"
          id="car-h"
          title="Build what Addis Ababa lives in."
          aside={
            <p className="lead" style={{ maxWidth: '460px' }}>
              We hire engineers, advisors and storytellers who care about getting the details right for buyers.
            </p>
          }
        />
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {roles.map((r) => (
            <div key={r.id} className="role reveal">
              <span style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <strong style={{ fontSize: '16px' }}>{r.title}</strong>
                <span className="mini">{r.team}</span>
              </span>
              <span className="t-muted hm" style={{ fontSize: '14px' }}>
                {r.location}
              </span>
              <span className="t-muted hm" style={{ fontSize: '14px' }}>
                {r.type}
              </span>
              <ApplyButton roleId={r.id} title={r.title} />
            </div>
          ))}
        </div>
        <span className="t-body" style={{ fontSize: '15px' }}>
          {"Don't see your role? "}
          <OpenApplicationButton />
        </span>
      </div>
    </section>
  );
}

export function Visit({
  contact,
  meeting,
  serverMinute,
}: {
  contact: ContactSettings;
  meeting: AboutData['meeting'];
  serverMinute: number;
}) {
  return (
    <section id="visit" className="sec alt" aria-labelledby="visit-h">
      <div className="wrap" style={{ display: 'flex', flexWrap: 'wrap', gap: '32px', alignItems: 'stretch' }}>
        <div
          className="reveal"
          style={{ flex: '1 1 380px', minWidth: '0', display: 'flex', flexDirection: 'column', gap: '18px' }}
        >
          <span className="kicker">
            <span className="dot" />
            Visit us
          </span>
          <h2 id="visit-h" className="h2">
            Meet us at the sales gallery.
          </h2>
          <p className="lead">
            See show apartments, material samples and live construction feeds. Or book a video call from anywhere.
          </p>
          {/* The design's illustrative map box (MapLibre is a later decision, docs/plan.md Phase 1 "Map"). */}
          <div
            className="map"
            style={{ height: '240px' }}
            role="img"
            aria-label="Map showing the Galaxy Star sales gallery in Bole"
          >
            <div className="grid" />
            <svg
              width="100%"
              height="100%"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              style={{ position: 'absolute', inset: '0' }}
              aria-hidden="true"
            >
              <path
                className="road"
                d="M0 70 C 30 60, 60 40, 100 30"
                strokeWidth="12"
                vectorEffect="non-scaling-stroke"
              />
              <path
                className="road2"
                d="M40 0 C 44 40, 50 70, 56 100"
                strokeWidth="7"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            <span className="ppin on" style={{ left: '50%', top: '55%' }}>
              Galaxy Star sales gallery
            </span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px' }}>
            <div className="kf">
              <span className="k">Address</span>
              <span className="v" style={{ fontSize: '15px' }}>{`${contact.address}, Bole, Addis Ababa`}</span>
            </div>
            <div className="kf">
              <span className="k">Opening hours</span>
              <span className="v" style={{ fontSize: '15px' }}>
                {contact.hours}
              </span>
            </div>
            <div className="kf">
              <span className="k">Phone &amp; WhatsApp</span>
              <span className="v" style={{ fontSize: '15px' }}>
                {contact.phone}
              </span>
            </div>
          </div>
        </div>
        <MeetingForm rules={meeting} serverMinute={serverMinute} />
      </div>
    </section>
  );
}
